import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { authorityForWorkspace } from "@/lib/company/organization-authority";
import type { WorkspaceInfo } from "@/lib/company/organization-switch";
import {
  PUBLIC_DEMAND_LIMIT,
  demandCountFor,
  publicDemandRead,
} from "@/lib/market/public-demand";

/**
 * Education programmes / cohorts — institution-side read (Track C slice 2,
 * migration 20260903120000, RED batch B).
 *
 * Reads only what the institution owns: its programmes, cohorts and
 * membership PAIRS (cohort, profile), plus the names/e-mails it typed itself
 * on the invitations those learners accepted (`invitations.accepted_by_
 * profile_id` → `invited_name`). No learner journal, skills or profile is
 * read (least-privilege ruling 2026-08-27). Demand per programme comes from
 * `count_public_vacancies_by_profession_v1` (authenticated callers only;
 * counts per profession, no vacancy row) — read through the shared
 * `lib/market/public-demand` rule, which decides whether an absent profession
 * is a measured zero or an unmeasured unknown.
 *
 * Honest degradation (batch 20260903120000 is applied in production):
 * `unavailable` on any other failure — never an empty list pretending.
 */

export interface CohortMemberRow {
  readonly profileId: string;
  readonly status: "active" | "left";
  /** The name the institution typed on the accepted invitation, else the e-mail. */
  readonly label: string;
}

/** A learner's own request to join (J-12): the name they typed, never their profile. */
export interface CohortJoinRequestRow {
  readonly profileId: string;
  readonly label: string;
  readonly note: string | null;
  readonly requestedAt: string | null;
}

export interface CohortRow {
  readonly id: string;
  readonly name: string;
  readonly startsOn: string | null;
  readonly endsOn: string | null;
  readonly members: readonly CohortMemberRow[];
  /** Learners may find this group and ask to join; `null` = this database has no join requests yet. */
  readonly joinRequestsOpen: boolean | null;
  readonly requests: readonly CohortJoinRequestRow[];
  /**
   * The waiting-request list came back with the server's whole embedded-row
   * cap, so more may wait than are listed: the section says the list may be
   * incomplete instead of presenting it as every request.
   */
  readonly requestsMayBeIncomplete: boolean;
}

/**
 * ONE MEMBERSHIP ROW, SEVERAL STATES (migration 20261102160000). A join
 * request is the same (cohort, profile) row before the institution decides, so
 * the roster and the request list are split here and nowhere else: only
 * `active` / `left` rows are members; `requested` rows are open requests;
 * `declined` / `withdrawn` rows are history and show in neither. Before that
 * migration a requested row could not exist, and treating an unknown state as
 * `active` would have counted a request as a member.
 *
 * A MEMBER is named by what the institution typed on its own invitation, else
 * the name the learner typed on their request. A REQUEST is named only by what
 * the learner typed on it — the card says exactly that ("typed by the learner,
 * not checked"), so an older invitation name must never stand in for it. Never
 * anything read from the profile.
 */
export function splitCohortMembers(
  rows: ReadonlyArray<Record<string, unknown>>,
  labelByProfile: ReadonlyMap<string, string>,
): { members: CohortMemberRow[]; requests: CohortJoinRequestRow[] } {
  const members: CohortMemberRow[] = [];
  const requests: CohortJoinRequestRow[] = [];
  for (const m of rows) {
    const profileId = String(m.profile_id);
    const status = String(m.status);
    const typed = typeof m.request_label === "string" && m.request_label.trim() ? m.request_label.trim() : null;
    if (status === "active" || status === "left")
      members.push({ profileId, status, label: labelByProfile.get(profileId) ?? typed ?? profileId.slice(0, 8) });
    else if (status === "requested")
      requests.push({
        profileId,
        label: typed ?? profileId.slice(0, 8),
        note: typeof m.request_note === "string" && m.request_note.trim() ? m.request_note.trim() : null,
        requestedAt: typeof m.requested_at === "string" ? m.requested_at : null,
      });
  }
  return { members, requests };
}

export interface ProgramRow {
  readonly id: string;
  readonly name: string;
  readonly targetProfessionSlug: string | null;
  readonly educationTypeSlug: string | null;
  readonly description: string | null;
  /** Active public vacancies for the target profession (imported market data). */
  readonly demandCount: number | null;
  readonly cohorts: readonly CohortRow[];
}

