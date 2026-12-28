/**
 * OFFERING A TEAM / BRIGADE AGAINST ONE DEMAND — the pure model (owner decision E6).
 *
 * No IO, no Supabase, no "use server". Everything here is a total function over
 * the RPC rows of migration 20261007150000_team_demand_offer_v1, so the privacy
 * boundary can be pinned by a unit test:
 *
 *   - the receiving side's row type has NO member identity field (no profile id,
 *     no worker id, no name). It cannot be added without breaking the guard;
 *   - the TeamMatchInputV1 handed to `matchTeamToNeed` is built from those
 *     aggregates alone, so the matcher runs on the `team_aggregate` basis — a
 *     per-member result is, by construction, unreachable on this surface.
 *
 * UNKNOWN IS NOT ZERO (SEP-7): a team that never filled in team_details has
 * `availability: unknown`, not `not_available`; a skill list that is empty is a
 * stated missing fact in the matcher, never "this team has no skills".
 */

import type { MatchStatus } from "./match-v1";
import type { TeamMatchResultV1 } from "./match-team-v1";
import type { TeamMatchInputV1 } from "./team-match-contract";
import {
  ENGAGEMENT_FORMS,
  OPPORTUNITY_TYPES,
  TARGET_SUPPLIES,
  type EngagementForm,
  type OpportunityType,
  type TargetSupply,
} from "@/lib/demand/structured-demand-v2";
import { parseTypedInteger } from "@/lib/numbers/number-text";

export type TeamOfferStatus = "offered" | "accepted" | "declined" | "withdrawn" | "assigned";

/** One offer as the RECEIVING organisation may read it: team-level facts only. */
export interface ReceivedTeamOffer {
  readonly mySide: "receiver" | "supplier" | null;
  readonly offerId: string;
  readonly teamId: string;
  readonly teamName: string;
  readonly status: TeamOfferStatus;
  readonly note: string | null;
  readonly offeredAt: string;
  readonly respondedAt: string | null;
  /** Set once the unit is on a project; the existing resolver then names members. */
  readonly assignmentId: string | null;
  readonly memberCount: number;
  readonly deployableMin: number | null;
  readonly deployableMax: number | null;
  /** null = the team never filled in its details (unknown, not "unavailable"). */
  readonly availabilityStatus: "available_now" | "available_from" | "not_available" | null;
  readonly availableFrom: string | null;
  readonly destinationCountries: readonly string[] | null;
  readonly accommodationNeeded: boolean | null;
  readonly transportOwn: boolean | null;
  readonly detailsUpdatedAt: string | null;
  readonly skills: ReadonlyArray<{ slug: string; declared: number; confirmed: number }>;
  readonly languages: ReadonlyArray<{ code: string; level: string | null; count: number }>;
  readonly consentedMembers: number;
  /** 'team' = a brigade (a unit that can be assigned); 'organization' = a
   *  company / agency offering itself (20261011200000). Pre-migration rows
   *  are all 'team'. */
  readonly offerKind: OfferKind;
}

export type OfferKind = "team" | "organization";

/** One of the caller's OWN offers (the offering side). */
export interface SentTeamOffer {
  readonly offerId: string;
  readonly requestId: string;
  readonly roleText: string | null;
  readonly country: string | null;
  readonly companyName: string | null;
  readonly status: TeamOfferStatus;
  readonly offeredAt: string;
  readonly respondedAt: string | null;
  readonly assignmentId: string | null;
}

/** An open demand a team's manager may offer against (the worker-board whitelist).
 *  WHAT the need is, never WHOSE it is (owner decision 2026-11-22): there is
 *  no client field, and a v1 row's company_name is not read. */
