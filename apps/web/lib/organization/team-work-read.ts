import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import type { CompanyRoster } from "@/lib/company/people-outside-teams";
import { demandsOfWorkspaceFilter } from "@/lib/demand/demand-org-scope";
import { isLabourDemandRow } from "@/lib/demand/market-direction";
import type { DomainCaller } from "@/lib/domain/caller";
import { loadWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import type { WorkIntelligence, WorkRange } from "@/lib/journal/work-intelligence";
import { buildNeedFromRequestRow } from "@/lib/market/need-from-request";
import { getEmployerWorkerAvailability } from "@/lib/planning/employer-availability";
import { getEmployerWorkerCommitments } from "@/lib/planning/employer-committed-work";
import { toIsoDay } from "@/lib/planning/planning-model";
import { listWorkPlanEntries } from "@/lib/planning/work-plan";
import { createClient } from "@/lib/supabase/server";

import {
  buildTeamNeedComparison,
  statedNeed,
  type NeedForComparison,
  type TeamNeedComparison,
} from "./team-need-comparison";
import {
  TEAM_PERIOD_MAX,
  buildTeamPeriodWork,
  type TeamPeriodWork,
  type TeamScopePerson,
  type TeamWorkScope,
} from "./team-work-summary";

/**
 * THE READS BEHIND "THE TEAM'S WORK" AND "TWO TEAMS BESIDE ONE NEED".
 *
 * ── ONE ORGANIZATION, RESOLVED ON THE SERVER ──────────────────────────────
 * Every loader here takes the organization the PAGE rendered for and checks
 * it against the one employer resolver (`resolveEmployerCompanyContext`: the
 * caller's active workspace and their governance role in it) BEFORE anything
 * is read. A person who manages A and B and stands in A gets A's roster,
 * A's engagements, A's plan and A's needs; an id of B answers `null` with no
 * row requested. Nothing here takes an organization from the browser.
 *
 * ── ONE READER PER PERSON ─────────────────────────────────────────────────
 * A person's figures are `loadWorkIntelligence(caller, workerId, …)` called
 * as the manager, the same call the roster roll-up, the person page and the
 * Living CV make. RLS decides every row; no admin client, no aggregate
 * query, no second ledger. Reads run a few at a time (`READ_CONCURRENCY`).
 *
 * No write.
 */

/** Person readings in flight at once (each is ~7 bounded queries). */
export const READ_CONCURRENCY = 5;
/** Needs read for the picker; the same bound the roster-person fit uses. */
export const NEED_READ_LIMIT = 20;
/** One request answers at most 1000 rows: 999 and one more to see a cut. */
const CONTEXT_READ_LIMIT = 999;
const CLOSED_NEED_STATUSES = new Set(["closed", "expired", "cancelled", "fulfilled"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db(c: SupabaseClient): any {
  return c;
}

async function mapBounded<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let cursor = 0;
  const lane = async (): Promise<void> => {
    while (cursor < items.length) {
      const i = cursor;
      cursor += 1;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => lane()));
  return out;
}

/** The caller, only while `organizationId` is the organization they are
 *  acting for right now; else null (and the loader reads nothing). */
async function callerActingFor(organizationId: string): Promise<DomainCaller | null> {
  const employer = await resolveEmployerCompanyContext();
  if (employer.kind !== "ok" || employer.organizationId !== organizationId) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? { supabase, userId: user.id } : null;
}

/**
 * The organization's roster as people a reading can be made for: the page's
 * own roster (`companyRosterPeople`: the legacy roster plus the people who
 * joined by invitation) with each person's worker id. The legacy rows carry
 * it; for the rest ONE bounded `workers` read under the caller's RLS
 * (`can_view_worker`). A person without a readable worker row keeps
 * `workerId: null` and reads as unknown, never as "no work".
 */
export async function rosterScopePeople(
  roster: CompanyRoster | null,
  known: readonly { readonly profileId: string; readonly workerId: string }[],
): Promise<TeamScopePerson[]> {
  if (!roster) return [];
  const workerByProfile = new Map(known.map((k) => [k.profileId, k.workerId]));
  const missing = roster.people.map((p) => p.profileId).filter((id) => !workerByProfile.has(id));
  if (missing.length > 0) {
    const supabase = await createClient();
    const { data, error } = await db(supabase)
      .from("workers")
      .select("id, profile_id")
      .in("profile_id", missing.slice(0, TEAM_PERIOD_MAX))
      .limit(TEAM_PERIOD_MAX);
    if (!error) {
      for (const w of (data ?? []) as { id: string | null; profile_id: string | null }[]) {
        if (w.id && w.profile_id && !workerByProfile.has(w.profile_id)) workerByProfile.set(w.profile_id, w.id);
      }
    }
  }
  return roster.people.map((p) => ({
    profileId: p.profileId,
    name: p.name,
    workerId: workerByProfile.get(p.profileId) ?? null,
  }));
}

/** Engagement ids of ONE organization for the given people (every status:
 *  an ended engagement still carries the work recorded under it). */
async function readOrganizationContextIds(
  supabase: SupabaseClient,
  organizationId: string,
  profileIds: readonly string[],
): Promise<{ readonly ids: ReadonlySet<string>; readonly cut: boolean } | null> {
  if (profileIds.length === 0) return { ids: new Set(), cut: false };
  const { data, error } = await db(supabase)
    .from("engagement_contexts")
    .select("id")
    .eq("organization_id", organizationId)
    .in("profile_id", [...profileIds])
    .limit(CONTEXT_READ_LIMIT + 1);
  if (error || !Array.isArray(data)) return null;
  const rows = data as { id: string | null }[];
  return {
    ids: new Set(rows.slice(0, CONTEXT_READ_LIMIT).map((r) => r.id).filter((id): id is string => Boolean(id))),
    cut: rows.length > CONTEXT_READ_LIMIT,
  };
}

const readPerson = (caller: DomainCaller, workerId: string | null, focusRange?: WorkRange): Promise<WorkIntelligence | null> =>
  workerId === null
    ? Promise.resolve(null)
    : // A read that throws is a failed read (null → UNKNOWN), never an empty model.
      loadWorkIntelligence(caller, workerId, focusRange ? { focusRange } : {}).catch(() => null);

/** Part 1: the work of a team (or the whole organization) over a window. */
export async function loadTeamPeriodWork(input: {
  readonly organizationId: string;
  readonly scope: TeamWorkScope;
  readonly window: WorkRange;
  /** The roster read returned as many rows as it may read. */
  readonly rosterCapped: boolean;
}): Promise<TeamPeriodWork | null> {
  const caller = await callerActingFor(input.organizationId);
  if (!caller) return null;
  const supabase = caller.supabase as SupabaseClient;
  const people = input.scope.people.slice(0, TEAM_PERIOD_MAX);
  const [contexts, plan, readings] = await Promise.all([
    readOrganizationContextIds(supabase, input.organizationId, people.map((p) => p.profileId)).catch(() => null),
    listWorkPlanEntries({
      rangeStart: input.window.startIso,
      rangeEnd: input.window.endIso,
      organizationId: input.organizationId,
    }).catch(() => null),
    mapBounded(people, READ_CONCURRENCY, (p) => readPerson(caller, p.workerId, input.window)),
  ]);
  return buildTeamPeriodWork({
    window: input.window,
    members: people.map((p, i) => ({ ...p, wi: readings[i] ?? null })),
    scopeTotal: input.scope.people.length,
    rosterCapped: input.rosterCapped,
    outsideOrganization: input.scope.outsideOrganization,
    organizationContextIds: contexts?.ids ?? null,
    contextsCut: contexts?.cut ?? false,
    plan,
    organizationId: input.organizationId,
  });
}

/**
 * The active organization's own open needs that STATE their requirements:
 * the one need-assembly path (`buildNeedFromRequestRow`) over the workspace's
 * rows (`demandsOfWorkspaceFilter`, the rule scouting and the roster-person
 * fit use). `null` = the read failed (the entry point is then not offered:
 * nothing is known to compare against).
 */
export async function listStatedNeeds(organizationId: string): Promise<NeedForComparison[] | null> {
  const caller = await callerActingFor(organizationId);
  if (!caller) return null;
  const supabase = caller.supabase as SupabaseClient;
  const res = await db(supabase)
    .from("customer_requests")
    .select("id, title, status, need_summary, role_or_work_type, notes, country, location, language_requirement, payload, kind, created_at")
    .or(demandsOfWorkspaceFilter(caller.userId, organizationId))
    .order("created_at", { ascending: false })
    .order("id")
    .limit(NEED_READ_LIMIT);
  if (res.error || !Array.isArray(res.data)) return null;

  // The curated ESCO bridge, as the roster-person fit reads it: a need whose
  // author picked ESCO entries states its requirements too.
  const escoUriToSlug = new Map<string, string>();
  const bridge = await db(supabase).from("skills").select("slug, esco_uri").not("esco_uri", "is", null);
  if (!bridge.error) {
    for (const b of (bridge.data ?? []) as { slug: string | null; esco_uri: string | null }[]) {
      if (b.slug && b.esco_uri) escoUriToSlug.set(b.esco_uri, b.slug);
    }
  }

  const out: NeedForComparison[] = [];
  for (const r of res.data as Record<string, unknown>[]) {
    if (!isLabourDemandRow({ kind: (r.kind as string | null) ?? null, payload: r.payload })) continue;
    if (CLOSED_NEED_STATUSES.has(String(r.status ?? "").trim().toLowerCase())) continue;
    const built = buildNeedFromRequestRow(
      {
        title: (r.title as string | null) ?? null,
        need_summary: (r.need_summary as string | null) ?? null,
        role_or_work_type: (r.role_or_work_type as string | null) ?? null,
        notes: (r.notes as string | null) ?? null,
        country: (r.country as string | null) ?? null,
        location: (r.location as string | null) ?? null,
        language_requirement: (r.language_requirement as string | null) ?? null,
        payload: r.payload,
      },
      escoUriToSlug,
    );
    const time = built.need.structuredV2?.time;
    const need = statedNeed({
      id: r.id as string,
      title: (r.title as string | null) ?? null,
      skillSlugs: built.need.skillIds ?? [],
      source: built.source,
      startIso: toIsoDay(time?.start_earliest ?? null),
      endIso: toIsoDay(time?.end_date ?? null),
    });
    if (need) out.push(need);
  }
  return out;
}

/** Part 2: two teams of this organization beside one of its stated needs. */
export async function loadTeamNeedComparison(input: {
  readonly organizationId: string;
  readonly need: NeedForComparison;
  /** The two teams, in the order the manager picked them. */
  readonly teams: readonly TeamWorkScope[];
}): Promise<TeamNeedComparison | null> {
  const caller = await callerActingFor(input.organizationId);
  if (!caller) return null;
  const teams = input.teams.filter((t) => t.kind === "team" && t.teamId !== null);
  if (teams.length !== input.teams.length) return null;

  // One reading per PERSON, even when a person is in both teams.
  const people = new Map<string, TeamScopePerson>();
  for (const t of teams) for (const p of t.people.slice(0, TEAM_PERIOD_MAX)) people.set(p.profileId, p);
  const list = [...people.values()].slice(0, TEAM_PERIOD_MAX);
  const workerIds = list.map((p) => p.workerId).filter((id): id is string => id !== null);
  const dated = input.need.startIso !== null;
  const [readings, absences, commitments] = await Promise.all([
    mapBounded(list, READ_CONCURRENCY, (p) => readPerson(caller, p.workerId)),
    dated
      ? getEmployerWorkerAvailability(undefined, { endingOnOrAfter: input.need.startIso! }).catch(() => null)
      : Promise.resolve(null),
    dated && workerIds.length > 0 ? getEmployerWorkerCommitments(workerIds).catch(() => null) : Promise.resolve(null),
  ]);
  const wiByProfile = new Map(list.map((p, i) => [p.profileId, readings[i] ?? null] as const));

  return buildTeamNeedComparison({
    need: input.need,
    viewerProfileId: caller.userId,
    absences,
    commitments: dated && workerIds.length === 0 ? { status: "ok", commitments: [], undatedProjects: [] } : commitments,
    teams: teams.map((t) => ({
      teamId: t.teamId!,
      name: t.teamName ?? "",
      outsideOrganization: t.outsideOrganization,
      members: t.people.slice(0, TEAM_PERIOD_MAX).map((p) => ({ ...p, wi: wiByProfile.get(p.profileId) ?? null })),
    })),
  });
}
