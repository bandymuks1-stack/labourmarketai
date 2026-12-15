/**
 * ONE-TIME and RECURRING purchases on the ONE billing mechanism — PURE core
 * (OI-197 step 9, owner directive 2026-12-09). No IO.
 *
 * Persons and organizations buy through the same checkout, webhook and ledger
 * (`billing_subscriptions`). What differs per product is only HOW it is paid:
 *
 *   recurring — a Stripe subscription (Checkout `mode: "subscription"`). Every
 *               organization plan (FREE / START / BUSINESS / PREMIUM) and every
 *               add-on whose catalogue `billing` is "subscription". Cancelling
 *               ends it at period end: Stripe keeps it active until the period
 *               closes and then sends customer.subscription.deleted, which the
 *               existing state machine applies (status `cancelled`).
 *   one_time  — a single paid Checkout Session (`mode: "payment"`). Only a
 *               person add-on whose catalogue `billing` is "one_time". Stored as
 *               one ledger row `onetime_<session id>`; a FULL refund ends it
 *               (consumer terms, coordinator decision 2026-12-09). A partial
 *               refund changes nothing.
 *
 * The mode is decided by the SERVER from the catalogue entry; the client still
 * sends only a slug. Organization plans never reach this module's one-time
 * paths: `checkoutModeFor` answers "subscription" for every plan, and the
 * one-time parser accepts only a session that names a person add-on and NO
 * organization.
 */

import {
  getPersonAddOn,
  PERSON_ADDON_CATALOGUE,
  type PersonAddOnProduct,
} from "@/lib/commercial/plan-catalogue";

export type PurchaseKind = "one_time" | "recurring";
export type CheckoutMode = "payment" | "subscription";

/** Ledger id prefix of a one-time purchase (provider_subscription_id). */
export const ONE_TIME_ID_PREFIX = "onetime_";
/** Metadata marker the checkout stamps on a one-time session. */
export const ONE_TIME_PURCHASE_MARKER = "one_time";

export function isOneTimePurchaseId(id: unknown): boolean {
  return typeof id === "string" && id.startsWith(ONE_TIME_ID_PREFIX);
}

/** What a product is billed as. Plans are always recurring. */
export function purchaseKindOf(
  product: { readonly kind: "plan" } | Pick<PersonAddOnProduct, "kind" | "billing">,
): PurchaseKind {
  if (product.kind === "addon" && product.billing === "one_time") return "one_time";
  return "recurring";
}

/** The Stripe Checkout mode for a product (server-decided from the catalogue). */
export function checkoutModeFor(
  product: { readonly kind: "plan" } | Pick<PersonAddOnProduct, "kind" | "billing">,
): CheckoutMode {
  return purchaseKindOf(product) === "one_time" ? "payment" : "subscription";
}

/**
 * The checkout fields a PERSON add-on adds to the provider input: the mode
 * from the catalogue, the consumer buyer type (no tax-id collection, B2C), and
 * the one-time marker for the metadata. The organization checkout never calls
 * this — its provider input carries none of these fields.
 */
export function personAddOnCheckoutShape(addOn: Pick<PersonAddOnProduct, "kind" | "billing">): {
  readonly mode: CheckoutMode;
  readonly buyerType: "consumer";
  readonly purchaseKind: PurchaseKind;
} {
  return { mode: checkoutModeFor(addOn), buyerType: "consumer", purchaseKind: purchaseKindOf(addOn) };
}

// ── Webhook: a paid one-time session → the ledger row ───────────────────────

export interface OneTimeAddOnGrant {
  readonly providerSubscriptionId: string;
  readonly providerCheckoutSessionId: string;
  readonly providerPaymentIntentId: string | null;
  readonly providerCustomerId: string | null;
  readonly ownerId: string;
  readonly planKey: string;
  readonly periodStart: string;
  readonly amountTotal: number | null;
  readonly currency: string | null;
}

const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
const idOf = (v: unknown) =>
  str(v) ?? (v && typeof v === "object" ? str((v as Record<string, unknown>).id) : null);

/**
 * checkout.session.completed → a person's one-time add-on, or null. Null for
 * every subscription session (all organization plans), for an unpaid session,
 * for a session without the one-time marker, for a slug that is not a person
 * add-on, and for any session that names an organization: a person's purchase
 * binds to profiles.id only. The start is the event's own `created` (Stripe's
 * clock), so a redelivery stores the same row.
 */
