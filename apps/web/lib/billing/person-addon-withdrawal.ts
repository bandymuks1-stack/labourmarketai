import "server-only";

import { getBillingProvider } from "@/lib/billing/provider";
import { contractWithdrawalDeadline, type PersonAddOnContract } from "@/lib/billing/person-addon-account";
import { markWebhookFailed, markWebhookProcessed, readWebhookEvent, recordWebhookEvent } from "@/lib/billing/subscription-store";

/**
 * A consumer's online WITHDRAWAL from a person add-on (Directive 2011/83/EU
 * Art. 9 and 11a; OI-197, FN-7.31).
 *
 * Order: the statement is RECORDED first (its time is what counts), then the
 * whole price is refunded and the subscription ends. The record is a row of the
 * one billing event ledger (`payment_webhook_events`), like the invoice sale
 * reviews: while the refund has not gone through it stays `processed: false`,
 * which the billing reconciliation already reports to an operator, and the
 * person may press again. A statement recorded in time stays in time.
 *
 * The refund is ALWAYS the full amount: no part is kept for days already used.
 */
export const WITHDRAWAL_EVENT_TYPE = "internal.consumer_withdrawal";

export type WithdrawalResult =
  /** Recorded, refunded, ended. `repeated` = it already was. */
  | { readonly ok: true; readonly statedAt: string; readonly repeated: boolean }
  /** The withdrawal IS recorded; only the refund is pending. `repeated` = an earlier press recorded it. */
  | {
      readonly ok: false;
      readonly status: 502;
      readonly reason: "refund_pending";
      readonly statedAt: string;
      readonly repeated: boolean;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly reason: "withdrawal_period_over" | "withdrawal_unavailable";
      readonly statedAt?: undefined;
    };

const eventIdFor = (subscriptionId: string, testMode: boolean) =>
  `internal:withdrawal:${testMode ? "test" : "live"}:${subscriptionId}`;

type Recorded = { readonly statedAt: string; readonly processed: boolean };

/** The statement already recorded for this contract; undefined = unreadable. */
async function readStatement(eventId: string): Promise<Recorded | null | undefined> {
  const event = await readWebhookEvent(eventId);
  if (!event) return event;
  const statedAt = event.payload.stated_at;
  return typeof statedAt === "string" ? { statedAt, processed: event.processed } : undefined;
}

export async function withdrawPersonAddOn(input: {
  /** One of the caller's OWN contracts (listPersonAddOnContracts). */
  contract: PersonAddOnContract;
  ownerId: string;
  testMode: boolean;
  now?: Date;
}): Promise<WithdrawalResult> {
  const { contract, testMode } = input;
  const unavailable = { ok: false, status: 503, reason: "withdrawal_unavailable" } as const;
  const provider = await getBillingProvider();
  if (!provider.withdrawConsumerSubscription) return unavailable;

  const eventId = eventIdFor(contract.providerSubscriptionId, testMode);
  let statement = await readStatement(eventId);
  if (statement === undefined) return unavailable;
  if (statement?.processed) return { ok: true, statedAt: statement.statedAt, repeated: true };
  const earlier = statement !== null;
  if (!statement) {
    const now = input.now ?? new Date();
    const deadline = await contractWithdrawalDeadline(provider, contract.providerSubscriptionId);
    if (!deadline) return unavailable;
    if (now.getTime() > deadline.getTime()) return { ok: false, status: 409, reason: "withdrawal_period_over" };
    const statedAt = now.toISOString();
    const recorded = await recordWebhookEvent({
      eventId,
      eventType: WITHDRAWAL_EVENT_TYPE,
      testMode,
      payload: { subscription_id: contract.providerSubscriptionId, plan_key: contract.planKey, stated_at: statedAt },
    });
    if (recorded !== "ok" && !recorded.startsWith("duplicate")) return unavailable;
    // Two presses at once: the first one's time stands.
    statement = recorded === "ok" ? { statedAt, processed: false } : (await readStatement(eventId)) ?? undefined;
    if (!statement) return unavailable;
    if (statement.processed) return { ok: true, statedAt: statement.statedAt, repeated: true };
  }

  const done = await provider.withdrawConsumerSubscription({
    providerSubscriptionId: contract.providerSubscriptionId,
    customerId: contract.providerCustomerId,
    ownerId: input.ownerId,
  });
  if (!done.ok) {
    console.error("[billing/withdraw] refund not completed", { reason: done.reason });
    await markWebhookFailed(eventId, `withdrawal_refund_pending: ${done.reason}`.slice(0, 300));
    return { ok: false, status: 502, reason: "refund_pending", statedAt: statement.statedAt, repeated: earlier };
  }
  await markWebhookProcessed(eventId);
  return { ok: true, statedAt: statement.statedAt, repeated: false };
}
