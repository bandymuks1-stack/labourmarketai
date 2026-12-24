/**
 * Checkout route — billing safety v1 behaviour, every collaborator mocked.
 *
 *   - amount authority: the body may carry ONLY planKey — a supplied price,
 *     amount or currency is rejected 400 before any collaborator runs; the
 *     price id handed to the provider is the SERVER's env slot;
 *   - admission: a blocking local subscription → 409 subscription_exists and
 *     NO provider session; an unreadable state → 503, no session;
 *   - operation identity: the provider receives the operation-derived
 *     idempotency key + the operation's expires_at; a reused operation hands
 *     Stripe the SAME key; a failed provider call closes the operation;
 *   - degrade: needs-migration on the operations table → legacy deterministic
 *     key, no expires_at; an unreadable operations store → 503, no session;
 *   - pre-charge price check (FN-7.15): the configured price must equal the
 *     catalogue (plans figure, EUR, month, exclusive) BEFORE admission, the
 *     operation row, the customer and the session; a mismatch → 503
 *     price_mismatch, an unreadable figure or price → 503 checkout_unavailable.
 */
import { mockOrganizationTax, taxableBinding } from "@/lib/test/organization-tax-fixture";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const supa = vi.hoisted(() => ({
  user: { id: "user-1", email: "o@example.com" } as { id: string; email: string } | null,
  roles: [{ role: "company" }],
}));
const trialSwitch = vi.hoisted(() => ({ on: true }));
const readLivePaymentsEnabled = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/commercial/live-payments-flag", () => ({ readLivePaymentsEnabled }));
const billingMode = vi.hoisted(() => ({ test: false }));
// OI-189: the plan row (public.plans via public_plans_v1) is active in these scenarios.
vi.mock("@/lib/billing/orderable-plans", () => ({
  readPaidPlanRowActive: vi.fn(async () => true),
  isPaidPlanOrderableNow: vi.fn(async () => true),
  readOrderablePaidPlanKeys: vi.fn(async () => ["company_pilot"]),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: supa.user } }) },
    from: () => ({ select: () => ({ eq: async () => ({ data: supa.roles }) }) }),
  })),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" }),
  getBillingConfigFor: () => ({ state: billingMode.test ? "stripe_test" : "stripe_live", reason: "ok", testMode: billingMode.test, paymentsEnabled: true, mode: billingMode.test ? "test" : "live" }),
  billingTrialEnabled: () => trialSwitch.on,
}));
// The terms are published in these scenarios; the draft case sets it to false.
const termsPublished = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/legal/paid-terms", () => ({
  isPaidTermsPublished: () => termsPublished.on,
  paidOrdersOpen: (c: { testMode: boolean }) => c.testMode || termsPublished.on,
}));
vi.mock("@/lib/billing/prices", () => ({
  personAddOnPriceIdFor: () => "price_ADDON",
  testPriceIdFor: (k: string) => ["company_pilot", "company_business", "company_premium"].includes(k) ? "price_SERVER" : null,
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => ({ subject: { type: "organization", id: "org-1" }, payerProfileId: "user-1", billingAuthority: true, role: "owner" })),
}));
vi.mock("@/lib/billing/customer-store", () => ({ ensureBillingCustomer: vi.fn(async () => ({ ok: true, customerId: "cus_1" })), ensureSubjectBillingCustomer: vi.fn(async () => ({ ok: true, customerId: "cus_1" })) }));
vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: vi.fn(), checkoutSessionEndedUnpaid: vi.fn(async () => false) }));
const plansRead = vi.hoisted(() => ({
  rows: [{ slug: "business", name_lt: null, name_en: null, price_eur_monthly: 95 }] as
    | { slug: string; name_lt: string | null; name_en: string | null; price_eur_monthly: number | null }[]
    | null,
}));
vi.mock("@/lib/marketing/plans", () => ({ getPlans: vi.fn(async () => plansRead.rows) }));
vi.mock("@/lib/billing/checkout-admission", () => ({ admitCheckout: vi.fn(), readTrialHistory: vi.fn(async () => "has_history") }));
vi.mock("@/lib/billing/paid-terms-store", () => ({ recordPaidTermsAcceptance: vi.fn() }));
vi.mock("@/lib/billing/checkout-operations-store", () => ({
  openCheckoutOperation: vi.fn(),
  findOpenCheckoutForOtherPlan: vi.fn(async () => ({ kind: "none" })),
  closeEndedOrganizationCheckouts: vi.fn(async () => 0),
  attachProviderSession: vi.fn(async () => true),
  markCheckoutOperationFailed: vi.fn(async () => undefined),
  markCheckoutOperationFailedWithoutSession: vi.fn(async () => undefined),
}));

