/**
 * Notification spine v1 — the ONE catalogue of derived attention signals.
 *
 * Every surface that claims the user's attention (bell panel, Messages nav
 * badge, dashboard pending-state cards, top slot) must trace back to a row
 * here or to the per-surface helper a row points at. A signal only exists
 * when its count is REAL (loaded from an RLS-scoped per-surface model) and
 * when a route exists that clears or resolves it — visiting the surface IS
 * the read event, so the spine never needs a fake "mark read".
 *
 * Pure data + pure builder: no DB, no IO — `spine.ts` owns the fetching.
 * Guard: lib/guards/notification-spine.test.ts pins that every href is a
 * real page, every type has LT/EN/RU copy, and the seen-model wiring holds.
 */

import type { Role } from "@/lib/auth/actions";
import type { Notification } from "@/lib/auth/context";
import type { FeatureKey } from "@/lib/config/feature-availability";
import { workspaceHref } from "@/lib/navigation/workspace-href";

/** Counts the spine consumes — each one loaded by a per-surface helper that
 *  returns 0 on any missing-data state (rollout-safe, never fabricates). */
export interface SpineCounts {
  /** Threads where the OTHER party wrote after our last_read_at. */
  readonly unreadConversations: number;
  /** Open ('sent') incoming service requests waiting on this provider. */
  readonly pendingIncomingServiceRequests: number;
  /** Provider accept/decline responses to own requests since last seen
   *  (service_offering_requests_seen). Covers "accepted outgoing" honestly:
   *  the persistent accepted total lives on the requests page itself — a
   *  bell row that could never clear would just be permanent noise. */
  readonly serviceRequestResponsesNew: number;
  /** Accepted requests I provide on which the buyer marked, cancelled or
   *  reported a problem since my last visit (6.23). */
  readonly serviceRequestUpdatesNew: number;
  /** Pending incoming booking proposals waiting on this worker. */
  readonly pendingIncomingBookings: number;
  /** Responses to own booking proposals since seen (booking_requests_seen). */
  readonly bookingResponsesNew: number;
  /** Pending company/agency invitations addressed to this user's email. */
  readonly pendingInvitations: number;
  /** GOVERNANCE invitations addressed to this person — `company_memberships`
   *  rows in status `invited`, read through the caller-scoped
   *  `membership_my_invitations_v1` (the SAME read the Activity Setup Hub
   *  renders its panel from). A roster invitation (above) is employment; this
   *  one is a seat in the organization's governance (owner / admin / manager
   *  / member) — the two truths stay separate (doctrine, membership ≠
   *  engagement). Accepting or declining IS what clears it; 0 while the
   *  membership schema is unapplied. */
  readonly pendingMembershipInvitations: number;
  /** Open work tasks needing attention (overdue or blocked) for the caller
   *  (assignee or creator). State-derived like pending bookings — resolving
   *  or rescheduling the task IS what clears it.
   *
   *  W13-0b CORRECTION (2026-08-07): this comment used to say the count is
   *  "0 while the work_tasks migration is unapplied (control room PR D)".
   *  That is stale — `20260711210000_work_tasks_v1` was APPLIED on 2026-07-11
   *  (prod ledger version `20260711204521`), and `work_tasks` was verified
   *  present in production read-only. So this is a LIVE count, not a dead one.
   *  It reads 0 today because the table holds 0 rows, which is a different
   *  fact and a truthful signal. The reader still degrades to 0 on
   *  42P01/42703, so an unapplied environment stays honest. */
  readonly openTaskAttention: number;
  /** UNSEEN job recommendations for the signed-in worker — eligible /
   *  near-miss matches from the ONE recommendation read model
   *  (lib/opportunities/recommendations.ts) with no worker_opportunity_seen
   *  marker yet. Rendering a recommendation (dashboard card, board, journal
   *  block) marks it seen, so visiting IS the read event. 0 for non-worker
   *  accounts and 0 while the owner-gated seen store is unapplied — a count
   *  that could never clear would be permanent noise, not a signal. */
  readonly newJobMatches: number;
  /** Absence requests waiting on THIS reviewer — `status='requested'` rows
   *  for workers they manage, with their own request excluded.
   *
   *  The self-exclusion is load-bearing, not tidiness. `worker_absences`'s
   *  SELECT policy is `self OR (caller_manages_worker(worker_id) AND
   *  status='requested') OR is_admin()`, so a status-only read hands back the
   *  caller's own pending request through the `self` branch. Counting it would
   *  tell someone their own time off is waiting for their approval, and no
   *  review they could perform would ever clear it.
   *
   *  0 for roles that never review (worker / client). Null means the queue
   *  could not be read. Approving or rejecting clears the signal. */
  readonly pendingAbsenceReviews: number | null;
  /** CLIENT side of the agency ↔ client bridge (2026-09-24): connection
   *  invitations addressed to this person's e-mail still `pending` — a
   *  staffing agency is waiting on an answer. Accepting or declining on the
   *  partners door IS what clears it (state-derived like pending-bookings;
   *  no seen marker). 0 for people with no company workspace and 0 for a
   *  staffing agency (it is never the invited side of its own bridge). */
  readonly pendingConnectionInvites: number;
  /** AGENCY side: requests a connected client shared with this agency that
   *  carry no open or accepted offer from it yet — the client is waiting on
   *  a candidate. Offering one on the partners door clears it; a withdrawn
   *  or declined offer makes the share wait again. 0 for non-agencies. */
  readonly sharedRequestsAwaitingOffer: number;
  /** CLIENT side: agency candidate offers on this company's requests still
   *  `offered` — awaiting the client's own decision on its scouting page,
   *  where accepting or declining clears it. Offer DECISIONS (the agency
   *  learning it was accepted / declined) are deliberately NOT a spine
   *  count: a terminal state never clears by visiting and no seen marker
   *  exists — that fact belongs to the durable notification_events channel. */
  readonly openCandidateOffers: number;
  /** CLIENT side: team / brigade offers on this company's own needs still
   *  `offered` — accepting or declining on the need's scouting page clears
   *  it (state-derived, like openCandidateOffers). 0 for everyone else. */
  readonly openTeamOffers: number;
  /** SELLER side: requests to buy one of this seller's goods (their own, or
   *  the active organization's) still `requested`. Accepting or declining on
   *  the purchases tab clears it. 0 while the purchases cannot be read. */
  readonly purchaseRequestsToAnswer: number;
  /** An accepted purchase this side has not marked as handed over: the
   *  buyer's from the acceptance on, the seller's once the buyer marked it.
   *  Marking it (or cancelling) on the purchases tab clears it. */
  readonly purchaseHandoversToMark: number;
  /** The organization some of the two counts above belong to; absent when
   *  all of them are the person's own. The link then names it. */
  readonly purchaseRequestsOrganizationId?: string | null;
  readonly purchaseHandoversOrganizationId?: string | null;
}

