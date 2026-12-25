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

const readLivePaymentsEnabled = vi.hoisted(() => vi.fn(async () => false));
vi.mock("@/lib/commercial/live-payments-flag", () => ({ readLivePaymentsEnabled }));
const ownerCustomer = vi.hoisted(() => vi.fn());
const vies = vi.hoisted(() => vi.fn());
vi.mock("@/lib/billing/customer-store", () => ({ findSubjectBillingCustomer: ownerCustomer }));
vi.mock("@/lib/billing/vies-client", () => ({ createViesLookup: () => vies }));
const sdk = vi.hoisted(() => ({
  events: { list: vi.fn() },
  customers: { retrieve: vi.fn(), listTaxIds: vi.fn() },
  prices: { retrieve: vi.fn() },
  subscriptions: { retrieve: vi.fn(), update: vi.fn() },
  subscriptionSchedules: { create: vi.fn(), retrieve: vi.fn(), update: vi.fn(), release: vi.fn() },
}));
vi.mock("stripe", () => ({ default: class { constructor() { return sdk; } } }));

const state = vi.hoisted(() => ({
  user: { id: "user-1", email: "o@example.com" } as { id: string; email: string } | null,
  authority: true,
  orderable: ["company_pilot", "company_business", "company_premium"] as string[],
  current: { planKey: "company_pilot", status: "active", sub: "sub_1" } as { planKey: string; status: string; sub: string } | null,
  vip: false,
  passOnStart: false,
  otherRows: [] as { provider_subscription_id: string; provider_customer_id?: string; plan_key: string; status: string }[],
  missingRows: 0,
  recordedCustomerId: "cus_offline",
  termsStoreUp: true,
  live: false,
  published: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } })),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: state.live ? "stripe_live" : "stripe_test" }),
  requireStripeSecret: () => "offline-fixture",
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
vi.mock("@/lib/legal/paid-terms", () => ({ paidOrdersOpen: (c: { testMode: boolean }) => c.testMode || state.published }));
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
    if (state.current) rows.push({ provider_subscription_id: state.current.sub, plan_key: state.current.planKey, status: state.current.status,
      provider_customer_id: state.recordedCustomerId });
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
  getBillingProvider: vi.fn(async () => ({ id: "stripe_test", active: true, changeSubscriptionPlan: change, retrievePrice,
    readCommittedPlanChange: async () => ({ kind: "changeable", pending: null,
      upgradeSubject: { organizationId: "org-1", customerId: "cus_offline", subscriptionId: state.current?.sub, currentPlanKey: state.current?.planKey } }),
    prepareOrganizationCheckoutTax: async () => ({ ok: true, binding: { useSavedAddress: true }, confirmCurrent: async () => true }),
  })),
}));

import { planChangeIdempotencyKey } from "@/lib/billing/plan-change-core";
import { getBillingProvider } from "@/lib/billing/provider";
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
  state.recordedCustomerId = "cus_offline";
  state.termsStoreUp = true;
  state.live = false;
  state.published = false;
  readLivePaymentsEnabled.mockClear();
  ownerCustomer.mockReset().mockResolvedValue({ status: "found", customerId: "cus_offline" });
  vies.mockReset().mockResolvedValue("valid");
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
    expect(readLivePaymentsEnabled).not.toHaveBeenCalled();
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

