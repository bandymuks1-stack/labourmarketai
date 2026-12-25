/**
 * PAID ACCESS NEVER DEPENDS ON DELIVERY ORDER (review of #4048, H1 / H2 / the
 * ended pilot pass row). Real webhook route + store + recovery adapter over an
 * in-memory table with the production unique indexes; Stripe is a fake whose
 * subscription object is the truth.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const w = vi.hoisted(() => ({
  config: { state: "stripe_live" as string, testMode: false, paymentsEnabled: true },
  rows: {} as Record<string, Record<string, unknown>[]>,
  truth: null as Record<string, unknown> | null,
  providerDown: false,
  retrieved: [] as string[],
  seq: 0,
  /** Runs once, right before the next write to billing_subscriptions. */
  beforeWrite: null as null | (() => Promise<void>),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => w.config,
  getBillingConfigFor: () => w.config,
  billingStripeTaxEnabled: () => false,
}));
vi.mock("@/lib/billing/tax-evidence-apply", () => ({ applyTaxIdUpdate: vi.fn(), captureTaxEvidence: vi.fn() }));
vi.mock("@/lib/billing/billing-notices", () => ({ sendBillingNotice: vi.fn() }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));
vi.mock("@/lib/billing/checkout-operations-store", () => ({
  completeCheckoutOperationBySession: vi.fn(async () => "ok"),
  expireCheckoutOperationBySession: vi.fn(async () => "ok"),
}));
vi.mock("@/lib/billing/provider", () => ({
  getBillingProvider: async () => ({
    active: true,
    constructWebhookEvent: async (body: string) => JSON.parse(body),
    retrieveSubscriptionRaw: async (id: string) => {
      w.retrieved.push(id);
      if (w.providerDown) return { ok: false, reason: "down", retryable: false };
      return { ok: true, object: w.truth, livemode: !w.config.testMode };
    },
  }),
}));

const UNIQUE: { cols: string[]; where?: (r: Row) => boolean }[] = [
  { cols: ["provider", "provider_subscription_id"] },
  // As 20261214120000: ended one-time rows are outside the personal index.
  {
    cols: ["owner_id", "plan_key", "provider"],
    where: (r) => r.origin_organization_id == null && !(r.kind === "one_time" && (r.status === "cancelled" || r.status === "expired")),
  },
  { cols: ["organization_id", "plan_key", "provider"], where: (r) => r.organization_id != null },
];
const DUP = { code: "23505" };
const clash = (cand: Row, self: Row | null) =>
  UNIQUE.some(
    (u) =>
      (!u.where || u.where(cand)) &&
      (w.rows.billing_subscriptions ?? []).some(
        (r) => r !== self && (!u.where || u.where(r)) && u.cols.every((c) => r[c] != null && r[c] === cand[c]),
      ),
  );
const bind = (r: Row) => {
  if (r.organization_id && !r.origin_organization_id) r.origin_organization_id = r.organization_id;
  return r;
};

