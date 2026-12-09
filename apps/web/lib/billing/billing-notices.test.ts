/**
 * OI-190 — who receives a billing notice: the billing contact (Stripe's
 * billing e-mail on the invoice), else the organization's ACTIVE owners.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/email/send-ledger-store", () => ({ guardedSendTransactionalEmail: vi.fn() }));

import { claimWebhookNotice, organizationForNotice, resolveBillingNoticeRecipients } from "./billing-notices";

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

describe("S2 (review of #4056): which organization a notice is about", () => {
  /** billing_subscriptions rows answered per filter (subscription id or customer). */
  function subsDb(rows: Array<{ organization_id: string; provider_subscription_id: string; provider_customer_id: string }>) {
    return {
      from() {
        const f: Record<string, unknown> = {};
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {
          select: () => b,
          eq: (c: string, v: unknown) => ((f[c] = v), b),
          not: () => b,
          limit: () => b,
          then: (ok: (v: unknown) => unknown) =>
            Promise.resolve({
              data: rows.filter(
                (r) =>
                  (f.provider_subscription_id === undefined || r.provider_subscription_id === f.provider_subscription_id) &&
                  (f.provider_customer_id === undefined || r.provider_customer_id === f.provider_customer_id),
              ),
              error: null,
            }).then(ok),
        };
        return b;
      },
    };
  }
  const SHARED = [
    { organization_id: "org-A", provider_subscription_id: "sub_A", provider_customer_id: "cus_payer" },
    { organization_id: "org-B", provider_subscription_id: "sub_B", provider_customer_id: "cus_payer" },
  ];

  it("by the event's subscription: exactly that organization, even when the payer pays for several", async () => {
    expect(await organizationForNotice(subsDb(SHARED), { providerSubscriptionId: "sub_B", providerCustomerId: "cus_payer" }, false)).toBe("org-B");
  });

  it("no subscription and a payer of SEVERAL organizations → none (never an arbitrary organization)", async () => {
    expect(await organizationForNotice(subsDb(SHARED), { providerCustomerId: "cus_payer" }, false)).toBeNull();
  });

  it("no subscription and a payer of ONE organization → that organization", async () => {
    expect(await organizationForNotice(subsDb([SHARED[0]]), { providerCustomerId: "cus_payer" }, false)).toBe("org-A");
  });
});

describe("N4 (review of #4056): one billing e-mail per (event id, template)", () => {
  /** One payment_webhook_events row; the conditional update wins once. */
  function eventsDb(initial: Record<string, unknown>) {
    const row = { event_id: "evt_1", payload: { ...initial } as Record<string, unknown> };
    const updates: Array<Array<[string, unknown]>> = [];
    return {
      row,
      updates,
      from() {
        const filters: Array<[string, unknown]> = [];
        let patch: Record<string, unknown> | null = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {
          select: () => b,
          update: (p: Record<string, unknown>) => ((patch = p), b),
          eq: (c: string, v: unknown) => (filters.push([c, v]), b),
          is: (c: string, v: unknown) => (filters.push([c, v]), b),
          maybeSingle: async () => ({ data: { payload: { ...row.payload } }, error: null }),
          then: (ok: (v: unknown) => unknown) => {
            updates.push(filters);
            const free = typeof row.payload.noticeClaim !== "string";
            if (patch && free) row.payload = patch.payload as Record<string, unknown>;
            return Promise.resolve({ data: patch && free ? [{ event_id: "evt_1" }] : [], error: null }).then(ok);
          },
        };
        return b;
      },
    };
  }

  it("the first delivery claims the notice; a redelivery finds it claimed and sends nothing", async () => {
    const d = eventsDb({ id: "evt_1", type: "invoice.paid" });
    expect(await claimWebhookNotice(d, "evt_1", "payment_succeeded")).toBe("claimed");
    expect(d.row.payload).toMatchObject({ id: "evt_1", type: "invoice.paid", noticeClaim: "payment_succeeded" });
    expect(d.updates[0]).toContainEqual(["payload->>noticeClaim", null]);
    expect(await claimWebhookNotice(d, "evt_1", "payment_succeeded")).toBe("already");
  });

  it("a concurrent delivery that loses the conditional write sends nothing", async () => {
    const d = eventsDb({ id: "evt_1" });
    // Another delivery wins between the read and the conditional write.
    const origFrom = d.from.bind(d);
    let first = true;
    d.from = () => {
      const b = origFrom();
      const orig = b.maybeSingle;
      b.maybeSingle = async () => {
        const r = await orig();
        if (first) {
          first = false;
          d.row.payload = { ...d.row.payload, noticeClaim: "payment_succeeded" };
        }
        return r;
      };
      return b;
    };
    expect(await claimWebhookNotice(d, "evt_1", "payment_succeeded")).toBe("already");
  });
});
