/**
 * Effective entitlements — payments production calm v1 (2026-09-22), every
 * collaborator mocked, against a scripted fake for BOTH Supabase clients.
 *
 * MEASURED defects this pins closed:
 *   1. MODE: the subscription read carried no `test_mode` filter while
 *      admission (`findScopedSubscription`) and the customer lookup did — a
 *      TEST row could entitle a LIVE workspace. Every read now filters by
 *      `config.testMode`.
 *   2. AUTHORITY: `billing_subscriptions` has ONE SELECT policy (owner or
 *      admin). Read through the user client an organization's row was
 *      visible only to the profile that paid, so an organization
 *      CO-MANAGER holding manage-billing resolved as free. The organization
 *      read now goes through the service-role client scoped by the
 *      SERVER-resolved subject; the personal read stays user-scoped.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

interface Call {
  client: "user" | "admin";
  table: string;
  filters: Array<[string, unknown]>;
}
type Outcome = { data?: unknown; count?: number | null; error?: { code?: string } | null };

const state = vi.hoisted(() => ({
  user: { id: "member-2", email: "m@example.com" } as { id: string; email: string } | null,
  roles: [{ role: "company" }] as Array<{ role: string }>,
  config: { state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" },
  subject: null as unknown,
  adminThrows: false,
  isAdmin: false,
  calls: [] as Call[],
  handler: (() => ({ data: [] })) as (c: Call) => Outcome,
}));

function fakeClient(kind: "user" | "admin") {
  return {
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from(table: string) {
      const call: Call = { client: kind, table, filters: [] };
      state.calls.push(call);
      const finish = () => {
        if (table === "profile_roles") return { data: state.roles, error: null };
        const out = state.handler(call);
        return { data: out.data ?? null, count: out.count, error: out.error ?? null };
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select() { return b; },
        eq(c: string, v: unknown) { call.filters.push([c, v]); return b; },
        is(c: string, v: unknown) { call.filters.push([c, v]); return b; },
        order() { return b; },
        in(c: string, v: unknown) { call.filters.push([c, v]); return b; },
        limit() { return b; },
        then(ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) {
          return Promise.resolve(finish()).then(ok, err);
        },
      };
      return b;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient("user")) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => {
    if (state.adminThrows) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY");
    return fakeClient("admin");
  }),
}));
vi.mock("@/lib/auth/superadmin", () => ({
  isSuperadmin: vi.fn(async () => state.isAdmin),
  isSuperadminFor: vi.fn(async () => state.isAdmin),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => state.config,
  getBillingConfigFor: () => state.config,
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => state.subject),
}));

import { getEffectiveEntitlements } from "./effective-entitlements";
import { entitlementAllows } from "./entitlements-v1";

const ORG_ROW = {
  plan_key: "company_pilot",
  status: "active",
  provider_subscription_id: "sub_live_1",
  updated_at: "2026-09-22T08:00:00.000Z",
};

/** The organization's paid row — bought by owner-1, read by someone else. */
const coManagerSubject = {
  subject: { type: "organization", id: "org-1" },
  payerProfileId: "member-2",
  billingAuthority: true,
  role: "admin",
};

const personalSubject = {
  subject: { type: "profile", id: "member-2" },
  payerProfileId: "member-2",
  billingAuthority: true,
  role: null,
};

const subsCalls = () => state.calls.filter((c) => c.table === "billing_subscriptions");
const filtersOf = (c: Call) => Object.fromEntries(c.filters);

