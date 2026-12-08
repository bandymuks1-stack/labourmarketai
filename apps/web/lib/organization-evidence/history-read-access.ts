import "server-only";

import { redirect } from "next/navigation";

import { readActiveRoleRows } from "@/lib/auth/profile-roles";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { workspaceOpensCompanySpace } from "@/lib/company/organization-authority";
import { orgLinkRecoveryApplies } from "@/lib/auth/org-link-recovery";
import { createClient } from "@/lib/supabase/server";

import { untypedClient } from "./evidence-store";
import { chooseGrant } from "./history-read-grant";

/**
 * Does the signed-in person hold a LIVE history read grant
 * (20261124053000_history_read_grant_v1)? Read through their own session
 * (`my_history_read_grants_v1`, which only ever lists the caller's own,
 * unrevoked, unexpired grants). Any error, or the function not deployed,
 * is "no": the gate fails closed.
 */
export async function hasLiveHistoryReadGrant(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data, error } = await untypedClient(supabase).rpc("my_history_read_grants_v1");
    return !error && Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}

/**
 * Does the signed-in person hold a LIVE read grant for THIS organization
 * (PR #4014 round 12)? The same one-grant choice the read loaders make
 * (`chooseGrant`: by id, or an exact unambiguous name). A manager of B
 * holding a grant to A opens A's history read-only through it, although A is
 * not one of their workspaces. Any error is "no": the gate fails closed.
 */
export async function hasLiveHistoryReadGrantFor(organizationId: string): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data, error } = await untypedClient(supabase).rpc("my_history_read_grants_v1");
    if (error || !Array.isArray(data)) return false;
    return chooseGrant(data as Parameters<typeof chooseGrant>[0], organizationId) !== null;
  } catch {
    return false;
  }
}

/**
 * The gate of the two history pages (`isHistoryGrantPath`).
 *
 *   "full"  - the person may use the company space exactly as today (the held
 *             `company` role, or a workspace that opens the company space).
 *   "grant" - no company space, but a live read grant: the page renders its
 *             READ-ONLY content only (no import, correction, duplicate review,
 *             photo import, performing-company or document controls).
 *
 *   "recovery" - neither, but the page was opened by a `?org=A` link naming
 *             an organization the person GOVERNS (or whose governance could
 *             not be read) while another workspace is active — the SAME rule
 *             the dashboard layout admits by (`orgLinkRecoveryApplies`, PR
 *             #4014 round 11). The page renders ONLY the "open A" switch (or
 *             "try again"): nothing of any organization's history. It grants
 *             nothing; the switch is the existing membership-checked one.
 *
 * With a linked organization, a grant decides only when it is a grant to that
 * organization (round 13); otherwise the recovery rule runs first, and only
 * then any other grant (whose page reads nothing of the named organization).
 *
 * Without any of these, `requireRoleOrRedirect` runs exactly as before and
 * redirects, so a person without a grant sees today's behaviour unchanged.
 */
export async function requireCompanyOrHistoryGrant(
  locale: string,
  options?: { readonly linkedOrganization?: string | null },
): Promise<"full" | "grant" | "recovery"> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  const roles = new Set((await readActiveRoleRows(supabase, user.id)).map((r) => r.role as string));
  if (roles.has("company") || workspaceOpensCompanySpace(await getWorkspaceContext())) return "full";
  const linked = options?.linkedOrganization;
  if (linked) {
    // A link that NAMES an organization (PR #4014 round 13): a grant counts
    // only when it is a grant to THAT organization. An unrelated grant (to C)
    // never outranks the recovery switch for the named A.
    if (await hasLiveHistoryReadGrantFor(linked)) return "grant";
    if (orgLinkRecoveryApplies(await getWorkspaceContext(), linked)) return "recovery";
  }
  if (await hasLiveHistoryReadGrant()) return "grant";
  await requireRoleOrRedirect(locale, "company");
  return "full";
}
