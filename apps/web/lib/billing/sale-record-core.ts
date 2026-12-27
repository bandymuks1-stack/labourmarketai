/**
 * SALE RECORDS — PURE core (owner decision 2026-12-09,
 * docs/billing/SELLER_AND_VAT_2026-12-09.md). No IO.
 *
 * Every completed paid sale (organization plan or person add-on, one-time or
 * recurring) becomes one `billing_sale_records` row: subject, buyer type,
 * billing country + a second location proof + conflict flag, net / VAT rate /
 * VAT / gross / currency, the VAT treatment, the VIES result + time for a
 * business VAT number, and the Stripe ids. The seller is ALWAYS
 * PLATFORM_OPERATOR (UAB „Nonstop Group“, a Lithuanian VAT payer); its VAT code
 * and country are read from that constant, never typed here.
 *
 * VAT treatment (memo §3):
 *   LT buyer                                   -> domestic_standard (LT VAT)
 *   other EU business, VIES-valid VAT number   -> reverse_charge (ONLY then)
 *   other EU consumer, or business without a
 *     VIES-valid number (a consumer for VAT)   -> domestic_standard below the
 *                                                 OSS threshold, oss_destination
 *                                                 from the crossing sale on
 *   outside the EU                             -> outside_scope
 *   no billing country                         -> review
 * Stripe's charged VAT is evidence, never overridden: when it disagrees with
 * the treatment (0 % without a VIES-valid number, VAT on a reverse-charge
 * sale, 0 % on a domestic sale) the row is flagged `review_required`.
 *
 * OSS running total (memo §4): net of VAT, EUR, per calendar year, over rows
 * that are consumers FOR VAT with a billing country in the EU other than LT.
 * Flags at EUR 7,500 (prepare destination rates) and EUR 10,000 (OSS applies
 * from the crossing sale; the current OR previous calendar year counts).
 */

import { PLATFORM_OPERATOR } from "@/lib/legal/entity-identity";

/** The seller's VAT code and country — from PLATFORM_OPERATOR only. */
export const SELLER_VAT_CODE: string = PLATFORM_OPERATOR.vatCode;
export const SELLER_COUNTRY: string = PLATFORM_OPERATOR.vatCode.slice(0, 2).toUpperCase();

/** EU member states (ISO 3166-1 alpha-2, billing-address codes). */
export const EU_COUNTRIES: ReadonlySet<string> = new Set([
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU",
  "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK",
]);

/** OSS thresholds, EUR cents, net of VAT (memo §4). */
export const OSS_PREPARE_THRESHOLD_CENTS = 750_000;
export const OSS_THRESHOLD_CENTS = 1_000_000;

export type BuyerType = "business" | "consumer";
export type VatTreatment = "domestic_standard" | "reverse_charge" | "oss_destination" | "outside_scope" | "review";
export type ViesResult = "valid" | "invalid" | "unavailable";

// ── VIES ─────────────────────────────────────────────────────────────────────

/** A VIES check: injectable (the webhook uses vies-client.ts; tests a double). */
export type ViesLookup = (vat: { countryCode: string; number: string }) => Promise<ViesResult>;

/** "DE123456789" -> { countryCode: "DE", number: "123456789" } (Greece is "EL"). */
export function parseEuVatNumber(value: unknown): { countryCode: string; number: string } | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/[\s.\-]/g, "").toUpperCase();
  const m = /^([A-Z]{2})([0-9A-Z+*]{2,14})$/.exec(v);
  if (!m) return null;
  const cc = m[1] === "GR" ? "EL" : m[1];
  return { countryCode: cc, number: m[2] };
}

/** The VIES REST answer -> our result. Anything not a clear yes/no is `unavailable`. */
export function normalizeViesResponse(body: unknown): ViesResult {
  if (!body || typeof body !== "object") return "unavailable";
  const b = body as Record<string, unknown>;
  // An ambiguous response must neither grant reverse charge nor authorize
  // removing an existing VAT number. Accept both supported response shapes.
  const positive = b.isValid === true || b.valid === true;
  const negative = b.isValid === false || b.valid === false;
  if (positive === negative) return "unavailable";
  for (const key of ["isValid", "valid"]) {
    if (key in b && typeof b[key] !== "boolean") return "unavailable";
  }
  if (b.userError != null && b.userError !== (positive ? "VALID" : "INVALID")) return "unavailable";
  if (b.error || (b.errorWrappers != null &&
      (!Array.isArray(b.errorWrappers) || b.errorWrappers.length !== 0))) return "unavailable";
  return positive ? "valid" : "invalid";
}

