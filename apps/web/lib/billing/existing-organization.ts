import "server-only";

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAcceptanceMode } from "@/lib/testing/acceptance-mode";

/**
 * EXISTING ORGANIZATIONS KEEP WHAT THEY HAD (owner decision 2026-12-09: no new
 * restriction is imposed on existing users). The FREE open-need limit applies
 * only to organizations created AFTER PUBLIC SALES REALLY OPENED. That moment
 * is not known in advance, so no date is guessed in code: it is the server
 * setting BILLING_SALES_OPENED_AT, set on launch to the real instant
 * (docs/human-gates/payments-price-table-gate.md, G-8 step 12). Not set = sales
 * are not open to the public and every organization counts as existing.
 * `organizations.created_at` is server-written and never user-editable.
 */
export function salesOpenedAt(): string | null {
  const set = env.BILLING_SALES_OPENED_AT?.trim();
  if (set) return set;
  // The throwaway local stack has no launch: its walk checks the limit itself.
  // Acceptance mode refuses to boot against any non-local database (lib/env.ts).
  return isAcceptanceMode(process.env) ? "1970-01-01T00:00:00Z" : null;
}

/** `unknown` = the creation date could not be read; callers must not refuse on it. */
export type OrganizationAge = "existing" | "new" | "unknown";

export function organizationAgeFrom(
  createdAt: unknown,
  openedAt: string | null = salesOpenedAt(),
): OrganizationAge {
  const at = typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(at)) return "unknown";
  if (openedAt === null) return "existing";
  const opened = Date.parse(openedAt);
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
  openedAt: string | null = salesOpenedAt(),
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
    else age = organizationAgeFrom(data?.created_at, openedAt);
  } catch {
    code = "read_failed";
  }
  if (age === "unknown") {
    console.error("[billing/open-needs] organization creation date unreadable; FREE open-need limit not applied", { code });
  }
  return age;
}
