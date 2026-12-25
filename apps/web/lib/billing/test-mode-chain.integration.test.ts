/**
 * TEST-MODE CHAIN — checkout → signed webhook → entitlement, end to end,
 * offline (owner order 2026-10-21: "Prove the test-mode checkout → webhook →
 * entitlement path end to end").
 *
 * Production cannot be walked from a sandbox, so this is the strongest offline
 * proof: the REAL modules are chained, and only the I/O edges are faked.
 *
 * REAL (run unmocked, in this file):
 *   - lib/env.ts                          (parses the test-shaped env below)
 *   - lib/billing/config-core.ts + config.ts   (resolver + pilot gate)
 *   - app/api/billing/test-checkout/route.ts
 *   - lib/billing/checkout-core.ts, plans.ts, prices.ts, metadata-core.ts,
 *     trial-core.ts, checkout-operations-core.ts
 *   - lib/billing/billing-subject.ts + lib/company/role-capabilities.ts
 *   - lib/billing/checkout-admission.ts, customer-store.ts,
 *     checkout-operations-store.ts, subscription-store.ts
 *   - lib/billing/provider.ts + providers/stripe-test.ts (the real adapter,
 *     including constructWebhookEvent → stripe.webhooks.constructEvent, i.e.
 *     the real signature verification with the env webhook secret)
 *   - app/api/billing/webhook/route.ts, webhook-core.ts,
 *     apply-subscription-snapshot.ts, billing-funnel.ts
 *   - lib/billing/effective-entitlements.ts → entitlements-v1.ts
 *     (resolveEntitlements, entitlementAllows) + entitlements.ts (limitFor)
 *   - lib/auth/superadmin.ts (admin signal read against the in-memory rows)
 *   - the Stripe SDK itself: signing (webhooks.generateTestHeaderString) and
 *     verification (webhooks.constructEvent) are the real SDK code.
 *
 * FAKED EDGES (and only these):
 *   - "@/lib/supabase/server" and "@/lib/supabase/admin": ONE in-memory
 *     PostgREST-shaped store (below) that models the billing tables' unique
 *     constraints, partial unique indexes and the origin-organization trigger
 *     from supabase/migrations (20260613200000, 20260806220000,
 *     20260905200000). RLS is NOT modelled — both clients see every row.
 *   - "stripe": the REAL SDK class, wrapped so that each instance's NETWORK
 *     methods (checkout.sessions.create, customers.create, prices.retrieve)
 *     are recording stubs; every other network method throws. Webhook
 *     signing / verification on the same instance is untouched.
 *   - "@/lib/company/employer-company-context": the workspace → organization
 *     → governance-role chain reads the httpOnly workspace cookie
 *     (next/headers) and company_memberships; it is replaced by a stub that
 *     answers "this user is OWNER of <org>". billing-subject.ts, which turns
 *     that into a billing subject + manage-billing authority, stays real.
 *   - "@/lib/telemetry/server-funnel": fire-and-forget telemetry (next/headers
 *     + a DB write) — recorded, not sent.
 *
 * No network, no Stripe account, no keys beyond throwaway sk_test_/whsec_
 * strings, no production data.
 */
import { afterAll, describe, expect, it, vi } from "vitest";

// ─── Test-shaped env (set BEFORE lib/env.ts parses process.env) ───────────────
const ids = vi.hoisted(() => {
  const PILOT_ORG = "0a1b2c3d-0000-4000-8000-000000000001";
  // A second pilot organization that holds only a LIVE-mode (test_mode=false)
  // row — proves the entitlement read is scoped to the adapter's mode.
  const PILOT_ORG_LIVE_ROW = "0a1b2c3d-0000-4000-8000-000000000002";
  const NON_PILOT_ORG = "0a1b2c3d-0000-4000-8000-000000000003";
  const OWNER = "0f0f0f0f-0000-4000-8000-0000000000aa";
  const PRICE = "price_test_org_server_slot";
  const SECRET = "sk_test_offline_chain_proof";
  const WHSEC = "whsec_offline_chain_proof";
  vi.stubEnv("PAYMENTS_ENABLED", "true");
  vi.stubEnv("BILLING_PROVIDER", "stripe");
  vi.stubEnv("STRIPE_MODE", "test");
  vi.stubEnv("STRIPE_SECRET_KEY", SECRET);
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", WHSEC);
  vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "pk_test_offline_chain_proof");
  vi.stubEnv("STRIPE_LIVE_ACTIVATION", "");
  vi.stubEnv("STRIPE_PRICE_COMPANY_PILOT", PRICE);
  vi.stubEnv("BILLING_PILOT_ORGANIZATION_IDS", `${PILOT_ORG},${PILOT_ORG_LIVE_ROW}`);
  // The trial is OFF by default since 2026-11-29; this chain proves the trial path when switched on.
  vi.stubEnv("BILLING_TRIAL_ENABLED", "true");
  return { PILOT_ORG, PILOT_ORG_LIVE_ROW, NON_PILOT_ORG, OWNER, PRICE, SECRET, WHSEC };
});

afterAll(() => {
  vi.unstubAllEnvs();
});

// ─── In-memory PostgREST-shaped store (the DB edge) ──────────────────────────
type Row = Record<string, unknown>;
interface Unique {
  cols: string[];
  where?: (r: Row) => boolean;
}

const db = vi.hoisted(() => {
  const tables: Record<string, Row[]> = {
    profiles: [],
    profile_roles: [],
    billing_customers: [],
    billing_subscriptions: [],
    payment_webhook_events: [],
    billing_checkout_operations: [],
    billing_paid_terms_acceptances: [],
  };
  const unknownTables: string[] = [];
  let seq = 0;
  return { tables, unknownTables, nextId: () => `00000000-0000-4000-9000-${String(++seq).padStart(12, "0")}` };
});