// ── Facts read from the paid Stripe object ───────────────────────────────────

export interface SaleFacts {
  readonly objectKind: "invoice" | "checkout_session";
  readonly objectId: string;
  readonly customerId: string | null;
  readonly subscriptionId: string | null;
  readonly paymentIntentId: string | null;
  readonly chargeId: string | null;
  readonly currency: string;
  readonly gross: number;
  readonly vat: number;
  readonly billingCountry: string | null;
  readonly euVatNumber: string | null;
  readonly metadata: Record<string, unknown>;
  /** Unix seconds of the payment (Stripe's clock). */
  readonly paidAtUnix: number | null;
}

const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const idOf = (v: unknown) =>
  str(v) ?? (v && typeof v === "object" ? str((v as Record<string, unknown>).id) : null);
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const country = (v: unknown) => {
  const s = str(v)?.toUpperCase() ?? null;
  return s && /^[A-Z]{2}$/.test(s) ? s : null;
};

function euVatFrom(list: unknown): string | null {
  if (!Array.isArray(list)) return null;
  for (const t of list) {
    const o = obj(t);
    if (o && o.type === "eu_vat" && str(o.value)) return str(o.value);
  }
  return null;
}

export function invoiceSaleReviewReason(o: Record<string, unknown>) {
  if (o.status != null && o.status !== "paid") return null;
  for (const amount of [o.pre_payment_credit_notes_amount, o.post_payment_credit_notes_amount]) {
    if (amount != null && amount !== 0) return "credit_note";
  }
  const start = num(o.starting_balance);
  if (start !== null && start > 0) return "prior_customer_balance";
  const gross = num(o.total);
  if (gross !== null && gross < 0) return "negative_invoice";
  if (gross === null || gross <= 0 || o.amount_paid !== 0) return null;
  const end = num(o.ending_balance);
  // A carry-forward or a payment below Stripe's minimum can also appear paid.
  // Only an actual decrease of existing credit proves settlement without cash.
  if (o.status === "paid" && o.amount_due === 0 && o.amount_remaining === 0 &&
      start !== null && Number.isSafeInteger(start) && start <= -gross &&
      end !== null && Number.isSafeInteger(end) && end - start === gross) return null;
  return "unverified_settlement";
}

/** A paid invoice (subscription payment). Null when it is not a paid, priced invoice. */
export function saleFactsFromInvoice(o: Record<string, unknown> | null | undefined): SaleFacts | null {
  if (!o) return null;
  const id = str(o.id);
  // Stripe's finalized total is the sale value, including VAT and discounts.
  // Cash collected can differ when a customer balance settles the invoice.
  const gross = num(o.total);
  const cash = num(o.amount_paid);
  const currency = str(o.currency)?.toLowerCase() ?? null;
  if (!id || !currency || (o.status != null && o.status !== "paid") || invoiceSaleReviewReason(o)) return null;
  if (gross === null || !Number.isSafeInteger(gross)) throw new Error("invoice_sale_total_missing_or_invalid");
  if (gross <= 0) return null;
  if (cash === null || !Number.isSafeInteger(cash) || cash < 0) throw new Error("invoice_cash_amount_missing_or_invalid");
  // VAT: post-Basil `total_taxes[].amount`, legacy `tax` / `total_tax_amounts[].amount`.
  let vat = 0;
  const totalTaxes = Array.isArray(o.total_taxes) ? o.total_taxes : Array.isArray(o.total_tax_amounts) ? o.total_tax_amounts : null;
  if (totalTaxes) {
    for (const t of totalTaxes) vat += num(obj(t)?.amount) ?? 0;
  } else {
    vat = num(o.tax) ?? 0;
  }
  const parent = obj(o.parent);
  const subDetails = obj(parent?.subscription_details) ?? obj(o.subscription_details);
  const firstLine = Array.isArray(obj(o.lines)?.data) ? obj((obj(o.lines)!.data as unknown[])[0]) : null;
  // An EMPTY line metadata (a one-time receipt invoice's line) never hides the
  // invoice's own canonical metadata.
  const nonEmpty = (v: unknown) => {
    const m = obj(v);
    return m && Object.keys(m).length > 0 ? m : null;
  };
  const metadata = obj(subDetails?.metadata) ?? nonEmpty(firstLine?.metadata) ?? obj(o.metadata) ?? {};
  // Payment: post-Basil `payments.data[].payment.payment_intent`, legacy `payment_intent` / `charge`.
  let paymentIntentId = idOf(o.payment_intent);
  const payments = obj(o.payments)?.data;
  if (!paymentIntentId && Array.isArray(payments)) {
    for (const p of payments) {
      const pi = idOf(obj(obj(p)?.payment)?.payment_intent);
      if (pi) { paymentIntentId = pi; break; }
    }
  }
  return {
    objectKind: "invoice",
    objectId: id,
    customerId: idOf(o.customer),
    subscriptionId: idOf(subDetails?.subscription) ?? idOf(o.subscription),
    paymentIntentId,
    chargeId: idOf(o.charge),
    currency,
    gross,
    vat,
    billingCountry: country(obj(o.customer_address)?.country),
    euVatNumber: euVatFrom(o.customer_tax_ids),
    metadata,
    paidAtUnix: num(obj(o.status_transitions)?.paid_at),
  };
}

