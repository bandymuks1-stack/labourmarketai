import "server-only";

import { createClient } from "@/lib/supabase/server";

/**
 * READS for the former-worker history link. Plain server-only helpers, NOT
 * server actions: the database decides what each caller may read
 * (`get_roster_history_claim_preview_v1`, `list_roster_history_claims_v1`);
 * nothing here is callable from the browser.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function missing(error: { code?: string } | null): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

function outcomeOf(data: unknown): string {
  const o = (data as { outcome?: unknown } | null)?.outcome;
  return typeof o === "string" ? o : "error";
}

export type HistoryClaimPreview =
  | { readonly state: "open" | "redeemed" | "approved" | "rejected"; readonly organizationName: string | null }
  | { readonly state: "unavailable" }
  /** The link was made for another address than the signed-in one. */
  | { readonly state: "wrong_account" }
  | { readonly state: "needs_migration" };

/** What the holder of a link is told before acting: the organization's name only. */
export async function readHistoryClaimPreview(token: string): Promise<HistoryClaimPreview> {
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("get_roster_history_claim_preview_v1", {
    p_token: token,
  });
  if (error) return { state: missing(error) ? "needs_migration" : "unavailable" };
  const outcome = outcomeOf(data);
  if (outcome === "open" || outcome === "redeemed" || outcome === "approved" || outcome === "rejected") {
    return {
      state: outcome,
      organizationName:
        ((data as { organization_name?: unknown } | null)?.organization_name as string | null) ?? null,
    };
  }
  if (outcome === "wrong_account") return { state: "wrong_account" };
  return { state: "unavailable" };
}

export type HistoryClaimRow = {
  readonly claimId: string;
  readonly personId: string;
  readonly rosterName: string;
  readonly status: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly redeemedAt: string | null;
  readonly redeemerName: string | null;
  readonly redeemerEmail: string | null;
};

/** The organization's live claims: open ones and those waiting for its answer. */
export async function readHistoryClaims(
  organizationId: string,
): Promise<{ rows: readonly HistoryClaimRow[]; unavailable: boolean }> {
  if (!UUID.test(organizationId)) return { rows: [], unavailable: false };
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("list_roster_history_claims_v1", {
    p_organization_id: organizationId,
  });
  // A read that failed is UNKNOWN, never "there are none" (SEP-7).
  if (error) return { rows: [], unavailable: true };
  const rows = (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
  return {
    unavailable: false,
    rows: rows.map((r) => ({
      claimId: String(r.claim_id ?? ""),
      personId: String(r.organization_person_id ?? ""),
      rosterName: String(r.roster_name ?? ""),
      status: String(r.status ?? ""),
      createdAt: String(r.created_at ?? ""),
      expiresAt: String(r.expires_at ?? ""),
      redeemedAt: (r.redeemed_at as string | null) ?? null,
      redeemerName: (r.redeemer_name as string | null) ?? null,
      redeemerEmail: (r.redeemer_email as string | null) ?? null,
    })),
  };
}
