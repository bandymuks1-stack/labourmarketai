import { describe, it, expect } from "vitest";
import { ENTITLING_STATUSES, resolveEntitlements, entitlementAllows, subscriptionStatusEntitles } from "./entitlements-v1";
import { limitFor } from "./entitlements";
import { getPlan } from "./plans";

const base = {
  billingActive: true,
  isAdmin: false,
  audience: "company" as const,
  subscriptionPlanKey: null as string | null,
  subscriptionStatus: null as
    | "none" | "trialing" | "active" | "past_due" | "unpaid" | "cancelled" | "incomplete" | "expired" | null,
  manualOverridePlanKey: null as string | null,
};

describe("resolveEntitlements — subscription-derived", () => {
  it("the queried statuses are exactly the entitling ones", () => {
    const all = ["none", "trialing", "active", "past_due", "unpaid", "cancelled", "incomplete", "expired"];
    expect(all.filter(subscriptionStatusEntitles).sort()).toEqual([...ENTITLING_STATUSES].sort());
  });

  it("an ACTIVE subscription grants its plan", () => {
    const c = resolveEntitlements({ ...base, subscriptionPlanKey: "company_pilot", subscriptionStatus: "active" });
    expect(c.source).toBe("subscription");
    expect(c.effectivePlanKey).toBe("company_pilot");
    expect(c.active).toBe(true);
  });

  it("trialing also grants", () => {
    const c = resolveEntitlements({ ...base, subscriptionPlanKey: "company_pilot", subscriptionStatus: "trialing" });
    expect(c.active).toBe(true);
  });

  it("past_due is a flagged GRACE (still active for now)", () => {
    const c = resolveEntitlements({ ...base, subscriptionPlanKey: "company_pilot", subscriptionStatus: "past_due" });
    expect(c.active).toBe(true);
    expect(c.grace).toBe(true);
  });

  it("cancelled / expired / unpaid → fall back to free (not active)", () => {
    for (const s of ["cancelled", "expired", "unpaid"] as const) {
      const c = resolveEntitlements({ ...base, subscriptionPlanKey: "company_pilot", subscriptionStatus: s });
      expect(c.active, s).toBe(false);
      expect(c.source).toBe("free");
    }
  });

  it("admin override → admin_internal, always active", () => {
    const c = resolveEntitlements({ ...base, isAdmin: true });
    expect(c.source).toBe("admin");
    expect(c.effectivePlanKey).toBe("admin_internal");
    expect(c.active).toBe(true);
  });

  it("a manual override (admin-granted pilot) grants the plan with no subscription", () => {
    const c = resolveEntitlements({ ...base, manualOverridePlanKey: "agency_pilot", audience: "agency" });
    expect(c.source).toBe("manual_override");
    expect(c.active).toBe(true);
  });

  it("no subscription + billing active → free, inactive", () => {
    const c = resolveEntitlements({ ...base, audience: "worker" });
    expect(c.source).toBe("free");
    expect(c.effectivePlanKey).toBe("free_worker");
    expect(c.active).toBe(false);
  });

  it("billing DISABLED → permissive (pilot preserved, not enforced)", () => {
    const c = resolveEntitlements({ ...base, billingActive: false, audience: "company" });
    expect(c.enforced).toBe(false);
    expect(c.source).toBe("billing_disabled");
  });
});

describe("entitlementAllows — enforcement", () => {
  it("permissive when not enforced (billing disabled) — nothing hard-locked", () => {
    const c = resolveEntitlements({ ...base, billingActive: false });
    expect(entitlementAllows(c, "booking_requests")).toBe(true);
  });

  it("active company_pilot subscription unlocks its features", () => {
    const c = resolveEntitlements({ ...base, subscriptionPlanKey: "company_pilot", subscriptionStatus: "active" });
    expect(entitlementAllows(c, "booking_requests")).toBe(true);
    expect(entitlementAllows(c, "candidate_readiness_summaries")).toBe(true);
  });

  it("a free worker (enforced) cannot use a paid company feature", () => {
    const c = resolveEntitlements({ ...base, audience: "worker" });
    expect(entitlementAllows(c, "booking_requests")).toBe(false);
  });

  it("a free worker keeps free features", () => {
    const c = resolveEntitlements({ ...base, audience: "worker" });
    expect(entitlementAllows(c, "worker_journal")).toBe(true);
    expect(entitlementAllows(c, "readiness_checklist_countries")).toBe(true);
  });

  it("cancelled subscription falls back to ORGANIZATION FREE (enforced): 1 active position, not the unmetered paid plan", () => {
    const c = resolveEntitlements({ ...base, subscriptionPlanKey: "company_pilot", subscriptionStatus: "cancelled", audience: "company" });
    expect(c.effectivePlanKey).toBe("free_organization");
    expect(c.source).toBe("free");
    expect(c.active).toBe(false);
    expect(limitFor(getPlan(c.effectivePlanKey)!, "company_create_needs")).toBe(1);
    expect(limitFor(getPlan("company_pilot")!, "company_create_needs")).toBeNull(); // unmetered
    // the free organization plan still allows a booking (1-position scale) —
    // the ceiling, not the capability, is what the subscription bought
    expect(entitlementAllows(c, "booking_requests")).toBe(true);
  });
});