export interface OfferableDemand {
  readonly requestId: string;
  readonly roleText: string | null;
  readonly country: string | null;
  readonly teamSize: number | null;
  readonly startPeriod: string | null;
  readonly duration: string | null;
  readonly languageRequirement: string | null;
  /** Active catalogue skill slugs the need requires (v2; empty on v1). */
  readonly needSkillSlugs: readonly string[];
  /** Closed-list tool slugs (v2; empty on v1). */
  readonly requiredTools: readonly string[];
  /** WHAT KIND of need (v3, 20261209150000): closed vocabularies of the need's
   *  structured_v2, null when unset, unknown or read from v2 / v1. Lets an
   *  offering organization tell a subcontract need from a hiring need. */
  readonly opportunityType: OpportunityType | null;
  readonly targetSupply: TargetSupply | null;
  readonly engagementForm: EngagementForm | null;
  readonly openOfferId: string | null;
  readonly openOfferStatus: TeamOfferStatus | null;
}

const STATUSES: readonly TeamOfferStatus[] = ["offered", "accepted", "declined", "withdrawn", "assigned"];
const isStatus = (v: unknown): v is TeamOfferStatus => STATUSES.includes(v as TeamOfferStatus);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A value of one closed vocabulary, or null (never free text). */
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null;
const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : [];

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseReceivedOffer(raw: unknown): ReceivedTeamOffer | null {
  if (!isRow(raw)) return null;
  const offerId = str(raw.offer_id);
  const teamId = str(raw.team_org_id);
  if (!offerId || !teamId || !isStatus(raw.status)) return null;
  const avail = raw.availability_status;
  const skills = Array.isArray(raw.skills) ? raw.skills : [];
  const languages = Array.isArray(raw.languages) ? raw.languages : [];
  return {
    offerId,
    mySide: null, // Filled only after reading the caller’s supplier authority.
    teamId,
    teamName: str(raw.team_name) ?? "",
    status: raw.status,
    note: str(raw.note),
    offeredAt: str(raw.offered_at) ?? "",
    respondedAt: str(raw.responded_at),
    assignmentId: str(raw.assignment_id),
    memberCount: num(raw.member_count) ?? 0,
    deployableMin: num(raw.deployable_min),
    deployableMax: num(raw.deployable_max),
    availabilityStatus:
      avail === "available_now" || avail === "available_from" || avail === "not_available" ? avail : null,
    availableFrom: str(raw.available_from),
    destinationCountries: Array.isArray(raw.destination_countries)
      ? raw.destination_countries.filter((c): c is string => typeof c === "string")
      : null,
    accommodationNeeded: typeof raw.accommodation_needed === "boolean" ? raw.accommodation_needed : null,
    transportOwn: typeof raw.transport_own === "boolean" ? raw.transport_own : null,
    detailsUpdatedAt: str(raw.details_updated_at),
    skills: skills.flatMap((s) =>
      isRow(s) && str(s.slug)
        ? [{ slug: s.slug as string, declared: num(s.declared) ?? 0, confirmed: num(s.confirmed) ?? 0 }]
        : [],
    ),
    languages: languages.flatMap((l) =>
      isRow(l) && str(l.code) ? [{ code: l.code as string, level: str(l.level), count: num(l.count) ?? 0 }] : [],
    ),
    consentedMembers: num(raw.consented_members) ?? 0,
    offerKind: raw.offer_kind === "organization" ? "organization" : "team",
  };
}

export function parseSentOffer(raw: unknown): SentTeamOffer | null {
  if (!isRow(raw)) return null;
  const offerId = str(raw.offer_id);
  const requestId = str(raw.request_id);
  if (!offerId || !requestId || !isStatus(raw.status)) return null;
  return {
    offerId,
    requestId,
    roleText: str(raw.role_text),
    country: str(raw.country),
    companyName: str(raw.company_name),
    status: raw.status,
    offeredAt: str(raw.offered_at) ?? "",
    respondedAt: str(raw.responded_at),
    assignmentId: str(raw.assignment_id),
  };
}

