import { describe, expect, it } from "vitest";

import { billingNoticeFor } from "./billing-notice-core";
import {
  BILLING_NOTICE_LOCALES,
  billingHoldNotice,
  billingNoticeLocaleFor,
  buildBillingNoticeEmail,
  type BillingNoticeKind,
} from "./billing-notice-copy";
import { safeHostedInvoiceUrl, summarizePaidInvoice, summarizeRecordedEvent } from "./webhook-core";

const HOSTED = "https://invoice.stripe.com/i/acct_1/test_abc";
const invoice = (over: Record<string, unknown> = {}) => ({
  id: "in_1",
  customer: "cus_1",
  amount_paid: 9900,
  hosted_invoice_url: HOSTED,
  parent: { subscription_details: { subscription: "sub_1" } },
  ...over,
});

describe("webhook event → billing notice (OI-190)", () => {
  it("invoice.paid with money → payment_succeeded with Stripe's hosted invoice", () => {
    expect(billingNoticeFor("invoice.paid", invoice(), null)).toEqual({
      kind: "payment_succeeded",
      providerCustomerId: "cus_1",
      providerSubscriptionId: "sub_1",
      hostedInvoiceUrl: HOSTED,
      billingEmail: null,
    });
  });

  it("a zero-amount invoice (trial start) is not a payment → no notice", () => {
    expect(billingNoticeFor("invoice.paid", invoice({ amount_paid: 0 }), null)).toBeNull();
  });

  it("invoice.payment_succeeded sends nothing (invoice.paid is the one e-mail per payment)", () => {
    expect(billingNoticeFor("invoice.payment_succeeded", invoice(), null)).toBeNull();
  });

  it("invoice.payment_failed → payment_failed", () => {
    expect(billingNoticeFor("invoice.payment_failed", invoice({ amount_paid: 0 }), null)).toEqual({
      kind: "payment_failed",
      providerCustomerId: "cus_1",
      providerSubscriptionId: "sub_1",
      hostedInvoiceUrl: HOSTED,
      billingEmail: null,
    });
  });

  it("invoice.upcoming → renewal_upcoming, never with a link (a preview has no page)", () => {
    expect(billingNoticeFor("invoice.upcoming", invoice(), null)).toEqual({
      kind: "renewal_upcoming",
      providerCustomerId: "cus_1",
      providerSubscriptionId: "sub_1",
      hostedInvoiceUrl: null,
      billingEmail: null,
    });
  });

  it("an invoice carries Stripe's billing e-mail as the billing contact", () => {
    expect(billingNoticeFor("invoice.paid", invoice({ customer_email: "billing@example.test" }), null)?.billingEmail).toBe(
      "billing@example.test",
    );
  });

  it("dispute created / won / warning_closed / lost map to their notices, by the linked customer", () => {
    const s = (status: string) => ({ disputeId: "dp_1", status, providerCustomerId: "cus_9" });
    expect(billingNoticeFor("charge.dispute.created", {}, s("needs_response"))?.kind).toBe("dispute_opened");
    expect(billingNoticeFor("charge.dispute.closed", {}, s("won"))?.kind).toBe("dispute_won");
    expect(billingNoticeFor("charge.dispute.closed", {}, s("warning_closed"))?.kind).toBe("dispute_won");
    expect(billingNoticeFor("charge.dispute.closed", {}, s("lost"))).toEqual({
      kind: "dispute_lost",
      providerCustomerId: "cus_9",
      hostedInvoiceUrl: null,
    });
  });

  it("cancellation (terms v4 M3): once when cancel_at_period_end turns on, and when the subscription ends", () => {
    const sub = (over: Record<string, unknown> = {}) => ({ id: "sub_1", customer: "cus_1", cancel_at_period_end: true, ...over });
    expect(billingNoticeFor("customer.subscription.updated", sub(), null, { cancel_at_period_end: false })).toEqual({
      kind: "cancellation_scheduled",
      providerCustomerId: "cus_1",
      providerSubscriptionId: "sub_1",
      hostedInvoiceUrl: null,
    });
    // any other update (no change of the flag, or the flag turned off) sends nothing
    expect(billingNoticeFor("customer.subscription.updated", sub(), null, { items: {} })).toBeNull();
    expect(billingNoticeFor("customer.subscription.updated", sub(), null, null)).toBeNull();
    expect(billingNoticeFor("customer.subscription.updated", sub({ cancel_at_period_end: false }), null, { cancel_at_period_end: true })).toBeNull();
    expect(billingNoticeFor("customer.subscription.deleted", sub({ status: "canceled" }), null)?.kind).toBe("subscription_ended");
  });

  it("terms v4 M13: the FIRST paid invoice states the accepted terms version and hash; later ones do not", () => {
    const first = billingNoticeFor("invoice.paid", invoice({ billing_reason: "subscription_create" }), null);
    expect(first?.firstPayment).toBe(true);
    expect(billingNoticeFor("invoice.paid", invoice({ billing_reason: "subscription_cycle" }), null)?.firstPayment).toBeUndefined();
    for (const locale of BILLING_NOTICE_LOCALES) {
      const withTerms = buildBillingNoticeEmail({
        kind: "payment_succeeded",
        locale,
        accountUrl: "https://labourmarket.ai/en/dashboard/account",
        invoiceUrl: HOSTED,
        testMode: false,
        terms: { version: "2026-11-29.v3-draft", sha256: "a".repeat(64) },
      });
      expect(withTerms.text).toContain("2026-11-29.v3-draft");
      expect(withTerms.text).toContain("a".repeat(64));
      const without = buildBillingNoticeEmail({ kind: "payment_succeeded", locale, accountUrl: "x", invoiceUrl: HOSTED, testMode: false });
      expect(without.text).not.toContain("SHA-256");
    }
  });

  it("other events → no notice", () => {
    for (const t of ["customer.subscription.updated", "checkout.session.completed", "charge.refunded"]) {
      expect(billingNoticeFor(t, invoice(), null)).toBeNull();
    }
  });

  it("only a https stripe.com link is ever carried", () => {
    expect(safeHostedInvoiceUrl(HOSTED)).toBe(HOSTED);
    expect(safeHostedInvoiceUrl("http://invoice.stripe.com/x")).toBeNull();
    expect(safeHostedInvoiceUrl("https://stripe.com.evil.example/x")).toBeNull();
    expect(safeHostedInvoiceUrl("javascript:alert(1)")).toBeNull();
    expect(billingNoticeFor("invoice.paid", invoice({ hosted_invoice_url: "https://evil.example/x" }), null)?.hostedInvoiceUrl).toBeNull();
  });
});

