import "server-only";

import { cache } from "react";
import { readCompanyDemandsResult } from "@/lib/scouting/scouting";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { notifyBooking } from "@/lib/booking/booking-notify";
import {
  emitCandidateOfferAnsweredNotification,
  emitOfferAnsweredNotification,
  emitOfferReceivedNotification,
  resolveTeamOfferCounterpart,
} from "@/lib/notifications/event-emitters";

import { readOfferSupplierOrganizations } from "./managed-organizations";
import { announceOfferChange } from "./offer-change-notice";
import type { MatchNeed } from "@/lib/market/match-v1";
import { matchTeamToNeed } from "@/lib/market/match-team-v1";
import {
  offerToTeamMatchInput,
  summarizeTeamMatch,
  type OfferMatchView,
  crewRefusalOf,
  offerRefusalOf,
  parseHandOffResult,
  parseOfferResult,
  parseOfferableDemand,
  parseReceivedOffer,
  parseSentOffer,
  parseTermsVersion,
  parseOfferProgress,
  parseOfferCandidate,
  parseMyOfferCandidacy,
  parseMyAgencyProposalChoice,
  type MyAgencyProposalChoice,
  type MyOfferCandidacy,
  type OfferCandidate,
  type OfferProgress,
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

const READ_PAGE = 1000;

async function readRows<T>(
  rpc: string,
  args: Record<string, unknown>,
  parse: (raw: unknown) => T | null,
  /** Read every page: the API answers at most 1000 rows at a time. */
  whole = false,
): Promise<ReadResult<T>> {
  try {
    const ctx = await authed();
    if (!ctx) return { status: "unavailable" };
    const raw: unknown[] = [];
    for (;;) {
      const read = asAny(ctx.supabase).rpc(rpc, args);
      const { data, error } = await (whole ? read.range(raw.length, raw.length + READ_PAGE - 1) : read);
      if (error) {
        return error.code && MISSING.has(error.code) ? { status: "needs_migration" } : { status: "unavailable" };
      }
      const page: unknown[] = Array.isArray(data) ? data : [];
      raw.push(...page);
      if (!whole || page.length < READ_PAGE) break;
    }
    const rows = raw.flatMap((r: unknown) => {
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
 *  never reads v1's company_name, so the client is not shown either way.
 *  v3 (20261209150000) = v2 + the need's kind (opportunity_type,
 *  target_supply, engagement_form; closed vocabularies). Until it is
 *  applied, v2 answers and the kind reads as unknown. */
export async function listOfferableDemand(teamId: string): Promise<ReadResult<OfferableDemand>> {
  const v3 = await readRows("list_open_needs_for_offer_v3", { p_team_org_id: teamId }, parseOfferableDemand);
  if (v3.status !== "needs_migration") return v3;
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

// Every demand on the page shares the signed-in person's three authority reads.
const offerSupplierOrganizations = cache(async () => {
  try {
    const ctx = await authed();
    return ctx ? await readOfferSupplierOrganizations(ctx.supabase, ctx.userId) : null;
  } catch {
    return null;
  }
});

async function readReceivedOffers(requestId: string): Promise<ReadResult<ReceivedTeamOffer>> {
  // v2 = v1 + offer_kind (20261011200000). Until it is applied, v1 answers and
  // every offer is a brigade, which is exactly what v1 could hold.
  const v2 = await readRows("list_team_offers_for_request_v2", { p_request_id: requestId }, parseReceivedOffer);
  const result = v2.status === "needs_migration"
    ? await readRows("list_team_offers_for_request_v1", { p_request_id: requestId }, parseReceivedOffer)
    : v2;
  if (result.status !== "ok" || !result.rows.length) return result;
  const authority = await offerSupplierOrganizations();
  return {
    status: "ok",
    rows: result.rows.map((offer) => ({
      ...offer,
      mySide: authority?.ids.has(offer.teamId) ? "supplier" : authority?.complete ? "receiver" : null,
    })),
  };
}

/** Every terms version of one offer, for either party; zero rows for anyone else. */
/** v2 (20261209230000) = v1 + place + the two confirmations; v1 while it is missing. */
export async function listOfferTerms(offerId: string): Promise<ReadResult<OfferTermsVersion>> {
  const v2 = await readRows("list_team_demand_offer_terms_v2", { p_offer_id: offerId }, parseTermsVersion);
  if (v2.status !== "needs_migration") return v2;
  return readRows("list_team_demand_offer_terms_v1", { p_offer_id: offerId }, parseTermsVersion);
}

/** Where one offer stands, for either party; null when unreadable or not a party. */
export async function loadOfferProgress(offerId: string): Promise<ReadResult<OfferProgress>> {
  return readRows("team_demand_offer_progress_v2", { p_offer_id: offerId }, parseOfferProgress);
}

/** A step that can truly happen again on the same version (confirm, crew
 *  change, confirm): the database says when it did, so each is its own notice. */
const freshFact = () => Date.now().toString(36);

const MISSING_FN = new Set(["42883", "PGRST202"]);
const missingFn = (error: unknown) => MISSING_FN.has(((error as { code?: string } | null)?.code) ?? "");

/** A party confirms the LATEST terms version it has on screen (after the
 *  client's preliminary yes). Both confirmations on one version = agreed. */
export async function confirmOfferTerms(
  offerId: string,
  expectedVersion: number,
  crewToken: string | null = null,
): Promise<TeamOfferWriteResult<{ outcome: "confirmed" | "agreed" | "already_confirmed"; version: number }> | { status: "crew_changed" }> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const { data, error } = await asAny(ctx.supabase).rpc("confirm_team_demand_offer_terms_v2", {
    p_offer_id: offerId,
    p_expected_version: expectedVersion,
    p_expected_crew_token: crewToken,
  });
  if (error?.code === "22023" && error.message === "crew_changed") return { status: "crew_changed" };
  if (error) return { status: offerRefusalOf(error) };
  const d = (data ?? {}) as { outcome?: unknown; version?: unknown };
  const outcome = d.outcome === "agreed" || d.outcome === "already_confirmed" ? d.outcome : d.outcome === "confirmed" ? "confirmed" : null;
  if (!outcome || typeof d.version !== "number") return { status: "error" };
  if (outcome !== "already_confirmed") {
    await announceOfferChange(ctx, offerId, outcome === "agreed" ? "terms_agreed" : "terms_confirmed", d.version, freshFact());
  }
  return { status: "ok", outcome, version: d.version };
}

/** The supplier names the crew (one of its own brigades) a company offer works with. */
export async function nameOfferUnit(
  offerId: string,
  unitTeamOrgId: string,
): Promise<TeamOfferWriteResult<{ outcome: "named" | "unchanged"; confirmationsCleared: boolean }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const { data, error } = await asAny(ctx.supabase).rpc("name_team_demand_offer_unit_v1", {
    p_offer_id: offerId,
    p_unit_team_org_id: unitTeamOrgId,
  });
  if (error) return { status: crewRefusalOf(error) };
  const d = data as { outcome?: unknown; confirmations_cleared?: unknown } | null;
  const outcome = d?.outcome;
  // Both confirmations are gone: the other side must hear it has to confirm again.
  if (outcome === "named" && d?.confirmations_cleared === true) {
    await announceOfferChange(ctx, offerId, "crew_changed", null, freshFact());
  }
  return outcome === "named" || outcome === "unchanged"
    ? { status: "ok", outcome, confirmationsCleared: d?.confirmations_cleared === true }
    : { status: "error" };
}

/**
 * The crews the supplier may name for THIS offer — by the database's own rule
 * (offer_crew_eligible_v1: a brigade of the offering organization's owner
 * with a member on the offering company's active roster), so the picker
 * never offers a brigade the naming would refuse.
 */
export function listOfferCrewOptions(offerId: string): Promise<ReadResult<{ id: string; name: string; memberCount: number }>> {
  return readRows("list_offer_crew_options_v1", { p_offer_id: offerId }, (raw) => {
    const r = raw as { unit_team_org_id?: unknown; name?: unknown; member_count?: unknown } | null;
    if (!r || typeof r.unit_team_org_id !== "string") return null;
    return {
      id: r.unit_team_org_id,
      name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : "-",
      memberCount: typeof r.member_count === "number" ? r.member_count : 0,
    };
  });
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
  const reads = await Promise.all(ids.slice(0, OPEN_TEAM_OFFER_SCAN_LIMIT).map((id) => listReceivedOffers(id)));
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
  if (error) return { status: crewRefusalOf(error) };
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
      // No organizationId: the offering team's session cannot read the
      // buyer's unshared need (RLS), and `offer_team_to_demand_v1` does not
      // return the need's organization, so the owner's bell stays unbound
      // (SQL follow-up: return `organization_id` from the RPC).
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
  const outcome = data === "already_withdrawn" ? "already_withdrawn" : "withdrawn";
  if (outcome === "withdrawn") await announceOfferChange(ctx, offerId, "withdrawn", null);
  return { status: "ok", outcome };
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
        // No organizationId: the responding buyer cannot SELECT the offer row
        // (RLS) and `respond_team_demand_offer_v2` does not return the offering
        // team's organization, so the team's bell stays unbound (SQL
        // follow-up: return `team_org_id` from the RPC).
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
  const args = {
    p_offer_id: input.offerId,
    p_project_id: input.projectId,
    p_work_object_id: input.workObjectId ?? null,
    p_task_id: input.taskId ?? null,
  };
  // v2 (20261209230000): a company offer hands off its named crew once the
  // terms are agreed by both; a brigade exactly as v1. v1 while v2 is missing.
  let { data, error } = await asAny(ctx.supabase).rpc("hand_off_team_demand_offer_v2", args);
  if (error && missingFn(error)) {
    ({ data, error } = await asAny(ctx.supabase).rpc("hand_off_team_demand_offer_v1", args));
  }
  if (error) return { status: offerRefusalOf(error) };
  const parsed = parseHandOffResult(data);
  return parsed ? { status: "ok", ...parsed } : { status: "error" };
}

export async function proposeOfferTerms(
  offerId: string,
  terms: OfferTermsInput,
  opts: { readonly announce?: boolean } = {},
): Promise<TeamOfferWriteResult<{ version: number }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const v1Args = {
    p_offer_id: offerId,
    p_capacity: terms.capacity,
    p_rate_text: terms.rateText,
    p_start_date: terms.startDate,
    p_end_date: terms.endDate,
    p_scope_text: terms.scopeText,
    p_conditions_text: terms.conditionsText,
  };
  // v2 (20261209230000) = v1 + place, and also after the preliminary yes.
  let { data, error } = await asAny(ctx.supabase).rpc("propose_team_demand_offer_terms_v2", {
    ...v1Args,
    p_place_text: terms.placeText,
  });
  if (error && missingFn(error)) {
    ({ data, error } = await asAny(ctx.supabase).rpc("propose_team_demand_offer_terms_v1", v1Args));
  }
  if (error) return { status: offerRefusalOf(error) };
  const version = data && typeof data === "object" ? (data as { version?: unknown }).version : null;
  if (typeof version !== "number") return { status: "error" };
  if (opts.announce !== false) await announceOfferChange(ctx, offerId, "terms_proposed", version);
  return { status: "ok", version };
}

// ── Agency candidates on an open need (20261209233000) ────────────────────

/** Either party: the candidates on one offer (a pseudonym and facts for the client). */
export function listOfferCandidates(offerId: string): Promise<ReadResult<OfferCandidate>> {
  return readRows("list_offer_candidates_v1", { p_offer_id: offerId }, parseOfferCandidate);
}

/** The worker: every time an agency proposed them (their notice; never the client). */
export function listMyOfferCandidacies(): Promise<ReadResult<MyOfferCandidacy>> {
  return readRows("list_my_offer_candidacies_v1", {}, parseMyOfferCandidacy);
}

/** The worker: their agencies and whether each may propose them (OI-198). */
export function listMyAgencyProposalChoices(): Promise<ReadResult<MyAgencyProposalChoice>> {
  return readRows("list_my_agency_proposal_choices_v1", {}, parseMyAgencyProposalChoice, true);
}

/** The worker forbids one agency to propose them, or allows it again. */
export async function setMyAgencyProposalChoice(
  agencyCompanyId: string,
  forbidden: boolean,
): Promise<TeamOfferWriteResult<{ forbidden: boolean }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const { data, error } = await asAny(ctx.supabase).rpc("set_my_agency_proposal_choice_v1", {
    p_agency_company_id: agencyCompanyId,
    p_forbidden: forbidden,
  });
  if (error) return { status: offerRefusalOf(error) };
  return data === "forbidden" || data === "allowed" ? { status: "ok", forbidden: data === "forbidden" } : { status: "error" };
}

/** The agency attaches one worker of its own active roster to its company offer. */
export async function addOfferCandidate(
  offerId: string,
  workerId: string,
): Promise<TeamOfferWriteResult<{ outcome: "added" | "already_added" }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const { data, error } = await asAny(ctx.supabase).rpc("add_offer_candidate_v1", {
    p_offer_id: offerId,
    p_worker_id: workerId,
  });
  if (error) return { status: offerRefusalOf(error) };
  const outcome = (data as { outcome?: unknown } | null)?.outcome;
  return outcome === "added" || outcome === "already_added" ? { status: "ok", outcome } : { status: "error" };
}

