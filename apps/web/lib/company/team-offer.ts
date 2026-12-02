import "server-only";

import { cache } from "react";
import { readCompanyDemandsResult } from "@/lib/scouting/scouting";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import {
  emitOfferAnsweredNotification,
  emitOfferReceivedNotification,
  resolveTeamOfferCounterpart,
} from "@/lib/notifications/event-emitters";

import type { MatchNeed } from "@/lib/market/match-v1";
import { matchTeamToNeed } from "@/lib/market/match-team-v1";
import {
  offerToTeamMatchInput,
  summarizeTeamMatch,
  type OfferMatchView,
  offerRefusalOf,
  parseHandOffResult,
  parseOfferResult,
  parseOfferableDemand,
  parseReceivedOffer,
  parseSentOffer,
  parseTermsVersion,
  type OfferTermsInput,
  type OfferTermsVersion,
  type OfferWriteOutcome,
  type OfferableDemand,
  type ReceivedTeamOffer,
  type SentTeamOffer,
  type TeamOfferRefusal,
} from "@/lib/market/team-offer-model";

/**
 * OFFER A TEAM / BRIGADE AGAINST ONE DEMAND (owner decision E6, DEM-6 / WRK-6).
 *
 * Thin by design: every rule - who may offer, which demand is offerable, who may
 * answer, who may assign, and what the receiving side may see - lives in the
 * SECURITY DEFINER RPCs of migration 20261007150000. This module only carries the
 * caller's own RLS-scoped session to them and shapes the answers.
 *
 *   offer_team_to_demand_v1            brigade manager  -> one OPEN offer per (team, demand)
 *   list_team_offers_for_request_v1    demand receiver  -> team-level aggregates, NO member identity
 *   respond_team_demand_offer_v1       demand receiver  -> accept / decline
 *   hand_off_team_demand_offer_v1      demand receiver  -> ONE team_assignments row on its own project
 *   propose_team_demand_offer_terms_v1 either party     -> the next VERSION of the terms (20261011200000)
 *   list_team_demand_offer_terms_v1    either party     -> every version, side-labelled, no profile id
 *
 * Nothing here writes a table directly and nothing here reads a member.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export type TeamOfferWriteResult<T = Record<string, never>> =
  | ({ readonly status: "ok" } & T)
  | { readonly status: TeamOfferRefusal };

export type ReadResult<T> =
  | { readonly status: "ok"; readonly rows: readonly T[] }
  | { readonly status: "needs_migration" }
  | { readonly status: "unavailable" };

const MISSING = new Set(["42P01", "42703", "42883", "PGRST202", "PGRST205"]);

async function authed(): Promise<{ supabase: SupabaseClient; userId: string } | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? { supabase, userId: user.id } : null;
}

/**
 * The OTHER party of a team offer, as the recipient of its notification. It
 * is resolved server-side by `resolveTeamOfferCounterpart` (the notification
 * module, with the caller id this action verified and the event); the id
 * addresses one notification row and is never returned to the client
 * (decision 0033).
 */
const teamOfferCounterpart = resolveTeamOfferCounterpart;

async function readRows<T>(
  rpc: string,
  args: Record<string, unknown>,
  parse: (raw: unknown) => T | null,
): Promise<ReadResult<T>> {
  try {
    const ctx = await authed();
    if (!ctx) return { status: "unavailable" };
    const { data, error } = await asAny(ctx.supabase).rpc(rpc, args);
    if (error) {
      return error.code && MISSING.has(error.code) ? { status: "needs_migration" } : { status: "unavailable" };
    }
    const rows = (Array.isArray(data) ? data : []).flatMap((r: unknown) => {
      const p = parse(r);
      return p ? [p] : [];
    });
    return { status: "ok", rows };
  } catch (error) {
    console.error(`[team-offer] ${rpc} failed:`, error);
    return { status: "unavailable" };
  }
}

/** Open demand the manager of `teamId` may offer against (worker-board whitelist).
 *  v2 (20261122170000) = the same rows with duration, language, skills and
 *  tools, and no client column. Until it is applied, v1 answers; the model
 *  never reads v1's company_name, so the client is not shown either way. */
export async function listOfferableDemand(teamId: string): Promise<ReadResult<OfferableDemand>> {
  const v2 = await readRows("list_open_needs_for_offer_v2", { p_team_org_id: teamId }, parseOfferableDemand);
  if (v2.status !== "needs_migration") return v2;
  return readRows("list_open_demand_for_team_offer_v1", { p_team_org_id: teamId }, parseOfferableDemand);
}