const UNIQUES: Record<string, Unique[]> = {
  // 20260613200000 + 20260905200000 (owner, provider, MODE)
  billing_customers: [
    { cols: ["provider", "provider_customer_id"] },
    { cols: ["owner_id", "provider", "test_mode"], where: (r) => r.subject_type === "payer" },
    { cols: ["organization_id", "provider", "test_mode"], where: (r) => r.subject_type === "organization" },
  ],
  // 20260613200000 + 20260806220000 (partial per-subject indexes)
  billing_subscriptions: [
    { cols: ["provider", "provider_subscription_id"] },
    { cols: ["owner_id", "plan_key", "provider"], where: (r) => r.origin_organization_id == null },
    { cols: ["organization_id", "plan_key", "provider"], where: (r) => r.organization_id != null },
  ],
  payment_webhook_events: [{ cols: ["provider", "event_id"] }],
  // 20260905200000
  billing_checkout_operations: [
    { cols: ["idempotency_key"] },
    { cols: ["scope_key", "plan_key", "provider"], where: (r) => r.status === "open" },
    { cols: ["provider", "provider_session_id"], where: (r) => r.provider_session_id != null },
  ],
};

const DEFAULTS: Record<string, () => Row> = {
  billing_customers: () => ({ provider: "stripe", test_mode: true, subject_type: "payer", organization_id: null }),
  billing_subscriptions: () => ({
    provider: "stripe", status: "none", cancel_at_period_end: false, test_mode: true,
    organization_id: null, origin_organization_id: null, last_payment_status: null,
    last_event_id: null, last_event_created_at: null,
  }),
  payment_webhook_events: () => ({
    provider: "stripe", test_mode: true, payload: {}, processed: false, processed_at: null, error: null,
  }),
  billing_checkout_operations: () => ({
    provider: "stripe", status: "open", test_mode: true, source: "web",
    provider_session_id: null, provider_subscription_id: null, completed_at: null, failure_reason: null,
  }),
};

/** 20260806220000 trigger: origin_organization_id captures organization_id. */
function applyTriggers(table: string, row: Row): void {
  if (table === "billing_subscriptions" && row.organization_id != null && row.origin_organization_id == null) {
    row.origin_organization_id = row.organization_id;
  }
}

function violates(table: string, candidate: Row, self: Row | null): boolean {
  for (const u of UNIQUES[table] ?? []) {
    if (u.where && !u.where(candidate)) continue;
    if (u.cols.some((c) => candidate[c] == null)) continue; // NULLs are distinct
    const clash = db.tables[table].some(
      (r) => r !== self && (!u.where || u.where(r)) && u.cols.every((c) => r[c] === candidate[c]),
    );
    if (clash) return true;
  }
  return false;
}

type Filter = (r: Row) => boolean;
const UNIQUE_VIOLATION = { code: "23505", message: "duplicate key value violates unique constraint" };

function fakeQuery(table: string) {
  const filters: Filter[] = [];
  let op: "select" | "insert" | "update" | "upsert" = "select";
  let columns: string[] | null = null;
  let payload: Row | Row[] | null = null;
  let onConflict: string[] = [];
  let ordering: { col: string; asc: boolean } | null = null;
  let limit: number | null = null;
  let single: "maybe" | "one" | null = null;

  const project = (r: Row): Row =>
    columns ? Object.fromEntries(columns.map((c) => [c, r[c] ?? null])) : { ...r };

  function run(): { data: unknown; error: unknown } {
    const rows = db.tables[table];
    if (!rows) {
      db.unknownTables.push(table);
      return { data: null, error: { code: "42P01", message: `relation "${table}" does not exist` } };
    }
    const now = new Date().toISOString();
    if (op === "insert") {
      const list = Array.isArray(payload) ? payload : [payload as Row];
      const fresh: Row[] = [];
      for (const p of list) {
        const row: Row = { id: db.nextId(), created_at: now, updated_at: now, ...(DEFAULTS[table]?.() ?? {}), ...p };
        applyTriggers(table, row);
        if (violates(table, row, null)) return { data: null, error: UNIQUE_VIOLATION };
        rows.push(row);
        fresh.push(row);
      }
      return { data: null, error: null };
    }
    if (op === "upsert") {
      const p = payload as Row;
      const existing = rows.find((r) => onConflict.every((c) => r[c] != null && r[c] === p[c]));
      if (!existing) {
        op = "insert";
        return run();
      }
      const merged: Row = { ...existing, ...p };
      applyTriggers(table, merged);
      if (violates(table, merged, existing)) return { data: null, error: UNIQUE_VIOLATION };
      Object.assign(existing, merged);
      return { data: null, error: null };
    }
    const matched = rows.filter((r) => filters.every((f) => f(r)));
    if (op === "update") {
      const next = matched.map((r) => {
        const m = { ...r, ...(payload as Row) };
        applyTriggers(table, m);
        return m;
      });
      if (next.some((m, i) => violates(table, m, matched[i]))) return { data: null, error: UNIQUE_VIOLATION };
      matched.forEach((r, i) => Object.assign(r, next[i]));
      return { data: null, error: null };
    }
    let out = matched;
    if (ordering) {
      const { col, asc } = ordering;
      out = [...out].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0) * (asc ? 1 : -1));
    }
    if (limit !== null) out = out.slice(0, limit);
    if (single) {
      if (out.length > 1) return { data: null, error: { code: "PGRST116", message: "multiple rows" } };
      if (out.length === 0) {
        return single === "one" ? { data: null, error: { code: "PGRST116", message: "no rows" } } : { data: null, error: null };
      }
      return { data: project(out[0]), error: null };
    }
    return { data: out.map(project), error: null };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {
    select(cols?: string) {
      if (op === "select") {
        columns = !cols || cols.trim() === "*" ? null : cols.split(",").map((c) => c.trim());
      }
      return q;
    },
    insert(p: Row | Row[]) { op = "insert"; payload = p; return q; },
    update(p: Row) { op = "update"; payload = p; return q; },
    upsert(p: Row, opts?: { onConflict?: string }) {
      op = "upsert"; payload = p;
      onConflict = (opts?.onConflict ?? "id").split(",").map((c) => c.trim());
      return q;
    },
    eq(c: string, v: unknown) { filters.push((r) => r[c] === v); return q; },
    neq(c: string, v: unknown) { filters.push((r) => r[c] !== v); return q; },
    // PostgREST `or`: the subset the store uses ("col.neq.v" / "col.not.in.(a,b)").
    or(expr: string) {
      const parts = expr.match(/[^,(]+(?:\([^)]*\))?/g) ?? [];
      const tests = parts.map((p) => {
        const m = p.match(/^(\w+)\.(neq|not\.in)\.(.*)$/);
        if (!m) throw new Error(`fake or(): unsupported ${p}`);
        const [, col, opr, val] = m;
        if (opr === "neq") return (r: Row) => r[col] !== val;
        const set = val.replace(/^\(|\)$/g, "").split(",");
        return (r: Row) => !set.includes(String(r[col]));
      });
      filters.push((r) => tests.some((t) => t(r)));
      return q;
    },
    is(c: string, v: unknown) { filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return q; },
    in(c: string, vs: unknown[]) { filters.push((r) => vs.includes(r[c])); return q; },
    lt(c: string, v: string) { filters.push((r) => String(r[c]) < v); return q; },
    gt(c: string, v: string) { filters.push((r) => String(r[c]) > v); return q; },
    gte(c: string, v: string) { filters.push((r) => String(r[c]) >= v); return q; },
    order(col: string, opts?: { ascending?: boolean }) { ordering = { col, asc: opts?.ascending !== false }; return q; },
    limit(n: number) { limit = n; return q; },
    maybeSingle() { single = "maybe"; return q; },
    single() { single = "one"; return q; },
    then(ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) {
      return Promise.resolve().then(run).then(ok, err);
    },
  };
  return q;
}

