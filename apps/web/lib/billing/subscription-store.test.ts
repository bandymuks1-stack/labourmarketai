/**
 * Subscription store — retryable idempotency + re-subscribe collision fix.
 *
 * Proves, against a scripted fake of the service-role client:
 *  1. recordWebhookEvent splits duplicates by processed state
 *     (duplicate-processed → skip; duplicate-unprocessed → reprocessable) and
 *     surfaces an unreadable idempotency store as "error", never as a
 *     silent success.
 *  2. markWebhookProcessed closes the record (processed=true, error cleared);
 *     markWebhookFailed keeps it OPEN (processed=false) so a Stripe retry is
 *     reprocessed instead of skipped forever.
 *  3. upsertSubscription falls back on a 23505 from the
 *     (owner_id, plan_key, provider) unique key ONLY when the held row no
 *     longer bills (re-subscribe after cancel/expiry, or a manual_<uuid>
 *     pilot override) — that row is updated IN PLACE with the new provider
 *     subscription, so the paying user never loses the write. A held row
 *     tracking a DIFFERENT live subscription is NEVER replaced (that would
 *     orphan a paid subscription): the store refuses with
 *     "conflict-live-subscription" and the event stays unprocessed.
 *  4. applyInvoicePayment is a no-op-safe repeated write (invoice.paid +
 *     invoice.payment_succeeded pairs are harmless).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import {
  readOrganizationBillingLinks,
  readOrganizationPlanChangeRows,
  recordWebhookEvent,
  markWebhookProcessed,
  markWebhookFailed,
  upsertSubscription,
  applyInvoicePayment,
} from "./subscription-store";
import type { SubscriptionUpsert } from "./webhook-core";

// ─── scripted fake supabase admin client ────────────────────────────────────

interface Call {
  table: string;
  op: "insert" | "update" | "upsert" | "select";
  args: unknown[];
  filters: Array<[string, unknown]>;
}

type Outcome = { data?: unknown; count?: number | null; error?: { code?: string; message?: string } | null };
type Handler = (call: Call) => Outcome;

function installFakeAdmin(handler: Handler): Call[] {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const make = (op: Call["op"], args: unknown[]) => {
        const call: Call = { table, op, args, filters: [] };
        calls.push(call);
        const finish = () => {
          const out = handler(call);
          return { data: out.data ?? null, error: out.error ?? null, count: out.count ?? null };
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const builder: any = {
          eq(col: string, val: unknown) {
            call.filters.push([col, val]);
            return builder;
          },
          // M-P0-7 subject scoping filters (`.is("origin_organization_id", null)`)
          is(col: string, val: unknown) {
            call.filters.push([col, val]);
            return builder;
          },
          order: () => builder,
          range(from: number, to: number) { call.filters.push(["range", [from, to]]); return builder; },
          in(col: string, values: string[]) { call.filters.push([col, values]); return builder; },
          like(col: string, pattern: string) { call.filters.push([col, pattern]); return builder; },
          or(expr: string) {
            call.filters.push(["or", expr]);
            return builder;
          },
          limit: (count: number) => {
            call.filters.push(["limit", count]);
            return builder;
          },
          maybeSingle: () => Promise.resolve(finish()),
          then(onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) {
            return Promise.resolve(finish()).then(onOk, onErr);
          },
        };
        return builder;
      };
      return {
        insert: (...args: unknown[]) => make("insert", args),
        update: (...args: unknown[]) => make("update", args),
        upsert: (...args: unknown[]) => make("upsert", args),
        select: (...args: unknown[]) => make("select", args),
      };
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(
    client as unknown as ReturnType<typeof createAdminClient>,
  );
  return calls;
}

describe("organization plan change read", () => {
  const row = { plan_key: "company_pilot", status: "active", provider_subscription_id: "sub_current" };
  it("reads one provider, organization and mode with the exact total and no payer identity", async () => {
    const calls = installFakeAdmin(() => ({ data: [row], count: 1 }));
    expect(await readOrganizationPlanChangeRows("org-1", true)).toEqual([row]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      table: "billing_subscriptions", op: "select",
      args: ["id, plan_key, status, provider_subscription_id, provider_customer_id, current_period_end", { count: "exact" }],
      filters: [["provider", "stripe"], ["organization_id", "org-1"], ["test_mode", true]],
    });
  });
  it.each([false, true])("reads past 1,000 closed rows and retains every open obligation (second = %s)", async (second) => {
    const history = Array.from({ length: 1_000 }, (_, i) => ({
      ...row, id: String(i), status: "cancelled", provider_subscription_id: `sub_closed_${i}`,
    }));
    const live = [{ ...row, id: "current" }];
    if (second) live.push({ ...row, status: "unpaid", id: "other", provider_subscription_id: "sub_other" });
    const all = [...history, ...live];
    installFakeAdmin((call) => {
      const filters = Object.fromEntries(call.filters);
      if (filters.status) {
        expect(filters.provider_subscription_id).toBe("sub\\_%");
        return { data: live, count: live.length };
      }
      const [from, to] = (filters.range ?? [0, 999]) as number[];
      return { data: all.slice(from, to + 1), count: all.length };
    });
    const rows = await readOrganizationPlanChangeRows("org-1", false);
    expect(rows?.filter((item) => item.status !== "cancelled")).toEqual(live);
  });
  it.each(["changed count", "repeated row", "failed page", "new obligation", "changed tier"])(
    "refuses inconsistent evidence during pagination (%s)", async (change) => {
      const current = { ...row, id: "current" };
      const closed = { ...row, id: "closed", status: "cancelled" };
      installFakeAdmin((call) => {
        const filters = Object.fromEntries(call.filters);
        if (filters.status) {
          return { data: [{ ...current, plan_key: change === "changed tier" ? "company_business" : row.plan_key }],
            count: change === "new obligation" ? 2 : 1 };
        }
        if (!filters.range) return { data: [closed], count: 2 };
        if (change === "failed page") return { error: { code: "XX000" } };
        return { data: [change === "repeated row" ? closed : current], count: change === "changed count" ? 3 : 2 };
      });
      expect(await readOrganizationPlanChangeRows("org-1", false)).toBeNull();
    },
  );
  it.each([2, null])("refuses a partial or uncounted read (%s)", async (count) => {
    installFakeAdmin(() => ({ data: [row], count }));
    expect(await readOrganizationPlanChangeRows("org-1", false)).toBeNull();
  });
});

const EVENT = {
  eventId: "evt_1",
  eventType: "invoice.paid",
  testMode: true,
  payload: { id: "evt_1", type: "invoice.paid" },
};

const SUB: SubscriptionUpsert = {
  providerSubscriptionId: "sub_new",
  providerCustomerId: "cus_1",
  ownerId: "owner_1",
  planKey: "company_pilot",
  organizationId: null,
  status: "active",
  currentPeriodStart: "2026-08-01T00:00:00.000Z",
  currentPeriodEnd: "2026-09-01T00:00:00.000Z",
  cancelAtPeriodEnd: false,
  testMode: true,
};

beforeEach(() => vi.clearAllMocks());

// ─── 1. recordWebhookEvent duplicate semantics ──────────────────────────────

describe("recordWebhookEvent — retry-safe idempotency record", () => {
  it("fresh event → ok", async () => {
    installFakeAdmin(() => ({}));
    expect(await recordWebhookEvent(EVENT)).toBe("ok");
  });

  it("tables absent → needs-migration", async () => {
    installFakeAdmin(() => ({ error: { code: "42P01" } }));
    expect(await recordWebhookEvent(EVENT)).toBe("needs-migration");
  });

  it("duplicate of a PROCESSED event → duplicate-processed (safe to skip)", async () => {
    installFakeAdmin((call) =>
      call.op === "insert"
        ? { error: { code: "23505" } }
        : { data: { processed: true } },
    );
    expect(await recordWebhookEvent(EVENT)).toBe("duplicate-processed");
  });

  it("duplicate of an UNPROCESSED event → duplicate-unprocessed (must reprocess)", async () => {
    const calls = installFakeAdmin((call) =>
      call.op === "insert"
        ? { error: { code: "23505" } }
        : { data: { processed: false } },
    );
    expect(await recordWebhookEvent(EVENT)).toBe("duplicate-unprocessed");
    const sel = calls.find((c) => c.op === "select")!;
    expect(sel.table).toBe("payment_webhook_events");
    expect(sel.filters).toContainEqual(["event_id", "evt_1"]);
    expect(sel.filters).toContainEqual(["provider", "stripe"]);
  });

  it("duplicate whose processed state cannot be read → error (never silent)", async () => {
    installFakeAdmin((call) =>
      call.op === "insert"
        ? { error: { code: "23505" } }
        : { error: { code: "XX000" } },
    );
    expect(await recordWebhookEvent(EVENT)).toBe("error");
  });

  it("any other insert failure → error (route must answer non-2xx)", async () => {
    const calls = installFakeAdmin(() => ({ error: { code: "XX000" } }));
    expect(await recordWebhookEvent(EVENT)).toBe("error");
    expect(calls.filter((c) => c.op === "select")).toHaveLength(0);
  });
});

// ─── 2. processed vs failed marks ───────────────────────────────────────────

describe("markWebhookProcessed / markWebhookFailed", () => {
  it("processed closes the record: processed=true, error cleared", async () => {
    const calls = installFakeAdmin(() => ({}));
    await markWebhookProcessed("evt_1");
    const upd = calls[0];
    expect(upd.op).toBe("update");
    const patch = upd.args[0] as Record<string, unknown>;
    expect(patch.processed).toBe(true);
    expect(patch.error).toBeNull();
    expect(typeof patch.processed_at).toBe("string");
  });

  it("failed keeps the record OPEN: processed stays false (retryable)", async () => {
    const calls = installFakeAdmin(() => ({}));
    await markWebhookFailed("evt_1", "boom");
    const upd = calls[0];
    expect(upd.op).toBe("update");
    const patch = upd.args[0] as Record<string, unknown>;
    expect(patch.processed).toBe(false);
    expect(patch.error).toBe("boom");
  });
});

// ─── 3. upsertSubscription re-subscribe / pilot-override collision ──────────

describe("upsertSubscription — (owner, plan, provider) collision fallback", () => {
  it("no collision → plain upsert, no fallback update", async () => {
    const calls = installFakeAdmin(() => ({}));
    expect(await upsertSubscription(SUB)).toBe("ok");
    expect(calls.map((c) => c.op)).toEqual(["select", "upsert"]);
  });

  // The 23505 path issues a SECOND select (the held owner+plan row); the two
  // selects are told apart by their filters.
  const isHeldRowSelect = (call: Call) =>
    call.op === "select" && call.filters.some(([col]) => col === "owner_id");

  it("23505 (re-subscribe after cancel) → updates the existing owner+plan row with the NEW subscription id", async () => {
    const calls = installFakeAdmin((call) => {
      if (call.op === "upsert") return { error: { code: "23505" } };
      if (isHeldRowSelect(call))
        return { data: { provider_subscription_id: "sub_old", status: "cancelled" } };
      return {};
    });
    expect(await upsertSubscription(SUB)).toBe("ok");
    const upd = calls.find((c) => c.op === "update")!;
    expect(upd.table).toBe("billing_subscriptions");
    // Row identified by the colliding unique key…
    expect(upd.filters).toContainEqual(["provider", "stripe"]);
    expect(upd.filters).toContainEqual(["owner_id", "owner_1"]);
    expect(upd.filters).toContainEqual(["plan_key", "company_pilot"]);
    // …and the provider subscription id is REPLACED along with state.
    const patch = upd.args[0] as Record<string, unknown>;
    expect(patch.provider_subscription_id).toBe("sub_new");
    expect(patch.status).toBe("active");
    expect(patch.current_period_end).toBe(SUB.currentPeriodEnd);
    // owner/plan/provider are the row's identity — never rewritten.
    expect(patch.owner_id).toBeUndefined();
    expect(patch.plan_key).toBeUndefined();
  });

  it("23505: the colliding-row lookup applies the unique index's predicate IN THE QUERY, before its limit", async () => {
    // Review of #4053: ended one-time rows are outside the personal index; a
    // JS filter after the limit could let 20 of them hide the colliding row.
    const calls = installFakeAdmin((call) => {
      if (call.op === "upsert") return { error: { code: "23505" } };
      if (isHeldRowSelect(call)) return { data: [{ id: "row-live", provider_subscription_id: "sub_old", status: "cancelled" }] };
      return {};
    });
    expect(await upsertSubscription(SUB)).toBe("ok");
    const held = calls.find(isHeldRowSelect)!;
    const or = held.filters.findIndex(([c]) => c === "or");
    const limit = held.filters.findIndex(([c]) => c === "limit");
    expect(held.filters[or]).toEqual(["or", "kind.neq.one_time,status.not.in.(cancelled,expired)"]);
    expect(or).toBeGreaterThanOrEqual(0);
    expect(limit).toBeGreaterThan(or);
    // Only the colliding row is updated, never an ended one-time row of the plan.
    expect(calls.find((c) => c.op === "update")!.filters).toContainEqual(["id", "row-live"]);
  });

  it("23505 when a paid one-time pass replaces an older row → the known payment outcome replaces the old one", async () => {
    const calls = installFakeAdmin((call) => {
      if (call.op === "upsert") return { error: { code: "23505" } };
      if (isHeldRowSelect(call))
        return { data: { provider_subscription_id: "pilotpass_cs_old", status: "active" } };
      return {};
    });
    expect(
      await upsertSubscription({
        ...SUB, providerSubscriptionId: "pilotpass_cs_new", unitAmountCents: 100, currency: "eur", lastPaymentStatus: "succeeded",
      }),
    ).toBe("ok");
    const patch = calls.find((c) => c.op === "update")!.args[0] as Record<string, unknown>;
    expect(patch.provider_subscription_id).toBe("pilotpass_cs_new");
    expect(patch.last_payment_status).toBe("succeeded");
    expect(patch.unit_amount_cents).toBe(100);
  });

  it("23505 for a subscription leaves the payment outcome to its invoice events", async () => {
    const calls = installFakeAdmin((call) => {
      if (call.op === "upsert") return { error: { code: "23505" } };
      if (isHeldRowSelect(call))
        return { data: { provider_subscription_id: "sub_old", status: "cancelled" } };
      return {};
    });
    expect(await upsertSubscription(SUB)).toBe("ok");
    expect(calls.find((c) => c.op === "update")!.args[0]).not.toHaveProperty("last_payment_status");
  });

  it("23505 while a manual_<uuid> pilot-override row holds owner+plan → the override row becomes the real subscription", async () => {
    // The override row (provider_subscription_id = manual_…) owns the
    // (owner_id, plan_key, provider) key, so the checkout upsert collides;
    // the fallback must update THAT row in place — the user who just paid
    // must end up with the paid subscription, not a swallowed 23505.
    const calls = installFakeAdmin((call) => {
      if (isHeldRowSelect(call))
        return { data: { provider_subscription_id: "manual_ab12", status: "active" } };
      if (call.op === "select") return { data: null }; // no row for sub_new
      if (call.op === "upsert") return { error: { code: "23505" } };
      return {};
    });
    expect(await upsertSubscription(SUB)).toBe("ok");
    const upd = calls.find((c) => c.op === "update")!;
    expect(upd.filters).toContainEqual(["owner_id", "owner_1"]);
    expect(upd.filters).toContainEqual(["plan_key", "company_pilot"]);
    expect((upd.args[0] as Record<string, unknown>).provider_subscription_id).toBe("sub_new");
  });

  it("23505 while the held row tracks a DIFFERENT live subscription → conflict-live-subscription, NO overwrite", async () => {
    // One person, two organizations, same plan: sub_A is live for org A when
    // sub_new (org B) arrives. Replacing the row would leave sub_A billing in
    // Stripe with no local record — the store must refuse, not replace.
    const calls = installFakeAdmin((call) => {
      if (isHeldRowSelect(call))
        return { data: { provider_subscription_id: "sub_A", status: "active" } };
      if (call.op === "select") return { data: null };
      if (call.op === "upsert") return { error: { code: "23505" } };
      return {};
    });
    expect(await upsertSubscription(SUB)).toBe("conflict-live-subscription");
    expect(calls.filter((c) => c.op === "update")).toHaveLength(0);
  });

  it("23505 whose held row cannot be read → error (never a blind overwrite)", async () => {
    const calls = installFakeAdmin((call) => {
      if (isHeldRowSelect(call)) return { error: { code: "XX000" } };
      if (call.op === "select") return { data: null };
      if (call.op === "upsert") return { error: { code: "23505" } };
      return {};
    });
    expect(await upsertSubscription(SUB)).toBe("error");
    expect(calls.filter((c) => c.op === "update")).toHaveLength(0);
  });

  it("fallback update failure is surfaced (error / needs-migration)", async () => {
    const deadHeld = (call: Call) =>
      isHeldRowSelect(call)
        ? { data: { provider_subscription_id: "sub_old", status: "cancelled" } }
        : null;
    installFakeAdmin((call) => {
      if (call.op === "upsert") return { error: { code: "23505" } };
      if (call.op === "update") return { error: { code: "XX000" } };
      return deadHeld(call) ?? {};
    });
    expect(await upsertSubscription(SUB)).toBe("error");

    installFakeAdmin((call) => {
      if (call.op === "upsert") return { error: { code: "23505" } };
      if (call.op === "update") return { error: { code: "42P01" } };
      return deadHeld(call) ?? {};
    });
    expect(await upsertSubscription(SUB)).toBe("needs-migration");
  });

  // ─── B1 (review of #4056): plan change onto a plan the subject once held ──
  const ORG = "00000000-0000-4000-8000-0000000000aa";
  const isExistingRowSelect = (call: Call) =>
    call.op === "select" && call.filters.some(([col]) => col === "provider_subscription_id");
  const isHeldSelect = (call: Call) =>
    call.op === "select" && !isExistingRowSelect(call) && call.filters.some(([col]) => col === "plan_key");

  /** A tiny stateful fake of the two unique keys for one organization. */
  function planSlotWorld(initialRows: Array<Record<string, unknown>>) {
    const rows = initialRows.map((r) => ({ ...r }));
    const calls = installFakeAdmin((call) => {
      const f = Object.fromEntries(call.filters);
      if (isExistingRowSelect(call)) {
        return { data: rows.find((r) => r.provider_subscription_id === f.provider_subscription_id) ?? null };
      }
      if (isHeldSelect(call)) {
        return { data: rows.find((r) => r.plan_key === f.plan_key && r.organization_id === f.organization_id) ?? null };
      }
      if (call.op === "update") {
        const target = rows.find((r) => r.id === f.id && r.plan_key === f.plan_key);
        if (target) Object.assign(target, call.args[0] as Record<string, unknown>);
        return {};
      }
      if (call.op === "upsert") {
        const next = call.args[0] as Record<string, unknown>;
        const self = rows.find((r) => r.provider_subscription_id === next.provider_subscription_id);
        const clash = rows.find(
          (r) => r !== self && r.organization_id === next.organization_id && r.plan_key === next.plan_key,
        );
        if (clash) return { error: { code: "23505" } };
        if (self) Object.assign(self, next);
        else rows.push({ id: `row_${rows.length + 1}`, ...next });
        return {};
      }
      return {};
    });
    return { rows, calls };
  }

  const ORG_SUB: SubscriptionUpsert = {
    ...SUB,
    providerSubscriptionId: "sub_live",
    organizationId: ORG,
    planKey: "company_start",
  };

  it("START cancelled → BUSINESS → downgrade to START: the dead START row is re-keyed as history, the live row moves to START", async () => {
    const { rows, calls } = planSlotWorld([
      { id: "row_old_start", owner_id: "owner_1", organization_id: ORG, plan_key: "company_start", provider_subscription_id: "sub_old", status: "cancelled", updated_at: "2026-10-01T00:00:00Z" },
      { id: "row_live", owner_id: "owner_1", organization_id: ORG, plan_key: "company_business", provider_subscription_id: "sub_live", status: "active", updated_at: "2026-11-01T00:00:00Z" },
    ]);
    expect(await upsertSubscription(ORG_SUB)).toBe("ok");
    const live = rows.find((r) => r.id === "row_live")!;
    expect(live.plan_key).toBe("company_start");
    expect(live.provider_subscription_id).toBe("sub_live");
    const history = rows.find((r) => r.id === "row_old_start")!;
    // The live subscription id is NEVER moved onto the dead row…
    expect(history.provider_subscription_id).toBe("sub_old");
    expect(history.status).toBe("cancelled");
    // …the dead row keeps its history under a unique non-plan key, untouched updated_at.
    expect(history.plan_key).toBe("retired:company_start:row_old_start");
    expect(history.updated_at).toBe("2026-10-01T00:00:00Z");
    const retire = calls.find((c) => c.op === "update")!;
    expect(retire.filters).toContainEqual(["id", "row_old_start"]);
    expect(retire.filters).toContainEqual(["plan_key", "company_start"]);
    expect(Object.keys(retire.args[0] as object)).toEqual(["plan_key"]);
  });

  it("the dead row of ANOTHER billing manager of the same organization is found and re-keyed (no owner filter in the org scope)", async () => {
    const { rows, calls } = planSlotWorld([
      { id: "row_old", owner_id: "owner_2", organization_id: ORG, plan_key: "company_start", provider_subscription_id: "sub_old", status: "expired" },
      { id: "row_live", owner_id: "owner_1", organization_id: ORG, plan_key: "company_business", provider_subscription_id: "sub_live", status: "active" },
    ]);
    expect(await upsertSubscription(ORG_SUB)).toBe("ok");
    const held = calls.find(isHeldSelect)!;
    expect(held.filters.map(([c]) => c)).not.toContain("owner_id");
    expect(rows.find((r) => r.id === "row_live")!.plan_key).toBe("company_start");
  });

  it("an old still-active pilot pass row on the target plan is re-keyed AND closed as expired", async () => {
    const { rows } = planSlotWorld([
      { id: "row_pass", owner_id: "owner_1", organization_id: ORG, plan_key: "company_start", provider_subscription_id: "pilotpass_cs_1", status: "active" },
      { id: "row_live", owner_id: "owner_1", organization_id: ORG, plan_key: "company_business", provider_subscription_id: "sub_live", status: "active" },
    ]);
    expect(await upsertSubscription(ORG_SUB)).toBe("ok");
    const pass = rows.find((r) => r.id === "row_pass")!;
    expect(pass.plan_key).toBe("retired:company_start:row_pass");
    expect(pass.status).toBe("expired");
    expect(pass.provider_subscription_id).toBe("pilotpass_cs_1");
    expect(rows.find((r) => r.id === "row_live")!.plan_key).toBe("company_start");
  });

  it("a late event of an ENDED card subscription never takes the slot from a plan paid by invoice", async () => {
    const invoicePlan = { id: "row_inv", owner_id: "owner_1", organization_id: ORG, plan_key: "company_start", provider_subscription_id: "manual_1", status: "active", test_mode: false };
    const { rows } = planSlotWorld([
      invoicePlan,
      { id: "row_old", owner_id: "owner_1", organization_id: ORG, plan_key: "retired:company_start:row_old", provider_subscription_id: "sub_live", status: "cancelled", test_mode: false },
    ]);
    expect(await upsertSubscription({ ...ORG_SUB, status: "cancelled", testMode: false })).toBe("stale-event");
    expect(rows.find((r) => r.id === "row_inv")).toEqual(invoicePlan);
    // A card subscription that is really paid still replaces it.
    const paid = planSlotWorld([invoicePlan]);
    expect(await upsertSubscription({ ...ORG_SUB, status: "active", testMode: false })).toBe("ok");
    expect(paid.rows.find((r) => r.provider_subscription_id === "sub_live")?.status).toBe("active");
  });

  it("redelivery of the same plan-change event is idempotent (no second re-key, still ok)", async () => {
    // The store stamps `updated_at` from the clock: frozen, so the snapshot
    // compares every column and cannot differ by a millisecond.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T00:00:00.000Z") });
    try {
      const world = planSlotWorld([
        { id: "row_old_start", owner_id: "owner_1", organization_id: ORG, plan_key: "company_start", provider_subscription_id: "sub_old", status: "cancelled" },
        { id: "row_live", owner_id: "owner_1", organization_id: ORG, plan_key: "company_business", provider_subscription_id: "sub_live", status: "active" },
      ]);
      expect(await upsertSubscription(ORG_SUB)).toBe("ok");
      const snapshot = JSON.stringify(world.rows);
      expect(snapshot).toContain('"updated_at":"2026-12-10T00:00:00.000Z"');
      world.calls.length = 0;
      expect(await upsertSubscription(ORG_SUB)).toBe("ok");
      expect(world.calls.filter((c) => c.op === "update")).toHaveLength(0);
      expect(JSON.stringify(world.rows)).toBe(snapshot);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a plan change onto a slot held by ANOTHER LIVE subscription is still refused (conflict-live-subscription, nothing re-keyed)", async () => {
    const { rows, calls } = planSlotWorld([
      { id: "row_other", owner_id: "owner_1", organization_id: ORG, plan_key: "company_start", provider_subscription_id: "sub_other", status: "active" },
      { id: "row_live", owner_id: "owner_1", organization_id: ORG, plan_key: "company_business", provider_subscription_id: "sub_live", status: "active" },
    ]);
    expect(await upsertSubscription(ORG_SUB)).toBe("conflict-live-subscription");
    expect(calls.filter((c) => c.op === "update")).toHaveLength(0);
    expect(rows.find((r) => r.id === "row_other")!.plan_key).toBe("company_start");
  });

  it("a bare subscription event before checkout (no owner/plan, no row) is still ignored safely", async () => {
    const calls = installFakeAdmin(() => ({ data: null }));
    expect(
      await upsertSubscription({ ...SUB, ownerId: null, planKey: null }),
    ).toBe("ok");
    expect(calls.map((c) => c.op)).toEqual(["select"]); // no write attempted
  });
});