export function parseOfferableDemand(raw: unknown): OfferableDemand | null {
  if (!isRow(raw)) return null;
  const requestId = str(raw.request_id);
  if (!requestId) return null;
  return {
    requestId,
    roleText: str(raw.role_text),
    country: str(raw.country),
    teamSize: num(raw.team_size),
    startPeriod: str(raw.start_period),
    duration: str(raw.duration),
    languageRequirement: str(raw.language_requirement),
    needSkillSlugs: strs(raw.need_skill_slugs),
    requiredTools: strs(raw.required_tools),
    opportunityType: oneOf(OPPORTUNITY_TYPES, raw.opportunity_type),
    targetSupply: oneOf(TARGET_SUPPLIES, raw.target_supply),
    engagementForm: oneOf(ENGAGEMENT_FORMS, raw.engagement_form),
    openOfferId: str(raw.open_offer_id),
    openOfferStatus: isStatus(raw.open_offer_status) ? raw.open_offer_status : null,
  };
}

const FRESH_DAY_MS = 24 * 60 * 60 * 1000;
function freshnessBucket(updatedAt: string | null, now: number): TeamMatchInputV1["dataFreshness"]["bucket"] {
  if (!updatedAt) return "unknown";
  const age = now - Date.parse(updatedAt);
  if (!Number.isFinite(age)) return "unknown";
  if (age < 7 * FRESH_DAY_MS) return "active";
  if (age < 30 * FRESH_DAY_MS) return "recent";
  return "dormant";
}

/**
 * The canonical `TeamMatchInputV1` (lib/market/team-match-contract.ts) built
 * from the aggregates an offer discloses — and from nothing else. Handing this
 * to `matchTeamToNeed` WITHOUT member subjects forces the `team_aggregate`
 * basis: per-member eligibility stays honestly unknown (null), never guessed.
 */
export function offerToTeamMatchInput(offer: ReceivedTeamOffer, now: number = Date.now()): TeamMatchInputV1 {
  const hasDetails = offer.detailsUpdatedAt !== null;
  return {
    teamId: offer.teamId,
    activeMemberCount: offer.memberCount,
    deployableSize: { min: offer.deployableMin, max: offer.deployableMax },
    professionComposition: [],
    skillComposition: offer.skills.map((s) => ({
      slug: s.slug,
      membersDeclared: s.declared,
      membersConfirmed: s.confirmed,
    })),
    languageComposition: offer.languages.map((l) => ({ code: l.code, level: l.level, memberCount: l.count })),
    // No structured certification data exists today: not derivable, never "satisfied".
    certificationCoverage: null,
    availability: hasDetails && offer.availabilityStatus
      ? { status: offer.availabilityStatus, availableFrom: offer.availableFrom }
      : { status: "unknown", availableFrom: null },
    destinationCountries: hasDetails ? (offer.destinationCountries ? [...offer.destinationCountries] : null) : null,
    accommodationNeeded: hasDetails ? offer.accommodationNeeded : null,
    transport: { ownTransport: hasDetails ? offer.transportOwn : null },
    memberConsentCompleteness: { consentedMembers: offer.consentedMembers, totalMembers: offer.memberCount },
    dataFreshness: { updatedAt: offer.detailsUpdatedAt, bucket: freshnessBucket(offer.detailsUpdatedAt, now) },
    // Disclosed to ONE demand owner by the team's own manager; not published.
    visibilityState: "private",
  };
}

// ── Refusals ────────────────────────────────────────────────────────────────

