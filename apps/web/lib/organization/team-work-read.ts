import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import type { CompanyRoster } from "@/lib/company/people-outside-teams";
import { isLabourDemandRow } from "@/lib/demand/market-direction";
import type { DomainCaller } from "@/lib/domain/caller";
import { loadWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import type { WorkIntelligence, WorkRange } from "@/lib/journal/work-intelligence";
import {
  ORGANIZATION_OPEN_NEEDS_LIMIT,
  organizationHasOpenNeed,
  readOrganizationOpenNeeds,
} from "@/lib/market/organization-open-needs-read";
import { toIsoDay } from "@/lib/planning/planning-model";
import { listWorkPlanEntries } from "@/lib/planning/work-plan";
import { checkWorkersReservation } from "@/lib/planning/worker-reservation";
import { createClient } from "@/lib/supabase/server";

import {
  buildTeamNeedComparison,
  needWindow,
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
/** One request answers at most 1000 rows: 999 and one more to see a cut. */
const CONTEXT_READ_LIMIT = 999;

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
 *
 * The read is spent on the people the screen will SHOW: the first
 * `TEAM_PERIOD_MAX` roster people of each asked team (`askedTeams`: the
 * member profile ids of the team, or of the two teams, the manager picked),
 * or of the whole roster when no team is asked.
 */
export async function rosterScopePeople(
  roster: CompanyRoster | null,
  known: readonly { readonly profileId: string; readonly workerId: string }[],
  askedTeams: readonly (readonly string[])[] = [],
): Promise<TeamScopePerson[]> {
  if (!roster) return [];
  const workerByProfile = new Map(known.map((k) => [k.profileId, k.workerId]));
  const rosterIds = roster.people.map((p) => p.profileId);
  const shown =
    askedTeams.length > 0
      ? askedTeams.flatMap((members) => {
          const inTeam = new Set(members);
          return rosterIds.filter((id) => inTeam.has(id)).slice(0, TEAM_PERIOD_MAX);
        })
      : rosterIds.slice(0, TEAM_PERIOD_MAX);
  const missing = [...new Set(shown)].filter((id) => !workerByProfile.has(id));
  if (missing.length > 0) {
    const supabase = await createClient();
    const { data, error } = await db(supabase)
      .from("workers")
      .select("id, profile_id")
      .in("profile_id", missing)
      // One worker row per person asked about: at most TEAM_PERIOD_MAX a team.
      .limit(missing.length);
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

/** The organization's needs this screen may compare against. */
export type StatedNeedsRead = {
  readonly needs: readonly NeedForComparison[];
  /** The organization has more open needs than were read: the picker holds
   *  those among its newest `limit`, and says so. */
  readonly mayBeCut: boolean;
  readonly limit: number;
};

/**
 * The active organization's own open needs that STATE their requirements,
 * from THE one needs read (`readOrganizationOpenNeeds`: the workspace's open
 * rows, the one assembly; shared with the roster-person fit). `null` = the
 * read failed, or the organization is not the active one (nothing is known
 * to compare against).
 */
export async function listStatedNeeds(organizationId: string): Promise<StatedNeedsRead | null> {
  const caller = await callerActingFor(organizationId);
  if (!caller) return null;
  const read = await readOrganizationOpenNeeds(caller.supabase as SupabaseClient, {
    userId: caller.userId,
    organizationId,
  });
  if (read.kind !== "ok") return null;

  const needs: NeedForComparison[] = [];
  for (const r of read.needs) {
    // These needs carry no status: the read above already leaves drafts out.
    if (!isLabourDemandRow({ kind: r.kind, payload: r.payload })) continue;
    const time = r.built.need.structuredV2?.time;
    const need = statedNeed({
      id: r.id,
      title: r.title,
      skillSlugs: r.built.need.skillIds ?? [],
      source: r.built.source,
      startIso: toIsoDay(time?.start_earliest ?? null),
      endIso: toIsoDay(time?.end_date ?? null),
      // Picked ESCO entries the catalogue does not bridge stay in the need
      // (`escoSkillUris`): they cannot be a row of this screen, so they are
      // counted and said, never dropped.
      outsideCatalogue: new Set(r.built.need.escoSkillUris ?? []).size,
    });
    if (need) needs.push(need);
  }
  return { needs, mayBeCut: read.mayBeCut, limit: ORGANIZATION_OPEN_NEEDS_LIMIT };
}

/**
 * Is there ANYTHING to compare against? The cheap question the People
 * screen asks before it offers the way in: one id, no payload, no catalogue
 * read. The comparison screen itself reads the needs. `false` also when the
 * read failed or the organization is not the active one.
 */
export async function hasOpenNeedToCompare(organizationId: string): Promise<boolean> {
  const caller = await callerActingFor(organizationId);
  if (!caller) return false;
  return (
    (await organizationHasOpenNeed(caller.supabase as SupabaseClient, { userId: caller.userId, organizationId })) === true
  );
}

/** Part 2: two teams of this organization beside one of its stated needs. */
export async function loadTeamNeedComparison(input: {
  readonly organizationId: string;
  readonly need: NeedForComparison;
  /** The two teams, in the order the manager picked them. */
  readonly teams: readonly TeamWorkScope[];
  /** The viewer's own day, as the page resolved it; null = not known. */
  readonly todayIso: string | null;
}): Promise<TeamNeedComparison | null> {
  const caller = await callerActingFor(input.organizationId);
  if (!caller) return null;
  const teams = input.teams.filter((t) => t.kind === "team" && t.teamId !== null);
  if (teams.length !== input.teams.length) return null;

  // Each team shows at most TEAM_PERIOD_MAX of its people and says "N of M"
  // past that. EVERY person shown is read and asked about: one reading per
  // PERSON even when a person is in both teams, and one reservation check
  // over all of them, so nobody on the screen is answered for without
  // having been asked.
  const shown = (t: TeamWorkScope): readonly TeamScopePerson[] => t.people.slice(0, TEAM_PERIOD_MAX);
  const people = new Map<string, TeamScopePerson>();
  for (const t of teams) for (const p of shown(t)) people.set(p.profileId, p);
  const list = [...people.values()];
  const workerIds = [...new Set(list.map((p) => p.workerId).filter((id): id is string => id !== null))];
  // From today for a need that has already begun: what is over holds nobody.
  const window = needWindow(input.need, toIsoDay(input.todayIso));
  const [readings, verdicts] = await Promise.all([
    mapBounded(list, READ_CONCURRENCY, (p) => readPerson(caller, p.workerId)),
    // THE one reservation rule over the need's own dates (approved leave and
    // dated commitments, with its own unknown states). A check that throws
    // is no verdict for anyone: unknown, never "nothing recorded".
    window && workerIds.length > 0
      ? checkWorkersReservation({ workerIds, window }).catch(() => null)
      : Promise.resolve(null),
  ]);
  const wiByProfile = new Map(list.map((p, i) => [p.profileId, readings[i] ?? null] as const));

  return buildTeamNeedComparison({
    need: input.need,
    verdicts,
    teams: teams.map((t) => ({
      teamId: t.teamId!,
      name: t.teamName ?? "",
      outsideOrganization: t.outsideOrganization,
      rosterPeople: t.people.length,
      members: shown(t).map((p) => ({ ...p, wi: wiByProfile.get(p.profileId) ?? null })),
    })),
  });
}
