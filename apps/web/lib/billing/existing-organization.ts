import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * EXISTING ORGANIZATIONS KEEP WHAT THEY HAD (owner decision 2026-12-09: no new
 * restriction is imposed on existing users). The FREE open-need limit applies
 * only to organizations created AFTER PUBLIC SALES REALLY OPENED. That moment
 * is not known in advance, so it is not guessed here: `null` = sales are not
 * open to the public yet and every organization counts as existing.
 *
 * ON LAUNCH (docs/human-gates/payments-price-table-gate.md, step 8): set it,
 * in its own reviewed change, to the ISO instant of the release that opens
 * sales to everyone (BILLING_PILOT_ORGANIZATION_IDS=ALL_ORGANIZATIONS), never
 * to an earlier one. `organizations.created_at` is server-written and never
 * user-editable.
 */
export const FREE_OPEN_NEED_LIMIT_APPLIES_FROM: string | null = null;

/** `unknown` = the creation date could not be read; callers must not refuse on it. */
export type OrganizationAge = "existing" | "new" | "unknown";

export function organizationAgeFrom(
  createdAt: unknown,
  salesOpenedAt: string | null = FREE_OPEN_NEED_LIMIT_APPLIES_FROM,
): OrganizationAge {
  const at = typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(at)) return "unknown";
  if (salesOpenedAt === null) return "existing";
  const opened = Date.parse(salesOpenedAt);
  // An unreadable launch date limits nobody.
  if (!Number.isFinite(opened)) return "unknown";
  return at < opened ? "existing" : "new";
}

/**
 * Read through the service role, by the organization id the caller's own
 * employer gate proved: under the caller's RLS a governance member without an
 * engagement row cannot see the organization row, and "cannot see" must not
 * become "exempt". One column, no write.
 */
export async function readOrganizationAge(
  organizationId: string,
  salesOpenedAt: string | null = FREE_OPEN_NEED_LIMIT_APPLIES_FROM,
): Promise<OrganizationAge> {
  let age: OrganizationAge = "unknown";
  let code: string | null = null;
  try {
    const { data, error } = await createAdminClient()
      .from("organizations")
      .select("created_at")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) code = error.code ?? "read_failed";
    else age = organizationAgeFrom(data?.created_at, salesOpenedAt);
  } catch {
    code = "read_failed";
  }
  if (age === "unknown") {
    console.error("[billing/open-needs] organization creation date unreadable; FREE open-need limit not applied", { code });
  }
  return age;
}