export async function withdrawOfferCandidate(
  candidateId: string,
): Promise<TeamOfferWriteResult<{ outcome: "withdrawn" | "already_withdrawn" }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  const { data, error } = await asAny(ctx.supabase).rpc("withdraw_offer_candidate_v1", { p_candidate_id: candidateId });
  if (error) return { status: offerRefusalOf(error) };
  return { status: "ok", outcome: data === "already_withdrawn" ? "already_withdrawn" : "withdrawn" };
}

/** The CLIENT chooses a candidate: the existing connection / share / candidate
 *  offer, and the existing accept path proposes the booking to the worker. */
export async function selectOfferCandidate(
  candidateId: string,
  note: string | null,
  acceptedTermId: string | null = null,
): Promise<TeamOfferWriteResult<{ outcome: "selected" | "already_selected" }>> {
  const ctx = await authed();
  if (!ctx) return { status: "not_authed" };
  // v2 (20261210120000) records the agency's placement term the client
  // accepted; until it is applied no term exists and v1 is the whole rule.
  let { data, error } = await asAny(ctx.supabase).rpc("select_offer_candidate_v2", {
    p_candidate_id: candidateId,
    p_note: note,
    p_accepted_term_id: acceptedTermId,
  });
  if (error && (error.code === "PGRST202" || error.code === "42883")) {
    ({ data, error } = await asAny(ctx.supabase).rpc("select_offer_candidate_v1", {
      p_candidate_id: candidateId,
      p_note: note,
    }));
  }
  if (error) return { status: offerRefusalOf(error) };
  const d = (data ?? {}) as { outcome?: unknown; candidate_offer_id?: unknown; booking_id?: unknown };
  const outcome = d.outcome;
  if (outcome !== "selected" && outcome !== "already_selected") return { status: "error" };
  // The choice runs the agency's own accept path in SQL, so it is told the
  // same as the bridge path (bridge-actions respondCandidateOfferAction):
  // the worker hears of the proposed booking, the agency that the company
  // chose. Only on the real choice, never on a repeat. Never throws: the
  // decision is already recorded.
  if (outcome === "selected") {
    const offerId = typeof d.candidate_offer_id === "string" && UUID_RE.test(d.candidate_offer_id) ? d.candidate_offer_id : null;
    const bookingId = typeof d.booking_id === "string" && UUID_RE.test(d.booking_id) ? d.booking_id : null;
    if (bookingId && bookingId !== offerId) {
      await notifyBooking(ctx.supabase, bookingId, "booking_proposed");
    }
    // Who proposed the candidate is resolved inside the notification module,
    // the same way as the bridge path: `created_by` is closed to the client
    // from 20261210121000 on (the client sees only its own agency).
    if (offerId) {
      await emitCandidateOfferAnsweredNotification({
        offerId,
        actorProfileId: ctx.userId,
        decision: "accepted",
        session: ctx.supabase,
      });
    }
  }
  return { status: "ok", outcome };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