const rpcFault = vi.hoisted(() => ({ saleError: null as { code: string; message: string } | null }));

const session = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  /** The organization the stubbed workspace chain resolves (owner role). */
  activeOrg: null as string | null,
}));

function fakeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: session.user }, error: null }) },
    from: (table: string) => fakeQuery(table),
    // The ONE allowlisted plans read (lib/marketing/plans.ts): the approved
    // figure the FN-7.15 pre-charge price check compares the Stripe price with.
    rpc: async (fn: string) => {
      if (fn === "public_plans_v1") {
        return { data: [{ slug: "free", name_lt: null, name_en: null, price_eur_monthly: 0 }, { slug: "business", name_lt: null, name_en: null, price_eur_monthly: 95 }], error: null };
      }
      // The sale-record function (20261214120000) on the OLD schema: PostgREST's
      // own answer for a function it does not know. A scenario may instead set
      // a genuine database error (the route must then answer 500 for a retry).
      if (fn === "record_billing_sale_v1") {
        if (rpcFault.saleError) return { data: null, error: rpcFault.saleError };
        return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } };
      }
      return { data: null, error: { message: `unexpected rpc ${fn}` } };
    },
  };
}

// OI-189: the plan row (public.plans via public_plans_v1) is active in these scenarios.
vi.mock("@/lib/billing/orderable-plans", () => ({
  readPaidPlanRowActive: vi.fn(async () => true),
  isPaidPlanOrderableNow: vi.fn(async () => true),
  readOrderablePaidPlanKeys: vi.fn(async () => ["company_pilot"]),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient()) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => fakeClient()) }));

vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyContext: vi.fn(async () =>
    session.activeOrg
      ? { kind: "ok", companyId: "company-of-" + session.activeOrg, organizationId: session.activeOrg, organizationName: "Org", role: "owner", isCreator: true }
      : { kind: "unavailable", reason: "personal-workspace", activeWorkspaceName: null },
  ),
}));

const funnel = vi.hoisted(() => ({ events: [] as string[] }));
vi.mock("@/lib/telemetry/server-funnel", () => ({
  emitServerFunnelEvent: vi.fn((name: string) => {
    funnel.events.push(name);
  }),
}));

// ─── The Stripe SDK edge: real class, network methods stubbed per instance ──
const stripeNet = vi.hoisted(() => ({
  checkoutCreate: [] as Array<{ params: Record<string, unknown>; options: Record<string, unknown> | undefined }>,
  customersCreate: [] as Array<{ params: Record<string, unknown>; options: Record<string, unknown> | undefined }>,
  pricesRetrieve: [] as string[],
  unexpected: [] as string[],
  sessionSeq: 0,
}));

