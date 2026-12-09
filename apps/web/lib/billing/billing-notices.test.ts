/**
 * OI-190 — who receives a billing notice: the billing contact (Stripe's
 * billing e-mail on the invoice), else the organization's ACTIVE owners.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/email/send-ledger-store", () => ({ guardedSendTransactionalEmail: vi.fn() }));

import { resolveBillingNoticeRecipients } from "./billing-notices";

function db(tables: Record<string, unknown[]>) {
  const calls: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  return {
    calls,
    from(table: string) {
      const call = { table, filters: [] as Array<[string, unknown]> };
      calls.push(call);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select: () => b,
        eq: (c: string, v: unknown) => (call.filters.push([c, v]), b),
        in: (c: string, v: unknown) => (call.filters.push([c, v]), b),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: tables[table] ?? [], error: null }).then(ok),
      };
      return b;
    },
  };
}

const OWNERS = {
  company_memberships: [{ profile_id: "p1" }, { profile_id: "p2" }],
  profiles: [
    { id: "p1", email: "Owner@Example.test", locale: "de" },
    { id: "p2", email: "not-an-address", locale: "lt" },
  ],
};

describe("billing notice recipients", () => {
  it("the billing contact wins; the language follows the first owner", async () => {
    const r = await resolveBillingNoticeRecipients(db(OWNERS), "org-1", "billing@example.test");
    expect(r).toEqual({ emails: ["billing@example.test"], locale: "de" });
  });

  it("no billing contact → the active owners with a valid address", async () => {
    const d = db(OWNERS);
    const r = await resolveBillingNoticeRecipients(d, "org-1", null);
    expect(r).toEqual({ emails: ["owner@example.test"], locale: "de" });
    const m = d.calls.find((c) => c.table === "company_memberships")!;
    expect(m.filters).toEqual([
      ["organization_id", "org-1"],
      ["status", "active"],
      ["role", "owner"],
    ]);
  });

  it("nobody to write to → empty, never a guessed address", async () => {
    const r = await resolveBillingNoticeRecipients(db({}), "org-1", null);
    expect(r).toEqual({ emails: [], locale: null });
  });
});