/**
 * The receipt invoice Stripe creates for a ONE-TIME purchase (Checkout
 * `invoice_creation`): no subscription, and the canonical one-time marker in
 * its metadata (metadata-core `purchase_kind`). It is the SAME payment as the
 * checkout session, never a second sale.
 */
export function isOneTimeReceiptInvoice(f: SaleFacts): boolean {
  return f.objectKind === "invoice" && f.subscriptionId === null && f.metadata.purchase_kind === "one_time";
}

/** A paid one-time (payment-mode) Checkout Session. */
export function saleFactsFromSession(o: Record<string, unknown> | null | undefined): SaleFacts | null {
  if (!o) return null;
  const id = str(o.id);
  const gross = num(o.amount_total);
  const currency = str(o.currency)?.toLowerCase() ?? null;
  if (!id || gross === null || gross <= 0 || !currency || o.payment_status !== "paid") return null;
  const details = obj(o.customer_details);
  return {
    objectKind: "checkout_session",
    objectId: id,
    customerId: idOf(o.customer),
    subscriptionId: null,
    paymentIntentId: idOf(o.payment_intent),
    chargeId: null,
    currency,
    gross,
    vat: num(obj(o.total_details)?.amount_tax) ?? 0,
    billingCountry: country(obj(details?.address)?.country),
    euVatNumber: euVatFrom(details?.tax_ids),
    metadata: obj(o.metadata) ?? {},
    // NOT the session's `created` (when the checkout page was opened, up to
    // 24 h before the payment, possibly in another tax year), and not the
    // charge's `created` (when a delayed payment was STARTED). A session
    // carries no paid time of its own: the sale date is the event that says
    // it is paid — checkout.session.completed with payment_status "paid", or
    // async_payment_succeeded (buildSaleRecord falls back to the event's
    // created). The invoice path uses status_transitions.paid_at.
    paidAtUnix: null,
  };
}

// ── Location proof ───────────────────────────────────────────────────────────

/**
 * The second location proof: card issuer country and/or IP country. A conflict
 * is any known proof that differs from the billing country (or a proof with
 * no billing country at all).
 */
export function locationProof(input: {
  billingCountry: string | null;
  cardCountry: string | null;
  ipCountry: string | null;
}): { cardCountry: string | null; ipCountry: string | null; conflict: boolean } {
  const card = country(input.cardCountry);
  const ip = country(input.ipCountry);
  const proofs = [card, ip].filter((c): c is string => c !== null);
  const conflict = proofs.some((c) => c !== input.billingCountry);
  return { cardCountry: card, ipCountry: ip, conflict };
}

// ── VAT treatment ────────────────────────────────────────────────────────────

/** Is this buyer in another EU state than the seller? */
export function isCrossBorderEu(billingCountry: string | null): boolean {
  return billingCountry !== null && EU_COUNTRIES.has(billingCountry) && billingCountry !== SELLER_COUNTRY;
}

