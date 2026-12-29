import "server-only";
import { createHash, createHmac } from "node:crypto";

import { documentNoticeHref } from "@/lib/documents/document-notice-target";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { confirmationKeyMaterial } from "@/lib/security/confirmation-key-material";

/**
 * DURABLE NOTIFICATION EVENTS — the write model behind "this happened to you".
 *
 * Storage: `notification_events` (owner-gated migration
 * 20260810070000_notification_events_v1 — see
 * docs/human-gates/notification-events-gate.md). Until the owner applies it,
 * EVERY function here degrades to the honest `feature_unavailable` and the
 * product behaves exactly as before: derived spine only, no durable feed.
 *
 * Degradation vocabulary: `feature_unavailable`, deliberately the same word
 * `lib/opportunities/seen.ts` uses (the repo currently speaks three dialects —
 * seen.ts `feature_unavailable`, absences `needs_migration`, booking
 * `needs-migration`; a NEW module should not add a fourth, and seen.ts is the
 * closest architectural sibling: an optional attention store beside a
 * canonical domain).
 *
 * WRITE RULES:
 *   - Emitters run SERVER-SIDE with the service-role client, AFTER the domain
 *     write already succeeded — an event is a record of a fact, never the
 *     fact itself. The table grants authenticated no INSERT at all.
 *   - Emitting is FIRE-AND-FORGET at call sites (like funnel events): a
 *     booking accept must never fail because its notification could not be
 *     written. Failures are reported to the console, not to the person.
 *   - Idempotent by construction: (recipient, dedupe_key) is UNIQUE and the
 *     insert swallows the conflict — a retried action re-emits harmlessly.
 *   - metadata carries ONLY the allowlisted safe fields below. No free text,
 *     no names, no notes — a notification row must be safe to render in a
 *     preview without leaking what the parties wrote to each other.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { workflowApprovalsHref } from "@/lib/approvals/approvals-model";
import { historicalJournalReviewHref, journalRecordHref } from "@/lib/journal/journal-record-selection";

type DbClient = Pick<SupabaseClient, "from">;

export type NotificationEventType =
  | "booking_proposed"
  | "booking_accepted"
  | "booking_declined"
  // v2 (20260813100000): the withdrawn proposal — the worker who saw the
  // offer durably learns it is gone instead of finding a vanished row.
  | "booking_withdrawn"
  | "absence_requested"
  | "absence_approved"
  | "absence_rejected"
  | "engagement_created"
  // v2: the ended relationship — the COUNTERPARTY hears it durably. The
  // label copy is deliberately neutral about visibility: whether the company
  // still sees the worker depends on other relationships (F2), and a
  // notification must not claim what it has not measured.
  | "engagement_ended"
  // v3 (20260817130100): the Workflow & Approval Engine's four durable
  // facts. Escalation is a marked SAFE STATE — the label may say a deadline
  // passed, never that anything was auto-approved (nothing is).
  | "workflow_step_pending"
  | "workflow_decided"
  | "workflow_delegated"
  | "workflow_escalated"
  // v3 documents (20260817140100, Document & Evidence Engine): three durable
  // document facts. All stay INERT until the lead applies the widened
  // constraint — the insert fails its CHECK and the fire-and-forget wrapper
  // reports it to the console, exactly the v2 precedent.
  | "document_ack_assigned"
  | "document_ack_completed"
  | "document_expiring"
  // v4 (20260817153000, train D): a managing role handed a work task to
  // another person — the NEW assignee durably learns a task landed on them.
  // Never emitted for self-assignment (you watched yourself do it).
  | "work_task_assigned"
  // v5 (20260819110000): a worker raised their hand at a company's demand.
  // Production held four such signals with nothing to carry them — the
  // demand owner learned a candidate existed only by opening the scouting
  // page unprompted. Recipient is the demand owner and only the demand
  // owner, which is exactly whom the signal's RLS policy already admits.
  | "demand_interest_expressed"
  // v5, the return direction: the company deliberately marked the interest
  // reviewed. Recipient is the WORKER who raised their hand — the difference
  // between silence and "someone actually looked".
  //
  // There is no 'contacted' counterpart on purpose: that status is set only
  // after a real conversation thread exists, and a new thread already reaches
  // the worker through the unread-message signal. The message is the better
  // notification; a second bell for one act is noise.
  | "demand_interest_reviewed"
  // v6 (20260823150500): the weekly personal digest — the carrier of the ONE
  // personal intelligence loop (lib/worker/weekly-intelligence-model.ts).
  // Recipient is the worker themselves. The row is a POINTER, never a
  // payload: §19(d) forbids persisting computed fit counts, so metadata stays
  // empty and the numbers live where the href lands (the opportunities board
  // recomputes them at read time). entity_id is a deterministic uuid of the
  // ISO week, which with the UNIQUE (recipient, dedupe_key) constraint makes
  // the digest exactly-once per recipient per week.
  | "weekly_digest"
  // v7 (20260914140000): a saved search has answers the worker has not seen
  // (DEM-8). Recipient is the worker themselves. POINTER-ONLY, for the same
  // reason the digest is: a match count written by a background writer is a
  // claim nobody re-checked, so the number is recomputed on the board under
  // the worker's own read. entity_id is a deterministic uuid of
  // `saved_search:<id>:<ISO week>`, which with UNIQUE (recipient, dedupe_key)
  // makes the alert exactly-once per saved search per week — a saved search
  // is a standing question, not a firehose.
  | "saved_search_match"
  // v8 (20260917120000, universal invitation/referral network): somebody
  // accepted an invitation this person created. Recipient is the INVITER
  // and only the inviter (an external-source referral has none, so it emits
  // nothing). entity_id is the invitation id; with the UNIQUE (recipient,
  // dedupe_key) constraint a single-use invitation notifies exactly once,
  // and a campaign link notifies once per invitation — not once per seat,
  // which would turn a 30-person crew into 30 bells for the same fact. The
  // href is the network page, where the sent list already shows who joined.
  | "invitation_accepted"
  // v9 (20261001110000, stream N): a REAL, ACTIVE job that fits what the
  // worker themselves said they want (profession + preferred countries +
  // salary expectation, from their existing work card). Recipient is the
  // worker. entity_id is a deterministic uuid of this ad IN THIS REVISION
  // (`job_alert:<vacancy id>:<content hash>`), so with UNIQUE (recipient,
  // dedupe_key) the same unchanged job is never announced twice. metadata
  // carries only PUBLIC ad facts (title, country, stated EUR pay, vacancy id).
  | "job_alert"
  // v10 (20261002140000): a new message in a conversation the recipient takes
  // part in. Recipient is every OTHER participant, never the author. A burst
  // in one thread COALESCES (see messageReceivedEntityId): the row is a
  // pointer to the thread, never a copy of what was written.
  | "message_received"
  // v10: a manager decided a journal entry (confirmed / rejected / changes
  // requested). Recipient is the WORKER whose entry it is — never the
  // reviewer. metadata.decision names which of the three it was; the note the
  // reviewer wrote never leaves the review row.
  | "journal_review_decided"
  // v11 (20261013200000): an organization offered to connect its recorded
  // work history (a roster person) to the recipient's account. Only the
  // recipient can accept or refuse; the offer otherwise waited, unseen, on
  // their profile page. Carries no name, no hours — only that an offer waits.
  | "history_link_offered"
  // v12 (20261111230000): B2B offers. A team (brigade) offered itself to a
  // company need, or an agency proposed a candidate: the DEMAND OWNER hears
  // it. The answer goes back to the person who offered. Both directions were
  // silent — the company found offers only by opening the page, and the
  // supplier never learned the answer. metadata.decision (accepted /
  // declined) names the answer; the note never leaves the offer row.
  | "team_offer_received"
  | "team_offer_answered"
  | "candidate_offer_received"
  | "candidate_offer_answered"
  // v13 (20261209200000): a link between an organization's roster record and
  // a person ended. ENDED: the organization withdrew an offer or an
  // unconfirmed link, the PERSON hears it. WITHDRAWN: the person withdrew a
  // confirmed link, the organization's MANAGERS hear it. No name, no hours.
  | "history_link_ended"
  | "history_link_withdrawn";

export type NotificationEntityType =
  | "booking_request"
  | "worker_absence"
  | "engagement"
  | "workflow_instance"
  // v3 documents: all resolve to the EXISTING documents page (no new
  // surface).
  | "worker_document"
  | "org_document"
  | "document_acknowledgement"
  | "work_task"
  // v5: the interest signal resolves to the EXISTING scouting surface, where
  // the demand owner already reviews and acknowledges who raised their hand.
  | "demand_interest_signal"
  // v5: the SAME signal row seen from the worker's side. A second entity type
  // rather than a second table, because the destination differs and nothing
  // else does — routing both directions through one type would send a worker
  // to a company page they cannot open.
  | "demand_interest_response"
  // v6: the weekly digest points at the opportunities board — the surface
  // that recomputes every number the digest is about, at read time.
  | "weekly_digest"
  // v7: a saved search points at the opportunities board, where applying its
  // criteria recomputes the answer live.
  | "saved_search"
  // v8: the canonical invitation row, seen from the inviter's side.
  | "invitation"
  // v9: one public vacancy — resolves to its own page, /jobs/<vacancyId>.
  | "public_vacancy"
  // v10: one conversation — resolves to the thread itself when the row
  // carries its (uuid-validated) conversationId, else to the inbox.
  | "conversation"
  // v10: the reviewed journal entry — resolves to the worker's journal.
  | "journal_entry"
  // v11: one roster person an organization offered to link to the recipient.
  | "organization_person"
  // v12: one offer, seen from the demand owner's side (received) and from the
  // supplier's side (the answer) — two entity types because the destination
  // differs, the demand_interest_signal / _response precedent.
  | "team_demand_offer"
  | "team_demand_offer_response"
  | "agency_candidate_offer"
  | "agency_candidate_offer_response";

/**
 * The canonical RUNTIME list of the code-side event types — the union above,
 * kept in sync by the `satisfies` check (adding a type without listing it
 * here, or listing a slug the union does not know, is a compile error).
 * Consumers: the notification-preferences settings surface (one toggle row
 * per type) and slug validation in the preference write action. Never a
 * second taxonomy — the union stays the single source.
 */
