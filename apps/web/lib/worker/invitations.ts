import "server-only";

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { readVerifiedSessionEmail } from "@/lib/auth/verified-email-gate";
import { createClient } from "@/lib/supabase/server";

/**
 * Worker-side pending invitations + explicit acceptance (slice
 * sales-core-nonstop-v1, gap #1). The invited worker can SELECT invitations
 * addressed to their email (RLS, migrations 0025/0027) but cannot self-insert a
 * link — acceptance goes through the SECURITY DEFINER RPCs
 * accept_{company,agency}_worker_invitation (migration 0036), which create the
 * real company_workers / agency_workers link and mark the invitation accepted.
 */

const RPC_NOT_FOUND_CODE = "42883";
const RELATION_NOT_FOUND_CODE = "42P01";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

export interface PendingWorkerInvitation {
  readonly kind: "company" | "agency";
  /** company_id or agency_id — the argument the accept RPC takes. */
  readonly orgId: string;
  readonly orgName: string;
  readonly note: string | null;
  readonly invitedAt: string;
}

export type AcceptInvitationOutcome =
  | "linked"
  | "already_linked"
  | "no_invitation"
  | "no_worker_profile"
  // The caller's address is not VERIFIED (migration 20261003151000): an
  // invitation addressed to an email is claimable only by that mailbox's proven
  // owner. Returned BEFORE any lookup, so it says nothing about whether an
  // invitation exists.
  | "email_unverified";

export type AcceptInvitationResult =
  | { kind: "ok"; outcome: AcceptInvitationOutcome }
  | { kind: "needs-migration" }
  | { kind: "error"; message: string };

export interface PendingWorkerInvitationsRead {
  readonly status: "ok" | "partial" | "error";
  readonly items: readonly PendingWorkerInvitation[];
}

interface RosterRow {
  note: string | null;
  created_at: string;
}

interface CompanyInvitationRow extends RosterRow {
  company_id: string;
  companies: { display_name: string | null; legal_name: string | null } | null;
}

interface AgencyInvitationRow extends RosterRow {
  agency_id: string;
}

function sourceRows<T>(
  source: "company" | "agency",
  result: PromiseSettledResult<{ data: T[] | null; error: { code?: string } | null }>,
): T[] | null {
  if (result.status === "fulfilled" && !result.value.error && Array.isArray(result.value.data)) {
    return result.value.data;
  }
  const code = result.status === "fulfilled" ? result.value.error?.code : undefined;
  console.error(`[invitations] ${source} pending-invitation read failed: ${code || "unknown"}`);
  return null;
}

/** One request-cached read shared by the invitation destination and list consumers. */
export const listMyPendingWorkerInvitationsResult = cache(async (): Promise<PendingWorkerInvitationsRead> => {
  const supabase = await createClient();
  const proof = await readVerifiedSessionEmail(supabase, { requireSessionAddress: true })
    .catch(() => ({ status: "error" } as const));
  if (proof.status !== "verified") {
    if (proof.status === "error") console.error("[invitations] pending-invitation mailbox read failed");
    return { status: "error", items: [] };
  }

  // Keep the historical case-insensitive match but treat '%' and '_' literally.
  // PostgREST translates '*' to a wildcard, so use equality for that address.
  const mailboxFilter = proof.email.includes("*")
    ? ["eq", proof.email] as const
    : ["ilike", proof.email.replace(/[\\_%]/g, "\\$&")] as const;
  const [company, agency] = await Promise.allSettled([
    asAny(supabase)
      .from("company_worker_invitations")
      .select("company_id, note, created_at, companies(display_name, legal_name)")
      .filter("invited_email", ...mailboxFilter)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(50),
    // Invitees can read the invitation itself. The agencies relation is owner-only.
    asAny(supabase)
      .from("agency_worker_invitations")
      .select("agency_id, note, created_at")
      .filter("invited_email", ...mailboxFilter)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const companyRows = sourceRows<CompanyInvitationRow>("company", company);
  const agencyRows = sourceRows<AgencyInvitationRow>("agency", agency);
  if (!companyRows && !agencyRows) return { status: "error", items: [] };
  const items: PendingWorkerInvitation[] = [];
  for (const row of companyRows ?? []) {
    items.push({
      kind: "company",
      orgId: row.company_id,
      orgName: row.companies?.display_name ?? row.companies?.legal_name ?? "—",
      note: row.note,
      invitedAt: row.created_at,
    });
  }
  for (const row of agencyRows ?? []) {
    items.push({
      kind: "agency",
      orgId: row.agency_id,
      orgName: "—",
      note: row.note,
      invitedAt: row.created_at,
    });
  }
  return { status: companyRows && agencyRows ? "ok" : "partial", items };
});

export async function listMyPendingWorkerInvitations(): Promise<readonly PendingWorkerInvitation[]> {
  return (await listMyPendingWorkerInvitationsResult()).items;
}

async function acceptViaRpc(
  rpcName:
    | "accept_company_worker_invitation"
    | "accept_agency_worker_invitation",
  paramName: "p_company_id" | "p_agency_id",
  orgId: string,
): Promise<AcceptInvitationResult> {
  const supabase = await createClient();
  const { data, error } = await asAny(supabase).rpc(rpcName, {
    [paramName]: orgId,
  });
  if (error) {
    if (error.code === RPC_NOT_FOUND_CODE || error.code === RELATION_NOT_FOUND_CODE)
      return { kind: "needs-migration" };
    return { kind: "error", message: error.message };
  }
  return { kind: "ok", outcome: data as AcceptInvitationOutcome };
}

export function acceptCompanyWorkerInvitation(
  companyId: string,
): Promise<AcceptInvitationResult> {
  return acceptViaRpc(
    "accept_company_worker_invitation",
    "p_company_id",
    companyId,
  );
}

export function acceptAgencyWorkerInvitation(
  agencyId: string,
): Promise<AcceptInvitationResult> {
  return acceptViaRpc("accept_agency_worker_invitation", "p_agency_id", agencyId);
}
