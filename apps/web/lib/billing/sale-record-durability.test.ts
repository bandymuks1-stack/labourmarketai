/**
 * A sale record is never lost: a failed write keeps the webhook event open
 * (500, Stripe retries); a table not applied yet fails nothing; sales without
 * a record are read back from Stripe.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: vi.fn() }));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: "stripe_live", testMode: false }),
  billingStripeTaxEnabled: () => false,
}));
vi.mock("@/lib/billing/subscription-store", () => ({
  recordWebhookEvent: vi.fn(async () => "ok"),
  markWebhookProcessed: vi.fn(),
  markWebhookFailed: vi.fn(),
  markWebhookReview: vi.fn(),
  applyInvoicePayment: vi.fn(async () => "ok"),
  readSubscriptionState: vi.fn(async () => ({ status: "none" })),
}));
vi.mock("@/lib/billing/billing-notices", () => ({ sendBillingNotice: vi.fn() }));
const contact = vi.hoisted(() => ({ email: "new-owner@example.test" as string | null }));
vi.mock("@/lib/billing/customer-store", () => ({ authorisedOrganizationBillingEmail: vi.fn(async () => contact.email) }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));
vi.mock("@/lib/billing/sale-record-apply", () => ({ recordSaleFromEvent: vi.fn() }));
const store = vi.hoisted(() => ({ known: { status: "ok", amounts: new Map<string, number>() } as unknown }));
vi.mock("@/lib/billing/sale-record-store", async (o) => ({
  ...(await o<typeof import("@/lib/billing/sale-record-store")>()),
  recordedInvoiceGross: vi.fn(async () => store.known),
}));
const db = vi.hoisted(() => ({ upsert: vi.fn(), error: null as { code: string } | null }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ upsert: db.upsert }), rpc: async () => ({ data: db.error ? null : { outcome: "ok" }, error: db.error }) }),
}));

import { getBillingProvider } from "@/lib/billing/provider";
import { applyInvoicePayment, markWebhookFailed, markWebhookProcessed, markWebhookReview } from "@/lib/billing/subscription-store";
import { sendBillingNotice } from "@/lib/billing/billing-notices";
import { recordSaleFromEvent } from "@/lib/billing/sale-record-apply";
import { queueInvoiceSaleReview, recordSaleRecord, type SaleInsertResult } from "@/lib/billing/sale-record-store";
import { backfillSaleRecords } from "@/lib/billing/sale-record-backfill";
import { POST } from "@/app/api/billing/webhook/route";

const sale = vi.mocked(recordSaleFromEvent);
const recorded = (result: SaleInsertResult) => ({ kind: "recorded" as const, result, ossCrossed: null });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  store.known = { status: "ok", amounts: new Map<string, number>() };
  db.error = null;
  contact.email = "new-owner@example.test";
  vi.mocked(applyInvoicePayment).mockResolvedValue("ok");
  vi.mocked(getBillingProvider).mockResolvedValue({
    id: "stripe_live", active: true,
    constructWebhookEvent: async () => ({
      id: "evt_1", type: "invoice.paid", testMode: false, created: 100,
      object: { id: "in_1", customer: "cus_1", amount_paid: 9500, customer_email: "left@example.test", parent: { subscription_details: { subscription: "sub_1" } } },
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
});
const post = () => POST(new Request("http://localhost/x", { method: "POST", body: "{}", headers: { "stripe-signature": "x" } }));

describe("webhook", () => {
  it("not stored (error or a throw): 500 and the event stays open, no notice yet", async () => {
    sale.mockResolvedValueOnce(recorded("error"));
    expect((await post()).status).toBe(500);
    sale.mockRejectedValueOnce(new Error("down"));
    expect((await post()).status).toBe(500);
    expect(markWebhookFailed).toHaveBeenCalledTimes(2);
    expect(markWebhookProcessed).not.toHaveBeenCalled();
    expect(sendBillingNotice).not.toHaveBeenCalled();
  });
  it.each(["ok", "duplicate", "not applied yet"] as const)("%s: 200, the payment is applied and processed", async (r) => {
    db.error = { code: "PGRST205" };
    sale.mockResolvedValueOnce(recorded(r === "not applied yet" ? (await recordSaleRecord({} as never, { candidate: false })).result : r));
    expect((await post()).status).toBe(200);
    expect(applyInvoicePayment).toHaveBeenCalledTimes(1);
    expect(markWebhookProcessed).toHaveBeenCalledWith("evt_1");
  });
  it("captures distinct signed credit note adjustments on an older invoice, including void and same-amount reissue", async () => {
    db.upsert.mockResolvedValue({ error: null });
    const adjustments = [
      ["evt1", "credit_note.created", "cn1"], ["evt1", "credit_note.created", "cn1"],
      ["evt2", "credit_note.updated", "cn1"], ["evt3", "credit_note.voided", "cn1"],
      ["evt4", "credit_note.created", "cn2"],
    ];
    for (const [id, type, noteId] of adjustments) {
      vi.mocked(getBillingProvider).mockResolvedValue({
        constructWebhookEvent: async () => ({ id, type, testMode: false, created: Date.now() / 1000,
          object: { id: noteId, invoice: { id: "in_old" }, amount: 100 } }),
      } as never);
      expect((await post()).status).toBe(200);
    }
    const keys = db.upsert.mock.calls.map(([row]) => row.event_id);
    expect(keys[0]).toBe(keys[1]);
    expect(new Set(keys).size).toBe(4);
    expect(db.upsert.mock.calls[4][0].payload).toMatchObject({ invoice_id: "in_old", credit_note_id: "cn2", source_event_id: "evt4" });
    expect(applyInvoicePayment).not.toHaveBeenCalled();
    db.upsert.mockResolvedValueOnce({ error: { code: "08006" } });
    expect((await post()).status).toBe(500);
  });
  it("a stale event is still a sale", async () => {
    vi.mocked(applyInvoicePayment).mockResolvedValue("stale-event");
    sale.mockResolvedValueOnce(recorded("ok"));
    expect((await post()).status).toBe(200);
    expect(sale).toHaveBeenCalledTimes(1);
  });
  it("a paid invoice nobody can be named for goes to review, not into retries", async () => {
    sale.mockResolvedValueOnce({ kind: "skipped", reason: "unlinked" });
    expect((await post()).status).toBe(200);
    expect(markWebhookReview).toHaveBeenCalledWith("evt_1", "sale_record_unlinked");
  });
  it("the notice goes to the organization's current billing contact", async () => {
    sale.mockResolvedValueOnce(recorded("ok"));
    await post();
    expect(vi.mocked(sendBillingNotice).mock.calls[0][0]).toMatchObject({ billingEmail: "new-owner@example.test" });
  });
  it("no authorised contact known: the invoice's stale customer_email never receives the invoice link", async () => {
    contact.email = null;
    sale.mockResolvedValueOnce(recorded("ok"));
    await post();
    const notice = vi.mocked(sendBillingNotice).mock.calls[0][0];
    expect(notice.billingEmail).toBeNull();
    expect(JSON.stringify(notice)).not.toContain("left@example.test");
  });
  it("a late sale (later sales already recorded) goes to operator reconciliation, not into retries", async () => {
    sale.mockResolvedValueOnce({ ...recorded("ok"), ossReconcile: 2 });
    expect((await post()).status).toBe(200);
    expect(markWebhookReview).toHaveBeenCalledWith("evt_1", "sale_record_oss_reconcile");
  });
});

describe("store before the migration", () => {
  it.each([["42P01", false], ["PGRST205", false], ["42883", false], ["PGRST202", false], ["23514", true], ["08006", true]])(
    "%s: an error Stripe must retry = %s",
    async (code, retry) => {
      db.error = { code };
      expect((await recordSaleRecord({} as never, { candidate: true })).result === "error").toBe(retry);
    },
  );
  it("deduplicates review from live delivery and backfill while preserving new adjustments and test isolation", async () => {
    db.upsert.mockResolvedValue({ error: null });
    const object = { id: "in_1", post_payment_credit_notes_amount: 80 };
    await queueInvoiceSaleReview({ id: "evt_1", testMode: false, object }, "credit_note");
    await queueInvoiceSaleReview({ id: "backfill:in_1", testMode: false, object }, "credit_note");
    await queueInvoiceSaleReview({ id: "backfill:in_1", testMode: true, object }, "credit_note");
    await queueInvoiceSaleReview({ id: "backfill:in_1", testMode: false,
      object: { ...object, post_payment_credit_notes_amount: 100 } }, "credit_note");
    const keys = db.upsert.mock.calls.map(([row]) => row.event_id);
    expect(keys[1]).toBe(keys[0]);
    expect(new Set(keys).size).toBe(3);
    expect(db.upsert).toHaveBeenCalledWith(expect.objectContaining({
      processed: true, error: "sale_record_credit_note",
      payload: { invoice_id: "in_1", source_event_id: "evt_1" },
    }), { onConflict: "provider,event_id", ignoreDuplicates: true });
    db.upsert.mockResolvedValueOnce({ error: { code: "08006" } });
    await expect(queueInvoiceSaleReview({ id: "evt_2", testMode: false, object }, "credit_note"))
      .rejects.toThrow("invoice_sale_review_not_stored");
  });
  it("a stored answer is read as the database's decision", async () => {
    db.error = null;
    expect(await recordSaleRecord({} as never, { candidate: false })).toEqual({
      result: "ok", ossRequired: false, ossNetBeforeCents: 0, ossLaterSales: 0,
    });
  });
});

describe("backfill from Stripe", () => {
  const list = vi.fn();
  const provider = { listPaidInvoices: list } as never;
  it("records only the paid invoices without a record, over every page", async () => {
    store.known = { status: "ok", amounts: new Map([["in_1", 100]]) };
    list.mockReset();
    list
      .mockResolvedValueOnce({ ok: true, hasMore: true, invoices: [{ id: "in_1" }, { id: "in_2", status_transitions: { paid_at: 77 } }] })
      .mockResolvedValueOnce({ ok: true, hasMore: false, invoices: [{ id: "in_3" }] });
    sale.mockResolvedValueOnce(recorded("ok")).mockResolvedValueOnce(recorded("error"));
    expect(await backfillSaleRecords(provider, { testMode: false })).toEqual({ status: "ok", recorded: 1, failed: 1, truncated: false });
    expect(sale.mock.calls.map((c) => [c[0].object.id, c[0].created])).toEqual([["in_2", 77], ["in_3", undefined]]);
    expect(list.mock.calls[1][0]).toMatchObject({ startingAfter: "in_2" });
  });
  it("flags a historical partial-credit sale booked at cash value without duplicating reviews or flagging correct gross", async () => {
    db.upsert.mockResolvedValue({ error: null });
    store.known = { status: "ok", amounts: new Map([["in_bad", 6100], ["in_ok", 12100]]) };
    const details = { status: "paid", total: 12100, amount_paid: 6100, currency: "eur", starting_balance: -6000 };
    list.mockReset().mockResolvedValue({ ok: true, hasMore: false, invoices: [
      { id: "in_bad", ...details }, { id: "in_ok", ...details },
    ] });
    for (let i = 0; i < 2; i++) {
      expect(await backfillSaleRecords(provider, { testMode: true })).toMatchObject({ status: "ok", failed: 0 });
    }
    expect(sale).not.toHaveBeenCalled();
    expect(db.upsert).toHaveBeenCalledTimes(2);
    const [first, second] = db.upsert.mock.calls;
    expect(first[0].event_id).toBe(second[0].event_id);
    expect(first[1]).toEqual({ onConflict: "provider,event_id", ignoreDuplicates: true });
    expect(first[0]).toMatchObject({ test_mode: true, error: "sale_record_historical_gross_mismatch",
      payload: { invoice_id: "in_bad", recorded_gross: 6100, invoice_gross: 12100 } });
  });
  it("reviews a later credit note even when the ordinary sale already exists", async () => {
    store.known = { status: "ok", amounts: new Map([["in_known", 100]]) };
    list.mockReset().mockResolvedValueOnce({ ok: true, hasMore: false, invoices: [
      { id: "in_known", post_payment_credit_notes_amount: 50 },
    ] });
    sale.mockResolvedValueOnce({ kind: "review", reason: "credit_note" });
    expect(await backfillSaleRecords(provider, { testMode: false })).toEqual({ status: "ok", recorded: 0, failed: 0, truncated: false });
    expect(sale.mock.calls[0][0]).toMatchObject({ id: "backfill:in_known", testMode: false });
  });
  it("a one-time receipt invoice whose payment is already recorded counts as recorded (one sale per payment)", async () => {
    store.known = { status: "ok", amounts: new Map<string, number>() };
    list.mockReset();
    list.mockResolvedValueOnce({ ok: true, hasMore: false, invoices: [{ id: "in_once" }] });
    sale.mockResolvedValueOnce(recorded("duplicate"));
    expect(await backfillSaleRecords(provider, { testMode: false })).toEqual({ status: "ok", recorded: 1, failed: 0, truncated: false });
  });
  it("does nothing while the table is not applied", async () => {
    store.known = { status: "not-applied" };
    list.mockResolvedValueOnce({ ok: true, hasMore: false, invoices: [{ id: "in_2" }] });
    expect((await backfillSaleRecords(provider, { testMode: false })).status).toBe("not-applied");
    expect(sale).not.toHaveBeenCalled();
  });
});
