import "server-only";
import { countedOnce, type CorrectionChainRow } from "@/lib/journal/counted-once";
import { createClient } from "@/lib/supabase/server";
import { workerDisplayNamesByProfile, workerRowsByProfile } from "@/lib/operations/member-display-names";

/**
 * Read model for the owner's canonical org-members panel (Phase 2). All reads
 * are RLS-scoped: engagement_contexts SELECT already allows manages_organization,
 * so an owner sees their org's member engagements; company_workers/agency_workers
 * are read via owns_company/owns_agency as the source of addable workers (the
 * worker is already known to the owner via the invite/accept flow — we never
 * enumerate strangers). Writes go through the SECURITY DEFINER RPCs
 * (addOrgMember / setEngagementJournalReview), never direct table writes.
 */

/**
 * The relationship slugs that ARE an organization membership (W9 slice 1).
 * Before this slice the panel listed `employee` only, so an owner could not
 * see — let alone revoke — the `manager` engagements that actually carry
 * `manages_organization()` authority. Statuses other than 'active' are not
 * listed: an ended membership is history, not a member.
 */
export const MEMBERSHIP_SLUGS = [
  "owner",
  "manager",
  "employee",
  "collaborator",
  "consultant",
  "freelancer",
  "viewer",
  // Institution loop (2026-09-19): a learner's `student` engagement is a
  // membership of the training provider's organization — listing it is what
  // lets the existing journal-review toggle reach it. The toggle only LANDS
  // once migration 20260919210000 (relationship_types.journal_reviewable)
  // is applied; until then the RPC answers `not_a_member_engagement`, which
  // the panel already renders honestly.
  "student",
  // Practice in a company (migration 20261012170000): an `intern` engagement is
  // journal_reviewable — the host signs off the practice through this same
  // audited review toggle, so the host's panel must list it.
  "intern",
] as const;

/** The engagement slugs `review_journal_entry` accepts as a reviewer. */
const REVIEWER_SLUGS: ReadonlySet<string> = new Set(["manager", "owner", "external_manager"]);
/** The membership roles `manages_organization()` accepts (see the queue). */
const GOVERNANCE_ROLES = ["owner", "admin", "manager", "external_manager"] as const;

export type OrgMember = {
  engagementId: string;
  /** The member's profile — lets sibling surfaces (booked people, R-2 GREEN)
   *  tell "already a member" from "booked only" without a second read. */
  profileId: string | null;
  name: string;
  reviewEnabled: boolean;
  /** The relationship's journal review can be switched on — the SAME data
   *  rule `set_engagement_journal_review` applies
   *  (relationship_types.journal_reviewable), never a UI literal. */
  reviewable: boolean;
  /** Canonical relationship_slug — what this membership actually grants. */
  role: string;
  /** True when this profile is the organization's registered owner. The
   *  RPC refuses to end that membership (last-owner protection); the panel
   *  reflects the same truth instead of offering a control that would fail. */
  isRegisteredOwner: boolean;
  /** The person's worker row, when the viewer can read it: their page
   *  (`/dashboard/people/<workerId>`) opens for this viewer. */
  workerId?: string | null;
};

export type AddableWorker = { workerId: string; name: string };

/**
 * R-4 GREEN (2026-09-19): a governance member (active `company_memberships`
 * row with a managing role) who holds NO reviewer engagement context. They
 * pass `manages_organization()` — so they SEE the review queue — but
 * `review_journal_entry` requires an active manager/owner/external_manager
 * engagement and refuses them with `no_reviewer_engagement`. The owner
 * closes that gap with the existing `grant_org_manager` RPC (owner-only).
 */
export type GovernanceWithoutReviewer = {
  profileId: string;
  name: string;
  /** The membership role, verbatim. */
  membershipRole: string;
};

