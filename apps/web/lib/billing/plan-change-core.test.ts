/**
 * OI-189 — BUSINESS / PREMIUM sellable: orderability is deny-by-default, the
 * cap ladder has ONE home (the catalogue), and a plan change is an upgrade now
 * or a downgrade at period end on the ONE existing subscription.
 */
import { describe, expect, it } from "vitest";

import {
  evaluatePlanChangeRequest,
  isPlanOrderable,
  paidOrganizationPlanDbSlug,
  paidOrganizationPlanRank,
  planChangeIdempotencyKey,
  planRowActive,
  downgradePhaseCarryOver,
} from "./plan-change-core";
import { BUSINESS_PLAN_KEY, ORGANIZATION_PLAN_KEY, PAID_ORGANIZATION_PLAN_KEYS, PREMIUM_PLAN_KEY, getPlan } from "./plans";
import { limitFor } from "./entitlements";
import { PLAN_CAP_KEYS, PLAN_CAP_TIERS, PLAN_CAP_TIER_PLAN_KEYS } from "@/lib/commercial/plan-caps-ladder";

const ROWS = [
  { slug: "free", price_eur_monthly: 0 },
  { slug: "business", price_eur_monthly: 95 },
  { slug: "org_business", price_eur_monthly: 495 },
  { slug: "org_premium", price_eur_monthly: 995 },
];

describe("the paid organization ladder", () => {
  it("is START < BUSINESS < PREMIUM, each with its public.plans row", () => {
    expect([...PAID_ORGANIZATION_PLAN_KEYS]).toEqual(["company_pilot", "company_business", "company_premium"]);
    expect(PAID_ORGANIZATION_PLAN_KEYS.map(paidOrganizationPlanRank)).toEqual([0, 1, 2]);
    expect(PAID_ORGANIZATION_PLAN_KEYS.map(paidOrganizationPlanDbSlug)).toEqual(["business", "org_business", "org_premium"]);
    expect(paidOrganizationPlanRank("free_organization")).toBe(-1);
    expect(paidOrganizationPlanRank("agency_pilot")).toBe(-1);
    expect(paidOrganizationPlanDbSlug("agency_pilot")).toBeNull();
  });

  it("the cap figures have ONE home: the catalogue entries; the ladder is derived from them", () => {
    expect(PLAN_CAP_TIERS).toEqual({
      start: { organization_users: 5, organization_people: 50, organization_projects: 10 },
      business: { organization_users: 25, organization_people: 500, organization_projects: 100 },
      premium: { organization_users: 100, organization_people: 2000, organization_projects: 1000 },
    });
    for (const [tier, planKey] of Object.entries(PLAN_CAP_TIER_PLAN_KEYS)) {
      const plan = getPlan(planKey)!;
      for (const cap of PLAN_CAP_KEYS) {
        expect(limitFor(plan, cap), `${planKey} ${cap}`).toBe(PLAN_CAP_TIERS[tier as keyof typeof PLAN_CAP_TIERS][cap]);
      }
    }
    expect(PLAN_CAP_TIER_PLAN_KEYS).toEqual({ start: ORGANIZATION_PLAN_KEY, business: BUSINESS_PLAN_KEY, premium: PREMIUM_PLAN_KEY });
  });

  it("BUSINESS and PREMIUM include everything START does (the caps grow; the agency client limit is lifted)", () => {
    const start = getPlan(ORGANIZATION_PLAN_KEY)!;
    for (const k of [BUSINESS_PLAN_KEY, PREMIUM_PLAN_KEY]) {
      const p = getPlan(k)!;
      expect(p.audience).toBe("company");
      expect(p.launch).toBe("sellable");
      for (const [f, v] of Object.entries(start.entitlements)) {
        const pv = p.entitlements[f as keyof typeof p.entitlements];
        // Agency tools: START's 3-client figure becomes no limit (decision S1, 2026-12-09).
        if (f === "agency_multi_company") expect(pv, `${k} ${f}`).toBe(true);
        else if (typeof v === "number") expect(pv as number).toBeGreaterThan(v);
        else expect(pv, `${k} ${f}`).toBe(v);
      }
    }
    expect(start.entitlements.agency_multi_company).toBe(3);
  });
});