// ─── 4. applyInvoicePayment repeat-safety ───────────────────────────────────

describe("applyInvoicePayment — duplicate success events are a no-op", () => {
  it("applying 'succeeded' twice issues the SAME idempotent patch (no status change)", async () => {
    const calls = installFakeAdmin(() => ({}));
    expect(await applyInvoicePayment("sub_1", "succeeded")).toBe("ok");
    expect(await applyInvoicePayment("sub_1", "succeeded")).toBe("ok");
    const updates = calls.filter((c) => c.op === "update");
    expect(updates).toHaveLength(2);
    for (const upd of updates) {
      const patch = upd.args[0] as Record<string, unknown>;
      expect(patch.last_payment_status).toBe("succeeded");
      expect(patch.status).toBeUndefined(); // success never rewrites status
      expect(upd.filters).toContainEqual(["provider_subscription_id", "sub_1"]);
    }
  });

  it("a failed payment moves the subscription to past_due", async () => {
    const calls = installFakeAdmin(() => ({}));
    expect(await applyInvoicePayment("sub_1", "failed")).toBe("ok");
    // Billing safety v1: the write is preceded by an ordering SELECT — assert
    // on the UPDATE, not on call position.
    const upd = calls.find((c) => c.op === "update")!;
    const patch = upd.args[0] as Record<string, unknown>;
    expect(patch.last_payment_status).toBe("failed");
    expect(patch.status).toBe("past_due");
  });

  it("no subscription id → acknowledged without any write", async () => {
    const calls = installFakeAdmin(() => ({}));
    expect(await applyInvoicePayment(null, "succeeded")).toBe("ok");
    expect(calls).toHaveLength(0);
  });
});