export const NOTIFICATION_EVENT_TYPES = [
  "booking_proposed",
  "booking_accepted",
  "booking_declined",
  "booking_withdrawn",
  "absence_requested",
  "absence_approved",
  "absence_rejected",
  "engagement_created",
  "engagement_ended",
  "workflow_step_pending",
  "workflow_decided",
  "workflow_delegated",
  "workflow_escalated",
  "document_ack_assigned",
  "document_ack_completed",
  "document_expiring",
  "work_task_assigned",
  "demand_interest_expressed",
  "demand_interest_reviewed",
  "weekly_digest",
  "saved_search_match",
  "invitation_accepted",
  "job_alert",
  "message_received",
  "journal_review_decided",
  "history_link_offered",
  "team_offer_received",
  "team_offer_answered",
  "candidate_offer_received",
  "candidate_offer_answered",
  "history_link_ended",
  "history_link_withdrawn",
] as const satisfies readonly NotificationEventType[];

/** Compile-time exhaustiveness: a union member missing from the runtime list
 *  turns this alias into a named error type and the assignment fails. */
type EventTypesNotListed = Exclude<
  NotificationEventType,
  (typeof NOTIFICATION_EVENT_TYPES)[number]
>;
const _everyEventTypeListed: [EventTypesNotListed] extends [never]
  ? true
  : EventTypesNotListed = true;
void _everyEventTypeListed;

/**
 * Where a durable event TAKES YOU.
 *
 * A stored event states something that already happened — "your absence was
 * rejected", "your booking was answered". Telling someone that and giving them
 * no way to reach the thing is half a notification, and it is what the first
 * cut shipped: durable rows were merged into the bell with no `href` at all.
 *
 * That was not an oversight so much as a coupling — the panel used "has no
 * href" as its proxy for "this row has a persisted read state", so giving a
 * durable row a link silently removed the mark-all-read control. The two ideas
 * are now separate (`durable` says how it clears, `href` says where it goes),
 * which is what lets a stored event be both readable and reachable.
 *
 * Every target is a route that ALREADY EXISTS and already carries this entity
 * in the derived spine — no new surface, no new nav entry. `engagement` points
 * at the bookings page deliberately: an engagement is minted when a booking is
 * accepted, that page renders it, and both recipients (the company owner and
 * the worker) reach it there.
 *
 * Route existence is pinned by lib/guards/notification-event-links.test.ts.
 */
