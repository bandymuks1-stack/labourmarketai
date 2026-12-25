/** An organization's Stripe customer does not keep the e-mail of someone who left. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  mapping: { organization_id: "org-1" } as { organization_id: string } | null,
  members: [] as { profile_id: string; role: string }[],
  contact: { ok: true, email: "first@example.test", metadata: {} as Record<string, string> },
  update: vi.fn(async (_i: unknown) => ({ ok: true })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      let id = "";
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (k: string, v: string) => (k === "id" && (id = v), b);
      b.maybeSingle = async () =>
        t === "profiles" ? { data: { email: `${id}@example.test` }, error: null } : { data: s.mapping, error: null };
      b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: s.members, error: null }).then(ok);
      return b;
    },
  }),
}));
vi.mock("@/lib/billing/config", () => ({ getBillingConfig: () => ({ testMode: false }) }));
vi.mock("@/lib/billing/provider", () => ({
  getBillingProvider: async () => ({ retrieveCustomerContact: async () => s.contact, updateCustomerContact: s.update }),
}));
import { authorisedOrganizationBillingEmail, syncOrganizationCustomerEmail } from "@/lib/billing/customer-store";

beforeEach(() => {
  s.update.mockClear();
  s.mapping = { organization_id: "org-1" };
  s.members = [{ profile_id: "admin", role: "admin" }, { profile_id: "owner", role: "owner" }, { profile_id: "m", role: "member" }];
  s.contact = { ok: true, email: "First@example.test", metadata: { owner_id: "first", billing_contact_email: "first@example.test" } };
});
const run = (actorId?: string) => syncOrganizationCustomerEmail({ customerId: "cus_1", actorId });

describe("syncOrganizationCustomerEmail", () => {
  it("the starter left: the acting manager, else the owner", async () => {
    expect(await run("admin")).toBe("admin@example.test");
    expect(s.update).toHaveBeenCalledWith({ customerId: "cus_1", email: "admin@example.test", contactId: "admin" });
    expect(await run()).toBe("owner@example.test");
    expect(await run("m")).toBe("owner@example.test");
  });
  it("the starter still manages billing: unchanged", async () => {
    s.members.push({ profile_id: "first", role: "admin" });
    expect(await run("owner")).toBeNull();
  });
  it("an address the organization set itself is kept", async () => {
    s.contact.email = "accounts@company.test";
    expect(await run("owner")).toBeNull();
  });
  it("a person's customer is never touched", async () => {
    s.mapping = null;
    expect(await run("owner")).toBeNull();
    expect(s.update).not.toHaveBeenCalled();
  });
});

describe("authorisedOrganizationBillingEmail (review of #4053: who may receive the invoice link)", () => {
  const who = () => authorisedOrganizationBillingEmail({ customerId: "cus_1" });
  it("the starter left: the address moves to a current manager, and that is the one returned", async () => {
    expect(await who()).toBe("owner@example.test");
    expect(s.update).toHaveBeenCalledTimes(1);
  });
  it("the starter still manages billing: the CURRENT Stripe address, nothing changed", async () => {
    s.members.push({ profile_id: "first", role: "admin" });
    expect(await who()).toBe("First@example.test");
    expect(s.update).not.toHaveBeenCalled();
  });
  it("an address the organization set itself in the portal: that current address", async () => {
    s.contact.email = "accounts@company.test";
    expect(await who()).toBe("accounts@company.test");
    expect(s.update).not.toHaveBeenCalled();
  });
  it.each([
    ["no organization customer", () => { s.mapping = null; }],
    ["no active billing manager", () => { s.members = [{ profile_id: "m", role: "member" }]; }],
    ["Stripe cannot be read", () => { s.contact = { ...s.contact, ok: false }; }],
    ["the move to a manager failed", () => { s.update.mockResolvedValueOnce({ ok: false }); }],
  ])("%s: null (the caller writes to the verified active owners, never a stale address)", async (_n, arrange) => {
    arrange();
    expect(await who()).toBeNull();
  });
});
