import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import {
  mergeAssignedPeople,
  readTeamAssignedPeople,
  type TeamAssignedPersonRow,
} from "@/lib/projects/assigned-people";
import { PROJECT_STATUSES } from "@/lib/projects/project-lifecycle-model";
import { readActiveAssignmentRows } from "@/lib/projects/operations";
import {
  isEmployerContextFailure,
  resolveEmployerCompanyContext,
  type EmployerCompanyContext,
} from "@/lib/company/employer-company-context";

/**
 * Project read service (slice f4-worker-project-assignment-v1).
 *
 * Reuses the applied project layer (projects, project_worker_assignments,
 * can_manage_project) with its EXISTING RLS — a manager reads only their own
 * projects (owns_company) and only their projects' assignments. No service_role.
 */

const UNDEFINED_COLUMN = "42703";
const RELATION_NOT_FOUND = "42P01";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export interface ManagedProject {
  id: string;
  title: string | null;
  city: string | null;
  /** ISO-2 project country (additive, W6): lets the workspace map resolve the
   *  city to real coordinates. Null on legacy rows — never fabricated. */
  country: string | null;
  /** Workspace context (rebuild W6): which organization the project belongs
   *  to — rendered as a labelled accent chip when the caller manages MORE
   *  than one org, so a mixed list is never ambiguous. Null → legacy row
   *  without an org binding (never fabricated). */
  organizationId: string | null;
  orgName: string | null;
  /** Lifecycle status (train D): draft/live/paused/completed — lets list
   *  surfaces filter finished work honestly. Null only when the column read
   *  unexpectedly failed (never fabricated). */
  status: string | null;
  /** Responsible person (train D, gated migration 20260817152000): null
   *  until the LEAD applies it or when nobody is named. */
  responsibleProfileId: string | null;
}

export interface ProjectAssignment {
  workerProfileId: string;
  name: string;
  assignedAt: string;
  /** workers.id - lets the page ask the ONE photo rule (worker_avatar_path_v1)
   *  whether this viewer may see the person's photo. */
  workerId?: string | undefined;
  /** A signed photo URL when the viewer has the real work relationship;
   *  null/absent = initials. Filled by the page, never by this reader. */
  avatarUrl?: string | null;
  /** Only on `listProjectAssignedPeople`: true when the person is on the project
   *  ONLY through an actively assigned team (never from the person roster). */
  viaTeam?: boolean;
}

function migMissing(code?: string): boolean {
  return code === UNDEFINED_COLUMN || code === RELATION_NOT_FOUND;
}

/**
 * Ids among `ids` marked as a DUPLICATE of a canonical project. The ONE reader
 * of the marker for project lists; an unreadable marker hides nothing.
 */
export async function readDuplicateProjectIds(
  supabase: SupabaseClient,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data, error } = await asAny(supabase)
    .from("projects")
    .select("id")
    .in("id", ids)
    .eq("record_state", "duplicate");
  if (error) return new Set();
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
}

/**
 * The DUPLICATE ⇄ CANONICAL map for a set of projects (marker 20260930120000):
 *   canonicalOf  duplicate id → the canonical project it was marked into
 *   fragmentsOf  canonical id → the duplicates marked into it
 * A consolidation keeps every duplicate row and every record on it; readers
 * that show a project's history use this so the canonical project shows its
 * fragments' work too, and a fragment points to its canonical. Unreadable
 * marker (not applied / failed read) → empty maps: nothing is re-routed.
 */
export async function readProjectCanonicalMap(
  supabase: SupabaseClient,
  ids: readonly string[],
): Promise<{ canonicalOf: Map<string, string>; fragmentsOf: Map<string, string[]> }> {
  const canonicalOf = new Map<string, string>();
  const fragmentsOf = new Map<string, string[]>();
  if (ids.length === 0) return { canonicalOf, fragmentsOf };
  const list = [...new Set(ids)];
  const [asDuplicate, asCanonical] = await Promise.all([
    asAny(supabase).from("projects").select("id, canonical_project_id").in("id", list).eq("record_state", "duplicate"),
    asAny(supabase).from("projects").select("id, canonical_project_id").in("canonical_project_id", list).eq("record_state", "duplicate"),
  ]);
  for (const res of [asDuplicate, asCanonical]) {
    if (res.error) continue;
    for (const r of (res.data ?? []) as { id: string; canonical_project_id: string | null }[]) {
      if (!r.canonical_project_id) continue;
      canonicalOf.set(r.id, r.canonical_project_id);
      const arr = fragmentsOf.get(r.canonical_project_id) ?? [];
      if (!arr.includes(r.id)) arr.push(r.id);
      fragmentsOf.set(r.canonical_project_id, arr);
    }
  }
  return { canonicalOf, fragmentsOf };
}