describe("paid-invoice record summary (the lost-dispute repayment evidence)", () => {
  it("ids and paid flag only — no amount, no invoice id (reconciliation keys on that)", () => {
    expect(summarizePaidInvoice(invoice())).toEqual({
      providerCustomerId: "cus_1",
      providerSubscriptionId: "sub_1",
      paid: true,
    });
    expect(summarizeRecordedEvent("invoice.paid", invoice())).not.toHaveProperty("invoiceId");
    expect(summarizeRecordedEvent("invoice.payment_succeeded", invoice())).toBeNull();
    expect(summarizeRecordedEvent("invoice.payment_failed", invoice())).toBeNull();
  });
});

describe("billing notice copy — every active locale", () => {
  const kinds: BillingNoticeKind[] = [
    "payment_succeeded",
    "payment_failed",
    "renewal_upcoming",
    "dispute_opened",
    "dispute_won",
    "dispute_lost",
    "cancellation_scheduled",
    "subscription_ended",
  ];

  it("covers lt en ru nl de pl sv da; any other code falls back to English", () => {
    expect([...BILLING_NOTICE_LOCALES].sort()).toEqual(["da", "de", "en", "lt", "nl", "pl", "ru", "sv"]);
    expect(billingNoticeLocaleFor("pl-PL")).toBe("pl");
    expect(billingNoticeLocaleFor("da-DK")).toBe("da");
    expect(billingNoticeLocaleFor("no")).toBe("en");
    expect(billingNoticeLocaleFor(null)).toBe("en");
  });

  it.each([...BILLING_NOTICE_LOCALES])("%s: every notice renders, links the account page, holds no price", (locale) => {
    for (const kind of kinds) {
      const e = buildBillingNoticeEmail({
        kind,
        locale,
        accountUrl: `https://labourmarket.ai/${locale}/dashboard/account`,
        invoiceUrl: HOSTED,
        testMode: false,
      });
      expect(e.subject.length).toBeGreaterThan(5);
      expect(e.text).toContain(`https://labourmarket.ai/${locale}/dashboard/account`);
      expect(e.text).not.toMatch(/\{(invoice|account)\}/);
      expect(e.text).not.toMatch(/€|\bEUR\b|\d+[.,]\d{2}/);
      if (kind === "payment_succeeded" || kind === "payment_failed") expect(e.text).toContain(HOSTED);
    }
    expect(billingHoldNotice("open", locale).length).toBeGreaterThan(20);
    expect(billingHoldNotice("lost_unpaid", locale).length).toBeGreaterThan(20);
  });

  it("no hosted invoice → the invoice line is dropped, not left empty", () => {
    const e = buildBillingNoticeEmail({
      kind: "payment_succeeded",
      locale: "en",
      accountUrl: "https://labourmarket.ai/en/dashboard/account",
      invoiceUrl: null,
      testMode: false,
    });
    expect(e.text).not.toContain("Invoice and receipt");
  });

  it("a TEST-mode event is marked in the subject", () => {
    const e = buildBillingNoticeEmail({
      kind: "payment_failed",
      locale: "lt",
      accountUrl: "https://labourmarket.ai/lt/dashboard/account",
      invoiceUrl: null,
      testMode: true,
    });
    expect(e.subject.startsWith("[TESTAS]")).toBe(true);
  });
});
