import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getEffectiveEntitlements } from "@/lib/billing/effective-entitlements";
import { entitlementAllows } from "@/lib/billing/entitlements-v1";
import { decideAgencyTools, type AgencyToolsGate } from "@/lib/billing/agency-tools-core";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { resolveOrganizationIdForCompany } from "@/lib/company/resolve-organization-id";

/**
 * AGENCY TOOLS ON BUSINESS AND ABOVE — the SERVER gate (OI-191).
 *
 * Paid-tiers proposal §4.2: BUSINESS goes on sale only once agency tools are
 * restricted to BUSINESS+. Decision: lib/billing/agency-tools-core.ts (pure).
 *
 * Enforced on the server, before the write, at every agency door:
 *   invite a client company       inviteClientAction        lib/agency/bridge-actions.ts
 *   offer a worker for a need     submitOfferAction         lib/agency/bridge-actions.ts
 *   draft a need for a client     draftClientNeedAction     lib/agency/bridge-actions.ts
 *   add a client to the list      saveAgencyClientAction    lib/agency/clients-actions.ts
 *   link a need to a client       linkDemandToClientAction  lib/agency/clients-actions.ts
 * The chat / MCP tools `agency.invite-client` and `agency.propose-candidate`
 * run these same actions, so they are gated by the same check.
 *
 * WHOSE PLAN. The plan is the AGENCY organization's, resolved server-side:
 * from the agency company the action names (`organizations.legacy_company_id`,
 * read under the caller's own RLS), else the caller's active employer
 * workspace. Never a client value for the plan itself. This gate only ever
 * NARROWS: the SECURITY DEFINER RPC behind each action still proves the caller
 * is that agency, so naming another company's id cannot widen anything.
 */

export type AgencyToolsSubject = {
  /** The caller's own RLS-scoped client. */
  readonly supabase: SupabaseClient;
  /** The caller; read from the session when absent. */
  readonly userId?: string | null;
  /** The agency company the action acts as, when the action names one. */
  readonly agencyCompanyId?: string | null;
};

async function agencyOrganizationId(subject: AgencyToolsSubject): Promise<string | null> {
  if (subject.agencyCompanyId) {
    try {
      const id = await resolveOrganizationIdForCompany(subject.supabase, subject.agencyCompanyId);
      if (id) return id;
    } catch {
      // fall through to the active workspace
    }
  }
  try {
    const company = await requireEmployerCompany();
    return company.ok ? company.organizationId : null;
  } catch {
    return null;
  }
}

/** May the agency take ONE NEW agency action under its plan? */
export async function gateAgencyTools(
  subject: AgencyToolsSubject,
): Promise<AgencyToolsGate & { readonly organizationId: string | null }> {
  let userId = subject.userId ?? null;
  if (!userId) {
    const {
      data: { user },
    } = await subject.supabase.auth.getUser();
    userId = user?.id ?? null;
  }
  // Not signed in: nothing to resolve a plan for. The RPC behind every agency
  // action refuses an anonymous caller on its own; this gate only narrows.
  if (!userId) return { allowed: true, enforced: false, organizationId: null };
  const organizationId = await agencyOrganizationId(subject);
  const ctx = organizationId
    ? await getEffectiveEntitlements({ supabase: subject.supabase, userId, organizationId })
    : await getEffectiveEntitlements();
  // The shared predicate — the billing-readiness guard pins this file as the
  // enforcement site of `agency_multi_company`.
  // `organizationId` is the caller's own agency organization: the refusal's
  // plan link names it.
  return { ...decideAgencyTools(ctx, entitlementAllows(ctx, "agency_multi_company")), organizationId };
}