export type OrgMembersData = {
  orgId: string;
  members: OrgMember[];
  addable: AddableWorker[];
  /** Whether the CURRENT viewer is the registered owner — the only actor
   *  `grant_org_manager` admits. Drives whether the control is offered. */
  viewerIsRegisteredOwner: boolean;
  governanceWithoutReviewer: GovernanceWithoutReviewer[];
  /** The canonical members read (`engagement_contexts`) failed: `members` is
   *  then empty because it is UNKNOWN, not because the organization has none.
   *  A caller that claims completeness from `members` must say it is not. */
  membersReadFailed: boolean;
};

function nameOf(p: { full_name: string | null; email: string | null } | null): string {
  return p?.full_name ?? (p?.email ? p.email.split("@")[0] : "—");
}

/** Resolve the org the current user owns for a given legacy company/agency id,
 *  plus its registered owner (needed for last-owner protection in the UI). */
async function resolveOrg(
  supabase: Awaited<ReturnType<typeof createClient>>,
  legacyCol: "legacy_company_id" | "legacy_agency_id",
  legacyId: string,
): Promise<{ id: string; ownerProfileId: string | null } | null> {
  const { data } = await supabase
    .from("organizations")
    .select("id, owner_profile_id")
    .eq(legacyCol, legacyId)
    .maybeSingle();
  if (!data?.id) return null;
  return {
    id: data.id as string,
    ownerProfileId: (data.owner_profile_id as string | null) ?? null,
  };
}

