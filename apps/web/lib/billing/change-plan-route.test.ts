/**
 * OI-189 — /api/billing/change-plan, every collaborator mocked.
 *
 *   - the body carries ONLY planKey + the two Paid Services Terms
 *     declarations (anything else → 400 before any read);
 *   - the subscription, price and direction are resolved on the server;
 *   - deny by default: a target without price slot / active row → refused,
 *     NO provider call;
 *   - upgrade → provider "upgrade", downgrade → provider "downgrade";
 *   - the route writes no local row (the signed webhook moves plan_key).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "user-1", email: "o@example.com" } as { id: string; email: string } | null,
  authority: true,
  orderable: ["company_pilot", "company_business", "company_premium"] as string[],
  current: { planKey: "company_pilot", status: "active", sub: "sub_1" } as { planKey: string; status: string; sub: string } | null,
  vip: false,
  passOnStart: false,
  otherRows: [] as { provider_subscription_id: string; plan_key: string; status: string }[],
  missingRows: 0,
  termsStoreUp: true,
  live: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } })),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfigFor: () =>
    state.live
      ? { state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" }
      : { state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" },
}));
vi.mock("@/lib/billing/prices", () => ({
  testPriceIdFor: (k: string) => ({ company_pilot: "price_START", company_business: "price_BUS", company_premium: "price_PRE" })[k] ?? null,
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => ({ subject: { type: "organization", id: "org-1" }, billingAuthority: state.authority })),
}));
// The terms text is a draft here: only LIVE orders are refused for it.
vi.mock("@/lib/legal/paid-terms", () => ({ paidOrdersOpen: (c: { testMode: boolean }) => c.testMode }));
vi.mock("@/lib/billing/vip-organizations", () => ({ isVipOrganization: () => state.vip }));
vi.mock("@/lib/billing/orderable-plans", () => ({
  isPaidPlanOrderableNow: vi.fn(async (k: string) => state.orderable.includes(k)),
}));
vi.mock("@/lib/billing/subscription-store", () => ({
  readOrganizationPlanChangeRows: vi.fn(async (organizationId, testMode) => {
    expect(organizationId).toBe("org-1");
    expect(testMode).toBe(!state.live);
    const rows = [...state.otherRows];
    if (state.passOnStart) rows.push({ provider_subscription_id: "pilotpass_cs_1", plan_key: "company_pilot", status: "active" });
    if (state.current) rows.push({ provider_subscription_id: state.current.sub, plan_key: state.current.planKey, status: state.current.status });
    return state.missingRows ? null : rows;
  }),
}));
// OI-188 / terms v4 M6: the real verdict (paid-terms-core), the store mocked.
const acceptTerms = vi.hoisted(() => vi.fn());
vi.mock("@/lib/billing/paid-terms-store", () => ({ acceptPaidTermsForOrder: acceptTerms }));
// The real acceptPaidTermsForOrder (below) writes through this admin client.
const inserted = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        inserted.push(row);
        return { error: null };
      },
    }),
  }),
}));
const hold = vi.hoisted(() => ({ kind: "none" as string }));
vi.mock("@/lib/billing/dispute-state", () => ({ readOrganizationDisputeHold: vi.fn(async () => ({ kind: hold.kind })) }));
const change = vi.fn();
// FN-7.15: the real price check; the plans read and the Stripe price mocked.
const priceRead = vi.hoisted(() => ({ calls: [] as string[], over: {} as Record<string, unknown>, ok: true }));
vi.mock("@/lib/marketing/plans", () => ({
  getPlans: vi.fn(async () => [
    { slug: "business", price_eur_monthly: 95 },
    { slug: "org_business", price_eur_monthly: 495 },
    { slug: "org_premium", price_eur_monthly: 995 },
  ]),
}));
const retrievePrice = async (id: string) => {
  priceRead.calls.push(id);
  if (!priceRead.ok) return { ok: false, reason: "stripe_error" };
  const unitAmountCents = ({ price_START: 9500, price_BUS: 49500, price_PRE: 99500 } as Record<string, number>)[id] ?? null;
  return {
    ok: true,
    price: { id, unitAmountCents, currency: "eur", interval: "month", intervalCount: 1, taxBehavior: "exclusive", active: true, livemode: false, ...priceRead.over },
  };
};
vi.mock("@/lib/billing/provider", () => ({
  getBillingProvider: vi.fn(async () => ({ id: "stripe_test", active: true, changeSubscriptionPlan: change, retrievePrice })),
}));

import { POST } from "@/app/api/billing/change-plan/route";
import { PAID_SERVICES_TERMS, evaluatePaidTermsAcceptance } from "@/lib/billing/paid-terms-core";

const TERMS = { acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true, locale: "en" };

/** Every plan change carries the two declarations unless a test removes them. */
function post(body: Record<string, unknown>, terms: Record<string, unknown> | null = TERMS): Promise<Response> {
  return POST(new Request("http://localhost/api/billing/change-plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...(terms ?? {}), ...body }),
  }));
}

