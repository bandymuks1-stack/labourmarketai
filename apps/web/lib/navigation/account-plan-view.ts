import type { OpenNeedsUsageView } from "@/lib/billing/open-needs-usage";

/** `yes` / `no` / `unknown` — `WouldBillVerdict` of lib/company/would-bill-for-organization. */
type Verdict = "yes" | "no" | "unknown";

/**
 * The notice the read-only organization plan view (`/dashboard/account?org=…`)
 * shows when the resolved billing subject is NOT the named organization:
 *
 *   - `switch`      — the named organization is another workspace of this
 *                     account and switching to it shows its plan;
 *   - `read-failed` — a governance / membership read failed, so it is not
 *                     known: "try again" with a retry (decision 0022 — a failed
 *                     read is never shown as "unavailable", and never as the
 *                     personal plan in place of the organization's);
 *   - `unavailable` — a real answer: this account cannot see that plan.
 *
 * Pure; the page supplies the reads.
 */
export type AccountPlanNotice = "switch" | "read-failed" | "unavailable";

export function accountPlanNotice(input: {
  /** The named organization is the ACTIVE workspace (billing still fell back). */
  readonly namedIsActive: boolean;
  /** The named organization is in the account's workspace list. */
  readonly namedInList: boolean;
  /** wouldBillForOrganization(named) — null when it was not asked. */
  readonly verdict: Verdict | null;
  /** false = a membership source failed and the list may be incomplete. */
  readonly membershipsComplete: boolean | undefined;
}): AccountPlanNotice {
  if (input.namedIsActive) {
    // The named organization is active, yet billing resolved elsewhere. Only a
    // proven "no" (e.g. the employer role is gone) is unavailable; a failed
    // check, or a fresh check that now says "yes" (the earlier read failed),
    // is a read failure.
    return input.verdict === "no" ? "unavailable" : "read-failed";
  }
  if (input.namedInList) {
    if (input.verdict === "yes") return "switch";
    return input.verdict === "no" ? "unavailable" : "read-failed";
  }
  // Not in the list: proven only when every membership source answered.
  return input.membershipsComplete === false ? "read-failed" : "unavailable";
}

/**
 * The active-position usage line, or nothing. The submit gate fails CLOSED on
 * an unreadable count (lib/billing/open-needs-gate.ts: blocked with `used: 0`),
 * which is right for a submission and wrong for a display: "0 of 1 used" is not
 * a reading. A blocked verdict with fewer used than the limit carries no
 * measured count, so it is a read failure and no line is shown. The gate itself
 * is not changed.
 */
export type OpenNeedsUsageReading =
  | { readonly kind: "ok"; readonly view: OpenNeedsUsageView }
  | { readonly kind: "failed" };

export function openNeedsUsageReading(view: OpenNeedsUsageView): OpenNeedsUsageReading {
  if (view.visible && view.atLimit && view.used < view.limit) return { kind: "failed" };
  return { kind: "ok", view };
}