vi.mock("stripe", async (importOriginal) => {
  const mod = (await importOriginal()) as { default: new (...a: unknown[]) => Record<string, unknown> };
  const Real = mod.default;
  const Wrapped = new Proxy(Real, {
    construct(target, args) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const s: any = Reflect.construct(target, args);
      s.checkout.sessions.create = async (params: Record<string, unknown>, options?: Record<string, unknown>) => {
        stripeNet.checkoutCreate.push({ params, options });
        const id = `cs_test_chain_${++stripeNet.sessionSeq}`;
        return { id, object: "checkout.session", url: `https://checkout.stripe.com/c/pay/${id}`, livemode: false };
      };
      s.customers.create = async (params: Record<string, unknown>, options?: Record<string, unknown>) => {
        stripeNet.customersCreate.push({ params, options });
        return { id: "cus_test_chain_owner", object: "customer", livemode: false };
      };
      s.customers.retrieve = async (id: string) => ({ id, livemode: false, tax_exempt: "none", address: null,
        metadata: stripeNet.customersCreate[stripeNet.customersCreate.length - 1]?.params.metadata });
      s.customers.listTaxIds = async () => ({ data: [], has_more: false });
      s.checkout.sessions.list = async () => ({ data: [], has_more: false });
      s.prices.retrieve = async (id: string) => {
        stripeNet.pricesRetrieve.push(id);
        return { id, object: "price", active: true, unit_amount: 9500, currency: "eur", recurring: { interval: "month", interval_count: 1 }, tax_behavior: "exclusive", livemode: false };
      };
      const refuse = (name: string) => async () => {
        stripeNet.unexpected.push(name);
        throw new Error(`unexpected Stripe network call: ${name}`);
      };
      // The link alone leaves the row incomplete, so the webhook asks Stripe;
      // here Stripe knows no such object yet and the next event decides.
      s.subscriptions.retrieve = async (id: string) => {
        if (id === "sub_on_personal_customer") {
          return { id, object: "subscription", status: "active", customer: "cus_personal", livemode: false, items: { data: [] } };
        }
        throw Object.assign(new Error("no such subscription"), { code: "resource_missing" });
      };
      s.subscriptions.list = refuse("subscriptions.list");
      s.billingPortal.sessions.create = refuse("billingPortal.sessions.create");
      return s;
    },
  });
  return { ...mod, default: Wrapped };
});

// ─── Imports (after every vi.mock) ───────────────────────────────────────────
import Stripe from "stripe";
import { env } from "@/lib/env";
import { resolveBillingConfig } from "@/lib/billing/config-core";
import { getBillingConfig, getBillingConfigFor, billingPilotActive } from "@/lib/billing/config";
import { STRIPE_PINNED_API_VERSION } from "@/lib/billing/providers/stripe-test";
import { eventModeMatches } from "@/lib/billing/webhook-core";
import { getEffectiveEntitlements } from "@/lib/billing/effective-entitlements";
import { entitlementAllows } from "@/lib/billing/entitlements-v1";
import { limitFor } from "@/lib/billing/entitlements";
import { getPlan, ORGANIZATION_PLAN_KEY, FREE_ORGANIZATION_PLAN_KEY } from "@/lib/billing/plans";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { POST as checkoutPOST } from "@/app/api/billing/test-checkout/route";
import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";
import { POST as webhookPOST } from "@/app/api/billing/webhook/route";

// The real SDK signs with the SAME secret the env carries — exactly how Stripe
// signs a delivery to the endpoint.
const signer = new Stripe(ids.SECRET, { apiVersion: STRIPE_PINNED_API_VERSION });

function signedDelivery(event: Record<string, unknown>, secret: string = ids.WHSEC): Request {
  const body = JSON.stringify(event);
  const header = signer.webhooks.generateTestHeaderString({ payload: body, secret });
  return new Request("http://localhost/api/billing/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": header },
    body,
  });
}

function postCheckout(planKey: string): Promise<Response> {
  return checkoutPOST(new Request("http://localhost/api/billing/test-checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ planKey, acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true }),
  }));
}

function signIn(orgId: string | null): void {
  session.user = { id: ids.OWNER, email: "owner@pilot.test" };
  session.activeOrg = orgId;
}

// Seed: the owner (legacy `company` role row, not an admin) and a LIVE-mode
// subscription row for the second pilot organization.
db.tables.profiles.push({ id: ids.OWNER, active_role: "company" });
db.tables.profile_roles.push({ profile_id: ids.OWNER, role: "company" });
db.tables.billing_subscriptions.push({
  id: "seed-live-row", owner_id: ids.OWNER, plan_key: ORGANIZATION_PLAN_KEY, provider: "stripe",
  provider_subscription_id: "sub_live_mode_seed", provider_customer_id: "cus_live_seed",
  status: "active", test_mode: false, organization_id: ids.PILOT_ORG_LIVE_ROW,
  origin_organization_id: ids.PILOT_ORG_LIVE_ROW, cancel_at_period_end: false,
  updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
});

const testRows = (table: string) => db.tables[table].filter((r) => r.test_mode === true);
/** Stripe deliveries only, without the recovery audit rows. */
const webhookEvents = () => db.tables.payment_webhook_events.filter((e) => e.event_type !== "reconcile.subscription");
const ourSubs = () => db.tables.billing_subscriptions.filter((r) => r.organization_id === ids.PILOT_ORG);

// Captured across the ordered steps below.
const chain = {
  sessionId: "",
  checkoutParams: {} as Record<string, unknown>,
  subscriptionId: "sub_test_chain_1",
  customerId: "",
  sessionEvent: {} as Record<string, unknown>,
  subscriptionEvent: {} as Record<string, unknown>,
};