beforeEach(() => {
  state.user = { id: "user-1", email: "o@example.com" };
  state.authority = true;
  state.orderable = ["company_pilot", "company_business", "company_premium"];
  state.current = { planKey: "company_pilot", status: "active", sub: "sub_1" };
  state.vip = false;
  state.passOnStart = false;
  state.otherRows = [];
  state.missingRows = 0;
  state.termsStoreUp = true;
  state.live = false;
  acceptTerms.mockReset();
  acceptTerms.mockImplementation(async (i: { acceptedTermsVersion?: string; businessBuyerConfirmed?: unknown }) => {
    const v = evaluatePaidTermsAcceptance(i);
    if (!v.ok) return { ok: false, status: v.status, reason: v.reason };
    return state.termsStoreUp ? { ok: true, acceptanceId: "acc-1" } : { ok: false, status: 503, reason: "terms_acceptance_unavailable" };
  });
  change.mockReset();
  change.mockResolvedValue({ ok: true, effective: "now", effectiveAt: null });
  hold.kind = "none";
  priceRead.calls.length = 0;
  priceRead.over = {};
  priceRead.ok = true;
});

describe("FN-7.15: the target plan's Stripe price must equal the published figure", () => {
  it.each([
    ["another amount", { unitAmountCents: 49900 }],
    ["archived", { active: false }],
    ["yearly", { interval: "year" }],
    ["VAT included", { taxBehavior: "inclusive" }],
    ["tax behaviour unspecified", { taxBehavior: "unspecified" }],
  ])("%s → 503 price_mismatch, no terms recorded, NO provider change", async (_n, over) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    priceRead.over = over;
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toBe("price_mismatch");
    expect(priceRead.calls).toEqual(["price_BUS"]);
    expect(acceptTerms).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });

  it("an unreadable price → 503 checkout_unavailable (fail closed), also on a downgrade", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    priceRead.ok = false;
    state.current = { planKey: "company_premium", status: "active", sub: "sub_9" };
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toBe("checkout_unavailable");
    expect(change).not.toHaveBeenCalled();
  });

  it("keep reads no price: it only cancels a scheduled downgrade", async () => {
    priceRead.ok = false;
    state.current = { planKey: "company_premium", status: "active", sub: "sub_7" };
    expect((await post({ planKey: "company_premium" })).status).toBe(200);
    expect(priceRead.calls).toEqual([]);
  });
});

describe("N3 (review of #4056): no plan change under a dispute hold", () => {
  it("an open dispute → 409 dispute_hold, no terms recorded, NO provider call", async () => {
    hold.kind = "open";
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("dispute_hold");
    expect(acceptTerms).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });

  it("a lost, unpaid dispute → refused as well", async () => {
    hold.kind = "lost_unpaid";
    expect((await post({ planKey: "company_premium" })).status).toBe(409);
    expect(change).not.toHaveBeenCalled();
  });
});

