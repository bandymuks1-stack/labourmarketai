import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  superadmin: true,
  rpc: [] as Array<[string, Record<string, unknown>]>,
  answer: { data: "granted" as unknown, error: null as { code?: string; message?: string } | null },
  read: { organizations: [] as unknown[], billing_subscriptions: [] as unknown[] } as Record<string, unknown[]>,
  readError: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/superadmin", () => ({ isSuperadmin: vi.fn(async () => state.superadmin) }));
vi.mock("@/lib/billing/tax-evidence-store", () => ({ markTaxEvidenceReviewed: vi.fn() }));
const stripe = vi.hoisted(() => ({ id: "stripe_live", close: vi.fn() }));
vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: async () => ({ id: stripe.id }), checkoutSessionEndedUnpaid: vi.fn() }));
vi.mock("@/lib/billing/checkout-operations-store", () => ({ closeEndedOrganizationCheckouts: stripe.close }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: "admin-1" } } }) } })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.rpc.push([name, args]);
      return state.answer;
    },
    from: (table: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {};
      for (const m of ["select", "eq", "is", "like", "not", "gt"]) b[m] = () => b;
      b.limit = async () => (state.readError ? { data: null, error: { code: "57014" } } : { data: state.read[table], error: null });
      return b;
    },
  }),
}));

import { listInvoicePlanOrganizations, setOrganizationInvoicePlanAction } from "./billing-actions";

const ORG = "b0000000-0000-4000-8000-00000000000a";
const input = { locale: "lt", organizationId: ORG, planKey: "company_business", validUntil: "2099-12-31", invoiceReference: " INV-7 " };

beforeEach(() => {
  state.superadmin = true;
  state.rpc = [];
  state.answer = { data: "granted", error: null };
  state.readError = false;
  stripe.id = "stripe_live";
  stripe.close.mockReset().mockResolvedValue(0);
});

describe("setOrganizationInvoicePlanAction", () => {
  it("gives the plan to the organization through the audited function, with the signed-in admin as the actor", async () => {
    expect(await setOrganizationInvoicePlanAction(input)).toEqual({ ok: true });
    expect(state.rpc).toEqual([
      ["set_organization_invoice_plan_v1", {
        p_organization_id: ORG,
        p_plan_key: "company_business",
        p_until: "2099-12-31T23:59:59.000Z",
        p_invoice_reference: "INV-7",
        p_actor_profile_id: "admin-1",
      }],
    ]);
  });

  it("nobody but a platform admin; nothing is called", async () => {
    state.superadmin = false;
    expect(await setOrganizationInvoicePlanAction(input)).toEqual({ ok: false, reason: "not_admin" });
    expect(await listInvoicePlanOrganizations()).toBeNull();
    expect(state.rpc).toEqual([]);
  });

  it("refuses a wrong organization id, a plan that is not an organization plan, a past or missing date, a missing invoice", async () => {
    for (const bad of [
      { organizationId: "x" },
      { planKey: "worker_plus" },
      { planKey: "free_organization" },
      { validUntil: "2020-01-01" },
      { validUntil: "" },
      { invoiceReference: "  " },
    ]) {
      expect(await setOrganizationInvoicePlanAction({ ...input, ...bad }), JSON.stringify(bad)).toEqual({ ok: false, reason: "invalid" });
    }
    expect(state.rpc).toEqual([]);
  });

  it("ends the plan now with a null date", async () => {
    state.answer = { data: "ended", error: null };
    expect(await setOrganizationInvoicePlanAction({ ...input, validUntil: null, invoiceReference: "" })).toEqual({ ok: true });
    expect(state.rpc[0]![1]).toMatchObject({ p_until: null, p_invoice_reference: null });
    state.answer = { data: "nothing_to_end", error: null };
    expect(await setOrganizationInvoicePlanAction({ ...input, validUntil: null })).toEqual({ ok: false, reason: "nothing_to_end" });
  });

  it("a card checkout past its window: Stripe is asked, and the plan is written once more only if it ended unpaid", async () => {
    const refused = { data: null, error: { code: "22023", message: "organization_has_open_checkout" } };
    state.answer = refused;
    expect(await setOrganizationInvoicePlanAction(input)).toEqual({ ok: false, reason: "organization_has_open_checkout" });
    expect(state.rpc).toHaveLength(1);
    stripe.close.mockImplementation(async (a: { organizationId: string }) => {
      expect(a.organizationId).toBe(ORG);
      state.answer = { data: "granted", error: null };
      return 1;
    });
    expect(await setOrganizationInvoicePlanAction(input)).toEqual({ ok: true });
    expect(state.rpc).toHaveLength(3);
    stripe.close.mockClear();
    stripe.id = "stripe_test";
    state.answer = refused;
    expect((await setOrganizationInvoicePlanAction(input)).ok).toBe(false);
    expect(stripe.close).not.toHaveBeenCalled();
  });

  it("says why the database refused", async () => {
    for (const [error, reason] of [
      [{ code: "22023", message: "organization_has_subscription" }, "organization_has_subscription"],
      [{ code: "22023", message: "organization_has_open_checkout" }, "organization_has_open_checkout"],
      [{ code: "22023", message: "organization_has_no_owner" }, "organization_has_no_owner"],
      [{ code: "22023", message: "invalid_until" }, "invalid"],
      [{ code: "PGRST202", message: "not found" }, "needs_migration"],
      [{ code: "XX000", message: "boom" }, "error"],
    ] as const) {
      state.answer = { data: null, error };
      expect(await setOrganizationInvoicePlanAction(input)).toEqual({ ok: false, reason });
    }
  });
});

describe("listInvoicePlanOrganizations", () => {
  it("names each organization and the invoice plan it holds", async () => {
    state.read = {
      organizations: [{ id: "o2", display_name: "Beta", legal_name: null }, { id: "o1", display_name: null, legal_name: "Alfa" }],
      billing_subscriptions: [{ organization_id: "o2", plan_key: "company_pilot", current_period_end: "2099-01-01T00:00:00Z" }],
    };
    expect(await listInvoicePlanOrganizations()).toEqual([
      { id: "o1", name: "Alfa", planKey: null, validUntil: null },
      { id: "o2", name: "Beta", planKey: "company_pilot", validUntil: "2099-01-01T00:00:00Z" },
    ]);
  });
  it("two organizations of the same name can be told apart", async () => {
    state.read = {
      organizations: [{ id: "11111111-a", display_name: null, legal_name: "Alfa" }, { id: "22222222-b", display_name: "Alfa", legal_name: null }],
      billing_subscriptions: [],
    };
    expect((await listInvoicePlanOrganizations())?.map((o) => o.name)).toEqual(["Alfa (11111111)", "Alfa (22222222)"]);
  });
  it("an unreadable list is not an empty one", async () => {
    state.readError = true;
    expect(await listInvoicePlanOrganizations()).toBeNull();
  });
});
