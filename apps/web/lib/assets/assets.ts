import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getManagedOrganizationIds } from "@/lib/company/managed-organizations";
import { orgDisplayName } from "@/lib/company/org-display";
import { resolveCompanyIdForOrganization } from "@/lib/company/resolve-organization-id";
import { listManagedProjects } from "@/lib/projects/projects";
import {
  isAssetCondition,
  isAssetType,
  type AssetAssignment,
  type AssetRow,
  type AssetsOverview,
  type AssetType,
  type AssignmentStatus,
  type MyAssignedAssets,
  type OrgOption,
  type ProjectOption,
  type WorkerOption,
} from "@/lib/assets/assets-model";

/**
 * Assets & Logistics read models (Wagon 9). Organization-scoped by RLS: a
 * manager reads their org's assets + assignments; an assigned worker reads
 * their own. Honest degradation: a missing relation returns { applied: false }.
 * Reuses canonical projects (listManagedProjects) + the workers/company spine —
 * no duplication of project/org/worker entities.
 */

export * from "@/lib/assets/assets-model";

const RELATION_NOT_FOUND = "42P01";
const UNDEFINED_COLUMN = "42703";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}
function migMissing(code?: string): boolean {
  return code === RELATION_NOT_FOUND || code === UNDEFINED_COLUMN;
}

type AssignRow = {
  id: string;
  asset_id: string;
  status: string;
  condition_at_issue: string;
  condition_at_return: string | null;
  project_id: string | null;
  worker_id: string | null;
  projects?: { title: string | null } | null;
  workers?: { display_name: string | null } | null;
};

function toAssignment(r: AssignRow): AssetAssignment {
  return {
    id: r.id,
    status: (r.status as AssignmentStatus) ?? "issued",
    conditionAtIssue: isAssetCondition(r.condition_at_issue) ? r.condition_at_issue : "unknown",
    conditionAtReturn: isAssetCondition(r.condition_at_return) ? r.condition_at_return : null,
    projectId: r.project_id,
    projectTitle: r.projects?.title ?? null,
    workerId: r.worker_id,
    workerName: r.workers?.display_name ?? null,
  };
}

export interface AssetsOverviewScope {
  /** The server-resolved ACTIVE organization (never a client value). When set,
   *  every read below is bound to it; null / absent = the personal workspace,
   *  where the registry lists every organization the caller manages. */
  readonly organizationId?: string | null;
}

/**
 * The manager's asset registry. Bound to ONE organization when the caller
 * stands in one (decision 0024): a manager of two organizations standing in
 * the first is not shown the second's assets, projects, people or add form.
 * RLS still decides every row; the scope only narrows what it admits.
 */
export async function getAssetsOverview(scope: AssetsOverviewScope = {}): Promise<AssetsOverview> {
  const organizationId = scope.organizationId || null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { applied: false };

  const assetsAll = asAny(supabase)
    .from("assets")
    .select("id, organization_id, asset_type, name, serial_or_reg, condition, availability");
  const assetsRes = await (organizationId ? assetsAll.eq("organization_id", organizationId) : assetsAll)
    .order("created_at", { ascending: false })
    .limit(500);
  if (assetsRes.error) {
    if (migMissing(assetsRes.error.code)) return { applied: false };
    return { applied: true, orgs: [], assets: [], projects: [], workers: [] };
  }

  // Active assignments for the visible assets. Bound in the QUERY through the
  // asset's own organization, so the bounded page holds this organization's
  // assignments only.
  const assignColumns =
    "id, asset_id, status, condition_at_issue, condition_at_return, project_id, worker_id, projects(title), workers(display_name)";
  const assignRes = await (organizationId
    ? asAny(supabase)
        .from("asset_assignments")
        .select(`${assignColumns}, assets!inner(organization_id)`)
        .eq("assets.organization_id", organizationId)
    : asAny(supabase).from("asset_assignments").select(assignColumns))
    .in("status", ["issued", "acknowledged"])
    .limit(1000);
  const activeByAsset = new Map<string, AssetAssignment>();
  if (!assignRes.error) {
    for (const r of (assignRes.data ?? []) as AssignRow[]) {
      if (!activeByAsset.has(r.asset_id)) activeByAsset.set(r.asset_id, toAssignment(r));
    }
  }

  type ARow = {
    id: string;
    organization_id: string;
    asset_type: string;
    name: string;
    serial_or_reg: string | null;
    condition: string;
    availability: string;
  };
  const assets: AssetRow[] = ((assetsRes.data ?? []) as ARow[])
    .filter((r) => isAssetType(r.asset_type))
    .map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      assetType: r.asset_type as AssetRow["assetType"],
      name: r.name,
      serialOrReg: r.serial_or_reg,
      condition: isAssetCondition(r.condition) ? r.condition : "unknown",
      availability: (["available", "assigned", "maintenance", "retired"].includes(r.availability)
        ? r.availability
        : "available") as AssetRow["availability"],
      activeAssignment: activeByAsset.get(r.id) ?? null,
    }));

  // Organizations the add form may name: the app-side mirror of the SQL gate
  // `manages_organization` (both arms, archived left out) — the ONE helper,
  // not a second copy of its two reads. Standing in an organization, the form
  // names that one alone, and only when the caller manages it.
  const managed = await getManagedOrganizationIds();
  const orgIds = organizationId ? managed.filter((id) => id === organizationId) : managed;
  // Never the raw id as a label (production 2026-09-21: a nameless
  // organization rendered its uuid in the "add asset" selector).
  const orgNames = new Map<string, string | null>();
  if (orgIds.length > 0) {
    const nameRes = await asAny(supabase)
      .from("organizations")
      .select("id, display_name, legal_name")
      .in("id", orgIds);
    if (!nameRes.error) {
      for (const r of (nameRes.data ?? []) as { id: string; display_name: string | null; legal_name: string | null }[]) {
        orgNames.set(r.id, orgDisplayName(r.display_name, r.legal_name));
      }
    }
  }
  const orgs: OrgOption[] = orgIds.map((id) => ({ id, name: orgNames.get(id) ?? null }));

  const projects: ProjectOption[] = (await listManagedProjects({ organizationId })).map((p) => ({
    id: p.id,
    title: p.title ?? "",
  }));

  // Workers for issuing — the active roster. A roster is keyed by company, so
  // an organization-bound read resolves the organization's company first; an
  // organization with no company has no roster to offer.
  const rosterCompanyId = organizationId
    ? await resolveCompanyIdForOrganization(supabase, organizationId)
    : null;
  const workers: WorkerOption[] = [];
  if (!organizationId || rosterCompanyId) {
    const rosterAll = asAny(supabase)
      .from("company_workers")
      .select("worker_id, status, workers(id, display_name)")
      .eq("status", "active");
    const workerRes = await (rosterCompanyId ? rosterAll.eq("company_id", rosterCompanyId) : rosterAll).limit(500);
    const seenW = new Set<string>();
    if (!workerRes.error) {
      for (const r of (workerRes.data ?? []) as { worker_id: string; workers?: { id: string; display_name: string | null } | null }[]) {
        if (r.worker_id && !seenW.has(r.worker_id)) {
          seenW.add(r.worker_id);
          workers.push({ id: r.worker_id, name: r.workers?.display_name?.trim() || null });
        }
      }
    }
  }

  return { applied: true, orgs, assets, projects, workers };
}