/** The offering side's own offers for one team. */
export function listSentOffers(teamId: string): Promise<ReadResult<SentTeamOffer>> {
  return readRows("list_team_demand_offers_for_team_v1", { p_team_org_id: teamId }, parseSentOffer);
}

/**
 * The RECEIVING side: team-level aggregates for one demand the caller owns.
 * Zero rows for anyone else (the database answers empty, never an error).
 */
export async function listReceivedOffers(requestId: string): Promise<ReadResult<ReceivedTeamOffer>> {
  return readReceivedOffersOnce(requestId);
}

/** Read ONCE per demand per server render (perf 2026-10-22): the opening
 *  brief's offers line and the bell's open team-offer count asked the same
 *  demand's offers in one `/dashboard/company` render. Request-scoped — every
 *  navigation and every server action (accept / decline) reads again. */
const readReceivedOffersOnce = cache(
  async (requestId: string): Promise<ReadResult<ReceivedTeamOffer>> => readReceivedOffers(requestId),
);

async function readReceivedOffers(requestId: string): Promise<ReadResult<ReceivedTeamOffer>> {
  // v2 = v1 + offer_kind (20261011200000). Until it is applied, v1 answers and
  // every offer is a brigade, which is exactly what v1 could hold.
  const v2 = await readRows("list_team_offers_for_request_v2", { p_request_id: requestId }, parseReceivedOffer);
  if (v2.status !== "needs_migration") return v2;
  return readRows("list_team_offers_for_request_v1", { p_request_id: requestId }, parseReceivedOffer);
}

/** Ids per batch read: the database door reads at most this many positions. */
export const RECEIVED_OFFERS_BATCH_MAX = 20;

/**
 * The RECEIVING side for several demands in ONE call (perf 2026-12-02).
 * `list_team_offers_for_requests_v1` calls `list_team_offers_for_request_v2`
 * for each id and decides nothing itself, so every demand gets exactly the
 * rows the per-id read gives this caller, in its order. Before the batch
 * door is applied, or past its bound, each demand is read on its own
 * through the same per-id read as before.
 */
export async function listReceivedOffersMany(
  requestIds: readonly string[],
): Promise<Map<string, ReadResult<ReceivedTeamOffer>>> {
  // Asked order is kept (it is the order the rows come back in); the same
  // id list in the same render is read once.
  const ids = [...new Set(requestIds)];
  if (ids.length === 0) return new Map();
  if (ids.length > RECEIVED_OFFERS_BATCH_MAX) return readReceivedOffersOneByOne(ids);
  return readReceivedOffersManyOnce(ids.join(","));
}

/** Request-scoped like `readReceivedOffersOnce`: one batch per id set per render. */
const readReceivedOffersManyOnce = cache(
  async (key: string): Promise<Map<string, ReadResult<ReceivedTeamOffer>>> => {
    const ids = key.split(",");
    const batch = await readRows(
      "list_team_offers_for_requests_v1",
      { p_request_ids: ids },
      (raw) => {
        const requestId = (raw as { request_id?: unknown } | null)?.request_id;
        const offer = parseReceivedOffer(raw);
        return typeof requestId === "string" && offer ? { requestId, offer } : null;
      },
    );
    if (batch.status === "needs_migration") return readReceivedOffersOneByOne(ids);
    if (batch.status !== "ok") {
      const failed: ReadResult<ReceivedTeamOffer> = { status: batch.status };
      return new Map(ids.map((id): [string, ReadResult<ReceivedTeamOffer>] => [id, failed]));
    }
    const rows = new Map<string, ReceivedTeamOffer[]>(ids.map((id) => [id, []]));
    for (const { requestId, offer } of batch.rows) rows.get(requestId)?.push(offer);
    return new Map(
      ids.map((id): [string, ReadResult<ReceivedTeamOffer>] => [id, { status: "ok", rows: rows.get(id) ?? [] }]),
    );
  },
);

async function readReceivedOffersOneByOne(
  ids: readonly string[],
): Promise<Map<string, ReadResult<ReceivedTeamOffer>>> {
  const reads = await Promise.all(ids.map((id) => readReceivedOffersOnce(id)));
  return new Map(ids.map((id, i): [string, ReadResult<ReceivedTeamOffer>] => [id, reads[i]!]));
}