import { getBillingProvider } from "@/lib/billing/provider";
import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { admitCheckout } from "@/lib/billing/checkout-admission";
import { ensureBillingCustomer, ensureSubjectBillingCustomer } from "@/lib/billing/customer-store";
import {
  attachProviderSession,
  findOpenCheckoutForOtherPlan,
  markCheckoutOperationFailed,
  markCheckoutOperationFailedWithoutSession,
  openCheckoutOperation,
} from "@/lib/billing/checkout-operations-store";
import { recordPaidTermsAcceptance } from "@/lib/billing/paid-terms-store";
import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";
import { POST } from "@/app/api/billing/test-checkout/route";

const admit = vi.mocked(admitCheckout);
const open = vi.mocked(openCheckoutOperation);
const recordTerms = vi.mocked(recordPaidTermsAcceptance);
const CONSENT = { acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true };
const createSession = vi.fn();
const retrievePrice = vi.fn();
const MATCHING_PRICE = {
  id: "price_SERVER", unitAmountCents: 9500, currency: "eur", interval: "month", intervalCount: 1,
  taxBehavior: "exclusive", active: true, livemode: false,
};

const OP = {
  id: "op-1",
  ownerId: "user-1",
  scopeKey: "organization:org-1",
  planKey: "company_pilot",
  idempotencyKey: "co2_organization_org-1_company_pilot_op-1",
  expiresAt: "2026-09-05T10:45:00.000Z",
  providerSessionId: null,
};

/** Posts with the two OI-188 declarations unless the body is raw or `bare`. */
function post(body: unknown, opts: { bare?: boolean } = {}): Promise<Response> {
  const payload = typeof body === "string" || opts.bare ? body : { ...CONSENT, ...(body as object) };
  return POST(new Request("http://localhost/api/billing/test-checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  billingMode.test = false;
  supa.user = { id: "user-1", email: "o@example.com" };
  vi.mocked(getBillingProvider).mockResolvedValue({
    id: "stripe_live", active: true, ...mockOrganizationTax, createCheckoutSession: createSession, retrievePrice,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  createSession.mockResolvedValue({ ok: true, url: "https://checkout.stripe.com/c/x", sessionId: "cs_1", testMode: false });
  admit.mockResolvedValue({ admit: true, reason: "no_local_subscription" });
  open.mockResolvedValue({ kind: "opened", operation: OP });
  recordTerms.mockResolvedValue({ kind: "recorded", id: "acc-1" });
  retrievePrice.mockResolvedValue({ ok: true, price: MATCHING_PRICE });
  plansRead.rows = [{ slug: "business", name_lt: null, name_en: null, price_eur_monthly: 95 }];
});

describe("caller requires TEST mode", () => {
  it("refuses a LIVE organization before any billing interaction", async () => {
    const response = await post({ planKey: "company_pilot", requireTestMode: true });
    expect(response.status).toBe(412);
    expect(await response.json()).toEqual({ ok: false, reason: "test_mode_required" });
    for (const fn of [getBillingProvider, admit, open, recordTerms, createSession]) expect(fn).not.toHaveBeenCalled();
  });

  it("a member of the admitted TEST organization is refused without manage-billing", async () => {
    billingMode.test = true;
    vi.mocked(resolveBillingSubject).mockResolvedValueOnce({
      subject: { type: "organization", id: "org-1" }, payerProfileId: "user-1", role: "member", billingAuthority: false,
    });
    const response = await post({ planKey: "company_pilot", requireTestMode: true });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ ok: false, testMode: true, reason: "not_organization_member" });
    for (const fn of [getBillingProvider, admit, open, recordTerms, createSession]) expect(fn).not.toHaveBeenCalled();
  });

  it("in TEST the same request still needs consent and rejects a duplicate", async () => {
    billingMode.test = true;
    const provider = await vi.mocked(getBillingProvider).getMockImplementation()!();
    vi.mocked(getBillingProvider).mockResolvedValue({ ...provider, id: "stripe_test" });
    const request = { planKey: "company_pilot", requireTestMode: true };
    const missingConsent = await post(request, { bare: true });
    expect((await missingConsent.json()).reason).toBe("terms_not_accepted");
    expect(admit).not.toHaveBeenCalled();
    admit.mockResolvedValue({ admit: false, reason: "subscription_exists", localStatus: "active", provider: "confirmed_live" });
    const response = await post(request);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ ok: false, reason: "subscription_exists", testMode: true });
    for (const fn of [open, recordTerms, createSession]) expect(fn).not.toHaveBeenCalled();
  });
});

