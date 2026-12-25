import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { demandsOfWorkspaceFilter } from "@/lib/demand/demand-org-scope";

import { RECEIVER_TEAM_OFFER_LIMIT, listReceivedOffers } from "./team-offer";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db(client: SupabaseClient): any {
  return client;
}

/** Needs read per page, and how many are asked at once. */
const NEED_PAGE = 100;
const NEED_SCAN_WAVE = 20;

type Need = { readonly id: string; readonly organization_id: string | null; readonly profile_id: string | null };

export type OfferNeed =
  /** null = the caller's own need, posted without an organization (the
   *  hand-off RPC ties it to their company). */
  | { readonly status: "ok"; readonly needOrganizationId: string | null }
  /** not_found = read in full, and no need of the caller's holds this offer. */
  | { readonly status: "not_found" | "unavailable" };

/**
 * Whose need is this offer for? The database lets the need's POSTER hand an
 * offer off to any project of a company they created, so a person who runs A
 * and B (or left A) could put A's need into B. The answer is the NEED's own
 * organization, whichever workspace the caller acts for.
 *
 * `requestId` is the need the caller's screen says the offer is for. It is
 * only a hint: the receiver-gated offer read proves the offer is really on
 * it. Without a hint (the chat, an assistant) the acting workspace's needs
 * and the caller's own are read to the end, so a poster with many needs is
 * never refused for having them.
 */
export async function readOfferNeed(
  client: SupabaseClient,
  userId: string,
  organizationId: string | null,
  offerId: string,
  requestId: string | null,
): Promise<OfferNeed> {
  let incomplete = false;
  const tried = new Set<string>();

  async function holdsOffer(needId: string): Promise<boolean> {
    tried.add(needId);
    const read = await listReceivedOffers(needId);
    if (read.status !== "ok") incomplete = true;
    else if (read.rows.some((o) => o.offerId === offerId)) return true;
    else if (read.rows.length >= RECEIVER_TEAM_OFFER_LIMIT) incomplete = true;
    return false;
  }

  // A need without an organization is settled only for its own poster.
  const answer = (need: Need): OfferNeed =>
    need.organization_id || need.profile_id === userId
      ? { status: "ok", needOrganizationId: need.organization_id ?? null }
      : { status: "not_found" };

  const needs = () => db(client).from("customer_requests").select("id, organization_id, profile_id");

  if (requestId && (await holdsOffer(requestId))) {
    const { data, error } = await needs().eq("id", requestId).maybeSingle();
    return error || !data ? { status: "unavailable" } : answer(data as Need);
  }

  const lists: (() => unknown)[] = [() => needs().eq("profile_id", userId)];
  if (organizationId) lists.unshift(() => needs().or(demandsOfWorkspaceFilter(userId, organizationId)));
  for (const list of lists) {
    for (let from = 0; ; from += NEED_PAGE) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (list() as any)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, from + NEED_PAGE - 1);
      if (error || !Array.isArray(data)) return { status: "unavailable" };
      const page = (data as Need[]).filter((n) => !tried.has(n.id));
      for (let i = 0; i < page.length; i += NEED_SCAN_WAVE) {
        const wave = page.slice(i, i + NEED_SCAN_WAVE);
        const held = await Promise.all(wave.map((n) => holdsOffer(n.id)));
        const at = held.indexOf(true);
        if (at >= 0) return answer(wave[at]!);
      }
      if (data.length < NEED_PAGE) break;
    }
  }
  return { status: incomplete ? "unavailable" : "not_found" };
}

/**
 * Refusal word, or null when the work may start in this project / workspace.
 * `need_unreadable` = it could not be checked just now; trying again may help.
 */
export async function offerProjectRefusal(
  client: SupabaseClient,
  userId: string,
  organizationId: string | null,
  offerId: string,
  /** An existing project; null = a new one, created in the acting workspace. */
  projectId: string | null,
  requestId: string | null = null,
): Promise<"project_not_of_demand_owner" | "need_unreadable" | null> {
  const need = await readOfferNeed(client, userId, organizationId, offerId, requestId);
  if (need.status === "unavailable") return "need_unreadable";
  if (need.status !== "ok") return "project_not_of_demand_owner";
  if (!need.needOrganizationId) return null;
  if (!projectId) return organizationId === need.needOrganizationId ? null : "project_not_of_demand_owner";
  const { data, error } = await db(client).from("projects").select("organization_id").eq("id", projectId).maybeSingle();
  if (error) return "need_unreadable";
  return data?.organization_id === need.needOrganizationId ? null : "project_not_of_demand_owner";
}
