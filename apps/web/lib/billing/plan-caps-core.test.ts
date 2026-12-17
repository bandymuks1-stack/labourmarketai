import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { resolveEntitlements, type EntitlementContext } from "@/lib/billing/entitlements-v1";
import {
  HIGHEST_PLAN_CAP_TIER,
  PLAN_CAP_KEYS,
  PLAN_CAP_TIERS,
  nextPlanCapTier,
} from "@/lib/commercial/plan-caps-ladder";
import { getPlan } from "@/lib/billing/plans";
import { decidePlanCap, planCapLimit, planCapMessage, planCapRefusal } from "./plan-caps-core";

/**
 * FN-7.15 — plan caps on users, people and projects (paid-tiers proposal
 * §4.2 build item 1). Every cap × every plan, the fail-closed rule, the
 * VIP rule and the downgrade rule.
 */

const ctx = (over: Partial<Parameters<typeof resolveEntitlements>[0]> = {}): EntitlementContext =>
  resolveEntitlements({
    billingActive: true,
    isAdmin: false,
    audience: "company",
    subscriptionPlanKey: null,
    subscriptionStatus: null,
    manualOverridePlanKey: null,
    ...over,
  });

const START = () => ctx({ subscriptionPlanKey: "company_pilot", subscriptionStatus: "active" });

describe("the figures are the approved proposal's, read not invented", () => {
  const proposal = readFileSync(
    join(__dirname, "..", "..", "..", "..", "docs", "commercial", "paid-tiers-proposal-2026-11-23.md"),
    "utf8",
  );

  it("§1 table rows carry exactly the ladder's START / BUSINESS / PREMIUM figures", () => {
    expect(proposal).toContain("| **Users in the organization** | as today (no limit) | 5 | 25 | 100 | by contract |");
    expect(proposal).toContain("| **People managed (workers, crew, roster)** | as today (no limit) | 50 | 500 | 2,000 | by contract |");
    expect(proposal).toContain("| **Projects** | as today (no limit) | 10 | 100 | 1,000 | by contract |");
    expect(PLAN_CAP_TIERS.start).toEqual({ organization_users: 5, organization_people: 50, organization_projects: 10 });
    expect(PLAN_CAP_TIERS.business).toEqual({ organization_users: 25, organization_people: 500, organization_projects: 100 });
    expect(PLAN_CAP_TIERS.premium).toEqual({ organization_users: 100, organization_people: 2000, organization_projects: 1000 });
  });

  it("the catalogue carries START's figures on company_pilot and NO limit on FREE", () => {
    const start = getPlan("company_pilot")!;
    const free = getPlan("free_organization")!;
    for (const k of PLAN_CAP_KEYS) {
      expect(start.entitlements[k], k).toBe(PLAN_CAP_TIERS.start[k]);
      expect(free.entitlements[k], k).toBe(true);
    }
  });

  it("the next plan above each tier", () => {
    expect(nextPlanCapTier(null)).toBe("start");
    expect(nextPlanCapTier("start")).toBe("business");
    expect(nextPlanCapTier("business")).toBe("premium");
    expect(nextPlanCapTier("premium")).toBe("enterprise");
  });
});

describe("planCapLimit — which ceiling applies", () => {
  it.each(PLAN_CAP_KEYS)("%s: FREE has no ceiling (as today)", (cap) => {
    const r = planCapLimit(ctx(), cap);
    expect(r).toEqual({ limit: null, tier: null, included: true });
  });

  it.each(PLAN_CAP_KEYS)("%s: START has its proposal figure and the start tier", (cap) => {
    const r = planCapLimit(START(), cap);
    expect(r).toEqual({ limit: PLAN_CAP_TIERS.start[cap], tier: "start", included: true });
  });

  it.each(PLAN_CAP_KEYS)("%s: a VIP organization is held to the TOP of the ladder (the highest plan)", (cap) => {
    const r = planCapLimit(ctx({ vip: true }), cap);
    expect(HIGHEST_PLAN_CAP_TIER).toBe("premium");
    expect(r).toEqual({ limit: PLAN_CAP_TIERS.premium[cap], tier: "premium", included: true });
  });

  it("a cancelled START subscription falls back to FREE: no ceiling", () => {
    const r = planCapLimit(ctx({ subscriptionPlanKey: "company_pilot", subscriptionStatus: "cancelled" }), "organization_users");
    expect(r.limit).toBeNull();
  });

  it("past_due grace keeps START's ceiling", () => {
    const r = planCapLimit(ctx({ subscriptionPlanKey: "company_pilot", subscriptionStatus: "past_due" }), "organization_projects");
    expect(r.limit).toBe(10);
  });
});

