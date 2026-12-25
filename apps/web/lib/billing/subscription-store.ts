import "server-only";

import { BILLING_OBLIGATION_STATES, isOrganizationBillingObligation, type OrganizationPlanRow } from "@/lib/billing/plan-change-core";
import { PAID_ORGANIZATION_PLAN_KEYS } from "@/lib/billing/plans";
import { completeBillingHistory } from "@/lib/billing/billing-history";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  decideSubscriptionTransition,
  type PaymentStatus,
  type SubStatus,
  type SubscriptionUpsert,
} from "@/lib/billing/webhook-core";
import type { BillingScope } from "@/lib/billing/checkout-operations-core";
import { isOneTimePurchaseId } from "@/lib/billing/purchase-kind-core";

/**
 * Subscription store (Stripe sprint PR4) — the SERVER-only write path for the
 * webhook, using the service-role client. Degrades honestly to "needs-migration"
 * until the PR2 billing tables are applied (42P01). Never throws into the
 * webhook route; returns a status so the route can record + respond cleanly.
 *
 * Billing safety v1 (2026-09-05) adds, on the SAME state machine:
 *   - ORDERING: every write consults `decideSubscriptionTransition` against the
 *     row's `last_event_created_at`; an older event is refused ("stale-event"),
 *     a terminal row is never revived, and a checkout.session.completed LINK
 *     event never regresses a status a real subscription event already set;
 *   - EVIDENCE: `last_event_id` / `last_event_created_at` and the billed
 *     price (`provider_price_id` / `unit_amount_cents` / `currency`) are
 *     persisted with the row; when the safety columns are not applied yet
 *     (42703) the write is retried WITHOUT them — ordering protection is a
 *     safety layer, never a reason to lose a signed event;
 *   - ADMISSION READS: `findScopedSubscription` (per billing subject + plan)
 *     and the ONE self-healing write `applyProviderReconciledStatus`, which
 *     may only copy a DEAD provider status onto a row — it can remove a
 *     phantom entitlement, never grant one.
 */

const RELATION_ABSENT = "42P01";
const UNIQUE_VIOLATION = "23505";
const UNDEFINED_COLUMN = "42703";
/** Postgres: function absent; PostgREST: function not in its schema cache. */
const UNDEFINED_FUNCTION = "42883";
const FUNCTION_NOT_IN_SCHEMA_CACHE = "PGRST202";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function admin(): any {
  return createAdminClient();
}

export type StoreResult =
  | "ok"
  | "duplicate"
  | "needs-migration"
  | "error"
  /** Refused: the caller's (owner, plan) row tracks a DIFFERENT live provider
   *  subscription. Overwriting it would orphan a paid subscription (it keeps
   *  billing in Stripe with no row here). The event stays unprocessed and the
   *  reason lands in the webhook event's error column — an operator decision,
   *  not a silent replace. */
  | "conflict-live-subscription"
  /** Skipped on purpose: the event is OLDER than the one that last moved the
   *  row, or the row is terminal. The event is acknowledged (processed) — a
   *  replay must not re-apply it either. */
  | "stale-event";

/** Subscription states that no longer bill and may be superseded in place. */
const DEAD_STATUSES = new Set(["cancelled", "expired"]);

/**
 * Result of recording an incoming event. A duplicate is split by whether the
 * FIRST delivery finished processing: a `duplicate-processed` replay is safely
 * acknowledged without reprocessing, while a `duplicate-unprocessed` retry
 * (Stripe redelivering after our non-2xx) MUST be reprocessed — otherwise a
 * transient processing failure would poison the event id forever.
 */
export type RecordEventResult =
  | "ok"
  | "duplicate-processed"
  | "duplicate-unprocessed"
  | "needs-migration"
  | "error";

function isoFromUnixSeconds(v: number | null | undefined): string | null {
  return typeof v === "number" && Number.isFinite(v) ? new Date(v * 1000).toISOString() : null;
}

/** Idempotent record of a webhook event (unique provider+event_id). */
export async function recordWebhookEvent(input: {
  provider?: string;
  eventId: string;
  eventType: string;
  testMode: boolean;
  payload: Record<string, unknown>;
  /** Stripe `created` (unix seconds) — ordering evidence; optional for legacy callers. */
  eventCreated?: number | null;
}): Promise<RecordEventResult> {
  const provider = input.provider ?? "stripe";
  const base = {
    provider,
    event_id: input.eventId,
    event_type: input.eventType,
    test_mode: input.testMode,
    payload: input.payload,
  };
  const createdAt = isoFromUnixSeconds(input.eventCreated);
  let { error } = await admin()
    .from("payment_webhook_events")
    .insert(createdAt ? { ...base, event_created_at: createdAt } : base);
  if (error?.code === UNDEFINED_COLUMN && createdAt) {
    // Safety column not applied yet — the idempotency record must still land.
    ({ error } = await admin().from("payment_webhook_events").insert(base));
  }
  if (!error) return "ok";
  if (error.code === RELATION_ABSENT) return "needs-migration";
  if (error.code !== UNIQUE_VIOLATION) return "error";

  // Duplicate: only short-circuit if the first delivery actually finished.
  const { data: existing, error: selErr } = await admin()
    .from("payment_webhook_events")
    .select("processed")
    .eq("provider", provider)
    .eq("event_id", input.eventId)
    .maybeSingle();
  if (selErr || !existing) return "error";
  return existing.processed === true ? "duplicate-processed" : "duplicate-unprocessed";
}