describe("change-plan route", () => {
  it("only planKey is accepted", async () => {
    const res = await post({ planKey: "company_business", priceId: "price_EVIL" });
    expect(res.status).toBe(400);
    expect(change).not.toHaveBeenCalled();
  });

  it("START → BUSINESS: upgrade at the SERVER price, on the organization's own subscription", async () => {
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, direction: "upgrade", effective: "now" });
    expect(change).toHaveBeenCalledTimes(1);
    expect(change.mock.calls[0][0]).toMatchObject({
      providerSubscriptionId: "sub_1",
      priceId: "price_BUS",
      planKey: "company_business",
      direction: "upgrade",
    });
  });

  it.each(["active", "incomplete", "unpaid"])("a second %s Stripe subscription cannot redirect an order to the wrong tier", async (status) => {
    state.otherRows = [
      { provider_subscription_id: "sub_closed", plan_key: "company_business", status: "cancelled" },
      { provider_subscription_id: "sub_premium", plan_key: "company_premium", status: "active" },
    ];
    state.current = { planKey: "company_pilot", status, sub: "sub_start" };
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(409);
    expect(change).not.toHaveBeenCalled();
    expect(acceptTerms).not.toHaveBeenCalled();
  });

  it("only the recurring subscription displayed after a cancellation is changed", async () => {
    state.otherRows = [{ provider_subscription_id: "sub_closed", plan_key: "company_business", status: "cancelled" }];
    state.current = { planKey: "company_premium", status: "active", sub: "sub_premium" };
    expect((await post({ planKey: "company_business" })).status).toBe(200);
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ providerSubscriptionId: "sub_premium", direction: "downgrade" }));
  });

  it.each(["incomplete", "unavailable"])("a %s dispute read refuses billing before price, terms or provider", async (kind) => {
    hold.kind = kind;
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ reason: "plan_change_unavailable" });
    expect(priceRead.calls).toEqual([]);
    expect(change).not.toHaveBeenCalled();
    expect(acceptTerms).not.toHaveBeenCalled();
  });

  it("an incomplete ledger read is refused before a price, terms or provider change", async () => {
    state.missingRows = 1;
    expect((await post({ planKey: "company_business" })).status).toBe(503);
    expect(priceRead.calls).toEqual([]);
    expect(change).not.toHaveBeenCalled();
    expect(acceptTerms).not.toHaveBeenCalled();
  });

  it("an ended pilot pass on the START slot never hides the paid BUSINESS subscription", async () => {
    state.passOnStart = true;
    state.current = { planKey: "company_business", status: "active", sub: "sub_biz" };
    expect((await post({ planKey: "company_premium" })).status).toBe(200);
    expect(change.mock.calls[0][0]).toMatchObject({ providerSubscriptionId: "sub_biz", direction: "upgrade" });
  });

  it("a pass alone is not a subscription to change: no provider call", async () => {
    state.passOnStart = true;
    state.current = null;
    expect((await post({ planKey: "company_premium" })).status).not.toBe(200);
    expect(change).not.toHaveBeenCalled();
  });

  it("PREMIUM → START: downgrade at period end", async () => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_9" };
    change.mockResolvedValue({ ok: true, effective: "period_end", effectiveAt: "2027-01-09T00:00:00.000Z" });
    const res = await post({ planKey: "company_pilot" });
    expect(await res.json()).toMatchObject({ ok: true, direction: "downgrade", effective: "period_end" });
    expect(change.mock.calls[0][0]).toMatchObject({ providerSubscriptionId: "sub_9", priceId: "price_START", direction: "downgrade" });
  });

  it("terms v4 M6: a plan change records the Paid Services Terms acceptance before the provider call", async () => {
    const res = await post({ planKey: "company_premium" });
    expect(res.status).toBe(200);
    expect(acceptTerms).toHaveBeenCalledTimes(1);
    expect(acceptTerms.mock.calls[0][0]).toMatchObject({
      organizationId: "org-1",
      userId: "user-1",
      planKey: "company_premium",
      source: "plan_change",
      testMode: true,
    });
    expect(acceptTerms.mock.invocationCallOrder[0]).toBeLessThan(change.mock.invocationCallOrder[0]);
  });

  it("terms v4 M6: no acceptance, a stale version, no B2B box, or no stored row → refused, NO provider call", async () => {
    expect((await post({ planKey: "company_business" }, null)).status).toBe(400);
    const stale = await post({ planKey: "company_business" }, { ...TERMS, acceptedTermsVersion: "old" });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ reason: "terms_version_stale" });
    const noB2b = await post({ planKey: "company_business" }, { ...TERMS, businessBuyerConfirmed: false });
    expect(await noB2b.json()).toMatchObject({ reason: "business_buyer_required" });
    state.termsStoreUp = false;
    const down = await post({ planKey: "company_business" });
    expect(down.status).toBe(503);
    expect(await down.json()).toMatchObject({ reason: "terms_acceptance_unavailable" });
    expect(change).not.toHaveBeenCalled();
  });

  it("terms v4 M6: keep (cancel a scheduled downgrade) orders nothing new and needs no acceptance", async () => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_7" };
    const res = await post({ planKey: "company_premium" }, null);
    expect(res.status).toBe(200);
    expect(acceptTerms).not.toHaveBeenCalled();
  });

  it("deny by default: a target that is not orderable is refused with NO provider call", async () => {
    state.orderable = ["company_pilot"];
    const res = await post({ planKey: "company_premium" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ reason: "plan_not_orderable" });
    expect(change).not.toHaveBeenCalled();
  });

  it("the current plan chosen again releases a pending downgrade (terms v4 M15)", async () => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_7" };
    const res = await post({ planKey: "company_premium" });
    expect(await res.json()).toMatchObject({ ok: true, direction: "keep", effective: "now" });
    expect(change.mock.calls[0][0]).toMatchObject({ providerSubscriptionId: "sub_7", direction: "keep", planKey: "company_premium" });
  });

  it("the current plan with nothing pending is answered same_plan (409), never a change", async () => {
    state.current = { planKey: "company_business", status: "active", sub: "sub_1" };
    change.mockResolvedValue({ ok: false, reason: "no_pending_change" });
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, reason: "same_plan" });
  });

  it("no live paid subscription, no authority, pilot pass, VIP → refused, NO provider call", async () => {
    state.current = null;
    expect((await (await post({ planKey: "company_business" })).json()).reason).toBe("no_active_subscription");
    state.current = { planKey: "company_business", status: "active", sub: "sub_1" };
    state.authority = false;
    expect((await (await post({ planKey: "company_premium" })).json()).reason).toBe("not_organization_member");
    state.authority = true;
    state.vip = true;
    expect((await (await post({ planKey: "company_premium" })).json()).reason).toBe("vip_organization");
    expect(change).not.toHaveBeenCalled();
  });

  it("a provider refusal is answered honestly (502), never as a change", async () => {
    change.mockResolvedValue({ ok: false, reason: "card_declined" });
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, reason: "plan_change_failed" });
  });
});

