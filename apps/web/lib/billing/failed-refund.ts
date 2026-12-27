import "server-only";

import { readWithdrawalStatement, withdrawalEventId } from "@/lib/billing/person-addon-withdrawal-record";
import { WITHDRAWAL_REFUND_PURPOSE } from "@/lib/billing/person-addons-core";
import { markWebhookFailed, writeWebhookPayload } from "@/lib/billing/subscription-store";

/**
 * Stripe's `refund.failed`: a refund it had accepted did not reach the buyer.
 * When it was a withdrawal's refund, its record OPENS again: an operator sees
 * it, and the person can press again. "retry" = the record could not be read
 * or written, so Stripe must deliver the event again.
 */
export async function reopenAfterFailedRefund(
  refund: Record<string, unknown>,
  testMode: boolean,
): Promise<"reopened" | "not_ours" | "retry"> {
  const meta = (refund.metadata ?? {}) as Record<string, unknown>;
  if (meta.lm_purpose !== WITHDRAWAL_REFUND_PURPOSE || typeof meta.lm_subscription_id !== "string") return "not_ours";
  const statement = await readWithdrawalStatement(meta.lm_subscription_id, testMode);
  // No record for a refund we stamped cannot be: treat it as not readable yet.
  if (!statement) return "retry";
  const eventId = withdrawalEventId(meta.lm_subscription_id, testMode);
  const payload: Record<string, unknown> = { ...statement.payload };
  // Not settled any more, and the buyer was told it was: a new receipt is due.
  delete payload.refunded;
  delete payload.receipt;
  if (!(await writeWebhookPayload(eventId, payload))) return "retry";
  await markWebhookFailed(eventId, "withdrawal_refund_failed");
  const after = await readWithdrawalStatement(meta.lm_subscription_id, testMode);
  return after?.processed === false ? "reopened" : "retry";
}