export function parseOneTimeAddOnGrant(
  obj: Record<string, unknown> | null | undefined,
  eventCreatedUnix: number | null,
  catalogue: readonly PersonAddOnProduct[] = PERSON_ADDON_CATALOGUE,
): OneTimeAddOnGrant | null {
  if (!obj || obj.payment_status !== "paid") return null;
  return parseOneTimeAddOnSession(obj, eventCreatedUnix, catalogue);
}

/**
 * The same parse WITHOUT the paid check: a person's one-time add-on session
 * whatever its payment state (an asynchronous payment method, e.g. a bank
 * debit, completes the session `unpaid` and confirms days later). The row's
 * state comes from the event (oneTimeAddOnPhase); only a PAID session grants.
 */
export function parseOneTimeAddOnSession(
  obj: Record<string, unknown> | null | undefined,
  eventCreatedUnix: number | null,
  catalogue: readonly PersonAddOnProduct[] = PERSON_ADDON_CATALOGUE,
): OneTimeAddOnGrant | null {
  if (!obj) return null;
  if (obj.mode !== "payment") return null;
  const metadata = (obj.metadata ?? {}) as Record<string, unknown>;
  if (metadata.purchase_kind !== ONE_TIME_PURCHASE_MARKER) return null;
  if (str(metadata.organization_id)) return null;
  const planKey = str(metadata.canonical_plan_key) ?? str(metadata.plan_key);
  const product = planKey ? getPersonAddOn(planKey, catalogue) : null;
  if (!product || purchaseKindOf(product) !== "one_time") return null;
  const sessionId = str(obj.id);
  const ownerId = str(obj.client_reference_id) ?? str(metadata.owner_id);
  if (!sessionId || !ownerId || eventCreatedUnix === null) return null;
  return {
    providerSubscriptionId: `${ONE_TIME_ID_PREFIX}${sessionId}`,
    providerCheckoutSessionId: sessionId,
    providerPaymentIntentId: idOf(obj.payment_intent),
    providerCustomerId: idOf(obj.customer),
    ownerId,
    planKey: product.slug,
    periodStart: new Date(eventCreatedUnix * 1000).toISOString(),
    amountTotal: typeof obj.amount_total === "number" ? obj.amount_total : null,
    currency: str(obj.currency),
  };
}

// ── Webhook: refund → end a one-time add-on ─────────────────────────────────

export type OneTimeRefundDecision =
  | { readonly end: true; readonly paymentIntentId: string }
  | { readonly end: false; readonly reason: "not_full_refund" | "no_payment_intent" };

/**
 * A charge.refunded summary (webhook-core.parseChargeRefundObject) → whether a
 * one-time purchase paid by that payment intent ends. Only a FULL refund ends
 * it. The store applies it only to a `kind = 'one_time'` row of a PERSON (no
 * organization): a refund of a subscription invoice stays record-only, exactly
 * as before.
 */
export function decideOneTimeRefund(
  summary: { readonly fullyRefunded?: unknown; readonly paymentIntentId?: unknown } | null | undefined,
): OneTimeRefundDecision {
  if (!summary || summary.fullyRefunded !== true) return { end: false, reason: "not_full_refund" };
  const pi = str(summary.paymentIntentId);
  if (!pi) return { end: false, reason: "no_payment_intent" };
  return { end: true, paymentIntentId: pi };
}

// ── Asynchronous payments (review of #4053) ─────────────────────────────────

/**
 * Stripe: checkout.session.async_payment_succeeded / _failed. The ledger row
 * of a person's one-time purchase, by event:
 *   - completed + paid               -> "active"     (entitlement)
 *   - completed + unpaid (async)     -> "incomplete" (PENDING: no entitlement,
 *                                       but it blocks a second checkout)
 *   - async_payment_succeeded + paid -> "active"
 *   - async_payment_failed           -> "expired"    (terminal, never granted)
 * Null for anything else.
 */
export type OneTimeAddOnPhase = "active" | "incomplete" | "expired";

export const ASYNC_PAYMENT_SUCCEEDED = "checkout.session.async_payment_succeeded";
export const ASYNC_PAYMENT_FAILED = "checkout.session.async_payment_failed";

