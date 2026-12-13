import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { demandsOfWorkspaceFilter } from "@/lib/demand/demand-org-scope";

import { RECEIVER_TEAM_OFFER_LIMIT, listReceivedOffers } from "./team-offer";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db(client: SupabaseClient): any {
  return client;
}

/** Newest needs read per check, and how many are asked at once. */
const NEED_SCAN_LIMIT = 200;
const NEED_SCAN_WAVE = 20;

export type OfferNeedScope =
  /** The need is the acting workspace's; null = the caller's own need, posted
   *  without an organization (the hand-off RPC ties it to their company). */
  | { readonly status: "ok"; readonly needOrganizationId: string | null }
  | { readonly status: "not_of_workspace" | "unavailable" };

/**
 * Whose need is this offer for, seen from the acting workspace? The database
 * lets the need's POSTER hand an offer off to any project of a company they
 * created, so a person who runs A and B (or left A) could put A's need into
 * B. The need is therefore looked up among the acting workspace's OWN needs
 * (`demandsOfWorkspaceFilter`, the scouting page's rule) and proven by the
 * receiver-gated offer read; a need of another organization is never found.
 */
export async function readOfferNeedScope(
  client: SupabaseClient,
  userId: string,
  organizationId: string | null,
  offerId: string,
): Promise<OfferNeedScope> {
  const all = db(client).from("customer_requests").select("id, organization_id");
  const scoped = organizationId
    ? all.or(demandsOfWorkspaceFilter(userId, organizationId))
    : all.is("organization_id", null).eq("profile_id", userId);
  const { data, error } = await scoped.order("created_at", { ascending: false }).order("id").limit(NEED_SCAN_LIMIT);
  if (error || !Array.isArray(data)) return { status: "unavailable" };
  const needs = data as { id: string; organization_id: string | null }[];
  let incomplete = needs.length >= NEED_SCAN_LIMIT;
  for (let i = 0; i < needs.length; i += NEED_SCAN_WAVE) {
    const wave = needs.slice(i, i + NEED_SCAN_WAVE);
    const reads = await Promise.all(wave.map((n) => listReceivedOffers(n.id)));
    for (const [j, read] of reads.entries()) {
      if (read.status !== "ok") incomplete = true;
      else if (read.rows.some((o) => o.offerId === offerId)) {
        return { status: "ok", needOrganizationId: wave[j]!.organization_id ?? null };
      } else if (read.rows.length >= RECEIVER_TEAM_OFFER_LIMIT) incomplete = true;
    }
  }
  return { status: incomplete ? "unavailable" : "not_of_workspace" };
}

/** Refusal word, or null when the work may start in this project / workspace. */
export async function offerProjectRefusal(
  client: SupabaseClient,
  userId: string,
  organizationId: string | null,
  offerId: string,
  /** An existing project; null = a new one, created in the acting workspace. */
  projectId: string | null,
): Promise<"project_not_of_demand_owner" | "error" | null> {
  const need = await readOfferNeedScope(client, userId, organizationId, offerId);
  if (need.status === "unavailable") return "error";
  if (need.status !== "ok") return "project_not_of_demand_owner";
  if (!projectId || !need.needOrganizationId) return null;
  const { data, error } = await db(client).from("projects").select("organization_id").eq("id", projectId).maybeSingle();
  if (error) return "error";
  return data?.organization_id === need.needOrganizationId ? null : "project_not_of_demand_owner";
}
