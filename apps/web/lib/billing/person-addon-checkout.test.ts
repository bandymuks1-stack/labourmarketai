/**
 * A person's add-on order on the shared mechanism, with test-only terms (the
 * real ones are unpublished, so production refuses before any of this).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  retrievePrice: vi.fn(), createCheckoutSession: vi.fn(), admit: vi.fn(), open: vi.fn(), other: vi.fn(),
  failed: vi.fn(), attach: vi.fn(), record: vi.fn(), customer: vi.fn(),
}));
vi.mock("@/lib/billing/provider", () => ({
  getBillingProvider: async () => ({ retrievePrice: m.retrievePrice, createCheckoutSession: m.createCheckoutSession }),
}));
vi.mock("@/lib/billing/checkout-admission", () => ({ admitCheckout: m.admit }));
vi.mock("@/lib/billing/checkout-operations-store", () => ({
  openCheckoutOperation: m.open, findOpenCheckoutForOtherPlan: m.other,
  markCheckoutOperationFailed: m.failed, attachProviderSession: m.attach,
}));
vi.mock("@/lib/billing/paid-terms-store", () => ({ recordPaidTermsAcceptance: m.record }));
vi.mock("@/lib/billing/customer-store", () => ({ ensureSubjectBillingCustomer: m.customer }));
vi.mock("@/lib/billing/prices", () => ({ personAddOnPriceIdFor: (s: string, i: string) => `price_${s}_${i}` }));

import { overlappingAddOns, startPersonAddOnCheckout } from "@/lib/billing/person-addon-checkout";
import { getPersonAddOn } from "@/lib/commercial/plan-catalogue";

const TERMS = { slug: "consumer-terms", version: "v1", documentSha256: "a".repeat(64), path: "/x" };
const price = (cents: number, interval = "month", taxBehavior = "inclusive") => ({
  ok: true,
  price: { id: "p", unitAmountCents: cents, currency: "eur", interval, intervalCount: 1, taxBehavior, active: true, livemode: false },
});
const start = (o: Partial<Parameters<typeof startPersonAddOnCheckout>[0]> = {}) =>
  startPersonAddOnCheckout({
    addOn: getPersonAddOn("person_ai_plus")!, user: { id: "person-1", email: "p@example.com" }, interval: "month",
    acceptedTermsVersion: "v1", immediateStartRequested: true, locale: "lt", testMode: true, terms: TERMS, ...o,
  });

beforeEach(() => {
  vi.resetAllMocks();
  m.retrievePrice.mockResolvedValue(price(299));
  m.admit.mockResolvedValue({ admit: true });
  m.other.mockResolvedValue({ kind: "none" });
  m.open.mockResolvedValue({ kind: "opened", operation: { id: "op-1", idempotencyKey: "k", expiresAt: "2026-12-10T10:45:00.000Z" } });
  m.record.mockResolvedValue({ kind: "recorded", id: "t" });
  m.customer.mockResolvedValue({ ok: true, customerId: "cus_person" });
  m.createCheckoutSession.mockResolvedValue({ ok: true, url: "https://checkout.stripe.com/c/x", sessionId: "cs_1", testMode: true });
});

const nothingWritten = () => {
  for (const f of [m.open, m.record, m.customer, m.createCheckoutSession]) expect(f).not.toHaveBeenCalled();
};

describe("startPersonAddOnCheckout", () => {
  it("with the real (unpublished) terms: refused, nothing read or written", async () => {
    expect(await start({ terms: undefined })).toEqual({ ok: false, status: 403, reason: "consumer_checkout_not_offered" });
    expect(m.retrievePrice).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("bills the person's own customer as a consumer subscription, with no organization", async () => {
    expect(await start()).toMatchObject({ ok: true, operationId: "op-1" });
    expect(m.customer.mock.calls[0][0].subject).toEqual({ type: "profile", id: "person-1" });
    const s = m.createCheckoutSession.mock.calls[0][0];
    expect(s).toMatchObject({
      planKey: "person_ai_plus", priceId: "price_person_ai_plus_month", clientReferenceId: "person-1",
      providerCustomerId: "cus_person", organizationId: null, mode: "subscription", buyerType: "consumer",
    });
    expect(s.metadata).not.toHaveProperty("organization_id");
    expect(m.record.mock.calls[0][0]).toMatchObject({ buyerType: "consumer", subjectType: "profile", consumerTerms: TERMS });
  });

  it.each([[300, "month", "inclusive"], [299, "year", "inclusive"], [299, "month", "exclusive"]])(
    "a provider price of %s/%s/%s is not the price shown: nothing written",
    async (cents, interval, tax) => {
      m.retrievePrice.mockResolvedValue(price(cents, interval, tax));
      expect(await start()).toEqual({ ok: false, status: 503, reason: "price_mismatch" });
      nothingWritten();
    },
  );

  it("the yearly price has its own operation, and an open monthly one blocks it", async () => {
    m.retrievePrice.mockResolvedValue(price(2499, "year"));
    await start({ interval: "year" });
    expect(m.open.mock.calls[0][0].planKey).toBe("person_ai_plus:year");
    expect(m.other.mock.calls[0][0].otherPlanKeys).toContain("person_ai_plus");
    m.open.mockClear();
    m.other.mockResolvedValue({ kind: "open", planKey: "person_ai_plus" });
    expect(await start({ interval: "year" })).toMatchObject({ status: 409, reason: "checkout_open_for_other_plan" });
    expect(m.open).not.toHaveBeenCalled();
  });

  it("a held bundle refuses its part (never both paid)", async () => {
    expect(overlappingAddOns(getPersonAddOn("person_ai_plus")!)).toEqual(["person_ai_cv_bundle"]);
    expect(overlappingAddOns(getPersonAddOn("person_ai_cv_bundle")!).sort()).toEqual(["person_ai_plus", "person_cv_languages"]);
    m.admit.mockImplementation(async (i: { planKey: string }) =>
      i.planKey === "person_ai_cv_bundle" ? { admit: false, reason: "subscription_exists" } : { admit: true });
    expect(await start()).toMatchObject({ status: 409, reason: "subscription_exists" });
    nothingWritten();
  });

  it.each([
    ["terms record", () => m.record.mockResolvedValue({ kind: "error", reason: "x" }), "terms_acceptance_unavailable"],
    ["own customer", () => m.customer.mockResolvedValue({ ok: false, reason: "customer_store_error" }), "checkout_unavailable"],
  ])("no %s: the operation is closed and no session exists", async (_n, arrange, reason) => {
    arrange();
    expect(await start()).toMatchObject({ ok: false, status: 503, reason });
    expect(m.failed).toHaveBeenCalledTimes(1);
    expect(m.createCheckoutSession).not.toHaveBeenCalled();
  });

  it.each([
    ["terms record", () => m.record.mockResolvedValue({ kind: "error", reason: "x" })],
    ["own customer", () => m.customer.mockResolvedValue({ ok: false, reason: "x" })],
    ["session", () => m.createCheckoutSession.mockResolvedValue({ ok: false, reason: "x" })],
  ])("a REUSED operation is never closed (no %s): its session may still be paid", async (_n, arrange) => {
    const operation = { id: "op-1", idempotencyKey: "k", expiresAt: "2026-12-10T10:45:00.000Z" };
    m.open.mockResolvedValue({ kind: "reused", operation });
    arrange();
    expect(await start()).toMatchObject({ ok: false });
    expect(m.failed).not.toHaveBeenCalled();
  });
});