/**
 * Per-bucket ceiling of the manager project list. ACTIVE (draft/live/paused,
 * or an unreadable status) and FINISHED (completed — including historical
 * projects promoted from imported sites) are read by SEPARATE queries, so a
 * long finished history can never evict a working project from the window.
 * A ceiling is never silent: `countManagedProjects` returns the real totals
 * and the page discloses when a bucket is shown in part.
 */
export const MANAGED_PROJECTS_BUCKET_LIMIT = 100;

/**
 * Real, uncapped counts of the caller's projects (RLS-scoped), split into
 * working vs finished. Rows marked DUPLICATE are excluded, matching the list.
 * Null = the count could not be read (never a fabricated zero).
 */
export async function countManagedProjects(
  /** `organizationId` (PR #4014 round 15): a page opened for ONE organization
   *  (`?org=`) counts only its projects — never the account-wide totals. */
  opts: { readonly organizationId?: string | null } = {},
): Promise<{
  active: number;
  archived: number;
} | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const count = async (completed: boolean, excludeDuplicates: boolean) => {
    let q = asAny(supabase).from("projects").select("id", { count: "exact", head: true });
    if (opts.organizationId) q = q.eq("organization_id", opts.organizationId);
    q = completed ? q.eq("status", "completed") : q.or("status.is.null,status.neq.completed");
    if (excludeDuplicates) q = q.or("record_state.is.null,record_state.neq.duplicate");
    return q;
  };
  const both = async (excludeDuplicates: boolean) =>
    Promise.all([count(false, excludeDuplicates), count(true, excludeDuplicates)]);
  let [active, archived] = await both(true);
  // record_state ships in a gated migration; until applied fall back to the
  // status-only count (duplicates are then counted — same as the list).
  if (active.error?.code === UNDEFINED_COLUMN || archived.error?.code === UNDEFINED_COLUMN) {
    [active, archived] = await both(false);
  }
  if (active.error || archived.error) return null;
  if (typeof active.count !== "number" || typeof archived.count !== "number") return null;
  return { active: active.count, archived: archived.count };
}

/** What one figure of the reports lists: one status of the working list, the
 *  rows in no listed status, or active and finished together. `responsible` =
 *  every project that names the caller as its responsible person. */
export const MANAGED_PROJECT_VIEWS = ["draft", "live", "paused", "other", "all", "responsible"] as const;
export type ManagedProjectView = (typeof MANAGED_PROJECT_VIEWS)[number];

/** Filters in the query, so a page and its count hold the same projects. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function inProjectView(query: any, view: ManagedProjectView, callerId: string) {
  if (view === "all") return query;
  if (view === "responsible") return query.eq("responsible_profile_id", callerId);
  if (view === "other") return query.or(`status.is.null,status.not.in.(${PROJECT_STATUSES.join(",")})`);
  return query.eq("status", view);
}

/** The exact count of one view; undefined = it could not be read. */
export async function countManagedProjectView(
  view: ManagedProjectView,
  organizationId: string | null | undefined,
): Promise<number | undefined> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return undefined;
  const all = asAny(supabase).from("projects").select("id", { count: "exact", head: true }).neq("record_state", "duplicate");
  const res = await inProjectView(organizationId ? all.eq("organization_id", organizationId) : all, view, user.id);
  return !res.error && typeof res.count === "number" ? res.count : undefined;
}

/** The list and count are independent reads. Only the exact count can label a range. */
export function managedProjectPageWindow(pageIndex: number, rows: number, counted: number | undefined) {
  const offset = pageIndex * MANAGED_PROJECTS_BUCKET_LIMIT;
  const end = offset + rows;
  const total = rows > 0 && counted !== undefined && counted < end ? undefined : counted;
  const range = total !== undefined && rows > 0 && (offset > 0 || rows < total)
    ? { from: offset + 1, to: end, total }
    : null;
  return {
    total,
    range,
    hasNext: total === undefined ? rows === MANAGED_PROJECTS_BUCKET_LIMIT : offset + MANAGED_PROJECTS_BUCKET_LIMIT < total,
    unavailable: rows === 0 && (total === undefined || offset < total),
  };
}

