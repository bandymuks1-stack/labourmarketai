/**
 * Webhook event mapping — PURE core (Stripe sprint PR4). No IO. Translates a
 * verified Stripe TEST event into our normalized subscription/payment shape.
 * The route (app/api/billing/webhook) verifies the signature, enforces test
 * mode + idempotency around this, and persists via the service-role store.
 */

import { summarizePilotPassSession } from "@/lib/billing/pilot-pass-core";

export type SubStatus =
  | "none"
  | "trialing"
  | "active"
  | "past_due"
  | "unpaid"
  | "cancelled"
  | "incomplete"
  | "expired";

export type PaymentStatus = "succeeded" | "failed" | "pending" | "none";

const HANDLED = new Set([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.created", // Draft subscription-cycle VAT review; never changes entitlements.
  "invoice.payment_succeeded",
  // `invoice.paid` is Stripe's recommended success event (fires for
  // out-of-band payments too) and on newer API versions it can be the ONLY
  // success signal delivered. Handled identically to
  // invoice.payment_succeeded; applying "succeeded" twice for the same
  // invoice is a no-op on the subscription row, so a paid/payment_succeeded
  // pair for one invoice is harmless.
  "invoice.paid",
  "invoice.payment_failed",
  // Refund/dispute ingestion (commercial safe-prep v1): these are RECORDED,
  // signature-verified, test-only — see RECORD_ONLY below for why they do not
  // mutate subscription state.
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
  // FN-7.31: a refund Stripe had accepted did not reach the buyer. Moves no
  // subscription state; it opens the record of a consumer's withdrawal again.
  "refund.failed",
  // Billing safety v1: bookkeeping for the server-side checkout operation —
  // an expired hosted session closes its operation row early (no subscription
  // state is touched). Delivered only if the endpoint subscribes to it; the
  // local window closes the operation regardless.
  "checkout.session.expired",
  // Review of #4053: the delayed result of an ASYNCHRONOUS payment (e.g. a
  // bank debit) of a person's one-time add-on — the session completed unpaid
  // (pending, no entitlement); succeeded grants it, failed ends it.
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  // Stripe Tax (owner order 2026-10-23): the asynchronous VIES/HMRC result of a
  // collected VAT id. Moves no subscription state — it records the
  // verification on the tax evidence rows (lib/billing/tax-evidence-apply.ts).
  "customer.tax_id.updated",
  // Billing notices (OI-190): Stripe's "upcoming renewal" reminder. Moves no
  // state — it only triggers the renewal notice to the organization's billing
  // contact. Delivered ONLY if the Stripe account sends upcoming-renewal
  // events and the endpoint subscribes to them; otherwise it never arrives.
  "invoice.upcoming",
]);

export function isHandledEventType(type: string): boolean {
  return HANDLED.has(type);
}

/**
 * Events that are INGESTED AS RECORDS ONLY (persisted to the webhook-events
 * store with a parsed summary) and deliberately cause NO subscription state
 * transition. The semantics are not unambiguous enough to automate:
 *
 *   - `charge.refunded` — a full refund of the latest invoice does NOT mean
 *     the subscription is cancelled: Stripe keeps the subscription billing
 *     unless it is cancelled separately, and a partial/goodwill refund means
 *     even less. Auto-cancelling here would silently strip an entitlement the
 *     provider still considers live. The refund is recorded; any state change
 *     is an operator decision (or a later `customer.subscription.*` event,
 *     which this chain already applies).
 *   - `charge.dispute.created` / `charge.dispute.closed` — a dispute's effect
 *     depends on its outcome and on how the account is configured; Stripe
 *     itself emits the authoritative subscription/invoice events that follow.
 *     The dispute lifecycle is recorded for the operator; state stays
 *     conservative.
 *
 * When ANY billing state change is warranted, it arrives through the
 * subscription/invoice events above — never inferred from a charge event.
 */
const RECORD_ONLY = new Set([
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
]);

export function isRecordOnlyEventType(type: string): boolean {
  return RECORD_ONLY.has(type);
}