beforeEach(() => {
  state.calls = [];
  state.user = { id: "member-2", email: "m@example.com" };
  state.roles = [{ role: "company" }];
  state.config = { state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" };
  state.subject = coManagerSubject;
  state.adminThrows = false;
  state.isAdmin = false;
  state.handler = () => ({ data: [] });
});

describe("organization subject — the co-manager resolves the organization's row", () => {
  it("reads through the service-role client scoped by the server-resolved organization id + adapter mode, never the user client", async () => {
    state.handler = (c) =>
      c.client === "admin" && filtersOf(c).organization_id === "org-1" && filtersOf(c).test_mode === false
        ? { data: [ORG_ROW] }
        : { data: [] };

    const ent = await getEffectiveEntitlements();

    expect(ent.effectivePlanKey).toBe("company_pilot");
    expect(ent.source).toBe("subscription");
    expect(ent.active).toBe(true);
    expect(ent.profileId).toBe("member-2");

    const reads = subsCalls();
    expect(reads).toHaveLength(1);
    expect(reads[0]!.client).toBe("admin");
    expect(filtersOf(reads[0]!)).toEqual({ organization_id: "org-1", test_mode: false });
    // the payer identity plays no part in the organization read
    expect(reads[0]!.filters.map(([k]) => k)).not.toContain("owner_id");
  });

  const scopedRows = (rows: readonly Record<string, unknown>[], count: number | null = rows.length) => {
    state.handler = (call) =>
      call.table === "billing_subscriptions" && filtersOf(call).organization_id === "org-1"
        ? { data: rows, count }
        : { data: [] };
  };

  it.each(["active", "trialing", "past_due"])("a closed earlier subscription cannot hide the organization's %s paid plan", async (status) => {
    scopedRows([
      { ...ORG_ROW, provider_subscription_id: "sub_closed", status: "cancelled", updated_at: "2026-09-23T09:00:00Z" },
      { ...ORG_ROW, status, current_period_end: "2026-10-22T00:00:00Z", cancel_at_period_end: true },
    ]);
    const result = await getEffectiveEntitlements();
    expect(result).toMatchObject({
      effectivePlanKey: ORG_ROW.plan_key, source: "subscription", active: true,
      subscriptionStatus: status, grace: status === "past_due",
      currentPeriodEnd: "2026-10-22T00:00:00Z", cancelAtPeriodEnd: true,
    });
  });

  it.each(["payer-only", "uncounted"])("a %s read cannot restore an older paid plan", async (mode) => {
    state.adminThrows = mode === "payer-only";
    scopedRows([{ ...ORG_ROW, provider_subscription_id: "sub_closed", status: "cancelled" }, ORG_ROW],
      mode === "uncounted" ? null : 2);
    expect(await getEffectiveEntitlements()).toMatchObject({ source: "free", active: false, subscriptionStatus: "cancelled" });
  });

  it("an inconsistent paged history keeps limits enforced", async () => {
    scopedRows([{ ...ORG_ROW, status: "cancelled" }, ORG_ROW], 3);
    expect(await getEffectiveEntitlements()).toMatchObject({ source: "free", enforced: true, active: false });
  });

  it("two qualifying organization plans keep their existing newest-first order", async () => {
    scopedRows([ORG_ROW, { ...ORG_ROW, provider_subscription_id: "sub_older", plan_key: "company_business" }]);
    expect((await getEffectiveEntitlements()).effectivePlanKey).toBe(ORG_ROW.plan_key);
  });

  it("an expired pass and a retired plan key never restore paid rights", async () => {
    scopedRows([
      { ...ORG_ROW, status: "cancelled" },
      { ...ORG_ROW, provider_subscription_id: null, plan_key: "company_premium" },
      { ...ORG_ROW, provider_subscription_id: "old_placeholder", plan_key: "company_premium" },
      { ...ORG_ROW, provider_subscription_id: "pilotpass_old", current_period_end: "2000-01-01T00:00:00Z" },
      { ...ORG_ROW, provider_subscription_id: "sub_other", plan_key: "retired:company_pilot:old" },
    ]);
    expect(await getEffectiveEntitlements()).toMatchObject({ source: "free", active: false, subscriptionStatus: "cancelled" });
  });

  it("a TEST-mode row does not entitle a LIVE workspace: the mode filter follows the config", async () => {
    // The fake answers ONLY when asked for test rows — a live read must ask for live rows.
    state.handler = (c) => (c.table === "billing_subscriptions" && filtersOf(c).test_mode === true
      ? { data: [ORG_ROW] } : { data: [], count: 0 });

    const live = await getEffectiveEntitlements();
    expect(live.source).toBe("free");
    expect(live.effectivePlanKey).not.toBe("company_pilot");

    state.calls = [];
    state.config = { state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" };
    const test = await getEffectiveEntitlements();
    expect(test.effectivePlanKey).toBe("company_pilot");
    expect(filtersOf(subsCalls()[0]!).test_mode).toBe(true);
  });

  it("without a service key the organization read falls back to the user client with the same scope (the purchaser-only floor, never a throw)", async () => {
    state.adminThrows = true;
    state.handler = (c) => (c.client === "user" ? { data: [ORG_ROW] } : { data: [] });

    const ent = await getEffectiveEntitlements();

    expect(ent.effectivePlanKey).toBe("company_pilot");
    const reads = subsCalls();
    expect(reads).toHaveLength(1);
    expect(reads[0]!.client).toBe("user");
    expect(filtersOf(reads[0]!)).toEqual({ organization_id: "org-1", test_mode: false });
  });

  it("an unapplied multi-subject schema (42703) resolves the organization as free instead of throwing", async () => {
    state.handler = () => ({ error: { code: "42703" } });
    const ent = await getEffectiveEntitlements();
    expect(ent.source).toBe("free");
  });
});

describe("a failed subscription read is UNKNOWN, never FREE (payer keeps the plan)", () => {
  it.each(["57014", "PGRST301", ""])("organization, error %s: not enforced, no paid plan claimed, logged without ids", async (code) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    state.handler = (c) => (c.table === "billing_subscriptions" ? { error: { code } } : { data: [] });
    const ent = await getEffectiveEntitlements();
    expect(ent).toMatchObject({ source: "unknown", enforced: false, active: false, subscriptionStatus: null });
    expect(ent.effectivePlanKey).toBe("free_organization");
    expect(entitlementAllows(ent, "company_create_needs")).toBe(true);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/org-1|member-2/);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("the next successful read decides: an empty answer is FREE and enforced again", async () => {
    const ent = await getEffectiveEntitlements();
    expect(ent).toMatchObject({ source: "free", enforced: true });
  });

  it("no service reader and no visible row is unknown too: the user client sees only the payer's own rows", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    state.adminThrows = true;
    expect((await getEffectiveEntitlements()).source).toBe("unknown");
    log.mockRestore();
  });

  it("billing off: unchanged (billing_disabled), nothing logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    state.config = { state: "disabled", reason: "off", testMode: false, paymentsEnabled: false, mode: "off" };
    state.handler = () => ({ error: { code: "57014" } });
    expect((await getEffectiveEntitlements()).source).toBe("billing_disabled");
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("personal subject — stays user-scoped (owner_id = auth.uid() IS the policy)", () => {
  it("reads through the user client by owner + mode + personal origin; the admin client is never asked", async () => {
    state.subject = personalSubject;
    state.handler = (c) =>
      c.client === "user" && filtersOf(c).owner_id === "member-2" && filtersOf(c).test_mode === false
        ? { data: [{ ...ORG_ROW, origin_organization_id: null }] }
        : { data: [] };

    const ent = await getEffectiveEntitlements();

    expect(ent.effectivePlanKey).toBe("company_pilot");
    const reads = subsCalls();
    expect(reads).toHaveLength(1);
    expect(reads[0]!.client).toBe("user");
    expect(filtersOf(reads[0]!)).toEqual({ owner_id: "member-2", test_mode: false, origin_organization_id: null });
    expect(state.calls.some((c) => c.client === "admin")).toBe(false);
  });

  it("legacy schema (42703 on origin_organization_id) retries owner + mode only", async () => {
    state.subject = personalSubject;
    state.handler = (c) =>
      c.filters.some(([k]) => k === "origin_organization_id") ? { error: { code: "42703" } } : { data: [ORG_ROW] };

    const ent = await getEffectiveEntitlements();

    expect(ent.effectivePlanKey).toBe("company_pilot");
    const reads = subsCalls();
    expect(reads).toHaveLength(2);
    expect(filtersOf(reads[1]!)).toEqual({ owner_id: "member-2", test_mode: false });
  });
});

describe("unauthenticated", () => {
  it("resolves free without touching either client", async () => {
    state.user = null;
    const ent = await getEffectiveEntitlements();
    expect(ent.profileId).toBeNull();
    expect(subsCalls()).toHaveLength(0);
  });
});

describe("explicit caller (bearer / MCP) — no cookie session, the caller's own organization", () => {
  it("resolves the caller's organization plan even though the cookie session has NO user (defect 2026-09-30)", async () => {
    state.user = null; // a bearer request carries no cookie session
    state.subject = { subject: null };
    state.handler = (c) => (c.table === "billing_subscriptions" ? { data: [ORG_ROW] } : { data: [] });
    const caller = { supabase: fakeClient("user") as never, userId: "manager-1", organizationId: "org-7" };
    const ctx = await getEffectiveEntitlements(caller);
    expect(ctx.profileId).toBe("manager-1");
    expect(ctx.effectivePlanKey).toBe("company_pilot");
    const sub = state.calls.find((c) => c.table === "billing_subscriptions")!;
    expect(sub.client).toBe("admin");
    expect(sub.filters).toContainEqual(["organization_id", "org-7"]);
  });
});

describe("organization subject — the fallback plan follows the ORGANIZATION, not a legacy role row", () => {
  it.each([["worker"], ["agency"]])("a member whose profile_roles carry only %s, acting in an organization workspace with no subscription, resolves to ORGANIZATION FREE", async (role) => {
    state.roles = [{ role }];
    state.handler = () => ({ data: [] });
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("free_organization");
  });

  it("the personal workspace of a worker-only profile keeps the PERSON plan", async () => {
    state.roles = [{ role: "worker" }];
    state.subject = personalSubject;
    state.handler = () => ({ data: [] });
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("free_worker");
  });
});

describe("platform admin acting inside an organization — the ORGANIZATION's plan, never admin_internal (defect 2026-11-02)", () => {
  // Measured in production: a manager of an organization holding the paid
  // pilot pass also held the platform `admin` role; the admin shortcut
  // resolved them to `admin_internal` (no organization features) and the
  // open-needs gate refused every new need with limit 0.
  const PASS_ROW = {
    plan_key: "company_pilot",
    status: "active",
    provider_subscription_id: "pilotpass_cs_1",
    updated_at: "2026-10-23T05:34:49.000Z",
    cancel_at_period_end: true,
    current_period_end: "2999-01-01T00:00:00.000Z",
  };

  it("a bearer/web caller with the admin role resolves the organization's paid pilot pass and may create needs", async () => {
    state.isAdmin = true;
    state.roles = [{ role: "worker" }, { role: "company" }, { role: "agency" }, { role: "admin" }];
    state.handler = (c) => (c.table === "billing_subscriptions" ? { data: [PASS_ROW] } : { data: [] });
    const caller = { supabase: fakeClient("user") as never, userId: "manager-1", organizationId: "org-1" };
    const ctx = await getEffectiveEntitlements(caller);
    expect(ctx.effectivePlanKey).toBe("company_pilot");
    expect(ctx.source).toBe("subscription");
    expect(entitlementAllows(ctx, "company_create_needs")).toBe(true);
  });

  it("an admin in an organization with no plan row resolves ORGANIZATION FREE (its real ceiling), not admin_internal", async () => {
    state.isAdmin = true;
    state.roles = [{ role: "admin" }];
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("free_organization");
    expect(entitlementAllows(ent, "company_create_needs")).toBe(true);
  });

  it("the admin's PERSONAL workspace keeps the internal admin plan", async () => {
    state.isAdmin = true;
    state.roles = [{ role: "admin" }];
    state.subject = personalSubject;
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("admin_internal");
    expect(ent.source).toBe("admin");
  });
});

describe("an organization that pays by invoice", () => {
  const row = (end: string | null, extra = {}) => ({
    plan_key: "company_business", status: "active", provider_subscription_id: "manual_1",
    current_period_end: end, cancel_at_period_end: true, updated_at: "2026-12-21T08:00:00.000Z", ...extra,
  });
  const FUTURE = new Date(Date.now() + 86_400_000).toISOString();
  const PAST = new Date(Date.now() - 1000).toISOString();
  const orgRows = (rows: unknown[]) => {
    state.handler = (c) => {
      const f = filtersOf(c);
      const data = c.client === "admin" && f.organization_id === "org-1" && f.test_mode === false && !f.status ? rows : [];
      return { data, count: data.length };
    };
  };

  it("holds the plan for everyone who acts there, until its last day", async () => {
    orgRows([row(FUTURE)]);
    const ent = await getEffectiveEntitlements();
    expect(ent).toMatchObject({ source: "manual_override", effectivePlanKey: "company_business", active: true, enforced: true, currentPeriodEnd: FUTURE });
    expect(entitlementAllows(ent, "company_create_needs")).toBe(true);
  });

  it("ends by itself on that day: back to free", async () => {
    orgRows([row(PAST)]);
    expect(await getEffectiveEntitlements()).toMatchObject({ source: "free", effectivePlanKey: "free_organization", active: false });
  });

  it("shows its own end, not the end of an older card subscription", async () => {
    orgRows([row(FUTURE), { ...ORG_ROW, status: "cancelled", current_period_end: PAST }]);
    expect(await getEffectiveEntitlements()).toMatchObject({ source: "manual_override", currentPeriodEnd: FUTURE });
  });

  it("a grant without an end date stays in force, as before", async () => {
    orgRows([row(null)]);
    expect(await getEffectiveEntitlements()).toMatchObject({ source: "manual_override", currentPeriodEnd: null, cancelAtPeriodEnd: false });
  });
});
