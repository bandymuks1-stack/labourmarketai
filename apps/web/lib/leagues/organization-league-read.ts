import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getWorkspaceContext } from "@/lib/company/active-organization";
import { isEmployerContextFailure, requireEmployerCompany } from "@/lib/company/employer-company-context";
import {
  JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
  JOURNAL_ENTRY_METRICS_EMBED,
  liveJournalEntriesOnly,
  readAllPages,
} from "@/lib/journal/journal-list-core";
import { WORKER_NAME_FIELDS } from "@/lib/journal/worker-name";
import {
  deriveOrganizationLeague,
  type LeagueMeasure,
  type LeaguePeriodKey,
  type LeagueTeamInput,
  type OrganizationLeague,
} from "@/lib/leagues/divisions";
import { leaguePeopleFrom, type LeagueEntryRow } from "@/lib/leagues/league-entries";
import { rowWorkspaceOf } from "@/lib/navigation/workspace-href";
import { createClient } from "@/lib/supabase/server";
import { viewerWorkToday } from "@/lib/time/viewer-day";

/**
 * THE LEAGUE OF THE ORGANIZATION THE CALLER ACTS FOR — read side.
 *
 * SCOPE. The organization comes from `requireEmployerCompany()`, the one
 * fail-closed resolver; no id is accepted from the caller. The entries are
 * those recorded against the organization's own engagements, and the
 * org-manager branch of `journal_entries` RLS decides what comes back: a
 * person's work for another organization, or for themselves, never enters.
 * A division shown here is therefore the person's work IN THIS ORGANIZATION,
 * and the surface says so. No admin client, no widened policy, no write.
 *
 * MINIMUM NECESSARY. Ids, dates, review rows and metric rows only, exactly
 * the projection the organization's hours report already reads
 * (`journal-window-report.ts`); never the entry text or photos.
 *
 * UNKNOWN IS NOT ZERO. A failed read is `unavailable`; a read that stopped at
 * its ceiling is `partial` and states no division (a step read from part of
 * a history could be too low). Teams or projects that could not be read leave
 * their own part unknown and the rest standing.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

const CONTEXT_READ_LIMIT = 500;
/** UUID batches stay below the PostgREST URL limit. */
const ID_CHUNK = 75;
/** The most entry rows one league reading may rest on. */
const ENTRY_CEILING = 20_000;
const TEAM_READ_LIMIT = 20;
const MEMBERSHIP_READ_LIMIT = 1000;

export type OrganizationLeagueRead =
  | {
      readonly status: "ok";
      readonly organizationName: string;
      /** The finished projects the league counts, by id. */
      readonly finishedProjects: ReadonlyMap<string, FinishedProject>;
      readonly league: OrganizationLeague;
      /** `unknown` = the teams could not be read; the people part stands. */
      readonly teams: "read" | "unknown";
    }
  | { readonly status: "unavailable"; readonly reason: "not-authed" | "no-org" | "error" | "partial" };

const dayOf = (ts: string | null | undefined): string | null =>
  typeof ts === "string" && ts.length >= 10 ? ts.slice(0, 10) : null;

function chunksOf<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The caller's teams and when each person was a member. `null` = unreadable. */
async function readTeams(
  supabase: SupabaseClient,
  userId: string,
  personKeyByProfileId: ReadonlyMap<string, string>,
): Promise<LeagueTeamInput[] | null> {
  // A team is an `organizations` row of type `team` owned by the caller; its
  // members are the `employee` engagements in it (`lib/company/team-brigades.ts`).
  // ACCESS: the same rule as the people page's team work (FN-3.7): a viewer
  // reads THEIR OWN teams, whatever governance role they hold in the
  // organization. No column ties a team to a company, so another manager's
  // teams are never read here, and RLS decides the memberships. Only hours
  // recorded in THIS organization count (people without entries here drop).
  const teamRes = await asAny(supabase)
    .from("organizations")
    .select("id, display_name, legal_name")
    .eq("owner_profile_id", userId)
    .eq("organization_type", "team")
    .is("archived_at", null)
    .order("created_at", { ascending: true })
    .limit(TEAM_READ_LIMIT);
  if (teamRes.error || !Array.isArray(teamRes.data)) return null;
  const teamRows = teamRes.data as { id: string; display_name: string | null; legal_name: string | null }[];
  if (teamRows.length === 0) return [];

  // Every membership, ended ones included: work done as a member stays the
  // team's after the person leaves.
  const memberRes = await asAny(supabase)
    .from("engagement_contexts")
    .select("organization_id, profile_id, started_at, ended_at, created_at, status")
    .in("organization_id", teamRows.map((t) => t.id))
    .eq("relationship_slug", "employee")
    .limit(MEMBERSHIP_READ_LIMIT);
  if (memberRes.error || !Array.isArray(memberRes.data)) return null;
  const rows = memberRes.data as {
    organization_id: string | null;
    profile_id: string | null;
    started_at: string | null;
    ended_at: string | null;
    created_at: string | null;
    status: string | null;
  }[];
  if (rows.length >= MEMBERSHIP_READ_LIMIT) return null;

  return teamRows.map((team) => ({
    teamId: team.id,
    name: team.display_name?.trim() || team.legal_name?.trim() || "—",
    memberships: rows.flatMap((r) => {
      if (r.organization_id !== team.id || !r.profile_id) return [];
      const personKey = personKeyByProfileId.get(r.profile_id);
      // No entry in this organization: nothing of theirs to count here.
      if (!personKey) return [];
      const toIso = dayOf(r.ended_at);
      // Ended with no stated end day: the membership cannot be placed.
      if (r.status === "ended" && toIso === null) return [];
      return [{ personKey, fromIso: dayOf(r.started_at) ?? dayOf(r.created_at), toIso }];
    }),
  }));
}

