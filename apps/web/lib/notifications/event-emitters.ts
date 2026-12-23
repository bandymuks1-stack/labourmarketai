import "server-only";

/**
 * DOMAIN EVENT EMITTERS — the glue between a completed domain write and the
 * durable notification store.
 *
 * Every function here:
 *   - runs with the ADMIN client (the table grants authenticated no INSERT);
 *   - is called AFTER the domain RPC succeeded and is AWAITED end to end at
 *     every WRITE-PATH call site (see SERVERLESS DELIVERY below);
 *   - resolves the RECIPIENT from FACTS the write path hands over — read by
 *     the caller, under the caller's OWN session, from the row the caller
 *     just wrote (the RPC's return or a caller-scoped select). Never from
 *     browser input, and never through an admin read of a domain table (see
 *     SERVICE_ROLE GRANT TRUTH below);
 *   - never throws — so awaiting one can never fail the domain write it
 *     follows. Every failure collapses to a greppable console marker AND a
 *     returned `NotificationEmitResult`, so a caller can tell delivered from
 *     not without a database.
 *
 * SERVICE_ROLE GRANT TRUTH (verified on production 2026-09-23 through
 * information_schema.role_table_grants, grantee = 'service_role'). Production
 * deliberately allowlists service_role table grants. The notification spine
 * holds exactly: notification_events INSERT/SELECT/UPDATE,
 * notification_preferences SELECT, workers SELECT, journal_entries SELECT
 * (and company_memberships, unrelated). It holds NOTHING on booking_requests,
 * company_worker_engagements, work_tasks, worker_absences, companies,
 * demand_interest_signals, customer_requests, invitations or profiles.
 *
 * Until 2026-09-23 the booking, engagement (created + ended), task and
 * absence emitters opened with an admin read of exactly those ungranted
 * tables; PostgREST answered 42501, `maybeSingle()` surfaced it as a null
 * row, and every one of them logged `row_unreadable` and delivered nothing —
 * the same class as the demand-interest silence closed by #1761. The
 * CORRECTION to migration 20260908070000's comment (which may not be edited:
 * applied files are frozen): the `workers` grant did NOT repair the booking
 * and absence emitters, because their FIRST read was the domain row, not the
 * worker. The fix grants nothing: the write path reads its own row and hands
 * the facts over. The only admin reads left in the write-path emitters are
 * `workers` (granted), the recipient's preferences (granted) and the event
 * insert (granted). `lib/guards/notification-emitters-carry-facts.test.ts`
 * pins this module off the ungranted tables.
 *
 * SERVERLESS DELIVERY (2026-08-31, TRAIN 10). These emitters were written
 * fire-and-forget for a server that outlives the response. On Vercel's
 * serverless runtime the invocation can be FROZEN the instant the action
 * returns, killing a detached insert mid-flight — which is exactly what made
 * the live `demand_interest_expressed` emitter deliver NOTHING in production
 * (only backfill rows existed). Every write-path emitter therefore awaits its
 * insert(s) through `emitNotificationEvent` and its call site awaits the
 * emitter. The ONLY detached emitters left are the three READ-TIME ones at the
 * bottom (document_expiring ×2, weekly_digest): they are re-derived on every
 * page visit and deduped by the store's UNIQUE (recipient, dedupe_key), so a
 * killed insert self-heals on the next visit instead of losing a fact — and an
 * await there would tax a read path for no durability gain.
 *
 * RECIPIENT DECISIONS, STATED (v1):
 *   booking_proposed    → the WORKER the employer proposed to.
 *   booking_accepted    → the booking OWNER (employer) — the worker acted.
 *   booking_declined    → the booking OWNER (employer).
 *   engagement_created  → BOTH parties: a new engagement changes both diaries.
 *   absence_requested   → the WORKER, only when someone ELSE filed it for
 *                         them. The manager-side "requests awaiting review"
 *                         signal stays with the derived spine count
 *                         (pending-absence-reviews) — that is the correct
 *                         shape for "N need attention now", and duplicating
 *                         it durably per-manager would need an org-membership
 *                         fan-out this v1 deliberately does not attempt.
 *   absence_approved /
 *   absence_rejected    → the WORKER (and the requester, if different) — the
 *                         exact "outcome the offline worker never learns
 *                         about" gap the durable store exists to close.
 *   demand_interest_expressed
 *                       → the DEMAND OWNER (v5) — the same gap on the
 *                         employer side; never the worker who acted.
 *   demand_interest_reviewed
 *                       → the WORKER who raised their hand (v5) — the return
 *                         direction, so the smaller party is not the one left
 *                         guessing. Never the person who did the answering.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { DOCUMENT_EXPIRING_WINDOW_DAYS } from "@/lib/config/documents";
import {
  emitNotificationEvent,
  emitNotificationEventInBackground,
  emitNotificationEvents,
  isNotificationStoreWriteBlocked,
  notificationDedupeKey,
  type NotificationEventInput,
  type JournalReviewDecision,
  type NotificationEntityType,
  type NotificationEventMetadata,
  type NotificationEventType,
  type TeamOfferChange,
} from "./events";
import {
  hasCurrentWeekDigest,
  weeklyDigestEntityId,
  type WeeklyDigestSkipRow,
} from "./weekly-digest-emitter";
import {
  readNotificationPreferencesFor,
  resolveChannelEnabled,
  type NotificationPreferenceRow,
} from "./notification-preferences";
import {
  maybeDispatchNotificationEmail,
  type NotificationEmailDispatchOutcome,
} from "./email-dispatch";
import { maybeDispatchWebPush } from "./web-push-dispatch";
import {
  journalReviewEntityId,
  messageReceivedEntityId,
} from "./message-coalescing";
import { savedSearchMatchEntityId } from "@/lib/opportunities/saved-search-alert-id";
import {
  heldRolesOpenOrgRegister,
  membershipOpensEmployerSurface,
} from "@/lib/company/role-capabilities";
import { getWorkerCoreRow } from "../data/worker-core";
import { createClient as createServerClient } from "@/lib/supabase/server";
import { buildOwnWorkerContext } from "@/lib/opportunities/worker-subject";
import { getWorkerJobRecommendations } from "@/lib/opportunities/recommendations";
import { getWeeklyPersonalIntelligence } from "../worker/weekly-intelligence";

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * The OTHER party of a team offer, as the recipient of its notification: for
 * the team that offered or withdrew, the owner of the need; for the company
 * answering, the person who made the offer. Neither side can read the other
 * under its own RLS, so it comes from the gated SECURITY DEFINER
 * `team_offer_counterpart_v1` (20261112213100, RED, owner-gated).
 *
 * Decision 0033: that identity must never reach the other party. The function
 * is executable by service_role ONLY, so it is called here with the admin
 * client, passing the caller id the calling server action verified from the
 * session (never browser input) and the event being notified. It answers only
 * when the offer's current state matches the event and the caller is on the
 * side that caused it. The id addresses one notification row and is never
 * returned to the browser, MCP or chat. Until the migration is applied, or on
 * any error, this is null and the notification names an unresolved recipient
 * instead of guessing.
 */
export async function resolveTeamOfferCounterpart(
  offerId: string,
  callerId: string,
  event: "offered" | "withdrawn" | "accepted" | "declined",
): Promise<string | null> {
  try {
    const { data, error } = await (createAdminClient() as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
    }).rpc("team_offer_counterpart_v1", { p_offer_id: offerId, p_caller: callerId, p_event: event });
    return !error && typeof data === "string" ? data : null;
  } catch {
    return null;
  }
}

/**
 * ONE greppable marker for "the domain write happened and the recipient was
 * not told" — the generic sibling of `INTEREST_UNDELIVERED` below, which
 * production proved was needed: without a marker, a permanent delivery
 * failure is indistinguishable from success anywhere outside the database.
 * Carries the EVENT TYPE and a bounded reason only — never free text, ids,
 * payloads or people. Approved silences (self-assignment, self-ack,
 * `duplicate`, `feature_unavailable`) deliberately do NOT come through here,
 * so a hit is always something to look at.
 */
export const NOTIFICATION_UNDELIVERED = "[notifications] recipient not told";

function notDelivered(
  eventType: string,
  reason: string,
  detail?: string,
): void {
  console.warn(
    NOTIFICATION_UNDELIVERED,
    detail ? { eventType, reason, detail } : { eventType, reason },
  );
}

/**
 * The recipient's stored preference rows, FAIL-OPEN (completion v1): if the
 * preferences table cannot be read — absent, degraded, anything — this
 * returns NO rows, and `resolveChannelEnabled` then applies the channel
 * defaults (in-app ON, email OFF). A preferences outage must never silently
 * kill notifications; only an explicit stored opt-out may.
 */
async function readPrefRowsFailOpen(
  admin: AdminClient,
  recipientProfileId: string,
): Promise<readonly NotificationPreferenceRow[]> {
  const prefs = await readNotificationPreferencesFor(admin, recipientProfileId);
  return prefs.kind === "ok" ? prefs.rows : [];
}

/** The email dispatcher's outcome tag (`sent`, `send_failed`, ...). */
export type EmailOutcomeKind = NotificationEmailDispatchOutcome["kind"];

/** What `deliver` did — the cron route reports these honestly. */
type DeliverOutcome =
  | "written"
  | "duplicate"
  | "feature_unavailable"
  /** Store present, writer unprivileged (42501) — skipped for a bounded
   *  window, not retried (Lane H 2026-09-06; owner GRANT pending, #1566). */
  | "write_blocked"
  | "unexpected_error"
  /** The recipient stored an explicit in-app opt-out for this type. */
  | "suppressed_preference"
  /** The send-time re-check said the recipient may no longer be told (a
   *  participant removed between the read and the delivery). */
  | "recipient_ineligible";

/**
 * Why a write-path emitter did not deliver. The LOGGED reasons are real
 * misses (the marker fires); the rest are approved silences or named
 * degradations that stay quiet, exactly as before — a marker that fires on
 * correct behaviour is one everybody learns to ignore.
 */
export type NotificationUndeliveredReason =
  /** LOGGED — the facts named nobody to tell (null id, unresolvable worker). */
  | "recipient_unresolved"
  /** LOGGED — the store refused the row with a code that is not a known state. */
  | "insert_failed"
  /** LOGGED — the emitter threw; the domain write is already committed. */
  | "threw"
  /** LOGGED — the demand-interest write path handed over no signal id. */
  | "signal_unreadable"
  /** LOGGED — the gated owner RPC named no demand owner. */
  | "owner_unresolved"
  /** Approved silence: the actor is the only recipient (self-assignment,
   *  self-interest, an absence the worker filed for themselves). */
  | "self_action"
  /** Approved silence: the recipient stored an in-app opt-out. */
  | "suppressed_preference"
  /** Approved silence: the send-time re-check found the recipient no longer
   *  eligible (removed from the thread) — no channel ran after that. */
  | "recipient_ineligible"
  /** Approved silence: this event type does not carry this status. */
  | "not_applicable"
  /** Named degradation: the store is not applied here. */
  | "feature_unavailable"
  /** Named degradation: the writer is unprivileged (42501 window). */
  | "write_blocked";

/**
 * What a write-path emitter tells its caller. `delivered: true` means a row
 * for at least one recipient is in the store — written now, or already
 * there from an earlier identical emit (`duplicate`, the UNIQUE dedupe key).
 * Anything else says WHY, with a bounded reason and never a person. Callers
 * may ignore it (the domain write already succeeded); tests and the cron
 * route read it.
 */
export type NotificationEmitResult =
  | {
      readonly delivered: true;
      readonly outcome: "written" | "duplicate";
      /** Distinct recipients that now hold a row. */
      readonly recipients: number;
      /**
       * What the email hop did, per recipient whose row was WRITTEN now (a
       * `duplicate` re-sends nothing). Absent for emitters that have not
       * adopted it. `channel_disabled` is the default (email is opt-in);
       * `not_configured` / `no_recipient_email` / `render_failed` /
       * `send_failed` each mean the recipient OPTED IN and the mail still
       * did not go — never to be read as success.
       */
      readonly emailOutcomes?: readonly EmailOutcomeKind[];
    }
  | { readonly delivered: false; readonly reason: NotificationUndeliveredReason };

/** One `deliver` outcome, as a result. */
function resultFromOutcome(
  outcome: DeliverOutcome,
  email?: EmailOutcomeKind | null,
): NotificationEmitResult {
  if (outcome === "written" || outcome === "duplicate") {
    return email
      ? { delivered: true, outcome, recipients: 1, emailOutcomes: [email] }
      : { delivered: true, outcome, recipients: 1 };
  }
  if (outcome === "unexpected_error") return { delivered: false, reason: "insert_failed" };
  return { delivered: false, reason: outcome };
}

/** Several recipients of one fact: delivered when ANY of them holds a row;
 *  otherwise the first recipient's reason (they fail alike). */
function combineResults(
  results: readonly NotificationEmitResult[],
  eventType: string,
): NotificationEmitResult {
  const held = results.filter((r) => r.delivered);
  if (held.length > 0) {
    return {
      delivered: true,
      outcome: held.some((r) => r.delivered && r.outcome === "written")
        ? "written"
        : "duplicate",
      recipients: held.length,
      ...(held.some((r) => r.delivered && r.emailOutcomes)
        ? {
            emailOutcomes: held.flatMap((r) =>
              r.delivered ? (r.emailOutcomes ?? []) : [],
            ),
          }
        : {}),
    };
  }
  const first = results[0];
  if (!first) {
    notDelivered(eventType, "recipient_unresolved");
    return { delivered: false, reason: "recipient_unresolved" };
  }
  return first;
}

/** The named-and-logged miss, as a result — one call, one marker. */
function undeliveredResult(
  eventType: string,
  reason: Extract<
    NotificationUndeliveredReason,
    "recipient_unresolved" | "threw"
  >,
  detail?: string,
): NotificationEmitResult {
  notDelivered(eventType, reason, detail);
  return { delivered: false, reason };
}

/**
 * The AWAITED insert every write-path emitter rides. A detached insert is
 * killable on the serverless runtime (see the module header); this one is
 * awaited end to end and reports the only unapproved outcome. It cannot
 * throw: `emitNotificationEvent` catches everything into its outcome union.
 *
 * Completion v1 adds the two channel hops around the insert:
 *   - BEFORE: the recipient's stored in-app preference (M5 closure). The
 *     default stays ON (opt-out model); only an explicit stored opt-out row
 *     suppresses, and an unreadable preferences table FAILS OPEN (see
 *     `readPrefRowsFailOpen`) — deliver anyway.
 *   - AFTER a successful insert: the email dispatcher (M6 preparation).
 *     Consent-first (email default OFF) and env-inert: it becomes live
 *     automatically the moment the owner configures a real email provider —
 *     that is the design intent, no further code change needed. Its every
 *     failure collapses to a tagged outcome; it can never fail the insert
 *     that already happened.
 */
async function deliver(
  admin: AdminClient,
  input: NotificationEventInput,
): Promise<DeliverOutcome> {
  return (await deliverDetailed(admin, input)).outcome;
}

/**
 * Greppable marker for "the recipient OPTED IN to email for this type and no
 * email went". `channel_disabled` (the default), `sent` and `logged` never
 * come through here, so a hit is always an opted-in person who was not
 * mailed. Event type + bounded outcome tag only — never the address, never
 * content.
 */
export const NOTIFICATION_EMAIL_UNDELIVERED =
  "[notifications/email] opted-in recipient not mailed";