export interface SpineSignalDef {
  /** Stable row id (also the notification-panel testid suffix). */
  readonly id: string;
  /** i18n leaf under auth.notifications.types.* — required in lt/en/ru. */
  readonly type: string;
  /** The real route that clears or resolves the signal. */
  readonly href: string;
  /** Optional feature this signal badges (control room PR B). Set ONLY when
   *  the feature's primary surface is the signal's own clearing surface —
   *  the nav tab and the module card then carry the same real count the
   *  bell shows. A signal without a featureKey badges no tab. */
  readonly featureKey?: FeatureKey;
  /** The count is the ACTIVE organization's: the href names it (`?org=`,
   *  lib/navigation/workspace-href.ts) so a click after a switch elsewhere
   *  says so instead of showing another organization's list. */
  readonly orgScoped?: true;
  /** For a count that mixes the person's own rows with an organization's:
   *  the organization the link must name, null when none of them is one's. */
  readonly organizationOf?: (c: SpineCounts) => string | null;
  readonly count: (c: SpineCounts) => number;
}

/**
 * Order = display order in the bell panel. Mirrors the top-slot priority
 * ladder (lib/dashboard/top-slot.ts): a person waiting on you outranks
 * passive news (new-job-matches therefore sits last). (New matching JOBS
 * gained their seen model in the worker_opportunity_seen migration and
 * joined the catalogue.)
 *
 * INTEREST SIGNALS ARE STILL NOT HERE, AND NOW FOR A BETTER REASON (#1206).
 * This list used to say they were "deferred, no honest backing yet — no
 * seen-model exists for interest signals, so a count could never clear by
 * visiting". That reasoning was right about a DERIVED COUNT and is the exact
 * argument for putting them in the OTHER channel: a durable
 * `notification_events` row clears by being marked read, not by visiting, so
 * it never needed a seen-model. `demand_interest_expressed` (to the demand
 * owner) and `demand_interest_reviewed` (to the worker) live there now.
 *
 * So this is no longer an open gap waiting for a seen-model to be built — it
 * is a settled split. Adding a derived count here would put the same fact in
 * front of the same person twice, in two surfaces that clear differently.
 */