export function decideVatTreatment(input: {
  billingCountry: string | null;
  buyerType: BuyerType;
  /** null = not checked (no business VAT number, or not a cross-border business). */
  viesResult: ViesResult | null;
  /** VAT Stripe charged (smallest unit). */
  vat: number;
  /** The OSS threshold is reached counting this sale (current or previous year). */
  ossRequired: boolean;
}): { treatment: VatTreatment; vatConsumer: boolean; reviewReason: string | null } {
  const consumer = input.buyerType === "consumer";
  if (!input.billingCountry) {
    return { treatment: "review", vatConsumer: consumer, reviewReason: "no_billing_country" };
  }
  if (!EU_COUNTRIES.has(input.billingCountry)) {
    return { treatment: "outside_scope", vatConsumer: consumer, reviewReason: null };
  }
  if (input.billingCountry === SELLER_COUNTRY) {
    return {
      treatment: "domestic_standard",
      vatConsumer: consumer,
      reviewReason: input.vat > 0 ? null : "domestic_sale_without_vat",
    };
  }
  // Another EU state.
  if (input.buyerType === "business" && input.viesResult === "valid") {
    return {
      treatment: "reverse_charge",
      vatConsumer: false,
      reviewReason: input.vat === 0 ? null : "vat_charged_on_reverse_charge",
    };
  }
  // A consumer, or a business without a VIES-valid number: a consumer for VAT.
  const reviewReason =
    input.vat === 0
      ? input.viesResult === "unavailable"
        ? "zero_vat_vies_unavailable"
        : "zero_vat_without_vies_valid_number"
      : null;
  return {
    treatment: input.ossRequired ? "oss_destination" : "domestic_standard",
    vatConsumer: true,
    reviewReason,
  };
}

/** VAT rate in basis points derived from Stripe's amounts (exact for one rate). */
export function vatRateBps(net: number, vat: number): number | null {
  if (net <= 0) return vat === 0 ? 0 : null;
  return Math.round((vat / net) * 10_000);
}

// ── The row ──────────────────────────────────────────────────────────────────

export interface SaleRecordRow {
  readonly provider: "stripe";
  readonly object_kind: "invoice" | "checkout_session";
  readonly provider_object_id: string;
  readonly provider_customer_id: string | null;
  readonly provider_subscription_id: string | null;
  readonly provider_payment_intent_id: string | null;
  readonly provider_charge_id: string | null;
  readonly purchase_kind: "one_time" | "recurring";
  readonly subject_type: "organization" | "profile";
  readonly organization_id: string | null;
  readonly owner_id: string | null;
  readonly plan_key: string | null;
  readonly buyer_type: BuyerType;
  readonly test_mode: boolean;
  readonly seller_vat_code: string;
  readonly billing_country: string | null;
  readonly card_country: string | null;
  readonly ip_country: string | null;
  readonly location_conflict: boolean;
  readonly currency: string;
  readonly amount_net: number;
  readonly amount_vat: number;
  readonly amount_gross: number;
  readonly vat_rate_bps: number | null;
  readonly vat_treatment: VatTreatment;
  readonly vat_consumer: boolean;
  readonly buyer_vat_number: string | null;
  readonly vies_result: ViesResult | null;
  readonly vies_checked_at: string | null;
  readonly review_required: boolean;
  readonly review_reason: string | null;
  readonly sold_at: string;
  readonly event_id: string | null;
}

