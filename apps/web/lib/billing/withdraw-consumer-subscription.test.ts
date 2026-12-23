/** The adapter's withdrawal (FN-7.31) against a fake Stripe SDK: what is refunded, what is ended, what is refused. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  log: [] as string[],
  sub: {} as Record<string, unknown>,
  invoices: { data: [] as Record<string, unknown>[], has_more: false },
  payments: {} as Record<string, unknown[]>,
  refunded: new Set<string>(),
  refund: vi.fn(), cancel: vi.fn(),
}));
vi.mock("stripe", () => ({
  default: class {
    subscriptions = { retrieve: async () => s.sub, cancel: s.cancel };
    invoices = { list: async () => s.invoices };
    invoicePayments = { list: async (p: { invoice: string }) => ({ data: s.payments[p.invoice] ?? [], has_more: false }) };
    paymentIntents = { retrieve: async (id: string) => ({ id, latest_charge: { id: `ch_${id}`, refunded: s.refunded.has(id) } }) };
    refunds = { create: s.refund };
  },
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: "stripe_test", testMode: true }),
  requireStripeSecret: () => "sk_test_x",
}));
import { createStripeProvider } from "@/lib/billing/providers/stripe-test";

const withdraw = () =>
  createStripeProvider().withdrawConsumerSubscription!({ providerSubscriptionId: "sub_1", customerId: "cus_1", ownerId: "person-1" });
const pay = (id: string) => ({ payment: { type: "payment_intent", payment_intent: id } });

beforeEach(() => {
  s.log = [];
  s.sub = {
    id: "sub_1", livemode: false, customer: "cus_1", status: "active",
    metadata: { owner_id: "person-1", canonical_plan_key: "person_ai_plus" },
  };
  s.invoices = { data: [{ id: "in_1", amount_paid: 299 }, { id: "in_0", amount_paid: 0 }], has_more: false };
  s.payments = { in_1: [pay("pi_1")] };
  s.refunded.clear();
  s.refund.mockReset().mockImplementation(async (p: { payment_intent: string }) => {
    s.log.push(`refund ${p.payment_intent}`);
    s.refunded.add(p.payment_intent);
    return { status: "succeeded" };
  });
  s.cancel.mockReset().mockImplementation(async () => { s.log.push("cancel"); s.sub = { ...s.sub, status: "canceled" }; });
});

describe("withdrawConsumerSubscription", () => {
  it("refunds the paid invoice in full, then ends the add-on now; a repeat neither refunds nor ends twice", async () => {
    expect(await withdraw()).toEqual({ ok: true });
    expect(s.log).toEqual(["refund pi_1", "cancel"]);
    expect(s.refund.mock.calls[0][0]).not.toHaveProperty("amount");
    expect(await withdraw()).toEqual({ ok: true });
    expect(s.log).toEqual(["refund pi_1", "cancel"]);
  });

  it("a renewal paid inside the period is refunded too", async () => {
    s.invoices.data.push({ id: "in_2", amount_paid: 299 });
    s.payments.in_2 = [pay("pi_2")];
    expect(await withdraw()).toEqual({ ok: true });
    expect(s.log).toEqual(["refund pi_1", "refund pi_2", "cancel"]);
  });

  it.each([
    ["an organization's plan", { metadata: { owner_id: "person-1", canonical_plan_key: "company_pilot" } }],
    ["an organization's subscription", { metadata: { owner_id: "person-1", canonical_plan_key: "person_ai_plus", organization_id: "o" } }],
    ["another person's", { metadata: { owner_id: "person-2", canonical_plan_key: "person_ai_plus" } }],
    ["another customer's", { customer: "cus_2" }],
    ["the other mode's", { livemode: true }],
  ])("%s: refused, nothing refunded or ended", async (_name, over) => {
    s.sub = { ...s.sub, ...over };
    expect(await withdraw()).toEqual({ ok: false, reason: "not_a_person_purchase" });
    expect(s.log).toEqual([]);
  });

  it("money that cannot be traced, or a refused refund, never ends the add-on as if refunded", async () => {
    s.payments = {};
    expect(await withdraw()).toEqual({ ok: false, reason: "payment_not_found" });
    s.payments = { in_1: [pay("pi_1")] };
    s.refund.mockResolvedValueOnce({ status: "failed" });
    expect(await withdraw()).toEqual({ ok: false, reason: "refund_not_accepted" });
    s.refund.mockRejectedValueOnce(new Error("no permission"));
    expect(await withdraw()).toEqual({ ok: false, reason: "no permission" });
    expect(s.cancel).not.toHaveBeenCalled();
  });

  it("a second press that loses the race (already refunded) still ends well", async () => {
    s.refund.mockRejectedValueOnce(Object.assign(new Error("already"), { code: "charge_already_refunded" }));
    expect(await withdraw()).toEqual({ ok: true });
    expect(s.cancel).toHaveBeenCalledTimes(1);
  });
});
