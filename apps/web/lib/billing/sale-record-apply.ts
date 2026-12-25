import "server-only";

import type { BillingProvider, BillingWebhookEvent } from "@/lib/billing/provider";
import { resolveCheckoutBuyerType } from "@/lib/billing/paid-terms-core";
import { parseOneTimeAddOnGrant } from "@/lib/billing/purchase-kind-core";
import { productKindOf } from "@/lib/commercial/plan-catalogue";
import {
  OSS_PREPARE_THRESHOLD_CENTS,
  OSS_THRESHOLD_CENTS,
  buildSaleRecord,
  invoiceSaleReviewReason,
  isCrossBorderEu,
  isOneTimeReceiptInvoice,
  parseEuVatNumber,
  saleFactsFromInvoice,
  saleFactsFromSession,
  type SaleFacts,
  type ViesLookup,
  type ViesResult,
} from "@/lib/billing/sale-record-core";
import { createViesLookup } from "@/lib/billing/vies-client";
import { queueInvoiceSaleReview, recordSaleRecord, type SaleInsertResult } from "@/lib/billing/sale-record-store";

/**
 * SALE RECORD from a signed webhook event (owner decision 2026-12-09). Called
 * by the webhook route AFTER the event's own processing succeeded:
 *   - invoice.paid settled by cash or account credit  -> a RECURRING sale (organization plans,
 *     recurring add-ons; the first payment of a subscription included);
 *   - checkout.session.completed of a paid ONE-TIME person add-on -> a one-time
 *     sale (subscription sessions are never recorded here: their invoice is).
 * Every other event: "skipped".
 *
 * The subscription is already applied when this runs. A record that could not
 * be stored makes the route answer 500, so Stripe delivers the event again.
 * Its reads (card country, VIES, the OSS total) are bounded and optional.
 */
export interface SaleRecordDeps {
  readonly vies: ViesLookup;
  /** The ONE store write: OSS decision + insert in one transaction. */
  readonly record: typeof recordSaleRecord;
  readonly queueReview: typeof queueInvoiceSaleReview;
  readonly now: () => Date;
}

const defaultDeps = (): SaleRecordDeps => ({
  vies: createViesLookup(),
  record: recordSaleRecord,
  queueReview: queueInvoiceSaleReview,
  now: () => new Date(),
});

export type SaleRecordOutcome =
  | { kind: "skipped"; reason: string }
  | { kind: "review"; reason: string }
  | {
      kind: "recorded";
      result: SaleInsertResult;
      ossCrossed: "prepare" | "threshold" | null;
      /** Sales sold after this one were already recorded: an operator reconciles them. */
      ossReconcile?: number;
    };

const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);