export const SPINE_SIGNALS: readonly SpineSignalDef[] = [
  {
    id: "pending-invitations",
    type: "pending_invitations",
    // The pending view combines both invitation systems represented by this count.
    href: "/dashboard/network?view=pending-invitations",
    count: (c) => c.pendingInvitations,
  },
  {
    id: "pending-membership-invitations",
    type: "pending_membership_invitations",
    // The INVITEE's own surface. An invitee holds no company role and no
    // membership yet, so the inviting organization's Settings door (where
    // its members are administered) cannot be the clearing surface — it is
    // gated. The Activity Setup Hub renders the invitations panel for every
    // authenticated person, and accepting or declining there clears the
    // count. No featureKey: the hub is not a primary-nav tab.
    href: "/dashboard/start#membership-invitations",
    count: (c) => c.pendingMembershipInvitations,
  },
  {
    id: "pending-connection-invites",
    type: "pending_connection_invites",
    // A staffing agency is waiting on this company's answer. The partners
    // door carries the accept / decline controls, so answering there IS
    // what clears it. No featureKey: partners is a door inside the company
    // workspace, not a primary-nav tab (the badge stays on the company card).
    // NOT orgScoped (PR #4014 round 13): `listMyConnectionInvites` reads the
    // invites addressed to the ACCOUNT (every organization it answers for),
    // so binding the active one would claim a scope the count was not read in.
    href: "/dashboard/company/partners#pending-connection-invites",
    count: (c) => c.pendingConnectionInvites,
  },
  {
    id: "unread-messages",
    type: "unread_messages",
    href: "/dashboard/communication?view=unread",
    featureKey: "communication",
    count: (c) => c.unreadConversations,
  },
  {
    id: "incoming-service-requests",
    type: "incoming_service_requests",
    href: "/dashboard/service-requests?view=incoming-pending",
    count: (c) => c.pendingIncomingServiceRequests,
  },
  {
    id: "service-request-responses",
    type: "service_request_responses",
    href: "/dashboard/service-requests?view=responses",
    count: (c) => c.serviceRequestResponsesNew,
  },
  {
    id: "service-request-updates",
    type: "service_request_updates",
    href: "/dashboard/service-requests?view=updates",
    count: (c) => c.serviceRequestUpdatesNew,
  },
  {
    id: "purchase-requests-to-answer",
    type: "purchase_requests_to_answer",
    // The tab lists the requests to answer first: the person's own in every
    // workspace, an organization's in its workspace only.
    href: "/dashboard/listings?tab=purchases",
    organizationOf: (c) => c.purchaseRequestsOrganizationId ?? null,
    count: (c) => c.purchaseRequestsToAnswer,
  },
  {
    id: "purchase-handovers-to-mark",
    type: "purchase_handovers_to_mark",
    href: "/dashboard/listings?tab=purchases",
    organizationOf: (c) => c.purchaseHandoversOrganizationId ?? null,
    count: (c) => c.purchaseHandoversToMark,
  },
  {
    id: "pending-bookings",
    type: "pending_bookings",
    href: "/dashboard/bookings?view=incoming-pending",
    count: (c) => c.pendingIncomingBookings,
  },
  {
    id: "booking-responses",
    type: "booking_responses",
    href: "/dashboard/bookings?view=responses",
    count: (c) => c.bookingResponsesNew,
  },
  {
    id: "shared-requests-awaiting-offer",
    type: "shared_requests_awaiting_offer",
    // A connected client shared a request and this agency has not offered
    // anyone yet — offering a roster worker on the partners door clears it
    // (state-derived; a withdrawn offer, or a placement the worker declined /
    // that ended, makes it wait again — `sharedNeedsAwaitingWorker`). No featureKey,
    // same reasoning as the connection invites above.
    // NOT orgScoped (PR #4014 round 10): `listSharedRequestsForAgency` counts
    // the shares of EVERY agency the person owns, so binding the active one
    // would claim a scope the count was not read in (as the absences below).
    href: "/dashboard/company/partners?view=awaiting-offer#shared-requests-awaiting-offer",
    count: (c) => c.sharedRequestsAwaitingOffer,
  },
  {
    id: "open-candidate-offers",
    type: "open_candidate_offers",
    // An agency proposed a candidate for one of this company's requests and
    // the company has not decided — accepting or declining on its own
    // scouting page clears it. No featureKey: scouting is a door inside the
    // company workspace.
    href: "/dashboard/company/scouting?pendingOffers=candidates",
    orgScoped: true,
    count: (c) => c.openCandidateOffers,
  },
  {
    id: "open-team-offers",
    type: "open_team_offers",
    // A brigade offered itself as one unit against one of this company's
    // needs. The focused scouting view shows all still offered rows.
    href: "/dashboard/company/scouting?pendingOffers=teams",
    orgScoped: true,
    count: (c) => c.openTeamOffers,
  },
  {
    id: "open-task-attention",
    type: "open_task_attention",
    // Resolving / unblocking / rescheduling the task on the tasks page IS
    // what clears this signal — the count is derived from current task state
    // (like pending-bookings), never from a fake read marker. No featureKey:
    // tasks is a module card, not a primary-nav tab (badge stays card-level).
    href: "/dashboard/tasks?view=attention",
    count: (c) => c.openTaskAttention,
  },
  {
    id: "pending-absence-reviews",
    type: "pending_absence_reviews",
    // Approving or rejecting on the absences page IS what clears this — the
    // count is derived from current `requested` state, never a read marker
    // (same shape as pending-bookings). A person waiting on you, so it ranks
    // above passive news; no featureKey because absences is a module card,
    // not a primary-nav tab, so the badge stays card-level.
    // NOT orgScoped (PR #4014 round 3): the count is the account-wide queue
    // (`getManagerPendingAbsences`, every request the person may decide), so
    // naming the active organization would claim a scope it was not read in.
    href: "/dashboard/absences?view=pending#pending-absence-reviews",
    count: (c) => c.pendingAbsenceReviews ?? 0,
  },
  {
    id: "new-job-matches",
    type: "new_job_matches",
    // ONE aggregate row for ALL unseen matching jobs (never a row per job —
    // anti-spam is part of the owner mandate). The opportunities board
    // renders every open recommendation and marks it seen on render
    // (worker_opportunity_seen), so visiting the board IS the read event.
    // Passive news ranks below people waiting on you → last in the ladder.
    // No featureKey: opportunities is a module card, not a primary-nav tab
    // (the badge stays card-level via the module registry).
    href: "/dashboard/opportunities?view=new-matches#unseen-job-matches",
    count: (c) => c.newJobMatches,
  },
];

