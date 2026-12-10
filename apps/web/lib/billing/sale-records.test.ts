/**
 * Sale records (owner decision 2026-12-09, docs/billing/SELLER_AND_VAT_2026-12-09.md).
 *
 *   A. seller = PLATFORM_OPERATOR; facts parse from a paid invoice and a paid
 *      one-time session (post-Basil and legacy shapes);
 *   B. location proof + conflict flag;
 *   C. VAT treatment: reverse charge ONLY after VIES-valid; consumer-for-VAT
 *      otherwise; review on disagreement with Stripe's charged VAT;
 *   D. VIES: number parsing, response normalisation, the client with a fetch
 *      double (no live call);
 *   E. OSS running total: cross-border consumer net per calendar year, EUR
 *      7,500 / 10,000 flags, previous year counts, crossing sale;
 *   F. recordSaleFromEvent with doubles: organization invoice (business, LT),
 *      reverse charge with VIES valid / invalid, a one-time consumer sale that
 *      crosses the threshold, non-sale events skipped.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { throw new Error("no db in tests"); } }));

import { PLATFORM_OPERATOR } from "@/lib/legal/entity-identity";
import {
  OSS_PREPARE_THRESHOLD_CENTS,
  OSS_THRESHOLD_CENTS,
  SELLER_COUNTRY,
  SELLER_VAT_CODE,
  buildSaleRecord,
  computeOssYearTotal,
  decideVatTreatment,
  locationProof,
  normalizeViesResponse,
  ossStatus,
  parseEuVatNumber,
  saleFactsFromInvoice,
  saleFactsFromSession,
  type OssTotalRow,
} from "@/lib/billing/sale-record-core";
import { createViesLookup, VIES_REST_BASE } from "@/lib/billing/vies-client";
import { recordSaleFromEvent, type SaleRecordDeps } from "@/lib/billing/sale-record-apply";

const T0 = 1_800_000_000; // 2027-01-15
const ORG_INVOICE = {
  id: "in_1",
  customer: "cus_1",
  amount_paid: 11495,
  currency: "eur",
  total_taxes: [{ amount: 1995 }],
  customer_address: { country: "LT" },
  customer_tax_ids: [{ type: "eu_vat", value: "LT123456789" }],
  status_transitions: { paid_at: T0 },
  parent: {
    subscription_details: {
      subscription: "sub_1",
      metadata: { plan_key: "company_pilot", canonical_plan_key: "company_pilot", owner_id: "user-1", organization_id: "org-1" },
    },
  },
  payments: { data: [{ payment: { payment_intent: "pi_inv" } }] },
};

// -- A ------------------------------------------------------------------------
describe("A. seller and facts", () => {
  it("the seller comes from PLATFORM_OPERATOR only", () => {
    expect(SELLER_VAT_CODE).toBe(PLATFORM_OPERATOR.vatCode);
    expect(SELLER_COUNTRY).toBe("LT");
  });
  it("a paid invoice (post-Basil) -> facts", () => {
    expect(saleFactsFromInvoice(ORG_INVOICE)).toEqual({
      objectKind: "invoice", objectId: "in_1", customerId: "cus_1", subscriptionId: "sub_1",
      paymentIntentId: "pi_inv", chargeId: null, currency: "eur", gross: 11495, vat: 1995,
      billingCountry: "LT", euVatNumber: "LT123456789",
      metadata: ORG_INVOICE.parent.subscription_details.metadata, paidAtUnix: T0,
    });
  });
  it("legacy invoice shape and a zero-amount invoice", () => {
    const legacy = saleFactsFromInvoice({ id: "in_2", amount_paid: 100, currency: "EUR", tax: 0, payment_intent: "pi_2", charge: "ch_2", subscription: "sub_2" })!;
    expect(legacy).toEqual(expect.objectContaining({ vat: 0, paymentIntentId: "pi_2", chargeId: "ch_2", subscriptionId: "sub_2", currency: "eur" }));
    expect(saleFactsFromInvoice({ id: "in_3", amount_paid: 0, currency: "eur" })).toBeNull();
  });
  it("a paid one-time session -> facts", () => {
    const f = saleFactsFromSession({
      id: "cs_1", payment_status: "paid", amount_total: 299, currency: "eur", total_details: { amount_tax: 52 },
      customer_details: { address: { country: "DE" } }, payment_intent: "pi_1", created: T0, metadata: { plan_key: "x" },
    })!;
    expect(f).toEqual(expect.objectContaining({ objectKind: "checkout_session", gross: 299, vat: 52, billingCountry: "DE", paymentIntentId: "pi_1" }));
    expect(saleFactsFromSession({ id: "cs_2", payment_status: "unpaid", amount_total: 299, currency: "eur" })).toBeNull();
  });
});

// -- B ------------------------------------------------------------------------
describe("B. location proof", () => {
  it("agreeing card country: no conflict; disagreeing: conflict; unknown proofs: none", () => {
    expect(locationProof({ billingCountry: "LT", cardCountry: "lt", ipCountry: null })).toEqual({ cardCountry: "LT", ipCountry: null, conflict: false });
    expect(locationProof({ billingCountry: "LT", cardCountry: "PL", ipCountry: null }).conflict).toBe(true);
    expect(locationProof({ billingCountry: "LT", cardCountry: "LT", ipCountry: "DE" }).conflict).toBe(true);
    expect(locationProof({ billingCountry: "LT", cardCountry: null, ipCountry: null }).conflict).toBe(false);
  });
});

// -- C ------------------------------------------------------------------------
describe("C. VAT treatment", () => {
  const base = { vat: 0, ossRequired: false };
  it("reverse charge ONLY with a VIES-valid business number in another EU state", () => {
    expect(decideVatTreatment({ ...base, billingCountry: "DE", buyerType: "business", viesResult: "valid" })).toEqual({ treatment: "reverse_charge", vatConsumer: false, reviewReason: null });
    for (const viesResult of ["invalid", "unavailable", null] as const) {
      const d = decideVatTreatment({ ...base, billingCountry: "DE", buyerType: "business", viesResult });
      expect(d.treatment).toBe("domestic_standard");
      expect(d.vatConsumer).toBe(true);
      expect(d.reviewReason).not.toBeNull(); // Stripe charged 0 % without VIES-valid
    }
  });
  it("Lithuania is domestic; outside the EU is out of scope; no country is review", () => {
    expect(decideVatTreatment({ billingCountry: "LT", buyerType: "business", viesResult: null, vat: 2100, ossRequired: false })).toEqual({ treatment: "domestic_standard", vatConsumer: false, reviewReason: null });
    expect(decideVatTreatment({ billingCountry: "LT", buyerType: "consumer", viesResult: null, vat: 0, ossRequired: false }).reviewReason).toBe("domestic_sale_without_vat");
    expect(decideVatTreatment({ billingCountry: "NO", buyerType: "business", viesResult: null, vat: 0, ossRequired: false }).treatment).toBe("outside_scope");
    expect(decideVatTreatment({ billingCountry: null, buyerType: "consumer", viesResult: null, vat: 0, ossRequired: false }).treatment).toBe("review");
  });
  it("a cross-border consumer: LT VAT below the threshold, destination VAT (OSS) from the crossing sale", () => {
    expect(decideVatTreatment({ billingCountry: "FR", buyerType: "consumer", viesResult: null, vat: 52, ossRequired: false }).treatment).toBe("domestic_standard");
    expect(decideVatTreatment({ billingCountry: "FR", buyerType: "consumer", viesResult: null, vat: 52, ossRequired: true }).treatment).toBe("oss_destination");
  });
  it("VAT charged on a reverse-charge sale goes to review", () => {
    expect(decideVatTreatment({ billingCountry: "DE", buyerType: "business", viesResult: "valid", vat: 100, ossRequired: false }).reviewReason).toBe("vat_charged_on_reverse_charge");
  });
  it("a built row satisfies the database CHECKs", () => {
    const facts = saleFactsFromInvoice({ ...ORG_INVOICE, customer_address: { country: "DE" }, customer_tax_ids: [{ type: "eu_vat", value: "DE123456789" }], total_taxes: [] })!;
    const row = buildSaleRecord({
      facts, purchaseKind: "recurring", subject: { type: "organization", organizationId: "org-1", ownerId: "user-1" },
      planKey: "company_pilot", buyerType: "business", testMode: true, cardCountry: "DE", ipCountry: null,
      vies: { result: "valid", checkedAt: "2027-01-15T00:00:00.000Z" }, ossRequired: false, eventId: "evt", eventCreatedUnix: T0,
    });
    expect(row.vat_treatment).toBe("reverse_charge");
    expect(row.buyer_vat_number).toBe("DE123456789");
    expect(row.amount_gross).toBe(row.amount_net + row.amount_vat);
    expect(row.vat_rate_bps).toBe(0);
    expect(row.seller_vat_code).toBe(PLATFORM_OPERATOR.vatCode);
    expect(row.review_required).toBe(false);
  });
});

// -- D ------------------------------------------------------------------------
describe("D. VIES", () => {
  it("parses VAT numbers (Greece = EL) and normalises answers", () => {
    expect(parseEuVatNumber("de 123.456.789")).toEqual({ countryCode: "DE", number: "123456789" });
    expect(parseEuVatNumber("GR123456789")).toEqual({ countryCode: "EL", number: "123456789" });
    expect(parseEuVatNumber("x")).toBeNull();
    expect(normalizeViesResponse({ isValid: true, userError: "VALID" })).toBe("valid");
    expect(normalizeViesResponse({ isValid: false, userError: "INVALID" })).toBe("invalid");
    expect(normalizeViesResponse({ isValid: false, userError: "MS_UNAVAILABLE" })).toBe("unavailable");
    expect(normalizeViesResponse(null)).toBe("unavailable");
  });
  it("the client calls the EC REST URL through the injected fetch (no live call)", async () => {
    const fetchDouble = vi.fn(async () => new Response(JSON.stringify({ isValid: true, userError: "VALID" }), { status: 200 }));
    const lookup = createViesLookup(fetchDouble as unknown as typeof fetch);
    expect(await lookup({ countryCode: "DE", number: "123456789" })).toBe("valid");
    expect((fetchDouble.mock.calls[0] as unknown[])[0]).toBe(`${VIES_REST_BASE}/DE/vat/123456789`);
  });
  it("network failure, HTTP error or a malformed number -> unavailable", async () => {
    expect(await createViesLookup((async () => { throw new Error("down"); }) as unknown as typeof fetch)({ countryCode: "DE", number: "1234" })).toBe("unavailable");
    expect(await createViesLookup((async () => new Response("", { status: 503 })) as unknown as typeof fetch)({ countryCode: "DE", number: "1234" })).toBe("unavailable");
    const never = vi.fn();
    expect(await createViesLookup(never as unknown as typeof fetch)({ countryCode: "D1", number: "../x" })).toBe("unavailable");
    expect(never).not.toHaveBeenCalled();
  });
});

// -- E ------------------------------------------------------------------------
describe("E. OSS running total", () => {
  const row = (iso: string, net: number, country: string | null, extra: Partial<OssTotalRow> = {}): OssTotalRow => ({
    sold_at: iso, amount_net: net, currency: "eur", billing_country: country, vat_consumer: true, ...extra,
  });
  it("counts only consumers-for-VAT in other EU states, in EUR, in that calendar year", () => {
    const rows = [
      row("2027-02-01T00:00:00Z", 400_000, "DE"),
      row("2027-03-01T00:00:00Z", 400_000, "FR"),
      row("2027-03-02T00:00:00Z", 999_999, "LT"), // domestic: not counted
      row("2027-03-03T00:00:00Z", 999_999, "US"), // outside the EU
      row("2027-03-04T00:00:00Z", 999_999, "DE", { vat_consumer: false }), // reverse charge
      row("2026-12-31T23:59:59Z", 999_999, "DE"), // previous year
      row("2027-03-05T00:00:00Z", 5_000, "DE", { currency: "usd" }),
    ];
    expect(computeOssYearTotal(rows, 2027)).toEqual({
      year: 2027, netEurCents: 800_000, salesCounted: 2, nonEurSales: 1, reachedPrepare: true, reachedThreshold: false,
    });
    expect(OSS_PREPARE_THRESHOLD_CENTS).toBe(750_000);
    expect(OSS_THRESHOLD_CENTS).toBe(1_000_000);
  });
  it("the previous calendar year counts; the crossing sale and every later one are OSS", () => {
    const prevYear = ossStatus([row("2026-06-01T00:00:00Z", 1_000_000, "DE")], 2027);
    expect(prevYear.ossRequired).toBe(true);
    expect(prevYear.ossRequiredWith(1)).toBe(true);
    const close = ossStatus([row("2027-06-01T00:00:00Z", 999_000, "DE")], 2027);
    expect(close.ossRequired).toBe(false);
    expect(close.prepareRates).toBe(true);
    expect(close.ossRequiredWith(999)).toBe(false);
    expect(close.ossRequiredWith(1_000)).toBe(true);
  });
});

// -- F ------------------------------------------------------------------------
function deps(over: Partial<SaleRecordDeps> = {}): SaleRecordDeps & { insert: ReturnType<typeof vi.fn>; vies: ReturnType<typeof vi.fn> } {
  return {
    vies: vi.fn(async () => "valid" as const),
    insert: vi.fn(async () => "ok" as const),
    readOssTotal: vi.fn(async () => ({ ok: true as const, status: ossStatus([], 2027) })),
    now: () => new Date("2027-01-15T08:00:00.000Z"),
    ...over,
  } as never;
}
const provider = { retrievePaymentLocation: vi.fn(async () => ({ ok: true as const, chargeId: "ch_9", cardCountry: "LT" })) };

describe("F. recordSaleFromEvent (doubles only)", () => {
  it("an organization plan invoice in Lithuania: business, domestic, card proof, no VIES call", async () => {
    const d = deps();
    const out = await recordSaleFromEvent({ id: "evt_1", type: "invoice.paid", testMode: true, created: T0, object: ORG_INVOICE }, provider, d);
    expect(out).toEqual({ kind: "recorded", result: "ok", ossCrossed: null });
    expect(d.vies).not.toHaveBeenCalled();
    expect(d.insert.mock.calls[0][0]).toEqual(expect.objectContaining({
      object_kind: "invoice", provider_object_id: "in_1", purchase_kind: "recurring", subject_type: "organization",
      organization_id: "org-1", owner_id: "user-1", buyer_type: "business", billing_country: "LT", card_country: "LT",
      location_conflict: false, amount_net: 9500, amount_vat: 1995, amount_gross: 11495, vat_rate_bps: 2100,
      vat_treatment: "domestic_standard", vat_consumer: false, provider_charge_id: "ch_9", provider_payment_intent_id: "pi_inv",
      seller_vat_code: PLATFORM_OPERATOR.vatCode, review_required: false,
    }));
  });
  const deInvoice = { ...ORG_INVOICE, total_taxes: [], customer_address: { country: "DE" }, customer_tax_ids: [{ type: "eu_vat", value: "DE123456789" }] };
  it("a German business: reverse charge after VIES valid (result + time recorded)", async () => {
    const d = deps();
    await recordSaleFromEvent({ id: "evt_2", type: "invoice.paid", testMode: true, created: T0, object: deInvoice }, provider, d);
    expect(d.vies).toHaveBeenCalledWith({ countryCode: "DE", number: "123456789" });
    expect(d.insert.mock.calls[0][0]).toEqual(expect.objectContaining({
      vat_treatment: "reverse_charge", vies_result: "valid", vies_checked_at: "2027-01-15T08:00:00.000Z", buyer_vat_number: "DE123456789",
    }));
  });
  it("VIES invalid: never reverse charge — consumer for VAT and flagged for review", async () => {
    const d = deps({ vies: vi.fn(async () => "invalid" as const) });
    await recordSaleFromEvent({ id: "evt_3", type: "invoice.paid", testMode: true, created: T0, object: deInvoice }, provider, d);
    expect(d.insert.mock.calls[0][0]).toEqual(expect.objectContaining({
      vat_treatment: "domestic_standard", vat_consumer: true, vies_result: "invalid", review_required: true,
    }));
  });
  it("a one-time consumer sale into France that crosses EUR 10,000 is OSS-taxed and reported", async () => {
    vi.resetModules();
    vi.doMock("@/lib/commercial/plan-catalogue", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/lib/commercial/plan-catalogue")>();
      const fixture = [{ ...actual.PERSON_ADDON_CATALOGUE[0], slug: "person_once", billing: "one_time", launch: "sellable", blockedBy: [] }];
      return {
        ...actual,
        PERSON_ADDON_CATALOGUE: fixture,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        getPersonAddOn: (slug: string, catalogue: any = fixture) => actual.getPersonAddOn(slug, catalogue),
        productKindOf: (slug: string) => (slug === "person_once" ? "addon" : actual.productKindOf(slug)),
      };
    });
    const apply = await import("@/lib/billing/sale-record-apply");
    const core = await import("@/lib/billing/sale-record-core");
    const d = deps({
      readOssTotal: vi.fn(async () => ({ ok: true as const, status: core.ossStatus([{ sold_at: "2027-01-01T00:00:00Z", amount_net: 999_900, currency: "eur", billing_country: "DE", vat_consumer: true }], 2027) })),
    });
    const out = await apply.recordSaleFromEvent({
      id: "evt_4", type: "checkout.session.completed", testMode: true, created: T0,
      object: {
        id: "cs_1", mode: "payment", payment_status: "paid", amount_total: 299, currency: "eur", total_details: { amount_tax: 50 },
        customer_details: { address: { country: "FR" } }, payment_intent: "pi_1", client_reference_id: "person-1", created: T0,
        metadata: { plan_key: "person_once", canonical_plan_key: "person_once", owner_id: "person-1", purchase_kind: "one_time" },
      },
    }, provider, d);
    expect(out).toEqual({ kind: "recorded", result: "ok", ossCrossed: "threshold" });
    expect(d.vies).not.toHaveBeenCalled();
    expect(d.insert.mock.calls[0][0]).toEqual(expect.objectContaining({
      purchase_kind: "one_time", subject_type: "profile", organization_id: null, buyer_type: "consumer",
      vat_treatment: "oss_destination", vat_consumer: true, amount_net: 249, location_conflict: true, // card LT vs billing FR
    }));
    vi.doUnmock("@/lib/commercial/plan-catalogue");
  });
  it("subscription sessions, unpaid invoices and other events are not sales", async () => {
    const d = deps();
    expect((await recordSaleFromEvent({ id: "e", type: "checkout.session.completed", testMode: true, created: T0, object: { id: "cs", mode: "subscription" } }, provider, d)).kind).toBe("skipped");
    expect((await recordSaleFromEvent({ id: "e", type: "invoice.paid", testMode: true, created: T0, object: { id: "in", amount_paid: 0 } }, provider, d)).kind).toBe("skipped");
    expect((await recordSaleFromEvent({ id: "e", type: "customer.subscription.updated", testMode: true, created: T0, object: {} }, provider, d)).kind).toBe("skipped");
    expect(d.insert).not.toHaveBeenCalled();
  });
});
