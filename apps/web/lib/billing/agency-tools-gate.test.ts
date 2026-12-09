import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolveEntitlements, type EntitlementContext } from "@/lib/billing/entitlements-v1";
import {
  AGENCY_TOOLS_FEATURE,
  AGENCY_TOOLS_MESSAGE,
  decideAgencyTools,
  lowestAgencyToolsTier,
} from "@/lib/billing/agency-tools-core";
import { getPlan } from "@/lib/billing/plans";
import { planIncludes } from "@/lib/billing/entitlements";

/**
 * OI-191 — agency tools on BUSINESS and above (paid-tiers proposal §1, §4.2).
 * The pure decision, the catalogue boundary, and the server gate's subject
 * resolution (whose plan is asked).
 */

vi.mock("server-only", () => ({}));

let ctx: EntitlementContext;
const entitlementCalls: unknown[] = [];
vi.mock("@/lib/billing/effective-entitlements", () => ({
  getEffectiveEntitlements: async (caller: unknown) => {
    entitlementCalls.push(caller ?? "cookie");
    return { ...ctx, profileId: "u-1", cancelAtPeriodEnd: false, currentPeriodEnd: null };
  },
}));

let employer: { ok: true; organizationId: string } | { ok: false; reason: string } = { ok: false, reason: "none" };
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () => employer,
}));

let orgOfCompany: string | null = null;
vi.mock("@/lib/company/resolve-organization-id", () => ({
  resolveOrganizationIdForCompany: async () => orgOfCompany,
}));

import { gateAgencyTools } from "./agency-tools-gate";

const ctxFor = (plan: string | null, opts: { billingActive?: boolean; vip?: boolean; status?: "active" | "cancelled" } = {}) =>
  resolveEntitlements({
    billingActive: opts.billingActive ?? true,
    isAdmin: false,
    audience: "company",
    subscriptionPlanKey: plan,
    subscriptionStatus: plan ? (opts.status ?? "active") : null,
    manualOverridePlanKey: null,
    vip: opts.vip,
  });

const supabase = { auth: { getUser: async () => ({ data: { user: { id: "u-1" } } }) } } as never;

beforeEach(() => {
  entitlementCalls.length = 0;
  employer = { ok: false, reason: "none" };
  orgOfCompany = null;
});

describe("the catalogue boundary: agency tools are BUSINESS and above", () => {
  it("FREE and START do not include agency tools; BUSINESS and PREMIUM do", () => {
    expect(planIncludes(getPlan("free_organization")!, AGENCY_TOOLS_FEATURE)).toBe(false);
    expect(planIncludes(getPlan("company_pilot")!, AGENCY_TOOLS_FEATURE)).toBe(false);
    expect(planIncludes(getPlan("company_business")!, AGENCY_TOOLS_FEATURE)).toBe(true);
    expect(planIncludes(getPlan("company_premium")!, AGENCY_TOOLS_FEATURE)).toBe(true);
  });

  it("the refusal links to BUSINESS, derived from the catalogue", () => {
    expect(lowestAgencyToolsTier()).toBe("business");
  });
});

describe("decideAgencyTools (pure)", () => {
  it("billing not enforced: allowed on every plan (the pilot is never locked)", () => {
    const c = ctxFor(null, { billingActive: false });
    expect(decideAgencyTools(c, false)).toEqual({ allowed: true, enforced: false });
  });

  it("FREE and START are refused with the next plan; BUSINESS and PREMIUM pass", () => {
    expect(decideAgencyTools(ctxFor(null), false)).toEqual({
      allowed: false,
      reason: "agency_tools_not_in_plan",
      next: "business",
      planKey: "free_organization",
    });
    expect(decideAgencyTools(ctxFor("company_pilot"), false)).toMatchObject({ allowed: false, planKey: "company_pilot" });
    expect(decideAgencyTools(ctxFor("company_business"), true)).toEqual({ allowed: true, enforced: true });
    expect(decideAgencyTools(ctxFor("company_premium"), true)).toEqual({ allowed: true, enforced: true });
  });

  it("a VIP organization counts as the highest plan", () => {
    const c = ctxFor(null, { vip: true });
    expect(c.source).toBe("vip");
    expect(decideAgencyTools(c, false)).toEqual({ allowed: true, enforced: true });
  });

  it("the MCP sentence says nothing was removed and names BUSINESS", () => {
    expect(AGENCY_TOOLS_MESSAGE).toMatch(/BUSINESS/);
    expect(AGENCY_TOOLS_MESSAGE).toMatch(/nothing already here was removed/i);
  });
});

describe("gateAgencyTools (server): whose plan is asked", () => {
  it("the agency company's own organization, with the shared predicate", async () => {
    orgOfCompany = "org-agency";
    ctx = ctxFor("company_pilot");
    const g = await gateAgencyTools({ supabase, agencyCompanyId: "c-agency" });
    expect(entitlementCalls).toEqual([{ supabase, userId: "u-1", organizationId: "org-agency" }]);
    expect(g).toMatchObject({ allowed: false, next: "business", organizationId: "org-agency" });
  });

  it("without a named company: the active employer workspace's organization", async () => {
    employer = { ok: true, organizationId: "org-ws" };
    ctx = ctxFor("company_business");
    const g = await gateAgencyTools({ supabase, userId: "u-1" });
    expect(entitlementCalls).toEqual([{ supabase, userId: "u-1", organizationId: "org-ws" }]);
    expect(g).toEqual({ allowed: true, enforced: true, organizationId: "org-ws" });
  });

  it("no organization resolvable: the cookie workspace's plan (never a guess)", async () => {
    ctx = ctxFor(null);
    const g = await gateAgencyTools({ supabase, userId: "u-1", agencyCompanyId: "c-unknown" });
    expect(entitlementCalls).toEqual(["cookie"]);
    expect(g).toMatchObject({ allowed: false, organizationId: null });
  });

  it("a cancelled BUSINESS subscription falls back to FREE and is refused (existing work is untouched elsewhere)", async () => {
    orgOfCompany = "org-agency";
    ctx = ctxFor("company_business", { status: "cancelled" });
    const g = await gateAgencyTools({ supabase, userId: "u-1", agencyCompanyId: "c-agency" });
    expect(g).toMatchObject({ allowed: false, reason: "agency_tools_not_in_plan" });
  });
});