export const NOTIFICATION_ENTITY_HREF: Record<NotificationEntityType, string> = {
  booking_request: "/dashboard/bookings",
  worker_absence: "/dashboard/absences",
  engagement: "/dashboard/bookings",
  // The approvals area lives on the existing network route. The resolver
  // opens that area even when an older event has no usable instance ID.
  workflow_instance: "/dashboard/network",
  // The documents page is where all three document entities live: the
  // worker inventory, the org register and the acknowledgement inbox.
  worker_document: "/dashboard/documents",
  org_document: "/dashboard/documents",
  document_acknowledgement: "/dashboard/documents",
  // v4: the tasks surface already renders the assignee's list — the row the
  // event points at is in "my tasks" by construction (they are the assignee).
  work_task: "/dashboard/tasks",
  // v5: scouting is where a demand owner already sees interest signals on
  // their own demands (listDemandInterestForCompany feeds it), so the
  // notification lands the reader on the row it is about.
  demand_interest_signal: "/dashboard/company/scouting",
  // v5: "Mano susidomėjimai" already renders the worker's own interests and
  // their current status on the opportunities board — the answer they were
  // notified about is on the page the notification opens.
  demand_interest_response: "/dashboard/opportunities",
  // v6: the weekly digest's numbers (matching count, basis, gaps) are
  // recomputed live on the opportunities board — the digest row is only the
  // pointer to them (§19: no persisted fit values).
  weekly_digest: "/dashboard/opportunities",
  // Saved searches resolve from the worker's own stored question.
  saved_search: "/dashboard/opportunities",
  // v8: the sent-invitations list on the network page is where an inviter
  // already sees each invitation's state (opened / joined / accepted).
  invitation: "/dashboard/network",
  // v9: the bare route is a fallback only — `notificationEventHref` resolves a
  // job alert to the SPECIFIC ad (`/jobs/<vacancyId>`) from its metadata.
  public_vacancy: "/jobs",
  // v10: bare route is the inbox fallback; `notificationEventHref` resolves a
  // message row to its own thread (`/dashboard/communication/<id>`).
  conversation: "/dashboard/communication",
  // v10: the journal is where the worker already sees each entry's review
  // state; the reviewed entry is on the page the notification opens.
  journal_entry: "/dashboard/journal",
  // v11: the profile page renders every pending roster-link offer at its TOP
  // (RosterLinkOffers), with accept / refuse — the decision the row is about.
  organization_person: "/dashboard/profile",
  // v12: scouting renders both the team offers received on a need
  // (TeamOffersReceived) and the agency candidates waiting for a decision.
  team_demand_offer: "/dashboard/company/scouting",
  agency_candidate_offer: "/dashboard/company/scouting",
  // v12: the team's own offers and their state live on the people page
  // (TeamDemandOfferForm); an agency's candidate offers on partners
  // (AgencyBridgeSection).
  team_demand_offer_response: "/dashboard/company/people",
  agency_candidate_offer_response: "/dashboard/company/partners",
};

const ENTITY_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The canonical surface for a stored event, or undefined for an unknown
 *  entity type — an unmapped type renders as a plain row rather than a link
 *  to nowhere. */
export function notificationEventHref(
  entityType: string,
  metadata?: NotificationEventMetadata,
  entityId?: string,
  eventType?: string,
): string | undefined {
  const href = entityHref(entityType, metadata, entityId, eventType);
  // AN EVENT SENT FOR AN ORGANIZATION NAMES IT (owner 2026-12-04). The bell
  // and the e-mail mix every organization of a multi-org person; the link
  // names the organization the event was emitted for (`?org=`, lib/
  // navigation/workspace-href.ts) so the destination can say "your workspace
  // changed, open <org>" instead of showing another organization's list.
  // Only a dashboard page, only a uuid; an older row without it is unchanged.
  const organizationId = metadata?.organizationId;
  return href && href.startsWith("/dashboard") && typeof organizationId === "string" && ENTITY_ID_RE.test(organizationId)
    ? workspaceHref(href, organizationId.toLowerCase())
    : href;
}