export function buildSaleRecord(input: {
  facts: SaleFacts;
  purchaseKind: "one_time" | "recurring";
  subject: { type: "organization" | "profile"; organizationId: string | null; ownerId: string | null };
  planKey: string | null;
  buyerType: BuyerType;
  testMode: boolean;
  cardCountry: string | null;
  ipCountry: string | null;
  vies: { result: ViesResult; checkedAt: string } | null;
  ossRequired: boolean;
  eventId: string | null;
  eventCreatedUnix: number | null;
  chargeId?: string | null;
}): SaleRecordRow {
  const f = input.facts;
  const net = f.gross - f.vat;
  const loc = locationProof({ billingCountry: f.billingCountry, cardCountry: input.cardCountry, ipCountry: input.ipCountry });
  const vat = decideVatTreatment({
    billingCountry: f.billingCountry,
    buyerType: input.buyerType,
    viesResult: input.vies?.result ?? null,
    vat: f.vat,
    ossRequired: input.ossRequired,
  });
  const reasons = [vat.reviewReason, loc.conflict ? "location_conflict" : null].filter((r): r is string => r !== null);
  const soldUnix = f.paidAtUnix ?? input.eventCreatedUnix;
  return {
    provider: "stripe",
    object_kind: f.objectKind,
    provider_object_id: f.objectId,
    provider_customer_id: f.customerId,
    provider_subscription_id: f.subscriptionId,
    provider_payment_intent_id: f.paymentIntentId,
    provider_charge_id: input.chargeId ?? f.chargeId,
    purchase_kind: input.purchaseKind,
    subject_type: input.subject.type,
    organization_id: input.subject.type === "organization" ? input.subject.organizationId : null,
    owner_id: input.subject.ownerId,
    plan_key: input.planKey,
    buyer_type: input.buyerType,
    test_mode: input.testMode,
    seller_vat_code: SELLER_VAT_CODE,
    billing_country: f.billingCountry,
    card_country: loc.cardCountry,
    ip_country: loc.ipCountry,
    location_conflict: loc.conflict,
    currency: f.currency,
    amount_net: net,
    amount_vat: f.vat,
    amount_gross: f.gross,
    vat_rate_bps: vatRateBps(net, f.vat),
    vat_treatment: vat.treatment,
    vat_consumer: vat.vatConsumer,
    buyer_vat_number: input.vies ? f.euVatNumber : null,
    vies_result: input.vies?.result ?? null,
    vies_checked_at: input.vies?.checkedAt ?? null,
    review_required: reasons.length > 0,
    review_reason: reasons.length > 0 ? reasons.join(",").slice(0, 200) : null,
    sold_at: new Date((soldUnix ?? 0) * 1000).toISOString(),
    event_id: input.eventId,
  };
}

// ── OSS running total ─────────────────────────────────────────────────────────

export interface OssTotalRow {
  readonly sold_at: string;
  readonly amount_net: number;
  readonly currency: string;
  readonly billing_country: string | null;
  readonly vat_consumer: boolean;
}

export interface OssYearTotal {
  readonly year: number;
  /** Net of VAT, EUR cents, consumers-for-VAT in other EU states. */
  readonly netEurCents: number;
  readonly salesCounted: number;
  /** Rows in another currency: NOT in the total — an operator must convert them. */
  readonly nonEurSales: number;
  readonly reachedPrepare: boolean; // >= EUR 7,500
  readonly reachedThreshold: boolean; // >= EUR 10,000
}

export function computeOssYearTotal(rows: readonly OssTotalRow[], year: number): OssYearTotal {
  let net = 0;
  let counted = 0;
  let nonEur = 0;
  for (const r of rows) {
    if (!r.vat_consumer || !isCrossBorderEu(r.billing_country)) continue;
    if (new Date(r.sold_at).getUTCFullYear() !== year) continue;
    if (r.currency !== "eur") {
      nonEur += 1;
      continue;
    }
    net += r.amount_net;
    counted += 1;
  }
  return {
    year,
    netEurCents: net,
    salesCounted: counted,
    nonEurSales: nonEur,
    reachedPrepare: net >= OSS_PREPARE_THRESHOLD_CENTS,
    reachedThreshold: net >= OSS_THRESHOLD_CENTS,
  };
}

/**
 * The OSS status for a calendar year: the threshold counts in the current OR
 * the previous calendar year. `ossRequiredWith(netCents)` answers whether a
 * NEW sale of that net amount is the crossing sale or a later one (memo §4).
 */
export function ossStatus(rows: readonly OssTotalRow[], year: number): {
  current: OssYearTotal;
  previous: OssYearTotal;
  prepareRates: boolean;
  ossRequired: boolean;
  ossRequiredWith: (netCents: number) => boolean;
} {
  const current = computeOssYearTotal(rows, year);
  const previous = computeOssYearTotal(rows, year - 1);
  const ossRequired = previous.reachedThreshold || current.reachedThreshold;
  return {
    current,
    previous,
    prepareRates: ossRequired || current.reachedPrepare || previous.reachedPrepare,
    ossRequired,
    ossRequiredWith: (netCents) =>
      ossRequired || current.netEurCents + Math.max(0, netCents) >= OSS_THRESHOLD_CENTS,
  };
}