function table(name: string) {
  const rows = (w.rows[name] ??= []);
  const filters: ((r: Row) => boolean)[] = [];
  let op = "select";
  let payload: Row = {};
  let opts: { ignoreDuplicates?: boolean } = {};
  let one = false;
  let sort: { col: string; asc: boolean } | null = null;
  const run = async () => {
    if (op !== "select" && name === "billing_subscriptions" && w.beforeWrite) {
      const hook = w.beforeWrite;
      w.beforeWrite = null;
      await hook();
    }
    const hit = rows.filter((r) => filters.every((f) => f(r)));
    const by = sort as { col: string; asc: boolean } | null;
    if (by) hit.sort((a, b) => (String(a[by.col]) < String(b[by.col]) ? -1 : 1) * (by.asc ? 1 : -1));
    if (op === "select") return { data: one ? (hit[0] ?? null) : hit, error: null };
    if (op === "update") {
      for (const r of hit) {
        if (name === "billing_subscriptions" && clash(bind({ ...r, ...payload }), r)) return { data: null, error: DUP };
        Object.assign(r, payload);
      }
      return { data: null, error: null };
    }
    const next = bind({ ...payload });
    if (name === "payment_webhook_events") {
      if (rows.some((r) => r.event_id === next.event_id)) return { data: null, error: DUP };
      rows.push({ processed: false, ...next });
      return { data: null, error: null };
    }
    const self = rows.find((r) => r.provider_subscription_id === next.provider_subscription_id) ?? null;
    if (self && opts.ignoreDuplicates) return { data: null, error: null };
    if (clash(bind({ ...(self ?? {}), ...next }), self)) return { data: null, error: DUP };
    if (self) Object.assign(self, next);
    else rows.push({ id: `row_${++w.seq}`, status: "none", last_event_created_at: null, ...next });
    return { data: null, error: null };
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {
    select: () => q,
    insert: (p: Row) => ((op = "insert"), (payload = p), q),
    upsert: (p: Row, o: typeof opts = {}) => ((op = "upsert"), (payload = p), (opts = o), q),
    update: (p: Row) => ((op = "update"), (payload = p), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
    // PostgREST `or`: the subset the store uses ("col.neq.v" / "col.not.in.(a,b)").
    // A row without `kind` is a recurring row (the column's default).
    or: (expr: string) => {
      const parts = expr.match(/[^,(]+(?:\([^)]*\))?/g) ?? [];
      const tests = parts.map((p) => {
        const m = p.match(/^(\w+)\.(neq|not\.in)\.(.*)$/);
        if (!m) throw new Error(`fake or(): unsupported ${p}`);
        const [, col, opr, val] = m;
        const value = (r: Row) => (col === "kind" ? (r.kind ?? "recurring") : r[col]);
        if (opr === "neq") return (r: Row) => value(r) !== val;
        const set = val.replace(/^\(|\)$/g, "").split(",");
        return (r: Row) => !set.includes(String(value(r)));
      });
      filters.push((r) => tests.some((t) => t(r)));
      return q;
    },
    order: (col: string, o: { ascending?: boolean } = {}) => ((sort = { col, asc: o.ascending !== false }), q),
    limit: () => q,
    maybeSingle: () => ((one = true), q),
    then: (a: (v: unknown) => unknown, b: (e: unknown) => unknown) => run().then(a, b),
  };
  return q;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: table }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: table }) }));
vi.mock("@/lib/billing/dispute-state", () => ({ readDisputeHold: async () => ({ kind: "none" }) }));
vi.mock("@/lib/auth/superadmin", () => ({ isSuperadmin: async () => false, isSuperadminFor: async () => false }));

import { POST } from "@/app/api/billing/webhook/route";
import { getEffectiveEntitlements } from "@/lib/billing/effective-entitlements";
import { reconcileSubscription } from "@/lib/billing/reconcile-subscription";

const T = Math.floor(Date.now() / 1000) - 60;
const ORG = "org-1";
let n = 0;
const meta = (plan: string) => ({ owner_id: "owner-1", client_reference_id: "owner-1", canonical_plan_key: plan, plan_key: plan, organization_id: ORG });
const subObject = (status: string, plan = "company_pilot", id = "sub_new") => ({
  id, object: "subscription", status, customer: "cus_1", metadata: meta(plan), cancel_at_period_end: false,
  items: { data: [{ price: { id: "price_1", unit_amount: 9500, currency: "eur" }, current_period_start: T, current_period_end: T + 2592000 }] },
});
const ev = (type: string, created: number, object: Row) => ({ id: `evt_${++n}`, type, created, testMode: w.config.testMode, object });
const link = (created: number, plan = "company_pilot") =>
  ev("checkout.session.completed", created, { id: "cs_1", mode: "subscription", payment_status: "paid", subscription: "sub_new", customer: "cus_1", client_reference_id: "owner-1", metadata: meta(plan) });
const sub = (type: string, created: number, status: string, plan?: string) => ev(`customer.subscription.${type}`, created, subObject(status, plan));
const paid = (created: number) =>
  ev("invoice.paid", created, { id: "in_1", subscription: "sub_new", parent: { subscription_details: { subscription: "sub_new" } }, amount_paid: 9500 });

const send = async (e: Row) => (await POST(new Request("http://x/api/billing/webhook", { method: "POST", body: JSON.stringify(e) }))).status;
const subs = () => (w.rows.billing_subscriptions ??= []);
const bought = () => subs().find((r) => r.provider_subscription_id === "sub_new");
const entitlement = () =>
  getEffectiveEntitlements({ supabase: { from: table } as never, userId: "owner-1", organizationId: ORG });

beforeEach(() => {
  w.config.state = "stripe_live";
  w.config.testMode = false;
  w.rows = { profiles: [{ id: "owner-1", active_role: "company" }], profile_roles: [{ profile_id: "owner-1", role: "company" }] };
  w.truth = subObject("active");
  w.providerDown = false;
  w.retrieved = [];
  w.beforeWrite = null;
  vi.spyOn(console, "info").mockImplementation(() => {});
});