describe("organization invoice history", () => {
  it("uses only the organization's Stripe rows in the selected mode and caps the customer list", async () => {
    const calls = installFakeAdmin(() => ({
      data: [
        { provider_customer_id: "cus_manual", provider_subscription_id: "manual_1" },
        ...Array.from({ length: 50 }, (_, i) => ({
          provider_customer_id: "cus_" + i, provider_subscription_id: "sub_" + i,
        })),
      ],
    }));
    const result = await readOrganizationBillingLinks({ organizationId: "org-a", testMode: true });
    expect(calls).toEqual([{
      table: "billing_subscriptions", op: "select", args: ["provider_customer_id, provider_subscription_id"],
      filters: [["provider", "stripe"], ["organization_id", "org-a"], ["test_mode", true], ["limit", 51]],
    }]);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.truncated).toBe(true);
    expect(result.customerIds).toHaveLength(49);
    expect(result.customerIds).not.toContain("cus_manual");
    expect(result.customerIds).not.toContain("cus_49");
    expect(result.subscriptionCustomers.has("sub_49")).toBe(false);
    expect(result.subscriptionCustomers.get("sub_2")).toBe("cus_2");
  });
  it("an invalid or contradictory customer never authorizes a subscription", async () => {
    installFakeAdmin(() => ({ data: [
      { provider_customer_id: null, provider_subscription_id: "sub_missing" },
      { provider_customer_id: "not_a_customer", provider_subscription_id: "sub_invalid" },
      { provider_customer_id: "cus_1", provider_subscription_id: "sub_conflict" },
      { provider_customer_id: "cus_2", provider_subscription_id: "sub_conflict" },
    ] }));
    const links = await readOrganizationBillingLinks({ organizationId: "org-a", testMode: false });
    expect(links.status).toBe("ok");
    if (links.status !== "ok") return;
    expect(links.customerIds).toEqual(["cus_1", "cus_2"]);
    for (const id of ["sub_missing", "sub_invalid", "sub_conflict"]) {
      expect(links.subscriptionCustomers.get(id)).toBeNull();
    }
  });
});
