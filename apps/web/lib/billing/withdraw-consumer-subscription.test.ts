/** The adapter's withdrawal (FN-7.31) against a fake Stripe SDK: what is refunded, what is ended, what is refused. */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Invoice = { id: string; status: string; total: number; amount_paid: number };
type Payment = { status: string; payment: { type: string; payment_intent: string } };
type Refund = { payment_intent: string; amount: number; status: string };
const s = vi.hoisted(() => ({
  log: [] as string[],
  sub: {} as Record<string, unknown>,
  invoices: { data: [] as Invoice[], has_more: false },
  payments: {} as Record<string, Payment[]>,
  /** PaymentIntent status by id; a succeeded one took 299. */
  intents: {} as Record<string, string>,
  refunds: [] as Refund[],
  refund: vi.fn(), cancel: vi.fn(), voidInvoice: vi.fn(),
}));
// The fake honours every filter the adapter sends, as Stripe does.
vi.mock("stripe", () => ({
  default: class {
    subscriptions = { retrieve: async () => s.sub, cancel: s.cancel };
    invoices = {
      list: async (p: { status?: string }) => ({ ...s.invoices, data: s.invoices.data.filter((i) => !p.status || i.status === p.status) }),
      voidInvoice: s.voidInvoice,
    };
    invoicePayments = {
      list: async (p: { invoice: string; status?: string }) =>
        ({ data: (s.payments[p.invoice] ?? []).filter((x) => !p.status || x.status === p.status), has_more: false }),
    };
    paymentIntents = {
      retrieve: async (id: string) => ({
        id, status: s.intents[id], latest_charge: s.intents[id] === "succeeded" ? { id: `ch_${id}`, amount_captured: 299 } : null,
      }),
    };
    refunds = {
      create: s.refund,
      list: async (p: { payment_intent: string }) => ({ data: s.refunds.filter((r) => r.payment_intent === p.payment_intent), has_more: false }),
    };
  },
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: "stripe_test", testMode: true }),
  requireStripeSecret: () => "sk_test_x",
}));
import { createStripeProvider } from "@/lib/billing/providers/stripe-test";

const withdraw = () =>
  createStripeProvider().withdrawConsumerSubscription!({ providerSubscriptionId: "sub_1", customerId: "cus_1", ownerId: "person-1" });
const pay = (id: string, status = "paid"): Payment => ({ status, payment: { type: "payment_intent", payment_intent: id } });
const paid = (id: string): Invoice => ({ id, status: "paid", total: 299, amount_paid: 299 });
const unpaid = (id: string, status = "open"): Invoice => ({ id, status, total: 299, amount_paid: 0 });
const accept = (status: string) => async (p: { payment_intent: string }) => {
  s.log.push(`refund ${p.payment_intent}`);
  s.refunds.push({ payment_intent: p.payment_intent, amount: 299, status });
  return { status };
};

beforeEach(() => {
  s.log = [];
  s.sub = {
    id: "sub_1", livemode: false, customer: "cus_1", status: "active",
    metadata: { owner_id: "person-1", canonical_plan_key: "person_ai_plus" },
  };
  s.invoices = { data: [paid("in_1"), { id: "in_0", status: "paid", total: 0, amount_paid: 0 }], has_more: false };
  s.payments = { in_1: [pay("pi_1")] };
  s.intents = { pi_1: "succeeded" };
  s.refunds = [];
  s.refund.mockReset().mockImplementation(accept("succeeded"));
  s.voidInvoice.mockReset().mockImplementation(async (id: string) => {
    s.log.push(`void ${id}`);
    return Object.assign(s.invoices.data.find((i) => i.id === id)!, { status: "void" });
  });
  s.cancel.mockReset().mockImplementation(async () => { s.log.push("cancel"); s.sub = { ...s.sub, status: "canceled" }; });
});