/** Every terms version of one offer, for either party; zero rows for anyone else. */
export function listOfferTerms(offerId: string): Promise<ReadResult<OfferTermsVersion>> {
  return readRows("list_team_demand_offer_terms_v1", { p_offer_id: offerId }, parseTermsVersion);
}

/** Whether the negotiation migration is live (a nil-id read answers zero rows when it is). */
export async function offerNegotiationAvailable(): Promise<boolean> {
  const r = await listOfferTerms("00000000-0000-0000-0000-000000000000");
  return r.status === "ok";
}

/** Bound on how many of the caller's own needs are asked per read. */
export const OPEN_TEAM_OFFER_SCAN_LIMIT = 20;
// The receiver v2 wraps v1, whose visible timeline is limited to 50 rows.
export const RECEIVER_TEAM_OFFER_LIMIT = 50;

/**
 * RECEIVING side, across the caller's own needs: how many team / brigade
 * offers on each are still `offered` — waiting for THIS company's answer
 * (walk 2026-10-11: an offer reached no surface on its own; the scouting
 * page opened another need and the bell never said a word). The SAME
 * receiver RPC the section renders; a failed read counts nothing.
 */
export async function countOpenTeamOffersByDemand(
  demandIds: readonly string[],
): Promise<Map<string, number>> {
  const { byDemand } = await readOpenTeamOffersByDemand(demandIds);
  return new Map([...byDemand].map(([id, offers]) => [id, offers.length]));
}

async function readOpenTeamOffersByDemand(demandIds: readonly string[]) {
  const ids = [...new Set(demandIds)];
  const scanned = ids.slice(0, OPEN_TEAM_OFFER_SCAN_LIMIT);
  const many = await listReceivedOffersMany(scanned);
  const reads = scanned.map((id): ReadResult<ReceivedTeamOffer> => many.get(id) ?? { status: "unavailable" });
  const byDemand = new Map<string, readonly ReceivedTeamOffer[]>();
  let unreadable = ids.length > OPEN_TEAM_OFFER_SCAN_LIMIT;
  reads.forEach((read, index) => {
    if (read.status !== "ok") {
      unreadable = true;
      return;
    }
    if (read.rows.length >= RECEIVER_TEAM_OFFER_LIMIT) unreadable = true;
    const offers = read.rows.filter((offer) => offer.status === "offered");
    if (offers.length > 0) byDemand.set(ids[index]!, offers);
  });
  return { byDemand, unreadable };
}

/** Current needs the existing receiver can act on, shared by the signal and its destination. */
export const readPendingTeamOffers = cache(async () => {
  const demands = await readCompanyDemandsResult();
  if (demands === null) return { groups: [], unreadable: true };
  // The existing receiver RPC also admits authorized organization colleagues.
  const open = demands.rows.filter((demand) => demand.status === "submitted");
  const { byDemand, unreadable } = await readOpenTeamOffersByDemand(open.map((demand) => demand.id));
  const groups = open.flatMap((demand) => {
    const offers = byDemand.get(demand.id);
    return offers ? [{ demand, offers }] : [];
  });
  return { groups, unreadable: demands.truncated || unreadable };
});

/**
 * The employer-side section: each offer joined with how the offered team fits THIS
 * need. `matchTeamToNeed` is called WITHOUT member subjects, so it runs on the
 * `team_aggregate` basis and per-member eligibility stays unknown by construction.
 * `need` null (the demand is not structured) -> the offers still show, unmatched.
 */
export async function loadTeamOffersForDemand(
  requestId: string,
  need: MatchNeed | null,
): Promise<{ readonly offers: readonly { offer: ReceivedTeamOffer; match: OfferMatchView | null }[] } | null> {
  const res = await listReceivedOffers(requestId);
  if (res.status !== "ok") return null;
  return {
    offers: res.rows.map((offer) => ({
      offer,
      match: need ? summarizeTeamMatch(matchTeamToNeed(need, offerToTeamMatchInput(offer))) : null,
    })),
  };
}

