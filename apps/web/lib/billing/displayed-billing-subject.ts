import { PERSONAL_WORKSPACE_ID } from "@/lib/company/organization-switch";
import type { BillingSubject } from "@/lib/billing/billing-subject";

/**
 * Does the screen's DISPLAYED workspace (`expectedWorkspaceId`) name the
 * billing subject the server resolved ON THIS REQUEST? Compared against the
 * resolved subject itself, never against a second read of the active
 * workspace: a money route resolves the subject ONCE and checks that same
 * value, so a workspace switch in another tab between two reads can never
 * check out, or refresh, for an organization the screen did not show.
 *
 *   - organization subject → the displayed workspace must be that organization;
 *   - personal subject     → the displayed workspace must be the personal one;
 *   - no displayed value (an older client, a caller that does not bind) or a
 *     malformed one → nothing to compare (true). No subject (signed out) →
 *     true: authentication refuses it on its own.
 *
 * The value is never authority: it can only refuse, never pick or widen a
 * subject.
 */
export function isDisplayedBillingSubject(
  subject: BillingSubject | null | undefined,
  expected: unknown,
): boolean {
  if (typeof expected !== "string" || expected.length === 0 || expected.length > 64) return true;
  if (!subject) return true;
  return subject.type === "organization" ? subject.id === expected : expected === PERSONAL_WORKSPACE_ID;
}