describe("orderable = sellable AND price slot set AND plan row active (deny by default)", () => {
  it("row active only when present with a positive figure; unreadable → not active", () => {
    expect(planRowActive(BUSINESS_PLAN_KEY, ROWS)).toBe(true);
    expect(planRowActive(PREMIUM_PLAN_KEY, ROWS)).toBe(true);
    expect(planRowActive(BUSINESS_PLAN_KEY, null)).toBe(false);
    expect(planRowActive(BUSINESS_PLAN_KEY, ROWS.filter((r) => r.slug !== "org_business"))).toBe(false);
    expect(planRowActive(PREMIUM_PLAN_KEY, [{ slug: "org_premium", price_eur_monthly: null }])).toBe(false);
    expect(planRowActive("free_organization", ROWS)).toBe(false);
  });

  it("every missing piece refuses", () => {
    for (const k of PAID_ORGANIZATION_PLAN_KEYS) {
      expect(isPlanOrderable({ planKey: k, priceConfigured: true, rowActive: true })).toBe(true);
      expect(isPlanOrderable({ planKey: k, priceConfigured: false, rowActive: true })).toBe(false);
      expect(isPlanOrderable({ planKey: k, priceConfigured: true, rowActive: false })).toBe(false);
    }
    for (const k of ["agency_pilot", "worker_plus", "free_organization", "unknown"]) {
      expect(isPlanOrderable({ planKey: k, priceConfigured: true, rowActive: true }), k).toBe(false);
    }
  });
});

describe("plan change gate", () => {
  const base = {
    config: { state: "stripe_test" as const },
    authenticated: true,
    orgBinding: "verified" as const,
    targetOrderable: true,
  };
  const on = (planKey: string, status: "active" | "trialing" | "past_due" = "active") => ({
    planKey,
    status,
    providerSubscriptionId: "sub_123",
  });

  it("upgrade START → BUSINESS / PREMIUM and BUSINESS → PREMIUM", () => {
    expect(evaluatePlanChangeRequest({ ...base, targetPlanKey: BUSINESS_PLAN_KEY, current: on(ORGANIZATION_PLAN_KEY) })).toMatchObject({ ok: true, direction: "upgrade" });
    expect(evaluatePlanChangeRequest({ ...base, targetPlanKey: PREMIUM_PLAN_KEY, current: on(ORGANIZATION_PLAN_KEY, "trialing") })).toMatchObject({ ok: true, direction: "upgrade" });
    expect(evaluatePlanChangeRequest({ ...base, targetPlanKey: PREMIUM_PLAN_KEY, current: on(BUSINESS_PLAN_KEY) })).toMatchObject({ ok: true, direction: "upgrade", fromPlanKey: BUSINESS_PLAN_KEY });
  });

  it("downgrade PREMIUM → BUSINESS / START and BUSINESS → START", () => {
    expect(evaluatePlanChangeRequest({ ...base, targetPlanKey: BUSINESS_PLAN_KEY, current: on(PREMIUM_PLAN_KEY) })).toMatchObject({ ok: true, direction: "downgrade" });
    expect(evaluatePlanChangeRequest({ ...base, targetPlanKey: ORGANIZATION_PLAN_KEY, current: on(PREMIUM_PLAN_KEY) })).toMatchObject({ ok: true, direction: "downgrade" });
    expect(evaluatePlanChangeRequest({ ...base, targetPlanKey: ORGANIZATION_PLAN_KEY, current: on(BUSINESS_PLAN_KEY) })).toMatchObject({ ok: true, direction: "downgrade" });
  });

  it("refuses: billing off / live blocked, no auth, no authority, not orderable, same plan, no live subscription", () => {
    const g = (o: Partial<Parameters<typeof evaluatePlanChangeRequest>[0]>) =>
      evaluatePlanChangeRequest({ ...base, targetPlanKey: BUSINESS_PLAN_KEY, current: on(ORGANIZATION_PLAN_KEY), ...o });
    expect(g({ config: { state: "disabled" } })).toMatchObject({ ok: false, reason: "payments_disabled" });
    expect(g({ config: { state: "stripe_live_blocked" } })).toMatchObject({ ok: false, reason: "live_blocked" });
    expect(g({ authenticated: false })).toMatchObject({ ok: false, reason: "not_authenticated" });
    expect(g({ orgBinding: "not_member" })).toMatchObject({ ok: false, reason: "not_organization_member" });
    expect(g({ orgBinding: "missing" })).toMatchObject({ ok: false, reason: "organization_required" });
    expect(g({ targetPlanKey: "agency_pilot" })).toMatchObject({ ok: false, reason: "not_a_paid_organization_plan" });
    expect(g({ targetOrderable: false })).toMatchObject({ ok: false, reason: "plan_not_orderable" });
    // the current plan again = keep (releases a pending downgrade, terms v4 M15)
    expect(g({ current: on(BUSINESS_PLAN_KEY) })).toMatchObject({ ok: true, direction: "keep", fromPlanKey: BUSINESS_PLAN_KEY, toPlanKey: BUSINESS_PLAN_KEY });
    expect(g({ current: null })).toMatchObject({ ok: false, reason: "no_active_subscription" });
    expect(g({ current: on(ORGANIZATION_PLAN_KEY, "past_due") })).toMatchObject({ ok: false, reason: "no_active_subscription" });
    // a manual grant or a pilot pass has no Stripe subscription to update
    expect(g({ current: { ...on(ORGANIZATION_PLAN_KEY), providerSubscriptionId: "manual_x" } })).toMatchObject({ ok: false, reason: "no_active_subscription" });
    expect(g({ current: { ...on(ORGANIZATION_PLAN_KEY), providerSubscriptionId: "pilotpass_x" } })).toMatchObject({ ok: false, reason: "no_active_subscription" });
  });

  it("idempotency key binds subscription, both plans and a 10-minute window", () => {
    const k = (nowMs: number, to: string = PREMIUM_PLAN_KEY) =>
      planChangeIdempotencyKey({ providerSubscriptionId: "sub_1", fromPlanKey: ORGANIZATION_PLAN_KEY, toPlanKey: to, nowMs });
    expect(k(0)).toBe(k(599_999));
    expect(k(0)).not.toBe(k(600_000));
    expect(k(0)).not.toBe(k(0, BUSINESS_PLAN_KEY));
  });
});