describe("acceptPaidTermsForOrder (terms v4 M6, buyer-neutral record OI-193)", () => {
  async function realAccept() {
    const mod = await vi.importActual<typeof import("@/lib/billing/paid-terms-store")>("@/lib/billing/paid-terms-store");
    return mod.acceptPaidTermsForOrder;
  }
  const ORDER = { ...TERMS, userId: "user-1", planKey: "company_premium", testMode: true, source: "plan_change" };

  beforeEach(() => {
    inserted.length = 0;
  });

  it("an organization order records subject_type organization and buyer_type business", async () => {
    const accept = await realAccept();
    const res = await accept({ ...ORDER, organizationId: "org-1" });
    expect(res.ok).toBe(true);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      subject_type: "organization",
      organization_id: "org-1",
      user_id: "user-1",
      buyer_type: "business",
      business_buyer_confirmed: true,
      withdrawal_acknowledged_at: null,
      plan_key: "company_premium",
      terms_version: PAID_SERVICES_TERMS.version,
      locale: "en",
      test_mode: true,
      checkout_operation_id: null,
      source: "plan_change",
    });
  });

  it("an order without an organization records the buyer's own profile, no organization", async () => {
    const accept = await realAccept();
    const res = await accept({ ...ORDER, organizationId: null });
    expect(res.ok).toBe(true);
    expect(inserted[0]).toMatchObject({ subject_type: "profile", organization_id: null, buyer_type: "business" });
  });

  it("no business confirmation → refused, nothing recorded", async () => {
    const accept = await realAccept();
    const res = await accept({ ...ORDER, businessBuyerConfirmed: false, organizationId: "org-1" });
    expect(res).toMatchObject({ ok: false, status: 400, reason: "business_buyer_required" });
    expect(inserted).toHaveLength(0);
  });
});

describe("LIVE plan changes wait for the published terms (OI-192)", () => {
  it("draft → 503 terms_not_published, nothing recorded or changed", async () => {
    state.live = true;
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toBe("terms_not_published");
    expect(acceptTerms).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });
});