describe("amount authority — the browser never supplies a price", () => {
  it("a body carrying priceId / amount / currency is rejected 400 before anything runs", async () => {
    for (const extra of [{ requireTestMode: false }, { requireTestMode: "true" }, { priceId: "price_evil" }, { amount: 1 }, { currency: "eur" }, { price: 1 }]) {
      const res = await post({ planKey: "company_pilot", ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect((await res.json()).reason).toBe("bad_request");
    }
    expect(admit).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it("the provider receives the SERVER-resolved price id only", async () => {
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(200);
    expect(readLivePaymentsEnabled).toHaveBeenCalledOnce();
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(createSession.mock.calls[0][0]).toEqual(expect.objectContaining({ priceId: "price_SERVER", planKey: "company_pilot" }));
  });
});

it.each(["company_pilot", "company_business", "company_premium"])("refuses LIVE %s before provider access or writes when the owner flag is off", async (planKey) => {
  readLivePaymentsEnabled.mockResolvedValueOnce(false);
  const res = await post({ planKey });
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ ok: false, reason: "live_not_enabled", testMode: false });
  for (const action of [getBillingProvider, admit, ensureBillingCustomer, ensureSubjectBillingCustomer, open, recordTerms, createSession]) {
    expect(action).not.toHaveBeenCalled();
  }
});

describe("M3: a restricted key without Prices: Read is named to the operator", () => {
  it("503 for the buyer, one clear error line with the permission and no key material", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    retrievePrice.mockResolvedValue({ ok: false, reason: "The key rk_live_x lacks access", missingPermission: true });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toBe("checkout_unavailable");
    const line = err.mock.calls.flat().join(" ");
    expect(line).toContain('"Prices: Read"');
    expect(line).not.toContain("rk_live");
    err.mockRestore();
  });
});

describe("LIVE orders wait for the published terms (OI-192)", () => {
  it("draft → 503 terms_not_published: no price read, no record, no operation, no session", async () => {
    termsPublished.on = false;
    try {
      const res = await post({ planKey: "company_pilot" });
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ ok: false, reason: "terms_not_published", testMode: false });
      for (const f of [retrievePrice, admit, open, recordTerms, createSession]) expect(f).not.toHaveBeenCalled();
    } finally {
      termsPublished.on = true;
    }
    expect((await post({ planKey: "company_pilot" })).status).toBe(200);
  });
});

