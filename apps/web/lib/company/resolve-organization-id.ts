import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Resolve the canonical organization id for a legacy company via the bridge
 * (`organizations.legacy_company_id`).
 *
 * W10 fix: project creation historically set only `projects.company_id`, leaving
 * `organization_id` NULL — the stale state the W10 backfill corrected. Every
 * project-creation path now resolves the org here so the stale state cannot
 * recur. Returns null only if no mirror org exists yet (the mirror trigger
 * normally guarantees one); the caller still creates the project rather than
 * blocking, so this is a strict improvement over the previous org-less insert.
 */
export async function resolveOrganizationIdForCompany(
  supabase: SupabaseClient,
  companyId: string,
): Promise<string | null> {
  if (!companyId) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase as any)
    .from("organizations")
    .select("id")
    .eq("legacy_company_id", companyId)
    .limit(1)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/**
 * The same bridge read the other way: the legacy company an organization
 * mirrors. A roster (`company_workers`) is keyed by company, so a read bound to
 * the ACTIVE organization resolves its company here first. Runs under the
 * caller's own RLS. Null when the organization has no company binding or the
 * row could not be read — the caller then lists no roster, never another
 * organization's.
 */
export async function resolveCompanyIdForOrganization(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<string | null> {
  if (!organizationId) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from("organizations")
    .select("legacy_company_id")
    .eq("id", organizationId)
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return (data?.legacy_company_id as string | null | undefined) ?? null;
}