/** Owner's org members (canonical employee engagements) + workers they can add. */
export async function getOrgMembersData(
  kind: "company" | "agency",
  legacyId: string,
): Promise<OrgMembersData | null> {
  const supabase = await createClient();
  const org = await resolveOrg(
    supabase,
    kind === "company" ? "legacy_company_id" : "legacy_agency_id",
    legacyId,
  );
  if (!org) return null;
  const orgId = org.id;

  type Prof = { full_name: string | null; email: string | null };
  // Supabase may type a to-one embed as object or single-element array; normalize.
  const profName = (v: unknown): string => {
    const p = (Array.isArray(v) ? v[0] : v) as Prof | null | undefined;
    return nameOf(p ?? null);
  };

  // Canonical members: every ACTIVE membership engagement in this org (name via
  // the engagement's profile — engagement_contexts.profile_id → profiles).
  // W9 slice 1 widened this from employee-only: the manager engagements are the
  // ones that actually carry manages_organization() authority, so they have to
  // be visible before they can be revoked.
  //
  // ONE STAGE (perf 2026-10-23): the members, the reviewable-relationship
  // catalog, the legacy roster links and the governance memberships each need
  // only the organization, so they are read together instead of one after
  // another (the People page's longest chain). Same queries, same handling of
  // each answer below.
  const [
    { data: ecRows, error: ecError },
    { data: rtRows, error: rtError },
    { data: linkRows },
    { data: membershipRows },
  ] = await Promise.all([
    supabase
      .from("engagement_contexts")
      .select(
        "id, profile_id, relationship_slug, journal_review_enabled, profiles(full_name, email)",
      )
      .eq("organization_id", orgId)
      .in("relationship_slug", [...MEMBERSHIP_SLUGS])
      .eq("status", "active"),
    // Which relationships may carry journal review — read from the catalog the
    // RPC itself consults. Unreadable → employee only (the previous rule), so a
    // failed read never offers a control the RPC would refuse.
    // (`journal_reviewable` is newer than the generated types — untyped read.)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).from("relationship_types").select("slug").eq("journal_reviewable", true),
    // Addable: workers already linked via the legacy invite/accept flow whose
    // profile is not yet a canonical org member. Company roster only: legacy
    // `agency_workers` is not API-exposed (no SELECT grant, Model A retired) —
    // see lib/guards/agency-workers-not-api-exposed.test.ts.
    kind === "company"
      ? supabase
          .from("company_workers")
          .select("worker_id, workers(profile_id, display_name, profiles(full_name, email))")
          .eq("status", "active")
      : Promise.resolve({ data: [] }),
    // R-4 GREEN: governance members who can see the queue but cannot confirm.
    // Read under the membership SELECT policy (an active org member reads the
    // organization's memberships); compared against the engagement rows below.
    // Bounded: an organization's managing memberships are a short list.
    supabase
      .from("company_memberships")
      .select("profile_id, role, profiles(full_name, email)")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .in("role", [...GOVERNANCE_ROLES])
      .limit(100),
  ]);

  // An owner cannot read another person's `profiles` row, so a member's name
  // came back "—" (production walk 2026-09-28). Fill only those from the
  // worker rows' `display_name` — what the roster on the same page shows — in
  // one bounded read, and only when some name is missing.
  const unnamed = (ecRows ?? [])
    .filter((r) => profName(r.profiles) === "—" && r.profile_id)
    .map((r) => r.profile_id as string);
  const workerRows = await workerRowsByProfile(supabase, unnamed);
  const linkedWorkerByProfile = new Map(
    (linkRows ?? []).flatMap((r) => {
      const w = (Array.isArray(r.workers) ? r.workers[0] : r.workers) as { profile_id: string | null } | null;
      const workerId = (r as { worker_id: string | null }).worker_id;
      return w?.profile_id && workerId ? [[w.profile_id, workerId] as const] : [];
    }),
  );
  const reviewableSlugs = new Set<string>(
    rtError || !rtRows ? ["employee"] : (rtRows as { slug: string }[]).map((r) => r.slug),
  );
  const members: OrgMember[] = (ecRows ?? []).map((r) => ({
    engagementId: r.id as string,
    profileId: (r.profile_id as string | null) ?? null,
    name:
      profName(r.profiles) === "—"
        ? (workerRows.get(r.profile_id as string)?.displayName ?? "—")
        : profName(r.profiles),
    reviewEnabled: r.journal_review_enabled === true,
    reviewable: reviewableSlugs.has(String(r.relationship_slug ?? "")),
    role: (r.relationship_slug as string | null) ?? "other",
    isRegisteredOwner:
      org.ownerProfileId !== null && r.profile_id === org.ownerProfileId,
    workerId:
      linkedWorkerByProfile.get(r.profile_id as string) ??
      workerRows.get(r.profile_id as string)?.workerId ??
      null,
  }));
  const memberProfileIds = new Set(
    (ecRows ?? []).map((r) => r.profile_id).filter((v): v is string => Boolean(v)),
  );

  // Addable: legacy roster links (read above) whose profile is not yet a
  // canonical org member.
  const addable: AddableWorker[] = (linkRows ?? [])
    .map((r) => {
      const w = (Array.isArray(r.workers) ? r.workers[0] : r.workers) as
        | { profile_id: string | null; display_name: string | null; profiles: unknown }
        | null;
      const workerId = (r as { worker_id: string | null }).worker_id;
      const profileId = w?.profile_id ?? null;
      if (!workerId || !profileId || memberProfileIds.has(profileId)) return null;
      // The worker row's own display name first: an owner cannot read another
      // person's `profiles` row, so that embed comes back empty and the option
      // read "—" (production walk 2026-09-28). The roster on the same page
      // shows this same `display_name`.
      const display = w?.display_name?.trim();
      return { workerId, name: display || profName(w?.profiles) };
    })
    .filter((x): x is AddableWorker => x !== null);

  // R-4 GREEN: governance members (read above) who can see the queue but
  // cannot confirm, compared against the engagement rows.
  const reviewerProfileIds = new Set(
    (ecRows ?? [])
      .filter((r) => REVIEWER_SLUGS.has(String(r.relationship_slug ?? "")))
      .map((r) => r.profile_id)
      .filter((v): v is string => Boolean(v)),
  );
  const governanceWithoutReviewer: GovernanceWithoutReviewer[] = (membershipRows ?? [])
    .map((r) => {
      const profileId = (r.profile_id as string | null) ?? null;
      if (!profileId || reviewerProfileIds.has(profileId)) return null;
      // The registered owner is never listed: ensure_org_owner_engagement
      // gives them the owner engagement, and they are the grantor anyway.
      if (org.ownerProfileId !== null && profileId === org.ownerProfileId) return null;
      return {
        profileId,
        name: profName(r.profiles),
        membershipRole: String(r.role ?? ""),
      };
    })
    .filter((x): x is GovernanceWithoutReviewer => x !== null);

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const viewerIsRegisteredOwner =
    org.ownerProfileId !== null && user?.id === org.ownerProfileId;

  return {
    orgId,
    members,
    addable,
    viewerIsRegisteredOwner,
    governanceWithoutReviewer,
    membersReadFailed: Boolean(ecError) || !ecRows,
  };
}