/** One recorded event: null = none, undefined = could not be read. */
export async function readWebhookEvent(
  eventId: string,
): Promise<{ readonly processed: boolean; readonly payload: Record<string, unknown> } | null | undefined> {
  try {
    const { data, error } = await admin()
      .from("payment_webhook_events")
      .select("processed, payload")
      .eq("provider", "stripe")
      .eq("event_id", eventId)
      .maybeSingle();
    if (error) return undefined;
    return data ? { processed: data.processed === true, payload: data.payload ?? {} } : null;
  } catch {
    return undefined;
  }
}

/** Replace the payload of one recorded event. false = it was not written. */
export async function writeWebhookPayload(eventId: string, payload: Record<string, unknown>): Promise<boolean> {
  try {
    const { data, error } = await admin()
      .from("payment_webhook_events")
      .update({ payload })
      .eq("provider", "stripe")
      .eq("event_id", eventId)
      .select("event_id");
    return !error && Array.isArray(data) && data.length === 1;
  } catch {
    return false;
  }
}

/** Mark an event fully processed (call ONLY after successful processing). */
export async function markWebhookProcessed(eventId: string): Promise<void> {
  await admin()
    .from("payment_webhook_events")
    .update({ processed: true, processed_at: new Date().toISOString(), error: null })
    .eq("event_id", eventId);
}

/**
 * Record a processing failure WITHOUT closing the idempotency record:
 * `processed` stays false so a Stripe retry of this event id is reprocessed
 * (`duplicate-unprocessed`) instead of being skipped forever.
 */
export async function markWebhookFailed(eventId: string, err: string): Promise<void> {
  await admin()
    .from("payment_webhook_events")
    .update({ processed: false, error: err })
    .eq("event_id", eventId);
}

/**
 * S1 (review of #4056): keep the processed record but put a REVIEW note in its
 * `error` column — an operator must decide a refund. Called only AFTER
 * `markWebhookProcessed` (which clears the column).
 */
export async function markWebhookReview(eventId: string, note: string): Promise<void> {
  await admin()
    .from("payment_webhook_events")
    .update({ error: note.slice(0, 500) })
    .eq("event_id", eventId)
    .eq("processed", true);
}

/** Statuses that bill (or will): a second one of these is a double charge. */
const LIVE_BILLING_STATUSES = ["trialing", "active", "past_due"] as const;

/**
 * S1 (review of #4056) — does the organization ALREADY hold another live paid
 * organization subscription besides `providerSubscriptionId`? Read-only.
 * Placeholder rows (manual_ overrides, pilotpass_ passes) are not payments.
 */
export async function findOtherLivePaidOrganizationSubscription(input: {
  organizationId: string;
  providerSubscriptionId: string;
  planKeys: readonly string[];
  testMode: boolean;
}): Promise<{ kind: "none" } | { kind: "found"; providerSubscriptionId: string; planKey: string } | { kind: "error" }> {
  const { data, error } = await admin()
    .from("billing_subscriptions")
    .select("provider_subscription_id, plan_key, status")
    .eq("provider", "stripe")
    .eq("organization_id", input.organizationId)
    .eq("test_mode", input.testMode)
    .in("plan_key", [...input.planKeys])
    .in("status", [...LIVE_BILLING_STATUSES]);
  if (error) return { kind: "error" };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of (data ?? []) as any[]) {
    const id = typeof r.provider_subscription_id === "string" ? r.provider_subscription_id : "";
    if (!id || id === input.providerSubscriptionId) continue;
    if (id.startsWith("manual_") || id.startsWith("pilotpass_")) continue;
    return { kind: "found", providerSubscriptionId: id, planKey: String(r.plan_key) };
  }
  return { kind: "none" };
}

// ─── Billing safety v1 helpers ──────────────────────────────────────────────

/** The ordering + amount evidence columns an upsert carries (when known). */
function safetyColumnsFor(u: SubscriptionUpsert): Record<string, unknown> {
  const cols: Record<string, unknown> = {};
  const created = isoFromUnixSeconds(u.eventCreated);
  // A LINK knows no state, so it never stamps the ordering: its timestamp is
  // usually NEWER than the subscription event that carries the payment, and
  // that event would then be skipped as stale (paid, but left on FREE).
  if (created && u.transitionKind !== "link") {
    cols.last_event_created_at = created;
    cols.last_event_id = u.eventId ?? null;
  }
  if (u.providerPriceId) {
    cols.provider_price_id = u.providerPriceId;
    cols.unit_amount_cents = u.unitAmountCents ?? null;
    cols.currency = u.currency ?? null;
  } else if (typeof u.unitAmountCents === "number") {
    // A one-time payment (the pilot pass) has an amount and NO saved price:
    // the amount evidence must not depend on a price id (2026-10-23: the paid
    // 1 EUR pass was stored with an empty amount).
    cols.unit_amount_cents = u.unitAmountCents;
    cols.currency = u.currency ?? null;
  }
  return cols;
}

/** The one-time columns a write carries (empty for every recurring row). */
function oneTimeColumnsFor(u: SubscriptionUpsert): Record<string, unknown> {
  if (u.kind !== "one_time") return {};
  return {
    kind: "one_time",
    provider_checkout_session_id: u.providerCheckoutSessionId ?? null,
    provider_payment_intent_id: u.providerPaymentIntentId ?? null,
  };
}

interface ExistingRow {
  id: string;
  owner_id: string | null;
  plan_key: string | null;
  provider_customer_id: string | null;
  status: string;
  last_event_created_at: string | null;
}

/**
 * Read the row for a provider subscription id. Selects the safety column when
 * present; falls back to the legacy shape (42703) so ordering simply degrades
 * to "always apply" until the migration lands.
 */