export type ManagedProjectListOptions = {
  readonly activePage?: number;
  readonly finishedPage?: number;
  /** Filter in the query so each bounded page contains only this organization's projects. */
  readonly organizationId?: string | null;
  /** One view instead of the two buckets, paged by `activePage`. */
  readonly view?: ManagedProjectView;
};

/**
 * Projects the caller manages (owns_company → projects RLS). ACTIVE projects
 * come first and are read by their own query, then FINISHED ones by another:
 * 150 finished + 10 active always lists all 10 active. Each bucket is capped
 * at MANAGED_PROJECTS_BUCKET_LIMIT, newest first.
 *
 * Each bucket has its own zero-based page. Callers that do not page keep its first rows.
 */
export async function listManagedProjects(
  opts: ManagedProjectListOptions = {},
): Promise<ManagedProject[]> {
  const result = await listManagedProjectsResult(opts);
  return result.status === "ok" ? result.rows : [];
}

/**
 * THE managed-projects read with its outcome kept apart: `unavailable` when
 * the working list could not be read, `ok` with the rows otherwise (an empty
 * list is a real "no projects"). `listManagedProjects` keeps its page
 * contract (unreadable → nothing shown); a consumer that must tell "could not
 * read" from "none" — the search report's `notRead` — reads this one
 * (UNKNOWN ≠ 0, Codex P2 on #3254).
 */
export type ManagedProjectsResult =
  | {
      readonly status: "ok";
      readonly rows: ManagedProject[];
      /** false = the FINISHED bucket could not be read: `rows` holds the
       *  working list only (the page degrades to working-only, as before). */
      readonly finishedRead: boolean;
    }
  | { readonly status: "unavailable" };

export async function listManagedProjectsResult(
  opts: ManagedProjectListOptions = {},
): Promise<ManagedProjectsResult> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError && authError.name !== "AuthSessionMissingError") return { status: "unavailable" };
  if (!user) return { status: "ok", rows: [], finishedRead: true };

  // Train D: responsible_profile_id ships in a LEAD-gated migration
  // (20260817152000). Until applied the column is missing (42703) and the
  // read FALLS BACK to the pre-train column set — the list never regresses.
  const columnsV2 =
    "id, title, city, country, status, responsible_profile_id, organization_id, organizations(display_name, legal_name)";
  const columnsV1 =
    "id, title, city, country, status, organization_id, organizations(display_name, legal_name)";
  const run = (columns: string, completed: boolean) => {
    if (opts.view && completed) return Promise.resolve({ data: [], error: null });
    // DUPLICATE rows are filtered in the query, so a page holds a full
    // bucket of real projects and its boundaries match countManagedProjects.
    const all = asAny(supabase).from("projects").select(columns).neq("record_state", "duplicate");
    const q = opts.organizationId ? all.eq("organization_id", opts.organizationId) : all;
    const ordered = (
      opts.view
        ? inProjectView(q, opts.view, user.id)
        : completed
          ? q.eq("status", "completed")
          : q.or("status.is.null,status.neq.completed")
    )
      .order("created_at", { ascending: false })
      // A total order, so a page boundary never repeats or skips a project.
      .order("id", { ascending: false });
    const page = (completed ? opts.finishedPage : opts.activePage) ?? 0;
    const from = Number.isSafeInteger(page) && page >= 0 && Number.isSafeInteger((page + 1) * MANAGED_PROJECTS_BUCKET_LIMIT)
      ? page * MANAGED_PROJECTS_BUCKET_LIMIT : 0;
    return ordered.range(from, from + MANAGED_PROJECTS_BUCKET_LIMIT - 1);
  };
  const bucket = async (completed: boolean) => {
    let r = await run(columnsV2, completed);
    if (r.error && r.error.code === UNDEFINED_COLUMN) {
      r = await run(columnsV1, completed);
    }
    return r;
  };
  const [activeRes, finishedRes] = await Promise.all([bucket(false), bucket(true)]);
  // The working list is the contract: if it cannot be read, nothing is shown
  // (as before). An unreadable finished bucket degrades to working-only.
  if (activeRes.error) return { status: "unavailable" };
  const res = {
    data: [
      ...((activeRes.data ?? []) as unknown[]),
      ...(finishedRes.error ? [] : ((finishedRes.data ?? []) as unknown[])),
    ],
  };
  // A project marked DUPLICATE of its canonical twin (20260930120000) is a
  // record fact, not work — it leaves the working list, never the database.
  // Unreadable marker (not applied) → nothing is hidden.
  const duplicateIds = await readDuplicateProjectIds(
    supabase,
    ((res.data ?? []) as { id: string }[]).map((r) => r.id),
  );
  type Row = {
    id: string;
    title: string | null;
    city: string | null;
    country: string | null;
    status: string | null;
    responsible_profile_id?: string | null;
    organization_id: string | null;
    organizations: { display_name: string | null; legal_name: string | null } | null;
  };
  const rows = ((res.data ?? []) as Row[]).filter((p) => !duplicateIds.has(p.id)).map((p) => ({
    id: p.id,
    title: p.title ?? null,
    city: p.city ?? null,
    country: p.country ?? null,
    organizationId: p.organization_id ?? null,
    orgName:
      p.organizations?.display_name?.trim() ||
      p.organizations?.legal_name?.trim() ||
      null,
    status: p.status ?? null,
    responsibleProfileId: p.responsible_profile_id ?? null,
  }));
  return { status: "ok", rows, finishedRead: !finishedRes.error };
}