export type TeamOfferRefusal =
  /** "Agree" named a terms version that is no longer the proposed one. */
  | "terms_changed"
  | "not_authed"
  | "not_authorized"
  | "demand_not_offerable"
  | "team_too_small"
  | "previously_declined"
  | "offer_limit_reached"
  | "offer_not_open"
  | "offer_not_accepted"
  | "demand_closed"
  | "project_not_of_demand_owner"
  /** Whose need the offer is for could not be read just now: try again. */
  | "need_unreadable"
  | "project_completed"
  | "task_not_assignable"
  | "object_not_assignable"
  | "one_scope_only"
  | "team_has_no_members"
  | "project_required"
  | "invalid_decision"
  | "terms_empty"
  | "terms_invalid"
  | "terms_limit_reached"
  | "terms_await_other_side"
  | "organization_offer_not_a_unit"
  /** Company offer to work (20261209230000). */
  | "terms_missing"
  | "terms_not_agreed"
  | "unit_not_named"
  | "unit_not_yours"
  /** The brigade has no member on the offering company's active roster. */
  | "unit_not_of_company"
  /** The work on this offer was already started (on another project). */
  | "already_started"
  | "unit_has_no_members"
  | "not_an_organization_offer"
  /** Agency candidates on an open need (20261209233000). */
  | "not_an_agency_offer"
  | "worker_not_on_roster"
  | "candidate_limit_reached"
  | "candidate_not_open"
  | "candidate_already_selected"
  /** The worker has not chosen to be visible to companies. */
  | "worker_not_discoverable"
  /** The worker left the agency's roster or withdrew their consent. */
  | "candidate_not_available"
  /** The brigade or crew cannot be offered for this need; nobody is named. */
  | "crew_not_available"
  /** The worker asked not to be proposed for this need. */
  | "worker_declined"
  | "agency_not_yours"
  /** Only the need's own poster can choose a candidate. */
  | "not_need_owner"
  | "connection_conflict"
  /** The agency states a placement fee and it was not accepted (or changed). */
  | "placement_term_not_accepted"
  | "client_company_unknown"
  | "needs_migration"
  | "error";

const STABLE_WORDS: readonly TeamOfferRefusal[] = [
  "terms_changed",
  "demand_not_offerable",
  "team_too_small",
  "previously_declined",
  "offer_limit_reached",
  "offer_not_open",
  "offer_not_accepted",
  "demand_closed",
  "project_not_of_demand_owner",
  "project_completed",
  "task_not_assignable",
  "object_not_assignable",
  "one_scope_only",
  "team_has_no_members",
  "project_required",
  "invalid_decision",
  "terms_empty",
  "terms_invalid",
  "terms_limit_reached",
  "terms_await_other_side",
  "organization_offer_not_a_unit",
  "terms_missing",
  "terms_not_agreed",
  "unit_not_named",
  "unit_not_yours",
  "unit_not_of_company",
  "unit_has_no_members",
  "not_an_organization_offer",
  "not_an_agency_offer",
  "worker_not_on_roster",
  "candidate_limit_reached",
  "candidate_not_open",
  "candidate_already_selected",
  "worker_not_discoverable",
  "candidate_not_available",
  "worker_declined",
  "agency_not_yours",
  "not_need_owner",
  "connection_conflict",
  "placement_term_not_accepted",
  "client_company_unknown",
];

const MISSING_CODES = new Set(["42P01", "42703", "42883", "PGRST202", "PGRST205"]);

/** Map a PostgREST/Postgres error onto the closed refusal vocabulary. */
export function offerRefusalOf(error: { code?: string | null; message?: string | null } | null | undefined): TeamOfferRefusal {
  if (!error) return "error";
  const message = error.message ?? "";
  if (error.code && MISSING_CODES.has(error.code)) return "needs_migration";
  if (/Not authenticated/i.test(message)) return "not_authed";
  // 20261210091000: the worker withdrew from this need. Nobody but the worker is
  // told so (owner decision 2026-12-07): the neutral refusal.
  if (message.includes("worker_unavailable")) return "candidate_not_available";
  for (const word of STABLE_WORDS) if (message.includes(word)) return word;
  if (error.code === "42501" || /Not authorized/i.test(message)) return "not_authorized";
  return "error";
}

/** The same refusal where a whole brigade or crew was offered: it is about the
 *  crew, not a candidate, and says nothing of who or why. */
