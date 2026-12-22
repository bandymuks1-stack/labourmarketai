import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolveEntitlements, type EntitlementContext } from "@/lib/billing/entitlements-v1";

/**
 * FN-7.15 — the SERVER gate: the plan comes from the organization's
 * subscription (server-resolved), the counts come from the database, and
 * the decision is the pure core's. What is counted is pinned here.
 */

vi.mock("server-only", () => ({}));

let ctx: EntitlementContext;
const entitlementCalls: unknown[] = [];
vi.mock("@/lib/billing/effective-entitlements", () => ({
  getEffectiveEntitlements: async (caller: unknown) => {
    entitlementCalls.push(caller);
    return { ...ctx, profileId: "u-1", cancelAtPeriodEnd: false, currentPeriodEnd: null };
  },
}));

let adminClient: unknown = null;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (!adminClient) throw new Error("no service key");
    return adminClient;
  },
}));

import { gatePlanCap } from "./plan-caps-gate";

type Filter = { readonly op: string; readonly col: string; readonly val: unknown };
type Query = { readonly table: string; readonly filters: Filter[] };

/** A fake client: every head count answers from `counts[table]`; the queries are recorded. */
function fakeDb(counts: Record<string, number | "error">, legacyCompanyId: string | null = "c-1") {
  const queries: Query[] = [];
  const client = {
    from(table: string) {
      const q: Query = { table, filters: [] };
      queries.push(q);
      const b = {
        select: () => b,
        eq: (col: string, val: unknown) => (q.filters.push({ op: "eq", col, val }), b),
        neq: (col: string, val: unknown) => (q.filters.push({ op: "neq", col, val }), b),
        in: (col: string, val: unknown) => (q.filters.push({ op: "in", col, val }), b),
        maybeSingle: async () => ({ data: { legacy_company_id: legacyCompanyId }, error: null }),
        then: (resolve: (v: unknown) => unknown) => {
          const c = counts[table];
          return Promise.resolve(c === "error" ? { count: null, error: { code: "XX" } } : { count: c ?? 0, error: null }).then(resolve);
        },
      };
      return b;
    },
  };
  return { client: client as never, queries };
}

const startCtx = () =>
  resolveEntitlements({
    billingActive: true,
    isAdmin: false,
    audience: "company",
    subscriptionPlanKey: "company_pilot",
    subscriptionStatus: "active",
    manualOverridePlanKey: null,
  });

beforeEach(() => {
  entitlementCalls.length = 0;
  adminClient = null;
  ctx = startCtx();
});

describe("users: governance seats", () => {
  it("invite counts active + invited and refuses at START's 5", async () => {
    const { client, queries } = fakeDb({ company_memberships: 5 });
    const r = await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_users");
    expect(r).toMatchObject({ allowed: false, limit: 5, used: 5, next: "business" });
    expect(queries[0]).toEqual({
      table: "company_memberships",
      filters: [
        { op: "eq", col: "organization_id", val: "o-1" },
        { op: "in", col: "status", val: ["active", "invited"] },
      ],
    });
    // The plan is resolved for THIS caller acting in THIS organization.
    expect(entitlementCalls[0]).toMatchObject({ userId: "u-1", organizationId: "o-1" });
  });

  it("accept counts ACTIVE only, through the service-role reader when asked", async () => {
    const user = fakeDb({ company_memberships: 0 });
    const admin = fakeDb({ company_memberships: 4 });
    adminClient = admin.client;
    const r = await gatePlanCap({ supabase: user.client, userId: "u-2", organizationId: "o-1" }, "organization_users", {
      memberStage: "accept",
      countWithServiceRole: true,
    });
    expect(r.allowed).toBe(true);
    expect(user.queries).toHaveLength(0);
    expect(admin.queries[0].filters).toContainEqual({ op: "in", col: "status", val: ["active"] });
  });

  it("DOWNGRADE: 12 active members on START — the 13th is refused, nobody is removed", async () => {
    const { client, queries } = fakeDb({ company_memberships: 12 });
    const r = await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_users");
    expect(r).toMatchObject({ allowed: false, limit: 5, used: 12 });
    // Read-only: the gate only ever counts.
    expect(queries.every((q) => q.filters.every((f) => ["eq", "neq", "in"].includes(f.op)))).toBe(true);
  });
});