async function readExisting(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  providerSubscriptionId: string,
): Promise<{ row: ExistingRow | null; safetyAvailable: boolean; error: { code?: string } | null }> {
  const { data, error } = await sb
    .from("billing_subscriptions")
    .select("id, owner_id, plan_key, provider_customer_id, status, last_event_created_at")
    .eq("provider", "stripe")
    .eq("provider_subscription_id", providerSubscriptionId)
    .maybeSingle();
  if (!error) return { row: (data as ExistingRow | null) ?? null, safetyAvailable: true, error: null };
  if (error.code !== UNDEFINED_COLUMN) return { row: null, safetyAvailable: true, error };
  const legacy = await sb
    .from("billing_subscriptions")
    .select("id, owner_id, plan_key, provider_customer_id, status")
    .eq("provider", "stripe")
    .eq("provider_subscription_id", providerSubscriptionId)
    .maybeSingle();
  if (legacy.error) return { row: null, safetyAvailable: false, error: legacy.error };
  const row = legacy.data ? ({ ...(legacy.data as Omit<ExistingRow, "last_event_created_at">), last_event_created_at: null } as ExistingRow) : null;
  return { row, safetyAvailable: false, error: null };
}

/**
 * READ-ONLY peek at the local row for a provider subscription id — recovery
 * uses it to tell "applied" from "nothing to do" and "already current".
 * Never writes.
 */
export async function readSubscriptionState(
  providerSubscriptionId: string,
): Promise<
  | { status: "found"; row: { status: string; ownerId: string | null; planKey: string | null } }
  | { status: "none" }
  | { status: "needs-migration" }
  | { status: "error" }
> {
  const { row, error } = await readExisting(admin(), providerSubscriptionId);
  if (error) return error.code === RELATION_ABSENT ? { status: "needs-migration" } : { status: "error" };
  if (!row) return { status: "none" };
  return { status: "found", row: { status: row.status, ownerId: row.owner_id, planKey: row.plan_key } };
}

