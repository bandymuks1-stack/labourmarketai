/**
 * Who may open which Stripe customer (the portal): the organization's billing
 * managers reach its subscription whoever paid, a payer who left only cancels their own, and
 * a customer shared with someone else's subscription is never opened.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  user: { id: "payer" } as { id: string } | null,
  subject: { type: "organization", id: "org-a" } as { type: string; id: string },
  authority: true,
  /** organization id -> role of the caller */
  roles: {} as Record<string, string>,
  rows: [] as Array<Record<string, unknown>>,
  readError: null as { code: string } | null,
  payerCustomer: "cus_payer" as string | null,
  portal: vi.fn(async (_i: unknown) => ({ ok: true as const, url: "https://billing.stripe.com/p/x" })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const eqs: Array<[string, unknown]> = [];
      const b: Record<string, unknown> = {};
      const answer = () =>
        s.readError
          ? { data: null, error: s.readError }
          : { data: s.rows.filter((r) => eqs.every(([k, v]) => r[k] === v)), error: null };
      b.select = () => b;
      b.order = () => b;
      b.eq = (k: string, v: unknown) => (eqs.push([k, v]), b);
      b.limit = async () => answer();
      return b;
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: s.user } }) } }),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: "stripe_live", testMode: false }),
}));
vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: async () => ({ createPortalSession: s.portal }) }));
vi.mock("@/lib/billing/customer-store", () => ({
  syncOrganizationCustomerEmail: async () => null,
  findBillingCustomer: async () =>
    s.payerCustomer ? { status: "found", customerId: s.payerCustomer } : { status: "absent" },
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: async () => ({ subject: s.subject, billingAuthority: s.authority }),
}));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: async () => ({}) }));
vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyCore: async (_c: unknown, w: { activeWorkspaceId: string }) =>
    s.roles[w.activeWorkspaceId]
      ? { kind: "ok", organizationId: w.activeWorkspaceId, role: s.roles[w.activeWorkspaceId] }
      : { kind: "none" },
}));
vi.mock("@/lib/mcp/public-origin", () => ({ requestPublicOrigin: () => "https://labourmarket.ai" }));

import { POST } from "@/app/api/billing/portal/route";
import { portalCustomerAccess } from "@/lib/billing/portal-customer";

const row = (o: Record<string, unknown>) => ({
  provider: "stripe", test_mode: false, status: "active", provider_subscription_id: "sub_1",
  owner_id: "payer", organization_id: null, origin_organization_id: null, ...o,
});
const call = async () => {
  const r = await POST(new Request("https://labourmarket.ai/api/billing/portal", { method: "POST" }));
  return { status: r.status, ...(await r.json()) } as { status: number; ok: boolean; reason?: string };
};

beforeEach(() => {
  s.user = { id: "payer" };
  s.subject = { type: "organization", id: "org-a" };
  s.authority = true;
  s.roles = { "org-a": "owner" };
  s.readError = null;
  s.payerCustomer = "cus_payer";
  s.rows = [row({ provider_customer_id: "cus_payer", organization_id: "org-a", origin_organization_id: "org-a" })];
  s.portal.mockClear();
});

