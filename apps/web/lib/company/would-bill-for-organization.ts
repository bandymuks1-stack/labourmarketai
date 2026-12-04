import "server-only";

import { createClient } from "@/lib/supabase/server";
import { resolveEmployerCompanyCore } from "@/lib/company/employer-company-context";
import { getWorkspaceContext } from "@/lib/company/active-organization";

/**
 * Would `organizationId` be the caller's billing subject — its plan shown —
 * if that workspace were active? `resolveBillingSubject` (lib/billing) makes
 * an organization the subject exactly when the employer gate chain answers
 * `ok` for the active workspace; this evaluates that SAME chain for a NAMED
 * organization instead, so the account page can offer a switch only where the
 * switch shows that plan. A member who lost the employer role but keeps an
 * engagement there resolves to personal billing once switched: false.
 * Read-only, under the caller's own RLS; switches nothing, bills nothing.
 */
export async function wouldBillForOrganization(organizationId: string): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  const workspace = await getWorkspaceContext();
  const ctx = await resolveEmployerCompanyCore(
    { supabase, userId: user.id },
    { ...workspace, activeWorkspaceId: organizationId },
  );
  return ctx.kind === "ok" && ctx.organizationId === organizationId;
}
