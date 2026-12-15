/**
 * OI-197 — the add-on layer of the effective entitlements, server read.
 *
 * Pins, with a TEST-ONLY fixture add-on (the real catalogue holds only deferred add-ons):
 *   1. a person's add-ons resolve from their IDENTITY: the same person gets the
 *      same add-ons in the personal workspace and in an organization workspace,
 *      whatever roles they hold (no role, workspace or organization filter in
 *      the add-on read);
 *   2. an add-on never extends the organization plan, and an add-on row is
 *      never read as the person's base plan;
 *   3. the person switch is OFF by default: nothing is granted and nothing is
 *      even read;
 *   4. with no sellable add-on in the catalogue no add-on query runs at all.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

interface Call {
  client: "user" | "admin";
  table: string;
  filters: Array<[string, unknown]>;
}

const state = vi.hoisted(() => ({
  user: { id: "person-1", email: "p@example.com" } as { id: string; email: string } | null,
  roles: [{ role: "worker" }] as Array<{ role: string }>,
  orgConfig: { state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" },
  personConfig: { state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" } as {
    state: string; reason: string; testMode: boolean; paymentsEnabled: boolean; mode: string;
  },
  subject: null as unknown,
  calls: [] as Call[],
  rows: [] as Array<Record<string, unknown>>,
  catalogueOn: true as boolean | "real",
}));

const FIXTURE = vi.hoisted(() => [
  {
    slug: "test_fixture_addon",
    audience: "person",
    kind: "addon",
    launch: "sellable",
    labelKey: "test_fixture_addon",
    grants: ["person_addon.test_fixture"],
    priceDisplay: "vat_inclusive",
    billing: "subscription",
  },
]);

vi.mock("@/lib/commercial/plan-catalogue", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/commercial/plan-catalogue")>();
  return {
    ...orig,
    get PERSON_ADDON_CATALOGUE() {
      if (state.catalogueOn === "real") return orig.PERSON_ADDON_CATALOGUE;
      return state.catalogueOn ? FIXTURE : [];
    },
    getPersonAddOn: (slug: string, cat?: readonly { slug: string }[]) =>
      (cat ??
        (state.catalogueOn === "real" ? orig.PERSON_ADDON_CATALOGUE : state.catalogueOn ? FIXTURE : [])
      ).find((a) => a.slug === slug) ?? null,
  };
});

function fakeClient(kind: "user" | "admin") {
  return {
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from(table: string) {
      const call: Call = { client: kind, table, filters: [] };
      state.calls.push(call);
      const finish = () => {
        if (table === "profile_roles") return { data: state.roles, error: null };
        if (table === "payment_webhook_events") return { data: [], error: null };
        const f = Object.fromEntries(call.filters);
        // The ledger: rows owned by person-1, one organization plan row and one add-on row.
        const out = state.rows.filter((r) => {
          if ("organization_id" in f) return r.organization_id === f.organization_id;
          if ("owner_id" in f && r.owner_id !== f.owner_id) return false;
          if ("origin_organization_id" in f && r.origin_organization_id !== null) return false;
          if ("plan_key" in f && !(f.plan_key as string[]).includes(r.plan_key as string)) return false;
          return true;
        });
        return { data: out, error: null };
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select() { return b; },
        eq(c: string, v: unknown) { call.filters.push([c, v]); return b; },
        is(c: string, v: unknown) { call.filters.push([c, v]); return b; },
        in(c: string, v: unknown) { call.filters.push([c, v]); return b; },
        order() { return b; },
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
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => fakeClient("admin")) }));
vi.mock("@/lib/auth/superadmin", () => ({
  isSuperadmin: vi.fn(async () => false),
  isSuperadminFor: vi.fn(async () => false),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => state.orgConfig,
  getBillingConfigFor: () => state.orgConfig,
  getPersonBillingConfig: () => state.personConfig,
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => state.subject),
}));

import { getEffectiveEntitlements } from "./effective-entitlements";
import { entitlementAllows } from "./entitlements-v1";
import { personHasAddOn } from "./person-addons-core";

const ORG_SUBJECT = { subject: { type: "organization", id: "org-1" }, payerProfileId: "person-1", billingAuthority: true, role: "owner" };
const PERSONAL_SUBJECT = { subject: { type: "profile", id: "person-1" }, payerProfileId: "person-1", billingAuthority: true, role: null };

const ADDON_ROW = {
  owner_id: "person-1",
  organization_id: null,
  origin_organization_id: null,
  plan_key: "test_fixture_addon",
  status: "active",
  provider_subscription_id: "sub_addon",
  provider_customer_id: "cus_person",
  updated_at: "2026-12-09T10:00:00.000Z",
};

const addOnReads = () =>
  state.calls.filter((c) => c.table === "billing_subscriptions" && c.filters.some(([k]) => k === "plan_key"));

beforeEach(() => {
  state.calls = [];
  state.user = { id: "person-1", email: "p@example.com" };
  state.roles = [{ role: "worker" }];
  state.personConfig = { state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" };
  state.subject = PERSONAL_SUBJECT;
  state.rows = [ADDON_ROW];
  state.catalogueOn = true;
});

describe("identity, not role or workspace", () => {
  it("the same person resolves the same add-ons in the personal and in an organization workspace, with any roles", async () => {
    const seen: string[][] = [];
    for (const subject of [PERSONAL_SUBJECT, ORG_SUBJECT]) {
      for (const roles of [[{ role: "worker" }], [{ role: "company" }], [{ role: "customer" }], []]) {
        state.subject = subject;
        state.roles = roles;
        const ent = await getEffectiveEntitlements();
        seen.push([...(ent.personAddOns?.addOns ?? [])]);
        expect(personHasAddOn(ent.personAddOns!, "person_addon.test_fixture")).toBe(true);
      }
    }
    for (const s of seen) expect(s).toEqual(["test_fixture_addon"]);
  });

  it("the add-on read filters by the person's identity only: owner_id + no origin organization, never organization_id", async () => {
    state.subject = ORG_SUBJECT;
    await getEffectiveEntitlements();
    const reads = addOnReads();
    expect(reads).toHaveLength(1);
    const keys = reads[0]!.filters.map(([k]) => k);
    expect(keys).not.toContain("organization_id");
    expect(Object.fromEntries(reads[0]!.filters)).toMatchObject({ owner_id: "person-1", origin_organization_id: null });
    expect(reads[0]!.client).toBe("user");
  });
});

describe("stack, never extend", () => {
  it("an add-on never extends the organization plan: the org stays on its own (free) plan", async () => {
    state.subject = ORG_SUBJECT;
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("free_organization");
    expect(ent.personAddOns?.addOns.has("test_fixture_addon")).toBe(true);
    // a feature the free organization plan does not carry stays off (agency
    // tools are on every plan since the owner decision 2026-12-09)
    expect(entitlementAllows(ent, "expanded_cv")).toBe(false);
  });

  it("an add-on row is never read as the person's base plan (the free base stays)", async () => {
    state.subject = PERSONAL_SUBJECT;
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("free_worker");
    expect(ent.source).toBe("free");
    expect(entitlementAllows(ent, "worker_journal")).toBe(true);
    expect(entitlementAllows(ent, "worker_profile")).toBe(true);
  });
});

describe("switch off by default", () => {
  it("person switch off → no add-on granted and no add-on query", async () => {
    state.personConfig = { state: "disabled", reason: "person_billing_disabled", testMode: false, paymentsEnabled: false, mode: "test" };
    const ent = await getEffectiveEntitlements();
    expect(ent.personAddOns?.addOns.size).toBe(0);
    expect(ent.personAddOns?.reason).toBe("person_billing_disabled");
    expect(addOnReads()).toHaveLength(0);
  });

  it("an empty catalogue → no add-on query at all", async () => {
    state.catalogueOn = false;
    const ent = await getEffectiveEntitlements();
    expect(ent.personAddOns?.addOns.size).toBe(0);
    expect(addOnReads()).toHaveLength(0);
  });

  it("the REAL catalogue (deferred first set) with the switch ON → no add-on query, nothing granted, base plan unchanged", async () => {
    state.catalogueOn = "real";
    state.rows = [
      { ...ADDON_ROW, plan_key: "person_ai_plus", provider_subscription_id: "sub_ai" },
      { ...ADDON_ROW, plan_key: "person_cv_languages", provider_subscription_id: "sub_cv" },
    ];
    const ent = await getEffectiveEntitlements();
    expect(ent.personAddOns?.addOns.size).toBe(0);
    expect(ent.personAddOns?.grants.size).toBe(0);
    expect(addOnReads()).toHaveLength(0);
    // A deferred add-on row is still an add-on key: it is never read as the base plan.
    expect(ent.effectivePlanKey).not.toBe("person_ai_plus");
    expect(ent.effectivePlanKey).not.toBe("person_cv_languages");
  });

  it("env: BILLING_PERSON_ENABLED defaults to off", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "..", "env.ts"), "utf8");
    expect(src).toMatch(/BILLING_PERSON_ENABLED:\s*z\.enum\(\["true", "false"\]\)\.default\("false"\)/);
  });
});