/** Stripe subscription.status → our enum (conservative). */
export function mapStripeStatus(s: string | undefined): SubStatus {
  switch (s) {
    case "trialing": return "trialing";
    case "active": return "active";
    case "past_due": return "past_due";
    case "unpaid": return "unpaid";
    case "canceled": return "cancelled";
    case "incomplete": return "incomplete";
    case "incomplete_expired": return "expired";
    case "paused": return "past_due";
    default: return "none";
  }
}

export interface SubscriptionUpsert {
  providerSubscriptionId: string;
  providerCustomerId: string | null;
  ownerId: string | null; // our profile id (from metadata / client_reference_id)
  planKey: string | null; // from metadata.canonical_plan_key / plan_key
  /** Canonical organizations.id from signature-verified metadata — the
   *  BILLING SUBJECT binding for company/agency plans (M-P0-7 model);
   *  null = personal subject. */
  organizationId: string | null;
  status: SubStatus;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  testMode: boolean;
  /**
   * Billing safety v1 — ORDERING + EVIDENCE (optional: legacy callers omit).
   *   eventId / eventCreated — the Stripe event carrying this state (unix s);
   *     the store refuses an event OLDER than the one that last moved the row.
   *   providerPriceId / unitAmountCents / currency — what the subscription
   *     bills, from the signature-verified object (reconciliation evidence).
   */
  eventId?: string | null;
  eventCreated?: number | null;
  providerPriceId?: string | null;
  unitAmountCents?: number | null;
  currency?: string | null;
  /**
   * The payment outcome already known when the row is written. A paid
   * one-time session (the pilot pass) carries it itself: its invoice names no
   * subscription, so no invoice event can ever set it afterwards.
   */
  lastPaymentStatus?: PaymentStatus | null;
  /**
   * "link" = checkout.session.completed (knows ids, not state — never
   * regresses an existing row's status); default "subscription".
   */
  transitionKind?: "link" | "subscription";
  /**
   * OI-197 step 8 — set ONLY for a one-time purchase ("one_time"), with its
   * Checkout Session (idempotency) and PaymentIntent (what a refund names).
   * Omitted = a recurring row: the write carries none of these columns, so
   * every subscription row (all organization plans) is written as before.
   */
  kind?: "one_time";
  providerCheckoutSessionId?: string | null;
  providerPaymentIntentId?: string | null;
}

function isoFromUnix(v: unknown): string | null {
  return typeof v === "number" && Number.isFinite(v)
    ? new Date(v * 1000).toISOString()
    : null;
}

function asString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** An id-or-expanded-object reference ("sub_1" or { id: "sub_1", … }) → id. */
function idFrom(v: unknown): string | null {
  if (typeof v === "string") return v.length > 0 ? v : null;
  if (v && typeof v === "object") {
    return asString((v as Record<string, unknown>).id);
  }
  return null;
}

/**
 * Subscription billing period — tolerant of BOTH API shapes:
 *  - post-Basil (2025-03-31.basil and later, incl. the pinned 2026-05-27.dahlia):
 *    `current_period_start/end` live on each SUBSCRIPTION ITEM
 *    (`items.data[n].current_period_*`) — the top-level fields are gone;
 *  - pre-Basil (legacy): top-level `current_period_start/end` on the
 *    subscription object.
 * Reads the new location first and falls back to the legacy field, so a
 * dashboard-default webhook on an older account version still parses.
 */
function periodFromSubscription(
  obj: Record<string, unknown>,
  key: "current_period_start" | "current_period_end",
): string | null {
  const items = (obj.items as { data?: unknown[] } | null | undefined)?.data;
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const iso = isoFromUnix((item as Record<string, unknown>)[key]);
      if (iso) return iso;
    }
  }
  return isoFromUnix(obj[key]);
}

/**
 * Invoice → subscription id — tolerant of BOTH API shapes:
 *  - post-Basil: `invoice.parent.subscription_details.subscription`
 *    (id string or expanded object);
 *  - pre-Basil (legacy): `invoice.subscription` (id string or expanded object).
 */