/** A signal's link, naming the organization its rows belong to (`organizationOf`). */
export function spineSignalHref(signal: SpineSignalDef, counts: SpineCounts): string {
  return workspaceHref(signal.href, signal.organizationOf?.(counts));
}

/** Count-gated assembly: a signal renders ONLY while its count is > 0, so
 *  the bell states exactly what is true right now and nothing else. */
export function buildSpineNotifications(
  counts: SpineCounts,
  role: Role,
  /** The workspace the counts were read in (an org id or the personal sentinel). */
  workspaceId: string | null = null,
): Notification[] {
  return SPINE_SIGNALS.flatMap((s) => {
    const count = s.count(counts);
    if (count <= 0) return [];
    return [
      {
        id: s.id,
        role,
        type: s.type,
        payload: {},
        read_at: null,
        created_at: "",
        count,
        href: s.orgScoped ? workspaceHref(s.href, workspaceId) : spineSignalHref(s, counts),
      },
    ];
  });
}

/**
 * WHICH ROLE A STORED EVENT BELONGS TO — the bell's cross-role CTA reads it.
 *
 * A stored `notification_events` row is addressed to a PERSON, not to a role:
 * the table has no role column. The bell used to tag every stored row
 * "worker" except two booking outcomes, so an employer working as the company
 * was told "Switch to worker to view" on the very row that says a worker
 * raised a hand on THEIR need — and following that CTA took them away from
 * the scouting page the row links to.
 *
 * Only events whose recipient is unambiguous by type carry a role here:
 *   - ORG_SIDE: the recipient acts for an organization (the demand owner, the
 *     booking proposer, the document assigner). Any organization role the
 *     person is already in (company / agency / customer) is the right one,
 *     so the CTA appears only while they work as a worker;
 *   - WORKER_SIDE: the recipient is the person as a worker (their bookings,
 *     their job alerts, their journal, their history links).
 * Everything else (messages, invitations, workflows, engagements, absences,
 * expiring documents) can reach either side, so it follows the active role
 * and never asks for a switch it cannot justify.
 */
