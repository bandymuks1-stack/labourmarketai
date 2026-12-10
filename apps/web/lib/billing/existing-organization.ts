import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * EXISTING ORGANIZATIONS KEEP WHAT THEY HAD (owner decision 2026-12-09: no new
 * restriction is imposed on existing users). The FREE open-need limit applies
 * only to organizations created from this instant on. The ONE documented
 * cutoff; `organizations.created_at` is server-written and never user-editable.
 */
export const FREE_OPEN_NEED_LIMIT_APPLIES_FROM = "2026-12-11T00:00:00.000Z";

/** `unknown` = the creation date could not be read; callers must not refuse on it. */
export type OrganizationAge = "existing" | "new" | "unknown";

export function organizationAgeFrom(createdAt: unknown): OrganizationAge {
  const at = typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(at)) return "unknown";
  return at < Date.parse(FREE_OPEN_NEED_LIMIT_APPLIES_FROM) ? "existing" : "new";
}

/**
 * Read through the service role, by the organization id the caller's own
 * employer gate proved: under the caller's RLS a governance member without an
 * engagement row cannot see the organization row, and "cannot see" must not
 * become "exempt". One column, no write.
 */
export async function readOrganizationAge(organizationId: string): Promise<OrganizationAge> {
  let age: OrganizationAge = "unknown";
  let code: string | null = null;
  try {
    const { data, error } = await createAdminClient()
      .from("organizations")
      .select("created_at")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) code = error.code ?? "read_failed";
    else age = organizationAgeFrom(data?.created_at);
  } catch {
    code = "read_failed";
  }
  if (age === "unknown") {
    console.error("[billing/open-needs] organization creation date unreadable; FREE open-need limit not applied", { code });
  }
  return age;
}