describe("people: roster + worker links + pending worker invitations", () => {
  it("adds the three counts and excludes linked roster people (no double count)", async () => {
    const { client, queries } = fakeDb({ organization_people: 30, company_workers: 15, company_worker_invitations: 4 });
    const r = await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_people");
    expect(r).toMatchObject({ allowed: true, used: 49, limit: 50 });
    expect(queries.find((q) => q.table === "organization_people")!.filters).toContainEqual({ op: "neq", col: "link_state", val: "linked" });
    expect(queries.find((q) => q.table === "company_workers")!.filters).toContainEqual({ op: "in", col: "status", val: ["active", "paused"] });
    expect(queries.find((q) => q.table === "company_worker_invitations")!.filters).toContainEqual({ op: "eq", col: "status", val: "pending" });
  });

  it("people recorded as FORMER are history: they take no place in the plan", async () => {
    const { client, queries } = fakeDb({ organization_people: 1 });
    await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_people");
    const filters = queries.find((q) => q.table === "organization_people")!.filters;
    expect(filters.filter((f) => f.col === "relationship_kind")).toEqual([
      { op: "neq", col: "relationship_kind", val: "former_employee" },
      { op: "neq", col: "relationship_kind", val: "graduate" },
    ]);
  });

  it("a batch that does not fit is refused as a whole", async () => {
    const { client } = fakeDb({ organization_people: 40, company_workers: 0, company_worker_invitations: 0 });
    const r = await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_people", { adding: 11 });
    expect(r).toMatchObject({ allowed: false, limit: 50, used: 40 });
  });

  it("an unreadable count fails closed under a ceiling", async () => {
    const { client } = fakeDb({ organization_people: 1, company_workers: "error" });
    const r = await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_people");
    expect(r.allowed).toBe(false);
  });
});

describe("projects: open projects only", () => {
  it("counts projects that are not completed and refuses at START's 10", async () => {
    const { client, queries } = fakeDb({ projects: 10 });
    const r = await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_projects");
    expect(r).toMatchObject({ allowed: false, limit: 10, used: 10, next: "business" });
    expect(queries[0].filters).toContainEqual({ op: "neq", col: "status", val: "completed" });
  });
});

describe("plans without a ceiling never count", () => {
  it("FREE: allowed, no count read at all", async () => {
    ctx = resolveEntitlements({ billingActive: true, isAdmin: false, audience: "company", subscriptionPlanKey: null, subscriptionStatus: null, manualOverridePlanKey: null });
    const { client, queries } = fakeDb({ projects: 5000 });
    const r = await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_projects");
    expect(r.allowed).toBe(true);
    expect(queries).toHaveLength(0);
  });

  it("billing not enforced: allowed, no count read", async () => {
    ctx = resolveEntitlements({ billingActive: false, isAdmin: false, audience: "company", subscriptionPlanKey: "company_pilot", subscriptionStatus: "active", manualOverridePlanKey: null });
    const { client, queries } = fakeDb({ company_memberships: 500 });
    const r = await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_users");
    expect(r.allowed).toBe(true);
    expect(queries).toHaveLength(0);
  });

  it("VIP: held to PREMIUM's figures, not START's", async () => {
    ctx = resolveEntitlements({ billingActive: true, isAdmin: false, audience: "company", subscriptionPlanKey: null, subscriptionStatus: null, manualOverridePlanKey: null, vip: true });
    const { client } = fakeDb({ projects: 999 });
    const ok = await gatePlanCap({ supabase: client, userId: "u-1", organizationId: "o-1" }, "organization_projects");
    expect(ok).toMatchObject({ allowed: true, limit: 1000 });
  });
});