const ORG_SIDE_EVENT_TYPES: ReadonlySet<string> = new Set([
  "event_demand_interest_expressed",
  // A person withdrew a confirmed link to the organization's roster record.
  "event_history_link_withdrawn",
  "event_booking_accepted",
  "event_booking_declined",
  "event_document_ack_completed",
  // v12 B2B offers: the demand owner, and the team / agency that offered —
  // all act for an organization.
  "event_team_offer_received",
  "event_team_offer_answered",
  "event_team_offer_answered_accepted",
  "event_team_offer_answered_declined",
  "event_team_offer_terms_proposed",
  "event_team_offer_terms_confirmed",
  "event_team_offer_terms_agreed",
  "event_team_offer_crew_changed",
  "event_team_offer_withdrawn",
  "event_candidate_offer_received",
  "event_candidate_offer_answered",
  "event_candidate_offer_answered_accepted",
  "event_candidate_offer_answered_declined",
]);
const WORKER_SIDE_EVENT_TYPES: ReadonlySet<string> = new Set([
  "event_booking_proposed",
  "event_booking_withdrawn",
  "event_demand_interest_reviewed",
  "event_saved_search_match",
  "event_job_alert",
  "event_document_ack_assigned",
  "event_history_link_offered",
  "event_history_link_ended",
  "event_weekly_digest",
  "event_weekly_digest_profile_completion",
  "event_weekly_digest_journal",
  "event_journal_review_decided",
  "event_journal_review_decided_approved",
  "event_journal_review_decided_rejected",
  "event_journal_review_decided_changes_requested",
]);

export function durableNotificationRole(renderedType: string, activeRole: Role | null): Role {
  const current: Role = activeRole ?? "worker";
  if (WORKER_SIDE_EVENT_TYPES.has(renderedType)) return "worker";
  if (ORG_SIDE_EVENT_TYPES.has(renderedType)) return current === "worker" ? "company" : current;
  return current;
}