describe("the plan change lands through the signed webhook (OI-189 journey: upgrade / downgrade → entitlements)", () => {
  it("customer.subscription.updated after a change carries the TARGET plan in the canonical metadata and its price", async () => {
    const { parseSubscriptionObject } = await import("./webhook-core");
    for (const target of [BUSINESS_PLAN_KEY, PREMIUM_PLAN_KEY, ORGANIZATION_PLAN_KEY]) {
      const u = parseSubscriptionObject(
        {
          id: "sub_1",
          customer: "cus_1",
          status: "active",
          // what changeSubscriptionPlan writes (nextMeta) — the old plan_key is overwritten
          metadata: { canonical_plan_key: target, plan_key: target, organization_id: "org-1" },
          items: { data: [{ price: { id: `price_${target}`, unit_amount: 49500, currency: "eur" } }] },
        },
        true,
      );
      expect(u).toMatchObject({ planKey: target, organizationId: "org-1", status: "active", providerPriceId: `price_${target}` });
    }
  });
});

describe("S3 (review of #4056): a downgrade keeps the current phase's trial, tax and discounts", () => {
  const NOW = 1_800_000_000;
  const PHASE = {
    start_date: NOW - 86_400,
    end_date: NOW + 20 * 86_400,
    trial_end: NOW + 5 * 86_400,
    automatic_tax: { enabled: true, liability: { type: "account", account: { id: "acct_1" } } },
    default_tax_rates: [{ id: "txr_1" }, "txr_2"],
    discounts: [{ discount: { id: "di_1" }, coupon: "co_1" }, { coupon: { id: "co_2" } }, { promotion_code: "promo_1" }],
    billing_cycle_anchor: "phase_start" as const,
  };

  it("the current phase params carry trial_end, automatic_tax, tax rates, discounts and the anchor", () => {
    const r = downgradePhaseCarryOver({ phase: PHASE, subscriptionStatus: "trialing", subscriptionTrialEnd: null, nowSec: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.current).toEqual({
      trial_end: NOW + 5 * 86_400,
      automatic_tax: { enabled: true, liability: { type: "account", account: "acct_1" } },
      default_tax_rates: ["txr_1", "txr_2"],
      discounts: [{ discount: "di_1" }, { coupon: "co_2" }, { promotion_code: "promo_1" }],
      billing_cycle_anchor: "phase_start",
    });
    // The next phase keeps tax settings and the ALREADY applied discount only.
    expect(r.next).toEqual({
      automatic_tax: { enabled: true, liability: { type: "account", account: "acct_1" } },
      default_tax_rates: ["txr_1", "txr_2"],
      discounts: [{ discount: "di_1" }],
    });
  });

  it("a trialing subscription falls back to the subscription's trial end", () => {
    const r = downgradePhaseCarryOver({
      phase: { start_date: NOW, end_date: NOW + 10, trial_end: null },
      subscriptionStatus: "trialing",
      subscriptionTrialEnd: NOW + 100,
      nowSec: NOW,
    });
    expect(r).toEqual({ ok: true, current: { trial_end: NOW + 100 }, next: {} });
  });

  it("a trialing subscription whose trial end is unknown is refused (never ended by the change)", () => {
    expect(
      downgradePhaseCarryOver({ phase: { start_date: NOW, end_date: NOW + 10 }, subscriptionStatus: "trialing", subscriptionTrialEnd: null, nowSec: NOW }),
    ).toEqual({ ok: false, reason: "trial_carry_over_impossible" });
  });

  it("an active subscription with a past trial sends no trial_end", () => {
    const r = downgradePhaseCarryOver({
      phase: { start_date: NOW - 100, end_date: NOW + 10, trial_end: NOW - 50 },
      subscriptionStatus: "active",
      subscriptionTrialEnd: NOW - 50,
      nowSec: NOW,
    });
    expect(r).toEqual({ ok: true, current: {}, next: {} });
  });
});
