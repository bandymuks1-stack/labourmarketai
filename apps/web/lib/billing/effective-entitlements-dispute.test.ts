/**
 * OI-190 — a payment dispute holds the organization's PAID plan.
 *   dispute open → FREE; dispute won → restored; dispute lost → FREE until a
 *   new paid invoice. Read from the existing webhook records (service role),
 *   by the organization's provider customer and the adapter mode.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

interface Call {
  client: "user" | "admin";
  table: string;
  filters: Array<[string, unknown]>;
}

const state = vi.hoisted(() => ({
  config: { state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" },
  subject: { subject: { type: "organization", id: "org-1" }, billingAuthority: true, role: "owner" } as unknown,
  calls: [] as Call[],
  rows: [] as unknown[],
  ledger: [] as unknown[],
  growLedgerOnRange: false,
  growRowsOnRange: false,
  ledgerError: null as { code?: string } | null,
}));

function fakeClient(kind: "user" | "admin") {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "member-1" } } }) },
    from(table: string) {
      const call: Call = { client: kind, table, filters: [] };
      state.calls.push(call);
      const finish = () => {
        if (table === "profile_roles") return { data: [{ role: "company" }], error: null };
        if (table === "billing_subscriptions") {
          const range = call.filters.find(([key]) => key === "range")?.[1] as number[] | undefined;
          const [from, to] = range ?? [0, 999];
          const statuses = call.filters.find(([key]) => key === "status")?.[1] as string[] | undefined;
          const rows = statuses ? (state.rows as Array<{ status: string }>).filter((row) => statuses.includes(row.status)) : state.rows;
          return { data: rows.slice(from, to + 1), count: rows.length + (range && state.growRowsOnRange ? 1 : 0), error: null };
        }
        if (table === "payment_webhook_events") {
          if (state.ledgerError) return { data: null, error: state.ledgerError };
          // Honour the summary-path filter the reader sends.
          const f = call.filters.find(([c]) => c.startsWith("payload->summary->>"));
          const key = f ? f[0].slice("payload->summary->>".length) : null;
          const ids = f ? (f[1] as string[]) : null;
          const range = call.filters.find(([key]) => key === "range")?.[1] as number[] | undefined;
          const snapshot = range && state.growLedgerOnRange
            ? [ev("invoice.paid", 1_002, { providerSubscriptionId: PAID_ROW.provider_subscription_id, paid: true }), ...state.ledger]
            : state.ledger;
          const data = (snapshot as Array<{ payload: { summary: Record<string, unknown> } }>).filter(
            (e) => !key || !ids || ids.includes(e.payload.summary[key] as string),
          );
          const [from, to] = range ?? [0, 199];
          return { data: data.slice(from, to + 1), count: data.length, error: null };
        }
        return { data: [], error: null };
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select() { return b; },
        eq(c: string, v: unknown) { call.filters.push([c, v]); return b; },
        in(c: string, v: unknown) { call.filters.push([c, v]); return b; },
        is(c: string, v: unknown) { call.filters.push([c, v]); return b; },
        range(from: number, to: number) { call.filters.push(["range", [from, to]]); return b; },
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
vi.mock("@/lib/auth/superadmin", () => ({ isSuperadmin: vi.fn(async () => false), isSuperadminFor: vi.fn(async () => false) }));
vi.mock("@/lib/billing/config", () => ({ getBillingConfig: () => state.config, getBillingConfigFor: () => state.config }));
vi.mock("@/lib/billing/billing-subject", () => ({ resolveBillingSubject: vi.fn(async () => state.subject) }));

import { readOrganizationDisputeHold } from "./dispute-state";
import { getEffectiveEntitlements } from "./effective-entitlements";
import { decideOpenNeedsGate } from "./open-needs-gate";
import { limitFor } from "./entitlements";
import { getPlan } from "./plans";
import { entitlementAllows } from "./entitlements-v1";

const PAID_ROW = {
  plan_key: "company_pilot",
  status: "active",
  provider_subscription_id: "sub_live_1",
  provider_customer_id: "cus_1",
  updated_at: "2026-12-01T08:00:00.000Z",
};

const ev = (event_type: string, created: number, summary: Record<string, unknown>) => ({
  id: `row_${created}`,
  event_type,
  payload: { id: `evt_${created}`, type: event_type, created, summary: { providerCustomerId: "cus_1", ...summary } },
});
const opened = ev("charge.dispute.created", 100, { disputeId: "dp_1", status: "needs_response" });
const won = ev("charge.dispute.closed", 200, { disputeId: "dp_1", status: "won" });
const lost = ev("charge.dispute.closed", 200, { disputeId: "dp_1", status: "lost" });
const repaid = ev("invoice.paid", 300, { providerSubscriptionId: "sub_live_1", paid: true });

beforeEach(() => {
  state.calls = [];
  state.rows = [PAID_ROW];
  state.ledger = [];
  state.ledgerError = null;
  state.growLedgerOnRange = false;
  state.growRowsOnRange = false;
  state.config = { state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" };
});

describe("dispute hold on the organization's paid plan (OI-190)", () => {
  it("no dispute → the paid plan", async () => {
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("company_pilot");
    expect(ent.disputeHold).toBeNull();
  });

  it("restores a sole paid plan past 1,000 closed rows and checks disputes across the full history", async () => {
    const closed = Array.from({ length: 1_000 }, (_, i) => ({
      ...PAID_ROW, id: String(i), status: "cancelled", provider_subscription_id: `sub_historical_subscription_${i}`,
    }));
    state.rows = [...closed, { ...PAID_ROW, id: "current" }];
    expect(await getEffectiveEntitlements()).toMatchObject({ source: "subscription", effectivePlanKey: "company_pilot" });
    state.ledger = [ev("charge.dispute.created", 100, { disputeId: "dp_old", providerSubscriptionId: closed[999]!.provider_subscription_id })];
    expect(await getEffectiveEntitlements()).toMatchObject({ source: "free", disputeHold: "open" });
    expect(await readOrganizationDisputeHold([...closed, PAID_ROW], false)).toMatchObject({ kind: "open" });
    const queries = state.calls.filter((call) => call.table === "payment_webhook_events");
    for (const query of queries) {
      const ids = query.filters.find(([key]) => key.startsWith("payload->summary->>"))![1] as string[];
      expect(encodeURIComponent(ids.join(",")).length).toBeLessThan(6000);
    }
  });

  it("an open dispute survives 200 newer invoices for the same subscription", async () => {
    const named = { providerSubscriptionId: PAID_ROW.provider_subscription_id };
    const recent = Array.from({ length: 200 }, (_, i) => ev("invoice.paid", 1_000 - i, { ...named, paid: true }));
    state.ledger = [...recent, ev("charge.dispute.created", 10, { ...named, disputeId: "dp_old" })];
    expect(await getEffectiveEntitlements()).toMatchObject({ source: "free", disputeHold: "open" });
    expect(await readOrganizationDisputeHold([PAID_ROW], false)).toMatchObject({ kind: "open" });
  });

  it("an invoice arriving after a first-page open dispute cannot release the hold", async () => {
    const named = { providerSubscriptionId: PAID_ROW.provider_subscription_id };
    const invoices = Array.from({ length: 200 }, (_, i) => ev("invoice.paid", 1_000 - i, { ...named, paid: true }));
    state.ledger = [ev("charge.dispute.created", 1_001, { ...named, disputeId: "dp_open" }), ...invoices];
    state.growLedgerOnRange = true;
    expect(await readOrganizationDisputeHold([PAID_ROW], false)).toMatchObject({ kind: "incomplete" });
    const ctx = await getEffectiveEntitlements();
    expect(ctx).toMatchObject({ source: "free", active: false, enforced: true });
    expect(decideOpenNeedsGate({ enforced: ctx.enforced, planKey: ctx.effectivePlanKey,
      limit: limitFor(getPlan(ctx.effectivePlanKey)!, "company_create_needs"), used: 1 })).toMatchObject({ allowed: false });
  });

  it.each([false, true])("a changing closed history keeps organization access limits (has candidate = %s)", async (paid) => {
    state.rows = Array.from({ length: 1_001 }, (_, i) => ({ ...PAID_ROW, id: String(i), status: "cancelled" }));
    if (paid) state.rows.push({ ...PAID_ROW, id: "paid" });
    state.growRowsOnRange = true;
    const ctx = await getEffectiveEntitlements();
    expect(decideOpenNeedsGate({ enforced: ctx.enforced, planKey: ctx.effectivePlanKey,
      limit: limitFor(getPlan(ctx.effectivePlanKey)!, "company_create_needs"), used: 1 })).toMatchObject({ allowed: false });
    expect(entitlementAllows(ctx, "worker_journal")).toBe(false);
    if (!paid) expect(state.calls.some((c) => c.filters.some(([key]) => key === "range"))).toBe(false);
  });

  it("dispute open → FREE organization plan, said why", async () => {
    state.ledger = [opened];
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("free_organization");
    expect(ent.source).toBe("free");
    expect(ent.disputeHold).toBe("open");
    // the subscription status itself is untouched (nothing deleted / rewritten)
    expect(ent.subscriptionStatus).toBe("active");
    expect(entitlementAllows(ent, "company_create_needs" as never)).toBeTypeOf("boolean");
  });

  it("the ledger read is admin, mode-scoped, by the organization's OWN subscriptions and (unscoped records) its customer", async () => {
    state.ledger = [opened];
    await getEffectiveEntitlements();
    const reads = state.calls.filter((c) => c.table === "payment_webhook_events");
    expect(reads.every((r) => r.client === "admin")).toBe(true);
    expect(reads.every((r) => r.filters.some(([c, v]) => c === "test_mode" && v === false))).toBe(true);
    expect(reads.map((r) => r.filters.find(([c]) => c.startsWith("payload->summary->>")))).toEqual([
      ["payload->summary->>providerSubscriptionId", ["sub_live_1"]],
      ["payload->summary->>providerCustomerId", ["cus_1"]],
    ]);
  });

  it("S2: a dispute on ANOTHER organization's subscription of the same payer never holds this one", async () => {
    state.ledger = [ev("charge.dispute.created", 100, { disputeId: "dp_9", status: "needs_response", providerSubscriptionId: "sub_other_org" })];
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("company_pilot");
    expect(ent.disputeHold).toBeNull();
  });

  it("S2: a dispute on this organization's own subscription holds it", async () => {
    state.ledger = [ev("charge.dispute.created", 100, { disputeId: "dp_8", status: "needs_response", providerSubscriptionId: "sub_live_1" })];
    const ent = await getEffectiveEntitlements();
    expect(ent.disputeHold).toBe("open");
  });

  it("S2: another organization's paid invoice does not lift this organization's lost dispute", async () => {
    state.ledger = [opened, lost, ev("invoice.paid", 300, { providerSubscriptionId: "sub_other_org", paid: true })];
    const ent = await getEffectiveEntitlements();
    expect(ent.disputeHold).toBe("lost_unpaid");
  });

  it("dispute won → restored", async () => {
    state.ledger = [opened, won];
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("company_pilot");
    expect(ent.disputeHold).toBeNull();
  });

  it("dispute lost → remains FREE until a new payment", async () => {
    state.ledger = [opened, lost];
    const held = await getEffectiveEntitlements();
    expect(held.effectivePlanKey).toBe("free_organization");
    expect(held.disputeHold).toBe("lost_unpaid");

    state.ledger = [opened, lost, repaid];
    const back = await getEffectiveEntitlements();
    expect(back.effectivePlanKey).toBe("company_pilot");
    expect(back.disputeHold).toBeNull();
  });

  it("a manual override is not a payment and is not held", async () => {
    state.rows = [PAID_ROW, { plan_key: "company_pilot", status: "active", provider_subscription_id: "manual_1", updated_at: "2026-12-01T09:00:00.000Z" }];
    state.ledger = [opened];
    const ent = await getEffectiveEntitlements();
    expect(ent.source).toBe("manual_override");
    expect(ent.disputeHold).toBe("open");
  });

  it("a failed ledger read is no hold (never throws into a page)", async () => {
    state.ledger = [opened];
    state.ledgerError = { code: "XX000" };
    const ent = await getEffectiveEntitlements();
    expect(ent.effectivePlanKey).toBe("company_pilot");
    expect(ent.disputeHold).toBeNull();
  });

  it("a row without provider ids reads no ledger at all", async () => {
    state.rows = [{ ...PAID_ROW, provider_customer_id: null, provider_subscription_id: null }];
    await getEffectiveEntitlements();
    expect(state.calls.some((c) => c.table === "payment_webhook_events")).toBe(false);
  });
});