export function oneTimeAddOnPhase(
  eventType: string,
  obj: Record<string, unknown> | null | undefined,
): OneTimeAddOnPhase | null {
  const paid = obj?.payment_status === "paid";
  if (eventType === "checkout.session.completed") {
    if (paid) return "active";
    return obj?.payment_status === "unpaid" ? "incomplete" : null;
  }
  if (eventType === ASYNC_PAYMENT_SUCCEEDED) return paid ? "active" : null;
  if (eventType === ASYNC_PAYMENT_FAILED) return "expired";
  return null;
}

// ── Webhook: durable refund state per payment intent (review of #4053) ──────
//
// A refund can arrive BEFORE the one-time purchase row exists. It is therefore
// never "matched or dropped": every charge.refunded that names a payment
// intent is RECORDED (full or partial), and the purchase row is reconciled
// against that record in BOTH event orders. The database does the same in one
// transaction (20261214120000: record_payment_refund_v1 + the trigger
// billing_one_time_refund_guard_v1); these pure functions are its model.

export interface PaymentRefundState {
  /** Highest cumulative refunded amount Stripe reported (smallest unit). */
  readonly amountRefundedCents: number;
  /** Once refunded in full, always refunded in full. */
  readonly fullyRefunded: boolean;
}

export type PaymentRefundObservation =
  | {
      readonly record: true;
      readonly paymentIntentId: string;
      readonly amountRefundedCents: number;
      readonly fullyRefunded: boolean;
      readonly currency: string | null;
    }
  | { readonly record: false; readonly reason: "no_summary" | "no_payment_intent" };

/** A charge.refunded summary → what is recorded (every refund with a payment intent, full or partial). */
export function decidePaymentRefund(
  summary:
    | {
        readonly fullyRefunded?: unknown;
        readonly paymentIntentId?: unknown;
        readonly amountRefundedCents?: unknown;
        readonly currency?: unknown;
      }
    | null
    | undefined,
): PaymentRefundObservation {
  if (!summary) return { record: false, reason: "no_summary" };
  const pi = str(summary.paymentIntentId);
  if (!pi) return { record: false, reason: "no_payment_intent" };
  const amount =
    typeof summary.amountRefundedCents === "number" && Number.isFinite(summary.amountRefundedCents)
      ? Math.max(0, Math.trunc(summary.amountRefundedCents))
      : 0;
  const currency = str(summary.currency);
  return {
    record: true,
    paymentIntentId: pi,
    amountRefundedCents: amount,
    fullyRefunded: summary.fullyRefunded === true,
    currency: currency ? currency.toLowerCase() : null,
  };
}

/**
 * Merge a newly observed refund into the stored state. Monotonic: a replay or
 * an older event delivered late never lowers the amount and never un-refunds.
 * Order-independent: merge(merge(s, a), b) === merge(merge(s, b), a).
 */
export function mergeRefundState(
  stored: PaymentRefundState | null,
  observed: PaymentRefundState,
): PaymentRefundState {
  if (!stored) return { amountRefundedCents: Math.max(0, observed.amountRefundedCents), fullyRefunded: observed.fullyRefunded };
  return {
    amountRefundedCents: Math.max(stored.amountRefundedCents, observed.amountRefundedCents, 0),
    fullyRefunded: stored.fullyRefunded || observed.fullyRefunded,
  };
}

const LIVE_ONE_TIME_STATUSES: ReadonlySet<string> = new Set(["trialing", "active", "past_due"]);

/**
 * The status a ledger row ends in given the refund state of the payment that
 * paid it. Only a PERSON's ONE-TIME row paid by THIS payment intent is ever
 * affected, and only by a FULL refund; a partial refund keeps it; a recurring
 * row (any subscription, every organization plan) and any row of another
 * payment are never touched.
 */
export function reconcileOneTimeRow(
  row: {
    readonly kind: "one_time" | "recurring" | string;
    readonly status: string;
    readonly providerPaymentIntentId: string | null;
    readonly organizationId: string | null;
  },
  refund: { readonly paymentIntentId: string; readonly state: PaymentRefundState | null },
): { readonly status: string; readonly revoked: boolean } {
  const applies =
    row.kind === "one_time" &&
    row.organizationId === null &&
    row.providerPaymentIntentId !== null &&
    row.providerPaymentIntentId === refund.paymentIntentId &&
    refund.state?.fullyRefunded === true &&
    LIVE_ONE_TIME_STATUSES.has(row.status);
  return applies ? { status: "cancelled", revoked: true } : { status: row.status, revoked: false };
}