/** Read-then-merge upsert of a subscription (keeps owner/plan if a later event omits them). */
export async function upsertSubscription(u: SubscriptionUpsert): Promise<StoreResult> {
  const sb = admin();
  const { row: existing, safetyAvailable, error: selErr } = await readExisting(sb, u.providerSubscriptionId);
  if (selErr && selErr.code === RELATION_ABSENT) return "needs-migration";

  // A checkout.session.completed LINK only fills what is missing: a plan
  // change or a customer a subscription event already wrote is kept.
  const isLink = u.transitionKind === "link";
  const pick = (incoming: string | null | undefined, held: string | null | undefined) =>
    (isLink ? (held ?? incoming) : (incoming ?? held)) ?? null;
  const ownerId = pick(u.ownerId, existing?.owner_id);
  const planKey = pick(u.planKey, existing?.plan_key);
  const customerId = pick(u.providerCustomerId, existing?.provider_customer_id);
  if (!ownerId || !planKey) {
    // Can't create a subscription row without an owner+plan link (set at
    // checkout). A bare subscription event before checkout is ignored safely.
    if (!existing) return "ok";
  }

  // Billing safety v1 — ORDERING. The decision is pure (webhook-core); the
  // store only supplies the row snapshot. A stale/terminal skip is a
  // successful outcome for the route (acknowledged, never retried).
  const decision = decideSubscriptionTransition(
    existing ? { status: existing.status, lastEventCreatedAt: existing.last_event_created_at } : null,
    { kind: u.transitionKind ?? "subscription", status: u.status, eventCreated: u.eventCreated ?? null },
  );
  if (!decision.apply) return "stale-event";

  const row: Record<string, unknown> = {
    owner_id: ownerId,
    plan_key: planKey,
    provider: "stripe",
    provider_customer_id: customerId,
    provider_subscription_id: u.providerSubscriptionId,
    test_mode: u.testMode,
    updated_at: new Date().toISOString(),
  };
  if (!decision.keepStatus) {
    row.status = u.status;
    row.current_period_start = u.currentPeriodStart;
    row.current_period_end = u.currentPeriodEnd;
    row.cancel_at_period_end = u.cancelAtPeriodEnd;
  }
  // M-P0-7 subject binding: a signature-verified organization binding is
  // NEVER discarded. The column key is included ONLY when a binding exists,
  // so personal rows keep the legacy shape; if the multi-subject schema is
  // unapplied (42703) the org-bound event stays unprocessed (needs-migration)
  // instead of being persisted subject-less.
  if (u.organizationId) row.organization_id = u.organizationId;
  // Only when the caller KNOWS the outcome (a paid one-time session); every
  // subscription keeps receiving it from its invoice events, as before.
  if (u.lastPaymentStatus) row.last_payment_status = u.lastPaymentStatus;
  // OI-197 step 8: a one-time purchase carries its kind and ids. Without the
  // columns (20261209210000 unapplied, 42703) it is never stored as a
  // recurring row: the write below ends in needs-migration and the event
  // stays open for a redelivery after the apply.
  const oneTime = oneTimeColumnsFor(u);
  Object.assign(row, oneTime);
  const safety = safetyAvailable ? safetyColumnsFor(u) : {};
  const hasSafety = Object.keys(safety).length > 0;

  // A link that found no row must not overwrite one a subscription event wrote
  // between our read and this write: INSERT ... ON CONFLICT DO NOTHING.
  const conflict = {
    onConflict: "provider,provider_subscription_id",
    ...(isLink && !existing ? { ignoreDuplicates: true } : {}),
  };
  const write = async (): Promise<{ code?: string } | null> => {
    const first = await sb.from("billing_subscriptions").upsert({ ...row, ...safety }, conflict);
    if (first.error?.code !== UNDEFINED_COLUMN || !hasSafety) return first.error ?? null;
    // Safety columns not applied — persist the signed state without them.
    return (await sb.from("billing_subscriptions").upsert(row, conflict)).error ?? null;
  };
  const error = await write();
  if (!error) return "ok";
  if (error.code === RELATION_ABSENT) return "needs-migration";
  if (error.code === UNDEFINED_COLUMN) return "needs-migration";
  if (error.code === UNIQUE_VIOLATION) {
    // The upsert's conflict target is (provider, provider_subscription_id),
    // so a 23505 here comes from the OTHER unique key:
    // (owner_id, plan_key, provider). A different subscription row already
    // exists for this owner+plan. Two very different worlds produce that:
    //
    //   REPLACEABLE — re-subscribe after cancel/expiry, or a `manual_<uuid>`
    //   pilot-override row. The old row no longer bills; the provider event
    //   is authoritative and the row is superseded in place.
    //
    //   NOT replaceable — the row tracks a LIVE provider subscription with a
    //   different id. One person can legitimately buy the same plan for two
    //   organizations; `unique (owner_id, plan_key, provider)` cannot store
    //   both, and replacing the first row would leave a subscription billing
    //   in Stripe with no local record or entitlement. That is silent data
    //   loss on a paid row — refuse instead, keep the event unprocessed, and
    //   surface `conflict-live-subscription` for an operator decision.
    if (!ownerId || !planKey) return "error";
    // Conflict lookup is scoped to the BILLING SUBJECT (M-P0-7), exactly as
    // the colliding unique index is: an org-bound event collides on
    // (organization_id, plan_key, provider) — whoever paid for the old row —
    // and a personal event on (owner_id, plan_key, provider) within the
    // personal (origin-null) scope. Falls back to the legacy unscoped lookup
    // while the multi-subject schema is unapplied (42703).
    let heldQuery = sb
      .from("billing_subscriptions")
      .select("id, owner_id, provider_subscription_id, status, test_mode")
      .eq("provider", "stripe")
      .eq("plan_key", planKey);
    heldQuery = u.organizationId
      ? heldQuery.eq("organization_id", u.organizationId)
      : heldQuery.eq("owner_id", ownerId).is("origin_organization_id", null);
    // Review of #4053 (20261214120000): for a PERSON, an ENDED one-time row is
    // outside the personal unique index (a new purchase gets its own row), so
    // it is never the row this conflict is about and is never superseded. The
    // index's own predicate is applied IN THE DATABASE, before the limit: any
    // number of old ended rows can never hide the one row that collides. An
    // ORGANIZATION keeps its index exactly (20260806220000): every row of the
    // organization + plan collides, an ended one-time pass included, and is
    // superseded / re-keyed by id as before.
    const personalScope = !u.organizationId;
    if (personalScope) heldQuery = heldQuery.or("kind.neq.one_time,status.not.in.(cancelled,expired)");
    let { data: heldRows, error: heldErr } = await heldQuery.limit(20);
    if (heldErr?.code === UNDEFINED_COLUMN) {
      ({ data: heldRows, error: heldErr } = await sb
        .from("billing_subscriptions")
        .select("id, owner_id, provider_subscription_id, status, test_mode")
        .eq("provider", "stripe")
        .eq("owner_id", ownerId)
        .eq("plan_key", planKey)
        .limit(20));
    }
    const heldList = (Array.isArray(heldRows) ? heldRows : heldRows ? [heldRows] : []) as Array<Record<string, unknown>>;
    const colliding = personalScope
      ? heldList.filter(
          (r) => !(isOneTimePurchaseId(r.provider_subscription_id) && (r.status === "cancelled" || r.status === "expired")),
        )
      : heldList;
    const held = colliding.length === 1 ? colliding[0] : null;
    if (heldErr || !held) return "error";
    const heldSubId =
      typeof held.provider_subscription_id === "string"
        ? held.provider_subscription_id
        : null;
    // The unique index does not know test_mode, admission does: a TEST row was
    // invisible to it, so the LIVE payment exists already and must land. The
    // reverse never holds: a TEST event cannot displace a LIVE subscription.
    const testRowHeld = held.test_mode === true && !u.testMode;
    const otherMode = testRowHeld || (held.test_mode === false && u.testMode);
    // An organization's current plan paid by invoice (a LIVE manual row): a late
    // event of a card subscription that is already over has nothing to take.
    if (
      u.organizationId &&
      held.test_mode === false &&
      held.status === "active" &&
      heldSubId?.startsWith("manual_") &&
      DEAD_STATUSES.has(u.status) &&
      (!existing || DEAD_STATUSES.has(existing.status))
    ) {
      return "stale-event";
    }
    const replaceable =
      testRowHeld ||
      heldSubId === null ||
      heldSubId === u.providerSubscriptionId ||
      heldSubId.startsWith("manual_") ||
      // A pilot pass (pilot-pass-core) bills nothing; the plan supersedes it.
      heldSubId.startsWith("pilotpass_") ||
      DEAD_STATUSES.has(String(held.status));
    if (!replaceable) return "conflict-live-subscription";

    // B1 (review of #4056, 2026-12-09) — PLAN CHANGE onto a plan the subject
    // once held. When THIS provider subscription already has its own row (a
    // plan change re-points it), or the dead row belongs to another payer of
    // the same organization, moving the live subscription id onto the dead
    // row is impossible (the live row already holds the id) and wrong (it
    // would mix two histories). The dead row is RE-KEYED out of the way
    // instead — kept as a history row under a unique historical plan_key that
    // no plan uses — and the original upsert is retried ONCE. Idempotent: a
    // redelivery finds the slot already free and the upsert simply applies.
    const heldRowId = typeof held.id === "string" ? held.id : null;
    const heldOwner = typeof held.owner_id === "string" ? held.owner_id : null;
    // The same re-key keeps the history of an ended pilot pass (a real payment)
    // and of a row of the other mode, instead of overwriting their ids.
    const passHeld =
      heldSubId !== null &&
      heldSubId.startsWith("pilotpass_") &&
      !u.providerSubscriptionId.startsWith("pilotpass_");
    if (existing || passHeld || otherMode || (heldOwner !== null && heldOwner !== ownerId)) {
      if (!heldRowId || heldSubId === u.providerSubscriptionId) return "error";
      const retired = await retireDeadPlanRow(sb, {
        rowId: heldRowId,
        planKey,
        heldSubId,
        heldStatus: String(held.status),
        testRowHeld,
      });
      if (retired !== "ok") return retired;
      const retryErr = await write();
      if (!retryErr) return "ok";
      if (retryErr.code === RELATION_ABSENT || retryErr.code === UNDEFINED_COLUMN) return "needs-migration";
      return "error";
    }
    // Supersede-in-place, scoped to the SAME billing subject (never a row of
    // another organization or of the personal scope). Same 42703 fallback.
    const patch: Record<string, unknown> = {
      provider_customer_id: customerId,
      provider_subscription_id: u.providerSubscriptionId,
      status: u.status,
      current_period_start: u.currentPeriodStart,
      current_period_end: u.currentPeriodEnd,
      cancel_at_period_end: u.cancelAtPeriodEnd,
      test_mode: u.testMode,
      updated_at: new Date().toISOString(),
    };
    // The superseded row's old outcome (possibly "failed") must not survive a
    // paid one-time session: no later invoice event would correct it.
    if (u.lastPaymentStatus) patch.last_payment_status = u.lastPaymentStatus;
    // OI-197 step 8: a new one-time purchase brings its kind and ids; a
    // subscription superseding an ended ONE-TIME row turns it back into a
    // recurring row (its old session / payment ids no longer describe it).
    // Superseding any other row patches exactly what it did before.
    if (u.kind === "one_time") {
      Object.assign(patch, oneTime);
    } else if (isOneTimePurchaseId(heldSubId)) {
      Object.assign(patch, {
        kind: "recurring",
        provider_checkout_session_id: null,
        provider_payment_intent_id: null,
      });
    }
    const scoped = (p: Record<string, unknown>) => {
      let q = sb
        .from("billing_subscriptions")
        .update(p)
        .eq("provider", "stripe")
        .eq("owner_id", ownerId)
        .eq("plan_key", planKey);
      // Only the colliding row: an ended one-time row of the same plan (its
      // own history, 20261214120000) is never overwritten.
      if (heldRowId) q = q.eq("id", heldRowId);
      q = u.organizationId
        ? q.eq("organization_id", u.organizationId)
        : q.is("origin_organization_id", null);
      return q;
    };
    // The old subscription's ordering must not outlive it: a link carries no
    // stamp of its own, so the superseded row starts unordered.
    const ordering = isLink && safetyAvailable ? { last_event_created_at: null, last_event_id: null } : {};
    let { error: updErr } = await scoped({ ...patch, ...ordering, ...safety });
    if (updErr?.code === UNDEFINED_COLUMN && (hasSafety || isLink)) {
      ({ error: updErr } = await scoped(patch));
    }
    if (updErr?.code === UNDEFINED_COLUMN) {
      let legacy = sb
        .from("billing_subscriptions")
        .update(patch)
        .eq("provider", "stripe")
        .eq("owner_id", ownerId)
        .eq("plan_key", planKey);
      if (heldRowId) legacy = legacy.eq("id", heldRowId);
      ({ error: updErr } = await legacy);
    }
    if (!updErr) return "ok";
    if (updErr.code === RELATION_ABSENT) return "needs-migration";
    return "error";
  }
  return "error";
}

