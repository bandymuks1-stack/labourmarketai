/**
 * A person's add-on order on the shared mechanism, with test-only terms (the
 * real ones are unpublished, so production refuses before any of this).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  retrievePrice: vi.fn(), createCheckoutSession: vi.fn(), admit: vi.fn(), open: vi.fn(),
  failed: vi.fn(), attach: vi.fn(), record: vi.fn(), customer: vi.fn(), resume: vi.fn(), expire: vi.fn(), sending: vi.fn(), releaseUnsent: vi.fn(),
}));
vi.mock("@/lib/billing/provider", () => ({
  getBillingProvider: async () => ({
    retrievePrice: m.retrievePrice, createCheckoutSession: m.createCheckoutSession, resumeCheckoutSession: m.resume,
  }),
}));
vi.mock("@/lib/billing/checkout-admission", () => ({ admitCheckout: m.admit }));
vi.mock("@/lib/billing/checkout-operations-store", () => ({
  openPersonAddOnCheckoutOperation: m.open,
  markCheckoutOperationFailed: m.failed, attachProviderSession: m.attach,
  expireCheckoutOperationBySession: m.expire,
  markCheckoutOperationSending: m.sending, releaseUnsentCheckoutOperation: m.releaseUnsent,
}));
vi.mock("@/lib/billing/paid-terms-store", () => ({ recordPaidTermsAcceptance: m.record }));
vi.mock("@/lib/billing/customer-store", () => ({ ensureSubjectBillingCustomer: m.customer }));
vi.mock("@/lib/billing/prices", () => ({ personAddOnPriceIdFor: (s: string, i: string) => `price_${s}_${i}` }));

import { overlappingAddOns, startPersonAddOnCheckout } from "@/lib/billing/person-addon-checkout";
import { getPersonAddOn } from "@/lib/commercial/plan-catalogue";

const TERMS = { slug: "consumer-terms", version: "v1", documentSha256: "a".repeat(64), path: "/x" };
const TEXTS = {
  lt: {
    termsVersion: "v1", acceptTerms: "fixture", withdrawalRight: "fixture", immediateStart: "fixture",
    products: { person_ai_plus: "fixture", person_cv_languages: "fixture", person_ai_cv_bundle: "fixture" },
  },
};
const price = (cents: number, interval = "month", taxBehavior = "inclusive") => ({
  ok: true,
  price: { id: "p", unitAmountCents: cents, currency: "eur", interval, intervalCount: 1, taxBehavior, active: true, livemode: false },
});
const start = (o: Partial<Parameters<typeof startPersonAddOnCheckout>[0]> = {}) =>
  startPersonAddOnCheckout({
    addOn: getPersonAddOn("person_ai_plus")!, user: { id: "person-1", email: "p@example.com" }, interval: "month",
    acceptedTermsVersion: "v1", immediateStartRequested: true, locale: "lt", testMode: true, terms: TERMS, texts: TEXTS, ...o,
  });

beforeEach(() => {
  vi.resetAllMocks();
  m.retrievePrice.mockResolvedValue(price(299));
  m.admit.mockResolvedValue({ admit: true });
  m.open.mockResolvedValue({ kind: "opened", operation: { id: "op-1", idempotencyKey: "k", expiresAt: "2026-12-10T10:45:00.000Z" } });
  m.record.mockResolvedValue({ kind: "recorded", id: "t" });
  m.customer.mockResolvedValue({ ok: true, customerId: "cus_person" });
  m.createCheckoutSession.mockResolvedValue({ ok: true, url: "https://checkout.stripe.com/c/x", sessionId: "cs_1", testMode: true });
  m.sending.mockResolvedValue(true);
  m.releaseUnsent.mockResolvedValue(undefined);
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

  it.each([
    ["no approved statements at all (production)", { texts: undefined }],
    ["none in the page's language", { locale: "de" }],
    ["none for this add-on", { texts: { lt: { ...TEXTS.lt, products: { person_cv_languages: "fixture" } } } }],
    ["statements of another terms version", { texts: { lt: { ...TEXTS.lt, termsVersion: "v0" } } }],
  ])("published terms but %s: refused, nothing read or written", async (_name, o) => {
    expect(await start(o)).toEqual({ ok: false, status: 403, reason: "consumer_checkout_not_offered" });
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

  it("the yearly price has its own operation; the month, the year and every overlap go to ONE atomic open", async () => {
    m.retrievePrice.mockResolvedValue(price(2499, "year"));
    await start({ interval: "year" });
    const call = m.open.mock.calls[0][0];
    expect(call).toMatchObject({ ownerId: "person-1", planKey: "person_ai_plus:year", priceId: "price_person_ai_plus_year", testMode: true });
    expect(call.conflictingPlanKeys).toEqual(expect.arrayContaining(["person_ai_plus", "person_ai_cv_bundle", "person_ai_cv_bundle:year"]));
    expect(call.conflictingPlanKeys).not.toContain("person_ai_plus:year");
    expect(call.productKeys).toEqual(["person_ai_plus", "person_ai_cv_bundle"]);
  });

  it.each([
    [{ kind: "conflict", planKey: "person_ai_plus" }, 409, "checkout_open_for_other_plan"],
    [{ kind: "subscription-exists", planKey: "person_ai_cv_bundle" }, 409, "subscription_exists"],
    [{ kind: "error", reason: "open_failed" }, 503, "checkout_unavailable"],
    [{ kind: ["needs", "migration"].join("-") }, 503, "checkout_unavailable"],
  ])("the atomic open answers %j: refused, nothing else written", async (answer, status, reason) => {
    m.open.mockResolvedValue(answer);
    expect(await start()).toEqual({ ok: false, status, reason });
    for (const f of [m.record, m.customer, m.createCheckoutSession, m.failed]) expect(f).not.toHaveBeenCalled();
  });

  it("two concurrent orders: only the one the database opened gets a session", async () => {
    let opened = false;
    m.open.mockImplementation(async () => {
      if (opened) return { kind: "conflict", planKey: "person_ai_plus" };
      opened = true;
      return { kind: "opened", operation: { id: "op-1", idempotencyKey: "k", expiresAt: "2026-12-10T10:45:00.000Z" } };
    });
    m.retrievePrice.mockImplementation(async (id: string) => (id.endsWith("_year") ? price(2499, "year") : price(299)));
    const [a, b] = await Promise.all([start(), start({ interval: "year" })]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(m.createCheckoutSession).toHaveBeenCalledTimes(1);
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
  ])("no %s: never sent to Stripe, so released at once (conditionally: only if still unstamped)", async (_n, arrange, reason) => {
    arrange();
    expect(await start()).toMatchObject({ ok: false, status: 503, reason });
    expect(m.releaseUnsent).toHaveBeenCalledWith("op-1", expect.any(String));
    expect(m.sending).not.toHaveBeenCalled();
    expect(m.failed).not.toHaveBeenCalled();
    expect(m.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("the request is stamped 'possibly sent' BEFORE the Stripe call", async () => {
    const order: string[] = [];
    m.sending.mockImplementation(async () => { order.push("stamp"); return true; });
    m.createCheckoutSession.mockImplementation(async () => { order.push("stripe"); return { ok: true, url: "https://x", sessionId: "cs_1" }; });
    expect(await start()).toMatchObject({ ok: true });
    expect(order).toEqual(["stamp", "stripe"]);
    expect(m.sending).toHaveBeenCalledWith("op-1");
  });

  it("released meanwhile by another request (stamp refused): no Stripe call on it", async () => {
    m.sending.mockResolvedValue(false);
    expect(await start()).toMatchObject({ ok: false, status: 503, reason: "checkout_unavailable" });
    expect(m.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("a failed session call on an OPENED operation never releases it: the session may exist at Stripe", async () => {
    m.createCheckoutSession.mockResolvedValue({ ok: false, reason: "provider_unavailable" });
    expect(await start()).toMatchObject({ ok: false, status: 400 });
    expect(m.failed).not.toHaveBeenCalled();
    expect(m.releaseUnsent).not.toHaveBeenCalled();
  });

  it("A fails after B got the URL: C reuses the SAME operation and idempotency key (never a second session)", async () => {
    const operation = { id: "op-1", idempotencyKey: "key-op-1", expiresAt: "2026-12-10T10:45:00.000Z" };
    // A opened, B reused (got the URL), A's session call then failed.
    m.open.mockResolvedValueOnce({ kind: "opened", operation })
      .mockResolvedValueOnce({ kind: "reused", operation })
      .mockResolvedValueOnce({ kind: "reused", operation });
    m.createCheckoutSession
      .mockResolvedValueOnce({ ok: false, reason: "provider_unavailable" })
      .mockResolvedValueOnce({ ok: true, sessionId: "cs_1", url: "https://checkout.example/cs_1" })
      .mockResolvedValueOnce({ ok: true, sessionId: "cs_1", url: "https://checkout.example/cs_1" });
    const a = await start();
    const b = await start();
    const c = await start();
    expect(a).toMatchObject({ ok: false });
    expect(b).toMatchObject({ ok: true, url: "https://checkout.example/cs_1" });
    expect(c).toMatchObject({ ok: true, url: "https://checkout.example/cs_1", operationId: "op-1" });
    expect(m.failed).not.toHaveBeenCalled();
    const keys = m.createCheckoutSession.mock.calls.map((c: unknown[]) => (c[0] as { idempotencyKey: string }).idempotencyKey);
    expect(new Set(keys)).toEqual(new Set(["key-op-1"]));
  });

  it.each([
    ["terms record", () => m.record.mockResolvedValue({ kind: "error", reason: "x" })],
    ["own customer", () => m.customer.mockResolvedValue({ ok: false, reason: "x" })],
    ["session", () => m.createCheckoutSession.mockResolvedValue({ ok: false, reason: "x" })],
  ])("a REUSED operation is never closed unconditionally (no %s): only the never-sent release may apply", async (_n, arrange) => {
    const operation = { id: "op-1", idempotencyKey: "k", expiresAt: "2026-12-10T10:45:00.000Z" };
    m.open.mockResolvedValue({ kind: "reused", operation });
    arrange();
    expect(await start()).toMatchObject({ ok: false });
    expect(m.failed).not.toHaveBeenCalled();
  });
});

// Review of #4053: a local expires_at is no proof the Stripe session went
// unpaid (its webhook can be late). Only Stripe's own answer releases it.
describe("an operation past its local window", () => {
  const held = { id: "op-old", idempotencyKey: "k-old", expiresAt: "2026-12-10T09:00:00.000Z", providerSessionId: "cs_old" };
  const fresh = { id: "op-new", idempotencyKey: "k-new", expiresAt: "2026-12-10T10:45:00.000Z", providerSessionId: null };

  it("Stripe says expired: closed by its session, a fresh operation opens", async () => {
    m.open.mockResolvedValueOnce({ kind: "held-expired", operation: held }).mockResolvedValueOnce({ kind: "opened", operation: fresh });
    m.resume.mockResolvedValue({ ok: true, state: "expired" });
    m.expire.mockResolvedValue("ok");
    expect(await start()).toMatchObject({ ok: true, operationId: "op-new" });
    expect(m.resume).toHaveBeenCalledWith("cs_old");
    expect(m.expire).toHaveBeenCalledWith("cs_old");
    expect(m.open).toHaveBeenCalledTimes(2);
  });

  it("Stripe says complete (the webhook is late): refused, nothing released, no new session", async () => {
    m.open.mockResolvedValue({ kind: "held-expired", operation: held });
    m.resume.mockResolvedValue({ ok: true, state: "complete" });
    expect(await start()).toMatchObject({ ok: false, status: 409, reason: "subscription_exists" });
    expect(m.expire).not.toHaveBeenCalled();
    expect(m.createCheckoutSession).not.toHaveBeenCalled();
  });

  it.each([
    ["Stripe unreachable", { ok: false, reason: "provider_unavailable" }],
    ["Stripe still open", { ok: true, state: "open", url: "https://checkout.example/cs_old" }],
  ])("%s: KEPT (not released), no new session", async (_n, answer) => {
    m.open.mockResolvedValue({ kind: "held-expired", operation: held });
    m.resume.mockResolvedValue(answer);
    expect(await start()).toMatchObject({ ok: false, status: 503, reason: "checkout_unavailable" });
    expect(m.expire).not.toHaveBeenCalled();
    expect(m.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("an OVERLAPPING operation (the other tariff) past its window is checked with Stripe too", async () => {
    const otherTariff = { ...held, id: "op-year", providerSessionId: "cs_year" };
    m.open.mockResolvedValueOnce({ kind: "held-expired", operation: otherTariff }).mockResolvedValueOnce({ kind: "opened", operation: fresh });
    m.resume.mockResolvedValue({ ok: true, state: "complete" });
    // Paid just before expiry, webhook not here yet: refused, nothing released.
    expect(await start()).toMatchObject({ ok: false, status: 409, reason: "subscription_exists" });
    expect(m.resume).toHaveBeenCalledWith("cs_year");
    expect(m.expire).not.toHaveBeenCalled();
    expect(m.open).toHaveBeenCalledTimes(1);
  });

  it("no session id to ask about: kept and blocking (ambiguous = kept, never released on the clock)", async () => {
    m.open.mockResolvedValue({ kind: "held-expired", operation: { ...held, providerSessionId: null } });
    expect(await start()).toMatchObject({ ok: false, status: 503, reason: "checkout_unavailable" });
    expect(m.resume).not.toHaveBeenCalled();
    expect(m.expire).not.toHaveBeenCalled();
  });
});