describe("admission — one active subscription per subject + plan", () => {
  it("the retired pilot pass no longer blocks the subscription order: no pilot_pass_active refusal exists (FN-7.6)", async () => {
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(200);
    // OI-189: the START order is admitted, then the other paid organization
    // plans are checked (one paid plan per organization) — 1 + 2 reads.
    expect(admit.mock.calls[0][0]).toEqual(expect.objectContaining({ planKey: "company_pilot" }));
    const src = readFileSync(join(__dirname, "..", "..", "app", "api", "billing", "test-checkout", "route.ts"), "utf8");
    expect(src).not.toContain("pilot_pass_active");
    expect(src).not.toContain("billingPilotPassEnabled");
  });

  it("subscription_exists → 409, NO operation opened, NO provider session", async () => {
    admit.mockResolvedValue({ admit: false, reason: "subscription_exists", localStatus: "active", provider: "confirmed_live" });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.reason).toBe("subscription_exists");
    expect(body.subscriptionStatus).toBe("active");
    expect(open).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it("unreadable local state → 503 checkout_unavailable, NO session", async () => {
    admit.mockResolvedValue({ admit: false, reason: "checkout_unavailable", cause: "store_error" });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("admission is evaluated for the ORGANIZATION scope the server resolved, in the adapter's mode", async () => {
    await post({ planKey: "company_pilot" });
    expect(admit).toHaveBeenCalledWith(expect.objectContaining({
      scope: { type: "organization", id: "org-1" }, planKey: "company_pilot", testMode: false,
    }));
  });
});

describe("S1 (review of #4056) — no second paid organization subscription", () => {
  const otherOpen = vi.mocked(findOpenCheckoutForOtherPlan);

  it("another paid plan's checkout still open for the organization → 409, NO operation, NO session", async () => {
    otherOpen.mockResolvedValueOnce({ kind: "open", planKey: "company_business" });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("checkout_open_for_other_plan");
    expect(otherOpen.mock.calls[0][0]).toEqual({
      scope: { type: "organization", id: "org-1" },
      testMode: false,
      otherPlanKeys: ["company_business", "company_premium"],
    });
    expect(open).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it("the open-checkout state cannot be read → 503 (fail closed), NO session", async () => {
    otherOpen.mockResolvedValueOnce({ kind: "error" });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("another paid plan's LIVE subscription → 409 plan_change_required (unchanged)", async () => {
    admit.mockImplementation(async (a: { planKey: string }) =>
      a.planKey === "company_business"
        ? { admit: false, reason: "subscription_exists", localStatus: "active", provider: "confirmed_live" }
        : { admit: true, reason: "no_local_subscription" },
    );
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("plan_change_required");
    expect(createSession).not.toHaveBeenCalled();
  });
});

describe("a plan paid by invoice given while the checkout opens", () => {
  const givenAfterOpen = () => {
    let given = false;
    open.mockImplementation(async () => { given = true; return { kind: "opened", operation: OP }; });
    admit.mockImplementation(async (a: { planKey: string }) =>
      given && a.planKey === "company_business"
        ? { admit: false, reason: "subscription_exists", localStatus: "active", provider: "invoice_plan" }
        : { admit: true, reason: "no_local_subscription" },
    );
  };
  it("409, its operation is closed, no terms record, NO session", async () => {
    givenAfterOpen();
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("subscription_exists");
    expect(markCheckoutOperationFailed).toHaveBeenCalledWith("op-1", "subscription_exists");
    expect(recordTerms).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });
});

describe("operation identity → Stripe idempotency key + expires_at", () => {
  it("an opened operation hands the provider ITS key and ITS window; the session is attached to it", async () => {
    const res = await post({ planKey: "company_pilot" });
    const body = await res.json();
    expect(body).toEqual(expect.objectContaining({ ok: true, operationId: "op-1", reused: false }));
    const input = createSession.mock.calls[0][0];
    expect(input.idempotencyKey).toBe(OP.idempotencyKey);
    expect(input.expiresAt).toBe(Math.floor(Date.parse(OP.expiresAt) / 1000));
    expect(attachProviderSession).toHaveBeenCalledWith("op-1", "cs_1");
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: "user-1", organizationId: "org-1", planKey: "company_pilot", priceId: "price_SERVER", testMode: false,
      scope: { type: "organization", id: "org-1" },
    }));
  });

  it("rechecks the current tax binding and resumes the same attached session", async () => {
    open.mockResolvedValue({ kind: "reused", operation: { ...OP, providerSessionId: "cs_bound" } });
    const res = await post({ planKey: "company_pilot" });
    expect(await res.json()).toMatchObject({ ok: true, reused: true, url: "https://checkout.stripe.com/c/existing" });
    expect(createSession).not.toHaveBeenCalled();
  });

  it("M1: a COLLEAGUE's open operation → 409 checkout_open_by_colleague, no session, no acceptance, nothing closed", async () => {
    open.mockResolvedValue({ kind: "reused", operation: { ...OP, ownerId: "user-2" } });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("checkout_open_by_colleague");
    expect(createSession).not.toHaveBeenCalled();
    expect(recordTerms).not.toHaveBeenCalled();
    expect(markCheckoutOperationFailed).not.toHaveBeenCalled();
  });

  it("M1: a failure on a REUSED operation never closes it (its payable session may exist)", async () => {
    open.mockResolvedValue({ kind: "reused", operation: OP });
    createSession.mockResolvedValue({ ok: false, reason: "idempotency_error" });
    expect((await post({ planKey: "company_pilot" })).status).toBe(503);
    expect(createSession).not.toHaveBeenCalled();
    recordTerms.mockResolvedValue({ kind: "error" } as never);
    expect((await post({ planKey: "company_pilot" })).status).toBe(503);
    expect(markCheckoutOperationFailed).not.toHaveBeenCalled();
  });

  it("a provider refusal closes the operation (fresh identity next time) and answers 400", async () => {
    createSession.mockResolvedValue({ ok: false, reason: "idempotency_error" });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(400);
    expect(markCheckoutOperationFailedWithoutSession).toHaveBeenCalledWith("op-1", "idempotency_error");
    expect(attachProviderSession).not.toHaveBeenCalled();
  });

  it("a checkout the owner's trial switch made trial-less gets its own key (no replay with other terms)", async () => {
    trialSwitch.on = false;
    try {
      const { readTrialHistory } = await import("@/lib/billing/checkout-admission");
      vi.mocked(readTrialHistory).mockResolvedValueOnce("none");
      open.mockResolvedValue({ kind: "opened", operation: OP });
      await post({ planKey: "company_pilot" });
      expect(createSession.mock.calls[0][0].idempotencyKey).toBe(`${OP.idempotencyKey}_nt`);
    } finally {
      trialSwitch.on = true;
    }
  });

  it("requires the scoped operation to bind an organization tax decision", async () => {
    open.mockResolvedValue({ kind: "needs-migration" });
    expect((await post({ planKey: "company_pilot" })).status).toBe(503);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("an unreadable operations store → 503, NO session (no identity, no checkout)", async () => {
    open.mockResolvedValue({ kind: "error", reason: "insert_failed" });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect(createSession).not.toHaveBeenCalled();
  });
});

describe("gates that precede everything (unchanged)", () => {
  it("unauthenticated → 401 and no collaborator runs", async () => {
    supa.user = null;
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(401);
    expect(readLivePaymentsEnabled).not.toHaveBeenCalled();
    expect(admit).not.toHaveBeenCalled();
  });

  it("a deferred plan is refused before admission", async () => {
    const res = await post({ planKey: "worker_plus" });
    expect(res.status).toBe(400);
    expect(admit).not.toHaveBeenCalled();
  });
});

describe("Paid Services Terms + business buyer (OI-188) — the server is authoritative", () => {
  it("no terms acceptance → 400 terms_not_accepted; nothing recorded, no operation, no session", async () => {
    const res = await post({ planKey: "company_pilot" }, { bare: true });
    expect(res.status).toBe(400);
    expect((await res.json()).reason).toBe("terms_not_accepted");
    expect(recordTerms).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it("another terms version (an old tab) → 409 terms_version_stale, no session", async () => {
    const res = await post({ planKey: "company_pilot", acceptedTermsVersion: "2026-10-27.v1" });
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("terms_version_stale");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("no business-buyer confirmation (absent or false) → 400 business_buyer_required, no session", async () => {
    for (const businessBuyerConfirmed of [undefined, false]) {
      const res = await post({ planKey: "company_pilot", acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed }, { bare: true });
      expect(res.status).toBe(400);
      expect((await res.json()).reason).toBe("business_buyer_required");
    }
    expect(recordTerms).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it("a non-boolean confirmation is a bad request (strict schema)", async () => {
    const res = await post({ planKey: "company_pilot", businessBuyerConfirmed: "yes" });
    expect(res.status).toBe(400);
    expect((await res.json()).reason).toBe("bad_request");
  });

  it("the acceptance is recorded for the org + user + operation BEFORE the provider session is created", async () => {
    const res = await post({ planKey: "company_pilot", locale: "lt" });
    expect(res.status).toBe(200);
    expect(recordTerms).toHaveBeenCalledWith({
      subjectType: "organization", organizationId: "org-1", userId: "user-1", buyerType: "business",
      planKey: "company_pilot", locale: "lt", testMode: false, checkoutOperationId: "op-1",
    });
    expect(recordTerms.mock.invocationCallOrder[0]).toBeLessThan(createSession.mock.invocationCallOrder[0]);
  });

  it("the organization plan is a BUSINESS purchase; the client cannot choose a buyer or subject type (OI-193)", async () => {
    for (const extra of [{ buyerType: "consumer" }, { subjectType: "profile" }]) {
      const res = await post({ planKey: "company_pilot", ...extra });
      expect(res.status).toBe(400);
      expect((await res.json()).reason).toBe("bad_request");
    }
    expect(recordTerms).not.toHaveBeenCalled();
  });

  it("an inactive or made-up locale is stored as null, never trusted", async () => {
    await post({ planKey: "company_pilot", locale: "xx" });
    expect(recordTerms.mock.calls[0][0].locale).toBeNull();
  });

  it("acceptance not stored (table absent or write error) → 503, operation closed, NO session", async () => {
    // 42P01 = the table is not applied yet; 42501 = a refused write.
    for (const r of [{ kind: "error" as const, reason: "42P01" }, { kind: "error" as const, reason: "42501" }]) {
      vi.clearAllMocks();
      open.mockResolvedValue({ kind: "opened", operation: OP });
      admit.mockResolvedValue({ admit: true, reason: "no_local_subscription" });
      recordTerms.mockResolvedValue(r);
      const res = await post({ planKey: "company_pilot" });
      expect(res.status).toBe(503);
      expect((await res.json()).reason).toBe("terms_acceptance_unavailable");
      expect(markCheckoutOperationFailed).toHaveBeenCalledWith("op-1", "terms_acceptance_unavailable");
      expect(createSession).not.toHaveBeenCalled();
    }
  });
});

describe("pre-charge price check (FN-7.15) — refuse BEFORE the charge, write nothing", () => {
  function expectNothingWritten(): void {
    expect(admit).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(ensureBillingCustomer).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
    expect(attachProviderSession).not.toHaveBeenCalled();
    expect(markCheckoutOperationFailed).not.toHaveBeenCalled();
  }

  it("a matching price → the checkout proceeds; the SERVER price id is the one read", async () => {
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(200);
    expect(retrievePrice).toHaveBeenCalledTimes(1);
    expect(retrievePrice).toHaveBeenCalledWith("price_SERVER");
    expect(createSession).toHaveBeenCalledTimes(1);
    // the check runs before admission
    expect(retrievePrice.mock.invocationCallOrder[0]).toBeLessThan(admit.mock.invocationCallOrder[0]);
  });

  it.each([
    ["archived price", { active: false }, "inactive"],
    ["unit amount (old figure)", { unitAmountCents: 9900 }, "unit_amount"],
    ["currency", { currency: "usd" }, "currency"],
    ["interval (yearly)", { interval: "year" }, "interval"],
    ["interval (one-time price)", { interval: null, intervalCount: null }, "interval"],
    ["interval count", { intervalCount: 3 }, "interval"],
    ["tax behaviour (inclusive)", { taxBehavior: "inclusive" }, "tax_behavior"],
    ["tax behaviour (unspecified)", { taxBehavior: "unspecified" }, "tax_behavior"],
  ])("mismatch on %s → 503 price_mismatch, nothing written", async (_name, over, kind) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      retrievePrice.mockResolvedValue({ ok: true, price: { ...MATCHING_PRICE, ...over } });
      const res = await post({ planKey: "company_pilot" });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ ok: false, reason: "price_mismatch", testMode: false });
      expectNothingWritten();
      // the log names the plan and the mismatch kind only — no price id
      expect(warn).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(warn.mock.calls[0]);
      expect(logged).toContain(kind);
      expect(logged).not.toContain("price_SERVER");
    } finally {
      warn.mockRestore();
    }
  });

  it("the catalogue figure changed but the provider price did not → refused (the page and the charge never disagree)", async () => {
    plansRead.rows = [{ slug: "business", name_lt: null, name_en: null, price_eur_monthly: 99 }];
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toBe("price_mismatch");
    expectNothingWritten();
  });

  it("provider price retrieval fails → 503 checkout_unavailable (fail closed), nothing written", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    retrievePrice.mockResolvedValue({ ok: false, reason: "No such price: 'price_SERVER'" });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, reason: "checkout_unavailable", testMode: false });
    expectNothingWritten();
  });

  it("the approved figure is unreadable (plans read failed / row missing / null) → 503, the provider is not even asked", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const rows of [null, [], [{ slug: "business", name_lt: null, name_en: null, price_eur_monthly: null }]]) {
      vi.clearAllMocks();
      plansRead.rows = rows;
      const res = await post({ planKey: "company_pilot" });
      expect(res.status, JSON.stringify(rows)).toBe(503);
      expect((await res.json()).reason).toBe("checkout_unavailable");
      expect(retrievePrice).not.toHaveBeenCalled();
      expectNothingWritten();
    }
  });
});

describe("the switch to the organization's own customer (20261209210000)", () => {
  const resume = vi.fn();
  const withResume = () =>
    vi.mocked(getBillingProvider).mockResolvedValue({
      id: "stripe_live", active: true, ...mockOrganizationTax, createCheckoutSession: createSession, retrievePrice, resumeOrganizationCheckout: resume,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
  const orgCustomer = vi.mocked(ensureSubjectBillingCustomer);
  beforeEach(() => {
    resume.mockReset().mockResolvedValue({ ok: false, reason: "checkout_unavailable" });
    withResume();
  });

  it("receives bounded billing facts only and returns a server confirmation before any new session", async () => {
    const billingTax = { address: { country: "DE", line1: "Example street" }, vatNumber: "DETESTONLY" };
    const prepare = vi.fn(async () => ({ ok: false as const, reason: "billing_tax_confirmation_required" as const, priorStateToken: "a".repeat(64) }));
    const provider = await vi.mocked(getBillingProvider).getMockImplementation()!();
    vi.mocked(getBillingProvider).mockResolvedValue({ ...provider, prepareOrganizationCheckoutTax: prepare });
    expect((await post({ planKey: "company_pilot", billingTax: { ...billingTax, verified: true } })).status).toBe(400);
    expect(prepare).not.toHaveBeenCalled();
    const res = await post({ planKey: "company_pilot", billingTax });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, reason: "billing_tax_confirmation_required", priorStateToken: "a".repeat(64), testMode: false });
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org-1", operationId: OP.id, readOnly: false, billingTax }));
    expect(createSession).not.toHaveBeenCalled();
  });

  it("a VAT number that was not confirmed is said before any session; going on is the buyer's own choice", async () => {
    const billingTax = { address: { country: "PL", line1: "Example street" }, vatNumber: "PLTESTONLY" };
    const prepare = vi.fn(async (input: { stopOnUnconfirmedVat?: boolean }) => input.stopOnUnconfirmedVat
      ? { ok: false as const, reason: "billing_tax_vat_unconfirmed" as const }
      : { ok: true as const, binding: taxableBinding });
    const provider = await vi.mocked(getBillingProvider).getMockImplementation()!();
    vi.mocked(getBillingProvider).mockResolvedValue({ ...provider, prepareOrganizationCheckoutTax: prepare });
    const told = await post({ planKey: "company_pilot", billingTax });
    expect(told.status).toBe(409);
    expect(await told.json()).toEqual({ ok: false, reason: "billing_tax_vat_unconfirmed", testMode: false });
    expect(createSession).not.toHaveBeenCalled();
    expect(markCheckoutOperationFailed).toHaveBeenCalledWith(OP.id, "billing_tax_vat_unconfirmed");
    const goesOn = await post({ planKey: "company_pilot", billingTax: { ...billingTax, continueUnconfirmedVat: true } });
    expect(await goesOn.json()).toMatchObject({ ok: true });
    expect(createSession).toHaveBeenCalledOnce();
  });

  it.each(["checkout_unavailable", "billing_tax_verification_unavailable"] as const)("preserves a payable URL on an inconclusive %s tax read", async (reason) => {
    const provider = await vi.mocked(getBillingProvider).getMockImplementation()!();
    vi.mocked(getBillingProvider).mockResolvedValue({ ...provider, prepareOrganizationCheckoutTax: async () => ({ ok: false, reason }) });
    open.mockResolvedValue({ kind: "reused", operation: { ...OP, providerSessionId: "cs_current" } });
    const response = await post({ planKey: "company_pilot" });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, reason });
    expect(resume).not.toHaveBeenCalled();
    expect(markCheckoutOperationFailed).not.toHaveBeenCalled();
  });
  it("reconnects a previously created, verified session to its own operation", async () => {
    open.mockResolvedValue({ kind: "reused", operation: OP });
    resume.mockResolvedValue({ ok: true, state: "open", sessionId: "cs_found", url: "https://example.invalid/s" });
    const response = await post({ planKey: "company_pilot" });
    expect(await response.json()).toMatchObject({ ok: true, reused: true });
    expect(attachProviderSession).toHaveBeenCalledWith(OP.id, "cs_found");
    // The request that opened it failed meanwhile and closed it: no payment page.
    vi.mocked(attachProviderSession).mockResolvedValueOnce(false);
    const closed = await post({ planKey: "company_pilot" });
    expect(closed.status).toBe(503);
    expect((await closed.json()).url).toBeUndefined();
    expect(createSession).not.toHaveBeenCalled();
  });
  it("only releases a stale reservation after the scoped provider session expires", async () => {
    open.mockResolvedValue({ kind: "reused", operation: { ...OP, providerSessionId: "cs_stale" } });
    resume.mockResolvedValueOnce({ ok: false, reason: "checkout_unavailable" });
    expect((await post({ planKey: "company_pilot" })).status).toBe(503);
    expect(markCheckoutOperationFailed).not.toHaveBeenCalled();
    resume.mockResolvedValueOnce({ ok: true, state: "expired" });
    expect((await post({ planKey: "company_pilot" })).status).toBe(409);
    expect(markCheckoutOperationFailed).toHaveBeenCalledWith(OP.id, "billing_tax_changed");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("keeps a personal or shared payer outside the organization tax flow", async () => {
    orgCustomer.mockResolvedValueOnce({ ok: false, reason: "needs-migration" });
    expect((await post({ planKey: "company_pilot" })).status).toBe(503);
    expect(ensureBillingCustomer).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it("applied: the organization's customer, and the payer's is not touched", async () => {
    orgCustomer.mockResolvedValueOnce({ ok: true, customerId: "cus_org" });
    expect((await post({ planKey: "company_pilot" })).status).toBe(200);
    expect(createSession.mock.calls[0][0]).toMatchObject({ providerCustomerId: "cus_org" });
    expect(vi.mocked(ensureBillingCustomer)).not.toHaveBeenCalled();
  });

  it("a checkout opened before the switch: its own session again, never a second one", async () => {
    open.mockResolvedValue({ kind: "reused", operation: { ...OP, providerSessionId: "cs_old" } });
    resume.mockResolvedValue({ ok: true, state: "open", url: "https://checkout.stripe.com/c/old" });
    const res = await post({ planKey: "company_pilot" });
    expect(await res.json()).toMatchObject({ ok: true, reused: true, url: "https://checkout.stripe.com/c/old" });
    expect(resume).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "cs_old", operationId: OP.id, digest: taxableBinding.digest }));
    expect(createSession).not.toHaveBeenCalled();
    resume.mockResolvedValue({ ok: true, state: "complete" });
    const paid = await post({ planKey: "company_pilot" });
    expect(paid.status).toBe(409);
    expect((await paid.json()).reason).toBe("subscription_exists");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("leaves an in-flight organization reservation and its customer untouched", async () => {
    open.mockResolvedValue({ kind: "reused", operation: OP });
    expect((await post({ planKey: "company_pilot" })).status).toBe(503);
    expect(createSession).not.toHaveBeenCalled();
    expect(ensureBillingCustomer).not.toHaveBeenCalled();
    expect(markCheckoutOperationFailed).not.toHaveBeenCalled();
  });

  it("an ordinary refusal is not retried with another customer", async () => {
    open.mockResolvedValue({ kind: "opened", operation: OP });
    createSession.mockResolvedValueOnce({ ok: false, reason: "card_error" });
    expect((await post({ planKey: "company_pilot" })).status).toBe(400);
    expect(createSession).toHaveBeenCalledTimes(1);
  });
});
