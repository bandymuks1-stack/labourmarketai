/**
 * POST /api/billing/portal — any authorised billing manager of the
 * organization reaches ITS subscription, whoever paid; a former member and a
 * member without billing authority never do. Real route + real
 * portal-customer; session, workspace, stores and provider are fakes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  provider_customer_id: string;
  provider_subscription_id: string;
  status: string;
  organization_id: string | null;
  origin_organization_id?: string | null;
  owner_id: string;
  test_mode: boolean;
};

const s = vi.hoisted(() => ({
  user: { id: "u-manager" } as { id: string } | null,
  config: { state: "stripe_live", testMode: false } as Record<string, unknown>,
  subject: null as unknown,
  ownCustomer: { status: "absent" } as unknown,
  personEnabled: false,
  profileLookup: vi.fn(),
  payerLookup: vi.fn(),
  ledgerRead: vi.fn(),
  syncEmail: vi.fn(),
  rows: [] as unknown[],
  readError: null as { code: string } | null,
  roles: {} as Record<string, string>,
  opened: [] as string[],
  scopes: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: s.user } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from() {
      s.ledgerRead();
      const f: Record<string, unknown> = {};
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select: () => b,
        eq: (c: string, v: unknown) => (c === "provider" ? b : ((f[c] = v), b)),
        order: () => b,
        limit: async () =>
          s.readError
            ? { data: null, error: s.readError }
            : { data: (s.rows as Record<string, unknown>[]).filter((r) => Object.entries(f).every(([k, v]) => r[k] === v)), error: null },
      };
      return b;
    },
  }),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => s.config,
  getPersonBillingConfig: () => s.personEnabled ? s.config : { state: "disabled", testMode: false },
}));
vi.mock("@/lib/billing/billing-subject", () => ({ resolveBillingSubject: async () => s.subject }));
vi.mock("@/lib/billing/customer-store", () => ({
  findBillingCustomer: s.payerLookup,
  findSubjectBillingCustomer: s.profileLookup,
  syncOrganizationCustomerEmail: s.syncEmail,
}));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ activeWorkspaceId: "personal", workspaces: [] }),
}));
vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyCore: async (_c: unknown, w: { activeWorkspaceId: string }) =>
    s.roles[w.activeWorkspaceId]
      ? { kind: "ok", organizationId: w.activeWorkspaceId, role: s.roles[w.activeWorkspaceId] }
      : { kind: "unavailable", reason: "not-a-member" },
}));
vi.mock("@/lib/billing/provider", () => ({
  getBillingProvider: async () => ({
    createPortalSession: async ({ customerId, scope }: { customerId: string; scope: string }) => {
      s.scopes.push(scope);
      s.opened.push(customerId);
      return { ok: true, url: "https://portal.example.test" };
    },
  }),
}));
vi.mock("@/lib/mcp/public-origin", () => ({ requestPublicOrigin: () => "https://app.example.test" }));

import { POST } from "@/app/api/billing/portal/route";

const row = (over: Partial<Row> = {}): Row => ({
  provider_customer_id: "cus_payer",
  provider_subscription_id: "sub_1",
  status: "active",
  organization_id: "org-1",
  origin_organization_id: null,
  owner_id: "u-payer",
  test_mode: false,
  ...over,
});
const acting = (id: string, billingAuthority = true) => ({ subject: { type: "organization", id }, payerProfileId: s.user?.id, billingAuthority });
const personal = () => ({ subject: { type: "profile", id: s.user?.id }, payerProfileId: s.user?.id, billingAuthority: true });

async function post(query = "") {
  const res = await POST(new Request("http://localhost/api/billing/portal" + query, { method: "POST", body: JSON.stringify({ customerId: "cus_evil" }) }));
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  s.user = { id: "u-manager" };
  s.config = { state: "stripe_live", testMode: false };
  s.subject = acting("org-1");
  s.ownCustomer = { status: "absent" };
  s.personEnabled = false;
  s.ledgerRead.mockClear();
  s.syncEmail.mockReset().mockResolvedValue(null);
  s.payerLookup.mockReset().mockImplementation(async () => s.ownCustomer);
  s.profileLookup.mockReset().mockResolvedValue({ status: "found", customerId: "cus_profile" });
  s.rows = [row()];
  s.readError = null;
  s.roles = { "org-1": "admin" };
  s.opened = [];
  s.scopes = [];
});

describe("explicit personal add-on portal", () => {
  const intent = "?subject=profile";
  const mine = (over: Partial<Row> = {}) => row({
    provider_customer_id: "cus_profile", owner_id: "u-manager", organization_id: null, ...over,
  });

  beforeEach(() => {
    s.subject = personal();
    s.ownCustomer = { status: "found", customerId: "cus_payer" };
    s.rows = [mine(), row({ owner_id: "u-manager" })];
    s.personEnabled = true;
  });

  it("uses only the authenticated profile and current mode, preserving the default payer portal", async () => {
    expect((await post(intent + "&customerId=cus_other&owner_id=other")).status).toBe(200);
    expect(s.profileLookup).toHaveBeenCalledWith({ subject: { type: "profile", id: "u-manager" }, testMode: false });
    expect((await post()).status).toBe(200);
    expect(s.opened).toEqual(["cus_profile", "cus_payer"]);
    expect(s.scopes).toEqual(["profile", "organization_or_legacy"]);
  });

  it("selects only the active mode, including a one-time purchase", async () => {
    s.config = { state: "stripe_test", testMode: true };
    s.rows = [mine({ test_mode: true, provider_subscription_id: "" }), mine({ owner_id: "other" })];
    expect((await post(intent)).status).toBe(200);
    expect(s.profileLookup).toHaveBeenCalledWith({ subject: { type: "profile", id: "u-manager" }, testMode: true });
    expect(s.opened).toEqual(["cus_profile"]);
  });

  it("does not even look up a customer when switched off or signed out", async () => {
    s.personEnabled = false;
    expect(await post(intent)).toMatchObject({ status: 400, body: { reason: "payments_disabled" } });
    s.personEnabled = true;
    s.user = null;
    expect((await post(intent)).status).toBe(401);
    expect(s.profileLookup).not.toHaveBeenCalled();
    expect(s.opened).toEqual([]);
  });

  it("never substitutes a manager, a different profile or an unverified workspace", async () => {
    for (const workspace of [acting("org-1"), null, { ...personal(), payerProfileId: "other" },
      { ...personal(), subject: { type: "profile", id: "other" } }, { ...personal(), billingAuthority: false }]) {
      s.subject = workspace;
      expect((await post(intent)).status).toBe(403);
    }
    expect(s.profileLookup).not.toHaveBeenCalled();
    expect(s.opened).toEqual([]);
  });

  it("refuses ambiguous or unknown intents without falling back to the payer", async () => {
    for (const query of ["?subject=other", "?subject=", "?subject=profile&subject=profile"]) {
      expect((await post(query)).status).toBe(400);
    }
    expect(s.opened).toEqual([]);
  });

  it("does not fall back when the profile has no mapping or needs migration", async () => {
    s.profileLookup.mockResolvedValueOnce({ status: "absent" }).mockResolvedValueOnce({ status: "needs-migration" });
    expect((await post(intent)).status).toBe(404);
    expect(await post(intent)).toMatchObject({ status: 400, body: { reason: "needs_migration" } });
    expect(s.opened).toEqual([]);
  });

  it("requires personal ledger evidence even for a manager who pays every organization row", async () => {
    for (const rows of [[], [mine({ test_mode: true })], [mine(), mine({ owner_id: "other" })],
      [mine({ organization_id: "org-1" })], [mine({ origin_organization_id: "org-1" })]]) {
      s.rows = rows;
      expect((await post(intent)).status).toBe(403);
    }
    s.readError = { code: "57014" };
    expect((await post(intent)).status).toBe(503);
    expect(s.opened).toEqual([]);
  });
});

describe("portal intent from the displayed workspace", () => {
  const orgIntent = "?subject=organization&expectedOrganizationId=org-1";

  function expectNoCustomerAccess() {
    expect(s.ledgerRead).not.toHaveBeenCalled();
    expect(s.payerLookup).not.toHaveBeenCalled();
    expect(s.profileLookup).not.toHaveBeenCalled();
    expect(s.syncEmail).not.toHaveBeenCalled();
    expect(s.opened).toEqual([]);
  }

  it("opens only the server-resolved customer for the displayed organization", async () => {
    expect((await post(orgIntent)).status).toBe(200);
    expect(s.opened).toEqual(["cus_payer"]);
    expect(s.syncEmail).toHaveBeenCalledWith({ customerId: "cus_payer", actorId: "u-manager" });
  });

  it("refuses a stale tab before reading customers even if the caller manages both organizations", async () => {
    s.roles = { "org-1": "owner", "org-2": "owner" };
    s.subject = acting("org-2");
    s.rows.push(row({ organization_id: "org-2", provider_customer_id: "cus_second" }));
    expect(await post(orgIntent)).toMatchObject({ status: 409, body: { reason: "workspace_changed" } });
    expectNoCustomerAccess();
  });

  it("refuses a personal workspace, lost authority or a different authenticated payer before lookup", async () => {
    s.ownCustomer = { status: "found", customerId: "cus_mine" };
    s.subject = personal();
    expect((await post(orgIntent)).status).toBe(409);
    for (const workspace of [acting("org-1", false), { ...acting("org-1"), payerProfileId: "other" }]) {
      s.subject = workspace;
      expect((await post(orgIntent)).status).toBe(403);
    }
    expectNoCustomerAccess();
  });

  it("refuses a missing, repeated or conflicting organization assertion", async () => {
    for (const query of [
      "?subject=organization", "?subject=organization&expectedOrganizationId=",
      orgIntent + "&expectedOrganizationId=org-2", orgIntent + "&subject=payer",
      "?expectedOrganizationId=org-1", "?subject=profile&expectedOrganizationId=org-1",
      "?subject=payer&expectedOrganizationId=org-1",
    ]) {
      expect((await post(query)).status).toBe(400);
    }
    expectNoCustomerAccess();
  });

  it("keeps the payer button on the caller's own customer after a switch to an organization", async () => {
    s.ownCustomer = { status: "found", customerId: "cus_mine" };
    s.rows.push(row({ organization_id: null, owner_id: "u-manager", provider_customer_id: "cus_mine" }));
    expect((await post("?subject=payer")).status).toBe(200);
    expect(s.opened).toEqual(["cus_mine"]);
    expect(s.syncEmail).not.toHaveBeenCalled();
  });
});

describe("organization", () => {
  it("a billing manager who did not pay opens the organization's subscription", async () => {
    expect(await post()).toMatchObject({ status: 200, body: { ok: true } });
    expect(s.opened).toEqual(["cus_payer"]);
  });

  it("after the payer changed, the LIVE subscription's customer is opened, not the ended one", async () => {
    s.rows = [row({ provider_customer_id: "cus_old", status: "cancelled" }), row({ provider_customer_id: "cus_new" })];
    await post();
    expect(s.opened).toEqual(["cus_new"]);
  });

  it("a member without billing authority is refused before anything is read", async () => {
    s.subject = acting("org-1", false);
    expect(await post()).toMatchObject({ status: 403, body: { reason: "not_billing_manager" } });
    expect(s.opened).toEqual([]);
  });

  it("no subscription for this organization → 404, never the caller's own customer", async () => {
    s.rows = [];
    s.ownCustomer = { status: "found", customerId: "cus_mine" };
    expect(await post()).toMatchObject({ status: 404, body: { reason: "no_billing_customer" } });
    expect(s.opened).toEqual([]);
  });

  it("the payer's customer also carries ANOTHER organization → its subscriptions are not exposed", async () => {
    s.rows = [row(), row({ provider_subscription_id: "sub_2", organization_id: "org-2" })];
    expect(await post()).toMatchObject({ status: 403 });
    expect(s.opened).toEqual([]);
  });

  it("the same person managing both organizations still reaches them", async () => {
    s.rows = [row(), row({ provider_subscription_id: "sub_2", organization_id: "org-2" })];
    s.roles = { "org-1": "owner", "org-2": "owner" };
    expect((await post()).status).toBe(200);
  });

  it("the payer's PERSONAL subscription on the same customer is not exposed to a colleague", async () => {
    s.rows = [row(), row({ provider_subscription_id: "sub_p", organization_id: null })];
    expect(await post()).toMatchObject({ status: 403 });
  });

  it("another mode's row never opens a portal", async () => {
    s.rows = [row({ test_mode: true })];
    expect((await post()).status).toBe(404);
  });

  it("an unreadable store is 'try later', never a permission and never 'no subscription'", async () => {
    s.readError = { code: "57014" };
    expect(await post()).toMatchObject({ status: 503, body: { reason: "billing_unavailable" } });
    expect(s.opened).toEqual([]);
  });
});

describe("personal workspace", () => {
  beforeEach(() => {
    s.user = { id: "u-payer" };
    s.subject = personal();
    s.ownCustomer = { status: "found", customerId: "cus_payer" };
  });

  it("a FORMER member who does not pay for the rows on the customer cannot reach them", async () => {
    s.rows = [row({ owner_id: "u-colleague" })];
    s.roles = {};
    expect(await post()).toMatchObject({ status: 403, body: { reason: "not_billing_manager" } });
    expect(s.opened).toEqual([]);
  });

  it("the PAYER of every subscription on the customer always reaches it: several organizations, some no longer managed", async () => {
    s.rows = [row(), row({ provider_subscription_id: "sub_2", organization_id: "org-2" })];
    s.roles = { "org-1": "member" };
    expect((await post()).status).toBe(200);
    expect(s.opened).toEqual(["cus_payer"]);
  });

  it("not when one subscription on it is paid by someone else in an organization the caller does not manage", async () => {
    s.rows = [row(), row({ provider_subscription_id: "sub_2", organization_id: "org-2", owner_id: "u-other" })];
    expect((await post()).status).toBe(403);
  });

  it("the payer, demoted, acting in that organization, still reaches their OWN customer", async () => {
    s.subject = { ...acting("org-1", false) };
    s.roles = { "org-1": "member" };
    expect((await post()).status).toBe(200);
    expect(s.opened).toEqual(["cus_payer"]);
  });

  it("a payer who still manages the organization can", async () => {
    s.roles = { "org-1": "owner" };
    expect((await post()).status).toBe(200);
  });

  it("the person's own customer with only their own rows opens", async () => {
    s.rows = [row({ organization_id: null })];
    expect((await post()).status).toBe(200);
  });
});

it("signed out → 401; payments off → 400", async () => {
  s.user = null;
  expect((await post()).status).toBe(401);
  s.user = { id: "u-manager" };
  s.config = { state: "disabled", testMode: false };
  expect(await post()).toMatchObject({ status: 400, body: { reason: "payments_disabled" } });
});