/** Which of `projectIds` are finished. `null` = unreadable. */
async function readFinishedProjects(
  supabase: SupabaseClient,
  projectIds: readonly string[],
): Promise<ReadonlyMap<string, FinishedProject> | null> {
  const finished = new Map<string, FinishedProject>();
  const { workspaces } = await getWorkspaceContext();
  for (const chunk of chunksOf(projectIds, ID_CHUNK)) {
    // `completed` is the project lifecycle's terminal state.
    const res = await asAny(supabase).from("projects").select("id, title, organization_id").in("id", chunk).eq("status", "completed");
    if (res.error || !Array.isArray(res.data)) return null;
    for (const row of res.data as { id: string; title: string | null; organization_id: string | null }[]) {
      finished.set(row.id, { title: row.title?.trim() || null, workspaceId: rowWorkspaceOf(row.organization_id, workspaces) });
    }
  }
  return finished;
}

/** A finished project opens in ITS organization, which need not be the
 *  league's; `title` null = the project has none. */
export type FinishedProject = { readonly title: string | null; readonly workspaceId: string | null };

export async function readOrganizationLeague(opts: {
  readonly period: LeaguePeriodKey;
  readonly orderBy: LeagueMeasure;
}): Promise<OrganizationLeagueRead> {
  const employer = await requireEmployerCompany();
  if (!employer.ok) {
    if (employer.reason === "unauthenticated") return { status: "unavailable", reason: "not-authed" };
    return { status: "unavailable", reason: isEmployerContextFailure(employer.reason) ? "error" : "no-org" };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "unavailable", reason: "not-authed" };

  // The organization's engagement contexts: the spine its entries hang on.
  // Ended engagements stay: work recorded under one still happened here.
  const ctxRes = await asAny(supabase)
    .from("engagement_contexts")
    .select("id")
    .eq("organization_id", employer.organizationId)
    .limit(CONTEXT_READ_LIMIT);
  if (ctxRes.error || !Array.isArray(ctxRes.data)) return { status: "unavailable", reason: "error" };
  const contextIds = (ctxRes.data as { id: string }[]).map((r) => r.id);
  if (contextIds.length >= CONTEXT_READ_LIMIT) return { status: "unavailable", reason: "partial" };

  const select = [
    `id, worker_id, created_at, correction_of, engagement_context_id, project_id, workers(${WORKER_NAME_FIELDS}), subject:workers(profile_id)`,
    JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
    JOURNAL_ENTRY_METRICS_EMBED,
  ].join(", ");
  const rows: LeagueEntryRow[] = [];
  for (const chunk of chunksOf(contextIds, ID_CHUNK)) {
    const read = await readAllPages<LeagueEntryRow>(() =>
      // Live entries only: the one rule of `journal-list-core.ts`.
      liveJournalEntriesOnly(
        asAny(supabase).from("journal_entries").select(select).in("engagement_context_id", chunk),
      )
        // A total order, so the pages never repeat or skip a row.
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    );
    if (read.error) return { status: "unavailable", reason: "error" };
    rows.push(...read.rows);
    if (read.truncated || rows.length > ENTRY_CEILING) return { status: "unavailable", reason: "partial" };
  }

  const people = leaguePeopleFrom(rows);
  const [today, teams, finishedProjects] = await Promise.all([
    viewerWorkToday(),
    readTeams(supabase, user.id, people.personKeyByProfileId),
    readFinishedProjects(supabase, people.projectIds),
  ]);

  return {
    status: "ok",
    organizationName: employer.organizationName,
    finishedProjects: finishedProjects ?? new Map(),
    teams: teams === null ? "unknown" : "read",
    league: deriveOrganizationLeague({
      members: people.members,
      teams: teams ?? [],
      todayIso: today.todayIso,
      horizonIso: today.horizonIso,
      period: opts.period,
      orderBy: opts.orderBy,
      finishedProjectIds: finishedProjects === null ? null : new Set(finishedProjects.keys()),
    }),
  };
}