describe("OI-63: a disabled owner flag preserves the already committed LIVE obligation", () => {
  // Exercise the real change-plan adapter against synthetic Stripe reads.
  // Local plan rows identify today's plan. Only the provider has future phases.
  const price = {
    price_START: 9500,
    price_BUS: 49500,
    price_PRE: 99500,
  } as const;
  type PriceId = keyof typeof price;

  function providerState(current: PriceId, committed: PriceId | null) {
    const start = Math.floor(Date.now() / 1000) - 60;
    const end = start + 30 * 86400;
    const priceObject = (id: PriceId) => ({
      id, unit_amount: price[id], unit_amount_decimal: String(price[id]), billing_scheme: "per_unit", product: "prod_plans", currency: "eur", active: true, livemode: state.live,
      type: "recurring", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" }, tax_behavior: "exclusive",
    });
    const planKey = { price_START: "company_pilot", price_BUS: "company_business", price_PRE: "company_premium" };
    const names = { price_START: "START", price_BUS: "BUSINESS", price_PRE: "PREMIUM" };
    const nextEndDate = new Date(end * 1000);
    const startDay = nextEndDate.getUTCDate();
    nextEndDate.setUTCDate(1);
    nextEndDate.setUTCMonth(nextEndDate.getUTCMonth() + 1);
    const nextEndMonth = new Date(Date.UTC(nextEndDate.getUTCFullYear(), nextEndDate.getUTCMonth() + 1, 0));
    nextEndDate.setUTCDate(Math.min(startDay, nextEndMonth.getUTCDate()));
    const orgMeta = { project: "labourmarket.ai", organization_id: "org-1" };
    const phase = (from: number, until: number, id: PriceId) => ({
      start_date: from, end_date: until, items: [{ price: priceObject(id), quantity: 1, discounts: [] }],
      add_invoice_items: [], discounts: [], proration_behavior: "create_prorations", currency: "eur",
      metadata: { ...orgMeta, canonical_plan_key: planKey[id], plan_key: planKey[id] }, description: `LabourMarket.ai ${names[id]} plan`,
    });
    sdk.prices.retrieve.mockImplementation(async (id: PriceId) => priceObject(id));
    const subscription = {
      id: "sub_1", livemode: state.live, customer: "cus_offline", status: "active", cancel_at_period_end: false,
      cancel_at: null, pending_update: null, billing_cycle_anchor: end,
      automatic_tax: { enabled: true }, default_tax_rates: [],
      metadata: { ...orgMeta, canonical_plan_key: planKey[current], plan_key: planKey[current] },
      items: { has_more: false, data: [{ id: "si_local", price: priceObject(current), quantity: 1, current_period_end: end }] },
    };
    const schedule = {
      id: "schedule_local", subscription: "sub_1", status: "active", livemode: state.live, end_behavior: "release",
      default_settings: { billing_cycle_anchor: "automatic" },
      current_phase: { start_date: start, end_date: end },
      phases: [phase(start, end, current), ...(committed ? [{
        ...phase(end, nextEndDate.getTime() / 1000, committed),
        metadata: { ...orgMeta, canonical_plan_key: planKey[committed], plan_key: planKey[committed] },
      }] : [])],
    };
    sdk.subscriptions.retrieve.mockImplementation(async (_id: string, params?: { expand?: string[] }) => ({
      ...subscription, schedule: committed ? (params?.expand?.some((key) => key === "schedule" || key.startsWith("schedule.")) ? schedule : schedule.id) : null,
    }));
    sdk.subscriptionSchedules.retrieve.mockResolvedValue(schedule);
    return { schedule, subscription, effectiveAt: new Date(end * 1000).toISOString() };

  }

  beforeEach(async () => {
    state.live = true;
    state.published = true;
    readLivePaymentsEnabled.mockReset().mockResolvedValue(false);
    Object.values(sdk).flatMap((resource) => Object.values(resource)).forEach((fn) => fn.mockReset());
    sdk.customers.retrieve.mockResolvedValue({ id: "cus_offline", livemode: state.live, tax_exempt: "none", address: { country: "LT", line1: "Example street" },
      metadata: { project: "labourmarket.ai", organization_id: "org-1", billing_subject_type: "organization" } });
    sdk.customers.listTaxIds.mockResolvedValue({ data: [], has_more: false });
    const { createStripeProvider } = await import("@/lib/billing/providers/stripe-test");
    vi.mocked(getBillingProvider).mockImplementationOnce(async () => createStripeProvider());
  });

  function expectNoProviderWrites() {
    expect(sdk.subscriptions.update).not.toHaveBeenCalled();
    expect(sdk.subscriptionSchedules.create).not.toHaveBeenCalled();
    expect(sdk.subscriptionSchedules.update).not.toHaveBeenCalled();
    expect(sdk.subscriptionSchedules.release).not.toHaveBeenCalled();
  }

  it.each([
    ["START to BUSINESS", "company_pilot", "price_START", null, "company_business"],
    ["keep PREMIUM instead of committed START", "company_premium", "price_PRE", "price_START", "company_premium"],
    ["BUSINESS instead of committed START", "company_premium", "price_PRE", "price_START", "company_business"],
  ] as const)("refuses %s before recording terms or any provider write", async (_, currentPlan, current, committed, target) => {
    state.current = { planKey: currentPlan, status: "active", sub: "sub_1" };
    providerState(current, committed);
    const res = await post({ planKey: target });
    expect.soft(res.status).toBe(503);
    expect.soft(await res.json()).toMatchObject({ ok: false, reason: "live_not_enabled", testMode: false });
    expect.soft(acceptTerms).not.toHaveBeenCalled();
    expect.soft(sdk.subscriptions.update).not.toHaveBeenCalled();
    expect.soft(sdk.subscriptionSchedules.create).not.toHaveBeenCalled();
    expect.soft(sdk.subscriptionSchedules.update).not.toHaveBeenCalled();
    expect.soft(sdk.subscriptionSchedules.release).not.toHaveBeenCalled();
    expect.soft(readLivePaymentsEnabled).toHaveBeenCalled();
  });

  it("requires the LIVE gate for a new START order replacing committed BUSINESS under §4.6", async () => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    providerState("price_PRE", "price_BUS");
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, reason: "live_not_enabled" });
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it("keeps the existing same_plan result when there is no scheduled change and writes nothing", async () => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    providerState("price_PRE", null);
    const res = await post({ planKey: "company_premium" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, reason: "same_plan" });
    expect(acceptTerms).not.toHaveBeenCalled();
    expect(sdk.subscriptionSchedules.release).not.toHaveBeenCalled();
    expect(sdk.subscriptionSchedules.create).not.toHaveBeenCalled();
    expect(sdk.subscriptionSchedules.update).not.toHaveBeenCalled();
    expect(sdk.subscriptions.update).not.toHaveBeenCalled();
  });
  it("acknowledges the exact reduction already scheduled without releasing or replacing its phases", async () => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { effectiveAt } = providerState("price_PRE", "price_START");
    const res = await post({ planKey: "company_pilot" }, null);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, direction: "downgrade", effective: "period_end", effectiveAt });
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it.each(["cancels", "different subscription", "unreadable"])("refuses a schedule that %s", async (kind) => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule } = providerState("price_PRE", "price_START");
    if (kind === "cancels") schedule.end_behavior = "cancel";
    if (kind === "different subscription") schedule.subscription = "sub_other";
    if (kind === "unreadable") sdk.subscriptions.retrieve.mockRejectedValue(new Error("offline fixture"));
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it("does not create a schedule to inspect a proposed reduction on an unscheduled subscription", async () => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    providerState("price_PRE", null);
    expect((await post({ planKey: "company_pilot" })).status).toBe(503);
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });


  it.each([
    { cancel_at_period_end: true },
    { cancel_at: 4_000_000_000 },
    { pending_update: { expires_at: 4_000_000_000 } },
  ])("rejects a pending subscription before same_plan even without a schedule: %j", async (changes) => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { subscription } = providerState("price_PRE", null);
    Object.assign(subscription, changes);
    const res = await post({ planKey: "company_premium" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ reason: "live_not_enabled" });
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it.each([undefined, 0, 60])("requires the actual item's period end to match the scheduled phase (%s)", async (offset) => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule, subscription } = providerState("price_PRE", "price_START");
    Object.assign(subscription.items.data[0], {
      current_period_end: offset === undefined ? undefined : offset === 0 ? 0 : schedule.current_phase.end_date + offset,
    });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(503);
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it.each(["company_premium", "company_pilot"] as const)("preserves an existing end-of-schedule cancellation even with LIVE open: %s", async (target) => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule } = providerState("price_PRE", "price_BUS");
    schedule.end_behavior = "cancel";
    const res = await post({ planKey: target });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "plan_change_unavailable" });
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it("observes a cancellation arriving between preflight and the plan write", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule } = providerState("price_PRE", "price_BUS");
    acceptTerms.mockImplementationOnce(async () => {
      schedule.end_behavior = "cancel";
      return { ok: true, acceptanceId: "acc-1" };
    });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(409);
    expectNoProviderWrites();
  });

  it("keeps a normal scheduled downgrade only with LIVE open and tells Stripe to preserve any cancellation date", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    providerState("price_PRE", "price_START");
    expect((await post({ planKey: "company_premium" })).status).toBe(200);
    expect(sdk.subscriptionSchedules.release).toHaveBeenCalledWith(
      "schedule_local", { preserve_cancel_date: true }, expect.anything(),
    );
    expect(acceptTerms).not.toHaveBeenCalled();
  });


  it("also preserves the existing TEST downgrade before recording consent without reading the LIVE flag", async () => {
    state.live = false;
    state.current = { planKey: "company_business", status: "active", sub: "sub_1" };
    providerState("price_BUS", "price_START");
    const res = await post({ planKey: "company_premium" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "pending_downgrade_requires_keep", testMode: true });
    expect(acceptTerms).not.toHaveBeenCalled();
    expect(readLivePaymentsEnabled).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it("preserves scheduled START if the requested PREMIUM upgrade would fail", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_business", status: "active", sub: "sub_1" };
    const { schedule } = providerState("price_BUS", "price_START");
    sdk.subscriptions.update.mockRejectedValue(new Error("synthetic payment refusal"));
    const res = await post({ planKey: "company_premium" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "pending_downgrade_requires_keep" });
    expect(schedule.phases[1].items[0].price.id).toBe("price_START");
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it.each(["company_premium", "company_pilot"])("preserves an administrative schedule for %s", async (planKey) => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule } = providerState("price_PRE", "price_BUS");
    schedule.phases.push({ ...schedule.phases[1], start_date: schedule.phases[1].end_date });
    const res = await post({ planKey });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "plan_schedule_unrecognized" });
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it.each(["unknown price", "unknown tier", "same tier", "higher amount", "quantity", "fee", "metadata", "duration",
    "phase boundary", "coupon", "tax", "current price", "future invoice", "default fee", "missing add-ons"])("never releases a noncanonical %s", async (kind) => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule } = providerState("price_PRE", "price_BUS");
    const [current, next] = schedule.phases;
    if (kind === "unknown price") Object.assign(next.items[0].price, { id: "price_admin" });
    if (kind === "unknown tier") Object.assign(next, { metadata: { canonical_plan_key: "custom", plan_key: "custom" } });
    if (kind === "same tier") Object.assign(next, { metadata: { canonical_plan_key: "company_premium", plan_key: "company_premium" } });
    if (kind === "higher amount") Object.assign(next.items[0].price, { unit_amount: 199500, unit_amount_decimal: "199500" });
    if (kind === "quantity") next.items[0].quantity = 2;
    if (kind === "fee") Object.assign(next, { application_fee_percent: 8 });
    if (kind === "metadata") Object.assign(next, { metadata: { ...next.metadata, accounts_migration: "1" } });
    if (kind === "duration") next.end_date += 45 * 86400;
    if (kind === "phase boundary") next.start_date += 3600;
    if (kind === "coupon") Object.assign(next, { discounts: [{ coupon: "coupon_extra" }] });
    if (kind === "tax") Object.assign(next, { automatic_tax: { enabled: true } });
    if (kind === "current price") Object.assign(current.items[0].price, { id: "price_admin" });
    if (kind === "future invoice") Object.assign(next, { add_invoice_items: [{ price: "price_admin" }] });
    if (kind === "default fee") Object.assign(schedule.default_settings, { application_fee_percent: 8 });
    if (kind === "missing add-ons") Object.assign(next, { add_invoice_items: undefined });
    const res = await post({ planKey: "company_premium" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "plan_schedule_unrecognized" });
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it("leaves a canonical downgrade installed between upgrade preflight and provider mutation alone", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_business", status: "active", sub: "sub_1" };
    providerState("price_BUS", null);
    acceptTerms.mockImplementationOnce(async () => {
      providerState("price_BUS", "price_START");
      return { ok: true, acceptanceId: "acc-1" };
    });
    const res = await post({ planKey: "company_premium" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "pending_downgrade_requires_keep" });
    expectNoProviderWrites();
  });

  it.each([false, true])("re-reads a newly attached schedule before writing next period (cancellation=%s)", async (cancelled) => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { subscription, schedule } = providerState("price_PRE", null);
    sdk.subscriptionSchedules.create.mockImplementation(async () => {
      sdk.subscriptions.retrieve.mockResolvedValue({ ...subscription, cancel_at_period_end: cancelled, schedule });
      return schedule;
    });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(cancelled ? 409 : 200);
    expect(sdk.subscriptionSchedules.create).toHaveBeenCalledOnce();
    expect(sdk.subscriptionSchedules.update).toHaveBeenCalledTimes(cancelled ? 0 : 1);
    expect(sdk.subscriptionSchedules.release).not.toHaveBeenCalled();
    expect(sdk.subscriptions.update).not.toHaveBeenCalled();
  });

  it("refuses a change of the active subscription price after terms preflight", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { subscription } = providerState("price_PRE", "price_BUS");
    acceptTerms.mockImplementationOnce(async () => {
      Object.assign(subscription.items.data[0].price, { id: "another_price" });
      return { ok: true, acceptanceId: "acc-1" };
    });
    expect((await post({ planKey: "company_pilot" })).status).toBe(409);
    expectNoProviderWrites();
  });

  it("preserves a different canonical downgrade that appeared after the payer's preflight", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const previous = providerState("price_PRE", "price_BUS");
    const replacement = providerState("price_PRE", "price_START");
    sdk.subscriptions.retrieve
      .mockResolvedValueOnce({ ...previous.subscription, schedule: previous.schedule })
      .mockResolvedValue({ ...replacement.subscription, schedule: replacement.schedule });
    const res = await post({ planKey: "company_premium" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "plan_change_unavailable" });
    expectNoProviderWrites();
  });

  function interruptedDowngrade(created = Math.floor(Date.now() / 1000)) {
    const { subscription, schedule: neutral } = providerState("price_PRE", null);
    neutral.current_phase.start_date = Math.min(neutral.current_phase.start_date, created);
    neutral.phases[0].start_date = neutral.current_phase.start_date;
    const schedule = { ...neutral, object: "subscription_schedule", created };
    // Stripe events have unexpanded phase prices; the subscription read expands them.
    const raw = { ...structuredClone(schedule), phases: schedule.phases.map((p) => ({
      ...structuredClone(p), items: p.items.map((i) => ({ ...structuredClone(i), price: i.price.id })),
    })) };
    const key = planChangeIdempotencyKey({
      providerSubscriptionId: "sub_1", fromPlanKey: "company_premium", toPlanKey: "company_pilot", nowMs: created * 1000,
    });
    const creation = {
      type: "subscription_schedule.created", created, livemode: true, request: { id: "req_offline", idempotency_key: `${key}_schedule` },
      data: { object: raw },
    };
    return { schedule, subscription, creation };
  }

  it.each(["retrieve", "update"])("recovers the exact owned schedule when %s fails after creation", async (failure) => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule, subscription, creation } = interruptedDowngrade();
    sdk.subscriptionSchedules.create.mockImplementation(async (_params, options) => {
      // Capture the real route's key rather than trusting an independently fabricated receipt.
      creation.request.idempotency_key = options.idempotencyKey;
      sdk.subscriptions.retrieve.mockResolvedValue({ ...subscription, schedule });
      if (failure === "retrieve") sdk.subscriptions.retrieve.mockRejectedValueOnce(new Error("offline read failure"));
      return schedule;
    });
    if (failure === "update") sdk.subscriptionSchedules.update.mockRejectedValueOnce(new Error("offline update failure"));
    sdk.events.list.mockResolvedValue({ data: [creation] });
    expect((await post({ planKey: "company_pilot" })).status).toBe(502);
    const { createStripeProvider } = await import("@/lib/billing/providers/stripe-test");
    vi.mocked(getBillingProvider).mockResolvedValueOnce(createStripeProvider());
    const retried = await post({ planKey: "company_pilot" });
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({ ok: true, direction: "downgrade", effective: "period_end" });
    expect(sdk.subscriptionSchedules.create).toHaveBeenCalledOnce();
    expect(sdk.subscriptionSchedules.update).toHaveBeenCalledTimes(failure === "retrieve" ? 1 : 2);
    expect(sdk.subscriptionSchedules.update.mock.lastCall?.[0]).toBe(schedule.id);
    expect(sdk.events.list).toHaveBeenCalledWith({
      type: "subscription_schedule.created", created: { gte: schedule.created, lte: expect.any(Number) }, limit: 100,
    }, expect.anything());
    expect(sdk.subscriptionSchedules.release).not.toHaveBeenCalled();
    expect(sdk.subscriptions.update).not.toHaveBeenCalled();
  });

  it.each(["no receipt", "wrong key", "different target", "wrong window", "wrong schedule", "wrong subscription", "wrong mode",
    "edited after creation", "read failed", "cancellation during proof"])("refuses an unproven single phase: %s", async (problem) => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule, subscription, creation } = interruptedDowngrade();
    sdk.subscriptions.retrieve.mockResolvedValue({ ...subscription, schedule });
    if (problem === "wrong key") creation.request.idempotency_key = "administrative_creation";
    if (problem === "different target") creation.request.idempotency_key = creation.request.idempotency_key.replace("company_pilot", "company_business");
    if (problem === "wrong window") creation.request.idempotency_key = creation.request.idempotency_key.replace(/\d+_schedule$/, "1_schedule");
    if (problem === "wrong schedule") creation.data.object.id = "schedule_other";
    if (problem === "wrong subscription") creation.data.object.subscription = "sub_other";
    if (problem === "wrong mode") creation.livemode = false;
    if (problem === "edited after creation") creation.data.object.phases[0].description = "original description";
    sdk.events.list.mockImplementation(async () => {
      if (problem === "read failed") throw new Error("offline event read refused");
      if (problem === "cancellation during proof") sdk.subscriptions.retrieve.mockResolvedValue({ ...subscription, cancel_at_period_end: true, schedule });
      return { data: problem === "no receipt" ? [] : [creation] };
    });
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "plan_schedule_unrecognized" });
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  it("can resume the proven original operation on a later idempotency window", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule, subscription, creation } = interruptedDowngrade(Math.floor(Date.now() / 1000) - 700);
    sdk.subscriptions.retrieve.mockResolvedValue({ ...subscription, schedule });
    sdk.events.list.mockResolvedValue({ data: [creation] });
    expect((await post({ planKey: "company_pilot" })).status).toBe(200);
    expect(sdk.subscriptionSchedules.create).not.toHaveBeenCalled();
    expect(sdk.subscriptionSchedules.update).toHaveBeenCalledOnce();
  });

  it("recognizes the exact creation request sent before the billing window rolled over", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const boundary = Math.floor(Date.now() / 600_000) * 600 - 600;
    const { schedule, subscription, creation } = interruptedDowngrade(boundary + 2);
    creation.request.idempotency_key = planChangeIdempotencyKey({
      providerSubscriptionId: "sub_1", fromPlanKey: "company_premium", toPlanKey: "company_pilot", nowMs: (boundary - 1) * 1000,
    }) + "_schedule";
    sdk.subscriptions.retrieve.mockResolvedValue({ ...subscription, schedule });
    sdk.events.list.mockResolvedValue({ data: [creation] });
    expect((await post({ planKey: "company_pilot" })).status).toBe(200);
    expect(sdk.subscriptionSchedules.create).not.toHaveBeenCalled();
    expect(sdk.subscriptionSchedules.update).toHaveBeenCalledOnce();
  });

  it("never looks for an interrupted order or changes it while the LIVE gate is closed", async () => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    const { schedule, subscription } = interruptedDowngrade();
    sdk.subscriptions.retrieve.mockResolvedValue({ ...subscription, schedule });
    expect((await post({ planKey: "company_pilot" })).status).toBe(503);
    expect(sdk.events.list).not.toHaveBeenCalled();
    expect(acceptTerms).not.toHaveBeenCalled();
    expectNoProviderWrites();
  });

  function foreignVat(country = "DE", number = "DETESTONLY") {
    sdk.customers.retrieve.mockResolvedValue({ id: "cus_offline", livemode: true, tax_exempt: "none", address: { country, line1: "Example street" },
      metadata: { project: "labourmarket.ai", organization_id: "org-1", billing_subject_type: "organization" } });
    sdk.customers.listTaxIds.mockResolvedValue({ data: [{ id: "tax-a", type: "eu_vat", value: number,
      customer: "cus_offline", livemode: true, verification: { status: "verified" } }], has_more: false });
  }
  it.each(["invalid", "unavailable"])("requires fresh VIES on an upgrade even for a saved verified ID now %s", async (result) => {
    readLivePaymentsEnabled.mockResolvedValue(true); providerState("price_START", null); foreignVat();
    vies.mockResolvedValue(result);
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(result === "invalid" ? 409 : 503);
    expect(await res.json()).toMatchObject({ reason: result === "invalid" ? "billing_tax_correction_required" : "billing_tax_verification_unavailable" });
    expect(vies).toHaveBeenCalledWith({ countryCode: "DE", number: "TESTONLY" });
    expect(acceptTerms).not.toHaveBeenCalled(); expectNoProviderWrites();
  });
  it("checks foreign VAT once before terms and re-reads the same profile at the provider write", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true); providerState("price_START", null); foreignVat();
    expect((await post({ planKey: "company_business" })).status).toBe(200);
    expect(vies).toHaveBeenCalledTimes(1); expect(sdk.customers.listTaxIds).toHaveBeenCalledTimes(2);
    expect(vies.mock.invocationCallOrder[0]).toBeLessThan(acceptTerms.mock.invocationCallOrder[0]);
    expect(sdk.customers.listTaxIds.mock.invocationCallOrder[1]).toBeLessThan(sdk.subscriptions.update.mock.invocationCallOrder[0]);
  });
  it.each(["foreign-subject", "wrong-customer", "conflicting-row", "missing-mapping", "tax-disabled", "missing-address", "incomplete-ids"])(
    "cannot upgrade from %s evidence", async kind => {
      readLivePaymentsEnabled.mockResolvedValue(true); const { subscription } = providerState("price_START", null); foreignVat();
      if (kind === "foreign-subject") subscription.metadata.organization_id = "org-other";
      if (kind === "wrong-customer") subscription.customer = "cus_other";
      if (kind === "conflicting-row") state.recordedCustomerId = "cus_other";
      if (kind === "missing-mapping") ownerCustomer.mockResolvedValue({ status: "absent" });
      if (kind === "tax-disabled") subscription.automatic_tax.enabled = false;
      if (kind === "missing-address") sdk.customers.retrieve.mockResolvedValue({ id: "cus_offline", livemode: true, tax_exempt: "none", address: null,
        metadata: { project: "labourmarket.ai", organization_id: "org-1", billing_subject_type: "organization" } });
      if (kind === "incomplete-ids") sdk.customers.listTaxIds.mockResolvedValue({ data: [], has_more: true });
      const res = await post({ planKey: "company_business" });
      expect([409, 503]).toContain(res.status);
      expect(acceptTerms).not.toHaveBeenCalled(); expect(vies).not.toHaveBeenCalled(); expectNoProviderWrites();
    });
  it.each(["vat", "customer", "mapping"])("leaves Stripe untouched if the verified %s changes after preflight", async field => {
    readLivePaymentsEnabled.mockResolvedValue(true); const { subscription } = providerState("price_START", null); foreignVat();
    acceptTerms.mockImplementationOnce(async () => {
      if (field === "vat") foreignVat("DE", "DEOTHERNUMBER");
      else if (field === "customer") subscription.customer = "cus_other";
      else ownerCustomer.mockResolvedValue({ status: "found", customerId: "cus_other" });
      return { ok: true, acceptanceId: "acc-1" };
    });
    const res = await post({ planKey: "company_business" });
    expect([409, 503]).toContain(res.status); expect(vies).toHaveBeenCalledTimes(1); expectNoProviderWrites();
  });
  it("retains a domestic invoice VAT ID without querying VIES or editing the customer", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true); providerState("price_START", null); foreignVat("LT", "LTTESTONLY");
    expect((await post({ planKey: "company_business" })).status).toBe(200);
    expect(vies).not.toHaveBeenCalled(); expect(sdk.subscriptions.update).toHaveBeenCalledOnce();
  });
  it("allows an enabled LIVE upgrade only after buyer consent is recorded", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    providerState("price_START", null);
    const res = await post({ planKey: "company_business" });
    expect(res.status).toBe(200);
    expect(acceptTerms).toHaveBeenCalledOnce();
    expect(sdk.subscriptions.update).toHaveBeenCalledOnce();
    expect(acceptTerms.mock.invocationCallOrder[0]).toBeLessThan(sdk.subscriptions.update.mock.invocationCallOrder[0]);
  });

  it("executes a fresh reduction when both LIVE gates permit orders and the buyer accepts terms", async () => {
    readLivePaymentsEnabled.mockResolvedValue(true);
    state.current = { planKey: "company_premium", status: "active", sub: "sub_1" };
    providerState("price_PRE", "price_BUS");
    const res = await post({ planKey: "company_pilot" });
    expect(res.status).toBe(200);
    expect(acceptTerms).toHaveBeenCalledOnce();
    expect(sdk.subscriptionSchedules.update).toHaveBeenCalledOnce();
    const written = sdk.subscriptionSchedules.update.mock.calls[0][1];
    expect(written).not.toHaveProperty("end_behavior");
    expect(written.phases.map((phase: { items: { price: string }[] }) => phase.items[0].price))
      .toEqual(["price_PRE", "price_START"]);
    expect(acceptTerms.mock.invocationCallOrder[0]).toBeLessThan(sdk.subscriptionSchedules.update.mock.invocationCallOrder[0]);
  });

});