export function crewRefusalOf(error: Parameters<typeof offerRefusalOf>[0]): TeamOfferRefusal {
  const refusal = offerRefusalOf(error);
  return refusal === "candidate_not_available" ? "crew_not_available" : refusal;
}

export type OfferWriteOutcome = "created" | "already_offered";
export function parseOfferResult(data: unknown): { outcome: OfferWriteOutcome; offerId: string } | null {
  if (!isRow(data)) return null;
  const offerId = str(data.offer_id);
  if (!offerId) return null;
  return { outcome: data.outcome === "already_offered" ? "already_offered" : "created", offerId };
}

export function parseHandOffResult(data: unknown): { outcome: "created" | "already_assigned"; assignmentId: string } | null {
  if (!isRow(data)) return null;
  const assignmentId = str(data.assignment_id);
  if (!assignmentId) return null;
  return { outcome: data.outcome === "already_assigned" ? "already_assigned" : "created", assignmentId };
}

// ── The match, as the receiving side is shown it ───────────────────────────

/**
 * The serializable face of a `matchTeamToNeed` result for the employer-side
 * section. Always the `team_aggregate` basis here (no member subjects are ever
 * read on this surface), and the basis is carried so the screen can name it
 * (section 19: no figure without its basis). There is NO global team score.
 */
export interface OfferMatchView {
  readonly status: MatchStatus;
  readonly basis: TeamMatchResultV1["basis"];
  /** need skills the team declares (>= 1 member), over the need's skill total; null when not computable. */
  readonly coveredCount: number | null;
  readonly needTotal: number | null;
  readonly skillCoverage: ReadonlyArray<{ skillId: string; members: number }>;
  /** Hard criteria the team as a whole cannot meet (both sides stated). */
  readonly blockers: readonly string[];
  /** Facts nobody stated - shown as missing, never as a match or a mismatch. */
  readonly missing: readonly string[];
  readonly missingData: readonly string[];
}

export function summarizeTeamMatch(result: TeamMatchResultV1): OfferMatchView {
  return {
    status: result.status,
    basis: result.basis,
    coveredCount: result.coverage?.coveredCount ?? null,
    needTotal: result.coverage?.needTotal ?? null,
    skillCoverage: (result.coverage?.entries ?? []).map((e) => ({ skillId: e.skillId, members: e.totalMembers })),
    blockers: [...new Set(result.setBlockers.map((b) => b.criterion))],
    missing: [...new Set(result.missingFacts.map((m) => m.criterion))],
    missingData: [...result.missingData],
  };
}

// ── Negotiated terms (20261011200000) ──────────────────────────────────────

/** One version of the terms of an offer. No profile id: only which SIDE wrote
 *  it, and whether that side is the reader's own. */
export interface OfferTermsVersion {
  readonly version: number;
  readonly proposedSide: "supplier" | "receiver";
  readonly mine: boolean;
  readonly capacity: number | null;
  readonly rateText: string | null;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly scopeText: string | null;
  readonly conditionsText: string | null;
  /** Where the work is done (v2; null on v1). */
  readonly placeText: string | null;
  readonly status: "proposed" | "superseded" | "accepted" | "declined";
  readonly createdAt: string;
  readonly decidedAt: string | null;
  /** Explicit confirmations after the client's preliminary yes (v2; false on v1).
   *  Both on the same, latest version = the terms both parties agreed. */
  readonly supplierConfirmed: boolean;
  readonly receiverConfirmed: boolean;
  readonly confirmedByMe: boolean;
}

const TERMS_STATUSES = new Set(["proposed", "superseded", "accepted", "declined"]);