describe("test-mode chain: config → checkout → signed webhook → entitlement (offline, real modules)", () => {
  it("1. config: the real resolver yields stripe_test for test-shaped input, and the env-fed wrapper agrees", () => {
    const direct = resolveBillingConfig({
      paymentsEnabled: "true", provider: "stripe", mode: "test",
      secretKey: ids.SECRET, webhookSecret: ids.WHSEC, publishableKey: "pk_test_offline_chain_proof",
    });
    expect(direct).toMatchObject({ state: "stripe_test", paymentsEnabled: true, testMode: true, mode: "test", reason: "ok" });

    // The server wrapper over the parsed env (lib/env.ts) — no mock in between.
    expect(getBillingConfig()).toMatchObject({ state: "stripe_test", testMode: true, reason: "ok" });
    // Pilot gate (b67aae7): only the listed organizations see the adapter.
    expect(billingPilotActive()).toBe(true);
    expect(getBillingConfigFor(ids.PILOT_ORG)).toMatchObject({ state: "stripe_test", testMode: true });
    expect(getBillingConfigFor(ids.PILOT_ORG.toUpperCase())).toMatchObject({ state: "stripe_test" });
    expect(getBillingConfigFor(ids.NON_PILOT_ORG)).toMatchObject({ state: "disabled", paymentsEnabled: false, reason: "not_in_pilot" });
    expect(getBillingConfigFor(null)).toMatchObject({ state: "disabled", reason: "not_in_pilot" });
  });

  it("before payment the pilot organization is on the FREE plan, enforced (1 open need)", async () => {
    signIn(ids.PILOT_ORG);
    const ctx = await getEffectiveEntitlements();
    expect(ctx).toMatchObject({ effectivePlanKey: FREE_ORGANIZATION_PLAN_KEY, source: "free", enforced: true, active: false });
    expect(limitFor(getPlan(ctx.effectivePlanKey)!, "company_create_needs")).toBe(1);
  });

  it("a NON-pilot organization's owner is refused checkout: no Stripe call, no operation row", async () => {
    signIn(ids.NON_PILOT_ORG);
    const res = await postCheckout(ORGANIZATION_PLAN_KEY);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, reason: "payments_disabled", testMode: false });
    expect(stripeNet.checkoutCreate).toHaveLength(0);
    expect(stripeNet.customersCreate).toHaveLength(0);
    expect(db.tables.billing_checkout_operations).toHaveLength(0);

    // …and its entitlements are not enforced by billing at all (pilot off for it).
    const ctx = await getEffectiveEntitlements();
    expect(ctx).toMatchObject({ enforced: false, source: "billing_disabled", active: false });
  });

  it("2. checkout: the pilot organization's OWNER gets a test session at the SERVER price, and an operation row is opened", async () => {
    signIn(ids.PILOT_ORG);
    const res = await postCheckout(ORGANIZATION_PLAN_KEY);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, testMode: true, reused: false, trialDays: 14 });
    expect(body.url).toMatch(/^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_chain_/);

    // Exactly one SDK network call for the session, at the env price slot.
    expect(stripeNet.checkoutCreate).toHaveLength(1);
    const { params, options } = stripeNet.checkoutCreate[0];
    chain.checkoutParams = params;
    expect(params.mode).toBe("subscription");
    expect(params.line_items).toEqual([{ price: ids.PRICE, quantity: 1 }]);
    expect(params.client_reference_id).toBe(ids.OWNER);
    const meta = params.metadata as Record<string, string>;
    expect(meta).toMatchObject({
      plan_key: ORGANIZATION_PLAN_KEY, canonical_plan_key: ORGANIZATION_PLAN_KEY,
      owner_id: ids.OWNER, organization_id: ids.PILOT_ORG, environment: "test", test_mode: "true",
    });
    const subData = params.subscription_data as Record<string, unknown>;
    expect(subData.metadata).toEqual(meta);
    expect(subData.trial_period_days).toBe(14); // first subscription of this org
    // FN-7.15: the pre-charge price check reads the billing price, then the trial text reads it again.
    expect(stripeNet.pricesRetrieve).toEqual([ids.PRICE, ids.PRICE]);

    // The ORGANIZATION's TEST customer was created once and persisted in test mode.
    expect(stripeNet.customersCreate).toHaveLength(1);
    expect(params.customer).toBe("cus_test_chain_owner");
    expect(params.tax_id_collection).toEqual({ enabled: false });
    expect(meta).toMatchObject({ org_tax_policy: "1", org_tax_treatment: "taxable", billing_operation_id: body.operationId });
    expect(db.tables.billing_customers).toEqual([
      expect.objectContaining({ owner_id: null, subject_type: "organization", organization_id: ids.PILOT_ORG, provider: "stripe", provider_customer_id: "cus_test_chain_owner", test_mode: true }),
    ]);
    chain.customerId = "cus_test_chain_owner";

    // The billing_checkout_operations row: opened for the org scope, at the
    // server price, in test mode; its key IS the Stripe idempotency key, and
    // the session was attached to it.
    expect(db.tables.billing_checkout_operations).toHaveLength(1);
    const op = db.tables.billing_checkout_operations[0];
    expect(op).toMatchObject({
      id: body.operationId, owner_id: ids.OWNER, organization_id: ids.PILOT_ORG,
      scope_key: `organization:${ids.PILOT_ORG}`, plan_key: ORGANIZATION_PLAN_KEY,
      provider_price_id: ids.PRICE, status: "open", test_mode: true, source: "web",
    });
    expect(options).toEqual({ idempotencyKey: op.idempotency_key });
    expect(params.expires_at).toBe(Math.floor(Date.parse(String(op.expires_at)) / 1000));
    // OI-188: the Paid Services Terms acceptance + business-buyer confirmation
    // was stored for this organization and user, tied to the operation.
    expect(db.tables.billing_paid_terms_acceptances).toEqual([
      expect.objectContaining({
        subject_type: "organization", buyer_type: "business", withdrawal_acknowledged_at: null,
        organization_id: ids.PILOT_ORG, user_id: ids.OWNER, plan_key: ORGANIZATION_PLAN_KEY,
        terms_version: PAID_SERVICES_TERMS.version, terms_document_sha256: PAID_SERVICES_TERMS.documentSha256,
        business_buyer_confirmed: true, test_mode: true, checkout_operation_id: op.id,
      }),
    ]);
    chain.sessionId = String(op.provider_session_id);
    expect(chain.sessionId).toMatch(/^cs_test_chain_/);
    expect(funnel.events).toContain(FUNNEL_EVENTS.checkoutStarted);
  });

  it("3. webhook: real-SDK-signed checkout.session.completed + customer.subscription.created are verified and applied", async () => {
    const created = Math.floor(Date.now() / 1000);
    const subMeta = (chain.checkoutParams.subscription_data as Record<string, unknown>).metadata;
    chain.sessionEvent = {
      id: "evt_test_chain_session", object: "event", type: "checkout.session.completed",
      api_version: STRIPE_PINNED_API_VERSION, created, livemode: false,
      data: {
        object: {
          id: chain.sessionId, object: "checkout.session", mode: "subscription", livemode: false,
          status: "complete", payment_status: "no_payment_required",
          client_reference_id: chain.checkoutParams.client_reference_id,
          customer: chain.customerId, subscription: chain.subscriptionId,
          metadata: chain.checkoutParams.metadata,
        },
      },
    };
    chain.subscriptionEvent = {
      id: "evt_test_chain_sub_created", object: "event", type: "customer.subscription.created",
      api_version: STRIPE_PINNED_API_VERSION, created: created + 1, livemode: false,
      data: {
        object: {
          id: chain.subscriptionId, object: "subscription", livemode: false,
          customer: chain.customerId, status: "trialing", cancel_at_period_end: false,
          trial_end: created + 14 * 86400,
          metadata: subMeta,
          items: {
            data: [{
              id: "si_test_chain", price: { id: ids.PRICE, unit_amount: 9500, currency: "eur" },
              current_period_start: created, current_period_end: created + 14 * 86400,
            }],
          },
        },
      },
    };

    const r1 = await webhookPOST(signedDelivery(chain.sessionEvent));
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({ ok: true, processed: true, result: "ok" });
    const r2 = await webhookPOST(signedDelivery(chain.subscriptionEvent));
    expect(r2.status).toBe(200);
    expect(await r2.json()).toMatchObject({ ok: true, processed: true, result: "ok" });

    // payment_webhook_events: both recorded, test mode, processed.
    expect(webhookEvents().map((e) => [e.event_id, e.event_type, e.test_mode, e.processed])).toEqual([
      ["evt_test_chain_session", "checkout.session.completed", true, true],
      ["evt_test_chain_sub_created", "customer.subscription.created", true, true],
    ]);

    // billing_subscriptions: ONE row, bound to the pilot organization, test mode.
    expect(ourSubs()).toHaveLength(1);
    expect(ourSubs()[0]).toMatchObject({
      owner_id: ids.OWNER, plan_key: ORGANIZATION_PLAN_KEY, provider: "stripe",
      provider_subscription_id: chain.subscriptionId, provider_customer_id: chain.customerId,
      organization_id: ids.PILOT_ORG, origin_organization_id: ids.PILOT_ORG,
      status: "trialing", test_mode: true, provider_price_id: ids.PRICE,
      unit_amount_cents: 9500, currency: "eur", last_event_id: "evt_test_chain_sub_created",
    });
    // billing_customers is unchanged by the webhook (still the one test customer).
    expect(testRows("billing_customers")).toHaveLength(1);
    // The checkout operation is closed by the session event.
    expect(db.tables.billing_checkout_operations[0]).toMatchObject({
      status: "completed", provider_subscription_id: chain.subscriptionId,
    });
  });

  it("4. entitlement: the pilot organization now resolves the PAID plan in test mode (subscription source, unmetered needs)", async () => {
    signIn(ids.PILOT_ORG);
    const ctx = await getEffectiveEntitlements();
    expect(ctx).toMatchObject({
      effectivePlanKey: ORGANIZATION_PLAN_KEY, source: "subscription", subscriptionStatus: "trialing",
      active: true, grace: false, enforced: true, profileId: ids.OWNER,
    });
    expect(entitlementAllows(ctx, "company_create_needs")).toBe(true);
    expect(entitlementAllows(ctx, "booking_pipeline")).toBe(true);
    // The paid plan's boundary: no numeric ceiling (free was 1).
    expect(limitFor(getPlan(ctx.effectivePlanKey)!, "company_create_needs")).toBeNull();
  });

  it("4b. test_mode=true rows only: a pilot organization holding only a LIVE-mode row stays FREE", async () => {
    signIn(ids.PILOT_ORG_LIVE_ROW);
    const ctx = await getEffectiveEntitlements();
    expect(ctx).toMatchObject({ effectivePlanKey: FREE_ORGANIZATION_PLAN_KEY, source: "free", enforced: true, active: false });
    expect(limitFor(getPlan(ctx.effectivePlanKey)!, "company_create_needs")).toBe(1);
  });

  it("4c. a LIVE-mode event, correctly signed, is refused (eventModeMatches) and writes nothing", async () => {
    const before = {
      events: db.tables.payment_webhook_events.length,
      subs: db.tables.billing_subscriptions.length,
    };
    const liveEvent = {
      ...chain.subscriptionEvent,
      id: "evt_live_mode_chain", livemode: true,
      data: { object: { ...(chain.subscriptionEvent.data as { object: Row }).object, id: "sub_live_chain", livemode: true, status: "active" } },
    };
    expect(eventModeMatches(getBillingConfig().state, { testMode: false })).toBe(false);
    const res = await webhookPOST(signedDelivery(liveEvent));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, reason: "live_event_rejected" });
    expect(db.tables.payment_webhook_events).toHaveLength(before.events);
    expect(db.tables.billing_subscriptions).toHaveLength(before.subs);

    // And a delivery signed with any other secret never reaches business logic.
    const forged = await webhookPOST(signedDelivery({ ...chain.subscriptionEvent, id: "evt_forged" }, "whsec_not_ours"));
    expect(forged.status).toBe(400);
    expect(await forged.json()).toMatchObject({ ok: false, reason: "invalid_signature" });
    expect(db.tables.payment_webhook_events).toHaveLength(before.events);
  });

  it("5. replay: the same signed events again are acknowledged as duplicates — no second subscription row", async () => {
    const rs = await webhookPOST(signedDelivery(chain.subscriptionEvent));
    expect(rs.status).toBe(200);
    expect(await rs.json()).toMatchObject({ ok: true, duplicate: true });
    const rc = await webhookPOST(signedDelivery(chain.sessionEvent));
    expect(rc.status).toBe(200);
    expect(await rc.json()).toMatchObject({ ok: true, duplicate: true });

    expect(ourSubs()).toHaveLength(1);
    expect(testRows("billing_subscriptions")).toHaveLength(1);
    expect(webhookEvents()).toHaveLength(2);
    expect(ourSubs()[0]).toMatchObject({ status: "trialing", last_event_id: "evt_test_chain_sub_created" });

    // Entitlement is unchanged by the replay.
    signIn(ids.PILOT_ORG);
    const ctx = await getEffectiveEntitlements();
    expect(ctx).toMatchObject({ effectivePlanKey: ORGANIZATION_PLAN_KEY, source: "subscription", active: true });
  });

  it("the chain touched only the modelled tables and made no unexpected Stripe network call", () => {
    expect(db.unknownTables).toEqual([]);
    expect(stripeNet.unexpected).toEqual([]);
    expect(stripeNet.checkoutCreate).toHaveLength(1);
    expect(stripeNet.customersCreate).toHaveLength(1);
  });
});