function reportEmailOutcome(
  eventType: string,
  email: NotificationEmailDispatchOutcome,
): void {
  if (
    email.kind === "channel_disabled" ||
    email.kind === "sent" ||
    email.kind === "logged"
  ) {
    return;
  }
  const detail = {
    eventType,
    outcome: email.kind,
    ...(email.kind === "send_failed" ? { reason: email.reason } : {}),
  };
  // `not_configured` is the NAMED, expected state until the owner sets a mail
  // provider (like `feature_unavailable`): recorded, but not a warning - a
  // warning that fires on correct behaviour is one everybody learns to ignore.
  if (email.kind === "not_configured") {
    console.info(NOTIFICATION_EMAIL_UNDELIVERED, detail);
    return;
  }
  console.warn(NOTIFICATION_EMAIL_UNDELIVERED, detail);
}

/**
 * `deliver`, with the email hop's outcome KEPT instead of discarded. The
 * outcome is returned (so emitters can surface it in their result) and every
 * opted-in-but-not-mailed outcome is logged through one marker. `email` is
 * null when the row was not written now (duplicate / suppressed / blocked):
 * no email hop ran.
 */
async function deliverDetailed(
  admin: AdminClient,
  input: NotificationEventInput,
  opts?: {
    /** Asked right before EACH channel (bell, e-mail, push); false stops
     *  that channel and every later one. */
    readonly isEligible?: () => Promise<boolean>;
  },
): Promise<{
  readonly outcome: DeliverOutcome;
  readonly email: NotificationEmailDispatchOutcome | null;
}> {
  // The store refused the last write (42501): the preference read only
  // exists to feed the insert, so neither runs while the block holds.
  if (isNotificationStoreWriteBlocked()) {
    return { outcome: "write_blocked", email: null };
  }
  const prefRows = await readPrefRowsFailOpen(admin, input.recipientProfileId);
  if (!resolveChannelEnabled(prefRows, input.eventType, "in_app")) {
    // APPROVED silence: the recipient turned this type off themselves.
    return { outcome: "suppressed_preference", email: null };
  }
  const eligible = async (): Promise<boolean> => {
    if (!opts?.isEligible) return true;
    try {
      return (await opts.isEligible()) === true;
    } catch {
      return false;
    }
  };
  if (!(await eligible())) return { outcome: "recipient_ineligible", email: null };
  const outcome = await emitNotificationEvent(admin, input);
  if (outcome.kind === "unexpected_error") {
    // `duplicate` and `feature_unavailable` are approved outcomes and stay
    // quiet; this line only fires on something real.
    notDelivered(input.eventType, "insert_failed", outcome.code);
    return { outcome: "unexpected_error", email: null };
  }
  let email: NotificationEmailDispatchOutcome | null = null;
  if (outcome.kind === "written") {
    // Re-checked again: the bell insert above took a round trip, and a
    // removal in that window must not reach the person's inbox or device.
    if (!(await eligible())) return { outcome: outcome.kind, email: null };
    email = await maybeDispatchNotificationEmail(admin, input, prefRows);
    reportEmailOutcome(input.eventType, email);
    // COM-3 push hop: the same event, the same recipient, the same copy as
    // the bell. Inert until the owner switches the channel on (flag + VAPID
    // keys) AND the person opted in on a device; never fails the insert.
    if (!(await eligible())) return { outcome: outcome.kind, email };
    const push = await maybeDispatchWebPush(admin, input, prefRows);
    if (push.kind === "send_failed") {
      console.warn("[notifications/push] not delivered", { eventType: input.eventType, reason: push.reason });
    }
  }
  return { outcome: outcome.kind, email };
}

async function workerProfileId(
  admin: AdminClient,
  workerId: string,
): Promise<string | null> {
  const { data } = await admin
    .from("workers")
    .select("profile_id")
    .eq("id", workerId)
    .maybeSingle();
  return (data as { profile_id?: string } | null)?.profile_id ?? null;
}

/**
 * The facts a booking write path hands the two booking-shaped emitters. Read
 * by the CALLER from `booking_requests` under their own session right after
 * the RPC returned — `booking_requests_select` admits exactly the two parties
 * (the proposing owner and the addressed worker), which is exactly who ever
 * calls propose / respond / withdraw. service_role holds no grant on the
 * table (see SERVICE_ROLE GRANT TRUTH), so this is the ONLY honest source.
 *   - `ownerProfileId` — `owner_id`: the company-side recipient;
 *   - `workerId`       — `worker_id` (workers.id): resolved to a profile by
 *                        the emitter through `workers` (granted);
 *   - dates/country    — the safe render hints the row already carries.
 * Null fields mean the caller could not read the row; the emitter then
 * reports `recipient_unresolved` instead of guessing.
 */
export interface BookingNotificationFacts {
  readonly bookingId: string;
  readonly ownerProfileId: string | null;
  readonly workerId: string | null;
  readonly startDate: string | null;
  readonly locationCountry: string | null;
}

function bookingMetadata(facts: BookingNotificationFacts) {
  return {
    country: facts.locationCountry ?? undefined,
    startDate: facts.startDate ?? undefined,
  };
}

export type BookingNotificationEventType = Extract<
  NotificationEventType,
  "booking_proposed" | "booking_accepted" | "booking_declined" | "booking_withdrawn"
>;