/**
 * HOW MANY PEOPLE HAVE RECORDED WORK NOBODY CAN CONFIRM. Review is opt-in per
 * engagement (`journal_review_enabled`); when it is off, a worker's entries are
 * in no queue, so an owner who never opened the per-worker toggle had no way to
 * learn that real work was being recorded. This counts distinct members with
 * live entries in the last 30 days in the organization's reviewable engagements
 * where review is OFF — the same read shape as the journal window report, under
 * the caller's own RLS (an org manager). It does NOT enable anything and it is
 * never called "awaiting review": nobody can act on those entries yet.
 *
 * Returns null on any read error — never a fabricated 0 (SEP-7).
 */
export async function countWorkersWithUnconfirmableWork(
  orgId: string,
  days = 30,
): Promise<number | null> {
  const supabase = await createClient();
  const selection = await readReviewableRelationships(supabase);
  if (!selection) return null;
  return (await readRecordedOffEngagementIds(supabase, orgId, selection, days))?.size ?? null;
}

type CallerClient = Awaited<ReturnType<typeof createClient>>;

const REVIEW_MEMBER_COLUMNS = "id, profile_id, relationship_slug, journal_review_enabled, profiles(full_name, email)";
const REVIEW_MEMBER_PAGE = 500;

function otherActiveEmployees<T extends string>(
  supabase: CallerClient,
  orgId: string,
  viewerId: string,
  columns: T,
  options?: { head: true; count: "exact" },
) {
  return supabase.from("engagement_contexts").select(columns, options)
    .eq("organization_id", orgId).eq("status", "active").eq("relationship_slug", "employee")
    .or(`profile_id.is.null,profile_id.neq.${viewerId}`);
}

/** The approval facts count the same other active employees that the focused list uses. */
export async function readOtherEmployeeApprovalCounts(supabase: CallerClient, orgId: string, viewerId: string) {
  const head = () => otherActiveEmployees(supabase, orgId, viewerId, "id", { head: true, count: "exact" });
  const [total, off] = await Promise.all([head(), head().not("journal_review_enabled", "is", true)]);
  if (total.error || off.error || total.count === null || off.count === null || off.count > total.count) return null;
  return { total: total.count, reviewOff: off.count };
}

async function readOtherEmployeesWithoutReview(supabase: CallerClient, orgId: string, viewerId: string) {
  const rows = [];
  for (let start = 0; ; start += REVIEW_MEMBER_PAGE) {
    const { data, error } = await otherActiveEmployees(supabase, orgId, viewerId, REVIEW_MEMBER_COLUMNS)
      .not("journal_review_enabled", "is", true)
      .order("id", { ascending: true }).range(start, start + REVIEW_MEMBER_PAGE - 1);
    if (error || !data) return null;
    rows.push(...data);
    if (data.length < REVIEW_MEMBER_PAGE) return rows;
  }
}