// A START sold on #4048 sits on the PAYER's own Stripe customer. After this
// change, with 20261209210000 applied or not, it must simply go on.
describe("a live subscription on a personal customer, sold before the switch", () => {
  const ORG = ids.PILOT_ORG_LIVE_ROW;
  const SUB = "sub_on_personal_customer";
  const sold = () => db.tables.billing_subscriptions.find((r) => r.id === "seed-live-row")!;
  const now = Math.floor(Date.now() / 1000);
  const event = (id: string, type: string, created: number, object: Row) =>
    signedDelivery({ id, object: "event", type, api_version: STRIPE_PINNED_API_VERSION, created, livemode: false, data: { object } });
  const subscription = (over: Row) => ({
    id: SUB, object: "subscription", livemode: false, customer: "cus_personal", status: "active", cancel_at_period_end: false,
    metadata: { plan_key: ORGANIZATION_PLAN_KEY, canonical_plan_key: ORGANIZATION_PLAN_KEY, owner_id: ids.OWNER, organization_id: ORG },
    items: { data: [{ id: "si_p", price: { id: ids.PRICE, unit_amount: 9900, currency: "eur" }, current_period_start: now, current_period_end: now + 60 * 86400 }] },
    ...over,
  });

  it("continues: the organization keeps its paid plan, a second checkout is refused before any Stripe session", async () => {
    Object.assign(sold(), { test_mode: true, provider_customer_id: "cus_personal", provider_subscription_id: SUB, current_period_end: new Date(Date.now() + 30 * 86400_000).toISOString() });
    signIn(ORG);
    expect(await getEffectiveEntitlements()).toMatchObject({ effectivePlanKey: ORGANIZATION_PLAN_KEY, source: "subscription", active: true });
    const before = [stripeNet.checkoutCreate.length, stripeNet.customersCreate.length];
    const res = await postCheckout(ORGANIZATION_PLAN_KEY);
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("subscription_exists");
    expect([stripeNet.checkoutCreate.length, stripeNet.customersCreate.length]).toEqual(before);
  });

  it("renews: the paid invoice lands although the sale record table does not exist yet", async () => {
    expect(db.tables.billing_sale_records).toBeUndefined();
    const paid = await webhookPOST(event("evt_renewal", "invoice.paid", now + 10, {
      id: "in_renewal", object: "invoice", livemode: false, customer: "cus_personal", amount_paid: 9900, currency: "eur", billing_reason: "subscription_cycle", total: 9900, total_taxes: [],
      customer_address: { country: "LT" },
      parent: { subscription_details: { subscription: SUB, metadata: { plan_key: ORGANIZATION_PLAN_KEY, owner_id: ids.OWNER, organization_id: ORG } } },
    }));
    expect(paid.status).toBe(200);
    expect((await webhookPOST(event("evt_period", "customer.subscription.updated", now + 11, subscription({})))).status).toBe(200);
    expect(sold()).toMatchObject({ status: "active", provider_customer_id: "cus_personal", organization_id: ORG, last_payment_status: "succeeded" });
  });

  it("a GENUINE store error on the sale record: 500, the event stays open for Stripe's retry", async () => {
    rpcFault.saleError = { code: "08006", message: "connection failure" };
    try {
      const res = await webhookPOST(event("evt_renewal_err", "invoice.paid", now + 12, {
        id: "in_renewal_err", object: "invoice", livemode: false, customer: "cus_personal", amount_paid: 9900, currency: "eur", billing_reason: "subscription_cycle", total: 9900, total_taxes: [],
        customer_address: { country: "LT" },
        parent: { subscription_details: { subscription: SUB, metadata: { plan_key: ORGANIZATION_PLAN_KEY, owner_id: ids.OWNER, organization_id: ORG } } },
      }));
      expect(res.status).toBe(500);
      expect((await res.json()).reason).toBe("sale_record_not_stored");
    } finally {
      rpcFault.saleError = null;
    }
  });

  it("upgrades and cancels in place, still on the same customer", async () => {
    const business = { plan_key: "company_business", canonical_plan_key: "company_business", owner_id: ids.OWNER, organization_id: ORG };
    expect((await webhookPOST(event("evt_up", "customer.subscription.updated", now + 20, subscription({ metadata: business })))).status).toBe(200);
    expect(sold()).toMatchObject({ plan_key: "company_business", provider_subscription_id: SUB, provider_customer_id: "cus_personal" });
    expect((await webhookPOST(event("evt_end", "customer.subscription.updated", now + 30, subscription({ metadata: business, cancel_at_period_end: true })))).status).toBe(200);
    expect(sold()).toMatchObject({ status: "active", cancel_at_period_end: true });
    expect((await webhookPOST(event("evt_gone", "customer.subscription.deleted", now + 40, subscription({ metadata: business, status: "canceled" })))).status).toBe(200);
    expect(sold().status).toBe("cancelled");
    expect(db.tables.billing_subscriptions.filter((r) => r.provider_subscription_id === SUB)).toHaveLength(1);
  });
});