export function parseTermsVersion(raw: unknown): OfferTermsVersion | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const version = typeof r.version === "number" ? r.version : null;
  const side = r.proposed_side;
  if (version === null || (side !== "supplier" && side !== "receiver")) return null;
  if (typeof r.status !== "string" || !TERMS_STATUSES.has(r.status)) return null;
  const s = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);
  return {
    version,
    proposedSide: side,
    mine: r.mine === true,
    capacity: typeof r.capacity === "number" ? r.capacity : null,
    rateText: s(r.rate_text),
    startDate: s(r.start_date),
    endDate: s(r.end_date),
    scopeText: s(r.scope_text),
    conditionsText: s(r.conditions_text),
    placeText: s(r.place_text),
    status: r.status as OfferTermsVersion["status"],
    createdAt: s(r.created_at) ?? "",
    decidedAt: s(r.decided_at),
    supplierConfirmed: r.supplier_confirmed === true,
    receiverConfirmed: r.receiver_confirmed === true,
    confirmedByMe: r.confirmed_by_me === true,
  };
}

/** The open version the READER may answer: proposed by the OTHER side. */
export function answerableTerms(versions: readonly OfferTermsVersion[]): OfferTermsVersion | null {
  const open = versions.find((v) => v.status === "proposed");
  return open && !open.mine ? open : null;
}

/** What the offer card's form was answered with. */
export type TeamOfferAnswerState = {
  /** The offer the form answered: a list keeps the answer of one that left it. */
  readonly offerId?: string;
} & (
  | { readonly status: "idle" }
  | { readonly status: "ok"; readonly outcome: "accepted" | "declined" | "already_accepted" | "already_declined" }
  /** The other side's open version is not the one on the screen. */
  | { readonly status: "terms_unread"; readonly version: number }
  | { readonly status: TeamOfferRefusal }
);

/** What the main "agree" button does, given the freshly read versions and the
 *  version the person has ON SCREEN (undefined = the terms were never opened).
 *  Nobody agrees to terms they have not seen: an unseen version of the other
 *  side is shown first; the person's own open version waits for the other side. */
export type AcceptStep =
  | { readonly kind: "send"; readonly expectedVersion: number | null }
  | { readonly kind: "show"; readonly version: number }
  | { readonly kind: "await" };

export function acceptStep(versions: readonly OfferTermsVersion[], shownVersion: number | null | undefined): AcceptStep {
  const open = versions.find((v) => v.status === "proposed");
  if (!open) return { kind: "send", expectedVersion: null };
  if (open.mine) return { kind: "await" };
  return shownVersion === open.version
    ? { kind: "send", expectedVersion: open.version }
    : { kind: "show", version: open.version };
}

/** One version of an offer's terms: the side that wrote it, never a person. */
export function projectTermsVersion(v: OfferTermsVersion) {
  return {
    version: v.version,
    proposedBy: v.proposedSide,
    yours: v.mine,
    status: v.status,
    capacity: v.capacity,
    rateText: v.rateText,
    startDate: v.startDate,
    endDate: v.endDate,
    scopeText: v.scopeText,
    conditionsText: v.conditionsText,
    placeText: v.placeText,
    supplierConfirmed: v.supplierConfirmed,
    receiverConfirmed: v.receiverConfirmed,
    createdAt: v.createdAt,
    decidedAt: v.decidedAt,
  };
}