describe("POST /api/billing/portal", () => {
  it("the existing subscription, bought on the payer's customer, keeps working for the payer", async () => {
    expect(await call()).toMatchObject({ status: 200, ok: true });
    s.subject = { type: "profile", id: "payer" };
    expect(await call()).toMatchObject({ status: 200, ok: true });
    expect(s.portal).toHaveBeenCalledTimes(2);
  });

  it("another billing manager who never paid opens the organization's customer", async () => {
    s.user = { id: "co-manager" };
    s.payerCustomer = null;
    s.roles = { "org-a": "admin" };
    s.rows = [row({ provider_customer_id: "cus_org", organization_id: "org-a", origin_organization_id: "org-a" })];
    expect(await call()).toMatchObject({ status: 200, ok: true });
    expect(s.portal.mock.calls[0][0]).toMatchObject({ customerId: "cus_org" });
  });

  it("a payer who left never opens the ORGANIZATION's customer, even when every row on it is theirs", async () => {
    s.roles = {};
    s.subject = { type: "profile", id: "payer" };
    s.payerCustomer = null;
    const own = { provider_customer_id: "cus_org", organization_id: "org-a", origin_organization_id: "org-a" };
    s.rows = [row(own)];
    expect(await call()).toMatchObject({ status: 404, reason: "no_billing_customer" });
    s.rows = [row({ ...own, owner_id: "earlier", status: "cancelled", provider_subscription_id: "sub_0" }), row(own)];
    expect(await call()).toMatchObject({ status: 404 });
    const access = (userId: string) =>
      portalCustomerAccess({ caller: { supabase: {} as never, userId }, customerId: "cus_org", testMode: false });
    expect(await access("payer")).toBe("refused");
    s.rows = [row(own)];
    expect(await access("payer")).toBe("refused");
    s.roles = { "org-a": "admin" };
    expect(await access("payer")).toBe("allowed");
    expect(s.portal).not.toHaveBeenCalled();
  });

  it("once someone else pays for the organization, the payer who left no longer reaches it", async () => {
    s.roles = {};
    s.subject = { type: "profile", id: "payer" };
    const own = { provider_customer_id: "cus_org", organization_id: "org-a", origin_organization_id: "org-a" };
    s.payerCustomer = "cus_org";
    s.rows = [row({ ...own, status: "cancelled" }), row({ ...own, owner_id: "successor", provider_subscription_id: "sub_2" })];
    expect(await call()).toMatchObject({ status: 403, reason: "not_billing_manager" });
    expect(s.portal).not.toHaveBeenCalled();
  });

  it("a colleague cancels the organization's plan although its payer also pays for another organization", async () => {
    s.user = { id: "co-manager" };
    s.payerCustomer = null;
    s.roles = { "org-a": "admin" };
    s.rows = [
      row({ provider_customer_id: "cus_org", organization_id: "org-a", origin_organization_id: "org-a" }),
      row({ provider_customer_id: "cus_payer", provider_subscription_id: "sub_2", organization_id: "org-b", origin_organization_id: "org-b" }),
    ];
    expect(await call()).toMatchObject({ status: 200, ok: true });
    expect(s.portal.mock.calls[0][0]).toMatchObject({ customerId: "cus_org" });
  });

  it("a payer who left keeps the whole portal of their OWN customer (sold before organizations had one)", async () => {
    s.roles = {};
    s.subject = { type: "profile", id: "payer" };
    expect(await call()).toMatchObject({ status: 200, ok: true });
    expect(s.portal.mock.calls[0][0]).toMatchObject({ customerId: "cus_payer" });
  });

  it("a member without billing authority who does not pay is refused", async () => {
    s.authority = false;
    s.payerCustomer = null;
    s.rows = [row({ provider_customer_id: "cus_x", owner_id: "someone", organization_id: "org-a" })];
    expect(await call()).toMatchObject({ status: 403, reason: "not_billing_manager" });
  });

  it("a customer that also carries another organization's plan opens only for a manager of both", async () => {
    s.rows.push(row({ provider_customer_id: "cus_payer", owner_id: "someone", provider_subscription_id: "sub_2", organization_id: "org-b", origin_organization_id: "org-b" }));
    expect(await call()).toMatchObject({ status: 403 });
    s.roles["org-b"] = "admin";
    expect(await call()).toMatchObject({ status: 200, ok: true });
  });

  it("a customer with another person's own purchase is never opened", async () => {
    s.rows.push(row({ provider_customer_id: "cus_payer", provider_subscription_id: "sub_3", owner_id: "someone" }));
    expect(await call()).toMatchObject({ status: 403 });
  });

  it("an unreadable store is never a permission", async () => {
    s.readError = { code: "XX000" };
    expect(await call()).toMatchObject({ status: 503, reason: "billing_unavailable" });
    expect(s.portal).not.toHaveBeenCalled();
  });
});