export async function recordSaleFromEvent(
  event: Pick<BillingWebhookEvent, "id" | "type" | "testMode" | "created" | "object">,
  provider: Pick<BillingProvider, "retrievePaymentLocation">,
  deps: SaleRecordDeps = defaultDeps(),
): Promise<SaleRecordOutcome> {
  let facts: SaleFacts | null = null;
  let purchaseKind: "one_time" | "recurring" = "recurring";
  const created = typeof event.created === "number" ? event.created : null;
  if (event.type === "invoice.paid") {
    const reason = invoiceSaleReviewReason(event.object);
    if (reason) {
      await deps.queueReview(event, reason);
      return { kind: "review", reason };
    }
    facts = saleFactsFromInvoice(event.object);
    if (!facts && event.object.amount_paid === 0) return { kind: "skipped", reason: "no_payment" };
    // The receipt invoice of a ONE-TIME purchase (invoice_creation) is the
    // same payment as its checkout session: recorded as one-time, and once —
    // the payment intent is unique per sale record, so whichever of the two
    // events (or the backfill) arrives first records it. Without a payment
    // intent it cannot be matched to its session: the session records it.
    if (facts && isOneTimeReceiptInvoice(facts)) {
      if (!facts.paymentIntentId) return { kind: "skipped", reason: "one_time_receipt_without_payment" };
      purchaseKind = "one_time";
    }
  } else if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    // A session completed UNPAID (asynchronous payment) is no sale yet: the
    // paid-only parse skips it, and its async_payment_succeeded records it.
    if (!parseOneTimeAddOnGrant(event.object, created)) return { kind: "skipped", reason: "not_one_time" };
    facts = saleFactsFromSession(event.object);
    purchaseKind = "one_time";
  } else {
    return { kind: "skipped", reason: "not_a_sale_event" };
  }
  if (!facts) return { kind: "skipped", reason: "unparsed" };

  // Subject from the signature-verified canonical metadata (metadata-core).
  const organizationId = str(facts.metadata.organization_id);
  const ownerId =
    str(facts.metadata.owner_id) ?? str(facts.metadata.client_reference_id) ?? str(event.object.client_reference_id);
  if (!organizationId && !ownerId) return { kind: "skipped", reason: "unlinked" };
  const planKey = str(facts.metadata.canonical_plan_key) ?? str(facts.metadata.plan_key);
  const subjectType = organizationId ? "organization" : "profile";
  const buyerType = resolveCheckoutBuyerType({
    subjectType,
    productKind: planKey && productKindOf(planKey) === "addon" ? "addon" : "plan",
  });

  // Second location proof: the card issuer country (IP country: Stripe gives
  // none without Radar data — recorded as unknown, never guessed).
  let cardCountry: string | null = null;
  let chargeId: string | null = null;
  if (facts.paymentIntentId && provider.retrievePaymentLocation) {
    const loc = await provider.retrievePaymentLocation(facts.paymentIntentId);
    if (loc.ok) {
      cardCountry = loc.cardCountry;
      chargeId = loc.chargeId;
    }
  }

  // VIES — only for a business VAT number of another EU state.
  let vies: { result: ViesResult; checkedAt: string } | null = null;
  const vat = parseEuVatNumber(facts.euVatNumber);
  if (buyerType === "business" && vat && isCrossBorderEu(facts.billingCountry)) {
    const result = await deps.vies(vat);
    vies = { result, checkedAt: deps.now().toISOString() };
  }

  // OSS candidate: a consumer-for-VAT sale into another EU state, in EUR. The
  // threshold decision is made by the DATABASE in the same transaction as the
  // insert (chronologically, under a lock); the row goes in as below-threshold
  // and the store turns it into oss_destination when the threshold is reached.
  // A store failure is an error (Stripe retries), never a "domestic" guess.
  const net = facts.gross - facts.vat;
  const consumerForVat = buyerType === "consumer" || vies?.result !== "valid";
  const ossCandidate = consumerForVat && isCrossBorderEu(facts.billingCountry) && facts.currency === "eur";

  const row = buildSaleRecord({
    facts,
    purchaseKind,
    subject: { type: subjectType, organizationId, ownerId },
    planKey,
    buyerType,
    testMode: event.testMode,
    cardCountry,
    ipCountry: null,
    vies,
    ossRequired: false,
    eventId: event.id,
    eventCreatedUnix: created,
    chargeId,
  });
  const stored = await deps.record(row, { candidate: ossCandidate });
  let ossCrossed: "prepare" | "threshold" | null = null;
  if (ossCandidate && stored.result === "ok") {
    const before = stored.ossNetBeforeCents;
    if (before < OSS_THRESHOLD_CENTS && before + net >= OSS_THRESHOLD_CENTS) ossCrossed = "threshold";
    else if (before < OSS_PREPARE_THRESHOLD_CENTS && before + net >= OSS_PREPARE_THRESHOLD_CENTS) ossCrossed = "prepare";
  }
  return {
    kind: "recorded",
    result: stored.result,
    ossCrossed,
    ...(stored.ossLaterSales > 0 ? { ossReconcile: stored.ossLaterSales } : {}),
  };
}