/** A learner the institution may assign: accepted its student invitation. */
export interface AssignableLearner {
  readonly profileId: string;
  readonly label: string;
}

/**
 * WHO MAY ACTUALLY BE PUT IN A COHORT.
 *
 * `set_education_cohort_member_v1` admits a profile only while an ACTIVE
 * `student` engagement context links it to this organisation — membership
 * never creates a relationship the learner did not accept. The offered list
 * used to come from accepted INVITATIONS alone, and an invitation row is
 * permanent: once a learner's student relationship ended, their name stayed
 * in the dropdown forever and choosing it raised `not_a_linked_learner`
 * (42501), which the action surface renders as "forbidden". The product
 * offered a name and then refused its own offer.
 *
 * The two sources are kept in their proper roles rather than merged:
 *   · ELIGIBILITY is the canonical relationship (`engagement_contexts`,
 *     `status = 'active'`) — the exact predicate the RPC enforces;
 *   · the LABEL is still only what the institution typed on the invitation
 *     it sent, so the least-privilege ruling of 2026-08-27 is untouched. A
 *     person the institution cannot already name is not named here.
 *
 * Both halves are required, so this is an INTERSECTION. A learner with a
 * live relationship but no invitation the institution can read stays out:
 * inventing a label for them would disclose more than the ruling allows,
 * and the count in the learners section — which is a count, not a roster —
 * remains the honest place that person is visible.
 */
export function eligibleLearners(
  labelByProfile: ReadonlyMap<string, string>,
  activeStudentProfileIds: ReadonlySet<string>,
): readonly AssignableLearner[] {
  const out: AssignableLearner[] = [];
  for (const [profileId, label] of labelByProfile) {
    if (activeStudentProfileIds.has(profileId)) out.push({ profileId, label });
  }
  return out;
}

export type InstitutionProgramsRead =
  | {
      readonly status: "ok";
      readonly programs: readonly ProgramRow[];
      readonly assignable: readonly AssignableLearner[];
      /**
       * Whether the caller may see and change cohort MEMBERSHIP: the
       * institution's own owner / admin / manager (J-12 decider basis,
       * `is_education_cohort_internal_decider_v1`). An external manager reads
       * programmes and cohorts but no membership row, so for them every
       * cohort's `members` / `requests` are empty because they are NOT KNOWN —
       * never "0 members" (SEP-7, UNKNOWN != ZERO). Callers must check this.
       */
      readonly membersVisible: boolean;
      /**
       * The programmes (100) or groups (300) read came back at its bound, so
       * groups past it are not in `programs`: a view narrowed to waiting
       * requests may not say "none wait" when it finds none.
       */
      readonly listMayBeIncomplete: boolean;
    }
  | { readonly status: "unavailable" };

