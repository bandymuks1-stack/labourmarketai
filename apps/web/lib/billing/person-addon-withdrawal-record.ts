import "server-only";

import { readWebhookEvent } from "@/lib/billing/subscription-store";

/**
 * The RECORD of a consumer's withdrawal (FN-7.31): one row of the billing event
 * ledger (`payment_webhook_events`) per contract, like the invoice sale
 * reviews. It stays `processed: false` until the money is settled AND the
 * receipt has gone out; the billing reconciliation reports such a row to an
 * operator, with the reason in its `error` column, while it is among the newest
 * 200 events it reads.
 */
export const WITHDRAWAL_EVENT_TYPE = "internal.consumer_withdrawal";

export const withdrawalEventId = (subscriptionId: string, testMode: boolean) =>
  `internal:withdrawal:${testMode ? "test" : "live"}:${subscriptionId}`;

export interface WithdrawalStatement {
  readonly statedAt: string;
  /** Closed: nothing is left to do. */
  readonly processed: boolean;
  /** Set once the money is settled and the contract ended: was anything paid back? */
  readonly refunded?: boolean;
  /** The last receipt that went out. */
  readonly receipt?: "pending" | "final";
  /** The stored payload, for writing it back whole. */
  readonly payload: Readonly<Record<string, unknown>>;
}

/** The statement already recorded for a contract; null = none, undefined = unreadable. */
export async function readWithdrawalStatement(
  subscriptionId: string,
  testMode: boolean,
): Promise<WithdrawalStatement | null | undefined> {
  const event = await readWebhookEvent(withdrawalEventId(subscriptionId, testMode));
  if (!event) return event;
  const { stated_at: statedAt, refunded, receipt } = event.payload;
  if (typeof statedAt !== "string") return undefined;
  return {
    statedAt,
    processed: event.processed,
    refunded: typeof refunded === "boolean" ? refunded : undefined,
    receipt: receipt === "pending" || receipt === "final" ? receipt : undefined,
    payload: event.payload,
  };
}