export function subscriptionIdFromInvoice(
  obj: Record<string, unknown> | null | undefined,
): string | null {
  if (!obj) return null;
  const parent = obj.parent as Record<string, unknown> | null | undefined;
  const details = parent?.subscription_details as
    | Record<string, unknown>
    | null
    | undefined;
  return idFrom(details?.subscription) ?? idFrom(obj.subscription);
}

/**
 * The FIRST subscription item's price — id, unit amount (smallest currency
 * unit) and currency — as Stripe reports it on the subscription object.
 * Evidence for reconciliation; never a price source.
 */
export function parseSubscriptionPrice(
  obj: Record<string, unknown> | null | undefined,
): { priceId: string | null; unitAmountCents: number | null; currency: string | null } {
  const none = { priceId: null, unitAmountCents: null, currency: null };
  if (!obj) return none;
  const items = (obj.items as { data?: unknown[] } | null | undefined)?.data;
  const first = Array.isArray(items) ? items[0] : undefined;
  if (!first || typeof first !== "object") return none;
  const price = (first as Record<string, unknown>).price;
  if (typeof price === "string") return { priceId: price, unitAmountCents: null, currency: null };
  if (!price || typeof price !== "object") return none;
  const p = price as Record<string, unknown>;
  return {
    priceId: asString(p.id),
    unitAmountCents:
      typeof p.unit_amount === "number" && Number.isFinite(p.unit_amount) ? p.unit_amount : null,
    currency: asString(p.currency),
  };
}

/** Parse a customer.subscription.* event object → SubscriptionUpsert. */
export function parseSubscriptionObject(
  obj: Record<string, unknown> | null | undefined,
  testMode: boolean,
  event?: { id: string; created?: number | null },
): SubscriptionUpsert | null {
  if (!obj || typeof obj.id !== "string") return null;
  const meta = (obj.metadata as Record<string, unknown> | undefined) ?? {};
  const price = parseSubscriptionPrice(obj);
  return {
    providerSubscriptionId: obj.id,
    providerCustomerId: idFrom(obj.customer),
    ownerId: asString(meta.client_reference_id) ?? asString(meta.owner_id),
    planKey: asString(meta.canonical_plan_key) ?? asString(meta.plan_key),
    organizationId: asString(meta.organization_id),
    status: mapStripeStatus(obj.status as string | undefined),
    currentPeriodStart: periodFromSubscription(obj, "current_period_start"),
    currentPeriodEnd: periodFromSubscription(obj, "current_period_end"),
    cancelAtPeriodEnd: Boolean(obj.cancel_at_period_end),
    testMode,
    eventId: event?.id ?? null,
    eventCreated: typeof event?.created === "number" ? event.created : null,
    providerPriceId: price.priceId,
    unitAmountCents: price.unitAmountCents,
    currency: price.currency,
  };
}

// ─── Ordering — the ONE subscription state machine's transition guard ───────

/** Terminal provider states: a Stripe subscription is never un-cancelled. */
export function isTerminalSubStatus(s: SubStatus | string | null | undefined): boolean {
  return s === "cancelled" || s === "expired";
}

export interface ExistingRowSnapshot {
  readonly status: SubStatus | string;
  /** ISO timestamp of the event that last moved the row (null = legacy/unknown). */
  readonly lastEventCreatedAt: string | null;
}

export type TransitionDecision =
  /** Apply the incoming state (and record it as the row's latest event). */
  | { readonly apply: true; readonly keepStatus: false }
  /**
   * checkout.session.completed is a LINK event — it knows the ids, not the
   * state. On an existing row it may fill linkage but must keep the status a
   * real subscription event already set (never regress active → incomplete).
   */
  | { readonly apply: true; readonly keepStatus: true }
  | { readonly apply: false; readonly reason: "stale_event" | "terminal_state" };

/**
 * Out-of-order protection. Rules, in order:
 *   1. no existing row → apply;
 *   2. a LINK event on an existing row → apply linkage, keep status;
 *   3. the incoming event is OLDER than the row's last event → stale, skip;
 *   4. the row is terminal (cancelled/expired) and the incoming state is not
 *      → skip: Stripe never revives a subscription id, so this can only be a
 *      late delivery without a usable timestamp;
 *   5. otherwise apply.
 * Equal timestamps apply (Stripe emits several events within one second; the
 * later HTTP delivery is then the later state in practice, and the terminal
 * rule still protects the one irreversible transition).
 */