/**
 * OI-197 step 9 (+ review of #4053) — the DURABLE refund state of one Stripe
 * PaymentIntent. Every charge.refunded that names a payment intent is recorded
 * (full or partial) in ONE database transaction
 * (record_payment_refund_v1, 20261214120000), which also ends a PERSON's
 * one-time row paid by that payment intent when the refund is FULL. A refund
 * that arrives BEFORE the purchase row exists is kept, not dropped: the trigger
 * billing_one_time_refund_guard_v1 writes that row `cancelled` when it arrives.
 * Monotonic (a replay or a late older event never lowers it), so it is
 * idempotent. A refund of a SUBSCRIPTION invoice is recorded and ends nothing:
 * only one-time rows carry a payment intent.
 *
 * Until 20261214120000 is applied the function is absent: "needs-migration",
 * which the route answers with a RETRYABLE status (Stripe redelivers until
 * the apply), never a silent "ok" — a refund is never forgotten. TEST and LIVE
 * refunds are kept apart by test_mode in the key, the lock and the revocation.
 */
export async function recordPaymentRefund(input: {
  paymentIntentId: string;
  amountRefundedCents: number;
  fullyRefunded: boolean;
  currency: string | null;
  testMode: boolean;
  event: { id: string; created?: number | null };
}): Promise<StoreResult> {
  const { error } = await admin().rpc("record_payment_refund_v1", {
    p_payment_intent_id: input.paymentIntentId,
    p_amount_refunded_cents: Math.max(0, Math.trunc(input.amountRefundedCents)),
    p_fully_refunded: input.fullyRefunded,
    p_currency: input.currency,
    p_test_mode: input.testMode,
    p_event_id: input.event.id,
    p_event_created_at: isoFromUnixSeconds(input.event.created ?? null),
  });
  if (!error) return "ok";
  if (
    error.code === UNDEFINED_FUNCTION ||
    error.code === FUNCTION_NOT_IN_SCHEMA_CACHE ||
    error.code === RELATION_ABSENT
  ) {
    return "needs-migration";
  }
  return "error";
}