function entityHref(
  entityType: string,
  metadata?: NotificationEventMetadata,
  entityId?: string,
  eventType?: string,
): string | undefined {
  const id = typeof entityId === "string" && ENTITY_ID_RE.test(entityId) ? entityId.toLowerCase() : undefined;
  if (entityType === "org_document") {
    return documentNoticeHref(entityType, id, metadata?.organizationId);
  }
  if (entityType === "document_acknowledgement" || entityType === "worker_document") {
    return documentNoticeHref(entityType, id);
  }
  if (id && entityType === "booking_request") return `/dashboard/bookings?booking=${id}`;
  if (entityType === "engagement" && id) {
    if (eventType === "engagement_created") return `/dashboard/bookings?booking=${id}`;
    if (eventType === "engagement_ended") return `/dashboard/network?engagement=${id}`;
  }
  if (id && entityType === "worker_absence") return `/dashboard/absences?absence=${id}`;
  if (entityType === "invitation") return `/dashboard/network?sentInvitation=${id ?? "unavailable"}`;
  // An ended link has no offer left to open: the person sees their history,
  // the organization its roster (where the row now reads unlinked).
  if (entityType === "organization_person" && eventType === "history_link_ended") return "/dashboard/profile";
  if (entityType === "organization_person" && eventType === "history_link_withdrawn") {
    return "/dashboard/company/people?view=import";
  }
  if (entityType === "organization_person") return `/dashboard/profile?historyOffer=${id ?? "unavailable"}`;
  if (entityType === "work_task") {
    return id ? `/dashboard/tasks?task=${id}#task-${id}` : NOTIFICATION_ENTITY_HREF.work_task;
  }
  if (entityType === "workflow_instance") {
    return workflowApprovalsHref(entityId);
  }
  if (entityType === "saved_search") {
    const searchId = metadata?.savedSearchId;
    const query = typeof searchId === "string" && ENTITY_ID_RE.test(searchId)
      ? `savedSearch=${searchId.toLowerCase()}`
      : `savedSearchNotice=${id ?? "unavailable"}`;
    return `${NOTIFICATION_ENTITY_HREF.saved_search}?${query}#saved-search-results`;
  }
  if (entityType === "journal_entry") {
    if (metadata?.journalEntryId && ENTITY_ID_RE.test(metadata.journalEntryId)) {
      return journalRecordHref(metadata.journalEntryId.toLowerCase());
    }
    // Historical entity IDs are one-way review hashes. The worker's Journal
    // can try to resolve them only within their own authorized records.
    return historicalJournalReviewHref(
      id,
      JOURNAL_REVIEW_DECISIONS.find((decision) => decision === metadata?.decision),
    );
  }
  if (entityType === "weekly_digest") {
    if (metadata?.focus === "profile_completion") return "/dashboard/profile?tab=edit#profile-edit";
    if (metadata?.focus === "journal") return `/dashboard/opportunities?weeklyJournal=${id ?? "unavailable"}`;
    if (!metadata?.focus && id) return "/dashboard/opportunities?view=weekly";
  }
  // A job alert opens THE JOB it is about, not a list: the click lands on the
  // real ad, where the worker can read it and take the next action.
  if (
    entityType === "public_vacancy" &&
    typeof metadata?.vacancyId === "string" &&
    ENTITY_ID_RE.test(metadata.vacancyId)
  ) {
    return `/jobs/${metadata.vacancyId}`;
  }
  // A message notification opens THE THREAD, not the inbox list.
  if (
    entityType === "conversation" &&
    typeof metadata?.conversationId === "string" &&
    ENTITY_ID_RE.test(metadata.conversationId)
  ) {
    return `/dashboard/communication/${metadata.conversationId}`;
  }
  if (entityType === "demand_interest_signal" || entityType === "demand_interest_response") {
    const query = new URLSearchParams({ interestNotice: id ?? "unavailable" });
    if (metadata?.requestId && ENTITY_ID_RE.test(metadata.requestId)) {
      query.set("request", metadata.requestId.toLowerCase());
    }
    const anchor = entityType === "demand_interest_signal" ? "scouting-interest-notice" : "worker-interest-notice";
    return `${NOTIFICATION_ENTITY_HREF[entityType]}?${query}#${anchor}`;
  }
  if (entityType === "team_demand_offer" || entityType === "agency_candidate_offer" ||
      entityType === "team_demand_offer_response" || entityType === "agency_candidate_offer_response") {
    const received = entityType === "team_demand_offer" || entityType === "agency_candidate_offer";
    // A withdrawn offer has no card left on the client's side (the received
    // list holds live offers only): its notice opens the need itself.
    if (entityType === "team_demand_offer" && metadata?.decision === "withdrawn" &&
        metadata.requestId && ENTITY_ID_RE.test(metadata.requestId)) {
      return `${NOTIFICATION_ENTITY_HREF[entityType]}?request=${metadata.requestId.toLowerCase()}`;
    }
    const params = new URLSearchParams({
      offerNotice: entityType.startsWith("team_") ? "team" : "candidate",
    });
    if (id) params.set("offer", id);
    if (received && metadata?.requestId && ENTITY_ID_RE.test(metadata.requestId)) {
      params.set("request", metadata.requestId.toLowerCase());
    }
    return `${NOTIFICATION_ENTITY_HREF[entityType]}?${params}`;
  }
  return NOTIFICATION_ENTITY_HREF[entityType as NotificationEntityType];
}

/**
 * The rendered type key for a stored event — `event_<type>`, or for a
 * focused weekly digest `event_weekly_digest_<focus>`, so the bell and the
 * activity page label the row for what it truthfully is. Pure.
 */
export function notificationRenderedType(
  eventType: string,
  metadata?: NotificationEventMetadata,
): string {
  if (
    eventType === "journal_review_decided" &&
    metadata?.decision &&
    (JOURNAL_REVIEW_DECISIONS as readonly string[]).includes(metadata.decision)
  ) {
    return `event_journal_review_decided_${metadata.decision}`;
  }
  if (
    (eventType === "team_offer_answered" || eventType === "candidate_offer_answered") &&
    metadata?.decision &&
    (OFFER_DECISIONS as readonly string[]).includes(metadata.decision)
  ) {
    return `event_${eventType}_${metadata.decision}`;
  }
  if (
    (eventType === "team_offer_received" || eventType === "team_offer_answered") &&
    metadata?.decision &&
    (TEAM_OFFER_CHANGES as readonly string[]).includes(metadata.decision)
  ) {
    return `event_team_offer_${metadata.decision}`;
  }
  if (
    eventType === "weekly_digest" &&
    metadata?.focus &&
    (WEEKLY_DIGEST_FOCUS as readonly string[]).includes(metadata.focus)
  ) {
    return `event_weekly_digest_${metadata.focus}`;
  }
  return `event_${eventType}`;
}

/** The ONLY metadata keys an event may carry — safe render hints, never
 *  free-form text. Widening this list is a reviewable act. */
const SAFE_METADATA_KEYS = [
  "country",
  "roleSlug",
  "startDate",
  "focus",
  // v9 job alert: PUBLIC ad facts only — the ad's own headline, its stated EUR
  // pay (absent when unknown) and its id. Never a worker fact, never a score.
  "title",
  "salary",
  "vacancyId",
  // v10 message: the thread's own (opaque uuid) id — a link target, never
  // content. Validated as a uuid again when the href is built.
  "conversationId",
  // v12 offer received: the (opaque uuid) id of the need the offer is for,
  // a link target only. Validated as a uuid again when the href is built.
  "requestId",
  // Opaque journal target for a review notice; the stored event ID dedupes
  // by review outcome and cannot identify the worker's journal record.
  "journalEntryId",
  "savedSearchId",
  // Org register expiry: the (opaque uuid) id of the organization that owns
  // the entry, so the link names the workspace (`?org=`) and the document
  // page can offer to open it when another workspace is active. A link
  // target only; validated as a uuid on write and again when the href is built.
  "organizationId",
  // v10 journal review: one of JOURNAL_REVIEW_DECISIONS — which outcome the
  // worker is being told about. Never the reviewer's note.
  "decision",
] as const;

/** The three outcomes a journal review can record (the review RPC's own
 *  vocabulary — lib/journal/review-status REVIEW_DECISIONS). */
/** v12: the two answers an offer can get — rendered as
 *  `event_<team|candidate>_offer_answered_<decision>`. */
export const OFFER_DECISIONS = ["accepted", "declined"] as const;

/** What changed on a live team / company offer, carried as `decision` on the
 *  two existing team-offer types (no new stored type): rendered as
 *  `event_team_offer_<change>`, so the bell says exactly what happened. */