export interface ProjectAssetLine {
  readonly assignmentId: string;
  /** The registry row this assignment is of. */
  readonly assetId: string | null;
  /** Whose registry holds the asset; it need not be the project's organization. */
  readonly organizationId: string | null;
  readonly assetName: string;
  readonly assetType: AssetType;
  readonly status: AssignmentStatus;
  readonly workerName: string | null;
}
export type ProjectAssetsData =
  | { applied: false }
  | { applied: true; assets: ProjectAssetLine[] };

/** Assets with an active assignment to a specific project (project workspace). */
export async function getProjectAssets(projectId: string): Promise<ProjectAssetsData> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { applied: false };

  const res = await asAny(supabase)
    .from("asset_assignments")
    .select("id, asset_id, status, worker_id, assets(name, asset_type, organization_id), workers(display_name)")
    .eq("project_id", projectId)
    .in("status", ["issued", "acknowledged"])
    .limit(200);
  if (res.error) {
    if (migMissing(res.error.code)) return { applied: false };
    return { applied: true, assets: [] };
  }
  const assets: ProjectAssetLine[] = ((res.data ?? []) as (AssignRow & { assets?: { name: string; asset_type: string; organization_id: string | null } | null })[])
    .filter((r) => isAssetType(r.assets?.asset_type ?? ""))
    .map((r) => ({
      assignmentId: r.id,
      assetId: r.asset_id ?? null,
      organizationId: r.assets?.organization_id ?? null,
      assetName: r.assets?.name ?? "",
      assetType: (r.assets?.asset_type ?? "tool") as AssetType,
      status: (r.status as AssignmentStatus) ?? "issued",
      workerName: r.workers?.display_name ?? null,
    }));
  return { applied: true, assets };
}

/** Assets currently assigned to the signed-in worker (issued/acknowledged). */
export async function getMyAssignedAssets(): Promise<MyAssignedAssets> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { applied: false };

  const { data: worker } = await asAny(supabase)
    .from("workers")
    .select("id")
    .eq("profile_id", user.id)
    .maybeSingle();
  if (!worker?.id) return { applied: true, assignments: [] };

  const res = await asAny(supabase)
    .from("asset_assignments")
    .select("id, asset_id, status, condition_at_issue, condition_at_return, project_id, worker_id, projects(title), workers(display_name), assets(name, asset_type)")
    .eq("worker_id", worker.id)
    .in("status", ["issued", "acknowledged"])
    .limit(200);
  if (res.error) {
    if (migMissing(res.error.code)) return { applied: false };
    return { applied: true, assignments: [] };
  }
  const assignments = ((res.data ?? []) as (AssignRow & { assets?: { name: string; asset_type: string } | null })[])
    .filter((r) => isAssetType(r.assets?.asset_type ?? ""))
    .map((r) => ({
      ...toAssignment(r),
      assetName: r.assets?.name ?? "",
      assetType: (r.assets?.asset_type ?? "tool") as AssetType,
    }));
  return { applied: true, assignments };
}