/**
 * The historical plan_key a retired row is moved to (B1). Unique per row (the
 * row id is part of it), never a sellable plan key, at most 64 characters
 * (the plan_key budget used elsewhere). Entitlement reads map an unknown key to no
 * paid plan, and a retired row is dead anyway.
 */
export function retiredPlanKey(planKey: string, rowId: string): string {
  return `retired:${planKey.slice(0, 19)}:${rowId}`;
}

/**
 * Move a NON-LIVE row (cancelled / expired, a manual_ override, a pilot pass
 * or a TEST-mode row a LIVE payment replaces) off its plan slot so a live subscription can take the slot. The row
 * stays as history: only plan_key changes (to `retiredPlanKey`), and a
 * still-"active" override/pass is closed as `expired` (the live paid plan
 * replaces it). `updated_at` is NOT touched, so the newest-row entitlement
 * read never picks the history row. Guarded on id AND the old plan_key, so a
 * second run is a no-op. Never touches a live provider subscription row.
 */
async function retireDeadPlanRow(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  input: { rowId: string; planKey: string; heldSubId: string | null; heldStatus: string; testRowHeld: boolean },
): Promise<"ok" | "error" | "needs-migration"> {
  const patch: Record<string, unknown> = { plan_key: retiredPlanKey(input.planKey, input.rowId) };
  const placeholder =
    input.heldSubId === null ||
    input.heldSubId.startsWith("manual_") ||
    input.heldSubId.startsWith("pilotpass_");
  if (!DEAD_STATUSES.has(input.heldStatus)) {
    // Only a placeholder (no provider id, override, pass) or a TEST row a LIVE
    // payment replaces may be live here; anything else was refused as
    // conflict-live-subscription before.
    if (!placeholder && !input.testRowHeld) return "error";
    patch.status = "expired";
  }
  const { error } = await sb
    .from("billing_subscriptions")
    .update(patch)
    .eq("id", input.rowId)
    .eq("plan_key", input.planKey);
  if (!error) return "ok";
  if (error.code === RELATION_ABSENT) return "needs-migration";
  return "error";
}

/** Update the last payment status for a subscription (invoice events). */
export async function applyInvoicePayment(
  providerSubscriptionId: string | null,
  status: PaymentStatus,
  event?: { id: string; created?: number | null },
): Promise<StoreResult> {
  if (!providerSubscriptionId) return "ok";
  const sb = admin();
  const patch: Record<string, unknown> = {
    last_payment_status: status,
    updated_at: new Date().toISOString(),
  };

  // Billing safety v1 — ORDERING: an old invoice.payment_failed must not drag
  // a row back to past_due after a newer subscription event made it active,
  // and no invoice event revives a terminal row.
  const eventCreated = typeof event?.created === "number" ? event.created : null;
  const { row: existing, error: selErr } = await readExisting(sb, providerSubscriptionId);
  if (selErr && selErr.code === RELATION_ABSENT) return "needs-migration";
  if (existing) {
    const decision = decideSubscriptionTransition(
      { status: existing.status, lastEventCreatedAt: existing.last_event_created_at },
      { kind: "invoice", status: status === "failed" ? "past_due" : null, eventCreated },
    );
    if (!decision.apply) return "stale-event";
  }
  // A failed payment moves a subscription to past_due (honest signal), but not
  // one whose FIRST payment failed: it was never paid, and past_due is grace.
  if (status === "failed" && existing?.status !== "incomplete") patch.status = "past_due";
  // The ordering columns are NOT stamped: the subscription event is the
  // authority on status, and one created just before this invoice event but
  // delivered after it must still apply.
  const { error } = await sb
    .from("billing_subscriptions")
    .update(patch)
    .eq("provider", "stripe")
    .eq("provider_subscription_id", providerSubscriptionId);
  if (!error) return "ok";
  if (error.code === RELATION_ABSENT) return "needs-migration";
  return "error";
}

// ─── Billing safety v1 — admission reads + the one provider-truth heal ──────

/** Read every plan row in the authorized organization and mode. Never admit
 * a change from partial history or conflicting evidence about a live bill. */
export async function readOrganizationPlanChangeRows(
  organizationId: string,
  testMode: boolean,
): Promise<Array<OrganizationPlanRow & { provider_customer_id: string | null }> | null> {
  const db = admin();
  const scoped = () => db.from("billing_subscriptions")
    .select("id, plan_key, status, provider_subscription_id, provider_customer_id, current_period_end", { count: "exact" })
    .eq("provider", "stripe")
    .eq("organization_id", organizationId)
    .eq("test_mode", testMode);
  const ordered = () => scoped().order("updated_at", { ascending: false }).order("id", { ascending: false });
  const first = await ordered();
  const complete = await completeBillingHistory(first, (from, to) => ordered().range(from, to));
  if (!complete?.data) return null;
  const rows = complete.data as Array<OrganizationPlanRow & { id: string; provider_customer_id: string | null }>;

  // Separate HTTP pages do not share a database snapshot. Confirm the
  // obligations together before the route can choose a subscription to bill.
  if (rows.length > first.data.length) {
    const live = await scoped().in("plan_key", PAID_ORGANIZATION_PLAN_KEYS)
      .in("status", BILLING_OBLIGATION_STATES).like("provider_subscription_id", "sub\\_%").limit(2);
    if (live.error || !Array.isArray(live.data) || live.count === null) return null;
    const observed = rows.filter(isOrganizationBillingObligation);
    if (live.count !== observed.length) return null;
    if (live.count <= 1 && live.data.length !== live.count) return null;
    if (live.count === 1) {
      const row = observed[0]!;
      const current = live.data[0];
      if (current.id !== row.id || current.status !== row.status || current.plan_key !== row.plan_key ||
          current.provider_subscription_id !== row.provider_subscription_id) return null;
    }
  }
  return rows;
}

