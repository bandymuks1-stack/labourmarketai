/**
 * Billing notices (OI-190) — PURE mapping from a verified webhook event to the
 * notice it warrants. No IO. The route calls this only AFTER the event's own
 * processing succeeded, so a notice is never sent for a failed or replayed
 * (`duplicate-processed`) delivery: the webhook's event-id record is the
 * idempotency key.
 *
 *   invoice.paid (money moved)  → payment_succeeded (+ Stripe's hosted invoice)
 *   invoice.payment_failed      → payment_failed    (+ hosted invoice, account page)
 *   invoice.upcoming            → renewal_upcoming
 *   charge.dispute.created      → dispute_opened
 *   charge.dispute.closed won / warning_closed → dispute_won
 *   charge.dispute.closed lost  → dispute_lost
 *
 * `invoice.payment_succeeded` sends nothing: Stripe sends it beside
 * `invoice.paid` for the same invoice, and one payment is one e-mail. A
 * zero-amount invoice (a trial start) is not a payment and sends nothing.
 */
import type { BillingNoticeKind } from "@/lib/billing/billing-notice-copy";
import { parseNoticeInvoice } from "@/lib/billing/webhook-core";

export type BillingNotice = {
  readonly kind: BillingNoticeKind;
  /** The provider customer the event is about — resolves the organization. */
  readonly providerCustomerId: string | null;
  /** S2 (review of #4056): the subscription the event is about — resolves the
   *  organization exactly (one payer can pay for several organizations). */
  readonly providerSubscriptionId?: string | null;
  readonly hostedInvoiceUrl: string | null;
  /** The billing e-mail Stripe holds for the customer (invoice events only). Never persisted. */
  readonly billingEmail?: string | null;
  /** invoice.paid of the subscription's FIRST invoice (billing_reason
   *  subscription_create): the notice also states the accepted terms (M13). */
  readonly firstPayment?: boolean;
};

/** The subscription key only when known (the notice shape stays as before otherwise). */
function withSub(sub: string | null): { providerSubscriptionId?: string } {
  return sub ? { providerSubscriptionId: sub } : {};
}

function amountPaid(obj: Record<string, unknown>): boolean {
  const v = obj.amount_paid;
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

export function billingNoticeFor(
  eventType: string,
  object: Record<string, unknown> | null | undefined,
  /** The persisted record summary (dispute events carry the linked customer). */
  summary: Readonly<Record<string, unknown>> | null,
  /** event.data.previous_attributes of an update event (what changed). */
  previousAttributes: Readonly<Record<string, unknown>> | null = null,
): BillingNotice | null {
  const obj = object ?? {};
  // Cancellation (terms v4 M3): confirmed once, when cancel_at_period_end
  // turns ON (Stripe lists the previous value only when it changed), and when
  // the subscription is deleted. Any other update sends nothing.
  if (eventType === "customer.subscription.updated" || eventType === "customer.subscription.deleted") {
    const customer = typeof obj.customer === "string" ? obj.customer : null;
    const sub = typeof obj.id === "string" && obj.id.length > 0 ? obj.id : null;
    if (eventType === "customer.subscription.deleted") {
      return { kind: "subscription_ended", providerCustomerId: customer, ...withSub(sub), hostedInvoiceUrl: null };
    }
    const turnedOn = obj.cancel_at_period_end === true && previousAttributes?.cancel_at_period_end === false;
    return turnedOn ? { kind: "cancellation_scheduled", providerCustomerId: customer, ...withSub(sub), hostedInvoiceUrl: null } : null;
  }
  if (eventType === "invoice.paid" || eventType === "invoice.payment_failed" || eventType === "invoice.upcoming") {
    if (eventType === "invoice.paid" && !amountPaid(obj)) return null;
    const inv = parseNoticeInvoice(obj);
    const kind: BillingNoticeKind =
      eventType === "invoice.paid" ? "payment_succeeded" : eventType === "invoice.payment_failed" ? "payment_failed" : "renewal_upcoming";
    return {
      kind,
      providerCustomerId: inv.providerCustomerId,
      ...withSub(inv.providerSubscriptionId),
      // An upcoming invoice is a preview: it has no hosted page yet.
      hostedInvoiceUrl: eventType === "invoice.upcoming" ? null : inv.hostedInvoiceUrl,
      billingEmail: typeof obj.customer_email === "string" ? obj.customer_email : null,
      ...(eventType === "invoice.paid" && obj.billing_reason === "subscription_create" ? { firstPayment: true } : {}),
    };
  }
  if (eventType === "charge.dispute.created" || eventType === "charge.dispute.closed") {
    const customer = typeof summary?.providerCustomerId === "string" ? summary.providerCustomerId : null;
    const sub =
      typeof summary?.providerSubscriptionId === "string" && summary.providerSubscriptionId.length > 0
        ? summary.providerSubscriptionId
        : null;
    if (eventType === "charge.dispute.created") {
      return { kind: "dispute_opened", providerCustomerId: customer, ...withSub(sub), hostedInvoiceUrl: null };
    }
    const status = typeof summary?.status === "string" ? summary.status : typeof obj.status === "string" ? obj.status : null;
    if (status === "won" || status === "warning_closed") {
      return { kind: "dispute_won", providerCustomerId: customer, ...withSub(sub), hostedInvoiceUrl: null };
    }
    if (status === "lost") return { kind: "dispute_lost", providerCustomerId: customer, ...withSub(sub), hostedInvoiceUrl: null };
    return null;
  }
  return null;
}