function permutations<X>(a: X[]): X[][] {
  return a.length < 2 ? [a] : a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]));
}

describe("H1: a paid subscription becomes active whatever the delivery order", () => {
  const orders = permutations(["created", "updated", "link", "paid"]);
  it.each(orders.map((o) => [o.join(" -> "), o] as const))("%s", async (_n, order) => {
    const make: Record<string, () => Row> = {
      created: () => sub("created", T, "incomplete"),
      updated: () => sub("updated", T + 2, "active"),
      link: () => link(T + 4),
      paid: () => paid(T + 3),
    };
    for (const k of order) expect(await send(make[k]())).toBe(200);
    expect(bought()).toMatchObject({ status: "active", plan_key: "company_pilot", organization_id: ORG });
    expect(await entitlement()).toMatchObject({ effectivePlanKey: "company_pilot", source: "subscription", active: true });
  });

  it("the older active event ALONE activates the row: the link neither stamps the order nor sets the status", async () => {
    w.providerDown = true; // Stripe cannot be asked: the ordering rule alone must do it
    expect(await send(link(T + 5))).toBe(500); // not settled yet → Stripe retries, never a silent ack
    expect(await send(sub("updated", T, "active"))).toBe(200);
    expect(bought()!.status).toBe("active");
  });

  it("the retry of that link event (Stripe is back) settles it from Stripe's own object", async () => {
    const e = link(T + 5);
    w.providerDown = true;
    expect(await send(e)).toBe(500);
    w.providerDown = false;
    expect(await send(e)).toBe(200);
    expect(bought()).toMatchObject({ status: "active", unit_amount_cents: 9500 });
  });

  it("same second: created(incomplete) delivered after updated(active) does not take access away", async () => {
    await send(sub("updated", T, "active"));
    await send(sub("created", T, "incomplete"));
    expect(bought()!.status).toBe("active");
  });

  it("concurrent: the active event lands between the link's read and its write", async () => {
    w.beforeWrite = async () => void (await send(sub("updated", T, "active")));
    expect(await send(link(T + 5))).toBe(200);
    expect(bought()!.status).toBe("active");
  });

  it("concurrent: the active event lands between the created event's read and its write", async () => {
    w.beforeWrite = async () => void (await send(sub("updated", T + 2, "active")));
    expect(await send(sub("created", T, "incomplete"))).toBe(200);
    expect(bought()!.status).toBe("active");
  });

  it("invoice.paid newer than the subscription event does not make that event stale", async () => {
    w.providerDown = true;
    subs().push({ id: "r", provider: "stripe", provider_subscription_id: "sub_new", owner_id: "owner-1", plan_key: "company_pilot", organization_id: ORG, origin_organization_id: ORG, status: "past_due", test_mode: false, last_event_created_at: null });
    expect(await send(paid(T + 3))).toBe(200);
    expect(await send(sub("updated", T + 1, "active"))).toBe(200);
    expect(bought()!.status).toBe("active");
  });

  it("a FIRST payment that failed is not grace: the never-paid row stays incomplete", async () => {
    w.truth = subObject("incomplete");
    await send(sub("created", T, "incomplete"));
    await send(ev("invoice.payment_failed", T + 90, { id: "in_1", subscription: "sub_new", parent: { subscription_details: { subscription: "sub_new" } } }));
    expect(bought()).toMatchObject({ status: "incomplete", last_payment_status: "failed" });
  });

  it("a late link never undoes a plan change", async () => {
    w.truth = subObject("active", "company_premium");
    await send(sub("updated", T + 1, "active", "company_premium"));
    await send(link(T + 5, "company_pilot"));
    expect(bought()!.plan_key).toBe("company_premium");
  });

  it("a cancelled subscription is not revived by a late link or payment", async () => {
    w.truth = subObject("canceled");
    await send(sub("updated", T, "active"));
    await send(sub("deleted", T + 5, "active"));
    await send(link(T + 1));
    await send(paid(T + 2));
    expect(bought()!.status).toBe("cancelled");
  });
});

