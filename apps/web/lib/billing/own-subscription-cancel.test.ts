/**
 * Cancel-only: a person who started an organization's subscription and left
 * may end that subscription at the end of the paid period, and nothing else.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  user: { id: "payer" } as { id: string } | null,
  rows: [] as Array<Record<string, unknown>>,
  readError: false,
  own: null as string | null,
  access: {} as Record<string, "allowed" | "refused" | "error">,
  cancel: vi.fn(async (_id: string) => ({ ok: true as boolean, reason: "x" })),
  portal: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: s.user } }) },
    from: () => {
      const tests: Array<(r: Record<string, unknown>) => boolean> = [];
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (k: string, v: unknown) => (tests.push((r) => r[k] === v), b);
      b.in = (k: string, vs: unknown[]) => (tests.push((r) => vs.includes(r[k])), b);
      b.limit = async () =>
        s.readError ? { data: null, error: { code: "XX000" } } : { data: s.rows.filter((r) => tests.every((t) => t(r))), error: null };
      return b;
    },
  }),
}));
vi.mock("@/lib/billing/config", () => ({ getPortalBillingConfig: () => ({ state: "stripe_live", testMode: false }) }));
vi.mock("@/lib/billing/provider", () => ({
  getBillingProvider: async () => ({ cancelSubscriptionAtPeriodEnd: s.cancel, createPortalSession: s.portal }),
}));
vi.mock("@/lib/billing/customer-store", () => ({
  findBillingCustomer: async () => (s.own ? { status: "found", customerId: s.own } : { status: "absent" }),
}));
vi.mock("@/lib/billing/portal-customer", () => ({
  portalCustomerAccess: async (i: { customerId: string }) => s.access[i.customerId] ?? "refused",
}));

import { POST } from "@/app/api/billing/cancel/route";

const row = (o: Record<string, unknown>) => ({
  id: "row-1", provider: "stripe", owner_id: "payer", test_mode: false, status: "active", cancel_at_period_end: false,
  plan_key: "company_pilot", provider_customer_id: "cus_org", provider_subscription_id: "sub_1",
  organization_id: "org-a", origin_organization_id: "org-a", ...o,
});
const call = async (body: unknown = { subscription: "row-1" }) => {
  const r = await POST(new Request("http://localhost/api/billing/cancel", { method: "POST", body: JSON.stringify(body) }));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};

beforeEach(() => {
  s.user = { id: "payer" };
  s.rows = [row({})];
  s.readError = false;
  s.own = null;
  s.access = {};
  s.cancel.mockReset();
  s.cancel.mockResolvedValue({ ok: true, reason: "x" });
});

describe("POST /api/billing/cancel", () => {
  it("a departed payer ends their own subscription; the answer carries nothing else", async () => {
    expect(await call()).toEqual({ status: 200, body: { ok: true } });
    expect(s.cancel).toHaveBeenCalledWith("sub_1");
    expect(s.portal).not.toHaveBeenCalled();
  });
  it("also on a customer with no mapping, and for a personal purchase on another customer than their own", async () => {
    s.rows = [row({ organization_id: null, origin_organization_id: null, provider_customer_id: null })];
    expect((await call()).status).toBe(200);
  });
  it("someone else's row, a provider id or a foreign row id is refused", async () => {
    s.rows = [row({ owner_id: "someone" })];
    expect((await call()).status).toBe(403);
    s.rows = [row({})];
    expect((await call({ subscription: "sub_1" })).status).toBe(403);
    expect((await call({ subscription: "row-1", customer: "cus_org" })).status).toBe(400);
    s.user = null;
    expect((await call()).status).toBe(401);
    expect(s.cancel).not.toHaveBeenCalled();
  });
  it("what the portal already manages, an ended or already cancelled one, and a test-mode one are not offered", async () => {
    s.access = { cus_org: "allowed" };
    expect((await call()).status).toBe(403);
    s.access = {};
    for (const o of [{ status: "cancelled" }, { cancel_at_period_end: true }, { test_mode: true }, { provider_subscription_id: "onetime_cs_1" }]) {
      s.rows = [row(o)];
      expect((await call()).status).toBe(403);
    }
    expect(s.cancel).not.toHaveBeenCalled();
  });
  it("an unreadable answer is never a permission; a provider failure is not a success", async () => {
    s.access = { cus_org: "error" };
    expect((await call()).status).toBe(503);
    s.access = {};
    s.cancel.mockResolvedValue({ ok: false, reason: "down" });
    expect((await call()).status).toBe(502);
    s.cancel.mockResolvedValue({ ok: false, reason: "already_cancelled_once" });
    expect(await call()).toEqual({ status: 409, body: { ok: false, reason: "already_cancelled_once" } });
    s.readError = true;
    expect((await call()).status).toBe(503);
  });
});
