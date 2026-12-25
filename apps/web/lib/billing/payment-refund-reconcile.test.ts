/**
 * Review of #4053 — the PURE model of refund reconciliation (purchase-kind-core).
 * The database applies the same rules in one transaction (20261214120000; real
 * PostgreSQL proof: scripts/db-proof/billing-payment-atomicity-v1.sh):
 *   - every refund with a payment intent is recorded, full or partial;
 *   - the state is monotonic and order-independent (replays, late events);
 *   - refund-then-checkout and checkout-then-refund end in the same state;
 *   - only a FULL refund ends, and only the person's one-time row paid by
 *     THAT payment intent; a subscription-invoice refund touches nothing else.
 */
import { describe, expect, it } from "vitest";

import {
  decidePaymentRefund,
  mergeRefundState,
  reconcileOneTimeRow,
  type PaymentRefundState,
} from "@/lib/billing/purchase-kind-core";

const full: PaymentRefundState = { amountRefundedCents: 990, fullyRefunded: true };
const partial: PaymentRefundState = { amountRefundedCents: 100, fullyRefunded: false };
const oneTime = (over: Partial<Parameters<typeof reconcileOneTimeRow>[0]> = {}) => ({
  kind: "one_time", status: "active", providerPaymentIntentId: "pi_1", organizationId: null, ...over,
});

describe("decidePaymentRefund — every refund with a payment intent is recorded", () => {
  it("full and partial both record", () => {
    expect(decidePaymentRefund({ fullyRefunded: true, paymentIntentId: "pi_1", amountRefundedCents: 990, currency: "eur" })).toMatchObject({ record: true, fullyRefunded: true });
    expect(decidePaymentRefund({ fullyRefunded: false, paymentIntentId: "pi_1", amountRefundedCents: 100, currency: "eur" })).toMatchObject({ record: true, fullyRefunded: false, amountRefundedCents: 100 });
  });
  it("a negative or absent amount is recorded as 0, never below", () => {
    expect(decidePaymentRefund({ paymentIntentId: "pi_1", amountRefundedCents: -5 })).toMatchObject({ amountRefundedCents: 0 });
    expect(decidePaymentRefund({ paymentIntentId: "pi_1" })).toMatchObject({ amountRefundedCents: 0, fullyRefunded: false, currency: null });
  });
});

describe("mergeRefundState — monotonic, idempotent, order-independent", () => {
  it("a replay of the same event changes nothing", () => {
    const once = mergeRefundState(null, full);
    expect(mergeRefundState(once, full)).toEqual(once);
  });
  it("an older smaller event delivered late never lowers the amount, never un-refunds", () => {
    expect(mergeRefundState(full, partial)).toEqual(full);
    expect(mergeRefundState({ amountRefundedCents: 300, fullyRefunded: false }, partial)).toEqual({ amountRefundedCents: 300, fullyRefunded: false });
  });
  it("any delivery order ends in the same state", () => {
    const events = [partial, { amountRefundedCents: 500, fullyRefunded: false }, full];
    const orders = [[0, 1, 2], [2, 1, 0], [1, 2, 0], [2, 0, 1]];
    const results = orders.map((o) => o.reduce<PaymentRefundState | null>((s, i) => mergeRefundState(s, events[i]), null));
    for (const r of results) expect(r).toEqual(full);
  });
});

describe("reconcileOneTimeRow — both event orders, scoped revocation", () => {
  it("refund BEFORE checkout and checkout BEFORE refund end in the same state", () => {
    // refund first: the stored state exists when the row arrives
    const refundFirst = reconcileOneTimeRow(oneTime(), { paymentIntentId: "pi_1", state: mergeRefundState(null, full) });
    // checkout first: the row is live, then the refund arrives
    const live = reconcileOneTimeRow(oneTime(), { paymentIntentId: "pi_1", state: null });
    expect(live).toEqual({ status: "active", revoked: false });
    const checkoutFirst = reconcileOneTimeRow(oneTime({ status: live.status }), { paymentIntentId: "pi_1", state: full });
    expect(refundFirst).toEqual({ status: "cancelled", revoked: true });
    expect(checkoutFirst).toEqual(refundFirst);
  });
  it("a partial refund keeps the entitlement", () => {
    expect(reconcileOneTimeRow(oneTime(), { paymentIntentId: "pi_1", state: partial })).toEqual({ status: "active", revoked: false });
  });
  it("a duplicate full refund on an already cancelled row is a no-op", () => {
    expect(reconcileOneTimeRow(oneTime({ status: "cancelled" }), { paymentIntentId: "pi_1", state: full })).toEqual({ status: "cancelled", revoked: false });
  });
  it("a subscription-invoice refund never touches another entitlement", () => {
    const invoiceRefund = { paymentIntentId: "pi_invoice", state: full };
    // the person's one-time add-on paid by ANOTHER payment
    expect(reconcileOneTimeRow(oneTime(), invoiceRefund).revoked).toBe(false);
    // a recurring add-on and an organization plan carry no payment intent
    expect(reconcileOneTimeRow({ kind: "recurring", status: "active", providerPaymentIntentId: null, organizationId: null }, invoiceRefund).revoked).toBe(false);
    expect(reconcileOneTimeRow({ kind: "recurring", status: "active", providerPaymentIntentId: null, organizationId: "org-1" }, invoiceRefund).revoked).toBe(false);
  });
  it("an organization's one-time row (retired pilot pass) is never auto-ended", () => {
    expect(reconcileOneTimeRow(oneTime({ organizationId: "org-1" }), { paymentIntentId: "pi_1", state: full }).revoked).toBe(false);
  });
});
