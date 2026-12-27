/** What the withdrawal control may say (FN-7.31): a refund only when one was made. */
import { describe, expect, it } from "vitest";

import { firstWithdrawalView, nextWithdrawalView } from "@/lib/billing/withdrawal-view";

const fresh = firstWithdrawalView(null);

describe("the withdrawal control", () => {
  it("claims a refund only from an answer that says so", () => {
    expect(nextWithdrawalView(fresh, { ok: true, refunded: true, receiptSent: true }).outcome).toBe("done");
    expect(nextWithdrawalView(fresh, { ok: true, refunded: false, receiptSent: true }).outcome).toBe("doneNoCharge");
    for (const answer of [null, {}, { ok: false }, { ok: false, reason: "refund_pending", refunded: true }]) {
      expect(nextWithdrawalView(fresh, answer).outcome).not.toMatch(/done/);
    }
  });

  it("a receipt that did not go out is said, and can be asked for again", () => {
    expect(nextWithdrawalView(fresh, { ok: true, refunded: true, receiptSent: false })).toEqual({
      stated: true, outcome: "done", receiptMissing: true,
    });
  });

  it("a recorded withdrawal is never called unrecorded, whatever a later attempt answers", () => {
    const pending = nextWithdrawalView(fresh, { ok: false, reason: "refund_pending" });
    expect(pending).toEqual(firstWithdrawalView("money"));
    for (const before of [pending, firstWithdrawalView("receipt")]) {
      expect(nextWithdrawalView(before, null)).toEqual(before);
      expect(nextWithdrawalView(before, { ok: false, reason: "withdrawal_unavailable" })).toEqual(before);
    }
    expect(nextWithdrawalView(fresh, null)).toEqual({ stated: false, outcome: "error", receiptMissing: false });
    expect(nextWithdrawalView(fresh, { ok: false, reason: "withdrawal_period_over" }).outcome).toBe("over");
  });
});
