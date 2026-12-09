/**
 * OI-189 — /api/billing/change-plan, every collaborator mocked.
 *
 *   - the body carries ONLY planKey (anything else → 400 before any read);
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
  pilotPass: false,
  vip: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } })),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfigFor: () => ({ state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" }),
  billingPilotPassEnabled: () => state.pilotPass,
}));
vi.mock("@/lib/billing/prices", () => ({
  testPriceIdFor: (k: string) => ({ company_pilot: "price_START", company_business: "price_BUS", company_premium: "price_PRE" })[k] ?? null,
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => ({ subject: { type: "organization", id: "org-1" }, billingAuthority: state.authority })),
}));
vi.mock("@/lib/billing/vip-organizations", () => ({ isVipOrganization: () => state.vip }));
vi.mock("@/lib/billing/orderable-plans", () => ({
  isPaidPlanOrderableNow: vi.fn(async (k: string) => state.orderable.includes(k)),
}));
vi.mock("@/lib/billing/subscription-store", () => ({
  findScopedSubscription: vi.fn(async ({ planKey }: { planKey: string }) =>
    state.current && state.current.planKey === planKey
      ? { status: "found", row: { providerSubscriptionId: state.current.sub, status: state.current.status, testMode: true } }
      : { status: "none" },
  ),
}));
const change = vi.fn();
vi.mock("@/lib/billing/provider", () => ({
  getBillingProvider: vi.fn(async () => ({ id: "stripe_test", active: true, changeSubscriptionPlan: change })),
}));

import { POST } from "@/app/api/billing/change-plan/route";

function post(body: unknown): Promise<Response> {
  return POST(new Request("http://localhost/api/billing/change-plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  state.user = { id: "user-1", email: "o@example.com" };
  state.authority = true;
  state.orderable = ["company_pilot", "company_business", "company_premium"];
  state.current = { planKey: "company_pilot", status: "active", sub: "sub_1" };
  state.pilotPass = false;
  state.vip = false;
  change.mockReset();
  change.mockResolvedValue({ ok: true, effective: "now", effectiveAt: null });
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

  it("PREMIUM → START: downgrade at period end", async () => {
    state.current = { planKey: "company_premium", status: "active", sub: "sub_9" };
    change.mockResolvedValue({ ok: true, effective: "period_end", effectiveAt: "2027-01-09T00:00:00.000Z" });
    const res = await post({ planKey: "company_pilot" });
    expect(await res.json()).toMatchObject({ ok: true, direction: "downgrade", effective: "period_end" });
    expect(change.mock.calls[0][0]).toMatchObject({ providerSubscriptionId: "sub_9", priceId: "price_START", direction: "downgrade" });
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
    state.pilotPass = true;
    expect((await (await post({ planKey: "company_premium" })).json()).reason).toBe("pilot_pass_active");
    state.pilotPass = false;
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
