/**
 * What the withdrawal control on the account page SAYS after a press (FN-7.31).
 * PURE: it may claim a refund only when the server said one was made.
 */
export interface WithdrawalView {
  /** A withdrawal is recorded: only finishing it is offered. */
  readonly stated: boolean;
  readonly outcome: "done" | "doneNoCharge" | "pending" | "over" | "error" | null;
  readonly receiptMissing: boolean;
}

/** The first view, from what a recorded withdrawal still waits for. */
export function firstWithdrawalView(waiting: "money" | "receipt" | null): WithdrawalView {
  return { stated: waiting !== null, outcome: waiting === "money" ? "pending" : null, receiptMissing: waiting === "receipt" };
}

/** The view after a press. `answer` is null when no readable answer came. */
export function nextWithdrawalView(before: WithdrawalView, answer: Record<string, unknown> | null): WithdrawalView {
  if (answer?.ok === true) {
    return { stated: true, outcome: answer.refunded === true ? "done" : "doneNoCharge", receiptMissing: answer.receiptSent !== true };
  }
  if (answer?.reason === "refund_pending") return { stated: true, outcome: "pending", receiptMissing: false };
  if (answer?.reason === "withdrawal_period_over") return { stated: false, outcome: "over", receiptMissing: false };
  // Nothing new is known: a stated withdrawal keeps saying what it waits for.
  return before.stated ? before : { ...before, outcome: "error" };
}