describe("withdrawConsumerSubscription", () => {
  it("refunds the paid invoice in full, then ends the add-on now; a repeat neither refunds nor ends twice", async () => {
    expect(await withdraw()).toEqual({ ok: true, refunded: true });
    expect(s.log).toEqual(["refund pi_1", "cancel"]);
    expect(s.refund.mock.calls[0][0]).not.toHaveProperty("amount");
    expect(s.refund.mock.calls[0][0].metadata).toEqual({ lm_purpose: "consumer_withdrawal", lm_subscription_id: "sub_1" });
    expect(await withdraw()).toEqual({ ok: true, refunded: true });
    expect(s.log).toEqual(["refund pi_1", "cancel"]);
  });

  it("a renewal paid inside the period is refunded too", async () => {
    s.invoices.data.push(paid("in_2"));
    s.payments.in_2 = [pay("pi_2")];
    s.intents.pi_2 = "succeeded";
    expect(await withdraw()).toEqual({ ok: true, refunded: true });
    expect(s.log).toEqual(["refund pi_1", "refund pi_2", "cancel"]);
  });

  it.each(["processing", "requires_capture", "succeeded"])(
    "an open invoice whose payment is %s: never a success, nothing voided or ended; once paid, the next press refunds it",
    async (status) => {
      s.invoices.data = [unpaid("in_1")];
      s.payments = { in_1: [pay("pi_1", "open")] };
      s.intents.pi_1 = status;
      expect(await withdraw()).toEqual({ ok: false, reason: "payment_not_settled" });
      expect(s.log).toEqual([]);
      s.invoices.data = [paid("in_1")];
      s.payments = { in_1: [pay("pi_1")] };
      s.intents.pi_1 = "succeeded";
      expect(await withdraw()).toEqual({ ok: true, refunded: true });
      expect(s.log).toEqual(["refund pi_1", "cancel"]);
    },
  );

  it.each([
    ["open", "requires_payment_method"], ["open", "requires_action"], ["uncollectible", "canceled"], ["open", null],
  ])("an %s invoice nobody is paying (%s) is voided, then the add-on ends; no refund is claimed", async (status, intent) => {
    s.invoices.data = [unpaid("in_1", status)];
    s.payments = intent ? { in_1: [pay("pi_1", "open")] } : {};
    if (intent) s.intents.pi_1 = intent;
    expect(await withdraw()).toEqual({ ok: true, refunded: false });
    expect(s.log).toEqual(["void in_1", "cancel"]);
    expect(await withdraw()).toEqual({ ok: true, refunded: false });
    expect(s.log).toEqual(["void in_1", "cancel"]);
  });

  it("a voided invoice whose payment is still moving is not proof; an add-on that voiding already ended is not ended twice", async () => {
    s.invoices.data = [unpaid("in_1", "void")];
    s.payments = { in_1: [pay("pi_1", "open")] };
    s.intents.pi_1 = "processing";
    expect(await withdraw()).toEqual({ ok: false, reason: "payment_not_settled" });
    s.intents.pi_1 = "requires_payment_method";
    s.invoices.data = [unpaid("in_1")];
    s.voidInvoice.mockImplementationOnce(async () => {
      s.sub = { ...s.sub, status: "incomplete_expired" };
      return { status: "void" };
    });
    expect(await withdraw()).toEqual({ ok: true, refunded: false });
    expect(s.cancel).not.toHaveBeenCalled();
  });

  it("only a zero invoice: ended, and no refund is claimed", async () => {
    s.invoices.data = [{ id: "in_0", status: "paid", total: 0, amount_paid: 0 }];
    expect(await withdraw()).toEqual({ ok: true, refunded: false });
    expect(s.log).toEqual(["cancel"]);
  });

  it("a paid month is refunded even while the next one is still being paid; the whole is not done yet", async () => {
    s.invoices.data = [unpaid("in_2"), paid("in_1")];
    s.payments.in_2 = [pay("pi_2", "open")];
    s.intents.pi_2 = "processing";
    expect(await withdraw()).toEqual({ ok: false, reason: "payment_not_settled" });
    expect(s.log).toEqual(["refund pi_1"]);
  });

  it("proves nothing, claims nothing: no invoice, a draft, a part-paid one, more than one page, a void that did not take", async () => {
    s.invoices.data = [];
    expect(await withdraw()).toEqual({ ok: false, reason: "no_invoice" });
    s.invoices.data = [unpaid("in_1", "draft")];
    expect(await withdraw()).toEqual({ ok: false, reason: "invoice_not_final" });
    s.payments = {};
    s.invoices.data = [{ ...unpaid("in_1"), amount_paid: 100 }];
    expect(await withdraw()).toEqual({ ok: false, reason: "payment_not_settled" });
    s.invoices = { data: [paid("in_1")], has_more: true };
    expect(await withdraw()).toEqual({ ok: false, reason: "too_many_invoices" });
    s.invoices = { data: [unpaid("in_1")], has_more: false };
    s.voidInvoice.mockResolvedValueOnce({ status: "open" });
    expect(await withdraw()).toEqual({ ok: false, reason: "invoice_not_voided" });
    s.voidInvoice.mockRejectedValueOnce(new Error("invoice is paid"));
    expect(await withdraw()).toEqual({ ok: false, reason: "invoice is paid" });
    expect(s.log).toEqual([]);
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
    s.invoices.data[0].amount_paid = 0;
    expect(await withdraw()).toEqual({ ok: false, reason: "payment_not_found" });
    s.invoices.data[0].amount_paid = 299;
    s.refund.mockImplementationOnce(accept("failed"));
    expect(await withdraw()).toEqual({ ok: false, reason: "refund_not_accepted" });
    s.refund.mockRejectedValueOnce(new Error("no permission"));
    expect(await withdraw()).toEqual({ ok: false, reason: "no permission" });
    expect(s.cancel).not.toHaveBeenCalled();
    // A failed refund counts for nothing: the next press makes a new one.
    expect(await withdraw()).toEqual({ ok: true, refunded: true });
    expect(s.log).toEqual(["refund pi_1", "refund pi_1", "cancel"]);
  });

  it("a refund Stripe is still moving: the add-on ends, but it is not a success until the money has gone", async () => {
    s.refund.mockImplementationOnce(accept("pending"));
    expect(await withdraw()).toEqual({ ok: false, reason: "refund_processing" });
    expect(s.log).toEqual(["refund pi_1", "cancel"]);
    s.refunds[0].status = "succeeded";
    expect(await withdraw()).toEqual({ ok: true, refunded: true });
    expect(s.log).toEqual(["refund pi_1", "cancel"]);
  });

  it("a second press that loses the race (already refunded) still ends well; the error alone proves nothing", async () => {
    const already = () => Object.assign(new Error("already"), { code: "charge_already_refunded" });
    s.refund.mockRejectedValueOnce(already());
    expect(await withdraw()).toEqual({ ok: false, reason: "refund_not_accepted" });
    s.refund.mockImplementationOnce(async (p: { payment_intent: string }) => {
      s.refunds.push({ payment_intent: p.payment_intent, amount: 299, status: "succeeded" });
      throw already();
    });
    expect(await withdraw()).toEqual({ ok: true, refunded: true });
    expect(s.cancel).toHaveBeenCalledTimes(1);
  });
});