/** Only the notification service can resolve a worker withheld from the proposer. */
async function maskedBookingRecipient(
  admin: AdminClient, facts: BookingNotificationFacts, eventType: BookingNotificationEventType,
): Promise<string | null> {
  if (!facts.ownerProfileId) return null;
  const { data, error } = await (admin as unknown as {
    rpc: (fn: string, args: Record<string, string>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("agency_booking_notification_recipient_v1", {
    p_booking_id: facts.bookingId, p_owner_id: facts.ownerProfileId, p_event: eventType,
  });
  return !error && typeof data === "string" ? data : null;
}

/** Booking lifecycle events, from the facts the write path resolved. */
export async function emitBookingNotification(
  facts: BookingNotificationFacts,
  eventType: BookingNotificationEventType,
): Promise<NotificationEmitResult> {
  try {
    const admin = createAdminClient();
    const metadata = bookingMetadata(facts);

    // The COMPANY acts on these two — the worker is who must hear about it.
    // A withdrawn proposal is v2's first gap: the worker who saw the offer
    // otherwise finds a silently vanished row.
    if (eventType === "booking_proposed" || eventType === "booking_withdrawn") {
      const worker = facts.workerId
        ? await workerProfileId(admin, facts.workerId)
        : await maskedBookingRecipient(admin, facts, eventType);
      if (!worker) return undeliveredResult(eventType, "recipient_unresolved");
      return resultFromOutcome(
        await deliver(admin, {
          recipientProfileId: worker,
          eventType,
          entityType: "booking_request",
          entityId: facts.bookingId,
          metadata,
        }),
      );
    }

    if (!facts.ownerProfileId) {
      return undeliveredResult(eventType, "recipient_unresolved");
    }
    return resultFromOutcome(
      await deliver(admin, {
        recipientProfileId: facts.ownerProfileId,
        eventType,
        entityType: "booking_request",
        entityId: facts.bookingId,
        metadata,
      }),
    );
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded. But the
    // failure is named — a bare catch is how interest delivery died unseen.
    return undeliveredResult(
      eventType,
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/** Engagement creation — both parties hear it. Carried by the SAME booking
 *  facts the accept path already resolved (v3 accepts create the engagement
 *  in one transaction and return no engagement id). */
export async function emitEngagementCreatedNotification(
  facts: BookingNotificationFacts,
): Promise<NotificationEmitResult> {
  try {
    const admin = createAdminClient();
    const metadata = bookingMetadata(facts);
    const recipients = new Set<string>();
    if (facts.ownerProfileId) recipients.add(facts.ownerProfileId);
    const worker = facts.workerId
      ? await workerProfileId(admin, facts.workerId)
      : null;
    if (worker) recipients.add(worker);
    if (recipients.size === 0) {
      notDelivered("engagement_created", "recipient_unresolved");
      return { delivered: false, reason: "recipient_unresolved" };
    }
    const results: NotificationEmitResult[] = [];
    for (const recipientProfileId of recipients) {
      results.push(
        resultFromOutcome(
          await deliver(admin, {
            recipientProfileId,
            eventType: "engagement_created",
            entityType: "engagement",
            // v1 carries the BOOKING id as the entity: it is the row both
            // sides can already open, and the engagement id is not returned
            // by the RPC.
            entityId: facts.bookingId,
            metadata,
          }),
        ),
      );
    }
    return combineResults(results, "engagement_created");
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded.
    return undeliveredResult(
      "engagement_created",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/**
 * Engagement END — v2's second gap. The COUNTERPARTY hears it durably; the
 * actor already watched it happen on their own screen.
 *
 * Recipient resolution mirrors the shared end action's authority model: the
 * row names both parties, and `actorSide` (server-derived by the RPC, never
 * client-supplied) says which of them acted. worker acted → the company
 * owner hears; company acted → the worker hears.
 *
 * The facts come from the END ACTION, under the actor's own session: the
 * engagement row (`company_worker_engagements_select` admits both parties)
 * and, when the worker acted, `companies.profile_id` (readable to any
 * signed-in profile). service_role holds no grant on either table — the
 * admin reads this emitter used to open with returned nothing, so no
 * counterparty ever heard an engagement end (2026-09-23, see the header).
 *
 * The rendered label stays NEUTRAL about visibility on purpose: whether the
 * company still sees the worker after the end depends on other relationships
 * (the F2 assignment branch), and this emitter has not measured that. The
 * acting surface carries the measured rider; the notification only states
 * the fact that the engagement ended.
 */
export interface EngagementEndedNotificationFacts {
  readonly engagementId: string;
  readonly actorSide: "company" | "worker";
  /** `companies.profile_id` of the engagement's company — the owner pointer
   *  `owns_company` checks first. Resolved by the caller only when the
   *  WORKER acted (the company is the recipient); null otherwise. */
  readonly companyOwnerProfileId: string | null;
  /** `worker_id` (workers.id) of the engagement; resolved to a profile by
   *  the emitter through `workers` (granted) when the COMPANY acted. */
  readonly workerId: string | null;
}

export async function emitEngagementEndedNotification(
  facts: EngagementEndedNotificationFacts,
): Promise<NotificationEmitResult> {
  try {
    const admin = createAdminClient();
    const { actorSide } = facts;
    let recipient: string | null = null;
    if (actorSide === "worker") {
      // The company owner hears — the caller read the owner pointer.
      recipient = facts.companyOwnerProfileId;
    } else if (facts.workerId) {
      recipient = await workerProfileId(admin, facts.workerId);
    }
    if (!recipient) {
      return undeliveredResult("engagement_ended", "recipient_unresolved");
    }

    return resultFromOutcome(
      await deliver(admin, {
        recipientProfileId: recipient,
        eventType: "engagement_ended",
        entityType: "engagement",
        entityId: facts.engagementId,
        metadata: {},
      }),
    );
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded.
    return undeliveredResult(
      "engagement_ended",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/**
 * Task assignment — v4 (train D). The NEW assignee hears it durably; the
 * actor already watched the assignment happen on their own screen, so a
 * self-assignment emits nothing. The recipient comes from the TASK ROW read
 * by the caller AFTER the domain write succeeded (`wt_select` admits the
 * creator and any manager of the project — exactly who may assign) — never
 * from browser input, and never through the admin client, which holds no
 * grant on `work_tasks` (see the header).
 */
export interface WorkTaskAssignedNotificationFacts {
  readonly taskId: string;
  /** `assignee_profile_id` as STORED after the RPC, read under the actor's session. */
  readonly assigneeProfileId: string | null;
  /** The acting profile (auth.uid()) — never notified about their own act. */
  readonly actorProfileId: string;
  /** `due_at` as stored — a safe render hint. */
  readonly dueAt: string | null;
}

export async function emitWorkTaskAssignedNotification(
  facts: WorkTaskAssignedNotificationFacts,
): Promise<NotificationEmitResult> {
  try {
    const assignee = facts.assigneeProfileId;
    const actorProfileId = facts.actorProfileId;
    if (!assignee) {
      return undeliveredResult("work_task_assigned", "recipient_unresolved");
    }
    // APPROVED silence: a self-assignment needs no telling.
    if (assignee === actorProfileId) return { delivered: false, reason: "self_action" };

    const admin = createAdminClient();
    return resultFromOutcome(
      await deliver(admin, {
        recipientProfileId: assignee,
        eventType: "work_task_assigned",
        entityType: "work_task",
        entityId: facts.taskId,
        metadata: { startDate: facts.dueAt?.slice(0, 10) ?? undefined },
      }),
    );
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded.
    return undeliveredResult(
      "work_task_assigned",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/**
 * DEMAND INTEREST — a worker raised their hand at a company's demand.
 *
 * WHY THIS IS THE ONE THAT MATTERED MOST. Production held four real
 * `demand_interest_signals` rows from 2026-07-05 and `notification_events` had
 * zero inserts ever: the marketplace's defining event was the only domain
 * write on the platform with no emitter. The demand owner learned a candidate
 * existed only by opening /dashboard/company/scouting unprompted, which is the
 * exact "outcome the offline party never learns about" gap this store exists
 * to close — here on the EMPLOYER side rather than the worker side.
 *
 * RECIPIENT: the demand owner (`customer_requests.profile_id`), read from the
 * signal's own request row, never from caller input. That is precisely the set
 * `demand_interest_signals_demand_owner_select` already admits, so this
 * notification discloses nothing the recipient could not already read.
 *
 * NOT EMITTED when the demand owner and the interested worker are the same
 * person — you do not need telling that you raised your own hand (the
 * work_task_assigned self-assignment precedent).
 *
 * METADATA: the demand's own `country`, and only when it is an ISO-3166
 * alpha-2 code. The worker's `note` is free text and never leaves the signal
 * row — a notification must be safe to render in a preview.
 *
 * AWAITED — and no longer unlike its siblings. This emitter was the FIRST to
 * await its insert end to end, because a detached insert is killable on the
 * serverless runtime (the invocation can be frozen the moment the action
 * returns) — the exact mechanism that made this event deliver nothing live.
 * TRAIN 10 (2026-08-31) extended the same fix to every write-path emitter in
 * this module: all of them now ride the awaited `deliver` helper and are
 * awaited at their call sites. It CANNOT fail the domain write because it
 * never throws: the try/catch below and `emitNotificationEvent`'s own outcome
 * union between them turn every failure into a logged outcome rather than an
 * exception.
 */
/**
 * ONE greppable marker for "a worker raised their hand and the owner was not
 * told". Production evidence (2026-08-27): five `demand_interest_signals`, two
 * `demand_interest_expressed` rows — and both of those carry a `created_at`
 * identical to their signal to the microsecond, which this emitter cannot
 * produce because it never sets `created_at`. They are backfill artifacts, so
 * the LIVE emitter has delivered nothing since it shipped, and every path by
 * which it could fail was silent. Correct suppressions (self-interest,
 * duplicate) deliberately do NOT come through here, so a hit is always
 * something to look at.
 *
 * Carries a REASON only — never the worker's free text, the ids, the payload
 * or the person.
 */
export const INTEREST_UNDELIVERED = "[notifications/interest] owner not told";

function undelivered(reason: string, detail?: string): void {
  console.warn(INTEREST_UNDELIVERED, detail ? { reason, detail } : { reason });
}

/**
 * The facts the write path hands this emitter. Every one is resolved by the
 * write path from ITS OWN authoritative reads — never from the browser:
 *   - `signalId`      — `.select("id")` of the upsert, under the worker's RLS;
 *   - `requestId`     — the reviewed board demand or accepted invitation's target;
 *   - `ownerProfileId`— `contact_demand_owner_v1` (SECURITY DEFINER, applied
 *                        20260723053000), called under the CALLER's session
 *                        right after the write. The RPC reveals the owner only
 *                        when the caller holds their own active signal on an
 *                        open demand of a verified company — the exact gate
 *                        the board applies — and returns NULL for the owner's
 *                        own demand. `null` here = unresolved;
 *   - `actorProfileId`— the caller's `auth.uid()` (DomainCaller.userId);
 *   - `country`       — the board row the worker just acted on.
 */
export interface DemandInterestNotificationFacts {
  readonly signalId: string;
  readonly requestId?: string;
  readonly ownerProfileId: string | null;
  readonly actorProfileId: string;
  readonly country: string | null;
  /** The demand's organization, when the write path holds it: the owner's
   *  link names that workspace (`?org=`). */
  readonly organizationId?: string | null;
}

/**
 * ROOT CAUSE, FOUND AND CLOSED (2026-09-17). The emitter used to open with two
 * admin-client reads — `demand_interest_signals` (for request/worker) and
 * `customer_requests` (for the owner). Production deliberately allowlists
 * service_role table grants, and NEITHER table is on the list (verified
 * 2026-09-17: service_role holds SELECT on `workers`,
 * `notification_preferences` and `notification_events`, and nothing on
 * `demand_interest_signals`, `customer_requests` or `profiles`). The first
 * read failed 42501 on every call, `maybeSingle()` surfaced it as a null row,
 * and the emitter returned `signal_unreadable` for every genuine interest
 * since it shipped — which is exactly the "backfill-only" evidence above.
 *
 * The fix grants NOTHING. The write path already holds every fact this
 * emitter needs, under the worker's own authorization plus the gated owner
 * RPC that the contact action has used since 2026-07-23; it now hands them
 * over (see `DemandInterestNotificationFacts`). The two remaining admin
 * touches — the recipient's preferences and the event insert — are the two
 * grants service_role actually has.
 */
export async function emitDemandInterestNotification(
  facts: DemandInterestNotificationFacts,
): Promise<NotificationEmitResult> {
  try {
    const { signalId, requestId, actorProfileId, country } = facts;
    if (!signalId) {
      undelivered("signal_unreadable");
      return { delivered: false, reason: "signal_unreadable" };
    }
    const owner = facts.ownerProfileId;
    if (!owner) {
      // The gated RPC returned no owner. For the owner's OWN demand that is
      // the approved self-interest silence and the caller does not reach
      // here (see interest.ts); anything else is a real miss.
      undelivered("owner_unresolved");
      return { delivered: false, reason: "owner_unresolved" };
    }

    // APPROVED silence, not a failure: you do not need telling that you raised
    // your own hand. Deliberately unlogged so the marker below stays a signal.
    const actor = actorProfileId;
    if (actor && actor === owner) return { delivered: false, reason: "self_action" };

    const admin = createAdminClient();
    // Preference gate + email hop (completion v1) — this emitter predates
    // `deliver` and keeps its own audited insert (guard-pinned), so it
    // carries the same two channel hops explicitly. Fail-open on an
    // unreadable preferences table; suppression only on a stored opt-out.
    const prefRows = await readPrefRowsFailOpen(admin, owner);
    if (!resolveChannelEnabled(prefRows, "demand_interest_expressed", "in_app")) {
      // APPROVED silence: the owner turned this type off themselves.
      return { delivered: false, reason: "suppressed_preference" };
    }

    const metadata = {
      ...(requestId ? { requestId } : {}),
      ...(/^[A-Z]{2}$/.test(country ?? "") ? { country: country as string } : {}),
      ...(facts.organizationId ? { organizationId: facts.organizationId } : {}),
    };
    const outcome = await emitNotificationEvent(admin, {
      recipientProfileId: owner,
      eventType: "demand_interest_expressed",
      entityType: "demand_interest_signal",
      entityId: signalId,
      metadata,
    });
    if (outcome.kind === "unexpected_error") {
      // `duplicate` and `feature_unavailable` are approved outcomes and stay
      // quiet; this line only fires on something real.
      undelivered("insert_failed", outcome.code);
    }
    if (outcome.kind === "written") {
      await maybeDispatchNotificationEmail(
        admin,
        {
          recipientProfileId: owner,
          eventType: "demand_interest_expressed",
          entityType: "demand_interest_signal",
          entityId: signalId,
          metadata,
        },
        prefRows,
      );
    }
    return resultFromOutcome(outcome.kind);
  } catch (err) {
    // Emission is an enhancement; the signal itself is already stored — the
    // worker's action still succeeded. But this catch used to be BARE, which
    // is why a permanent delivery failure was undiagnosable from outside the
    // database: nothing threw, nothing logged, and the employer simply never
    // heard anything. The failure is now named. Bounded and secret-free: no
    // free text, no ids, no payload.
    undelivered(
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
    return { delivered: false, reason: "threw" };
  }
}

/**
 * DEMAND INTEREST, THE RETURN DIRECTION — the company answered.
 *
 * The sibling above closes the employer's silence; this closes the worker's,
 * and shipping only the first would have been the worse asymmetry. A worker
 * who raises their hand and hears nothing is the most common way a labour
 * market wastes a person's hope, and doctrine §1 exists precisely so the
 * smaller party is not the one left guessing.
 *
 * RECIPIENT: the worker who expressed the interest, resolved from the signal
 * row's own `worker_id`. Emitted only when `acknowledge_demand_interest`
 * actually changed something, so a no-op acknowledgement never manufactures
 * news.
 *
 * ONLY 'reviewed'. The 'contacted' status is set exclusively by
 * `contact-interested-worker`, and only AFTER a real conversation thread has
 * been opened — which already reaches the worker through the existing
 * unread-message signal. The message itself is the better notification, so a
 * second bell for the same act would be noise. 'reviewed' is the status that
 * had no carrier at all.
 *
 * WHAT IT DOES NOT COVER, deliberately: shortlist status. `setShortlist`
 * records an employer-internal judgement (including a rejection), and turning
 * that into a notification is a product decision about telling someone they
 * were passed over — not a gap to close silently. Acknowledgement is different
 * in kind: the company chose to say something.
 *
 * Metadata carries the opaque request ID so the destination can verify that
 * it is the demand associated with this signal.
 */
export async function emitDemandInterestResponseNotification(input: {
  readonly requestId: string;
  readonly workerId: string;
  /**
   * The signal row id, read by the ACKNOWLEDGING OWNER under their own RLS
   * (`demand_interest_signals_demand_owner_select`) in `acknowledgeInterest`.
   * Same root cause as the outbound half (2026-09-17): this emitter used to
   * read the signal with the admin client, which holds no grant on the table,
   * so no worker was ever told their interest had been reviewed. The event
   * stays keyed on the SIGNAL row — one answer per (worker, demand).
   */
  readonly signalId: string | null;
  /** Only "reviewed" emits; "contacted" returns without a write (see above). */
  readonly status: "reviewed" | "contacted";
  /** The acting profile — never notified about answering themselves. */
  readonly actorProfileId: string;
}): Promise<NotificationEmitResult> {
  if (input.status !== "reviewed") return { delivered: false, reason: "not_applicable" };
  try {
    const admin = createAdminClient();
    const signalId = input.signalId;
    if (!signalId) {
      notDelivered("demand_interest_reviewed", "signal_unreadable");
      return { delivered: false, reason: "signal_unreadable" };
    }

    const recipient = await workerProfileId(admin, input.workerId);
    if (!recipient) {
      return undeliveredResult("demand_interest_reviewed", "recipient_unresolved");
    }
    // APPROVED silence: nobody is told they answered themselves.
    if (recipient === input.actorProfileId) return { delivered: false, reason: "self_action" };

    // Same two channel hops as the outbound half (rationale up there).
    const prefRows = await readPrefRowsFailOpen(admin, recipient);
    if (!resolveChannelEnabled(prefRows, "demand_interest_reviewed", "in_app")) {
      return { delivered: false, reason: "suppressed_preference" };
    }

    const outcome = await emitNotificationEvent(admin, {
      recipientProfileId: recipient,
      eventType: "demand_interest_reviewed",
      entityType: "demand_interest_response",
      entityId: signalId,
      metadata: { requestId: input.requestId },
    });
    if (outcome.kind === "unexpected_error") {
      notDelivered("demand_interest_reviewed", "insert_failed", outcome.code);
    }
    if (outcome.kind === "written") {
      await maybeDispatchNotificationEmail(
        admin,
        {
          recipientProfileId: recipient,
          eventType: "demand_interest_reviewed",
          entityType: "demand_interest_response",
          entityId: signalId,
          metadata: { requestId: input.requestId },
        },
        prefRows,
      );
    }
    return resultFromOutcome(outcome.kind);
  } catch (err) {
    // Emission is an enhancement; the acknowledgement already succeeded. The
    // catch used to be bare — named now, like every sibling (2026-09-23).
    return undeliveredResult(
      "demand_interest_reviewed",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/**
 * The facts an absence write path hands the absence emitter. Read by the
 * CALLER from `worker_absences` under their own session. The applied
 * `worker_absences_select` (20260808120000) admits the worker themselves
 * always, and a real manager of that worker ONLY WHILE `status =
 * 'requested'` — so the request path reads after its RPC (the requester is
 * the worker) and the review path reads BEFORE its RPC, because
 * `review_worker_absence_v1` is exactly what closes the manager's arm
 * (lib/leave/absences-actions.ts, absenceNotificationFacts). service_role
 * holds no grant on the table (see the header), so the admin read this
 * emitter used to open with was the whole silence.
 */
export interface AbsenceNotificationFacts {
  readonly absenceId: string;
  /** `worker_id` (workers.id); resolved to a profile through `workers`. */
  readonly workerId: string | null;
  /** `requested_by` — the profile that filed it (the worker, per the RPC). */
  readonly requestedByProfileId: string | null;
  /** `start_date` — a safe render hint. */
  readonly startDate: string | null;
}

/** Absence lifecycle events, from the facts the write path resolved. */
export async function emitAbsenceNotification(
  facts: AbsenceNotificationFacts,
  eventType: Extract<
    NotificationEventType,
    "absence_requested" | "absence_approved" | "absence_rejected"
  >,
): Promise<NotificationEmitResult> {
  try {
    const admin = createAdminClient();
    if (!facts.workerId) return undeliveredResult(eventType, "recipient_unresolved");
    const worker = await workerProfileId(admin, facts.workerId);
    if (!worker) return undeliveredResult(eventType, "recipient_unresolved");
    const metadata = { startDate: facts.startDate ?? undefined };
    const requestedBy = facts.requestedByProfileId;

    if (eventType === "absence_requested") {
      // APPROVED silence otherwise: only when someone ELSE filed it for the
      // worker — see the header. (`request_worker_absence_v1` only lets the
      // worker file their own, so today this is always the silence.)
      if (requestedBy && requestedBy !== worker) {
        return resultFromOutcome(
          await deliver(admin, {
            recipientProfileId: worker,
            eventType,
            entityType: "worker_absence",
            entityId: facts.absenceId,
            metadata,
          }),
        );
      }
      return { delivered: false, reason: "self_action" };
    }

    const recipients = new Set<string>([worker]);
    if (requestedBy && requestedBy !== worker) recipients.add(requestedBy);
    const results: NotificationEmitResult[] = [];
    for (const recipientProfileId of recipients) {
      results.push(
        resultFromOutcome(
          await deliver(admin, {
            recipientProfileId,
            eventType,
            entityType: "worker_absence",
            entityId: facts.absenceId,
            metadata,
          }),
        ),
      );
    }
    return combineResults(results, eventType);
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded.
    return undeliveredResult(
      eventType,
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/* ── Workflow & Approval Engine v1 (canonical engine) ───────────────────────
 *
 * RECIPIENT DECISIONS, STATED (v3):
 *   workflow_step_pending — every approver (and delegate) on the instance's
 *     CURRENT decidable step. Resolved from the engine's own rows, never
 *     from caller-supplied ids. Dedupe is (type, instance) per recipient, so
 *     a person approving on several steps of one request hears once — the
 *     inbox itself stays the exact count.
 *   workflow_decided — the REQUESTER, when their request reaches a terminal
 *     outcome (approved / rejected / cancelled). The label states only that
 *     a decision exists; the outcome is read on the surface.
 *   workflow_delegated — the DELEGATE who just received a slot.
 *   workflow_escalated — the escalation rule's notify_roles members (default
 *     owner/admin). Escalation is a marked SAFE STATE: this event says a
 *     deadline passed — nothing was auto-approved, and approvers can still
 *     decide.
 */

const WORKFLOW_GOVERNANCE_NOTIFY_FALLBACK = ["owner", "admin"] as const;

// The workflow_* tables are proposed by the human-gated engine migration and
// are not in the generated Database types yet — the blessed boundary cast
// (lib/supabase/types.ts convention) until pnpm db:types learns them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asWorkflowClient(admin: AdminClient): any {
  return admin;
}

type WorkflowInstanceLite = {
  readonly id: string;
  readonly organizationId: string;
  readonly requesterProfileId: string | null;
  readonly currentStepOrder: number | null;
  readonly versionId: string | null;
};

async function readWorkflowInstanceLite(
  admin: AdminClient,
  instanceId: string,
): Promise<WorkflowInstanceLite | null> {
  const { data } = await asWorkflowClient(admin)
    .from("workflow_instances")
    .select(
      "id, organization_id, requester_profile_id, current_step_order, version_id",
    )
    .eq("id", instanceId)
    .maybeSingle();
  const row = data as {
    id?: string;
    organization_id?: string;
    requester_profile_id?: string | null;
    current_step_order?: number | null;
    version_id?: string | null;
  } | null;
  if (!row?.id || !row.organization_id) return null;
  return {
    id: row.id,
    organizationId: row.organization_id,
    requesterProfileId: row.requester_profile_id ?? null,
    currentStepOrder: row.current_step_order ?? null,
    versionId: row.version_id ?? null,
  };
}

/** The approvers (and delegates) of the instance's CURRENT decidable step
 *  durably hear that a request awaits them. Call after a successful start
 *  and after a step handover. */
export async function emitWorkflowStepPendingNotifications(
  instanceId: string,
): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const instance = await readWorkflowInstanceLite(admin, instanceId);
    if (!instance) return false;
    if (instance.currentStepOrder === null) return true;

    const { data: stepData, error: stepError } = await asWorkflowClient(admin)
      .from("workflow_instance_steps")
      .select("id, status")
      .eq("instance_id", instance.id)
      .eq("step_order", instance.currentStepOrder)
      .maybeSingle();
    const step = stepData as { id?: string; status?: string } | null;
    if (stepError || !step?.id) return false;
    if (step.status !== "active" && step.status !== "escalated") return true;

    const { data: slotData, error: slotError } = await asWorkflowClient(admin)
      .from("workflow_instance_approvers")
      .select("approver_profile_id, delegated_to_profile_id, decision")
      .eq("instance_step_id", step.id);
    if (slotError || !slotData?.length) return false;
    const recipients = new Set<string>();
    for (const raw of (slotData ?? []) as {
      approver_profile_id?: string;
      delegated_to_profile_id?: string | null;
      decision?: string | null;
    }[]) {
      if (raw.decision) continue; // a settled slot needs no summons
      if (raw.approver_profile_id) recipients.add(raw.approver_profile_id);
      if (raw.delegated_to_profile_id) recipients.add(raw.delegated_to_profile_id);
    }
    let complete = true;
    for (const recipientProfileId of recipients) {
      const outcome = await deliver(admin, {
        recipientProfileId,
        eventType: "workflow_step_pending",
        entityType: "workflow_instance",
        entityId: instance.id,
        metadata: {},
      });
      if (!["written", "duplicate", "suppressed_preference"].includes(outcome)) complete = false;
    }
    return complete;
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded.
    notDelivered(
      "workflow_step_pending",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
    return false;
  }
}

/** The requester durably hears that their request reached a terminal
 *  outcome. The recipient comes from the instance row itself. */
export async function emitWorkflowDecidedNotification(
  instanceId: string,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const instance = await readWorkflowInstanceLite(admin, instanceId);
    if (!instance?.requesterProfileId) {
      notDelivered("workflow_decided", "recipient_unresolved");
      return;
    }
    await deliver(admin, {
      recipientProfileId: instance.requesterProfileId,
      eventType: "workflow_decided",
      entityType: "workflow_instance",
      entityId: instance.id,
      metadata: {},
    });
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded.
    notDelivered(
      "workflow_decided",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/** The delegate durably hears they received a slot. The delegate is read
 *  from the actor's own slot row — never from client input. */
export async function emitWorkflowDelegatedNotification(
  instanceId: string,
  actorProfileId: string,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data } = await asWorkflowClient(admin)
      .from("workflow_instance_approvers")
      .select("delegated_to_profile_id")
      .eq("instance_id", instanceId)
      .eq("approver_profile_id", actorProfileId)
      .is("decision", null)
      .maybeSingle();
    const delegate =
      (data as { delegated_to_profile_id?: string | null } | null)
        ?.delegated_to_profile_id ?? null;
    if (!delegate) {
      notDelivered("workflow_delegated", "recipient_unresolved");
      return;
    }
    await deliver(admin, {
      recipientProfileId: delegate,
      eventType: "workflow_delegated",
      entityType: "workflow_instance",
      entityId: instanceId,
      metadata: {},
    });
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded.
    notDelivered(
      "workflow_delegated",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/** The escalation rule's notify_roles members durably hear a deadline
 *  passed. Marked + notified ONLY — nothing here (or anywhere) approves. */
export async function emitWorkflowEscalatedNotifications(
  instanceId: string,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const instance = await readWorkflowInstanceLite(admin, instanceId);
    if (!instance) return;

    // The escalated step's authored rule (fallback: governance owner/admin).
    let notifyRoles: readonly string[] = WORKFLOW_GOVERNANCE_NOTIFY_FALLBACK;
    if (instance.versionId && instance.currentStepOrder !== null) {
      const { data } = await asWorkflowClient(admin)
        .from("workflow_version_steps")
        .select("escalation_rule")
        .eq("version_id", instance.versionId)
        .eq("step_order", instance.currentStepOrder)
        .maybeSingle();
      const rule = (data as { escalation_rule?: { notify_roles?: unknown } | null } | null)
        ?.escalation_rule;
      if (rule && Array.isArray(rule.notify_roles) && rule.notify_roles.length > 0) {
        notifyRoles = rule.notify_roles.filter(
          (r): r is string => typeof r === "string",
        );
      }
    }

    const { data: members } = await asWorkflowClient(admin)
      .from("company_memberships")
      .select("profile_id, role, status")
      .eq("organization_id", instance.organizationId)
      .eq("status", "active")
      .in("role", [...notifyRoles]);
    const recipients = new Set<string>();
    for (const raw of (members ?? []) as { profile_id?: string }[]) {
      if (raw.profile_id) recipients.add(raw.profile_id);
    }
    if (recipients.size === 0) {
      notDelivered("workflow_escalated", "recipient_unresolved");
      return;
    }
    for (const recipientProfileId of recipients) {
      await deliver(admin, {
        recipientProfileId,
        eventType: "workflow_escalated",
        entityType: "workflow_instance",
        entityId: instanceId,
        metadata: {},
      });
    }
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded.
    notDelivered(
      "workflow_escalated",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}
// ── Document & Evidence Engine v3 emitters (20260817140100) ────────────────
//
// RECIPIENT DECISIONS, STATED (v3):
//   document_ack_assigned  → the ASSIGNEE — someone asked them to confirm a
//                            document version; resolved from the ack row.
//   document_ack_completed → the ASSIGNER — their request was answered;
//                            never emitted when assigner acknowledged their
//                            own assignment (the actor already watched it).
//   document_expiring      → worker scope: the WORKER whose own document
//                            enters the 30-day window (same derivation the
//                            documents page shows); org scope: someone who
//                            can OPEN the register entry in the app — its
//                            responsible person, else its creator, else the
//                            active owners and admins, each only with an
//                            active membership whose role opens the register
//                            (canOpenOrgDocumentInApp). Deduped by the store's UNIQUE
//                            (recipient, type:entity:period) key, the period
//                            being a short hash of the validity end (the key
//                            never spells the date): a document is announced
//                            ONCE per validity period, and a renewed document
//                            (same row, new end date) is announced again when
//                            it nears its NEW end (2026-12-02; until then the
//                            key had no period and a renewal was never
//                            re-announced).

// The document-engine tables ship behind the human-gated 20260817140000
// migration, so they are not in the generated Database types yet — the
// blessed boundary cast (lib/supabase/types.ts convention). RLS/authority
// still hold at runtime; these are admin-client reads by design (emitters).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAnyClient(c: AdminClient): any {
  return c;
}

/** Ack lifecycle events. `ackId` is the document_acknowledgements row id. */
export async function emitDocumentAckNotification(
  ackId: string,
  eventType: Extract<
    NotificationEventType,
    "document_ack_assigned" | "document_ack_completed"
  >,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data } = await asAnyClient(admin)
      .from("document_acknowledgements")
      .select("assignee_profile_id, assigned_by")
      .eq("id", ackId)
      .maybeSingle();
    const row = data as {
      assignee_profile_id?: string;
      assigned_by?: string;
    } | null;
    if (!row) {
      notDelivered(eventType, "row_unreadable");
      return;
    }

    let recipient: string | null = null;
    if (eventType === "document_ack_assigned") {
      recipient = row.assignee_profile_id ?? null;
      if (!recipient) {
        notDelivered(eventType, "recipient_unresolved");
        return;
      }
    } else if (
      row.assigned_by &&
      row.assigned_by !== row.assignee_profile_id
    ) {
      // Completed → the assigner hears it; the acting assignee does not.
      recipient = row.assigned_by;
    }
    // APPROVED silence: acknowledging your own assignment needs no telling.
    if (!recipient) return;

    await deliver(admin, {
      recipientProfileId: recipient,
      eventType,
      entityType: "document_acknowledgement",
      entityId: ackId,
      metadata: {},
    });
  } catch (err) {
    // Emission is an enhancement; the domain write already succeeded.
    notDelivered(
      eventType,
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/** True when a date-only string falls inside the (0, window] days-ahead
 *  band: not yet expired, but expiring. Same semantics the documents page
 *  derives (deriveDocumentStatus's 30-day window). */
function isInsideExpiryWindow(dateOnly: string | null, now: Date): boolean {
  if (!dateOnly) return false;
  const until = new Date(`${dateOnly}T23:59:59Z`);
  if (Number.isNaN(until.getTime())) return false;
  const ms = until.getTime() - now.getTime();
  return ms >= 0 && ms < DOCUMENT_EXPIRING_WINDOW_DAYS * 24 * 60 * 60 * 1000;
}

/** One expiring document as the earlier-key check needs it. */
export interface ExpiringDocumentCandidate {
  readonly id: string;
  readonly recipient: string;
  /** The current validity end (date-only). */
  readonly until: string;
  /** When the document row last changed (`updated_at`); null if unread. */
  readonly updatedAt: string | null;
  /** When the document row was created (`created_at`): the per-document
   *  value the period tag mixes in when no server key is configured. */
  readonly createdAt?: string | null;
}

/**
 * Did an announcement under the earlier per-document key
 * (`document_expiring:<id>`, before the key named the period) cover the
 * document's CURRENT validity end?
 *
 * That row stores no end date (its metadata is empty), so the end it was
 * about is only provable from the document itself: it covered the current
 * end when the document has NOT changed since the announcement (the end it
 * spoke of is still the end) and the announcement fell inside the current
 * end's window. A document changed after the announcement may have been
 * renewed in place, possibly to a SHORT renewal whose new window opened
 * before that announcement (end 03-31 announced 03-10, renewed to 04-05,
 * window 03-06): it is announced again. Any doubt (a missing or unreadable
 * time) also announces — at most one repeat, never a missed reminder.
 *
 * "Not changed since" needs a margin: an earlier-key emitter still running
 * during a deploy reads the document, and its detached insert can land a
 * moment AFTER a renewal of that document — a reminder about the OLD end
 * stamped later than the renewal. So an announcement counts only when it
 * came at least `EARLIER_KEY_CHANGE_MARGIN_MS` after the last change; one
 * that lands close to a change is doubt, and doubt announces again.
 */
export function earlierKeyCoversCurrentEnd(input: {
  readonly announcedAt: string;
  readonly until: string;
  readonly updatedAt: string | null;
}): boolean {
  const announced = Date.parse(input.announcedAt);
  const updated = input.updatedAt === null ? Number.NaN : Date.parse(input.updatedAt);
  const opens = expiryWindowOpens(input.until);
  if (Number.isNaN(announced) || Number.isNaN(updated) || Number.isNaN(opens)) return false;
  return updated <= announced - EARLIER_KEY_CHANGE_MARGIN_MS && announced >= opens;
}

/** See `earlierKeyCoversCurrentEnd`: far longer than a detached insert takes
 *  to land, short enough that only a reminder sent right around an edit is
 *  repeated. */
export const EARLIER_KEY_CHANGE_MARGIN_MS = 10 * 60 * 1000;

/**
 * Which expiring documents were ALREADY announced for their current validity
 * end under the earlier per-document key — one read for every candidate and
 * recipient. Returns `<recipient>:<document id>` pairs. Unreadable = nothing
 * known, so the store's own key decides (at worst one repeat, never a missed
 * reminder).
 */
async function announcedUnderEarlierKey(
  admin: AdminClient,
  docs: readonly ExpiringDocumentCandidate[],
  options: { readonly requireOrganizationId?: string } = {},
): Promise<Set<string>> {
  const out = new Set<string>();
  // Bounded URL: one read per chunk of DISTINCT documents (a document the
  // fallback sends to several owners is one key, not one per owner); an
  // unreadable chunk is "nothing known" for its documents only.
  for (const chunk of chunksOfDistinctKeys(docs, (d) => d.id)) {
    await readEarlierKeyChunk(admin, chunk, out, options.requireOrganizationId);
  }
  return out;
}

/**
 * Does an earlier-key row count as an announcement of an ORGANIZATION entry?
 * Only when it names that organization (`metadata.organizationId`). Every
 * organization reminder written before the period key carried empty metadata,
 * so its bell link has no `?org=` and stays broken for a recipient in another
 * workspace; such a legacy row must NOT suppress the replacement, which
 * carries the working link. At worst one repeat of a legacy reminder, never a
 * broken link kept. Exported for tests.
 */
export function earlierKeyRowNamesOrganization(
  metadata: unknown,
  organizationId: string,
): boolean {
  return (
    !!metadata &&
    typeof metadata === "object" &&
    (metadata as { organizationId?: unknown }).organizationId === organizationId
  );
}

async function readEarlierKeyChunk(
  admin: AdminClient,
  docs: readonly ExpiringDocumentCandidate[],
  out: Set<string>,
  requireOrganizationId?: string,
): Promise<void> {
  try {
    const byKey = new Map<string, ExpiringDocumentCandidate[]>();
    for (const d of docs) {
      const key = notificationDedupeKey("document_expiring", d.id);
      byKey.set(key, [...(byKey.get(key) ?? []), d]);
    }
    const recipients = [...new Set(docs.map((d) => d.recipient))];
    const { data, error } = await admin
      .from("notification_events")
      .select("recipient_profile_id, dedupe_key, created_at, metadata")
      .in("recipient_profile_id", recipients)
      .in("dedupe_key", [...byKey.keys()]);
    if (error) return;
    for (const row of (data ?? []) as {
      recipient_profile_id: string;
      dedupe_key: string;
      created_at: string;
      metadata?: unknown;
    }[]) {
      if (
        requireOrganizationId !== undefined &&
        !earlierKeyRowNamesOrganization(row.metadata, requireOrganizationId)
      ) {
        continue;
      }
      for (const doc of byKey.get(row.dedupe_key) ?? []) {
        if (doc.recipient !== row.recipient_profile_id) continue;
        if (
          earlierKeyCoversCurrentEnd({
            announcedAt: row.created_at,
            until: doc.until,
            updatedAt: doc.updatedAt,
          })
        ) {
          out.add(`${doc.recipient}:${doc.id}`);
        }
      }
    }
  } catch {
    // Nothing known: fall through to the store's key.
  }
}

/** The period-scoped key a reminder for this document would be stored under. */
function expiryDedupeKey(doc: ExpiringDocumentCandidate): string {
  return notificationDedupeKey(
    "document_expiring",
    doc.id,
    doc.until,
    doc.createdAt ?? undefined,
  );
}

/**
 * Which of these reminders are ALREADY stored under their period key — one
 * read per chunk. Only the rest are re-checked and written, so the
 * insert-time re-check costs reads only for reminders actually written.
 * Unreadable = nothing known: every reminder of that chunk is re-checked and
 * the store's UNIQUE key still stops a repeat.
 */
async function alreadyStoredExpiryKeys(
  admin: AdminClient,
  docs: readonly ExpiringDocumentCandidate[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const chunk of chunksOfDistinctKeys(docs, expiryDedupeKey)) {
    try {
      const { data, error } = await admin
        .from("notification_events")
        .select("recipient_profile_id, dedupe_key")
        .in("recipient_profile_id", [...new Set(chunk.map((d) => d.recipient))])
        .in("dedupe_key", [...new Set(chunk.map(expiryDedupeKey))]);
      if (error) continue;
      for (const row of (data ?? []) as { recipient_profile_id: string; dedupe_key: string }[]) {
        out.add(`${row.recipient_profile_id}:${row.dedupe_key}`);
      }
    } catch {
      // Nothing known for this chunk.
    }
  }
  return out;
}

/**
 * Split reminders into chunks of at most `RECIPIENT_LOOKUP_CHUNK` DISTINCT
 * keys, keeping every reminder of a key in the same chunk. The fallback sends
 * one entry to up to `FALLBACK_RECIPIENT_CAP` owners and admins; chunking by
 * reminder would read the same key once per owner, chunking by key reads it
 * once. A chunk names at most `RECIPIENT_LOOKUP_CHUNK` keys and at most
 * `RECIPIENT_LOOKUP_CHUNK + FALLBACK_RECIPIENT_CAP` recipients (one picked
 * recipient per entry, plus the one shared fallback audience).
 */
function chunksOfDistinctKeys(
  docs: readonly ExpiringDocumentCandidate[],
  keyOf: (doc: ExpiringDocumentCandidate) => string,
): ExpiringDocumentCandidate[][] {
  const byKey = new Map<string, ExpiringDocumentCandidate[]>();
  for (const d of docs) {
    const key = keyOf(d);
    const list = byKey.get(key);
    if (list) list.push(d);
    else byKey.set(key, [d]);
  }
  const chunks: ExpiringDocumentCandidate[][] = [];
  let current: ExpiringDocumentCandidate[] = [];
  let keys = 0;
  for (const list of byKey.values()) {
    if (keys === RECIPIENT_LOOKUP_CHUNK) {
      chunks.push(current);
      current = [];
      keys = 0;
    }
    current.push(...list);
    keys += 1;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Ids per membership / event lookup: keeps every GET URL well under proxy
 *  limits (a register read is bounded at 200 rows, two ids each). The
 *  heaviest read carries one chunk of recipient ids AND one chunk of
 *  period-scoped dedupe keys (~70 characters each, URL-encoded): at 40 per
 *  chunk that request stays under 6 KB (at 100 it reached ~11.5 KB, past
 *  common proxy limits, so the lookup failed and every visit re-submitted
 *  the reminders). Pinned by a test. */
export const RECIPIENT_LOOKUP_CHUNK = 40;

/**
 * One ACTIVE membership as the expiry bell needs it: the membership `role`,
 * and whether the person HOLDS an active profile role that opens the register
 * (`heldRolesOpenOrgRegister`: company or agency). The second matters because
 * switching into the organization only activates a role the person holds: a
 * worker-only person promoted to manager has the membership role but stays a
 * `worker` after the switch, and the register never opens for them.
 */
export type OrgMemberAccess = {
  readonly role: string;
  readonly holdsRegisterRole: boolean;
};

/** ONE read for a membership, its role AND the person's held profile roles
 *  (embedded through the membership's profile).
 *
 *  SERVICE-ROLE COLUMN GRANTS. This runs under the admin client, whose only
 *  `profile_roles` privilege is the column-scoped
 *  `grant select (profile_id, role)` of
 *  20260702200000_pilot_events_service_role_report_read (verified on
 *  production 2026-12-04: `is_active`, `id`, `added_at`, `role_data` are not
 *  readable). Selecting — or filtering on — any other column fails the whole
 *  read with 42501, so no reminder would ever be written. Same shape as the
 *  other service-role `profile_roles` reads (admin exclusion in telemetry and
 *  the conversion funnel): a held row counts as held. No write path ever sets
 *  `is_active = false` (every grant path upserts it true; production holds
 *  only active rows), and the Documents page re-checks the viewer's own
 *  ACTIVE roles itself. Exported so a test pins it to the granted columns. */
export const MEMBER_ACCESS_SELECT =
  "profile_id, role, profiles!company_memberships_profile_id_fkey(profile_roles(role))";

/** The `profile_roles` columns service_role may read (20260702200000).
 *  Exported for the column-grant test. */
export const SERVICE_ROLE_PROFILE_ROLES_COLUMNS = ["profile_id", "role"] as const;

type MemberAccessRow = {
  readonly profile_id: string | null;
  readonly role: string | null;
  readonly profiles?: unknown;
};

/** The access a `MEMBER_ACCESS_SELECT` row grants. Missing or malformed
 *  embedded roles = holds none (never assumed). A row that does carry
 *  `is_active: false` (not selected today, see above) still never counts.
 *  Exported for tests. */
export function memberAccessFromRow(row: MemberAccessRow): OrgMemberAccess {
  const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
  const held =
    profile && typeof profile === "object"
      ? (profile as { profile_roles?: unknown }).profile_roles
      : undefined;
  const activeHeld = Array.isArray(held)
    ? (held as { role?: unknown; is_active?: unknown }[])
        .filter((r) => r && r.is_active !== false && typeof r.role === "string")
        .map((r) => r.role as string)
    : [];
  return { role: row.role ?? "", holdsRegisterRole: heldRolesOpenOrgRegister(activeHeld) };
}

/**
 * The ACTIVE membership access of each of these profiles in the organization
 * right now (a profile without an active membership is absent from
 * `roles`). Read in chunks of `RECIPIENT_LOOKUP_CHUNK` ids so the GET URL
 * stays bounded; a chunk that cannot be read puts its ids in `unknown`.
 * An unknown role is never treated as membership: the reminder falls back to
 * the organization's owners and admins — never silently dropped for the
 * whole register.
 */
async function activeOrganizationMemberRoles(
  admin: AdminClient,
  organizationId: string,
  profileIds: readonly (string | null)[],
): Promise<{
  roles: Map<string, OrgMemberAccess>;
  unknown: Set<string>;
}> {
  const ids = [...new Set(profileIds.filter((p): p is string => !!p))];
  const roles = new Map<string, OrgMemberAccess>();
  const unknown = new Set<string>();
  for (let i = 0; i < ids.length; i += RECIPIENT_LOOKUP_CHUNK) {
    const chunk = ids.slice(i, i + RECIPIENT_LOOKUP_CHUNK);
    try {
      const { data, error } = await asAnyClient(admin)
        .from("company_memberships")
        .select(MEMBER_ACCESS_SELECT)
        .eq("organization_id", organizationId)
        .eq("status", "active")
        .in("profile_id", chunk);
      if (error) {
        for (const id of chunk) unknown.add(id);
        continue;
      }
      for (const row of (data ?? []) as MemberAccessRow[]) {
        if (row.profile_id) roles.set(row.profile_id, memberAccessFromRow(row));
      }
    } catch {
      for (const id of chunk) unknown.add(id);
    }
  }
  return { roles, unknown };
}

/** At most this many org expiry reminders are re-checked and written per
 *  register visit; the rest are written on later visits (deduped by the
 *  store's key, so nothing repeats and nothing is lost). */
export const ORG_EXPIRY_REMINDERS_PER_VISIT = 200;

/** At most this many owners and admins hear a fallback reminder (owners
 *  first). A register read is bounded at 200 entries, so the fallback can
 *  never fan out into thousands of reminders and re-checks. */
export const FALLBACK_RECIPIENT_CAP = 10;

/** The page size of the fallback's owner and admin reads (oldest membership
 *  first). Pages are read until `FALLBACK_RECIPIENT_CAP` eligible people are
 *  found or the role is exhausted. */
export const FALLBACK_PAGE_SIZE = 50;

/** The organization's ACTIVE owners and admins — the fallback audience when
 *  neither the responsible person nor the creator can open the entry. Their
 *  membership role opens the register and reads every entry
 *  (`manages_org_document_v1` via `org_owner_admin_v1`), whichever workspace
 *  they are using right now: the reminder names the organization, so its link
 *  offers the switch. Owners first, then admins, each by `created_at`, read
 *  (only those who HOLD a register-opening profile role, read in the same
 *  page) SEPARATELY in pages of `FALLBACK_PAGE_SIZE` so a large admin list can
 *  never push the owners out. `isEligible` (the caller's preference gate) is
 *  applied while paging, so the cap counts only people who will actually be
 *  reminded: reading stops at `FALLBACK_RECIPIENT_CAP` eligible people or
 *  when both roles are exhausted. Deduplicated. An unreadable page keeps
 *  those already found and stops reading. */
async function activeOrganizationOwnersAndAdmins(
  admin: AdminClient,
  organizationId: string,
  isEligible: (profileId: string) => Promise<boolean>,
): Promise<string[]> {
  const picked: string[] = [];
  const seen = new Set<string>();
  const readPage = async (
    role: "owner" | "admin",
    offset: number,
  ): Promise<{ id: string | null; access: OrgMemberAccess }[] | null> => {
    try {
      const { data, error } = await asAnyClient(admin)
        .from("company_memberships")
        .select(MEMBER_ACCESS_SELECT)
        .eq("organization_id", organizationId)
        .eq("status", "active")
        .eq("role", role)
        .order("created_at", { ascending: true })
        .range(offset, offset + FALLBACK_PAGE_SIZE - 1);
      if (error) return null;
      return ((data ?? []) as MemberAccessRow[]).map((r) => ({
        id: r.profile_id,
        access: memberAccessFromRow({ ...r, role: r.role ?? role }),
      }));
    } catch {
      return null;
    }
  };
  for (const role of ["owner", "admin"] as const) {
    for (let offset = 0; picked.length < FALLBACK_RECIPIENT_CAP; offset += FALLBACK_PAGE_SIZE) {
      const page = await readPage(role, offset);
      // Unreadable: keep who was found and stop (an unreadable owner page
      // never lets the admins jump ahead of owners not yet read).
      if (page === null) return picked;
      for (const row of page) {
        if (picked.length >= FALLBACK_RECIPIENT_CAP) break;
        if (!row.id || seen.has(row.id)) continue;
        seen.add(row.id);
        if (!membershipOpensEmployerSurface(row.access.role)) continue;
        // Only someone who could act as company/agency after switching.
        if (!row.access.holdsRegisterRole) continue;
        if (await isEligible(row.id)) picked.push(row.id);
      }
      if (page.length < FALLBACK_PAGE_SIZE) break;
    }
  }
  return picked;
}

/**
 * Re-checked IMMEDIATELY before the privileged insert: can this recipient
 * still open this entry in the app, and is its validity end still the one the
 * reminder names? "ineligible" = skip. "unknown" (a read failed) fails CLOSED
 * for everyone — see `expiryRecheckAllowsInsert`.
 */
export type OrgDocumentRecheck = "eligible" | "ineligible" | "unknown";

/**
 * May the privileged insert go ahead after the re-check? Only "eligible". Every recipient's in-app access rests on an
 * active membership whose role may have changed since the snapshot, so an
 * unverifiable reminder is left to the next visit rather than sent to
 * someone who may no longer open the entry.
 */
export function expiryRecheckAllowsInsert(verdict: OrgDocumentRecheck): boolean {
  return verdict === "eligible";
}

/**
 * The insert-time re-check for ONE RECIPIENT's reminders, read IMMEDIATELY
 * before that recipient's batch insert: ONE read of the recipient's active
 * membership, role and held profile roles (`MEMBER_ACCESS_SELECT`), and ONE
 * batched read of every entry those reminders name (organization, status,
 * validity end, responsible person, classification; in chunks of
 * `RECIPIENT_LOOKUP_CHUNK` ids to bound the URL), issued together, so a
 * demotion, a lost profile role or a reclassification since the snapshot is
 * caught. Returns the reminders that stay eligible. Any read that fails
 * makes every reminder of this recipient "unknown": none is sent (fails
 * closed), the next visit tries again.
 */
async function recheckOrgRecipientReminders(
  admin: AdminClient,
  organizationId: string,
  recipient: string,
  docs: readonly ExpiringDocumentCandidate[],
): Promise<ExpiringDocumentCandidate[]> {
  try {
    const ids = [...new Set(docs.map((d) => d.id))];
    const entryChunks: string[][] = [];
    for (let i = 0; i < ids.length; i += RECIPIENT_LOOKUP_CHUNK) {
      entryChunks.push(ids.slice(i, i + RECIPIENT_LOOKUP_CHUNK));
    }
    const [membership, ...entries] = await Promise.all([
      asAnyClient(admin)
        .from("company_memberships")
        .select(MEMBER_ACCESS_SELECT)
        .eq("organization_id", organizationId)
        .eq("status", "active")
        .eq("profile_id", recipient)
        .limit(1),
      ...entryChunks.map((chunk) =>
        asAnyClient(admin)
          .from("org_documents")
          .select("id, organization_id, status, expires_on, responsible_profile_id, classification")
          .in("id", chunk),
      ),
    ]);
    if (membership.error || entries.some((e: { error: unknown }) => e.error)) return [];
    const memberRow = ((membership.data ?? []) as MemberAccessRow[])[0];
    const member = memberRow === undefined ? undefined : memberAccessFromRow(memberRow);
    const rowById = new Map<string, OrgDocumentRecheckRow>();
    for (const e of entries as { data: (OrgDocumentRecheckRow & { id: string })[] | null }[]) {
      for (const row of e.data ?? []) rowById.set(row.id, row);
    }
    return docs.filter((doc) =>
      expiryRecheckAllowsInsert(
        orgDocumentRecheckVerdict({
          organizationId,
          doc,
          row: rowById.get(doc.id) ?? null,
          memberRole: member?.role,
          holdsRegisterRole: member?.holdsRegisterRole ?? false,
        }),
      ),
    );
  } catch {
    return [];
  }
}

type OrgDocumentRecheckRow = {
  readonly organization_id: string;
  readonly status: string;
  readonly expires_on: string | null;
  readonly responsible_profile_id: string | null;
  readonly classification: string | null;
};

/** The pure decision behind `recheckOrgRecipientReminders`, per reminder. */
export function orgDocumentRecheckVerdict(input: {
  readonly organizationId: string;
  readonly doc: Pick<ExpiringDocumentCandidate, "recipient" | "until">;
  readonly row: OrgDocumentRecheckRow | null;
  /** The recipient's active role; undefined = no active membership. */
  readonly memberRole: string | null | undefined;
  /** Does the recipient HOLD a profile role that opens the register? */
  readonly holdsRegisterRole: boolean;
}): OrgDocumentRecheck {
  const { row } = input;
  if (
    !row ||
    row.organization_id !== input.organizationId ||
    row.status !== "active" ||
    row.expires_on !== input.doc.until
  ) {
    return "ineligible";
  }
  return canOpenOrgDocumentInApp({
    recipient: input.doc.recipient,
    role: input.memberRole === undefined ? undefined : (input.memberRole ?? ""),
    holdsRegisterRole: input.holdsRegisterRole,
    responsibleProfileId: row.responsible_profile_id,
    classification: row.classification,
  })
    ? "eligible"
    : "ineligible";
}

/**
 * May this person read this ACTIVE register entry? The entry's read policy
 * (`can_read_org_document_v1` → `manages_org_document_v1`), branch by branch:
 * the entry's RESPONSIBLE PERSON reads it with or without a membership; an
 * ACTIVE owner or admin reads it; any other ACTIVE member reads it only when
 * it is STANDARD (not classified). Paths the bell does not use (platform
 * staff, an acknowledgement assignee) are left out. `role` undefined = no
 * active membership. Reading is necessary for the bell, not sufficient: see
 * `canOpenOrgDocumentInApp`.
 */
export function memberCanReadOrgDocument(input: {
  readonly recipient: string;
  readonly role: string | undefined;
  readonly responsibleProfileId: string | null;
  readonly classification: string | null;
}): boolean {
  if (input.responsibleProfileId !== null && input.responsibleProfileId === input.recipient) {
    return true;
  }
  if (input.role === undefined) return false;
  if (input.role === "owner" || input.role === "admin") return true;
  return input.classification === "standard";
}

/**
 * Can this person OPEN this entry from the bell? The bell links to the
 * register, which only opens inside the organization's workspace for an
 * ACTIVE membership whose role opens the employer surfaces
 * (`membershipOpensEmployerSurface` — the employer-company resolver's own
 * gate: a governance role, not `member`), and then shows only what the
 * entry's read rule admits. So the recipient needs three: an active
 * membership, a register-opening role, and read access.
 *
 * The workspace the person is using RIGHT NOW does not matter: a responsible
 * manager in their personal workspace can open the entry after switching, and
 * the reminder names the organization (`?org=`), so its page offers that
 * switch (OpenWorkspaceButton) instead of the worker view. Eligibility is
 * HAVING the membership and role, not the currently active role, and HOLDING
 * a profile role that opens the register (`holdsRegisterRole`): the switch
 * activates only a held role, so a worker-only person promoted to manager
 * would land in the worker view, a dead link.
 *
 * Not reminded in-app, by design: a responsible person WITHOUT an active
 * membership (left the organization) can still read the entry under RLS but
 * has no workspace to open it in, and a `member` is blocked by the register's
 * role gate — a bell either could not open would be a dead link. Their entry
 * falls through to the creator, then to the owners and admins. (The creator
 * compatibility arm of the resolver, a creator without a membership row, is
 * not used here either: the bell asks for the membership.)
 */
export function canOpenOrgDocumentInApp(input: {
  readonly recipient: string;
  readonly role: string | undefined;
  /** Holds an active company/agency profile role (`heldRolesOpenOrgRegister`). */
  readonly holdsRegisterRole: boolean;
  readonly responsibleProfileId: string | null;
  readonly classification: string | null;
}): boolean {
  if (input.role === undefined) return false;
  if (!membershipOpensEmployerSurface(input.role)) return false;
  if (!input.holdsRegisterRole) return false;
  return memberCanReadOrgDocument(input);
}

/** The first recipient who can open an expiring register entry in the app:
 *  its responsible person, else its creator. `null` = neither can. */
export function pickOrgDocumentExpiryRecipient(
  row: {
    readonly responsible_profile_id: string | null;
    readonly created_by: string | null;
    readonly classification: string | null;
  },
  roles: ReadonlyMap<string, OrgMemberAccess>,
): string | null {
  for (const candidate of [row.responsible_profile_id, row.created_by]) {
    const access = candidate ? roles.get(candidate) : undefined;
    if (
      candidate &&
      canOpenOrgDocumentInApp({
        recipient: candidate,
        role: access?.role,
        holdsRegisterRole: access?.holdsRegisterRole ?? false,
        responsibleProfileId: row.responsible_profile_id,
        classification: row.classification,
      })
    ) {
      return candidate;
    }
  }
  return null;
}

/** The instant a date-only validity end enters the expiry window. */
export function expiryWindowOpens(dateOnly: string): number {
  return new Date(`${dateOnly}T23:59:59Z`).getTime() - DOCUMENT_EXPIRING_WINDOW_DAYS * 24 * 60 * 60 * 1000;
}

/** Durable "your document enters the 30-day expiry window" facts for one
 *  worker's OWN documents.
 *
 *  READ-TIME DETACHED — the documented exception to the module's awaited
 *  rule. This fires on the documents READ path, where an await would tax
 *  every page load; and unlike a write-path event the fact is not one-shot:
 *  it is re-derived on EVERY visit and deduped by the store's UNIQUE
 *  (recipient, dedupe_key), so an insert killed by the serverless freeze
 *  self-heals on the next visit instead of losing the fact forever. A
 *  THROWN failure still logs the NOTIFICATION_UNDELIVERED marker. */
export function emitWorkerDocumentExpiringNotifications(workerId: string): void {
  void (async () => {
    try {
      const admin = createAdminClient();
      const { data: worker } = await admin
        .from("workers")
        .select("profile_id")
        .eq("id", workerId)
        .maybeSingle();
      const recipient =
        (worker as { profile_id?: string } | null)?.profile_id ?? null;
      if (!recipient) return;

      // Preference gate (completion v1): a stored in-app opt-out for this
      // type suppresses the whole derivation. Fail-open like `deliver`.
      const prefRows = await readPrefRowsFailOpen(admin, recipient);
      if (!resolveChannelEnabled(prefRows, "document_expiring", "in_app")) {
        return;
      }

      const { data } = await admin
        .from("worker_documents")
        .select("id, status, valid_until, updated_at, created_at")
        .eq("worker_id", workerId)
        .eq("status", "ready")
        .not("valid_until", "is", null)
        .limit(200);
      const now = new Date();
      // One reminder per document PER VALIDITY PERIOD: a renewal updates the
      // same row (upsert_worker_document), so the period is the key.
      const expiring: ExpiringDocumentCandidate[] = (
        (data ?? []) as {
          id: string;
          valid_until: string | null;
          updated_at: string | null;
          created_at: string | null;
        }[]
      )
        .filter((row) => isInsideExpiryWindow(row.valid_until, now))
        .map((row) => ({
          id: row.id,
          recipient,
          until: row.valid_until as string,
          updatedAt: row.updated_at ?? null,
          createdAt: row.created_at ?? null,
        }));
      const announced = await announcedUnderEarlierKey(admin, expiring);
      for (const doc of expiring) {
        if (announced.has(`${doc.recipient}:${doc.id}`)) continue;
        emitNotificationEventInBackground(admin, {
          recipientProfileId: recipient,
          eventType: "document_expiring",
          entityType: "worker_document",
          entityId: doc.id,
          metadata: {},
          dedupePeriod: doc.until,
          dedupeSalt: doc.createdAt ?? undefined,
        });
      }
    } catch (err) {
      // Emission is an enhancement; reads must never fail because of it.
      notDelivered(
        "document_expiring",
        "threw",
        err instanceof Error ? err.message.slice(0, 200) : undefined,
      );
    }
  })();
}

/** Durable expiry facts for an org register: the responsible person (else
 *  the creator, else the active owners and admins) hears that an ACTIVE
 *  entry enters the window — only someone who can OPEN the entry in the app
 *  (`canOpenOrgDocumentInApp`: active membership, a register-opening role,
 *  a held company/agency profile role, read access), re-checked per
 *  recipient right before that recipient's batch insert, at most
 *  `ORG_EXPIRY_REMINDERS_PER_VISIT` reminders per visit.
 *
 *  RESIDUAL TOCTOU (accepted, tracked). Access can still change in the
 *  milliseconds between that re-check and the insert. No post-insert
 *  withdrawal: `notification_events` is append-only for service_role (no
 *  DELETE grant, verified on production 2026-12-04), and granting one is not
 *  the fix. The row such a race could leave names only the document id and
 *  the organization id — never the entry's title or content — and the bell
 *  links to a page that re-checks access itself. The atomic fix (an
 *  eligibility-checked insert in ONE statement) needs a SECURITY DEFINER emit
 *  function: RED class, owner approval; recorded in COORDINATION_REGISTER.
 *
 *  READ-TIME DETACHED — same documented exception (and same self-healing
 *  argument) as `emitWorkerDocumentExpiringNotifications` above. */
export function emitOrgDocumentExpiringNotifications(
  organizationId: string,
): void {
  void (async () => {
    try {
      const admin = createAdminClient();
      const { data } = await asAnyClient(admin)
        .from("org_documents")
        .select("id, expires_on, responsible_profile_id, created_by, updated_at, created_at, classification")
        .eq("organization_id", organizationId)
        .eq("status", "active")
        .not("expires_on", "is", null)
        .limit(200);
      const now = new Date();
      // Preference gate per DISTINCT recipient (completion v1), cached so a
      // register with one responsible person costs one read. Fail-open.
      const allowedByRecipient = new Map<string, boolean>();
      const inAppAllowed = async (recipient: string): Promise<boolean> => {
        let allowed = allowedByRecipient.get(recipient);
        if (allowed === undefined) {
          allowed = resolveChannelEnabled(
            await readPrefRowsFailOpen(admin, recipient),
            "document_expiring",
            "in_app",
          );
          allowedByRecipient.set(recipient, allowed);
        }
        return allowed;
      };
      const expiring: ExpiringDocumentCandidate[] = [];
      const rows = ((data ?? []) as {
        id: string;
        expires_on: string | null;
        responsible_profile_id: string | null;
        created_by: string;
        updated_at: string | null;
        created_at: string | null;
        classification: string | null;
      }[]).filter((row) => isInsideExpiryWindow(row.expires_on, now));
      // Only someone who can OPEN the entry in the app hears about it
      // (canOpenOrgDocumentInApp: active membership, a role that opens the
      // register, read access) — whichever workspace they use right now: its
      // responsible person, else its creator, else the organization's active
      // owners and admins (capped after the preference gate, deduped).
      // A departure or demotion therefore never silences the reminder for
      // everyone. Memberships are read in bounded chunks; an unreadable chunk
      // makes those roles unknown, never members.
      const { roles } = await activeOrganizationMemberRoles(
        admin,
        organizationId,
        rows.flatMap((row) => [row.responsible_profile_id, row.created_by]),
      );
      let ownersAndAdmins: string[] | null = null;
      for (const row of rows) {
        const picked = pickOrgDocumentExpiryRecipient(row, roles);
        let recipients: string[];
        if (picked) {
          recipients = [picked];
        } else {
          ownersAndAdmins ??= await activeOrganizationOwnersAndAdmins(
            admin,
            organizationId,
            inAppAllowed,
          );
          recipients = ownersAndAdmins;
        }
        for (const recipient of recipients) {
          if (!(await inAppAllowed(recipient))) continue;
          expiring.push({
            id: row.id,
            recipient,
            until: row.expires_on as string,
            updatedAt: row.updated_at ?? null,
            createdAt: row.created_at ?? null,
          });
        }
      }
      // One earlier-key read for the whole register, like the worker emitter.
      // Only a row that names this organization counts: a legacy reminder
      // (empty metadata, no `?org=` link) never suppresses its replacement.
      const announced = await announcedUnderEarlierKey(admin, expiring, {
        requireOrganizationId: organizationId,
      });
      const pending = expiring.filter((doc) => !announced.has(`${doc.recipient}:${doc.id}`));
      const stored = await alreadyStoredExpiryKeys(admin, pending);
      const toWrite = pending.filter(
        (doc) => !stored.has(`${doc.recipient}:${expiryDedupeKey(doc)}`),
      );
      // Bounded work per visit: at most ORG_EXPIRY_REMINDERS_PER_VISIT
      // reminders are re-checked and written; the rest wait for the next
      // visit (the stored-key filter above makes that idempotent, and the
      // written ones drop out of `toWrite` next time).
      const capped = toWrite.slice(0, ORG_EXPIRY_REMINDERS_PER_VISIT);
      const byRecipient = new Map<string, ExpiringDocumentCandidate[]>();
      for (const doc of capped) {
        const list = byRecipient.get(doc.recipient);
        if (list) list.push(doc);
        else byRecipient.set(doc.recipient, [doc]);
      }
      // The privileged insert re-checks access at insert time, not on the
      // snapshot above: per RECIPIENT, right before that recipient's batch
      // insert, one membership + role + held-roles read and one batched read
      // of the entries (classification, end), so a demotion, a lost profile
      // role or a reclassification since the snapshot is caught. Reads grow
      // with recipients, not with (entry, recipient) pairs.
      for (const [recipient, docs] of byRecipient) {
        const eligible = await recheckOrgRecipientReminders(admin, organizationId, recipient, docs);
        if (eligible.length === 0) continue;
        const outcome = await emitNotificationEvents(
          admin,
          eligible.map((doc) => ({
            recipientProfileId: doc.recipient,
            eventType: "document_expiring" as const,
            entityType: "org_document" as const,
            entityId: doc.id,
            // The owning organization, so the bell's link names the workspace
            // (`?org=`): a recipient with another workspace active is offered
            // to open this one instead of an "unavailable" page.
            metadata: { organizationId },
            dedupePeriod: doc.until,
            dedupeSalt: doc.createdAt ?? undefined,
          })),
        );
        if (outcome.kind === "unexpected_error") {
          console.error(`[notifications] emit failed unexpectedly (document_expiring): ${outcome.code}`);
        }
      }
    } catch (err) {
      // Emission is an enhancement; reads must never fail because of it.
      notDelivered(
        "document_expiring",
        "threw",
        err instanceof Error ? err.message.slice(0, 200) : undefined,
      );
    }
  })();
}

/**
 * v6 — weekly personal digest, materialized READ-TIME (value train 2, B2).
 *
 * Unlike every emitter above, this is not triggered by a domain write: it
 * fires on an authenticated dashboard visit (SpineStream), at most once per
 * ISO week. The skip check runs over the durable feed the caller already
 * fetched; the authority is the store's UNIQUE (recipient, dedupe_key) with
 * a deterministic per-week entity id, so races and re-renders are
 * duplicate-conflict no-ops.
 *
 * WHY NO SCHEDULER: a cron would be a second notification path for people
 * who are present anyway; reaching ABSENT workers needs the email channel,
 * which is deliberately owner-gated behind the notification_preferences
 * decision (consent/unsubscribe first) and will ride this same event row.
 *
 * POINTER-ONLY by doctrine: §19(d) forbids persisting computed fit values,
 * so the row carries NO metadata — the numbers live where the href lands
 * (the opportunities board recomputes them at read time). Nothing is
 * emitted when neither the journal nor the market block could be read: a
 * digest that can say nothing true says nothing.
 *
 * READ-TIME DETACHED — the third documented exception to the module's
 * awaited rule (see the header). It fires on every dashboard visit and the
 * UNIQUE dedupe key makes it exactly-once per week, so an insert killed by
 * the serverless freeze self-heals on the very next visit; awaiting it
 * would gate the spine render for no durability gain. Its catch stays an
 * APPROVED silence: it also covers "no service env at all", which would
 * turn the marker into per-visit noise in environments without the key.
 */
export function maybeEmitWeeklyDigestInBackground(
  durable: readonly WeeklyDigestSkipRow[],
): void {
  void (async () => {
    try {
      const todayIso = new Date().toISOString().slice(0, 10);
      if (hasCurrentWeekDigest(durable, todayIso)) return;
      // The store refused the last write (42501, owner GRANT pending —
      // #1566): the three reads below exist only to feed that write, so
      // they are skipped too while the block holds. Measured 2026-09-06:
      // 273 `permission denied for table notification_preferences` +
      // 272 `... notification_events` in 24 h of Postgres logs, one pair per
      // dashboard render.
      if (isNotificationStoreWriteBlocked()) return;

      const worker = await getWorkerCoreRow();
      if (!worker?.profile_id) return;

      const result = await getWeeklyPersonalIntelligence();
      if (result.kind !== "ready") return;
      const { journal, opportunities } = result.intelligence;
      if (!journal.available && !opportunities.available) return;

      // DIGEST TRUTH (2026-09-17). The board's own matchability gate decides
      // what this row may claim: a person the engine cannot match yet (no
      // work type or no skill evidence) gets a PROFILE-COMPLETION digest —
      // "confirm what work you do" — that lands on the profile, never the
      // "your week's opportunities" digest that lands on a board answering
      // missing_profile_info. Same exactly-once entity id: one digest a
      // week, of the kind that is true. Nothing here weakens matching.
      const recs = await getWorkerJobRecommendations();
      const matchable = recs.kind === "ready" ? recs.matchable : false;

      const admin = createAdminClient();
      // Preference gate (completion v1): a stored in-app opt-out for the
      // digest suppresses the read-time emit too. Fail-open like `deliver`.
      const prefRows = await readPrefRowsFailOpen(admin, worker.profile_id);
      if (!resolveChannelEnabled(prefRows, "weekly_digest", "in_app")) return;
      emitNotificationEventInBackground(admin, {
        recipientProfileId: worker.profile_id,
        eventType: "weekly_digest",
        entityType: "weekly_digest",
        entityId: weeklyDigestEntityId(todayIso),
        metadata: matchable ? {} : { focus: "profile_completion" },
      });
    } catch {
      // Missing service env / transient read failure — observability only,
      // never the page. The next visit tries again.
    }
  })();
}

/** The cron sweep's honest report — counts only, never ids or people. */
export interface WeeklyDigestCronSummary {
  readonly kind: "ran";
  /** Distinct candidate recipients the sweep considered. */
  readonly candidates: number;
  readonly written: number;
  /** Already had this week's row (read-time emit or an earlier sweep). */
  readonly duplicates: number;
  /** Stored in-app opt-outs. */
  readonly suppressed: number;
  readonly failures: number;
}

const WEEKLY_DIGEST_CRON_RECIPIENT_LIMIT = 500;

/**
 * WEEKLY DIGEST CRON SWEEP (completion v1) — the scheduled sibling of the
 * read-time emitter above, for the people the read-time path structurally
 * cannot reach: workers who did NOT visit the dashboard this week. Both
 * paths write the SAME deterministic per-week entity id, so the UNIQUE
 * (recipient, dedupe_key) constraint keeps the digest exactly-once per
 * recipient per week whichever path gets there first.
 *
 * RECIPIENT DECISION, stated: workers with at least one live journal entry
 * in the trailing 7 days. The read-time emitter's richer "can this digest
 * say something true" check (`getWeeklyPersonalIntelligence`) runs under the
 * signed-in session and cannot run here; recent journal activity is the
 * service-role-readable subset of that truth — a worker who logged work this
 * week always has a non-empty digest. Widening the audience is a deliberate
 * later decision, not a default.
 *
 * Rides `deliver`, so the sweep inherits the preference gate AND the email
 * hop: once the owner configures a real email provider, workers who opted in
 * to digest email start receiving it from this sweep with no further code
 * change. Lives in THIS module because event-emitters.ts is the one audited
 * home of durable-notification service-role writers (chat-visibility-rls
 * pins the caller inventory).
 */
export async function emitWeeklyDigestNotificationsForCron(): Promise<
  WeeklyDigestCronSummary | { readonly kind: "unavailable" }
> {
  try {
    const admin = createAdminClient();
    const todayIso = new Date().toISOString().slice(0, 10);
    const sinceIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data, error } = await admin
      .from("journal_entries")
      .select("worker_id")
      .gte("created_at", sinceIso)
      .is("deleted_at", null)
      .limit(5000);
    if (error) return { kind: "unavailable" };
    const workerIds = [
      ...new Set(
        ((data ?? []) as { worker_id?: string | null }[])
          .map((r) => r.worker_id)
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    ].slice(0, WEEKLY_DIGEST_CRON_RECIPIENT_LIMIT);

    const recipients = new Set<string>();
    for (let i = 0; i < workerIds.length; i += 100) {
      const { data: workers } = await admin
        .from("workers")
        .select("id, profile_id")
        .in("id", workerIds.slice(i, i + 100));
      for (const w of (workers ?? []) as { profile_id?: string | null }[]) {
        if (w.profile_id) recipients.add(w.profile_id);
      }
    }

    const entityId = weeklyDigestEntityId(todayIso);
    const summary = {
      candidates: recipients.size,
      written: 0,
      duplicates: 0,
      suppressed: 0,
      failures: 0,
    };
    for (const recipientProfileId of recipients) {
      const outcome = await deliver(admin, {
        recipientProfileId,
        eventType: "weekly_digest",
        entityType: "weekly_digest",
        // POINTER-ONLY (§19(d)): no counts — the numbers live where the
        // href lands, recomputed at read time. `focus: "journal"` is not a
        // count, it is a limit on the claim: this sweep can only know the
        // person logged work this week (service_role cannot read skills or
        // professions), so its digest speaks of the journal and never
        // promises opportunities it could not check.
        entityId,
        metadata: { focus: "journal" },
      });
      if (outcome === "written") summary.written += 1;
      else if (outcome === "duplicate") summary.duplicates += 1;
      else if (outcome === "suppressed_preference") summary.suppressed += 1;
      else if (outcome === "unexpected_error") summary.failures += 1;
      // feature_unavailable: the store is unapplied — every later recipient
      // would fail identically, so stop and report honestly. write_blocked
      // (42501, writer unprivileged) is the same shape: nothing can be
      // written for anyone until the grant lands.
      else if (outcome === "feature_unavailable" || outcome === "write_blocked") {
        return { kind: "unavailable" };
      }
    }
    return { kind: "ran", ...summary };
  } catch {
    return { kind: "unavailable" };
  }
}

/**
 * A SAVED SEARCH HAS ANSWERS THE WORKER HAS NOT SEEN (DEM-8, v7).
 *
 * Emitted from the worker's OWN board render, after their own read has
 * already counted the matches under their own authorization — so this writer
 * never decides what matches, it only records that something did. The row is
 * a POINTER, exactly like the weekly digest: no count is persisted, because a
 * number written by a background writer is a claim nobody re-checked, and the
 * board recomputes it live where the href lands.
 *
 * EXACTLY ONCE PER SEARCH PER WEEK. The entity id is a deterministic uuid of
 * `saved_search:<id>:<ISO week>`, so the store's UNIQUE (recipient,
 * dedupe_key) makes re-renders, races and retries no-ops. A standing question
 * is not a firehose: a worker who keeps finding new matches every day still
 * hears about each saved search once a week.
 *
 * Fire-and-forget, like every other emitter here: a board render must never
 * fail because a notification could not be written.
 */
export async function emitSavedSearchMatchNotification(input: {
  readonly recipientProfileId: string;
  readonly savedSearchId: string;
  readonly todayIso: string;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    await deliver(admin, {
      recipientProfileId: input.recipientProfileId,
      eventType: "saved_search_match",
      entityType: "saved_search",
      entityId: savedSearchMatchEntityId(input.savedSearchId, input.todayIso),
      metadata: { savedSearchId: input.savedSearchId },
    });
  } catch {
    // Never surfaced to the reader — the board they are looking at is the
    // answer; the notification is a convenience on top of it.
    undelivered("saved_search_emit_failed");
  }
}

/**
 * Universal invitation / referral network v1: somebody accepted an
 * invitation this person created. The recipient is resolved from the accept
 * RPC's own return (`inviter_profile_id`) — no admin table read, because
 * service_role holds no grant on `invitations` in production. Self-acceptance
 * (an inviter opening their own link) is not a fact worth a bell. An
 * external-source referral has no inviter and emits nothing here. Awaited by
 * the write path that calls it, like every sibling emitter.
 */
export async function emitInvitationAcceptedNotification(input: {
  readonly inviterProfileId: string | null;
  readonly acceptedByProfileId: string;
  readonly invitationId: string;
}): Promise<void> {
  if (!input.inviterProfileId || input.inviterProfileId === input.acceptedByProfileId) {
    return;
  }
  try {
    const admin = createAdminClient();
    await deliver(admin, {
      recipientProfileId: input.inviterProfileId,
      eventType: "invitation_accepted",
      entityType: "invitation",
      entityId: input.invitationId,
    });
  } catch {
    undelivered("invitation_accepted_emit_failed");
  }
}

/**
 * MESSAGE RECEIVED (v10) - somebody wrote in a thread the recipient is in.
 *
 * RECIPIENT: every OTHER participant, never the author - you do not need a
 * bell for your own sentence. The participant ids are read by the SEND PATH
 * under the author's own session (`conversation_participants_select` admits
 * co-participants); service_role holds no grant on that table or on
 * `profiles`, so this emitter never reads them (see the header).
 *
 * COALESCING: one row per recipient per thread per window
 * (`messageReceivedEntityId`) - a ten-message burst is one bell, the next
 * window's message is a new one. METADATA: the thread's opaque id as a link
 * target, nothing else. The text, the author's name and the attachments never
 * reach the event.
 */
export interface MessageReceivedNotificationFacts {
  readonly conversationId: string;
  /** auth.uid() of the sender - never notified about their own message. */
  readonly authorProfileId: string;
  /** All participant profile ids as read under the sender's session (the
   *  sender may be included; it is filtered here). */
  readonly participantProfileIds: readonly string[];
  /** SEND-TIME eligibility (P0 chat privacy, owner 2026-11-11): asked again
   *  right before EACH channel (bell insert, e-mail, push) for each
   *  recipient, so a removal that lands between the participant read and the
   *  delivery stops the remaining channels. Read by the send path under the
   *  author's session (service_role holds no grant on the participant table).
   *  Must answer false when it cannot tell. Absent = no re-check. */
  readonly isStillParticipant?: (profileId: string) => Promise<boolean>;
  /** Clock seam - epoch ms; defaults to now. */
  readonly nowMs?: number;
}

export async function emitMessageReceivedNotifications(
  facts: MessageReceivedNotificationFacts,
): Promise<NotificationEmitResult> {
  try {
    if (facts.participantProfileIds.length === 0) {
      return undeliveredResult("message_received", "recipient_unresolved");
    }
    const recipients = [
      ...new Set(
        facts.participantProfileIds.filter(
          (id) => id && id !== facts.authorProfileId,
        ),
      ),
    ];
    // APPROVED silence: the author is the only participant.
    if (recipients.length === 0) return { delivered: false, reason: "self_action" };

    const admin = createAdminClient();
    const entityId = messageReceivedEntityId(
      facts.conversationId,
      facts.nowMs ?? Date.now(),
    );
    const results: NotificationEmitResult[] = [];
    for (const recipient of recipients) {
      const recheck = facts.isStillParticipant;
      const d = await deliverDetailed(
        admin,
        {
          recipientProfileId: recipient,
          eventType: "message_received",
          entityType: "conversation",
          entityId,
          metadata: { conversationId: facts.conversationId },
        },
        recheck ? { isEligible: () => recheck(recipient) } : undefined,
      );
      results.push(resultFromOutcome(d.outcome, d.email?.kind ?? null));
    }
    return combineResults(results, "message_received");
  } catch (err) {
    return undeliveredResult(
      "message_received",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/**
 * JOURNAL REVIEW DECIDED (v10) - a manager confirmed / rejected / asked for
 * changes on a worker's journal entry.
 *
 * RECIPIENT: the WORKER whose entry it is (workers.profile_id through the
 * granted `workers` read) - the offline party who otherwise learns the
 * outcome only by opening the journal. Never the reviewer: a manager
 * reviewing their own entry is not told about their own tap. The reviewer's
 * NOTE is free text and never reaches the event; metadata carries the
 * decision and the journal record's opaque link target.
 */
export interface JournalReviewNotificationFacts {
  readonly entryId: string;
  /** `journal_entries.worker_id`, read by the review path under the reviewer's session. */
  readonly workerId: string | null;
  /** auth.uid() of the reviewer. */
  readonly actorProfileId: string;
  readonly decision: JournalReviewDecision;
}

export async function emitJournalReviewDecisionNotification(
  facts: JournalReviewNotificationFacts,
): Promise<NotificationEmitResult> {
  try {
    if (!facts.workerId) {
      return undeliveredResult("journal_review_decided", "recipient_unresolved");
    }
    const admin = createAdminClient();
    const recipient = await workerProfileId(admin, facts.workerId);
    if (!recipient) {
      return undeliveredResult("journal_review_decided", "recipient_unresolved");
    }
    // APPROVED silence: reviewing your own entry needs no telling.
    if (recipient === facts.actorProfileId) {
      return { delivered: false, reason: "self_action" };
    }
    const d = await deliverDetailed(admin, {
      recipientProfileId: recipient,
      eventType: "journal_review_decided",
      entityType: "journal_entry",
      entityId: journalReviewEntityId(facts.entryId, facts.decision),
      metadata: { decision: facts.decision, journalEntryId: facts.entryId },
    });
    return resultFromOutcome(d.outcome, d.email?.kind ?? null);
  } catch (err) {
    return undeliveredResult(
      "journal_review_decided",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/**
 * HISTORY LINK OFFERED (v11) - an organization offered to connect one of its
 * roster records (`organization_people`, the person its recorded work
 * history is about) to the recipient's account.
 *
 * RECIPIENT: the profile the offer names - the only person who may accept or
 * refuse it. Never the manager who made the offer (offering a link to your
 * own account needs no telling). The event carries no name, no hours, no
 * organization: only that a decision waits on the profile page, where the
 * offer itself is read under the recipient's own RLS.
 */
export interface HistoryLinkOfferFacts {
  /** `organization_people.id` - the offered roster record. */
  readonly personId: string;
  /** The account the offer names. */
  readonly profileId: string;
  /** auth.uid() of the manager who made the offer. */
  readonly actorProfileId: string;
}

export async function emitHistoryLinkOfferedNotification(
  facts: HistoryLinkOfferFacts,
): Promise<NotificationEmitResult> {
  try {
    if (facts.profileId === facts.actorProfileId) {
      return { delivered: false, reason: "self_action" };
    }
    const admin = createAdminClient();
    const d = await deliverDetailed(admin, {
      recipientProfileId: facts.profileId,
      eventType: "history_link_offered",
      entityType: "organization_person",
      entityId: facts.personId,
    });
    return resultFromOutcome(d.outcome, d.email?.kind ?? null);
  } catch (err) {
    return undeliveredResult(
      "history_link_offered",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/**
 * HISTORY LINK ENDED / WITHDRAWN (owner decision 2026-12-09 #1): when a link
 * between an organization's roster record and a person ends, the other side
 * is told.
 *
 *  - ENDED: the organization withdrew an offer, or a link the person never
 *    confirmed. RECIPIENT: the person the row named. Never the acting manager.
 *  - WITHDRAWN: the person withdrew a link they had confirmed. RECIPIENTS: the
 *    organization's active managers (the roles `manages_organization` reads),
 *    never the person who acted.
 *
 * Neither carries a name, hours or a reason: only that a link ended, and a
 * door to where it is seen under the recipient's own access.
 */
export interface HistoryLinkEndedFacts {
  /** `organization_people.id` - the roster record. */
  readonly personId: string;
  /** The person the row named. */
  readonly profileId: string;
  /** auth.uid() of the manager who ended it. */
  readonly actorProfileId: string;
  readonly organizationId: string | null;
}

export async function emitHistoryLinkEndedNotification(
  facts: HistoryLinkEndedFacts,
): Promise<NotificationEmitResult> {
  try {
    if (facts.profileId === facts.actorProfileId) {
      return { delivered: false, reason: "self_action" };
    }
    const admin = createAdminClient();
    const d = await deliverDetailed(admin, {
      recipientProfileId: facts.profileId,
      eventType: "history_link_ended",
      entityType: "organization_person",
      entityId: facts.personId,
    });
    return resultFromOutcome(d.outcome, d.email?.kind ?? null);
  } catch (err) {
    return undeliveredResult(
      "history_link_ended",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

export interface HistoryLinkWithdrawnFacts {
  /** `organization_people.id` - the roster record. */
  readonly personId: string;
  readonly organizationId: string;
  /** auth.uid() of the person who withdrew. */
  readonly actorProfileId: string;
}

/** The membership roles `manages_organization` accepts. */
const ORGANIZATION_MANAGER_ROLES = ["owner", "admin", "manager", "external_manager"] as const;

export async function emitHistoryLinkWithdrawnNotification(
  facts: HistoryLinkWithdrawnFacts,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: members } = await asWorkflowClient(admin)
      .from("company_memberships")
      .select("profile_id")
      .eq("organization_id", facts.organizationId)
      .eq("status", "active")
      .in("role", [...ORGANIZATION_MANAGER_ROLES]);
    const recipients = new Set<string>();
    for (const raw of (members ?? []) as { profile_id?: string }[]) {
      if (raw.profile_id && raw.profile_id !== facts.actorProfileId) recipients.add(raw.profile_id);
    }
    if (recipients.size === 0) {
      notDelivered("history_link_withdrawn", "recipient_unresolved");
      return;
    }
    for (const recipientProfileId of recipients) {
      await deliver(admin, {
        recipientProfileId,
        eventType: "history_link_withdrawn",
        entityType: "organization_person",
        entityId: facts.personId,
        metadata: { organizationId: facts.organizationId },
      });
    }
  } catch (err) {
    notDelivered(
      "history_link_withdrawn",
      "threw",
      err instanceof Error ? err.message.slice(0, 200) : undefined,
    );
  }
}

/* ═════════════════════════════════════════════════════════════════════════
 * JOB ALERTS (stream N, 2026-10-01) — a REAL active job that fits what the
 * worker said they want reaches them in the bell, once.
 *
 * ONE chain, two entrances, ONE pure judgement (lib/opportunities/
 * job-alert-model.ts, which applies the match engine's own profession /
 * country / pay rules) and ONE canonical read (searchPublicVacancies):
 *
 *   read-time  — the worker's own dashboard render (below): their OWN session
 *                supplies profession + countries + salary under RLS, so it
 *                needs no privilege beyond the emit grant production holds.
 *   sweep      — `emitJobAlertNotificationsForCron`: reaches workers who have
 *                not logged in. Needs service_role SELECT on worker_professions
 *                + professions (RED grant, separate PR); until then it reports
 *                `unavailable` and the read-time path carries the feature.
 *
 * CONSENT is the existing rule, unchanged: `deliver` honours a stored in-app
 * opt-out for `job_alert`; e-mail goes out ONLY with an explicit
 * (job_alert, email, enabled) row, through the existing dispatcher.
 * EXACTLY ONCE: entity id = hash(ad id + content hash); the store's UNIQUE
 * (recipient, dedupe_key) refuses the second send of an unchanged job.
 * ═════════════════════════════════════════════════════════════════════════ */

import {
  jobAlertEntityId,
  jobAlertFacts,
  missingJobAlertCriteria,
  type JobAlertCriteria,
} from "@/lib/opportunities/job-alert-model";
import {
  loadJobAlertVacancies,
  pairReaderFor,
  type JobAlertPairReader,
} from "@/lib/opportunities/job-alert-candidates";
import type { StoredPublicVacancyV1 } from "@/lib/vacancy-store/vacancy-read";
import { claimJobAlertEvaluation } from "./job-alert-throttle";

export interface JobAlertRunCounts {
  written: number;
  duplicates: number;
  suppressed: number;
  failures: number;
}

/** Deliver the selected ads to one person. Counts only. */
async function announceJobs(
  admin: AdminClient,
  recipientProfileId: string,
  vacancies: readonly StoredPublicVacancyV1[],
): Promise<JobAlertRunCounts | "blocked"> {
  const counts: JobAlertRunCounts = {
    written: 0,
    duplicates: 0,
    suppressed: 0,
    failures: 0,
  };
  for (const v of vacancies) {
    const facts = jobAlertFacts(v);
    if (!facts || !v.storeId) continue;
    const outcome = await deliver(admin, {
      recipientProfileId,
      eventType: "job_alert",
      entityType: "public_vacancy",
      entityId: jobAlertEntityId(v.storeId, v.contentHash),
      metadata: {
        title: facts.title,
        ...(facts.country ? { country: facts.country } : {}),
        ...(facts.salary ? { salary: facts.salary } : {}),
        vacancyId: facts.vacancyId,
      },
    });
    if (outcome === "written") counts.written += 1;
    else if (outcome === "duplicate") counts.duplicates += 1;
    else if (outcome === "suppressed_preference") {
      counts.suppressed += 1;
      break; // opted out of the type: every further ad is suppressed too
    } else if (outcome === "unexpected_error") counts.failures += 1;
    else if (outcome === "feature_unavailable" || outcome === "write_blocked") {
      return "blocked";
    }
  }
  return counts;
}


/**
 * Read-time entrance — fired from the worker's own dashboard render, detached
 * like the weekly digest (an insert killed by the serverless freeze self-heals
 * on the next visit: same deterministic ids).
 */
export function maybeEmitJobAlertsInBackground(): void {
  void (async () => {
    try {
      if (isNotificationStoreWriteBlocked()) return;
      const supabase = await createServerClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      // Best-effort throttle (job-alert-throttle.ts); a work-card save resets it.
      if (!claimJobAlertEvaluation(user.id)) return;

      const ctx = await buildOwnWorkerContext(supabase, user.id);
      if (!ctx) return;
      const criteria: JobAlertCriteria = {
        professionSlugs: ctx.subject.professionSlugs?.length
          ? [...ctx.subject.professionSlugs]
          : ctx.subject.professionSlug
            ? [ctx.subject.professionSlug]
            : [],
        preferredCountries: [...(ctx.subject.preferredCountries ?? [])],
        salaryMinEur: ctx.subject.salaryMinEur ?? null,
      };
      if (missingJobAlertCriteria(criteria).length > 0) return;

      const nowIso = new Date().toISOString();
      const vacancies = await loadJobAlertVacancies(
        pairReaderFor(supabase, nowIso),
        criteria,
        nowIso,
      );
      if (vacancies.length === 0) return;
      await announceJobs(createAdminClient(), user.id, vacancies);
    } catch {
      // Observability only — never the page. The next visit tries again.
    }
  })();
}

export type JobAlertCronResult =
  | ({ readonly kind: "ran"; readonly candidates: number } & JobAlertRunCounts)
  | { readonly kind: "unavailable"; readonly reason: string };

/** Workers a single sweep considers. */
const JOB_ALERT_CRON_WORKER_LIMIT = 2000;

/**
 * Sweep entrance — service role. Reads ONLY: workers (profile, preferred
 * countries, salary), their catalogue professions, public ads. Returns counts,
 * never ids or people. `unavailable` (with a reason code) when a read is
 * refused — e.g. 42501 until the owner applies the SELECT grant — so a missing
 * grant is a named state, not silence.
 */
export async function emitJobAlertNotificationsForCron(): Promise<JobAlertCronResult> {
  try {
    const admin = createAdminClient();
    const nowIso = new Date().toISOString();

    const wres = await admin
      .from("workers")
      .select("id, profile_id, preferred_countries, salary_min_eur")
      .not("profile_id", "is", null)
      .not("preferred_countries", "eq", "{}")
      .limit(JOB_ALERT_CRON_WORKER_LIMIT);
    if (wres.error) {
      return { kind: "unavailable", reason: `workers_${wres.error.code ?? "read"}` };
    }
    const workers = (wres.data ?? []) as {
      id: string;
      profile_id: string;
      preferred_countries: string[] | null;
      salary_min_eur: number | string | null;
    }[];

    const professionsByWorker = new Map<string, string[]>();
    for (let i = 0; i < workers.length; i += 100) {
      const ids = workers.slice(i, i + 100).map((w) => w.id);
      const pres = await admin
        .from("worker_professions")
        .select("worker_id, professions ( slug )")
        .in("worker_id", ids);
      if (pres.error) {
        return {
          kind: "unavailable",
          reason: `worker_professions_${pres.error.code ?? "read"}`,
        };
      }
      for (const r of (pres.data ?? []) as unknown as {
        worker_id: string;
        professions: { slug?: string | null } | { slug?: string | null }[] | null;
      }[]) {
        const p = Array.isArray(r.professions) ? r.professions[0] : r.professions;
        const slug = p?.slug?.trim();
        if (!slug) continue;
        const list = professionsByWorker.get(r.worker_id) ?? [];
        if (!list.includes(slug)) list.push(slug);
        professionsByWorker.set(r.worker_id, list);
      }
    }

    // One canonical read per distinct (country, profession) across ALL workers.
    const cache = new Map<string, Promise<readonly StoredPublicVacancyV1[]>>();
    const base = pairReaderFor(admin, nowIso);
    const read: JobAlertPairReader = (country, professionSlug) => {
      const key = `${country}:${professionSlug}`;
      let hit = cache.get(key);
      if (!hit) {
        hit = base(country, professionSlug);
        cache.set(key, hit);
      }
      return hit;
    };

    const total: JobAlertRunCounts = { written: 0, duplicates: 0, suppressed: 0, failures: 0 };
    let candidates = 0;
    for (const w of workers) {
      const criteria: JobAlertCriteria = {
        professionSlugs: professionsByWorker.get(w.id) ?? [],
        preferredCountries: w.preferred_countries ?? [],
        salaryMinEur:
          w.salary_min_eur === null || w.salary_min_eur === undefined
            ? null
            : Number(w.salary_min_eur),
      };
      if (missingJobAlertCriteria(criteria).length > 0) continue;
      candidates += 1;
      const vacancies = await loadJobAlertVacancies(read, criteria, nowIso);
      if (vacancies.length === 0) continue;
      const res = await announceJobs(admin, w.profile_id, vacancies);
      if (res === "blocked") return { kind: "unavailable", reason: "store_blocked" };
      total.written += res.written;
      total.duplicates += res.duplicates;
      total.suppressed += res.suppressed;
      total.failures += res.failures;
    }
    return { kind: "ran", candidates, ...total };
  } catch {
    return { kind: "unavailable", reason: "thrown" };
  }
}

/* ═════════════════════════════════════════════════════════════════════════
 * B2B OFFERS (v12, 20261111230000) - a team (brigade) offered itself to a
 * company need, or an agency proposed a candidate for it. Both directions
 * were silent: the demand owner found offers only by opening scouting, and
 * the supplier never learned the answer (Swedish employer audit, N-1/N-2).
 *
 * THE RECIPIENT IS A FACT THE WRITE PATH HANDS IN, resolved under the
 * CALLER's own session from the offer's own rows - never from request input,
 * never with the admin client, with ONE exception, the answered candidate
 * offer below. service_role holds no grant on customer_requests or
 * team_demand_offers (the 2026-09-17 demand-interest lesson), and none is added:
 *   - candidate offer received: the agency reads its offer row's request and
 *     that request's owner through the share policy it already holds
 *     (customer_requests_select_agency_share);
 *   - candidate offer answered: the write path hands in no recipient.
 *     `emitCandidateOfferAnsweredNotification` resolves the proposer itself:
 *     20261210121000 closes the offer's `created_by` to signed-in users and
 *     grants service_role four columns of the row (id, created_by, decided_by,
 *     decided_at). Before that migration the caller's session is the one that
 *     answers. Never read `created_by` in a write path: after it, that read fails;
 *   - team offer, both directions: the counterpart comes from the gated
 *     SECURITY DEFINER `team_offer_counterpart_v1`, a separate owner-gated
 *     migration. Until it exists the recipient is unresolved and nothing is
 *     sent - named, never guessed.
 *
 * ONE recipient, the person the offer is addressed to or came from - never an
 * organization-wide fan-out. Idempotent: the entity is the OFFER, so a retried
 * write re-emits the same (type, offer) key and the store's UNIQUE
 * (recipient, dedupe_key) turns it into a no-op. The row carries no name, no
 * contact, no CV field: the received event carries only the need's opaque
 * id (its link target), the answer only `decision`.
 *
 * Inert until the v12 constraint is applied: the insert fails its CHECK and
 * the result says so, the v2..v11 precedent.
 * ═════════════════════════════════════════════════════════════════════════ */
export type OfferNotificationKind = "team" | "candidate";

const OFFER_RECEIVED = {
  team: { eventType: "team_offer_received", entityType: "team_demand_offer" },
  candidate: { eventType: "candidate_offer_received", entityType: "agency_candidate_offer" },
} as const;
const OFFER_ANSWERED = {
  team: { eventType: "team_offer_answered", entityType: "team_demand_offer_response" },
  candidate: { eventType: "candidate_offer_answered", entityType: "agency_candidate_offer_response" },
} as const;

export interface OfferNotificationFacts {
  readonly kind: OfferNotificationKind;
  /** The offer row's id - the entity, and so the dedupe key. */
  readonly offerId: string;
  /** Resolved as described above, never taken from request input.
   *  Null = unresolved: nothing is sent and the miss is named. */
  readonly recipientProfileId: string | null;
  /** auth.uid() of the person who made the offer or answered it. */
  readonly actorProfileId: string;
  /** The RECIPIENT's organization (the need's organization for a received
   *  offer, the offering team for an answer), when the write path could read
   *  it. The link then names that workspace (`?org=`); null keeps today's
   *  unbound link. Validated as a uuid by the metadata sanitizer. */
  readonly organizationId?: string | null;
}

export interface OfferAnsweredFacts extends OfferNotificationFacts {
  readonly decision: "accepted" | "declined";
}

async function deliverOfferEvent(
  eventType: NotificationEventType,
  entityType: NotificationEntityType,
  facts: OfferNotificationFacts,
  metadata?: NotificationEventMetadata,
  dedupeDetail?: string,
): Promise<NotificationEmitResult> {
  if (!facts.recipientProfileId) return undeliveredResult(eventType, "recipient_unresolved");
  if (facts.recipientProfileId === facts.actorProfileId) return { delivered: false, reason: "self_action" };
  if (facts.organizationId) metadata = { ...(metadata ?? {}), organizationId: facts.organizationId };
  try {
    const admin = createAdminClient();
    return resultFromOutcome(
      await deliver(admin, {
        recipientProfileId: facts.recipientProfileId,
        eventType,
        entityType,
        entityId: facts.offerId,
        ...(metadata ? { metadata } : {}),
        ...(dedupeDetail ? { dedupeDetail } : {}),
      }),
    );
  } catch (err) {
    return undeliveredResult(eventType, "threw", err instanceof Error ? err.message.slice(0, 200) : undefined);
  }
}

/** A NEW offer reached the demand owner. The only metadata is the need's id,
 *  so the bell opens scouting on that need; the offer itself is read there,
 *  under the owner's own RLS. */
export async function emitOfferReceivedNotification(
  facts: OfferNotificationFacts & { readonly requestId: string | null },
): Promise<NotificationEmitResult> {
  const { eventType, entityType } = OFFER_RECEIVED[facts.kind];
  return deliverOfferEvent(eventType, entityType, facts, facts.requestId ? { requestId: facts.requestId } : undefined);
}

/**
 * A live team / company offer CHANGED: new terms, a confirmation, agreed
 * terms, a withdrawal. The stored type is the existing one that opens the
 * recipient's own side of the offer (client = received, supplier = answered);
 * `decision` names the change, and each terms version is its own fact.
 */
export async function emitTeamOfferChangeNotification(facts: {
  readonly offerId: string;
  readonly to: "client" | "supplier";
  readonly change: TeamOfferChange;
  readonly version: number | null;
  /** Set when the same change can truly recur on one version. */
  readonly occurrence?: string;
  readonly requestId: string | null;
  readonly recipientProfileId: string | null;
  readonly actorProfileId: string;
}): Promise<NotificationEmitResult> {
  const { eventType, entityType } = facts.to === "client" ? OFFER_RECEIVED.team : OFFER_ANSWERED.team;
  return deliverOfferEvent(
    eventType,
    entityType,
    { kind: "team", offerId: facts.offerId, recipientProfileId: facts.recipientProfileId, actorProfileId: facts.actorProfileId },
    { decision: facts.change, ...(facts.to === "client" && facts.requestId ? { requestId: facts.requestId } : {}) },
    [facts.change, facts.version, facts.occurrence].filter((x) => x !== null && x !== undefined).join("-"),
  );
}

/** The company answered; the one who offered hears which answer. */
export async function emitOfferAnsweredNotification(
  facts: OfferAnsweredFacts,
): Promise<NotificationEmitResult> {
  const { eventType, entityType } = OFFER_ANSWERED[facts.kind];
  return deliverOfferEvent(eventType, entityType, facts, { decision: facts.decision });
}

/**
 * The client answered an agency's candidate offer; the agency person who
 * proposed it hears which answer. Since 20261210121000 signed-in callers
 * cannot read `agency_candidate_offers.created_by` (the client sees only its
 * own agency, owner principle 2026-11-19), so the proposer is resolved HERE,
 * from the offer row itself, by the service role this module already holds.
 * It is read only for the person who RECORDED the decision (`decided_by` =
 * the actor, `decided_at` set), so it answers nothing for anyone else; the id
 * never leaves the server. Unresolved: nothing is sent and the miss is named.
 */
export async function emitCandidateOfferAnsweredNotification(facts: {
  readonly offerId: string;
  readonly actorProfileId: string;
  readonly decision: "accepted" | "declined";
  /** The decider's own session. Until 20261210121000 the service role has no
   *  read of this table and the session still has the column; after it, the
   *  other way round. Exactly one of the two answers. */
  readonly session?: unknown;
}): Promise<NotificationEmitResult> {
  let recipientProfileId: string | null = null;
  const proposerBy = (client: unknown) =>
    asAnyClient(client as ReturnType<typeof createAdminClient>)
      .from("agency_candidate_offers")
      .select("created_by")
      .eq("id", facts.offerId)
      .eq("decided_by", facts.actorProfileId)
      .not("decided_at", "is", null)
      .maybeSingle();
  try {
    let read = await proposerBy(createAdminClient());
    if (read.error && facts.session) read = await proposerBy(facts.session);
    recipientProfileId = (read.data as { created_by?: string | null } | null)?.created_by ?? null;
  } catch {
    recipientProfileId = null;
  }
  return emitOfferAnsweredNotification({
    kind: "candidate",
    offerId: facts.offerId,
    actorProfileId: facts.actorProfileId,
    decision: facts.decision,
    recipientProfileId,
  });
}