export const TEAM_OFFER_CHANGES = ["terms_proposed", "terms_confirmed", "terms_agreed", "crew_changed", "withdrawn"] as const;
export type TeamOfferChange = (typeof TEAM_OFFER_CHANGES)[number];

export const JOURNAL_REVIEW_DECISIONS = [
  "approved",
  "rejected",
  "changes_requested",
] as const;
export type JournalReviewDecision = (typeof JOURNAL_REVIEW_DECISIONS)[number];

/**
 * `focus` — what a WEEKLY DIGEST row may truthfully claim (2026-09-17).
 * The digest used to promise "your week's work AND opportunities" to every
 * recipient, including people whose board could only answer
 * missing_profile_info; a bell that leads to "we do not know enough about
 * you" is not first value. The row stays a POINTER (§19(d): no counts), but
 * it now says which kind of pointer it is:
 *   - (absent)              — the read-time path confirmed the person is
 *                             matchable: the digest may speak of opportunities;
 *   - "profile_completion"  — the person is NOT matchable yet (no work type
 *                             or no skill evidence): the digest asks them to
 *                             confirm what work they do, and lands on the
 *                             profile, not on an empty board;
 *   - "journal"             — the cron sweep, which can only know the person
 *                             logged work this week (service_role cannot read
 *                             skills): the digest speaks of the journal only.
 */
export const WEEKLY_DIGEST_FOCUS = ["profile_completion", "journal"] as const;
export type WeeklyDigestFocus = (typeof WEEKLY_DIGEST_FOCUS)[number];
export type NotificationEventMetadata = Partial<
  Record<(typeof SAFE_METADATA_KEYS)[number], string>
>;

export interface NotificationEventInput {
  readonly recipientProfileId: string;
  readonly eventType: NotificationEventType;
  readonly entityType: NotificationEntityType;
  readonly entityId: string;
  readonly metadata?: NotificationEventMetadata;
  /**
   * A fact that recurs for the SAME entity in a new period (a renewed
   * document that enters its expiry window again) names that period here, as
   * a calendar day (YYYY-MM-DD). The dedupe key then scopes to it, so the new
   * period is announced once and the old one is never repeated. Anything that
   * is not a calendar day is ignored (the plain per-entity key). The key holds
   * only a short hash of the period, never the day itself: the key is stored
   * on the recipient's row, and the day (a document's validity end) is not
   * something the key should carry.
   */
  readonly dedupePeriod?: string;
  /**
   * A per-entity value the recipient's key alone does not reveal (the
   * entity row's `created_at`). Used only when no server key is configured,
   * so the period tag stays opaque without a secret. See `dedupePeriodTag`.
   */
  readonly dedupeSalt?: string;
  /**
   * A different FACT about the same entity (a later terms version of one
   * offer): announced once per detail. A short closed word, never text from
   * a person; anything else is ignored (the plain per-entity key).
   */
  readonly dedupeDetail?: string;
}

const DEDUPE_DETAIL = /^[a-z][a-z0-9_-]{0,39}$/;
const PERIOD_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** One event per (type, entity) per recipient — a retried action re-emitting
 *  the same fact is a no-op; with a period, one per (type, entity, period).
 *  Always returns a key: a period that cannot be tagged opaquely falls back
 *  to the plain per-entity key, so a reminder is never refused.
 *  Pure; exported for tests and emitters. */
export function notificationDedupeKey(
  eventType: NotificationEventType,
  entityId: string,
  period?: string,
  salt?: string,
): string {
  if (!period || !PERIOD_DAY.test(period)) return `${eventType}:${entityId}`;
  const tag = dedupePeriodTag(entityId, period, salt);
  return tag === null ? `${eventType}:${entityId}` : `${eventType}:${entityId}:${tag}`;
}

/** A short, stable, opaque tag for a dedupe period: the same entity and
 *  period always give the same tag; the tag does not spell the period.
 *
 *  A plain hash of (entity id, day) could be brute-forced by anyone holding
 *  the entity id: there are only a few thousand plausible days. So:
 *   1. With a usable server key: an HMAC under a key derived from, and
 *      domain-separated from, the confirmation-token key
 *      (`CONVERSATION_TOKEN_SECRET`, the derivation pattern of
 *      `lib/capabilities/confirmable.ts`). Prefix `p`.
 *   2. Without one: a hash that also mixes in `salt` — the entity row's
 *      `created_at` (microsecond precision), which never changes on renewal
 *      and is not derivable from the key or the entity id. Prefix `s`.
 *      Whoever can read the row can already read its validity end, so the
 *      salt adds nothing for them and closes the brute-force for anyone else.
 *   3. Neither: `null` — the caller uses the plain per-entity key (one
 *      reminder per document, never a refused one).
 *  A key that later becomes available (or rotates) changes the tag once:
 *  at most one repeat reminder for the current period, never a missed one. */
export function dedupePeriodTag(
  entityId: string,
  period: string,
  salt?: string,
): string | null {
  const verdict = confirmationKeyMaterial({
    dedicated: process.env.CONVERSATION_TOKEN_SECRET,
  });
  if (verdict.ok) {
    const key = createHash("sha256")
      .update(`notification-dedupe-period:v1:${verdict.material}`)
      .digest();
    return `p${createHmac("sha256", key).update(`${entityId}|${period}`).digest("hex").slice(0, 12)}`;
  }
  // FALLBACK ONLY. `created_at` is a pseudo-secret, not a key: it is enough
  // to keep the tag from being brute-forced from the entity id alone, and no
  // more. Production never takes this branch — `ops/vps/lm-prod-run.sh`
  // refuses to start a release whose env lacks CONVERSATION_TOKEN_SECRET, so
  // there the HMAC above always applies. This path exists for local stacks
  // and previews started without the key.
  const trimmed = salt?.trim();
  if (!trimmed) return null;
  return `s${createHash("sha256")
    .update(`notification-dedupe-period:salted:v1|${entityId}|${period}|${trimmed}`)
    .digest("hex")
    .slice(0, 12)}`;
}

/** Postgres/PostgREST codes that prove the store is ABSENT (unapplied
 *  migration), as distinct from broken — the same set seen.ts documents. */
const FEATURE_ABSENT_CODES = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);
const UNIQUE_VIOLATION = "23505";
/** The `notification_events_dedupe` unique constraint: one event per recipient and key. */
const NOTIFICATION_DEDUPE_CONFLICT = "recipient_profile_id,dedupe_key";