/**
 * The people ASSIGNED to a project under the ONE meaning in
 * lib/projects/assigned-people.ts: the active person assignments UNION the
 * current members of every actively assigned team, distinct per person (a person
 * assigned both ways appears once, as an individual assignment). Use this for
 * every headcount / "N assigned" / names-on-the-project surface.
 * `listProjectAssignments` stays the PERSON ROSTER (the rows an "end assignment"
 * button acts on) - a team member has no such row.
 */
export async function listProjectAssignedPeople(
  projectId: string,
): Promise<ProjectAssignment[]> {
  // The person rows and the team members are independent reads: one wave.
  const [persons, team] = await Promise.all([
    listProjectAssignments(projectId),
    createClient().then((supabase) => readTeamAssignedPeople(supabase, [projectId])),
  ]);
  return assignedPeopleOf(projectId, persons, team);
}

/**
 * THE merge behind `listProjectAssignedPeople`, pure — so the company home's
 * batched project scan (`lib/projects/project-scan.ts`), which reads the person
 * rows and team members of every scanned project at once, builds each
 * project's list by exactly the same rule. `team` may hold other projects'
 * members; only this project's are merged.
 */
export function assignedPeopleOf(
  projectId: string,
  persons: readonly ProjectAssignment[],
  team: readonly TeamAssignedPersonRow[],
): ProjectAssignment[] {
  return mergeAssignedPeople(
    persons.map((a) => ({
      ...a,
      projectId,
      profileId: a.workerProfileId as string | null,
      workerId: (a.workerId ?? null) as string | null,
    })),
    team.filter((t) => t.projectId === projectId),
  ).map((m): ProjectAssignment =>
    m.viaTeam
      ? {
          workerProfileId: m.profileId ?? "",
          name: m.name?.trim() || (m.profileId ?? "").slice(0, 8),
          assignedAt: m.assignedAt ?? "",
          workerId: m.workerId ?? undefined,
          viaTeam: true,
        }
      : {
          workerProfileId: m.workerProfileId,
          name: m.name,
          assignedAt: m.assignedAt,
          workerId: m.workerId ?? undefined,
          viaTeam: false,
        },
  );
}

/** Active worker assignments on a project (RLS: can_manage_project). */
export async function listProjectAssignments(
  projectId: string,
): Promise<ProjectAssignment[]> {
  const supabase = await createClient();
  // THE SAME active-assignment read the operations pulse makes (identical
  // select — LEFT join on `profiles`: an employer cannot read another person's
  // profile row, so `!inner` dropped every assignment; the join only supplies
  // an optional display name that already has a fallback below). Shared per
  // client + project within one server render: see `readActiveAssignmentRows`.
  const res = await readActiveAssignmentRows(asAny(supabase), projectId);
  if (res.error) {
    if (migMissing(res.error.code)) return [];
    return [];
  }
  return toProjectAssignments((res.data ?? []) as AssignmentRow[]);
}

export type AssignmentRow = {
  project_id?: string;
  assigned_at: string;
  worker: {
    id: string | null;
    profile_id: string | null;
    display_name: string | null;
    profiles: { full_name: string | null } | null;
  } | null;
};

/** Raw active-assignment rows → the person roster (rows without a profile are
 *  not a person this roster can name). Shared with the batched project scan. */
export function toProjectAssignments(rows: readonly AssignmentRow[]): ProjectAssignment[] {
  return rows
    .map((r): ProjectAssignment | null => {
      const w = r.worker;
      if (!w?.profile_id) return null;
      return {
        workerProfileId: w.profile_id,
        name: w.profiles?.full_name ?? w.display_name ?? w.profile_id.slice(0, 8),
        assignedAt: r.assigned_at,
        workerId: w.id ?? undefined,
      };
    })
    .filter((x: ProjectAssignment | null): x is ProjectAssignment => x !== null);
}

