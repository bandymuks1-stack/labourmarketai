import "server-only";

import { createClient } from "@/lib/supabase/server";
import {
  isEmployerContextFailure,
  resolveEmployerCompanyCore,
} from "@/lib/company/employer-company-context";
import { getWorkspaceContext } from "@/lib/company/active-organization";

/**
 * `yes` — the switch shows that plan; `no` — it would not (a real answer);
 * `unknown` — the check could not be made (a read failed). A failed read is
 * never reported as a denial (decision 0022): the caller says "try again".
 */
export type WouldBillVerdict = "yes" | "no" | "unknown";

/**
 * Would `organizationId` be the caller's billing subject — its plan shown —
 * if that workspace were active? `resolveBillingSubject` (lib/billing) makes
 * an organization the subject exactly when the employer gate chain answers
 * `ok` for the active workspace; this evaluates that SAME chain for a NAMED
 * organization instead, so the account page can offer a switch only where the
 * switch shows that plan. A member who lost the employer role but keeps an
 * engagement there resolves to personal billing once switched: `no`.
 * Read-only, under the caller's own RLS; switches nothing, bills nothing.
 */
export async function wouldBillForOrganization(organizationId: string): Promise<WouldBillVerdict> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return "no";
    const workspace = await getWorkspaceContext();
    const ctx = await resolveEmployerCompanyCore(
      { supabase, userId: user.id },
      { ...workspace, activeWorkspaceId: organizationId },
    );
    if (ctx.kind === "ok") return ctx.organizationId === organizationId ? "yes" : "no";
    // A membership / organization read that failed is not a "no".
    if (isEmployerContextFailure(ctx.reason)) return "unknown";
    // "Not a member" from an INCOMPLETE membership list (a source failed) is
    // not proven either.
    if (ctx.reason === "not-a-member" && workspace.membershipsComplete === false) return "unknown";
    return "no";
  } catch {
    return "unknown";
  }
}