/**
 * `42501 insufficient_privilege`: the store EXISTS but the writer role holds
 * no INSERT grant on it. Production has answered every emit this way since
 * 2026-07-05 (the GRANT is the owner's RED draft, PR #1566). Measured
 * 2026-09-06: 40 identical `emit failed unexpectedly (weekly_digest): 42501`
 * lines in 12 h of Vercel runtime logs — one per dashboard render, each
 * preceded by three reads that only exist to feed the write.
 *
 * NAMED STATE, not a retry loop: after one sighting the process skips emits
 * for `STORE_WRITE_BLOCKED_TTL_MS` and reports `write_blocked` instead of
 * repeating a write that cannot succeed. The TTL keeps it honest — once the
 * grant lands, a warm instance resumes within the window and a fresh one
 * immediately. Nothing about the missing grant is hidden: the log line still
 * fires, once per window, naming the state.
 */
const INSUFFICIENT_PRIVILEGE = "42501";
const STORE_WRITE_BLOCKED_TTL_MS = 15 * 60 * 1000;
let storeWriteBlockedUntil = 0;

/** True while the store is known to refuse writes (42501 seen within the TTL). */
export function isNotificationStoreWriteBlocked(now: number = Date.now()): boolean {
  return now < storeWriteBlockedUntil;
}

/** Test seam — clears the process-scoped block. */
export function resetNotificationStoreWriteBlock(): void {
  storeWriteBlockedUntil = 0;
}

export type NotificationWriteOutcome =
  | { readonly kind: "written" }
  | { readonly kind: "duplicate" }
  | { readonly kind: "feature_unavailable" }
  /** Store present, writer unprivileged (42501) — skipped, not retried. */
  | { readonly kind: "write_blocked"; readonly code: string }
  | { readonly kind: "unexpected_error"; readonly code: string };

function sanitizeMetadata(
  metadata: NotificationEventMetadata | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!metadata) return out;
  for (const key of SAFE_METADATA_KEYS) {
    const value = metadata[key];
    if ((key === "journalEntryId" || key === "requestId" || key === "savedSearchId" || key === "organizationId") && (typeof value !== "string" || !ENTITY_ID_RE.test(value))) continue;
    if (typeof value === "string" && value.length > 0) {
      out[key] = value.slice(0, 120);
    }
  }
  return out;
}

/**
 * Emit one durable event. Call with the ADMIN client, after the domain write
 * succeeded. Never throws.
 */
export async function emitNotificationEvent(
  admin: DbClient,
  input: NotificationEventInput,
): Promise<NotificationWriteOutcome> {
  if (isNotificationStoreWriteBlocked()) {
    return { kind: "write_blocked", code: INSUFFICIENT_PRIVILEGE };
  }
  try {
    // ON CONFLICT DO NOTHING on the dedupe key: a repeated emit of the same fact is the
    // expected no-op, not an error. A plain insert answered it with 23505 / HTTP 409 and an
    // ERROR line in the database log on every repeat. The returned row tells the two apart:
    // one row = written, no row = it already existed.
    const { data, error } = await admin
      .from("notification_events")
      .upsert(notificationEventRow(input) as never, {
        onConflict: NOTIFICATION_DEDUPE_CONFLICT,
        ignoreDuplicates: true,
      })
      .select("id");
    if (!error) {
      return Array.isArray(data) && data.length === 0 ? { kind: "duplicate" } : { kind: "written" };
    }
    // Not expected with DO NOTHING; kept so a 23505 can never read as a failure.
    if (error.code === UNIQUE_VIOLATION) return { kind: "duplicate" };
    if (error.code && FEATURE_ABSENT_CODES.has(error.code)) {
      return { kind: "feature_unavailable" };
    }
    if (error.code === INSUFFICIENT_PRIVILEGE) {
      storeWriteBlockedUntil = Date.now() + STORE_WRITE_BLOCKED_TTL_MS;
      console.error(
        `[notifications] store refuses writes (42501 insufficient_privilege) — emits skipped for ${STORE_WRITE_BLOCKED_TTL_MS / 60000} min; the INSERT grant is owner-gated (#1566)`,
      );
      return { kind: "write_blocked", code: INSUFFICIENT_PRIVILEGE };
    }
    return { kind: "unexpected_error", code: error.code ?? "unknown" };
  } catch {
    return { kind: "unexpected_error", code: "thrown" };
  }
}

/** The stored row for one event (the same for a single and a batched emit). */
function notificationEventRow(input: NotificationEventInput) {
  return {
    recipient_profile_id: input.recipientProfileId,
    event_type: input.eventType,
    entity_type: input.entityType,
    entity_id: input.entityId,
    dedupe_key:
      notificationDedupeKey(
        input.eventType,
        input.entityId,
        input.dedupePeriod,
        input.dedupeSalt,
      ) + (input.dedupeDetail && DEDUPE_DETAIL.test(input.dedupeDetail) ? `:${input.dedupeDetail}` : ""),
    metadata: sanitizeMetadata(input.metadata),
  };
}

/**
 * Emit SEVERAL durable events in ONE insert (same ON CONFLICT DO NOTHING on
 * the dedupe key as `emitNotificationEvent`, so a repeat is a no-op, never an
 * error). For read-time emitters that would otherwise send one request per
 * reminder. Call with the ADMIN client. Never throws; an empty list writes
 * nothing. The outcome covers the whole batch: "written" when at least one
 * row was new, "duplicate" when every row already existed.
 */
export async function emitNotificationEvents(
  admin: DbClient,
  inputs: readonly NotificationEventInput[],
): Promise<NotificationWriteOutcome> {
  if (inputs.length === 0) return { kind: "duplicate" };
  if (isNotificationStoreWriteBlocked()) {
    return { kind: "write_blocked", code: INSUFFICIENT_PRIVILEGE };
  }
  try {
    const { data, error } = await admin
      .from("notification_events")
      .upsert(inputs.map(notificationEventRow) as never, {
        onConflict: NOTIFICATION_DEDUPE_CONFLICT,
        ignoreDuplicates: true,
      })
      .select("id");
    if (!error) {
      return Array.isArray(data) && data.length === 0 ? { kind: "duplicate" } : { kind: "written" };
    }
    if (error.code === UNIQUE_VIOLATION) return { kind: "duplicate" };
    if (error.code && FEATURE_ABSENT_CODES.has(error.code)) {
      return { kind: "feature_unavailable" };
    }
    if (error.code === INSUFFICIENT_PRIVILEGE) {
      storeWriteBlockedUntil = Date.now() + STORE_WRITE_BLOCKED_TTL_MS;
      return { kind: "write_blocked", code: INSUFFICIENT_PRIVILEGE };
    }
    return { kind: "unexpected_error", code: error.code ?? "unknown" };
  } catch {
    return { kind: "unexpected_error", code: "thrown" };
  }
}