export function decideSubscriptionTransition(
  existing: ExistingRowSnapshot | null,
  incoming: { readonly kind: "link" | "subscription" | "invoice"; readonly status: SubStatus | null; readonly eventCreated: number | null },
): TransitionDecision {
  if (!existing) return { apply: true, keepStatus: false };
  if (incoming.kind === "link") return { apply: true, keepStatus: true };
  if (
    existing.lastEventCreatedAt !== null &&
    incoming.eventCreated !== null &&
    incoming.eventCreated * 1000 < Date.parse(existing.lastEventCreatedAt)
  ) {
    return { apply: false, reason: "stale_event" };
  }
  // Stripe's "incomplete" is only ever the FIRST state (nothing paid yet); it
  // never follows a paid one. Two events inside one second can arrive swapped.
  if (
    incoming.kind === "subscription" &&
    incoming.status === "incomplete" &&
    existing.status !== "incomplete" &&
    existing.status !== "none"
  ) {
    return { apply: false, reason: "stale_event" };
  }
  if (isTerminalSubStatus(existing.status) && !isTerminalSubStatus(incoming.status)) {
    return { apply: false, reason: "terminal_state" };
  }
  return { apply: true, keepStatus: false };
}

/** Parse a checkout.session.completed object → the initial link. */
export function parseCheckoutSessionObject(
  obj: Record<string, unknown> | null | undefined,
  testMode: boolean,
): Pick<SubscriptionUpsert, "providerSubscriptionId" | "providerCustomerId" | "ownerId" | "planKey" | "organizationId" | "testMode"> | null {
  if (!obj) return null;
  const meta = (obj.metadata as Record<string, unknown> | undefined) ?? {};
  // `subscription` may arrive as an id string or an expanded object.
  const sub = idFrom(obj.subscription);
  if (!sub) return null;
  return {
    providerSubscriptionId: sub,
    providerCustomerId: idFrom(obj.customer),
    ownerId: asString(obj.client_reference_id) ?? asString(meta.client_reference_id),
    planKey: asString(meta.canonical_plan_key) ?? asString(meta.plan_key),
    organizationId: asString(meta.organization_id),
    testMode,
  };
}

/** Parse an invoice.paid / invoice.payment_* object → payment status + sub id. */
export function parseInvoiceObject(
  obj: Record<string, unknown> | null | undefined,
  succeeded: boolean,
): { providerSubscriptionId: string | null; lastPaymentStatus: PaymentStatus } {
  return {
    providerSubscriptionId: subscriptionIdFromInvoice(obj),
    lastPaymentStatus: succeeded ? "succeeded" : "failed",
  };
}

/**
 * Parsed summary of a charge.refunded event — the persisted RECORD (nothing
 * here drives a state machine). `fullyRefunded` mirrors Stripe's own
 * `refunded` boolean; `amountRefundedCents` is the cumulative refunded total
 * in the charge's smallest currency unit, exactly as Stripe reports it.
 */
export interface ChargeRefundRecord {
  chargeId: string | null;
  paymentIntentId: string | null;
  invoiceId: string | null;
  amountRefundedCents: number | null;
  currency: string | null;
  fullyRefunded: boolean;
}

export function parseChargeRefundObject(
  obj: Record<string, unknown> | null | undefined,
): ChargeRefundRecord | null {
  if (!obj) return null;
  return {
    chargeId: asString(obj.id),
    paymentIntentId: idFrom(obj.payment_intent),
    invoiceId: idFrom(obj.invoice),
    amountRefundedCents:
      typeof obj.amount_refunded === "number" && Number.isFinite(obj.amount_refunded)
        ? obj.amount_refunded
        : null,
    currency: asString(obj.currency),
    fullyRefunded: obj.refunded === true,
  };
}

