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
  if (!obj) return null;
  if (obj.mode !== "payment" || obj.payment_status !== "paid") return null;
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
