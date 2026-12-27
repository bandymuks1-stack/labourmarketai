import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import {
  projectWorkPlanItems,
  type WorkPlanEntry,
  type WorkPlanStatus,
} from "@/lib/planning/work-plan-model";
import type { PlanningItem } from "@/lib/planning/planning-model";
import { parseShiftPattern } from "@/lib/planning/shift-pattern";

/**
 * Work plan — server read layer (FINAL COMPLETION Train F1).
 *
 * Reads `work_plan_entries` through the caller's own RLS (managers of the
 * planning organization, or the planned worker). Degrades honestly while the
 * migration is unapplied: `applied: false`, never an empty list pretending
 * nothing is planned. Read-only — writes go through the two RPCs in
 * work-plan-actions.ts.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

const MISSING_RELATION = new Set(["42P01", "PGRST205"]);
/** Postgres "undefined column" — the CAL-8 `recurrence` column before its
 *  migration is applied. The read retries without it, so a deploy that
 *  lands before the migration never empties anyone's plan list. */
export const MISSING_COLUMN = "42703";
const WORK_PLAN_READ_LIMIT = 500;

export type WorkPlanReadResult =
  | { readonly applied: false }
  | {
      readonly applied: true;
      readonly entries: readonly WorkPlanEntry[];
      /** CAL-8: false while the shift-pattern column is not provisioned —
       *  the form then hides its repeat controls instead of offering a
       *  pattern the database cannot keep. */
      readonly shiftPatterns: boolean;
      /** The read FAILED (an error or a statement timeout, PR #4014 round
       *  15): `entries` is empty because nothing was read, not because
       *  nothing is planned. The calendar marks its plan source error. */
      readonly readFailed?: boolean;
      /** The read hit its row cap (PR #4014 round 16): more plans may exist
       *  than `entries` holds, so the list is not known to be complete. */
      readonly mayBeCut?: boolean;
    };

type Row = {
  id: string;
  organization_id: string;
  worker_id: string;
  project_id: string | null;
  work_object_id: string | null;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  note: string | null;
  status: string;
  created_at: string;
  recurrence?: unknown;
  workers: { display_name: string | null; profiles: { full_name: string | null } | null } | null;
  projects: { title: string | null } | null;
  work_objects: { name: string | null } | null;
  organizations: { display_name: string | null } | null;
};

const SELECT_BASE =
  "id, organization_id, worker_id, project_id, work_object_id, start_date, end_date, start_time, end_time, note, status, created_at, workers(display_name, profiles(full_name)), projects(title), work_objects(name), organizations(display_name)";
const SELECT_WITH_RECURRENCE = `${SELECT_BASE}, recurrence`;

function toEntry(r: Row): WorkPlanEntry | null {
  if (r.status !== "planned" && r.status !== "cancelled") return null;
  return {
    id: r.id,
    organizationId: r.organization_id,
    workerId: r.worker_id,
    workerName: r.workers?.profiles?.full_name?.trim() || r.workers?.display_name?.trim() || null,
    projectId: r.project_id,
    projectTitle: r.projects?.title?.trim() || null,
    workObjectId: r.work_object_id,
    workObjectName: r.work_objects?.name?.trim() || null,
    organizationName: r.organizations?.display_name?.trim() || null,
    startDate: r.start_date,
    endDate: r.end_date,
    startTime: r.start_time ? r.start_time.slice(0, 5) : null,
    endTime: r.end_time ? r.end_time.slice(0, 5) : null,
    note: r.note,
    status: r.status as WorkPlanStatus,
    createdAt: r.created_at,
    // A stored pattern the parser cannot read (the database CHECK makes this
    // unreachable) falls back to the whole window: over-warning is honest,
    // silently dropping planned days is not.
    recurrence: r.recurrence == null ? null : parseShiftPattern(r.recurrence),
  };
}

/** Every plan entry the caller may see in [rangeStart, rangeEnd] (inclusive
 *  day strings), optionally one organization only. */