/** Fire-and-forget wrapper for action call sites: report, never propagate. */
export function emitNotificationEventInBackground(
  admin: DbClient,
  input: NotificationEventInput,
): void {
  void emitNotificationEvent(admin, input).then((outcome) => {
    if (outcome.kind === "unexpected_error") {
      // Not swallowed silently — the approved degradations (absent store,
      // unprivileged writer) never reach here, so this line only fires on
      // something real.
      console.error(
        `[notifications] emit failed unexpectedly (${input.eventType}): ${outcome.code}`,
      );
    }
  });
}

// ── READ SIDE (the recipient's own client — RLS scopes every row) ───────────

export interface NotificationEventRow {
  readonly id: string;
  readonly eventType: NotificationEventType;
  readonly entityType: NotificationEntityType;
  readonly entityId: string;
  readonly createdAt: string;
  readonly readAt: string | null;
  readonly metadata: NotificationEventMetadata;
}

export type NotificationFeedResult =
  | {
      readonly kind: "ready";
      readonly events: readonly NotificationEventRow[];
      /** The REAL unread total (a head count), not the unread rows of the
       *  loaded window. */
      readonly unreadCount: number;
      /** True when the exact count could not be read and `unreadCount` is only
       *  the unread rows inside the loaded window (a lower bound). */
      readonly unreadCountIsWindowOnly?: boolean;
    }
  | { readonly kind: "feature_unavailable" }
  | { readonly kind: "unexpected_error"; readonly code: string };

const FEED_LIMIT = 20;
/** Hard ceiling for callers that ask for more (the activity page's full
 *  list) — a page is not an export; larger reads stay a deliberate API. */
const FEED_LIMIT_MAX = 200;