describe("decidePlanCap — one more addition", () => {
  const base = { enforced: true, planKey: "company_pilot", tier: "start" as const };

  it.each(PLAN_CAP_KEYS)("%s on START: allowed below the figure, refused at it, with the next plan", (cap) => {
    const limit = PLAN_CAP_TIERS.start[cap];
    expect(decidePlanCap({ ...base, cap, limit, used: limit - 1 }).allowed).toBe(true);
    const refused = decidePlanCap({ ...base, cap, limit, used: limit });
    expect(refused).toEqual({ allowed: false, reason: "over_plan_cap", cap, limit, used: limit, next: "business", planKey: "company_pilot" });
  });

  it.each(PLAN_CAP_KEYS)("%s on a VIP organization: refused only at the top figure, next = enterprise", (cap) => {
    const limit = PLAN_CAP_TIERS.premium[cap];
    expect(decidePlanCap({ ...base, tier: "premium", cap, limit, used: limit - 1 }).allowed).toBe(true);
    const r = decidePlanCap({ ...base, tier: "premium", cap, limit, used: limit });
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.next).toBe("enterprise");
  });

  it("DOWNGRADE: an organization already ABOVE its figure is refused only the new addition (nothing is removed)", () => {
    // A PREMIUM-sized organization (40 users) that moved to START (5).
    const r = decidePlanCap({ ...base, cap: "organization_users", limit: 5, used: 40 });
    expect(r).toMatchObject({ allowed: false, limit: 5, used: 40 });
    // The decision never names anything to delete: its only output is "may one more be added".
    expect(Object.keys(r).sort()).toEqual(["allowed", "cap", "limit", "next", "planKey", "reason", "used"]);
    expect(planCapMessage({ cap: "organization_users", limit: 5, used: 40 })).toMatch(/nothing already here was removed/);
  });

  it("a batch is checked as a whole: 45 + 6 does not fit 50, 45 + 5 does", () => {
    expect(decidePlanCap({ ...base, cap: "organization_people", limit: 50, used: 45, adding: 6 }).allowed).toBe(false);
    expect(decidePlanCap({ ...base, cap: "organization_people", limit: 50, used: 45, adding: 5 }).allowed).toBe(true);
  });

  it("billing not enforced: always allowed, whatever the count (the pilot is not locked)", () => {
    expect(decidePlanCap({ ...base, enforced: false, cap: "organization_projects", limit: 10, used: 999 }).allowed).toBe(true);
  });

  it("no numeric ceiling (FREE): allowed and an unreadable count cannot block it", () => {
    expect(decidePlanCap({ ...base, cap: "organization_people", limit: null, tier: null, used: null }).allowed).toBe(true);
  });

  it("a ceiling with an UNREADABLE count fails closed", () => {
    const r = decidePlanCap({ ...base, cap: "organization_people", limit: 50, used: null });
    expect(r.allowed).toBe(false);
  });

  it("a plan that does not include the capability is refused under enforcement", () => {
    expect(decidePlanCap({ ...base, cap: "organization_users", limit: null, used: 0, included: false }).allowed).toBe(false);
  });

  it("the refusal shape every action returns", () => {
    const r = decidePlanCap({ ...base, cap: "organization_projects", limit: 10, used: 10 });
    if (r.allowed) throw new Error("expected a refusal");
    expect(planCapRefusal(r)).toEqual({ code: "over_plan_cap", cap: "organization_projects", limit: 10, used: 10, next: "business" });
  });
});