const MISSING = new Set(["42P01", "PGRST205", "42883", "PGRST202"]);
export function isMissingSchemaCode(code: string | undefined | null): boolean {
  return !!code && MISSING.has(code);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

const COHORT_COLUMNS = "id, program_id, name, starts_on, ends_on, archived_at";
const JOIN_COLUMNS = "join_requests_open, education_cohort_members(profile_id, status, request_label, request_note, requested_at)";
/**
 * The brief's count needs the group and each membership row's status, never
 * who asked or what they wrote: no profile id, learner name or note is read.
 */
const JOIN_REQUEST_COUNT_COLUMNS = "id, education_cohort_members(status)";
/**
 * The page's own waiting-request read: what the request card shows (the name
 * and note the learner typed), read apart from the roster so that older
 * member rows never use up the embedded-row cap before a new request.
 */
const JOIN_REQUEST_COLUMNS = "id, education_cohort_members(profile_id, status, request_label, request_note, requested_at)";

/**
 * Reads the cohorts with the join-request columns, and falls back to the
 * columns every database has when they do not exist yet (42703: migration
 * 20261102160000 not applied). The fallback keeps the whole section working
 * and marks join requests as not available — never as "closed".
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readCohorts(supabase: SupabaseClient, programIds: readonly string[], narrowColumns?: string): Promise<any> {
  const query = (columns: string, limit = COHORTS_READ_LIMIT) =>
    asAny(supabase)
      .from("education_cohorts")
      .select(columns)
      .in("program_id", programIds)
      .is("archived_at", null)
      .order("created_at", { ascending: true })
      .limit(limit);
  // A caller that needs only some columns (the brief's count) asks for those
  // and nothing else: same groups, same order. It reads ONE group past the
  // groups bound, so a read with more is known to be cut. Each group's
  // membership rows are only its WAITING requests, at most the server's
  // embedded-row cap (PostgREST returns at most 1,000 embedded rows however
  // many are asked for, so "one row more" can never come back): a group that
  // returns the whole cap may have been cut (`membershipReadMayBeCut`).
  if (narrowColumns) {
    return query(narrowColumns, COHORTS_READ_LIMIT + 1)
      .eq("education_cohort_members.status", "requested")
      .limit(MEMBERSHIP_ROWS_CAP, { referencedTable: "education_cohort_members" });
  }
  // The roster read: members only (`active` / `left`). Waiting requests have
  // their own read above, so they are neither cut by nor cutting this cap.
  const roster = (columns: string) => query(columns).in("education_cohort_members.status", ["active", "left"]);
  const full = await roster(`${COHORT_COLUMNS}, ${JOIN_COLUMNS}`);
  if (!full.error || full.error.code !== "42703") return full;
  return roster(`${COHORT_COLUMNS}, education_cohort_members(profile_id, status)`);
}

/** The page's read bounds: live programmes, and live cohorts across them. */
const PROGRAMS_READ_LIMIT = 100;
const COHORTS_READ_LIMIT = 300;

/**
 * The institution's live programmes, oldest first, at most 100 — ONE query
 * shape for the programmes section and for the brief's request count, so the
 * count never covers programmes the page does not show (or the reverse).
 */
function readActivePrograms(
  supabase: SupabaseClient,
  organizationId: string,
  columns: string,
  limit: number = PROGRAMS_READ_LIMIT,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  return asAny(supabase)
    .from("education_programs")
    .select(columns)
    .eq("organization_id", organizationId)
    .is("archived_at", null)
    .order("created_at", { ascending: true })
    .limit(limit);
}

export async function readInstitutionPrograms(organizationId: string): Promise<InstitutionProgramsRead> {
  const supabase = await createClient();

  const programsRes = await readActivePrograms(
    supabase,
    organizationId,
    "id, name, target_profession_slug, education_type_slug, description, archived_at",
  );
  if (programsRes.error) {
    return { status: "unavailable" };
  }
  const programRows = (programsRes.data ?? []) as Array<Record<string, unknown>>;
  const programIds = programRows.map((p) => String(p.id));

  const [cohortsRes, requestsRes, invRes, ctxRes, demandRes, deciderRes] = await Promise.all([
    programIds.length === 0
      ? Promise.resolve({ data: [], error: null })
      : readCohorts(supabase, programIds),
    // The waiting requests, read on their own (status = requested, the same
    // groups and embedded-row cap as the brief's count), so a group with many
    // older member rows still lists the request the brief counted.
    programIds.length === 0
      ? Promise.resolve({ data: [], error: null })
      : readCohorts(supabase, programIds, JOIN_REQUEST_COLUMNS),
    asAny(supabase)
      .from("invitations")
      .select("accepted_by_profile_id, invited_name, invited_email")
      .eq("organization_id", organizationId)
      .eq("relationship_slug", "student")
      .eq("status", "accepted")
      .not("accepted_by_profile_id", "is", null)
      .limit(500),
    // The eligibility half. RLS on `engagement_contexts` already admits
    // `manages_organization(organization_id)`, which is the same authority
    // the learners section uses for its COUNT of these rows — so reading the
    // profile ids of THIS organisation's active students widens nothing.
    asAny(supabase)
      .from("engagement_contexts")
      .select("profile_id")
      .eq("organization_id", organizationId)
      .eq("relationship_slug", "student")
      .eq("status", "active")
      .limit(500),
    asAny(supabase).rpc("count_public_vacancies_by_profession_v1", { p_limit: PUBLIC_DEMAND_LIMIT }),
    asAny(supabase).rpc("is_education_cohort_internal_decider_v1", { p_org: organizationId }),
  ]);
  // A failed or missing answer is "not visible", never "visible with zero".
  const membersVisible = !deciderRes.error && deciderRes.data === true;
  // A failed eligibility read is `unavailable`, not an empty dropdown: an
  // empty list here reads as "this institution has no learners", which is a
  // different and false statement (SEP-7, UNKNOWN != ZERO).
  if (cohortsRes.error || invRes.error || ctxRes.error) return { status: "unavailable" };
  // Missing join-request columns (42703, migration not applied) mean no request
  // can exist yet; any other failure is not "no requests".
  if (requestsRes.error && requestsRes.error.code !== "42703") return { status: "unavailable" };
  const requestRowsByCohort = new Map<string, Array<Record<string, unknown>>>();
  for (const c of (requestsRes.error ? [] : (requestsRes.data ?? [])) as Array<Record<string, unknown>>) {
    requestRowsByCohort.set(String(c.id), (c.education_cohort_members ?? []) as Array<Record<string, unknown>>);
  }

  const labelByProfile = new Map<string, string>();
  for (const r of (invRes.data ?? []) as Array<Record<string, unknown>>) {
    const pid = String(r.accepted_by_profile_id);
    if (!labelByProfile.has(pid)) {
      labelByProfile.set(pid, String(r.invited_name ?? r.invited_email ?? pid.slice(0, 8)));
    }
  }
  // One rule, shared with the learning compass: absence is a zero only when
  // the list came back shorter than the limit it asked for (lib/market/public-demand).
  const demand = demandRes.error
    ? null
    : publicDemandRead(
        (demandRes.data ?? []) as Array<Record<string, unknown>>,
        PUBLIC_DEMAND_LIMIT,
      );

  const cohortsByProgram = new Map<string, CohortRow[]>();
  for (const c of (cohortsRes.data ?? []) as Array<Record<string, unknown>>) {
    const requestRows = requestRowsByCohort.get(String(c.id)) ?? [];
    const { members } = membersVisible
      ? splitCohortMembers((c.education_cohort_members ?? []) as Array<Record<string, unknown>>, labelByProfile)
      : { members: [] };
    // The two reads run in parallel: a learner accepted in between is shown once, as a member.
    const activeIds = new Set(members.filter((m) => m.status === "active").map((m) => m.profileId));
    const requests = membersVisible
      ? splitCohortMembers(requestRows, labelByProfile).requests.filter((r) => !activeIds.has(r.profileId))
      : [];
    const row: CohortRow = {
      id: String(c.id),
      name: String(c.name),
      startsOn: (c.starts_on as string | null) ?? null,
      endsOn: (c.ends_on as string | null) ?? null,
      members,
      joinRequestsOpen: typeof c.join_requests_open === "boolean" ? c.join_requests_open : null,
      requests,
      requestsMayBeIncomplete:
        membersVisible && membershipReadMayBeCut([{ education_cohort_members: requestRows }]),
    };
    const key = String(c.program_id);
    cohortsByProgram.set(key, [...(cohortsByProgram.get(key) ?? []), row]);
  }

  const programs: ProgramRow[] = programRows.map((p) => {
    const slug = (p.target_profession_slug as string | null) ?? null;
    return {
      id: String(p.id),
      name: String(p.name),
      targetProfessionSlug: slug,
      educationTypeSlug: (p.education_type_slug as string | null) ?? null,
      description: (p.description as string | null) ?? null,
      demandCount: demandCountFor(slug, demand),
      cohorts: cohortsByProgram.get(String(p.id)) ?? [],
    };
  });

  const activeStudentProfileIds = new Set<string>(
    ((ctxRes.data ?? []) as Array<Record<string, unknown>>).map((r) => String(r.profile_id)),
  );
  const assignable = eligibleLearners(labelByProfile, activeStudentProfileIds);

  const listMayBeIncomplete =
    programRows.length >= PROGRAMS_READ_LIMIT || ((cohortsRes.data ?? []) as unknown[]).length >= COHORTS_READ_LIMIT;
  return { status: "ok", programs, assignable, membersVisible, listMayBeIncomplete };
}

/**
 * The in-page target of one group's waiting join requests on the programmes
 * view. It sits on the group's own row, rendered whether or not a request is
 * still waiting, so a link followed after the last request was answered still
 * lands on that group.
 */
export function cohortJoinRequestsAnchorId(cohortId: string): string {
  return `cohort-join-requests-${cohortId}`;
}

/**
 * The programmes view's filter to the groups that hold waiting join requests
 * (`?pending=1`): a narrowing of the page's own read, no query of its own.
 */
export const JOIN_REQUESTS_PENDING_PARAM = "pending";

/**
 * The brief's door to the waiting requests, for the institution that holds
 * them (`org=`, the same convention as `learnerInviteHref`): the programmes
 * view opened AT the group holding them when they all wait in one group, else
 * the programmes view filtered to the groups holding them (`pending=1`).
 *
 * TODO(brief-workspace-links): `org=` names the producing institution in the
 * link; the destination's own check (switch to that workspace, or say the
 * link belongs to another one) is the app-wide `workspaceHref` fix, landing
 * in its own PR. Do not add a local variant here.
 */
export function joinRequestsHref(cohortId: string | null, organizationId: string): string {
  const org = `org=${encodeURIComponent(organizationId)}`;
  return cohortId
    ? `/dashboard/company/education?view=programs&${org}#${cohortJoinRequestsAnchorId(cohortId)}`
    : `/dashboard/company/education?view=programs&${JOIN_REQUESTS_PENDING_PARAM}=1&${org}#institution-programs-title`;
}

/**
 * The `pending=1` narrowing: only the groups with a waiting join request, and
 * only the programmes holding such a group. When nothing waits any more (all
 * answered since the link was made), the answer is empty and the section says
 * so (`noPendingRequests`) — a saved filter link never silently widens into
 * the whole list, and never reads as "no programmes" either.
 */
export function programsWithPendingRequests<
  P extends { readonly cohorts: ReadonlyArray<{ readonly requests: ReadonlyArray<unknown> }> },
>(programs: readonly P[]): readonly P[] {
  return programs
    .map((p) => ({ ...p, cohorts: p.cohorts.filter((c) => c.requests.length > 0) }))
    .filter((p) => p.cohorts.length > 0);
}

/**
 * The learners with an ACTIVE membership in any group of this programme. The
 * programme's "no connected learners yet" prompt reads this from the WHOLE
 * programme, before `programsWithPendingRequests` narrows the groups shown:
 * learners in a group without a waiting request are still connected.
 */
export function programActiveMemberIds(program: {
  readonly cohorts: ReadonlyArray<{ readonly members: ReadonlyArray<{ readonly profileId: string; readonly status: string }> }>;
}): ReadonlySet<string> {
  return new Set(program.cohorts.flatMap((c) => c.members.filter((m) => m.status === "active").map((m) => m.profileId)));
}

/**
 * Which institution a `?org=` link meant, against the one this page would
 * render (the brief's doors carry `org`, see `joinRequestsHref`). The page
 * never renders another organization's programmes under a link meant for a
 * different one:
 *   - no or malformed `org`, or the same organization: render;
 *   - another organization the person GOVERNS: "changed" — the existing
 *     workspace-changed notice with the switch button (people, inbox);
 *   - one the person is not in, one they are in without governing it, or the
 *     one already active that still does not render here: "unavailable" — the
 *     existing message with the way home. A switch would change nothing or
 *     land in a workspace without this door, so none is offered.
 */
export function educationWorkspaceGate(
  requestedOrg: string | string[] | undefined,
  renderedOrgId: string | null | undefined,
  workspaces: ReadonlyArray<Pick<WorkspaceInfo, "kind" | "id" | "relationship" | "governanceRole">>,
  activeWorkspaceId: string | null = null,
): { readonly kind: "render" } | { readonly kind: "changed"; readonly organizationId: string } | { readonly kind: "unavailable" } {
  const raw = Array.isArray(requestedOrg) ? requestedOrg[0] : requestedOrg;
  if (typeof raw !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    return { kind: "render" };
  }
  const wanted = raw.toLowerCase();
  if (renderedOrgId && renderedOrgId.toLowerCase() === wanted) return { kind: "render" };
  const target = workspaces.find((w) => w.kind === "organization" && w.id.toLowerCase() === wanted);
  // Not theirs, or theirs without governing it (a revoked governance role with
  // an employee engagement left: that workspace has no programmes door, so a
  // switch would be a dead end) — `authorityForWorkspace`, the projection the
  // company gate's membership arm and `workspaceGovernsOrganization` use.
  if (!target || !authorityForWorkspace(target).canOpen) return { kind: "unavailable" };
  if (activeWorkspaceId && activeWorkspaceId.toLowerCase() === wanted) return { kind: "unavailable" };
  return { kind: "changed", organizationId: target.id };
}

/** The open join requests the brief points to (see `readOpenCohortJoinRequests`). */
export type OpenJoinRequests = {
  readonly count: number;
  /** The one group holding every waiting request; null when none wait or they span several groups. */
  readonly cohortId: string | null;
};

/**
 * How many learners asked to join one of this institution's groups and wait
 * for an answer, and the group holding them when it is just one, the attention
 * fact for the institution's opening brief and the door straight to it.
 *
 * The SAME reads and the SAME gate as `readInstitutionPrograms`: only the
 * institution's own decider (`is_education_cohort_internal_decider_v1`) sees
 * membership rows, so for anyone else, and whenever a read fails or the join
 * columns do not exist yet, the answer is `null` (not known), never 0. A read
 * that reached its bound may be cut short, so its count is not the whole count
 * either: `null` too, never a partial number shown as exact. A request is a
 * `requested` row of a cohort that is not archived, of a programme that is not
 * archived (`splitCohortMembers` draws the same line).
 */
export async function readOpenCohortJoinRequests(organizationId: string): Promise<OpenJoinRequests | null> {
  try {
    const supabase = await createClient();
    const [programsRes, deciderRes] = await Promise.all([
      // One row past the bound: exactly 100 programmes is a complete read.
      readActivePrograms(supabase, organizationId, "id", PROGRAMS_READ_LIMIT + 1),
      asAny(supabase).rpc("is_education_cohort_internal_decider_v1", { p_org: organizationId }),
    ]);
    if (programsRes.error || deciderRes.error || deciderRes.data !== true) return null;
    const programIds = ((programsRes.data ?? []) as Array<{ id: string }>).map((p) => String(p.id));
    if (programIds.length > PROGRAMS_READ_LIMIT) return null;
    if (programIds.length === 0) return { count: 0, cohortId: null };
    // The page's own cohort read: same order, one row past its bound.
    const cohortsRes = await readCohorts(supabase, programIds, JOIN_REQUEST_COUNT_COLUMNS);
    if (cohortsRes.error) return null;
    const cohorts = (cohortsRes.data ?? []) as Array<Record<string, unknown>>;
    if (cohorts.length > COHORTS_READ_LIMIT) return null;
    if (membershipReadMayBeCut(cohorts)) return null;
    return summarizeJoinRequests(cohorts);
  } catch {
    return null;
  }
}

/**
 * The bound on one group's waiting-request rows in the brief's count: the
 * server's own cap on embedded rows (PostgREST max-rows, 1,000). A row past
 * the cap is never returned, so asking for one more cannot reveal a cut list:
 * a group that came back with the WHOLE cap may have been cut short, and a
 * count over it would be a partial number shown as exact: unknown instead.
 */
const MEMBERSHIP_ROWS_CAP = 1000;
export function membershipReadMayBeCut(cohorts: ReadonlyArray<Record<string, unknown>>): boolean {
  return cohorts.some(
    (c) => Array.isArray(c.education_cohort_members) && c.education_cohort_members.length >= MEMBERSHIP_ROWS_CAP,
  );
}

/** Pure half: `requested` membership rows across the cohorts, and the cohort holding them when only one does. */
export function summarizeJoinRequests(cohorts: ReadonlyArray<Record<string, unknown>>): OpenJoinRequests {
  let count = 0;
  const holding = new Set<string>();
  for (const c of cohorts) {
    const rows = Array.isArray(c.education_cohort_members) ? c.education_cohort_members : [];
    for (const m of rows as Array<Record<string, unknown>>) {
      if (String(m.status) !== "requested") continue;
      count += 1;
      holding.add(String(c.id));
    }
  }
  const [only] = holding;
  return { count, cohortId: holding.size === 1 && only ? only : null };
}
