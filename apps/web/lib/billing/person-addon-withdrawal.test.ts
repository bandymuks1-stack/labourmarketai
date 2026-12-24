/**
 * The online withdrawal (FN-7.31): the route, the recorded statement and the
 * adapter's refund, each against fakes. No Stripe and no database is reached.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  user: { id: "person-1", email: "p@example.com" } as { id: string; email: string } | null,
  portal: { state: "stripe_test", testMode: true },
  own: vi.fn(), withdraw: vi.fn(), raw: vi.fn(), mail: vi.fn(),
  events: new Map<string, { processed: boolean; payload: Record<string, unknown>; error: string | null }>(),
  store: "ok" as "ok" | "down",
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: m.user } }) } }),
}));
vi.mock("@/lib/billing/config", () => ({
  getPortalBillingConfig: () => m.portal,
  getPersonBillingConfig: () => ({ state: "disabled" }),
  getBillingConfig: () => m.portal,
  requireStripeSecret: () => "sk_test_x",
}));
vi.mock("@/lib/billing/person-addon-account", async (real) => ({
  ...(await real<typeof import("@/lib/billing/person-addon-account")>()),
  listPersonAddOnContracts: m.own,
}));
vi.mock("@/lib/billing/provider", () => ({
  getBillingProvider: async () => ({ withdrawConsumerSubscription: m.withdraw, retrieveSubscriptionRaw: m.raw }),
}));
vi.mock("@/lib/billing/subscription-store", () => ({
  readWebhookEvent: async (id: string) => (m.store === "down" ? undefined : m.events.get(id) ?? null),
  recordWebhookEvent: async (e: { eventId: string; payload: Record<string, unknown> }) => {
    const had = m.events.get(e.eventId);
    if (had) return had.processed ? "duplicate-processed" : "duplicate-unprocessed";
    m.events.set(e.eventId, { processed: false, payload: e.payload, error: null });
    return "ok";
  },
  markWebhookProcessed: async (id: string) => { Object.assign(m.events.get(id)!, { processed: true, error: null }); },
  writeWebhookPayload: async (id: string, payload: Record<string, unknown>) => { m.events.get(id)!.payload = payload; return true; },
  markWebhookFailed: async (id: string, error: string) => { Object.assign(m.events.get(id)!, { processed: false, error }); },
}));
vi.mock("@/lib/email/send-ledger-store", () => ({ guardedSendTransactionalEmail: m.mail }));
vi.mock("next-intl/server", () => ({
  getTranslations: async ({ locale }: { locale: string }) => (key: string, v?: Record<string, string>) =>
    `${locale}:${key}${v ? ` ${Object.values(v).join(" ")}` : ""}`,
}));

import { POST } from "@/app/api/billing/withdraw/route";
import { reopenAfterFailedRefund } from "@/lib/billing/failed-refund";
import { PLATFORM_OPERATOR } from "@/lib/legal/entity-identity";

const CONTRACT = { id: "row-1", planKey: "person_ai_plus", providerSubscriptionId: "sub_1", providerCustomerId: "cus_1", statement: null };
const DONE = { ok: true, refunded: true, receiptSent: true };
const EVENT = "internal:withdrawal:test:sub_1";
const post = async (body: unknown = { subscription: "row-1", locale: "lt" }) => {
  const res = await POST(new Request("https://labourmarket.ai/api/billing/withdraw", { method: "POST", body: JSON.stringify(body) }));
  return [res.status, await res.json()] as const;
};
const untouched = () => {
  for (const f of [m.withdraw, m.raw, m.mail]) expect(f).not.toHaveBeenCalled();
  expect(m.events.size).toBe(0);
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.user = { id: "person-1", email: "p@example.com" };
  m.portal = { state: "stripe_test", testMode: true };
  m.events.clear();
  m.store = "ok";
  m.own.mockReset().mockResolvedValue({ status: "ok", contracts: [CONTRACT] });
  m.withdraw.mockReset().mockResolvedValue({ ok: true, refunded: true });
  m.raw.mockReset().mockResolvedValue({ ok: true, object: { created: Date.parse("2026-12-20T10:00:00Z") / 1000 } });
  m.mail.mockReset().mockResolvedValue({ status: "sent" });
  return () => { vi.useRealTimers(); vi.restoreAllMocks(); };
});

describe("POST /api/billing/withdraw", () => {
  it("nothing bought (everybody today): refused, no provider, no record, no e-mail", async () => {
    m.own.mockResolvedValue({ status: "ok", contracts: [] });
    expect(await post()).toEqual([403, { ok: false, reason: "not_your_purchase" }]);
    untouched();
  });

  it("refuses a bad body, a signed-out caller, payments off, another person's row and an unreadable list", async () => {
    expect((await post({ subscription: "row-1", amount: 1 }))[0]).toBe(400);
    m.user = null;
    expect((await post())[0]).toBe(401);
    m.user = { id: "person-1", email: "p@example.com" };
    m.portal = { state: "disabled", testMode: false };
    expect((await post())[1].reason).toBe("payments_disabled");
    m.portal = { state: "stripe_test", testMode: true };
    expect((await post({ subscription: "row-2" }))[1].reason).toBe("not_your_purchase");
    m.own.mockResolvedValue({ status: "error" });
    expect((await post())[0]).toBe(503);
    untouched();
  });

  it("records the statement with its time, refunds, ends and e-mails the receipt; a repeat does nothing more", async () => {
    expect(await post()).toEqual([200, DONE]);
    expect(m.events.get(EVENT)).toEqual({
      processed: true, error: null,
      payload: { subscription_id: "sub_1", plan_key: "person_ai_plus", stated_at: "2026-12-23T12:00:00.000Z", refunded: true, receipt: "final" },
    });
    expect(m.withdraw).toHaveBeenCalledWith({ providerSubscriptionId: "sub_1", customerId: "cus_1", ownerId: "person-1" });
    const [message, scope] = m.mail.mock.calls[0];
    expect(scope).toEqual({ kind: "transactional", recipientProfileId: "person-1" });
    expect(message.to).toBe("p@example.com");
    expect(message.text).toMatch(/lt:withdraw\.mailReceived .*2026.*12:00 UTC/);
    expect(message.text).toContain("lt:withdraw.done");
    expect(message.text).toContain(`lt:seller: ${PLATFORM_OPERATOR.name}, lt:companyCode ${PLATFORM_OPERATOR.companyCode}, lt:vatCode ${PLATFORM_OPERATOR.vatCode}`);
    expect(message.text).not.toMatch(/sub_|cus_/);
    expect(await post()).toEqual([200, DONE]);
    expect(m.withdraw).toHaveBeenCalledTimes(1);
    expect(m.mail).toHaveBeenCalledTimes(1);
  });

  it("after day 14 it is refused and nothing is recorded", async () => {
    m.raw.mockResolvedValue({ ok: true, object: { created: Date.parse("2026-12-01T10:00:00Z") / 1000 } });
    expect(await post()).toEqual([409, { ok: false, reason: "withdrawal_period_over" }]);
    expect(m.events.size).toBe(0);
    expect(m.withdraw).not.toHaveBeenCalled();
  });

  it("a refund that fails leaves an open record for the operator; a later press, even after day 14, completes it", async () => {
    m.withdraw.mockResolvedValueOnce({ ok: false, reason: "stripe down" });
    expect(await post()).toEqual([502, { ok: false, reason: "refund_pending" }]);
    expect(m.events.get(EVENT)).toMatchObject({ processed: false, error: "withdrawal_refund_pending: stripe down" });
    expect(m.mail.mock.calls[0][0].text).toContain("lt:withdraw.pending");
    // Pressing again while it is still open does not repeat the same receipt.
    m.withdraw.mockResolvedValueOnce({ ok: false, reason: "payment_not_settled" });
    expect((await post())[1]).toEqual({ ok: false, reason: "refund_pending" });
    expect(m.events.get(EVENT)).toMatchObject({ processed: false, error: "withdrawal_refund_pending: payment_not_settled" });
    expect(m.mail).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2027-02-01T00:00:00Z"));
    expect(await post()).toEqual([200, DONE]);
    expect(m.events.get(EVENT)).toMatchObject({ processed: true, error: null, payload: { stated_at: "2026-12-23T12:00:00.000Z" } });
    expect(m.mail.mock.calls[1][0].text).toContain("lt:withdraw.done");
  });

  it("nothing was or will be charged: the answer and the receipt claim no refund", async () => {
    m.withdraw.mockResolvedValue({ ok: true, refunded: false });
    expect(await post()).toEqual([200, { ok: true, refunded: false, receiptSent: true }]);
    expect(m.mail.mock.calls[0][0].text).toContain("lt:withdraw.doneNoCharge");
    expect(m.mail.mock.calls[0][0].text).not.toMatch(/lt:withdraw\.done(?!NoCharge)/);
  });

  it("no refund without a record or a readable contract time", async () => {
    m.raw.mockResolvedValue({ ok: false, reason: "x" });
    expect((await post())[1].reason).toBe("withdrawal_unavailable");
    m.store = "down";
    expect((await post())[1].reason).toBe("withdrawal_unavailable");
    expect(m.withdraw).not.toHaveBeenCalled();
    expect(m.events.size).toBe(0);
  });

  it("an undelivered receipt never undoes the withdrawal: the record stays open for an operator, and a later press sends it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    m.mail.mockRejectedValueOnce(new Error("smtp"));
    expect(await post()).toEqual([200, { ...DONE, receiptSent: false }]);
    expect(m.events.get(EVENT)).toMatchObject({ processed: false, error: "withdrawal_done: receipt_not_sent", payload: { refunded: true } });
    m.mail.mockResolvedValueOnce({ status: "failed", reason: "rate_limited" });
    expect((await post())[1]).toEqual({ ...DONE, receiptSent: false });
    // "logged": the adapter wrote it to its log and nothing left the machine.
    m.mail.mockResolvedValueOnce({ status: "logged" });
    expect((await post())[1]).toEqual({ ...DONE, receiptSent: false });
    expect(await post()).toEqual([200, DONE]);
    expect(m.events.get(EVENT)).toMatchObject({ processed: true, error: null });
    expect(m.mail).toHaveBeenCalledTimes(4);
    // Only the receipt was missing: the money is not touched again.
    expect(m.withdraw).toHaveBeenCalledTimes(1);
  });

  it("a receipt missing on a withdrawal that is still open is named in its record", async () => {
    m.user = { id: "person-1", email: "" };
    m.withdraw.mockResolvedValue({ ok: false, reason: "refund_processing" });
    expect((await post())[1].reason).toBe("refund_pending");
    expect(m.events.get(EVENT)!.error).toBe("withdrawal_refund_pending: receipt_not_sent: refund_processing");
  });
});

describe("a refund that fails after Stripe had accepted it", () => {
  const failed = (o: Record<string, unknown> = {}) => ({
    id: "re_1", status: "failed", metadata: { lm_purpose: "consumer_withdrawal", lm_subscription_id: "sub_1" }, ...o,
  });

  it("opens the closed record again; the next press settles it and sends a new receipt", async () => {
    await post();
    expect(await reopenAfterFailedRefund(failed(), true)).toBe("reopened");
    expect(m.events.get(EVENT)).toEqual({
      processed: false, error: "withdrawal_refund_failed",
      payload: { subscription_id: "sub_1", plan_key: "person_ai_plus", stated_at: "2026-12-23T12:00:00.000Z" },
    });
    expect(await post()).toEqual([200, DONE]);
    expect(m.withdraw).toHaveBeenCalledTimes(2);
    expect(m.mail).toHaveBeenCalledTimes(2);
  });

  it("leaves every other refund alone, and asks for the event again while the record cannot be read", async () => {
    await post();
    expect(await reopenAfterFailedRefund(failed({ metadata: {} }), true)).toBe("not_ours");
    expect(await reopenAfterFailedRefund(failed({ metadata: null }), true)).toBe("not_ours");
    // The other mode has its own record.
    expect(await reopenAfterFailedRefund(failed(), false)).toBe("retry");
    m.store = "down";
    expect(await reopenAfterFailedRefund(failed(), true)).toBe("retry");
    expect(m.events.get(EVENT)!.processed).toBe(true);
  });
});