export async function listWorkPlanEntries(opts: {
  rangeStart: string;
  rangeEnd: string;
  organizationId?: string | null;
  /** One project's plans only (the project's team view). */
  projectId?: string | null;
  includeCancelled?: boolean;
}): Promise<WorkPlanReadResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { applied: true, entries: [], shiftPatterns: false };
  const run = (select: string) => {
    let q = asAny(supabase)
      .from("work_plan_entries")
      .select(select)
      .lte("start_date", opts.rangeEnd)
      .gte("end_date", opts.rangeStart)
      .order("start_date", { ascending: true })
      // One past the cap: a full answer is told from a cut one (round 16).
      .limit(WORK_PLAN_READ_LIMIT + 1);
    if (opts.organizationId) q = q.eq("organization_id", opts.organizationId);
    if (opts.projectId) q = q.eq("project_id", opts.projectId);
    if (!opts.includeCancelled) q = q.eq("status", "planned");
    return q;
  };
  let shiftPatterns = true;
  let { data, error } = await run(SELECT_WITH_RECURRENCE);
  if (error?.code === MISSING_COLUMN) {
    shiftPatterns = false;
    ({ data, error } = await run(SELECT_BASE));
  }
  if (error) {
    if (MISSING_RELATION.has(error.code)) return { applied: false };
    return { applied: true, entries: [], shiftPatterns, readFailed: true };
  }
  const rows = (data ?? []) as Row[];
  const mayBeCut = rows.length > WORK_PLAN_READ_LIMIT;
  const entries: WorkPlanEntry[] = [];
  for (const r of rows.slice(0, WORK_PLAN_READ_LIMIT)) {
    const e = toEntry(r);
    if (e) entries.push(e);
  }
  return mayBeCut ? { applied: true, entries, shiftPatterns, mayBeCut: true } : { applied: true, entries, shiftPatterns };
}

/** Calendar source: the caller's planned windows. A manager sees the windows
 *  of the organizations they manage (`managed`); a worker sees their own
 *  (`assigned`). RLS decides which rows arrive; the role context is derived
 *  from whether the caller is the planned worker. */
export async function readWorkPlanItems(
  rangeStart: string,
  rangeEnd: string,
  /** One organization's calendar (PR #4014 round 12): only its plans. */
  organizationId: string | null = null,
): Promise<{
  state: { status: "ok" | "unavailable" | "error"; count: number; mayBeCut?: boolean };
  items: PlanningItem[];
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { state: { status: "error", count: 0 }, items: [] };
  const result = await listWorkPlanEntries({ rangeStart, rangeEnd, organizationId });
  if (!result.applied) return { state: { status: "unavailable", count: 0 }, items: [] };
  // A failed or timed-out read is an ERROR, never "no plans" (round 15).
  if (result.readFailed) return { state: { status: "error", count: 0 }, items: [] };
  const { data: own } = await asAny(supabase)
    .from("workers")
    .select("id")
    .eq("profile_id", user.id)
    .maybeSingle();
  const ownWorkerId = (own?.id as string | undefined) ?? null;
  const items: PlanningItem[] = [];
  for (const e of result.entries) {
    items.push(
      ...projectWorkPlanItems(
        e,
        ownWorkerId !== null && e.workerId === ownWorkerId ? "assigned" : "managed",
        { startDate: rangeStart, endDate: rangeEnd },
      ),
    );
  }
  // A capped read is NOT "every plan" (round 16): the source says it may be
  // cut, so the calendar shows its incomplete note and no empty state
  // (`planningSourcesIncomplete`).
  return {
    state: result.mayBeCut ? { status: "ok", count: items.length, mayBeCut: true } : { status: "ok", count: items.length },
    items,
  };
}

/** `name` is null when the person has no name on record; the page words it
 *  ("Person without a name"), never an id fragment (design audit 2026-11-22). */
export type PlannableWorker = { readonly workerId: string; readonly name: string | null };

/** Relationships `work_plan_worker_in_scope_v1` accepts as an engagement
 *  (migration 20261007140000) — the picker offers exactly those people. */
const PLANNABLE_ENGAGEMENT_SLUGS = ["employee", "collaborator", "freelancer"] as const;

/** Workers the caller can plan for: the active roster of the companies the
 *  caller manages (legacy `agency_workers` is not API-exposed — see
 *  lib/guards/agency-workers-not-api-exposed.test.ts), plus — for the active organization — the
 *  people engaged through it (a "join as employee" invitation writes
 *  engagement_contexts only; walk 2026-10-11 found them unplannable although
 *  the RPC already accepts them), and its plain members (`company_memberships`,
 *  role `member`; review of #4230). A person whose worker row the caller may not
 *  read is not listed. Names come from the worker's own display name. */
export async function listPlannableWorkers(
  organizationId?: string | null,
): Promise<readonly PlannableWorker[]> {
  return (await readPlannableWorkers(organizationId, "planning")).people;
}

