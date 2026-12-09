import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getEffectiveEntitlements } from "@/lib/billing/effective-entitlements";
import { entitlementAllows } from "@/lib/billing/entitlements-v1";
import {
  decideAgencyTools,
  isGrandfatheredOrganization,
  type AgencyNewClientKind,
  type AgencyToolsGate,
} from "@/lib/billing/agency-tools-core";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { resolveOrganizationIdForCompany } from "@/lib/company/resolve-organization-id";

/**
 * AGENCY TOOLS — the SERVER gate (OI-191; client limits per coordinator
 * decision S1 of 2026-12-09: FREE 1 client, START 3, BUSINESS+ no limit,
 * organizations created before the cutover keep what they have).
 * Decision: lib/billing/agency-tools-core.ts (pure).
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
  /** Set only on a door that ADDS a client: which list it adds to. */
  readonly newClient?: AgencyNewClientKind;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

/*
 * WHO READS. Both reads below (the organization's creation time and the
 * agency's client counts) run under the CALLER's own RLS client
 * (`subject.supabase`), never the service role (review of #4056, S-new-1).
 * `service_role` has no SELECT grant on `organizations`, `agency_clients` or
 * `agency_client_connections` in production (explicit grants only), so an
 * admin read failed with 42501 there and every organization looked
 * grandfathered. The caller is a governance member of its own agency
 * organization, and `authenticated` reads all three tables under membership /
 * `owns_company` RLS; the gate only ever narrows, so the caller's own view is
 * sufficient. Pinned in agency-tools-gate.test.ts (no admin client import).
 */

/** `organizations.created_at` + the agency company behind it; nulls on any failure. */
async function organizationFacts(
  db: AnyClient,
  organizationId: string,
): Promise<{ createdAt: string | null; companyId: string | null }> {
  try {
    const { data, error } = await db
      .from("organizations")
      .select("created_at, legacy_company_id")
      .eq("id", organizationId)
      .maybeSingle();
    if (error || !data) return { createdAt: null, companyId: null };
    return {
      createdAt: typeof data.created_at === "string" ? data.created_at : null,
      companyId: typeof data.legacy_company_id === "string" ? data.legacy_company_id : null,
    };
  } catch {
    return { createdAt: null, companyId: null };
  }
}

/** The open clients on one door's list; null = unreadable (the gate fails closed). */
async function countClients(
  db: AnyClient,
  kind: AgencyNewClientKind,
  companyId: string | null,
  now: Date = new Date(),
): Promise<number | null> {
  if (!companyId) return null;
  try {
    // A pending invitation past its `expires_at` can no longer be accepted
    // (its status is never moved to `expired`), so it is not an open client.
    const q =
      kind === "client_connection"
        ? db
            .from("agency_client_connections")
            .select("id", { count: "exact", head: true })
            .eq("agency_company_id", companyId)
            .or(`status.eq.active,and(status.eq.pending,expires_at.gt.${now.toISOString()})`)
        : db
            .from("agency_clients")
            .select("id", { count: "exact", head: true })
            .eq("company_id", companyId);
    const { count, error } = await q;
    if (error || typeof count !== "number") return null;
    return count;
  } catch {
    return null;
  }
}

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

/** May the agency take ONE NEW agency action (add ONE client) under its plan? */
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
  const allowedByPlan = entitlementAllows(ctx, "agency_multi_company");
  const quick = decideAgencyTools(ctx, allowedByPlan);
  // Not enforced / VIP / admin: nothing to read.
  if (quick.allowed && (!quick.enforced || ctx.source === "vip" || ctx.source === "admin")) {
    return { ...quick, organizationId };
  }
  // The caller's own RLS client (see WHO READS above), never the service role.
  const db: AnyClient = subject.supabase;
  const facts = organizationId
    ? await organizationFacts(db, organizationId)
    : { createdAt: null, companyId: null };
  // No organization resolvable: nothing proves it is new, so it is treated as
  // existing (owner rule: no new limit on an existing agency; review N-c). The
  // RPC behind the action still decides whether the caller is that agency.
  const grandfathered = organizationId ? isGrandfatheredOrganization(facts.createdAt) : true;
  if (grandfathered || !subject.newClient) {
    return { ...decideAgencyTools(ctx, allowedByPlan, { grandfathered }), organizationId };
  }
  const used = await countClients(db, subject.newClient, facts.companyId ?? subject.agencyCompanyId ?? null);
  return {
    ...decideAgencyTools(ctx, allowedByPlan, { grandfathered, newClient: { used } }),
    organizationId,
  };
}
