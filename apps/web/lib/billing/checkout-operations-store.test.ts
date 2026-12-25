/**
 * Checkout operations store — against a scripted fake of the service-role
 * client (billing safety v1).
 *
 *   1. a fresh insert opens an operation whose key derives from its id;
 *   2. a 23505 on the one-open-per-scope index REUSES the winner (same key,
 *      same expires_at) while the winner is inside its window;
 *   3. an EXPIRED winner is closed and a fresh operation is inserted;
 *   4. 42P01 → needs-migration (the route falls back to the legacy key);
 *   5. an unreadable store → error (the route fails CLOSED);
 *   6. bookkeeping writes target the session id and are status-guarded.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import {
  attachProviderSession,
  closeEndedOrganizationCheckouts,
  completeCheckoutOperationBySession,
  expireCheckoutOperationBySession,
  findOpenCheckoutForOtherPlan,
  markCheckoutOperationFailed,
  markCheckoutOperationFailedWithoutSession,
  openCheckoutOperation,
} from "./checkout-operations-store";

interface Call {
  table: string;
  op: "insert" | "update" | "select";
  args: unknown[];
  filters: Array<[string, unknown]>;
}
type Outcome = { data?: unknown; error?: { code?: string } | null };

function installFakeAdmin(handler: (call: Call, index: number) => Outcome): Call[] {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const make = (op: Call["op"], args: unknown[]) => {
        const call: Call = { table, op, args, filters: [] };
        calls.push(call);
        const idx = calls.length - 1;
        const finish = () => {
          const out = handler(call, idx);
          return { data: out.data ?? null, error: out.error ?? null };
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {
          eq(c: string, v: unknown) { call.filters.push([c, v]); return b; },
          is(c: string, v: unknown) { call.filters.push([c, v]); return b; },
          lt(c: string, v: unknown) { call.filters.push([`${c} <`, v]); return b; },
          in(c: string, v: unknown) { call.filters.push([c, v]); return b; },
          gt(c: string, v: unknown) { call.filters.push([`${c} >`, v]); return b; },
          select() { return b; },
          order() { return b; },
          limit() { return b; },
          maybeSingle: () => Promise.resolve(finish()),
          then(ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) {
            return Promise.resolve(finish()).then(ok, err);
          },
        };
        return b;
      };
      return {
        insert: (...a: unknown[]) => make("insert", a),
        update: (...a: unknown[]) => make("update", a),
        select: (...a: unknown[]) => make("select", a),
      };
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(client as unknown as ReturnType<typeof createAdminClient>);
  return calls;
}

const NOW = new Date("2026-09-05T10:00:00.000Z");
const BASE = {
  ownerId: "owner-1",
  organizationId: "org-1",
  scope: { type: "organization" as const, id: "org-1" },
  planKey: "company_pilot",
  priceId: "price_99",
  testMode: false,
  now: NOW,
  endedUnpaid: async () => false,
};

beforeEach(() => vi.clearAllMocks());

describe("openCheckoutOperation", () => {
  it("fresh insert → opened; key derives from the row id; window = 45 min", async () => {
    const calls = installFakeAdmin(() => ({}));
    const r = await openCheckoutOperation(BASE);
    expect(r.kind).toBe("opened");
    if (r.kind !== "opened") return;
    const row = calls[0].args[0] as Record<string, unknown>;
    expect(calls[0].table).toBe("billing_checkout_operations");
    expect(row.status).toBe("open");
    expect(row.scope_key).toBe("organization:org-1");
    expect(row.provider_price_id).toBe("price_99");
    expect(row.test_mode).toBe(false);
    expect(row.idempotency_key).toBe(`co2_organization_org-1_company_pilot_${r.operation.id}`);
    expect(r.operation.idempotencyKey).toBe(row.idempotency_key);
    expect(r.operation.expiresAt).toBe("2026-09-05T10:45:00.000Z");
  });

  it("23505 → reuses the open winner inside its window (same key + same expiry)", async () => {
    const winner = {
      id: "win", owner_id: "owner-9", scope_key: "organization:org-1", plan_key: "company_pilot",
      idempotency_key: "co2_organization_org-1_company_pilot_win",
      expires_at: "2026-09-05T10:40:00.000Z", provider_session_id: "cs_1", status: "open",
    };
    const calls = installFakeAdmin((c) => (c.op === "insert" ? { error: { code: "23505" } } : { data: winner }));
    const r = await openCheckoutOperation(BASE);
    expect(r).toEqual({
      kind: "reused",
      operation: {
        id: "win", ownerId: "owner-9", scopeKey: "organization:org-1", planKey: "company_pilot",
        idempotencyKey: "co2_organization_org-1_company_pilot_win",
        expiresAt: "2026-09-05T10:40:00.000Z", providerSessionId: "cs_1",
      },
    });
    const sel = calls.find((c) => c.op === "select")!;
    expect(sel.filters).toEqual(expect.arrayContaining([["scope_key", "organization:org-1"], ["plan_key", "company_pilot"], ["status", "open"]]));
    // No second insert happened — the loser did not mint a second identity.
    expect(calls.filter((c) => c.op === "insert")).toHaveLength(1);
  });

  it("23505 on an EXPIRED winner without a session → superseded (status-guarded) and inserts a fresh operation", async () => {
    const stale = {
      id: "old", scope_key: "organization:org-1", plan_key: "company_pilot",
      idempotency_key: "co2_organization_org-1_company_pilot_old",
      expires_at: "2026-09-05T09:00:00.000Z", provider_session_id: null, status: "open",
    };
    let inserts = 0;
    const calls = installFakeAdmin((c) => {
      if (c.op === "insert") { inserts += 1; return inserts === 1 ? { error: { code: "23505" } } : {}; }
      if (c.op === "select") return { data: stale };
      return {};
    });
    const r = await openCheckoutOperation(BASE);
    expect(r.kind).toBe("opened");
    const upd = calls.find((c) => c.op === "update")!;
    expect(upd.args[0]).toEqual(expect.objectContaining({ status: "superseded" }));
    expect(upd.filters).toEqual(expect.arrayContaining([["id", "old"], ["status", "open"]]));
    expect(inserts).toBe(2);
  });

  it("an EXPIRED winner with a session: replaced only when the provider says it ended unpaid", async () => {
    const stale = {
      id: "old", scope_key: "organization:org-1", plan_key: "company_pilot", idempotency_key: "k",
      expires_at: "2026-09-05T09:00:00.000Z", provider_session_id: "cs_old", status: "open", test_mode: false,
    };
    const run = async (ended: boolean, over: object = {}, expectAsked = ["cs_old"]) => {
      let inserts = 0;
      const calls = installFakeAdmin((c) => {
        if (c.op === "insert") { inserts += 1; return inserts === 1 ? { error: { code: "23505" } } : {}; }
        return c.op === "select" ? { data: { ...stale, ...over } } : {};
      });
      const asked: string[] = [];
      const r = await openCheckoutOperation({ ...BASE, endedUnpaid: async (id) => { asked.push(id); return ended; } });
      expect(asked).toEqual(expectAsked);
      return { r, updates: calls.filter((c) => c.op === "update"), inserts };
    };
    // Paid (its webhook is late), still open, or Stripe did not answer.
    const kept = await run(false);
    expect(kept.r).toEqual({ kind: "error", reason: "payment_unresolved" });
    expect(kept.updates).toHaveLength(0);
    expect(kept.inserts).toBe(1);
    const replaced = await run(true);
    expect(replaced.r.kind).toBe("opened");
    expect(replaced.updates[0].args[0]).toEqual(expect.objectContaining({ status: "expired" }));
    // A session of the other mode, or one long past, never blocks an order for ever.
    for (const over of [{ test_mode: true }, { expires_at: "2026-09-01T09:00:00.000Z" }]) {
      const old = await run(false, over, []);
      expect(old.r.kind).toBe("opened");
      expect(old.updates[0].args[0]).toEqual(expect.objectContaining({ status: "superseded" }));
    }
  });

  it("42P01 → needs-migration (legacy key path)", async () => {
    installFakeAdmin(() => ({ error: { code: "42P01" } }));
    expect(await openCheckoutOperation(BASE)).toEqual({ kind: "needs-migration" });
  });

  it("any other insert error → error (route fails closed)", async () => {
    installFakeAdmin(() => ({ error: { code: "XX000" } }));
    expect(await openCheckoutOperation(BASE)).toEqual({ kind: "error", reason: "insert_failed" });
  });

  it("collision whose winner vanished twice → contention error, never a guess", async () => {
    installFakeAdmin((c) => (c.op === "insert" ? { error: { code: "23505" } } : { data: null }));
    expect(await openCheckoutOperation(BASE)).toEqual({ kind: "error", reason: "contention" });
  });
});

describe("bookkeeping writes", () => {
  it("attachProviderSession records the session on the operation", async () => {
    installFakeAdmin(() => ({ data: [] }));
    expect(await attachProviderSession("op-1", "cs_1")).toBe(false);
    const calls = installFakeAdmin(() => ({ data: [{ id: "op-1" }] }));
    expect(await attachProviderSession("op-1", "cs_1")).toBe(true);
    expect(calls[0].args[0]).toEqual(expect.objectContaining({ provider_session_id: "cs_1" }));
    expect(calls[0].filters).toEqual([["id", "op-1"], ["status", "open"]]);
  });

  it("markCheckoutOperationFailed closes ONLY an open operation", async () => {
    const calls = installFakeAdmin(() => ({}));
    await markCheckoutOperationFailed("op-1", "idempotency_error");
    expect(calls[0].args[0]).toEqual(expect.objectContaining({ status: "failed", failure_reason: "idempotency_error" }));
    expect(calls[0].filters).toEqual(expect.arrayContaining([["id", "op-1"], ["status", "open"]]));
  });

  it("a failed create call never closes an operation whose session a concurrent request attached", async () => {
    const calls = installFakeAdmin(() => ({}));
    await markCheckoutOperationFailedWithoutSession("op-1", "network");
    expect(calls[0].filters).toEqual([["id", "op-1"], ["status", "open"], ["provider_session_id", null]]);
  });

  it("another plan's checkout counts while payable, and after its window while its payment event may be late", async () => {
    const find = (expires_at: string, provider_session_id: string | null) => {
      const calls = installFakeAdmin(() => ({ data: [{ plan_key: "company_business", expires_at, provider_session_id }] }));
      return findOpenCheckoutForOtherPlan({ scope: BASE.scope, otherPlanKeys: ["company_business"], testMode: false, now: NOW })
        .then((r) => ({ kind: r.kind, filters: calls[0].filters }));
    };
    const payable = await find("2026-09-05T10:30:00.000Z", null);
    expect(payable.kind).toBe("open");
    expect(payable.filters).toEqual(expect.arrayContaining([
      ["status", "open"], ["test_mode", false], ["expires_at >", "2026-09-02T10:00:00.000Z"],
    ]));
    expect((await find("2026-09-05T09:59:00.000Z", "cs_1")).kind).toBe("open");
    // Closed and never got a session: nothing could be paid.
    expect((await find("2026-09-05T09:59:00.000Z", null)).kind).toBe("none");
  });

  it("closeEndedOrganizationCheckouts closes only the sessions the provider says ended unpaid", async () => {
    const calls = installFakeAdmin((c) => c.op === "select"
      ? { data: [{ provider_session_id: "cs_paid" }, { provider_session_id: null }, { provider_session_id: "cs_ended" }] } : {});
    expect(await closeEndedOrganizationCheckouts({ organizationId: "org-1", testMode: false, endedUnpaid: async (id) => id === "cs_ended" })).toBe(1);
    expect(calls[0].filters).toEqual(expect.arrayContaining([["scope_key", "organization:org-1"], ["test_mode", false], ["status", "open"]]));
    expect(calls.filter((c) => c.op === "update").map((c) => c.filters)).toEqual([
      [["provider", "stripe"], ["provider_session_id", "cs_ended"], ["status", "open"]],
    ]);
    installFakeAdmin(() => ({ error: { code: "57014" } }));
    expect(await closeEndedOrganizationCheckouts({ organizationId: "org-1", testMode: false, endedUnpaid: async () => true })).toBe(0);
  });

  it("completeCheckoutOperationBySession targets the session id; 42P01 → needs-migration", async () => {
    const calls = installFakeAdmin(() => ({}));
    expect(await completeCheckoutOperationBySession({ sessionId: "cs_1", providerSubscriptionId: "sub_1" })).toBe("ok");
    expect(calls[0].args[0]).toEqual(expect.objectContaining({ status: "completed", provider_subscription_id: "sub_1" }));
    expect(calls[0].filters).toEqual(expect.arrayContaining([["provider_session_id", "cs_1"]]));
    installFakeAdmin(() => ({ error: { code: "42P01" } }));
    expect(await completeCheckoutOperationBySession({ sessionId: "cs_1", providerSubscriptionId: null })).toBe("needs-migration");
  });

  it("expireCheckoutOperationBySession closes only an open operation", async () => {
    const calls = installFakeAdmin(() => ({}));
    expect(await expireCheckoutOperationBySession("cs_1")).toBe("ok");
    expect(calls[0].filters).toEqual(expect.arrayContaining([["provider_session_id", "cs_1"], ["status", "open"]]));
  });
});
