import "server-only";

import { getBillingProvider } from "@/lib/billing/provider";
import { contractWithdrawalDeadline, type PersonAddOnContract } from "@/lib/billing/person-addon-account";
import {
  readWithdrawalStatement,
  WITHDRAWAL_EVENT_TYPE,
  withdrawalEventId,
} from "@/lib/billing/person-addon-withdrawal-record";
import { markWebhookFailed, markWebhookProcessed, recordWebhookEvent, writeWebhookPayload } from "@/lib/billing/subscription-store";

/**
 * A consumer's online WITHDRAWAL from a person add-on (Directive 2011/83/EU
 * Art. 9 and 11a; OI-197, FN-7.31).
 *
 * Order: the statement is RECORDED first (its time is what counts), then every
 * payment is settled and the subscription ends, then the receipt goes out. The
 * record (person-addon-withdrawal-record.ts) closes only after all of it; until
 * then an operator sees it and the person may press again. A statement recorded
 * in time stays in time.
 *
 * The refund is ALWAYS the full amount: no part is kept for days already used.
 */
export type WithdrawalReceipt = "pending" | "refunded" | "nothing_charged";

export type WithdrawalResult =
  /** Withdrawn and ended. `refunded: false` = nothing was or will be charged. */
  | { readonly ok: true; readonly refunded: boolean; readonly receiptSent: boolean }
  /** The withdrawal IS recorded; a payment or its refund is not settled yet. */
  | { readonly ok: false; readonly status: 502; readonly reason: "refund_pending" }
  | {
      readonly ok: false;
      readonly status: number;
      readonly reason: "withdrawal_period_over" | "withdrawal_unavailable";
    };

export async function withdrawPersonAddOn(input: {
  /** One of the caller's OWN contracts (listPersonAddOnContracts). */
  contract: PersonAddOnContract;
  ownerId: string;
  testMode: boolean;
  /** The acknowledgement on a durable medium. false = it did not go out; never throws. */
  sendReceipt: (kind: WithdrawalReceipt, statedAt: string) => Promise<boolean>;
  now?: Date;
}): Promise<WithdrawalResult> {
  const { contract, testMode } = input;
  const unavailable = { ok: false, status: 503, reason: "withdrawal_unavailable" } as const;
  const provider = await getBillingProvider();
  if (!provider.withdrawConsumerSubscription) return unavailable;

  const subscriptionId = contract.providerSubscriptionId;
  const eventId = withdrawalEventId(subscriptionId, testMode);
  let statement = await readWithdrawalStatement(subscriptionId, testMode);
  if (statement === null) {
    const now = input.now ?? new Date();
    const deadline = await contractWithdrawalDeadline(provider, subscriptionId);
    if (!deadline) return unavailable;
    if (now.getTime() > deadline.getTime()) return { ok: false, status: 409, reason: "withdrawal_period_over" };
    const recorded = await recordWebhookEvent({
      eventId,
      eventType: WITHDRAWAL_EVENT_TYPE,
      testMode,
      payload: { subscription_id: subscriptionId, plan_key: contract.planKey, stated_at: now.toISOString() },
    });
    if (recorded !== "ok" && !recorded.startsWith("duplicate")) return unavailable;
    // Read back: with two presses at once the first one's time stands.
    statement = await readWithdrawalStatement(subscriptionId, testMode);
  }
  if (!statement) return unavailable;
  if (statement.processed) return { ok: true, refunded: statement.refunded === true, receiptSent: true };

  const { statedAt } = statement;
  let payload = statement.payload;
  let refunded = statement.refunded;
  if (refunded === undefined) {
    const done = await provider.withdrawConsumerSubscription({
      providerSubscriptionId: subscriptionId,
      customerId: contract.providerCustomerId,
      ownerId: input.ownerId,
    });
    if (!done.ok) {
      console.error("[billing/withdraw] withdrawal not settled", { reason: done.reason });
      const acknowledged = statement.receipt === "pending" ||
        ((await input.sendReceipt("pending", statedAt)) && (await writeWebhookPayload(eventId, { ...payload, receipt: "pending" })));
      await markWebhookFailed(
        eventId,
        `withdrawal_refund_pending: ${acknowledged ? "" : "receipt_not_sent: "}${done.reason}`.slice(0, 300),
      );
      return { ok: false, status: 502, reason: "refund_pending" };
    }
    refunded = done.refunded;
    payload = { ...payload, refunded };
    await writeWebhookPayload(eventId, payload);
  }

  const receiptSent = statement.receipt === "final" ||
    (await input.sendReceipt(refunded ? "refunded" : "nothing_charged", statedAt));
  // Closed only with the whole outcome stored. Otherwise it stays open: a
  // later press sends the missing receipt, and an operator sees the reason.
  if (receiptSent && (await writeWebhookPayload(eventId, { ...payload, receipt: "final" }))) await markWebhookProcessed(eventId);
  else await markWebhookFailed(eventId, receiptSent ? "withdrawal_done: record_not_closed" : "withdrawal_done: receipt_not_sent");
  return { ok: true, refunded, receiptSent };
}