export async function offerTeamToDemand(input: {
  readonly teamId: string;
  readonly requestId: string;
  readonly note?: string | null;
}): Promise<TeamOfferWriteResult<{ outcome: OfferWriteOutcome; offerId: string }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const { data, error } = await asAny(ctx.supabase).rpc("offer_team_to_demand_v1", {
    p_team_org_id: input.teamId,
    p_request_id: input.requestId,
    p_note: input.note ?? null,
  });
  if (error) return { status: offerRefusalOf(error) };
  const parsed = parseOfferResult(data);
  if (!parsed) return { status: "error" };
  // The demand owner hears of a NEW offer, after the write (an existing open
  // offer was already announced). Awaited, never fails the offer.
  if (parsed.outcome === "created") {
    await emitOfferReceivedNotification({
      kind: "team",
      offerId: parsed.offerId,
      requestId: input.requestId,
      recipientProfileId: await teamOfferCounterpart(parsed.offerId, ctx.userId, "offered"),
      actorProfileId: ctx.userId,
    });
  }
  return { status: "ok", ...parsed };
}

export async function withdrawTeamOffer(
  offerId: string,
): Promise<TeamOfferWriteResult<{ outcome: "withdrawn" | "already_withdrawn" }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const { data, error } = await asAny(ctx.supabase).rpc("withdraw_team_demand_offer_v1", { p_offer_id: offerId });
  if (error) return { status: offerRefusalOf(error) };
  return { status: "ok", outcome: data === "already_withdrawn" ? "already_withdrawn" : "withdrawn" };
}

export async function respondToTeamOffer(input: {
  readonly offerId: string;
  readonly decision: "accept" | "decline";
  /** The terms version the person saw and agrees to (null = no terms). An
   *  accept is refused with `terms_changed` when another version is proposed
   *  by then (v2, 20261020172000) — never an agreement to unseen terms. */
  readonly expectedVersion?: number | null;
}): Promise<TeamOfferWriteResult<{ outcome: "accepted" | "declined" | "already_accepted" | "already_declined" }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  let { data, error } = await asAny(ctx.supabase).rpc("respond_team_demand_offer_v2", {
    p_offer_id: input.offerId,
    p_decision: input.decision,
    p_expected_version: input.expectedVersion ?? null,
  });
  // Until the v2 migration is applied: v1, exactly as before.
  if (error && ["42883", "PGRST202"].includes((error as { code?: string }).code ?? "")) {
    ({ data, error } = await asAny(ctx.supabase).rpc("respond_team_demand_offer_v1", {
      p_offer_id: input.offerId,
      p_decision: input.decision,
    }));
  }
  if (error) return { status: offerRefusalOf(error) };
  if (data === "accepted" || data === "declined" || data === "already_accepted" || data === "already_declined") {
    // The team that offered hears the answer — once, on the real decision.
    if (data === "accepted" || data === "declined") {
      await emitOfferAnsweredNotification({
        kind: "team",
        offerId: input.offerId,
        recipientProfileId: await teamOfferCounterpart(input.offerId, ctx.userId, data),
        actorProfileId: ctx.userId,
        decision: data,
      });
    }
    return { status: "ok", outcome: data };
  }
  return { status: "error" };
}

export async function handOffTeamOffer(input: {
  readonly offerId: string;
  readonly projectId: string;
  readonly workObjectId?: string | null;
  readonly taskId?: string | null;
}): Promise<TeamOfferWriteResult<{ outcome: "created" | "already_assigned"; assignmentId: string }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const { data, error } = await asAny(ctx.supabase).rpc("hand_off_team_demand_offer_v1", {
    p_offer_id: input.offerId,
    p_project_id: input.projectId,
    p_work_object_id: input.workObjectId ?? null,
    p_task_id: input.taskId ?? null,
  });
  if (error) return { status: offerRefusalOf(error) };
  const parsed = parseHandOffResult(data);
  return parsed ? { status: "ok", ...parsed } : { status: "error" };
}

export async function proposeOfferTerms(
  offerId: string,
  terms: OfferTermsInput,
): Promise<TeamOfferWriteResult<{ version: number }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const { data, error } = await asAny(ctx.supabase).rpc("propose_team_demand_offer_terms_v1", {
    p_offer_id: offerId,
    p_capacity: terms.capacity,
    p_rate_text: terms.rateText,
    p_start_date: terms.startDate,
    p_end_date: terms.endDate,
    p_scope_text: terms.scopeText,
    p_conditions_text: terms.conditionsText,
  });
  if (error) return { status: offerRefusalOf(error) };
  const version = data && typeof data === "object" ? (data as { version?: unknown }).version : null;
  return typeof version === "number" ? { status: "ok", version } : { status: "error" };
}
