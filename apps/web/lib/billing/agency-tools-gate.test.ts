import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolveEntitlements, type EntitlementContext } from "@/lib/billing/entitlements-v1";
import {
  AGENCY_CLIENT_LIMIT_CUTOVER,
  AGENCY_TOOLS_FEATURE,
  AGENCY_TOOLS_MESSAGE,
  agencyClientLimit,
  decideAgencyTools,
  isGrandfatheredOrganization,
  lowestAgencyToolsTier,
  nextAgencyClientTier,
} from "@/lib/billing/agency-tools-core";
import { getPlan } from "@/lib/billing/plans";
import { planIncludes } from "@/lib/billing/entitlements";

/**
 * OI-191 — agency tools by plan, re-cut by coordinator decision S1
 * (2026-12-09, review of #4056 B2): FREE 1 client, START 3, BUSINESS and
 * PREMIUM no limit; organizations created before the cutover keep their agency
 * tools unchanged. The pure decision, the catalogue figures, and the server
 * gate's subject resolution (whose plan is asked, which list is counted).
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

// The service-role reader: organizations.created_at / legacy_company_id and
// the per-door client counts.
let orgRow: { created_at: string | null; legacy_company_id: string | null } | null = null;
let clientCount: number | null = 0;
const adminReads: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      const read = { table, filters: [] as Array<[string, unknown]> };
      adminReads.push(read);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select: () => b,
        eq: (c: string, v: unknown) => (read.filters.push([c, v]), b),
        in: (c: string, v: unknown) => (read.filters.push([c, v]), b),
        maybeSingle: async () => ({ data: orgRow, error: null }),
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve(
            clientCount === null ? { count: null, error: { code: "XX000" } } : { count: clientCount, error: null },
          ).then(ok),
      };
      return b;
    },
  }),
}));

import { gateAgencyTools } from "./agency-tools-gate";

const NEW_ORG = { created_at: "2026-12-11T09:00:00Z", legacy_company_id: "c-agency" };
const OLD_ORG = { created_at: "2026-06-01T09:00:00Z", legacy_company_id: "c-agency" };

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
  adminReads.length = 0;
  orgRow = NEW_ORG;
  clientCount = 0;
  employer = { ok: false, reason: "none" };
  orgOfCompany = null;
});

describe("the catalogue figures: the agency CLIENT limit per plan", () => {
  it("FREE 1 client, START 3 clients, BUSINESS and PREMIUM no limit — every organization plan includes agency tools", () => {
    expect(agencyClientLimit("free_organization")).toBe(1);
    expect(agencyClientLimit("company_pilot")).toBe(3);
    expect(agencyClientLimit("company_business")).toBeNull();
    expect(agencyClientLimit("company_premium")).toBeNull();
    for (const k of ["free_organization", "company_pilot", "company_business", "company_premium"]) {
      expect(planIncludes(getPlan(k)!, AGENCY_TOOLS_FEATURE), k).toBe(true);
    }
    expect(agencyClientLimit("no_such_plan")).toBe(0);
  });

  it("the refusal links to the next plan with room, derived from the catalogue", () => {
    expect(lowestAgencyToolsTier()).toBe("start");
    expect(nextAgencyClientTier(1)).toBe("start");
    expect(nextAgencyClientTier(3)).toBe("business");
  });

  it("grandfathering: created before the cutover, or unknown, keeps agency tools unchanged", () => {
    expect(AGENCY_CLIENT_LIMIT_CUTOVER).toBe("2026-12-10T00:00:00Z");
    expect(isGrandfatheredOrganization("2026-12-09T23:59:59Z")).toBe(true);
    expect(isGrandfatheredOrganization("2026-12-10T00:00:00Z")).toBe(false);
    expect(isGrandfatheredOrganization(null)).toBe(true);
    expect(isGrandfatheredOrganization("not a date")).toBe(true);
  });
});

describe("decideAgencyTools (pure)", () => {
  it("billing not enforced: allowed on every plan (the pilot is never locked)", () => {
    const c = ctxFor(null, { billingActive: false });
    expect(decideAgencyTools(c, false, { newClient: { used: 99 } })).toEqual({ allowed: true, enforced: false });
  });

  it("a NEW organization on FREE: the first client passes, the second is refused with START as the next plan", () => {
    const free = ctxFor(null);
    expect(decideAgencyTools(free, true, { grandfathered: false, newClient: { used: 0 } })).toEqual({ allowed: true, enforced: true });
    expect(decideAgencyTools(free, true, { grandfathered: false, newClient: { used: 1 } })).toEqual({
      allowed: false,
      reason: "agency_client_limit_reached",
      next: "start",
      planKey: "free_organization",
      limit: 1,
    });
  });

  it("a NEW organization on START: 3 clients, the fourth is refused with BUSINESS as the next plan", () => {
    const start = ctxFor("company_pilot");
    expect(decideAgencyTools(start, true, { grandfathered: false, newClient: { used: 2 } })).toMatchObject({ allowed: true });
    expect(decideAgencyTools(start, true, { grandfathered: false, newClient: { used: 3 } })).toMatchObject({
      allowed: false,
      reason: "agency_client_limit_reached",
      next: "business",
      limit: 3,
    });
  });

  it("BUSINESS and PREMIUM: no client limit", () => {
    for (const k of ["company_business", "company_premium"]) {
      expect(decideAgencyTools(ctxFor(k), true, { grandfathered: false, newClient: { used: 10_000 } })).toEqual({ allowed: true, enforced: true });
    }
  });

  it("an EXISTING organization (before the cutover) keeps agency tools unchanged on FREE and START", () => {
    expect(decideAgencyTools(ctxFor(null), true, { grandfathered: true, newClient: { used: 50 } })).toEqual({ allowed: true, enforced: true });
    expect(decideAgencyTools(ctxFor("company_pilot"), true, { grandfathered: true, newClient: { used: 50 } })).toEqual({ allowed: true, enforced: true });
  });

  it("actions on an existing client (offer, draft, link) are never limited", () => {
    expect(decideAgencyTools(ctxFor(null), true, { grandfathered: false })).toEqual({ allowed: true, enforced: true });
  });

  it("an unreadable count on a limited plan is refused (fail closed, as the plan caps)", () => {
    expect(decideAgencyTools(ctxFor(null), true, { grandfathered: false, newClient: { used: null } })).toMatchObject({
      allowed: false,
      reason: "agency_client_limit_reached",
    });
  });

  it("a plan without agency tools at all is refused with the lowest tier that has them", () => {
    expect(decideAgencyTools(ctxFor(null), false, { grandfathered: false })).toMatchObject({
      allowed: false,
      reason: "agency_tools_not_in_plan",
      next: "start",
    });
  });

  it("a VIP organization counts as the highest plan", () => {
    const c = ctxFor(null, { vip: true });
    expect(c.source).toBe("vip");
    expect(decideAgencyTools(c, false, { newClient: { used: 99 } })).toEqual({ allowed: true, enforced: true });
  });

  it("the MCP sentence says nothing was removed and names the figures", () => {
    expect(AGENCY_TOOLS_MESSAGE).toMatch(/Free: 1 client, START: 3 clients/);
    expect(AGENCY_TOOLS_MESSAGE).toMatch(/nothing already here was removed/i);
  });
});

describe("gateAgencyTools (server): whose plan is asked, which list is counted", () => {
  it("the agency company's own organization, with the shared predicate", async () => {
    orgOfCompany = "org-agency";
    ctx = ctxFor("company_pilot");
    clientCount = 3;
    const g = await gateAgencyTools({ supabase, agencyCompanyId: "c-agency", newClient: "client_connection" });
    expect(entitlementCalls).toEqual([{ supabase, userId: "u-1", organizationId: "org-agency" }]);
    expect(g).toMatchObject({ allowed: false, next: "business", organizationId: "org-agency", limit: 3 });
    const count = adminReads.find((r) => r.table === "agency_client_connections")!;
    expect(count.filters).toContainEqual(["agency_company_id", "c-agency"]);
    expect(count.filters).toContainEqual(["status", ["pending", "active"]]);
  });

  it("without a named company: the active employer workspace's organization; the client list is counted", async () => {
    employer = { ok: true, organizationId: "org-ws" };
    ctx = ctxFor(null);
    clientCount = 0;
    const g = await gateAgencyTools({ supabase, userId: "u-1", newClient: "client_record" });
    expect(entitlementCalls).toEqual([{ supabase, userId: "u-1", organizationId: "org-ws" }]);
    expect(g).toEqual({ allowed: true, enforced: true, organizationId: "org-ws" });
    const count = adminReads.find((r) => r.table === "agency_clients")!;
    expect(count.filters).toContainEqual(["company_id", "c-agency"]);
  });

  it("an organization created before the cutover is never limited (no count is read)", async () => {
    orgOfCompany = "org-agency";
    orgRow = OLD_ORG;
    ctx = ctxFor(null);
    clientCount = 40;
    const g = await gateAgencyTools({ supabase, userId: "u-1", agencyCompanyId: "c-agency", newClient: "client_connection" });
    expect(g).toEqual({ allowed: true, enforced: true, organizationId: "org-agency" });
    expect(adminReads.some((r) => r.table === "agency_client_connections")).toBe(false);
  });

  it("an organization whose creation time cannot be read is treated as existing (owner rule)", async () => {
    orgOfCompany = "org-agency";
    orgRow = null;
    ctx = ctxFor(null);
    clientCount = 40;
    const g = await gateAgencyTools({ supabase, userId: "u-1", agencyCompanyId: "c-agency", newClient: "client_connection" });
    expect(g).toMatchObject({ allowed: true });
  });

  it("a cancelled BUSINESS subscription of a NEW organization falls back to FREE: 1 client", async () => {
    orgOfCompany = "org-agency";
    ctx = ctxFor("company_business", { status: "cancelled" });
    clientCount = 1;
    const g = await gateAgencyTools({ supabase, userId: "u-1", agencyCompanyId: "c-agency", newClient: "client_connection" });
    expect(g).toMatchObject({ allowed: false, reason: "agency_client_limit_reached", limit: 1 });
  });

  it("an action on an existing client is allowed on FREE without any count", async () => {
    orgOfCompany = "org-agency";
    ctx = ctxFor(null);
    const g = await gateAgencyTools({ supabase, userId: "u-1", agencyCompanyId: "c-agency" });
    expect(g).toMatchObject({ allowed: true });
    expect(adminReads.some((r) => r.table !== "organizations")).toBe(false);
  });
});