export type ScopedSubscriptionLookup =
  | {
      status: "found";
      row: { providerSubscriptionId: string | null; status: SubStatus; testMode: boolean; currentPeriodEnd?: string | null };
    }
  | { status: "none" }
  | { status: "needs-migration" }
  | { status: "error" };

/**
 * The billing subject's row for a plan (≤1 by the partial unique indexes),
 * restricted to the adapter's MODE: a TEST-mode row can neither block nor
 * entitle a LIVE checkout and vice versa.
 */
export async function findScopedSubscription(input: {
  scope: BillingScope;
  planKey: string;
  testMode: boolean;
}): Promise<ScopedSubscriptionLookup> {
  let q = admin()
    .from("billing_subscriptions")
    .select("provider_subscription_id, status, test_mode, current_period_end")
    .eq("provider", "stripe")
    .eq("plan_key", input.planKey)
    .eq("test_mode", input.testMode);
  q =
    input.scope.type === "organization"
      ? q.eq("organization_id", input.scope.id)
      : q.eq("owner_id", input.scope.id).is("origin_organization_id", null);
  // Several rows are impossible under the partial unique indexes; if they ever
  // appear, the newest speaks and reconciliation reports the anomaly.
  const { data, error } = await q.order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (error) {
    if (error.code === RELATION_ABSENT || error.code === UNDEFINED_COLUMN) return { status: "needs-migration" };
    return { status: "error" };
  }
  if (!data) return { status: "none" };
  return {
    status: "found",
    row: {
      providerSubscriptionId:
        typeof data.provider_subscription_id === "string" ? data.provider_subscription_id : null,
      status: data.status as SubStatus,
      testMode: data.test_mode === true,
      currentPeriodEnd: typeof data.current_period_end === "string" ? data.current_period_end : null,
    },
  };
}

/**
 * The ONE self-healing write on the admission/reconciliation path. It copies
 * a DEAD provider status (read from the provider API, not from a redirect or
 * a client) onto the local row. The type forbids anything that could GRANT:
 * only `cancelled` / `expired` are accepted.
 */
export async function applyProviderReconciledStatus(input: {
  providerSubscriptionId: string;
  status: "cancelled" | "expired";
  /** Who observed the provider state (evidence): e.g. "checkout_admission". */
  source: string;
}): Promise<StoreResult> {
  const sb = admin();
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status: input.status, updated_at: now };
  const safety = { last_event_id: `reconcile:${input.source}`, last_event_created_at: now };
  const write = (p: Record<string, unknown>) =>
    sb
      .from("billing_subscriptions")
      .update(p)
      .eq("provider", "stripe")
      .eq("provider_subscription_id", input.providerSubscriptionId);
  let { error } = await write({ ...patch, ...safety });
  if (error?.code === UNDEFINED_COLUMN) ({ error } = await write(patch));
  if (!error) return "ok";
  if (error.code === RELATION_ABSENT) return "needs-migration";
  return "error";
}

// ─── Recovery reads (scheduled billing recovery) ────────────────────────────

export type RecoveryCandidateRead =
  | {
      ok: true;
      /** Oldest-first provider subscription ids awaiting sync (over-fetched). */
      ids: string[];
      /** Subscription ids with a reconcile audit row inside the cooldown window. */
      recentlyReconciled: string[];
      /** Webhook events received but never finished (observability only). */
      /**
       * Webhook events received but never finished (observability only):
       * `total` scanned (bounded at 500), `withSubscriptionRef` = those whose
       * lean payload carries `payload.refs.subscription` (a deterministic
       * mapping the sweep MAY use once ingestion writes it), the rest are
       * UNMAPPABLE and are only counted, never guessed.
       */
      unprocessedEvents: { total: number; withSubscriptionRef: number } | null;
    }
  | { ok: false; reason: "needs_migration" | "store_error" };

/**
 * READ-ONLY candidate query for the recovery sweep: local rows still
 * `incomplete` / `none` (link-only) in the adapter's MODE, never `manual_*`
 * pilot rows, untouched since `staleBeforeIso`, oldest first, bounded by
 * `fetchLimit`; plus the subscriptions already reconciled since
 * `cooldownFromIso` (audit rows carry `subscription_id`).
 */