describe("H2: the mode of a held row", () => {
  const held = (over: Row = {}) => ({ id: "held", provider: "stripe", provider_subscription_id: "sub_old", owner_id: "owner-1", plan_key: "company_pilot", organization_id: ORG, origin_organization_id: ORG, status: "active", test_mode: true, last_event_created_at: null, ...over });

  it("a leftover TEST row cannot block a LIVE activation; it stays as history", async () => {
    subs().push(held());
    expect(await send(sub("created", T, "active"))).toBe(200);
    expect(bought()).toMatchObject({ status: "active", test_mode: false, plan_key: "company_pilot" });
    expect(subs().find((r) => r.id === "held")).toMatchObject({ provider_subscription_id: "sub_old", plan_key: "retired:company_pilot:held", status: "expired", test_mode: true });
  });

  it("a TEST event never displaces a LIVE subscription", async () => {
    w.config.state = "stripe_test";
    w.config.testMode = true;
    subs().push(held({ test_mode: false }));
    expect(await send(sub("created", T, "active"))).toBe(500);
    expect(subs()).toHaveLength(1);
    expect(subs()[0]).toMatchObject({ id: "held", status: "active", plan_key: "company_pilot" });
  });
});

describe("the ended 1 EUR pass row (the exact shape left in the live table)", () => {
  const PASS = {
    id: "pass", provider: "stripe", provider_subscription_id: "pilotpass_cs_live_x", provider_customer_id: "cus_1",
    owner_id: "owner-1", plan_key: "company_pilot", organization_id: ORG, origin_organization_id: ORG, status: "active",
    test_mode: false, cancel_at_period_end: true, current_period_end: "2026-11-22T00:00:00.000Z",
    provider_price_id: null, unit_amount_cents: null, currency: null, last_event_created_at: null, updated_at: "2026-10-23T00:00:00.000Z",
  };

  it.each(["company_pilot", "company_business", "company_premium"])(
    "(a) %s can be bought: the activation succeeds, also link-first; (c) the pass row is kept",
    async (plan) => {
      for (const order of [["link", "sub"], ["sub", "link"]]) {
        w.rows.billing_subscriptions = [{ ...PASS }];
        w.truth = subObject("active", plan);
        for (const k of order) expect(await send(k === "link" ? link(T + 5, plan) : sub("created", T, "active", plan))).toBe(200);
        expect(bought()).toMatchObject({ status: "active", plan_key: plan });
        expect(await entitlement()).toMatchObject({ effectivePlanKey: plan, source: "subscription", active: true });
        expect(subs()).toHaveLength(2);
        expect(subs().find((r) => r.id === "pass")).toMatchObject({
          provider_subscription_id: "pilotpass_cs_live_x", provider_customer_id: "cus_1", current_period_end: PASS.current_period_end,
        });
      }
    },
  );

  it("review of #4053: an organization's EXPIRED one-time row (kind one_time) still collides under the ORGANIZATION index; company_pilot is bought, the pass history is kept", async () => {
    for (const order of [["link", "sub"], ["sub", "link"]]) {
      const ended = { ...PASS, kind: "one_time", status: "expired", provider_checkout_session_id: "cs_live_x" };
      w.rows.billing_subscriptions = [{ ...ended }];
      w.truth = subObject("active", "company_pilot");
      for (const k of order) expect(await send(k === "link" ? link(T + 5, "company_pilot") : sub("created", T, "active", "company_pilot"))).toBe(200);
      expect(bought()).toMatchObject({ status: "active", plan_key: "company_pilot" });
      expect(await entitlement()).toMatchObject({ effectivePlanKey: "company_pilot", source: "subscription", active: true });
      expect(subs()).toHaveLength(2);
      // The ended pass row is the one that was moved out of the way (by id), its history intact.
      expect(subs().find((r) => r.id === "pass")).toMatchObject({
        provider_subscription_id: "pilotpass_cs_live_x", provider_customer_id: "cus_1", status: "expired", kind: "one_time",
        provider_checkout_session_id: "cs_live_x", current_period_end: PASS.current_period_end,
      });
    }
  });

  it("(b) it grants nothing", async () => {
    subs().push({ ...PASS });
    expect(await entitlement()).toMatchObject({ effectivePlanKey: "free_organization", active: false });
  });

  it("(b) recovery never asks Stripe for it and never changes it", async () => {
    subs().push({ ...PASS });
    expect(await reconcileSubscription({ stripeSubscriptionId: "pilotpass_cs_live_x", source: "user_refresh" })).toMatchObject({ outcome: "noop" });
    expect(w.retrieved).toEqual([]);
    expect(subs()).toEqual([PASS]);
  });
});