/** Ids per `.in()` read: keeps the PostgREST URL well under proxy limits. */
const ASSIGNMENT_BATCH = 100;

export interface ProjectAssignmentsRead {
  readonly byProject: Map<string, ProjectAssignment[]>;
  /** Projects whose chunk could not be read: their [] is NOT "nobody
   *  assigned", and no count may be derived from it (UNKNOWN is not 0). */
  readonly unread: ReadonlySet<string>;
}

/**
 * Active worker assignments for MANY projects in one read per 100 projects
 * (2026-10-18: the projects page read them one project at a time — one round
 * trip per active project, the main cause of a 5.5 s page). Same table, same
 * columns, same RLS (can_manage_project) and the same per-project order
 * (newest first) as `listProjectAssignments`; a project with none maps to [].
 */
export async function listProjectAssignmentsForProjects(
  projectIds: readonly string[],
): Promise<ProjectAssignmentsRead> {
  const out = new Map<string, ProjectAssignment[]>(projectIds.map((id) => [id, []]));
  const unread = new Set<string>();
  if (projectIds.length === 0) return { byProject: out, unread };
  const supabase = await createClient();
  const chunks: string[][] = [];
  for (let i = 0; i < projectIds.length; i += ASSIGNMENT_BATCH) {
    chunks.push(projectIds.slice(i, i + ASSIGNMENT_BATCH));
  }
  const reads = await Promise.all(
    chunks.map((ids) =>
      asAny(supabase)
        .from("project_worker_assignments")
        .select(
          "project_id, assigned_at, worker:workers!inner(id, profile_id, display_name, profiles(full_name))",
        )
        .in("project_id", ids)
        .eq("status", "active")
        .order("assigned_at", { ascending: false }),
    ),
  );
  const byProject = new Map<string, AssignmentRow[]>();
  (reads as Array<{ data: AssignmentRow[] | null; error: unknown }>).forEach((res, i) => {
    if (res.error) {
      // A failed chunk lists no rows (as the single read does), and says so.
      for (const id of chunks[i] ?? []) unread.add(id);
      return;
    }
    for (const row of res.data ?? []) {
      if (!row.project_id) continue;
      const list = byProject.get(row.project_id) ?? [];
      list.push(row);
      byProject.set(row.project_id, list);
    }
  });
  for (const [id, rows] of byProject) out.set(id, toProjectAssignments(rows));
  return { byProject: out, unread };
}

/**
 * The company the caller is ACTING FOR, resolved from the active workspace
 * (W8 slice 1). Prefer this over `callerCompanyId` in any surface that can
 * render a state, because it carries WHY there is no company.
 */
export async function callerCompanyContext(): Promise<EmployerCompanyContext> {
  return resolveEmployerCompanyContext();
}

/**
 * The caller's company id, or null.
 *
 * W8 slice 1 rewrote the body. It used to be
 * `companies.select("id").eq("profile_id", user.id).maybeSingle()` with the
 * `error` half of the response discarded — three separate defects in four
 * lines:
 *
 *   1. it ignored the ACTIVE WORKSPACE entirely, so switching organizations
 *      could not change which company's projects, planning, workforce, finance
 *      or reports the person saw (audit P0-1);
 *   2. `maybeSingle()` over a table whose uniqueness constraint is applied
 *      CONDITIONALLY (`20260604120000` only adds `companies_profile_id_key`
 *      when no duplicates existed at apply time) errors on a second row — and
 *      with `error` dropped the caller received `null`, i.e. projects and the
 *      planning project source went silently EMPTY instead of failing closed;
 *   3. any transient DB or authorization failure was likewise indistinguishable
 *      from "this person has no company".
 *
 * It now delegates to the ONE canonical resolver and returns null only for
 * legitimately company-less states. An infrastructure failure is logged with
 * its real reason before returning null, so observability never has to guess —
 * and callers that can render a state should use `callerCompanyContext()`
 * instead of collapsing every reason into a bare null.
 */
export async function callerCompanyId(): Promise<string | null> {
  const ctx = await resolveEmployerCompanyContext();
  if (ctx.kind === "ok") return ctx.companyId;
  if (isEmployerContextFailure(ctx.reason)) {
    console.error("[projects] no employer company context", { reason: ctx.reason });
  }
  return null;
}
