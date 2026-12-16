/**
 * OI-197 step 7 — customer store: the payer lookup (organization checkout,
 * portal) reads only the payer row, with the legacy query while the column is
 * absent; a per-subject customer is its own row, keyed by its own Stripe
 * idempotency key, and never falls back to the payer customer.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; ops: Array<[string, unknown[]]> };
const db = vi.hoisted(() => ({
  calls: [] as Call[],
  // Each terminal call (maybeSingle / insert) pops the next answer.
  answers: [] as Array<{ data?: unknown; error?: { code: string } | null }>,
}));
function builder(table: string) {
  const call: Call = { table, ops: [] };
  db.calls.push(call);
  const next = async () => db.answers.shift() ?? { data: null, error: null };
  const b: Record<string, unknown> = {};
  for (const op of ["select", "eq", "is"]) {
    b[op] = (...args: unknown[]) => {
      call.ops.push([op, args]);
      return b;
    };
  }
  b.maybeSingle = () => {
    call.ops.push(["maybeSingle", []]);
    return next();
  };
  b.insert = (row: unknown) => {
    call.ops.push(["insert", [row]]);
    return next();
  };
  return b;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => builder(t) }) }));
vi.mock("@/lib/billing/config", () => ({ getBillingConfig: () => ({ testMode: true }) }));
const provider = vi.hoisted(() => ({ active: true, createCustomer: vi.fn() }));
vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: async () => provider }));

import {
  ensureSubjectBillingCustomer,
  findBillingCustomer,
  findSubjectBillingCustomer,
} from "@/lib/billing/customer-store";

beforeEach(() => {
  db.calls = [];
  db.answers = [];
  provider.createCustomer.mockReset();
});

describe("findBillingCustomer — the payer row only", () => {
  it("filters subject_type = 'payer' once the column exists", async () => {
    db.answers.push({ data: { provider_customer_id: "cus_payer" }, error: null });
    expect(await findBillingCustomer("user-1")).toEqual({ status: "found", customerId: "cus_payer" });
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0].ops).toContainEqual(["eq", ["subject_type", "payer"]]);
    expect(db.calls[0].ops).toContainEqual(["eq", ["owner_id", "user-1"]]);
  });
  it("before the migration (42703) it runs the legacy query unchanged", async () => {
    db.answers.push({ data: null, error: { code: "42703" } });
    db.answers.push({ data: { provider_customer_id: "cus_payer" }, error: null });
    expect(await findBillingCustomer("user-1")).toEqual({ status: "found", customerId: "cus_payer" });
    expect(db.calls).toHaveLength(2);
    expect(db.calls[1].ops.map(([op, a]) => `${op}:${a[0] ?? ""}`)).toEqual([
      "select:provider_customer_id", "eq:owner_id", "eq:provider", "eq:test_mode", "maybeSingle:",
    ]);
  });
});

describe("ensureSubjectBillingCustomer — a customer per billing subject", () => {
  it("creates a person's OWN customer with its own key and stores it as subject 'profile'", async () => {
    db.answers.push({ data: null, error: null }); // lookup: none
    db.answers.push({ error: null }); // insert ok
    provider.createCustomer.mockResolvedValue({ ok: true, customerId: "cus_person", testMode: true });
    const r = await ensureSubjectBillingCustomer({ subject: { type: "profile", id: "user-1" }, payer: { id: "user-1" }, testMode: true });
    expect(r).toEqual({ ok: true, customerId: "cus_person" });
    expect(provider.createCustomer.mock.calls[0][0]).toEqual(expect.objectContaining({ ownerId: "user-1", idempotencyKey: "cus2_profile_user-1" }));
    expect(db.calls[0].ops).toContainEqual(["eq", ["subject_type", "profile"]]);
    expect(db.calls[1].ops[0]).toEqual(["insert", [{
      owner_id: "user-1", provider: "stripe", provider_customer_id: "cus_person", test_mode: true,
      subject_type: "profile", organization_id: null,
    }]]);
  });
  it("an organization subject is looked up and stored by organization id", async () => {
    db.answers.push({ data: null, error: null });
    db.answers.push({ error: null });
    provider.createCustomer.mockResolvedValue({ ok: true, customerId: "cus_org", testMode: true });
    await ensureSubjectBillingCustomer({ subject: { type: "organization", id: "org-1" }, payer: { id: "user-1" }, testMode: true });
    expect(db.calls[0].ops).toContainEqual(["eq", ["organization_id", "org-1"]]);
    expect(provider.createCustomer.mock.calls[0][0].idempotencyKey).toBe("cus2_org_org-1");
    expect(db.calls[1].ops[0][1][0]).toMatchObject({ organization_id: "org-1", owner_id: null });
  });
  it("a person can only open their OWN customer", async () => {
    const r = await ensureSubjectBillingCustomer({ subject: { type: "profile", id: "someone-else" }, payer: { id: "user-1" }, testMode: true });
    expect(r).toEqual({ ok: false, reason: "subject_payer_mismatch" });
    expect(provider.createCustomer).not.toHaveBeenCalled();
  });
  it("before the migration it fails closed — never the payer customer", async () => {
    db.answers.push({ data: null, error: { code: "42703" } });
    const r = await ensureSubjectBillingCustomer({ subject: { type: "profile", id: "user-1" }, payer: { id: "user-1" }, testMode: true });
    expect(r).toEqual({ ok: false, reason: "needs-migration" });
    expect(provider.createCustomer).not.toHaveBeenCalled();
  });
});

describe("lookup separation (review of #4053: a person's customer never reaches an organization)", () => {
  it("a person who holds only their OWN customer: the payer lookup (organization checkout) answers absent", async () => {
    // The database row set for subject_type = 'payer' is empty for this person.
    db.answers.push({ data: null, error: null });
    expect(await findBillingCustomer("user-1")).toEqual({ status: "absent" });
    expect(db.calls[0].ops).toContainEqual(["eq", ["subject_type", "payer"]]);
  });
  it("an organization lookup is keyed by the organization and its subject type, never by a person", async () => {
    db.answers.push({ data: { provider_customer_id: "cus_org" }, error: null });
    await findSubjectBillingCustomer({ subject: { type: "organization", id: "org-1" }, testMode: true });
    const ops = db.calls[0].ops;
    expect(ops).toContainEqual(["eq", ["subject_type", "organization"]]);
    expect(ops).toContainEqual(["eq", ["organization_id", "org-1"]]);
    expect(ops.some(([op, a]) => op === "eq" && a[0] === "owner_id")).toBe(false);
  });
  it("a person lookup is keyed by subject type 'profile' and the person", async () => {
    db.answers.push({ data: null, error: null });
    await findSubjectBillingCustomer({ subject: { type: "profile", id: "user-1" }, testMode: false });
    expect(db.calls[0].ops).toEqual(expect.arrayContaining([["eq", ["subject_type", "profile"]], ["eq", ["owner_id", "user-1"]], ["eq", ["test_mode", false]]]));
  });
});