/** Parsed summary of a charge.dispute.* event — the persisted RECORD. */
export interface DisputeRecord {
  disputeId: string | null;
  chargeId: string | null;
  paymentIntentId: string | null;
  /** Stripe's own dispute status string (e.g. needs_response, won, lost). */
  status: string | null;
  /** Stripe's own dispute reason string (e.g. fraudulent, product_not_received). */
  reason: string | null;
  amountCents: number | null;
  currency: string | null;
}

export function parseDisputeObject(
  obj: Record<string, unknown> | null | undefined,
): DisputeRecord | null {
  if (!obj) return null;
  return {
    disputeId: asString(obj.id),
    chargeId: idFrom(obj.charge),
    paymentIntentId: idFrom(obj.payment_intent),
    status: asString(obj.status),
    reason: asString(obj.reason),
    amountCents:
      typeof obj.amount === "number" && Number.isFinite(obj.amount)
        ? obj.amount
        : null,
    currency: asString(obj.currency),
  };
}

/**
 * The summary a record-only event persists alongside {id, type} in the
 * webhook-events store. Returns null for every other event type (their record
 * stays the lean {id, type} shape it always was).
 */
export function summarizeRecordedEvent(
  type: string,
  obj: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (type === "charge.refunded") {
    const r = parseChargeRefundObject(obj);
    return r ? { ...r } : null;
  }
  if (type === "charge.dispute.created" || type === "charge.dispute.closed") {
    const d = parseDisputeObject(obj);
    return d ? { ...d } : null;
  }
  // A PAID invoice (OI-190): the customer and subscription it belongs to, so a
  // lost dispute can see whether a NEW payment followed it (dispute-state-core).
  // Ids only — no amount, no address. Deliberately no `invoiceId` key: the
  // reconciliation report keys its duplicate check on that field and this
  // summary must not change what it reports.
  if (type === "invoice.paid") return summarizePaidInvoice(obj);
  // The organization pilot pass: the database row itself shows what was paid,
  // by which organization, in which mode, for which plan (pilot-pass-core).
  if (type === "checkout.session.completed") return summarizePilotPassSession(obj);
  return null;
}

/** The summary a paid invoice persists (see summarizeRecordedEvent). */
export function summarizePaidInvoice(
  obj: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!obj) return null;
  const amountPaid = obj.amount_paid;
  return {
    providerCustomerId: idFrom(obj.customer),
    providerSubscriptionId: subscriptionIdFromInvoice(obj),
    paid: typeof amountPaid === "number" && Number.isFinite(amountPaid) && amountPaid > 0,
  };
}

/**
 * Stripe's own hosted invoice page (the invoice / receipt the customer pays or
 * downloads from), or null. Only an https URL on a stripe.com host is accepted:
 * a billing e-mail must never carry a link the payload could point anywhere.
 */
export function safeHostedInvoiceUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length === 0 || v.length > 2048) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (host !== "stripe.com" && !host.endsWith(".stripe.com")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** What a billing notice needs from an invoice object: whose, and Stripe's own link. */
export function parseNoticeInvoice(
  obj: Record<string, unknown> | null | undefined,
): { providerCustomerId: string | null; providerSubscriptionId: string | null; hostedInvoiceUrl: string | null } {
  return {
    providerCustomerId: idFrom(obj?.customer),
    providerSubscriptionId: subscriptionIdFromInvoice(obj),
    hostedInvoiceUrl: safeHostedInvoiceUrl(obj?.hosted_invoice_url),
  };
}

/** A test event MUST be test-mode — a live event is rejected. */
export function assertTestEvent(event: { testMode: boolean }): boolean {
  return event.testMode === true;
}

/**
 * D3 (2026-09-02): the event's mode must match the ADAPTER state — a live
 * event is rejected under `stripe_test` (the historical rule, unchanged) and
 * a test event is rejected under `stripe_live` (a test-mode replay can never
 * touch a live entitlement). Any other state accepts nothing.
 */
export function eventModeMatches(
  state: "disabled" | "stripe_test" | "stripe_live" | "stripe_live_blocked",
  event: { testMode: boolean },
): boolean {
  if (state === "stripe_test") return assertTestEvent(event);
  if (state === "stripe_live") return event.testMode === false;
  return false;
}