async function readReviewableRelationships(supabase: CallerClient): Promise<string[] | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: rtRows, error: rtError } = await (supabase as any)
    .from("relationship_types")
    .select("slug")
    .eq("journal_reviewable", true);
  return rtError || !rtRows ? null : (rtRows as { slug: string }[]).map((r) => r.slug);
}

/** Shared authoritative population behind the recorded-work count and list. */
async function readRecordedOffEngagementIds(
  supabase: CallerClient,
  orgId: string,
  reviewable: readonly string[],
  days = 30,
): Promise<Set<string> | null> {
  if (reviewable.length === 0) return new Set();
  const { data: ecs, error: ecError } = await supabase
    .from("engagement_contexts")
    .select("id")
    .eq("organization_id", orgId)
    .eq("status", "active")
    .eq("journal_review_enabled", false)
    .in("relationship_slug", reviewable);
  if (ecError) return null;
  const ids = (ecs ?? []).map((e) => e.id as string);
  if (ids.length === 0) return new Set();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data: entries, error: entryError } = await supabase
    .from("journal_entries")
    .select("id, correction_of, engagement_context_id")
    .in("engagement_context_id", ids)
    .is("superseded_by", null)
    .is("deleted_at", null)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1000);
  if (entryError) return null;
  // Counted once per correction chain (counted-once.ts). This figure is a
  // DISTINCT-context count, so a corrected original and its correction (same
  // context) never changed it — the rule is applied anyway so every journal
  // reader states the same population.
  return new Set(
    countedOnce((entries ?? []) as unknown as (CorrectionChainRow & { engagement_context_id: string })[]).map(
      (e) => e.engagement_context_id,
    ),
  );
}

/** Only the already-admitted organization is passed here by its People page. */
export async function readOrgMemberReviewSelection(
  orgId: string,
  mode: "off" | "recorded",
): Promise<{ kind: "ready"; members: OrgMember[] } | { kind: "unavailable" } | { kind: "unreadable" }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { kind: "unavailable" };
  // Match the existing review toggle's authority and the organization-wide
  // read. A self-only engagement read cannot truthfully produce an empty list.
  const manager = await supabase.rpc("manages_organization", { org: orgId });
  if (manager.data !== true) {
    const admin = await supabase.rpc("is_admin");
    if (admin.data !== true) {
      return { kind: manager.error || admin.error ? "unreadable" : "unavailable" };
    }
  }

  const reviewable = await readReviewableRelationships(supabase);
  if (!reviewable) return { kind: "unreadable" };
  const recordedIds = mode === "recorded" ? await readRecordedOffEngagementIds(supabase, orgId, reviewable) : null;
  if (mode === "recorded" && !recordedIds) return { kind: "unreadable" };
  if (recordedIds?.size === 0) return { kind: "ready", members: [] };

  const recorded = recordedIds ? await supabase.from("engagement_contexts").select(REVIEW_MEMBER_COLUMNS)
    .eq("organization_id", orgId).eq("status", "active")
    .in("id", [...recordedIds]).eq("journal_review_enabled", false).in("relationship_slug", reviewable) : null;
  const selected = recordedIds
    ? recorded?.error ? null : recorded?.data
    : await readOtherEmployeesWithoutReview(supabase, orgId, user.id);
  if (!selected) return { kind: "unreadable" };
  const rows = recordedIds ? selected.filter((row) => recordedIds.has(row.id)) : selected;
  const profiles = rows.map((row) => row.profile_id).filter((id): id is string => Boolean(id));
  const display = await workerDisplayNamesByProfile(supabase, profiles);
  const members = rows.map((row) => {
    const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    const name = nameOf(profile ?? null);
    return {
      engagementId: row.id,
      profileId: row.profile_id,
      name: name === "—" ? display.get(row.profile_id ?? "") ?? name : name,
      role: row.relationship_slug,
      reviewEnabled: false,
      reviewable: reviewable.includes(row.relationship_slug),
      isRegisteredOwner: false,
    };
  });
  return { kind: "ready", members };
}