/** The thread a conversation-entity row points at, or null. */
function rowConversationId(row: {
  readonly entityType: string;
  readonly metadata: NotificationEventMetadata;
}): string | null {
  if (row.entityType !== "conversation") return null;
  const id = row.metadata?.conversationId;
  return typeof id === "string" && id.length > 0 ? id : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Upper bound on the threads one person was removed from that the filter
 *  carries (it travels in the request URL). */
const LOST_THREADS_MAX = 200;

/**
 * The threads the READER was removed from (P0 chat privacy, owner
 * 2026-11-11): their OWN participant rows with `revoked_at` set, read under
 * their own session (`conversation_participants_select` always shows a
 * person their own row). Only a complete removal list can authorize the feed.
 * Null means the read failed. A truncated list requires a check scoped to the page.
 */
export async function lostConversationIds(
  client: DbClient,
  readerProfileId: string,
  conversationIds?: readonly string[],
): Promise<readonly string[] | "truncated" | null> {
  try {
    if (conversationIds?.length === 0) return [];
    if (conversationIds?.some(id => !UUID_RE.test(id))) return null;
    const grants = client
      .from("conversation_participants")
      .select("conversation_id", { count: "exact" })
      .eq("profile_id", readerProfileId)
      .not("revoked_at", "is", null);
    const query = conversationIds ? grants.in("conversation_id", conversationIds) : grants;
    const { data, error, count } = await query.limit(LOST_THREADS_MAX);
    if (error || !Array.isArray(data) || typeof count !== "number") return null;
    if (count > data.length) return "truncated";
    return (data as { conversation_id?: string | null }[])
      .map((r) => r.conversation_id)
      .filter((id): id is string => typeof id === "string" && UUID_RE.test(id));
  } catch {
    return null;
  }
}

/** The PostgREST filter that keeps every row except a lost thread's chat
 *  rows. Applied IN the query, so the page limit and the unread count are
 *  both computed over what the reader may still see. Ids are uuid-checked
 *  before they reach the filter string. */
export function lostThreadsFilter(lost: readonly string[]): string | null {
  const ids = lost.filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return null;
  return `entity_type.neq.conversation,metadata->>conversationId.is.null,metadata->>conversationId.not.in.(${ids.join(",")})`;
}

type RawFeedRow = Record<string, unknown>;

function toEventRow(row: RawFeedRow): NotificationEventRow {
  return {
    id: String(row.id),
    eventType: row.event_type as NotificationEventType,
    entityType: row.entity_type as NotificationEntityType,
    entityId: String(row.entity_id),
    createdAt: String(row.created_at),
    readAt: (row.read_at as string | null) ?? null,
    metadata: (row.metadata as NotificationEventMetadata) ?? {},
  };
}

/** The recipient's own feed, newest first, with the true unread count.
 *  `limit` defaults to the bell's 20; the activity page passes a higher
 *  value (clamped to FEED_LIMIT_MAX) so stored facts older than the bell
 *  window stay reachable.
 *
 *  A thread the reader was REMOVED from keeps its rows (audit facts, never
 *  deleted or re-marked) but they leave the feed and the unread total. The
 *  removal check runs only when it can matter — the page holds a chat row,
 *  or more unread rows exist than the page shows — so an ordinary feed costs
 *  no extra request; when it finds a removal, the feed and the count are
 *  read again with those threads excluded IN the query (a full page, an
 *  exact count).
 *
 *  `unreadTotal: false` leaves the unread total out (the bell shows no
 *  number): one query less on every dashboard render, the same rows. */
export async function readMyNotificationEvents(
  client: DbClient,
  limit: number = FEED_LIMIT,
  { unreadTotal = true }: { readonly unreadTotal?: boolean } = {},
): Promise<NotificationFeedResult> {
  const rowLimit = Math.max(1, Math.min(Math.floor(limit), FEED_LIMIT_MAX));
  const read = (filter: string | null, withCount = unreadTotal) => {
    const feed = client
      .from("notification_events")
      .select("id, recipient_profile_id, event_type, entity_type, entity_id, created_at, read_at, metadata");
    // The unread TOTAL is its own count query: counting unread rows inside
    // the loaded window capped it at the window (20 by default) and let the
    // "unread" number disagree with the real backlog.
    const readCount = () => {
      const count = client
        .from("notification_events")
        .select("id", { count: "exact", head: true });
      return (filter ? count.or(filter) : count).is("read_at", null);
    };
    return Promise.all([
      (filter ? feed.or(filter) : feed).order("created_at", { ascending: false }).limit(rowLimit),
      withCount ? readCount() : { error: null, count: null },
    ]);
  };
  try {
    const [{ data, error }, unreadRes] = await read(null);
    if (error) {
      if (error.code && FEATURE_ABSENT_CODES.has(error.code)) {
        return { kind: "feature_unavailable" };
      }
      return { kind: "unexpected_error", code: error.code ?? "unknown" };
    }
    const firstRaw = (data ?? []) as RawFeedRow[];
    let rows = firstRaw.map(toEventRow);
    let exact =
      !unreadRes.error && typeof unreadRes.count === "number" ? unreadRes.count : null;

    // Every row is the reader's own (RLS), so any row names the reader.
    const owner = firstRaw.find((r) => typeof r.recipient_profile_id === "string");
    const reader = owner ? String(owner.recipient_profile_id) : null;
    const loadedUnread = rows.filter((r) => r.readAt === null).length;
    const mayHoldChat =
      rows.some((r) => rowConversationId(r) !== null) || (exact !== null && exact > loadedUnread);
    if (reader && mayHoldChat) {
      const unavailable = { kind: "unexpected_error", code: "conversation_visibility_unavailable" } as const;
      const windowRemovals = (page: NotificationEventRow[]) => {
        const ids = [...new Set(page.map(rowConversationId).filter(id => id !== null))];
        return lostConversationIds(client, reader, ids);
      };
      const allLost = await lostConversationIds(client, reader);
      const windowOnly = allLost === "truncated";
      const lost = windowOnly ? await windowRemovals(rows) : allLost;
      if (lost === null || lost === "truncated") return unavailable;
      if (windowOnly) exact = null;
      const filter = lostThreadsFilter(lost);
      if (filter) {
        const [again, againUnread] = await read(filter, unreadTotal && !windowOnly);
        if (again.error) return { kind: "unexpected_error", code: again.error.code ?? "unknown" };
        rows = ((again.data ?? []) as RawFeedRow[]).map(toEventRow);
        exact =
          !againUnread.error && typeof againUnread.count === "number" ? againUnread.count : null;
        if (windowOnly) {
          // The refill can introduce other threads. If a full refill still contains
          // removals, more permitted rows may lie behind it: the page is unknown.
          const remaining = await windowRemovals(rows);
          if (remaining === null || remaining === "truncated") return unavailable;
          if (remaining.length > 0) {
            if (rows.length === rowLimit) return unavailable;
            const hidden = new Set(remaining);
            rows = rows.filter(row => !hidden.has(rowConversationId(row) ?? ""));
          }
        }
      }
    }

    const events: NotificationEventRow[] = rows;
    const windowUnread = events.filter((e) => e.readAt === null).length;
    return {
      kind: "ready",
      events,
      unreadCount: exact ?? windowUnread,
      ...(exact === null ? { unreadCountIsWindowOnly: true } : {}),
    };
  } catch {
    return { kind: "unexpected_error", code: "thrown" };
  }
}

export type MarkReadOutcome =
  | { readonly kind: "persisted" }
  | { readonly kind: "feature_unavailable" }
  | { readonly kind: "unexpected_error"; readonly code: string };

/**
 * Mark ALL of the caller's unread events read — PERSISTED, not a client
 * setState. RLS + the column-level grant mean this can only ever touch the
 * caller's own read_at markers, whatever the client sends.
 */
export async function markAllNotificationEventsRead(
  client: DbClient,
  nowIso: string,
): Promise<MarkReadOutcome> {
  try {
    const { error } = await client
      .from("notification_events")
      .update({ read_at: nowIso } as never)
      .is("read_at", null);
    if (error) {
      if (error.code && FEATURE_ABSENT_CODES.has(error.code)) {
        return { kind: "feature_unavailable" };
      }
      return { kind: "unexpected_error", code: error.code ?? "unknown" };
    }
    return { kind: "persisted" };
  } catch {
    return { kind: "unexpected_error", code: "thrown" };
  }
}

/**
 * Mark the caller's unread new-message rows of ONE thread read — opening the
 * thread is reading what those bell rows point at (chat audit 2026-11-11,
 * defect 7: the thread's own read marker moved, the bell stayed unread).
 * Same authority as the two mark-read helpers around it: RLS and the
 * column-level `update (read_at)` grant mean only the caller's own markers
 * can change. A non-uuid id matches nothing and changes nothing.
 */
export async function markConversationNotificationsRead(
  client: DbClient,
  conversationId: string,
  nowIso: string,
): Promise<MarkReadOutcome> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId)) {
    return { kind: "persisted" };
  }
  try {
    const { error } = await client
      .from("notification_events")
      .update({ read_at: nowIso } as never)
      .eq("event_type", "message_received")
      .eq("metadata->>conversationId", conversationId)
      .is("read_at", null);
    if (error) {
      if (error.code && FEATURE_ABSENT_CODES.has(error.code)) {
        return { kind: "feature_unavailable" };
      }
      return { kind: "unexpected_error", code: error.code ?? "unknown" };
    }
    return { kind: "persisted" };
  } catch {
    return { kind: "unexpected_error", code: "thrown" };
  }
}

/**
 * Mark ONE of the caller's events read — the per-row sibling of the
 * mark-all above (completion v1). Same authority: the applied store's
 * update policy (`notification_events_mark_read_own`) plus the
 * column-level `grant update (read_at)` mean this can only ever stamp the
 * caller's own read marker on the named row, whatever id a crafted client
 * sends — a stranger's id simply matches zero rows. Idempotent: an
 * already-read row is filtered out and the call still reports `persisted`.
 */
export async function markNotificationEventRead(
  client: DbClient,
  eventId: string,
  nowIso: string,
): Promise<MarkReadOutcome> {
  try {
    const { error } = await client
      .from("notification_events")
      .update({ read_at: nowIso } as never)
      .eq("id", eventId)
      .is("read_at", null);
    if (error) {
      if (error.code && FEATURE_ABSENT_CODES.has(error.code)) {
        return { kind: "feature_unavailable" };
      }
      return { kind: "unexpected_error", code: error.code ?? "unknown" };
    }
    return { kind: "persisted" };
  } catch {
    return { kind: "unexpected_error", code: "thrown" };
  }
}