export interface OfferTermsInput {
  readonly capacity: number | null;
  readonly rateText: string | null;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly scopeText: string | null;
  readonly conditionsText: string | null;
  readonly placeText: string | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Shape-check terms from a form; null = nothing usable (the RPC would say terms_empty). */
export function normalizeTermsInput(raw: Partial<Record<keyof OfferTermsInput, unknown>>): OfferTermsInput | null {
  const text = (v: unknown, max: number) =>
    typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : null;
  const date = (v: unknown) => (typeof v === "string" && ISO_DATE.test(v) ? v : null);
  const capRaw = typeof raw.capacity === "number" ? raw.capacity : (parseTypedInteger(raw.capacity) ?? NaN);
  const capacity = Number.isInteger(capRaw) && capRaw >= 1 && capRaw <= 500 ? capRaw : null;
  const out: OfferTermsInput = {
    capacity,
    rateText: text(raw.rateText, 200),
    startDate: date(raw.startDate),
    endDate: date(raw.endDate),
    scopeText: text(raw.scopeText, 2000),
    conditionsText: text(raw.conditionsText, 2000),
    placeText: text(raw.placeText, 300),
  };
  return Object.values(out).some((v) => v !== null) ? out : null;
}

// ── Company offer to work (20261209230000) ────────────────────────────────

/** The latest terms version both parties may confirm after the preliminary
 *  yes: the newest one, unless it was superseded or declined. */
export function confirmableTerms(versions: readonly OfferTermsVersion[]): OfferTermsVersion | null {
  const latest = versions[0];
  return latest && (latest.status === "proposed" || latest.status === "accepted") ? latest : null;
}

/** Where one offer stands, for either party (no person, no profile id). */
export interface OfferProgress {
  readonly mySide: "supplier" | "receiver";
  readonly offerKind: OfferKind;
  readonly status: TeamOfferStatus;
  /** Opaque, offer-scoped revision of the displayed assignment and terms. */
  readonly crewToken: string | null;
  readonly unitNamed: boolean;
  readonly unitName: string | null;
  readonly unitMemberCount: number;
  readonly latestVersion: number | null;
  readonly supplierConfirmed: boolean;
  readonly receiverConfirmed: boolean;
  /** Both parties confirmed the latest terms version. */
  readonly agreed: boolean;
}

export function parseOfferProgress(raw: unknown): OfferProgress | null {
  if (!isRow(raw)) return null;
  const side = raw.my_side;
  if ((side !== "supplier" && side !== "receiver") || !isStatus(raw.status)) return null;
  return {
    mySide: side,
    offerKind: raw.offer_kind === "organization" ? "organization" : "team",
    status: raw.status,
    crewToken: typeof raw.crew_token === "string" && /^[a-f0-9]{64}$/.test(raw.crew_token) ? raw.crew_token : null,
    unitNamed: raw.unit_named === true,
    unitName: str(raw.unit_name),
    unitMemberCount: num(raw.unit_member_count) ?? 0,
    latestVersion: num(raw.latest_version),
    supplierConfirmed: raw.supplier_confirmed === true,
    receiverConfirmed: raw.receiver_confirmed === true,
    agreed: raw.agreed === true,
  };
}

/** The version with its confirmations AS THEY STAND. The terms list keeps the
 *  stored ones; the progress read drops what no longer counts (a one-sided
 *  confirmation of a crew summary that has changed since, or both after the
 *  crew was replaced). Progress of another version says nothing about this one. */
export function withShownConfirmations(
  version: OfferTermsVersion,
  progress: OfferProgress | null,
): OfferTermsVersion {
  if (!progress || progress.latestVersion !== version.version) return version;
  const { supplierConfirmed, receiverConfirmed } = progress;
  const confirmedByMe = progress.mySide === "supplier" ? supplierConfirmed : receiverConfirmed;
  return { ...version, supplierConfirmed, receiverConfirmed, confirmedByMe };
}

/** Never reconstruct consent from a non-unique crew name and count. */
export function offerCrewToken(p: Pick<OfferProgress, "crewToken">): string | null {
  return p.crewToken;
}

export function offerCrewReference(p: Pick<OfferProgress, "crewToken" | "unitNamed">): string | null {
  return p.unitNamed && p.crewToken ? p.crewToken.slice(0, 12) : null;
}

/** What a company offer still needs before the client can start the work. */
export function startWorkBlockers(p: OfferProgress): readonly ("terms_not_agreed" | "unit_not_named")[] {
  if (p.offerKind !== "organization") return [];
  const out: ("terms_not_agreed" | "unit_not_named")[] = [];
  if (!p.agreed) out.push("terms_not_agreed");
  if (!p.unitNamed) out.push("unit_not_named");
  return out;
}

// ── Agency candidates on an open need (20261209233000) ────────────────────

/** One worker an agency attached to its company offer. The client's read is
 *  a pseudonym and professional facts only; the agency's read names its own
 *  roster worker. Never a contact, document, photo or worker id. */
export interface OfferCandidate {
  readonly candidateId: string;
  readonly label: string;
  readonly status: "offered" | "withdrawn" | "selected";
  readonly experienceYears: number | null;
  readonly workCountry: string | null;
  readonly availability: string | null;
  readonly availableFrom: string | null;
  readonly languages: readonly { readonly lang: string; readonly level: string | null }[];
  readonly skills: readonly { readonly slug: string; readonly confirmed: boolean }[];
  /** The booking the client's choice proposed to the worker, once chosen. */
  readonly bookingStatus: string | null;
  /** Still on the agency's active roster AND discoverable by the worker's own
   *  consent. The client never receives an open candidate that is not. */
  readonly available: boolean;
  /** This caller may choose the candidate (the need's own poster, an open
   *  candidate). Everyone else sees the card without the choice. */
  readonly canSelect: boolean;
}

/** The worker's own view: one time an agency proposed them (never the client). */
export interface MyOfferCandidacy {
  readonly candidateId: string;
  readonly agencyName: string;
  readonly role: string | null;
  readonly status: "offered" | "withdrawn" | "selected";
  readonly createdAt: string;
  readonly bookingStatus: string | null;
}

/** The worker's own setting for one agency (OI-198, 20261210110000). */
export interface MyAgencyProposalChoice {
  readonly agencyCompanyId: string;
  readonly agencyName: string;
  readonly forbidden: boolean;
}

export function parseMyAgencyProposalChoice(raw: unknown): MyAgencyProposalChoice | null {
  if (!isRow(raw)) return null;
  const agencyCompanyId = str(raw.agency_company_id);
  if (!agencyCompanyId || typeof raw.forbidden !== "boolean") return null;
  return { agencyCompanyId, agencyName: str(raw.agency_name) ?? "-", forbidden: raw.forbidden };
}

const CANDIDATE_STATUSES = new Set(["offered", "withdrawn", "selected"]);

export function parseOfferCandidate(raw: unknown): OfferCandidate | null {
  if (!isRow(raw)) return null;
  const candidateId = str(raw.candidate_id);
  if (!candidateId || typeof raw.status !== "string" || !CANDIDATE_STATUSES.has(raw.status)) return null;
  const arr = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
  return {
    candidateId,
    label: str(raw.label) ?? "-",
    status: raw.status as OfferCandidate["status"],
    experienceYears: num(raw.experience_years),
    workCountry: str(raw.work_country),
    availability: str(raw.availability),
    availableFrom: str(raw.available_from),
    languages: arr(raw.languages).flatMap((l) => (str(l.lang) ? [{ lang: str(l.lang)!, level: str(l.level) }] : [])),
    skills: arr(raw.skills).flatMap((k) => (str(k.slug) ? [{ slug: str(k.slug)!, confirmed: k.confirmed === true }] : [])),
    bookingStatus: str(raw.booking_status),
    available: raw.available !== false,
    canSelect: raw.can_select === true,
  };
}

export function parseMyOfferCandidacy(raw: unknown): MyOfferCandidacy | null {
  if (!isRow(raw)) return null;
  const candidateId = str(raw.candidate_id);
  const createdAt = str(raw.created_at);
  if (!candidateId || !createdAt || typeof raw.status !== "string" || !CANDIDATE_STATUSES.has(raw.status)) return null;
  return {
    candidateId,
    agencyName: str(raw.agency_name) ?? "-",
    role: str(raw.role),
    status: raw.status as MyOfferCandidacy["status"],
    createdAt,
    bookingStatus: str(raw.booking_status),
  };
}
