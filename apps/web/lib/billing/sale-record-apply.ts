import "server-only";

import type { BillingProvider, BillingWebhookEvent } from "@/lib/billing/provider";
import { invoiceHadPayment } from "@/lib/billing/billing-funnel";
import { resolveCheckoutBuyerType } from "@/lib/billing/paid-terms-core";
import { parseOneTimeAddOnGrant } from "@/lib/billing/purchase-kind-core";
import { productKindOf } from "@/lib/commercial/plan-catalogue";
import {
  buildSaleRecord,
  isCrossBorderEu,
  parseEuVatNumber,
  saleFactsFromInvoice,
  saleFactsFromSession,
  type SaleFacts,
  type ViesLookup,
  type ViesResult,
} from "@/lib/billing/sale-record-core";
import { createViesLookup } from "@/lib/billing/vies-client";
import { insertSaleRecord, readOssRunningTotal, type SaleInsertResult } from "@/lib/billing/sale-record-store";

/**
 * SALE RECORD from a signed webhook event (owner decision 2026-12-09). Called
 * by the webhook route AFTER the event's own processing succeeded:
 *   - invoice.paid with money moved  -> a RECURRING sale (organization plans,
 *     recurring add-ons; the first payment of a subscription included);
 *   - checkout.session.completed of a paid ONE-TIME person add-on -> a one-time
 *     sale (subscription sessions are never recorded here: their invoice is).
 * Every other event: "skipped".
 *
 * ADDITIVE ONLY: it never changes the event's outcome. It never throws; the
 * route logs a failure and the organization webhook answers exactly as before.
 * Its reads (card country, VIES, the OSS total) are bounded and optional.
 */
export interface SaleRecordDeps {
  readonly vies: ViesLookup;
  readonly insert: typeof insertSaleRecord;
  readonly readOssTotal: typeof readOssRunningTotal;
  readonly now: () => Date;
}

const defaultDeps = (): SaleRecordDeps => ({
  vies: createViesLookup(),
  insert: insertSaleRecord,
  readOssTotal: readOssRunningTotal,
  now: () => new Date(),
});

export type SaleRecordOutcome =
  | { kind: "skipped"; reason: string }
  | { kind: "recorded"; result: SaleInsertResult; ossCrossed: "prepare" | "threshold" | null };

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
    if (!invoiceHadPayment(event.object)) return { kind: "skipped", reason: "no_payment" };
    facts = saleFactsFromInvoice(event.object);
  } else if (event.type === "checkout.session.completed") {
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

  // OSS: is this a consumer-for-VAT sale into another EU state, and does it
  // reach the threshold (current or previous calendar year, this sale counted)?
  const net = facts.gross - facts.vat;
  const consumerForVat = buyerType === "consumer" || vies?.result !== "valid";
  let ossRequired = false;
  let ossCrossed: "prepare" | "threshold" | null = null;
  if (consumerForVat && isCrossBorderEu(facts.billingCountry) && facts.currency === "eur") {
    const soldYear = new Date(((facts.paidAtUnix ?? created) ?? 0) * 1000).getUTCFullYear();
    const total = await deps.readOssTotal({ year: soldYear, testMode: event.testMode });
    if (total.ok) {
      ossRequired = total.status.ossRequiredWith(net);
      const before = total.status.current.netEurCents;
      if (before < 1_000_000 && before + net >= 1_000_000) ossCrossed = "threshold";
      else if (before < 750_000 && before + net >= 750_000) ossCrossed = "prepare";
    }
  }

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
    ossRequired,
    eventId: event.id,
    eventCreatedUnix: created,
    chargeId,
  });
  const result = await deps.insert(row);
  return { kind: "recorded", result, ossCrossed };
}
