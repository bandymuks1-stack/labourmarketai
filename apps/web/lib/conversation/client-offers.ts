"use server";

import "server-only";

import { listOfferedCandidatesForRequest } from "@/lib/agency/bridge-read";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { listCompanyDemands } from "@/lib/scouting/scouting";
import { listReceivedOffers } from "@/lib/company/team-offer";

import {
  CLIENT_OFFERS_CHAT_LIMIT,
  CLIENT_OFFERS_DEMAND_SCAN_LIMIT,
  type ClientChatOffer,
  type ClientChatTeamOffer,
  type ClientOffersChatResult,
} from "@/lib/conversation/client-offers-contract";

/**
 * CLIENT-side chat read of the agency bridge (owner contract 2026-09-04 §15,
 * AGENCY real business journey — the client's half).
 *
 * The agency's chain by sentence was prod-proven (#1466/#1473): invite client
 * → share → propose a candidate → offer `offered`. The CLIENT's decision on
 * that offer existed only as buttons on the scouting page. This read gives
 * the chat the SAME rows that page renders — through the SAME canonical
 * reads (`listCompanyDemands`, the offered-candidates RPC), never a second
 * projection — so "kokius kandidatus pasiūlė agentūra?" can be answered and
 * decided inside the conversation.
 *
 * Reads only OPEN offers (`offerStatus === "offered"`) on the company's open
 * demands, capped for display. No worker name leaves the RPC (it does not
 * return one); the note is the agency's own wording, shown to the client the
 * RPC already authorizes. Every degraded state is a named kind.
 */
export async function loadClientOffersForChat(): Promise<ClientOffersChatResult> {
  const company = await requireEmployerCompany();
  if (!company.ok) return { kind: "no-company" };
  try {
    const demands = (await listCompanyDemands()).filter(
      (d) => d.status !== "closed" && d.status !== "draft",
    );
    const scanned = demands.slice(0, CLIENT_OFFERS_DEMAND_SCAN_LIMIT);
    // The agency-candidate reads and the team-offer reads are independent of
    // each other, so they run as ONE wave instead of two in sequence (perf
    // 2026-10-22) — the same reads, the same rows, half the waiting.
    let offersUnreadable = false;
    const [perDemand, teamRead] = await Promise.all([
      Promise.all(
        scanned.map(async (d) => {
          const read = await listOfferedCandidatesForRequest(d.id);
          // A read that did not answer lists nothing for this need and marks
          // the answer incomplete; it never passes as "nobody offered".
          if (read.status !== "ok") {
            offersUnreadable = true;
            return [];
          }
          return read.rows
            .filter((r) => r.offerStatus === "offered")
            .map<ClientChatOffer>((r) => ({
              offerId: r.offerId,
              requestId: d.id,
              demandTitle: d.title,
              agencyName: r.agencyName,
              note: r.note,
              createdAt: r.createdAt,
            }));
        }),
      ),
      readTeamOffersPerDemand(scanned),
    ]);
    const offers = perDemand
      .flat()
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .slice(0, CLIENT_OFFERS_CHAT_LIMIT);
    const teamOffers = teamRead.perDemand
      .flat()
      .sort((a, b) => (a.status === "offered" ? 0 : 1) - (b.status === "offered" ? 0 : 1) || (a.offeredAt < b.offeredAt ? 1 : -1))
      .slice(0, CLIENT_OFFERS_CHAT_LIMIT);
    return {
      kind: "ok",
      offers,
      teamOffers,
      teamOffersUnreadable: teamRead.unreadable,
      offersUnreadable,
      openDemands: demands.length,
    };
  } catch {
    return { kind: "error" };
  }
}

/** Brigades / companies offered against the same needs — the receiver-gated
 *  RPC the scouting section renders (team-level aggregates only). A failed
 *  read lists nothing for that need and marks the answer `unreadable`; it never
 *  invents an offer and never passes as "nobody offered". Module-private
 *  (this is a "use server" module: only the action above is exported). */
async function readTeamOffersPerDemand(
  scanned: readonly { id: string; title: string }[],
): Promise<{ perDemand: ClientChatTeamOffer[][]; unreadable: boolean }> {
  let unreadable = false;
  const perDemand = await Promise.all(
    scanned.map(async (d) => {
      const r = await listReceivedOffers(d.id);
      if (r.status !== "ok") {
        unreadable = true;
        return [];
      }
      return r.rows.flatMap<ClientChatTeamOffer>((o) =>
        o.status === "offered" || o.status === "accepted" || o.status === "assigned"
          ? [{
              offerId: o.offerId,
              requestId: d.id,
              demandTitle: d.title,
              teamName: o.teamName,
              status: o.status,
              memberCount: o.memberCount,
              offeredAt: o.offeredAt,
            }]
          : [],
      );
    }),
  );
  return { perDemand, unreadable };
}