export type RentalWorkerOptions = { people: readonly PlannableWorker[]; incomplete: boolean; legacyAgency: boolean };

export function listRentalWorkerOptions(organizationId: string, surface: "project" | "purchases"): Promise<RentalWorkerOptions> {
  return readPlannableWorkers(organizationId, surface);
}

async function readPlannableWorkers(organizationId: string | null | undefined, surface: "project" | "purchases" | "planning"): Promise<RentalWorkerOptions> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { people: [], incomplete: true, legacyAgency: false };
  let incomplete = false;
  let legacyAgency = false;
  const select = "worker_id, workers(id, display_name, profiles(full_name))";
  const companyRoster = async () => {
    const roster = () => asAny(supabase).from("company_workers").select(select).eq("status", "active");
    if (surface !== "planning") {
      if (!organizationId) return { data: [], error: true };
      const { data, error } = await supabase.from("organizations").select("legacy_company_id,legacy_agency_id")
        .eq("id", organizationId).maybeSingle();
      // The retired agency roster has no authenticated table read. Its absence cannot be inferred.
      legacyAgency = !error && Boolean(data?.legacy_agency_id);
      incomplete = !data || Boolean(error) || legacyAgency;
      const companyId = data?.legacy_company_id;
      const empty = { data: [], error: null };
      const [own, engagements, previous] = await Promise.all([
        companyId ? roster().eq("company_id", companyId).limit(200) : empty,
        companyId ? asAny(supabase).from("company_worker_engagements").select(select)
          .eq("company_id", companyId).eq("status", "active").limit(200) : empty,
        // Only the pre-existing purchases form keeps its former RLS-visible candidates for a legacy
        // agency. The public assignment RPC checks each submitted person against the rental's organization.
        surface === "purchases" && legacyAgency ? roster().limit(200) : empty,
      ]);
      incomplete ||= [own, engagements, previous].some(read => read.error || read.data?.length === 200);
      return { data: [...(own.data ?? []), ...(engagements.data ?? []), ...(previous.data ?? [])] };
    }
    return roster().limit(200);
  };
  const [cw, ec, cm] = await Promise.all([
    companyRoster(),
    organizationId
      ? asAny(supabase)
          .from("engagement_contexts")
          .select("profile_id")
          .eq("organization_id", organizationId)
          .eq("status", "active")
          .in("relationship_slug", [...PLANNABLE_ENGAGEMENT_SLUGS])
          .limit(200)
      : Promise.resolve({ data: [] }),
    (async () => {
      if (!organizationId) return { data: [] };
      const members = asAny(supabase).from("company_memberships").select("profile_id")
        .eq("organization_id", organizationId).eq("status", "active");
      return (surface === "planning" ? members.eq("role", "member") : members).limit(200);
    })(),
  ]);
  incomplete ||= Boolean(cw.error || ec.error || cm.error || ec.data?.length === 200 || cm.data?.length === 200);
  type R = {
    worker_id: string;
    workers: { id: string; display_name: string | null; profiles: { full_name: string | null } | null } | null;
  };
  const engagedProfiles = [
    ...new Set(
      ([...(ec.data ?? []), ...(cm.data ?? [])] as { profile_id: string | null }[])
        .map((r) => r.profile_id)
        .filter((p): p is string => Boolean(p)),
    ),
  ];
  let engaged: R[] = [];
  if (engagedProfiles.length > 0) {
    const { data, error } = await asAny(supabase)
      .from("workers")
      .select("id, display_name, profiles(full_name)")
      .in("profile_id", engagedProfiles);
    incomplete ||= Boolean(error);
    engaged = ((data ?? []) as { id: string; display_name: string | null; profiles: { full_name: string | null } | null }[]).map(
      (w) => ({ worker_id: w.id, workers: w }),
    );
  }
  const out = new Map<string, PlannableWorker>();
  for (const rows of [cw.data, engaged]) {
    for (const r of (rows ?? []) as R[]) {
      if (!r.worker_id || out.has(r.worker_id)) continue;
      out.set(r.worker_id, {
        workerId: r.worker_id,
        name:
          r.workers?.profiles?.full_name?.trim() ||
          r.workers?.display_name?.trim() ||
          null,
      });
    }
  }
  // Named people first, alphabetically; people without a name after them.
  const people = [...out.values()].sort((a, b) =>
    a.name === null ? (b.name === null ? 0 : 1) : b.name === null ? -1 : a.name.localeCompare(b.name),
  );
  return { people, incomplete, legacyAgency };
}
