import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { emitTeamOfferChangeNotification } from "@/lib/notifications/event-emitters";
import type { TeamOfferChange } from "@/lib/notifications/events";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db(client: SupabaseClient): any {
  return client;
}

/**
 * The other party hears that the offer CHANGED (new terms, a confirmation, another
 * crew, a withdrawal). Awaited, never fails the write. The recipient comes from the
 * party-gated read the offer's own thread uses (`team_offer_thread_party_v1`,
 * under the caller's session: rows only for a party); the id addresses one
 * notification row and is never returned to the client (decision 0033).
 */
export async function announceOfferChange(
  ctx: { supabase: SupabaseClient; userId: string },
  offerId: string,
  change: TeamOfferChange,
  version: number | null,
  occurrence?: string,
): Promise<void> {
  try {
    const { data: rows } = await db(ctx.supabase).rpc("team_offer_thread_party_v1", { p_offer_id: offerId });
    const party = (Array.isArray(rows) ? rows[0] : null) as { side?: unknown; counterpart_profile_id?: unknown } | null;
    if (party?.side !== "supplier" && party?.side !== "receiver") return;
    let requestId: string | null = null;
    if (party.side === "supplier") {
      // The client's bell opens the need this offer is for; the supplier
      // reads its own offer row under RLS.
      const { data: offer } = await db(ctx.supabase)
        .from("team_demand_offers").select("request_id").eq("id", offerId).maybeSingle();
      requestId = typeof offer?.request_id === "string" ? offer.request_id : null;
    }
    await emitTeamOfferChangeNotification({
      offerId,
      to: party.side === "supplier" ? "client" : "supplier",
      change,
      version,
      occurrence,
      requestId,
      recipientProfileId: typeof party.counterpart_profile_id === "string" ? party.counterpart_profile_id : null,
      actorProfileId: ctx.userId,
    });
  } catch (error) {
    console.error("[team-offer] change notice failed:", error);
  }
}