it("a first START order without a trial needs verified payment and an active TEST subscription, scoped to its organization", async () => {
  // A fresh run using the real order, subscription, invoice and entitlement path.
  const snapshot = { ...db.tables };
  const enabled = env.BILLING_TRIAL_ENABLED;
  try {
    env.BILLING_TRIAL_ENABLED = "false";
    for (const table of Object.keys(snapshot)) {
      if (table.startsWith("billing_") || table === "payment_webhook_events") db.tables[table] = [];
    }
    signIn(ids.PILOT_ORG);
    expect(await getEffectiveEntitlements()).toMatchObject({ active: false, effectivePlanKey: FREE_ORGANIZATION_PLAN_KEY });
    const purchases = stripeNet.checkoutCreate.length;
    const response = await checkoutPOST(new Request("http://localhost/api/billing/test-checkout", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        planKey: ORGANIZATION_PLAN_KEY, requireTestMode: true,
        acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true,
      }),
    }));
    expect(await response.json()).toMatchObject({ ok: true, trialDays: null, testMode: true, reused: false });
    expect(stripeNet.checkoutCreate).toHaveLength(purchases + 1);
    const params = stripeNet.checkoutCreate[purchases]!.params;
    const subData = params.subscription_data as Record<string, unknown>;
    expect(subData.trial_period_days).toBeUndefined();
    expect(params.line_items).toEqual([{ price: ids.PRICE, quantity: 1 }]);
    expect(params.automatic_tax).toEqual({ enabled: true });
    const operation = db.tables.billing_checkout_operations[0];
    const now = Math.floor(Date.now() / 1000);
    const sub = "sub_paid_first";
    const dispatch = (id: string, type: string, offset: number, object: Row) =>
      webhookPOST(signedDelivery({ id, object: "event", type, api_version: STRIPE_PINNED_API_VERSION,
        created: now + offset, livemode: false, data: { object } }));
    const customer = params.customer;
    const accepted = await dispatch("evt_paid_first_checkout", "checkout.session.completed", 0, {
      id: operation.provider_session_id, object: "checkout.session", livemode: false, mode: "subscription",
      status: "complete", payment_status: "paid", customer, subscription: sub,
      client_reference_id: params.client_reference_id, metadata: params.metadata,
    });
    expect(accepted.status).toBe(200);
    expect(await getEffectiveEntitlements()).toMatchObject({ active: false, effectivePlanKey: FREE_ORGANIZATION_PLAN_KEY });
    const subscription = {
      id: sub, object: "subscription", livemode: false, customer, status: "active", cancel_at_period_end: false,
      metadata: subData.metadata, items: { data: [{ id: "si_new_order", price: {
        id: ids.PRICE, currency: "eur", unit_amount: 9500,
      }, current_period_start: now, current_period_end: now + 31 * 86400 }] },
    };
    expect((await dispatch("evt_paid_first_active", "customer.subscription.created", 1, subscription)).status).toBe(200);
    const paid = () => dispatch("evt_paid_first_invoice", "invoice.paid", 2, {
      id: "in_paid_first", object: "invoice", livemode: false, customer,
      amount_paid: 11495, total: 11495, subtotal: 9500, currency: "eur",
      billing_reason: "subscription_create", customer_address: { country: "LT" },
      total_taxes: [{ amount: 1995, tax_behavior: "exclusive", taxable_amount: 9500 }],
      parent: { subscription_details: { subscription: sub, metadata: subData.metadata } },
    });
    expect((await paid()).status).toBe(200);
    expect(await (await paid()).json()).toMatchObject({ duplicate: true });
    expect(ourSubs()).toHaveLength(1);
    expect(ourSubs()[0]).toMatchObject({ plan_key: ORGANIZATION_PLAN_KEY, provider_subscription_id: sub,
      test_mode: true, status: "active", last_payment_status: "succeeded", unit_amount_cents: 9500 });
    const ctx = await getEffectiveEntitlements();
    expect(ctx).toMatchObject({ effectivePlanKey: ORGANIZATION_PLAN_KEY, source: "subscription",
      subscriptionStatus: "active", active: true, grace: false });
    expect(entitlementAllows(ctx, "company_create_needs")).toBe(true);
    expect(entitlementAllows(ctx, "booking_pipeline")).toBe(true);
    signIn(ids.PILOT_ORG_LIVE_ROW);
    expect(await getEffectiveEntitlements()).toMatchObject({ effectivePlanKey: FREE_ORGANIZATION_PLAN_KEY, active: false });
    expect(stripeNet.unexpected).toEqual([]);
  } finally {
    Object.assign(db.tables, snapshot);
    env.BILLING_TRIAL_ENABLED = enabled;
    signIn(null);
  }
});
