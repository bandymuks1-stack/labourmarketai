/**
 * OI-190 — the webhook route's billing notices and dispute link.
 *
 *   - each event maps to its ONE notice, sent only after the event's own
 *     processing succeeded;
 *   - idempotency is the existing event-id record: a `duplicate-processed`
 *     replay sends nothing, a failed processing sends nothing (the Stripe retry
 *     that follows is the one that sends);
 *   - a dispute is linked to the charge's customer BEFORE it is recorded; a
 *     transient provider failure records nothing and answers non-2xx.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: vi.fn() }));
const billingCfg = vi.hoisted(() => ({ state: "stripe_live" as string, testMode: false }));
vi.mock("@/lib/billing/config", () => ({ getBillingConfig: () => billingCfg, billingStripeTaxEnabled: () => false }));
vi.mock("@/lib/billing/subscription-store", () => ({
  recordWebhookEvent: vi.fn(),
  markWebhookProcessed: vi.fn(),
  markWebhookFailed: vi.fn(),
  markWebhookReview: vi.fn(),
  upsertSubscription: vi.fn(),
  applyInvoicePayment: vi.fn(),
  readSubscriptionState: vi.fn(async () => ({ status: "none" })),
}));
vi.mock("@/lib/billing/checkout-operations-store", () => ({
  completeCheckoutOperationBySession: vi.fn(async () => "ok"),
  expireCheckoutOperationBySession: vi.fn(async () => "ok"),
}));
vi.mock("@/lib/billing/billing-notices", () => ({ sendBillingNotice: vi.fn(async () => ({ kind: "sent", recipients: 1 })) }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));

import { getBillingProvider } from "@/lib/billing/provider";
import {
  applyInvoicePayment,
  markWebhookFailed,
  markWebhookProcessed,
  recordWebhookEvent,
} from "@/lib/billing/subscription-store";
import { sendBillingNotice } from "@/lib/billing/billing-notices";
import { POST } from "@/app/api/billing/webhook/route";

const record = vi.mocked(recordWebhookEvent);
const processed = vi.mocked(markWebhookProcessed);
const failed = vi.mocked(markWebhookFailed);
const invoicePay = vi.mocked(applyInvoicePayment);
const send = vi.mocked(sendBillingNotice);

const HOSTED = "https://invoice.stripe.com/i/acct_1/live_abc";
const retrieveChargeCustomer = vi.fn();

function withEvent(event: unknown): void {
  vi.mocked(getBillingProvider).mockResolvedValue({
    id: "stripe_live",
    active: true,
    constructWebhookEvent: vi.fn().mockResolvedValue(event),
    retrieveChargeCustomer,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
}

function post(): Promise<Response> {
  return POST(
    new Request("http://localhost/api/billing/webhook", {
      method: "POST",
      body: "{}",
      headers: { "stripe-signature": "t=1,v1=deadbeef" },
    }),
  );
}

const invoiceEvent = (type: string, over: Record<string, unknown> = {}) => ({
  id: `evt_${type}`,
  type,
  testMode: false,
  created: 100,
  object: {
    id: "in_1",
    customer: "cus_1",
    amount_paid: 9900,
    hosted_invoice_url: HOSTED,
    parent: { subscription_details: { subscription: "sub_1" } },
    ...over,
  },
});

const disputeEvent = (type: string, status: string) => ({
  id: `evt_${type}_${status}`,
  type,
  testMode: false,
  created: 200,
  object: { id: "dp_1", charge: "ch_1", status, reason: "fraudulent", amount: 9900, currency: "eur" },
});

beforeEach(() => {
  vi.clearAllMocks();
  billingCfg.state = "stripe_live";
  billingCfg.testMode = false;
  record.mockResolvedValue("ok");
  invoicePay.mockResolvedValue("ok");
  processed.mockResolvedValue();
  failed.mockResolvedValue();
  retrieveChargeCustomer.mockResolvedValue({ ok: true, customerId: "cus_1" });
});

describe("webhook → billing notice mapping", () => {
  it.each([
    ["invoice.paid", "payment_succeeded", HOSTED],
    ["invoice.payment_failed", "payment_failed", HOSTED],
    ["invoice.upcoming", "renewal_upcoming", null],
  ] as const)("%s → %s", async (type, kind, link) => {
    withEvent(invoiceEvent(type));
    const res = await post();
    expect(res.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      { kind, providerCustomerId: "cus_1", providerSubscriptionId: "sub_1", hostedInvoiceUrl: link, billingEmail: null },
      // N4: the event id makes the send at most once per event.
      { testMode: false, eventId: `evt_${type}` },
    );
    expect(processed).toHaveBeenCalledWith(`evt_${type}`);
  });

  it("invoice.upcoming moves no state", async () => {
    withEvent(invoiceEvent("invoice.upcoming"));
    await post();
    expect(invoicePay).not.toHaveBeenCalled();
  });

  it("invoice.payment_succeeded (Stripe's twin of invoice.paid) sends nothing", async () => {
    withEvent(invoiceEvent("invoice.payment_succeeded"));
    await post();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["charge.dispute.created", "needs_response", "dispute_opened"],
    ["charge.dispute.closed", "won", "dispute_won"],
    ["charge.dispute.closed", "lost", "dispute_lost"],
  ] as const)("%s (%s) → %s, and the record carries the linked customer", async (type, status, kind) => {
    withEvent(disputeEvent(type, status));
    const res = await post();
    expect(res.status).toBe(200);
    expect(retrieveChargeCustomer).toHaveBeenCalledWith("ch_1");
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          summary: expect.objectContaining({ disputeId: "dp_1", status, providerCustomerId: "cus_1" }),
        }),
      }),
    );
    expect(send).toHaveBeenCalledWith(
      { kind, providerCustomerId: "cus_1", hostedInvoiceUrl: null },
      { testMode: false, eventId: `evt_${type}_${status}` },
    );
    expect(invoicePay).not.toHaveBeenCalled();
  });
});

describe("idempotency — the existing event-id record", () => {
  it("a duplicate-processed replay sends nothing", async () => {
    withEvent(invoiceEvent("invoice.paid"));
    record.mockResolvedValue("duplicate-processed");
    const res = await post();
    expect((await res.json()).duplicate).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });

  it("a failed processing sends nothing and keeps the record open for Stripe's retry", async () => {
    withEvent(invoiceEvent("invoice.payment_failed"));
    invoicePay.mockResolvedValue("error");
    const res = await post();
    expect(res.status).toBe(500);
    expect(send).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalled();
  });

  it("a stale (out-of-order) invoice event sends nothing", async () => {
    withEvent(invoiceEvent("invoice.payment_failed"));
    invoicePay.mockResolvedValue("stale-event");
    await post();
    expect(send).not.toHaveBeenCalled();
  });

  it("a notice failure never fails the webhook", async () => {
    withEvent(invoiceEvent("invoice.paid"));
    send.mockResolvedValueOnce({ kind: "failed", reason: "provider_status_500" });
    const res = await post();
    expect(res.status).toBe(200);
    expect(processed).toHaveBeenCalled();
  });
});

describe("dispute link", () => {
  it("a transient provider failure records nothing and answers 500 (Stripe redelivers)", async () => {
    withEvent(disputeEvent("charge.dispute.created", "needs_response"));
    retrieveChargeCustomer.mockResolvedValue({ ok: false, reason: "rate_limited", retryable: true });
    const res = await post();
    expect(res.status).toBe(500);
    expect((await res.json()).reason).toBe("dispute_link_failed");
    expect(record).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("a charge without a customer is recorded unlinked (holds nothing)", async () => {
    withEvent(disputeEvent("charge.dispute.created", "needs_response"));
    retrieveChargeCustomer.mockResolvedValue({ ok: true, customerId: null });
    const res = await post();
    expect(res.status).toBe(200);
    const payload = record.mock.calls[0]![0].payload as { summary: Record<string, unknown> };
    expect(payload.summary).not.toHaveProperty("providerCustomerId");
  });
});