export async function readRecoveryCandidates(input: {
  testMode: boolean;
  staleBeforeIso: string;
  cooldownFromIso: string;
  fetchLimit: number;
  reconcileEventType: string;
}): Promise<RecoveryCandidateRead> {
  const sb = admin();
  const { data: rows, error } = await sb
    .from("billing_subscriptions")
    .select("provider_subscription_id, updated_at")
    .eq("provider", "stripe")
    .eq("test_mode", input.testMode)
    .in("status", ["incomplete", "none"])
    .not("provider_subscription_id", "is", null)
    .not("provider_subscription_id", "like", "manual%")
    .lt("updated_at", input.staleBeforeIso)
    .order("updated_at", { ascending: true })
    .limit(input.fetchLimit);
  if (error) {
    return { ok: false, reason: error.code === RELATION_ABSENT || error.code === UNDEFINED_COLUMN ? "needs_migration" : "store_error" };
  }
  const ids = ((rows as Array<{ provider_subscription_id: string | null }> | null) ?? [])
    .map((r) => r.provider_subscription_id)
    .filter((v): v is string => typeof v === "string" && v.startsWith("sub_"));

  const { data: audits, error: auditErr } = await sb
    .from("payment_webhook_events")
    .select("payload")
    .eq("event_type", input.reconcileEventType)
    .gte("created_at", input.cooldownFromIso)
    .limit(500);
  if (auditErr) {
    return { ok: false, reason: auditErr.code === RELATION_ABSENT ? "needs_migration" : "store_error" };
  }
  const recentlyReconciled: string[] = [];
  for (const a of (audits as Array<{ payload: Record<string, unknown> | null }> | null) ?? []) {
    const id = a.payload?.subscription_id;
    if (typeof id === "string") recentlyReconciled.push(id);
  }

  let unprocessedEvents: { total: number; withSubscriptionRef: number } | null = null;
  const { data: open, error: openErr } = await sb
    .from("payment_webhook_events")
    .select("payload")
    .eq("processed", false)
    .neq("event_type", input.reconcileEventType)
    .lt("created_at", input.staleBeforeIso)
    .limit(500);
  if (!openErr && Array.isArray(open)) {
    let withRef = 0;
    for (const e of open as Array<{ payload: Record<string, unknown> | null }>) {
      const refs = e.payload?.refs as Record<string, unknown> | undefined;
      if (typeof refs?.subscription === "string" && refs.subscription.startsWith("sub_")) withRef += 1;
    }
    unprocessedEvents = { total: open.length, withSubscriptionRef: withRef };
  }

  return { ok: true, ids, recentlyReconciled, unprocessedEvents };
}

/**
 * DURABLE per-workspace cooldown for the user-refresh door, read from the
 * audit rows the recovery adapter already writes (payment_webhook_events,
 * event_type `reconcile.subscription`, event_id `reconcile:user_refresh:...`,
 * payload.subject = `<type>:<id>`). No new table, column or migration: it uses
 * existing columns and survives across serverless instances. READ-ONLY.
 * Fails OPEN (false) on any store error - the cooldown is a throttle, not a
 * boundary, and an unreadable table must not lock the owner out of their own
 * billing status (the in-memory limiter still applies).
 */
export async function hasRecentUserRefreshForSubject(input: {
  subject: string;
  sinceIso: string;
  reconcileEventType: string;
}): Promise<boolean> {
  try {
    const { data, error } = await admin()
      .from("payment_webhook_events")
      .select("event_id")
      .eq("event_type", input.reconcileEventType)
      .like("event_id", "reconcile:user_refresh:%")
      .eq("payload->>subject", input.subject)
      .gte("created_at", input.sinceIso)
      .limit(1);
    if (error) return false;
    return Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}

// ─── Organization invoice links (registry 7.20) ─────────────────────────────

export type OrganizationBillingLinks =
  | { status: "ok"; customerIds: string[]; subscriptionCustomers: ReadonlyMap<string, string | null>; truncated?: boolean }
  | { status: "needs-migration" }
  | { status: "error" };

/**
 * READ-ONLY: the provider customers and subscriptions STORED for one
 * organization in the adapter's MODE — the keys the account billing section
 * reads the organization's invoices with. Org-keyed, not payer-keyed: every
 * billing manager of the organization resolves the SAME customers, whoever
 * paid. The organization id is the server-resolved billing subject
 * (resolveBillingSubject); the caller never supplies it. `manual_*` override
 * rows have no provider customer and are skipped. The ids never leave the
 * server (they key a provider read; nothing here is rendered).
 */
export async function readOrganizationBillingLinks(input: {
  organizationId: string;
  testMode: boolean;
}): Promise<OrganizationBillingLinks> {
  try {
    const { data, error } = await admin()
      .from("billing_subscriptions")
      .select("provider_customer_id, provider_subscription_id")
      .eq("provider", "stripe")
      .eq("organization_id", input.organizationId)
      .eq("test_mode", input.testMode)
      .order("id")
      .limit(51);
    if (error) {
      if (error.code === RELATION_ABSENT || error.code === UNDEFINED_COLUMN) return { status: "needs-migration" };
      return { status: "error" };
    }
    const rows = (data as Array<{ provider_customer_id: unknown; provider_subscription_id: unknown }> | null) ?? [];
    const customerIds = new Set<string>();
    const subscriptionCustomers = new Map<string, string | null>();
    // One look-ahead row prevents a capped read from claiming full history.
    for (const r of rows.slice(0, 50)) {
      const sub = typeof r.provider_subscription_id === "string" ? r.provider_subscription_id : null;
      if (sub?.startsWith("manual_")) continue;
      const customer = typeof r.provider_customer_id === "string" && /^cus_[a-zA-Z0-9]+$/.test(r.provider_customer_id)
        ? r.provider_customer_id : null;
      if (customer) customerIds.add(customer);
      if (sub?.startsWith("sub_")) {
        // Keep invalid and conflicting links as a denial, never as a fallback
        // that lets a different payer claim this subscription via metadata.
        const previous = subscriptionCustomers.get(sub);
        subscriptionCustomers.set(sub, previous === undefined || previous === customer ? customer : null);
      }
    }
    return { status: "ok", customerIds: [...customerIds], subscriptionCustomers, truncated: rows.length > 50 };
  } catch {
    // No service key (local / preview) or a client fault: unknown, never "none".
    return { status: "error" };
  }
}
