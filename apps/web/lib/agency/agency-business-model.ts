import {
  placementNoLongerFillsNeed,
  sharedNeedsAwaitingWorker,
  type AgencyConnectionsState,
  type OfferProgressState,
  type SharedRequestsState,
} from "@/lib/agency/bridge-model";

/**
 * THE AGENCY'S BUSINESS AT A GLANCE (owner priority 2026-12-14): what a
 * staffing agency sees first on its home — which open client needs its own
 * people can fill, where every proposal stands, what it has earned or is still
 * owed, and at most three next steps it can take in one click.
 *
 * Pure and derived ONLY from reads that already exist (crystal growth): the
 * bridge reads (connections, shared requests, offer progress), the placement
 * read, the agency's roster and its own finance register. Nothing here
 * estimates money, ranks people by anything they did not declare, or writes.
 *
 * - A failed read is UNKNOWN, never zero: each part carries its own state.
 * - Money is ONLY what the agency recorded as an issued invoice of this
 *   organization (`finance_records`, integer cents, one total per currency —
 *   currencies are never added together). No invoice recorded = no figure.
 * - "Fits" is a plain, explainable rule over what the worker declared: the
 *   need's words name the worker's profession, the worker says they are
 *   available, the worker is in the need's country. A worker already proposed
 *   on that need — in ANY state, declined included — is never suggested again
 *   for it (the client said no; the database rule of #4065 is the enforcement,
 *   this only keeps the home from inviting the attempt).
 */

/** The roster facts the rule reads (a projection of `LinkedCompanyWorker`). */
export interface BusinessRosterWorker {
  readonly workerId: string;
  readonly label: string;
  readonly status: string | null;
  readonly availabilityStatus: string | null;
  readonly locationCountry: string | null;
  /** Display names of the worker's declared professions (localized + own words). */
  readonly professionNames: readonly string[];
}

/** The two placement facts the pipeline needs (a projection of `PlacementRow`). */
export interface BusinessPlacement {
  readonly offerId: string;
  readonly bookingStatus: string | null;
  readonly engagementStatus: string | null;
  readonly assignmentStatus: string | null;
  readonly assignmentEndedAt: string | null;
}

/** The finance facts the earnings read needs (a projection of `FinanceRecord`). */
export interface BusinessFinanceRecord {
  readonly recordType: string;
  readonly status: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly companyId: string | null;
}

export type ReadOf<T> = { kind: "ok"; rows: readonly T[] } | { kind: "error" };

export type FitReason = "profession" | "available" | "country";

export interface WorkerFit {
  readonly workerId: string;
  readonly label: string;
  readonly reasons: readonly FitReason[];
}

export interface NeedToFill {
  readonly shareId: string;
  readonly connectionId: string;
  readonly requestId: string;
  readonly title: string;
  readonly country: string | null;
  readonly reason: "no_offer" | "placement_did_not_proceed";
  /** Up to `FITS_PER_NEED` roster workers, best first. */
  readonly fits: readonly WorkerFit[];
  /** Active roster workers not yet proposed on this need (any fit or none). */
  readonly proposable: number;
}

export interface PipelineCounts {
  /** Proposed, the client has not decided. */
  readonly proposed: number;
  /** The client accepted; the placement is on its way (not yet assigned). */
  readonly accepted: number;
  /** The worker is assigned / working there now. */
  readonly assigned: number;
  /** The client declined. */
  readonly declined: number;
  /** Accepted, but the worker declined, the booking lapsed or it ended. */
  readonly didNotProceed: number;
}

export interface CurrencyEarnings {
  readonly currency: string;
  /** Issued invoices marked paid. */
  readonly earnedCents: number;
  /** Issued / partially paid invoices still awaiting money. */
  readonly owedCents: number;
}

export type EarningsState =
  | { kind: "ok"; totals: readonly CurrencyEarnings[] }
  /** The register holds no issued invoice of this organization. */
  | { kind: "none" }
  | { kind: "unknown" };

export type NextAction =
  | {
      kind: "propose";
      shareId: string;
      workerId: string;
      workerLabel: string;
      needTitle: string;
    }
  | { kind: "follow-up"; connectionId: string; needTitle: string; days: number }
  | { kind: "invite-client" }
  | { kind: "add-workers" };

export interface AgencyBusinessView {
  /** null = the bridge reads failed: unknown, never "no needs". */
  readonly needs: readonly NeedToFill[] | null;
  readonly pipeline: PipelineCounts | null;
  readonly earnings: EarningsState;
  readonly activeClients: number | null;
  readonly rosterSize: number | null;
  readonly nextActions: readonly NextAction[];
}

export const FITS_PER_NEED = 3;
export const NEEDS_SHOWN = 3;
export const MAX_NEXT_ACTIONS = 3;
/** An open proposal the client has not answered for this long is worth a word. */
export const FOLLOW_UP_AFTER_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
/** `worker_profiles.availability_status` (0001): available | busy | unavailable. */
const AVAILABLE = new Set(["available"]);

/** Lowercase, accents removed, split into words of 4+ letters. */
export function wordsOf(text: string | null | undefined): string[] {
  return (text ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 4);
}

/** Inflection-tolerant stem: the first six letters (suvirintojas ~ suvirintojų). */
function stem(word: string): string {
  return word.slice(0, 6);
}

/** Does the need's text name one of the worker's declared professions? */
export function needNamesProfession(needText: string, professionNames: readonly string[]): boolean {
  const needStems = new Set(wordsOf(needText).map(stem));
  if (needStems.size === 0) return false;
  return professionNames.some((name) => wordsOf(name).some((w) => needStems.has(stem(w))));
}

export function isAvailable(status: string | null): boolean {
  return status !== null && AVAILABLE.has(status.toLowerCase());
}

/**
 * Roster workers who fit a need, best first. Only workers with at least one
 * reason are returned — an empty list means "nobody fits by what they
 * declared", and the need still shows how many could be proposed.
 */
export function fitsForNeed(
  need: { readonly title: string; readonly roleText: string | null; readonly country: string | null },
  roster: readonly BusinessRosterWorker[],
  alreadyProposed: ReadonlySet<string>,
): WorkerFit[] {
  const text = [need.title, need.roleText ?? ""].join(" ");
  const country = need.country?.trim().toUpperCase() || null;
  const scored: { fit: WorkerFit; score: number }[] = [];
  for (const w of roster) {
    if (alreadyProposed.has(w.workerId)) continue;
    const reasons: FitReason[] = [];
    if (needNamesProfession(text, w.professionNames)) reasons.push("profession");
    if (isAvailable(w.availabilityStatus)) reasons.push("available");
    if (country && w.locationCountry?.trim().toUpperCase() === country) reasons.push("country");
    if (reasons.length === 0) continue;
    // Profession weighs most: a fitter who is busy beats an available cook.
    const score = (reasons.includes("profession") ? 4 : 0) + (reasons.includes("available") ? 2 : 0) + (reasons.includes("country") ? 1 : 0);
    scored.push({ fit: { workerId: w.workerId, label: w.label, reasons }, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.fit.label.localeCompare(b.fit.label) || a.fit.workerId.localeCompare(b.fit.workerId))
    .slice(0, FITS_PER_NEED)
    .map((s) => s.fit);
}

/** Each offer counted once, in the furthest stage its facts prove. */
export function pipelineCounts(
  progress: OfferProgressState,
  placements: ReadOf<BusinessPlacement>,
): PipelineCounts | null {
  if (progress.kind !== "ok") return null;
  const byOffer = new Map(placements.kind === "ok" ? placements.rows.map((p) => [p.offerId, p]) : []);
  const counts = { proposed: 0, accepted: 0, assigned: 0, declined: 0, didNotProceed: 0 };
  for (const o of progress.rows) {
    if (o.offerStatus === "offered") counts.proposed += 1;
    else if (o.offerStatus === "declined") counts.declined += 1;
    else if (o.offerStatus === "accepted") {
      const p = byOffer.get(o.offerId);
      if (p && (placementNoLongerFillsNeed({ offerId: p.offerId, bookingStatus: p.bookingStatus, engagementStatus: p.engagementStatus }) || p.assignmentEndedAt)) {
        counts.didNotProceed += 1;
      } else if (p && (p.assignmentStatus === "active" || p.engagementStatus === "active")) {
        counts.assigned += 1;
      } else {
        counts.accepted += 1;
      }
    }
    // `withdrawn` is the agency's own retraction: not a stage of the pipeline.
  }
  return counts;
}

/** Issued invoices of THIS organization, one total per currency. */
export function earningsOf(
  finance: ReadOf<BusinessFinanceRecord>,
  agencyCompanyId: string,
): EarningsState {
  if (finance.kind !== "ok") return { kind: "unknown" };
  const byCurrency = new Map<string, { earnedCents: number; owedCents: number }>();
  for (const r of finance.rows) {
    if (r.recordType !== "invoice_issued" || r.companyId !== agencyCompanyId) continue;
    if (!Number.isSafeInteger(r.amountCents) || r.amountCents < 0) continue;
    const t = byCurrency.get(r.currency) ?? { earnedCents: 0, owedCents: 0 };
    if (r.status === "paid") t.earnedCents += r.amountCents;
    else if (r.status === "issued" || r.status === "partially_paid") t.owedCents += r.amountCents;
    else continue; // a draft is not yet a claim; a cancelled one is none
    byCurrency.set(r.currency, t);
  }
  if (byCurrency.size === 0) return { kind: "none" };
  return {
    kind: "ok",
    totals: [...byCurrency.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([currency, t]) => ({ currency, ...t })),
  };
}

export function buildAgencyBusinessView(input: {
  agencyCompanyId: string;
  connections: AgencyConnectionsState;
  shared: SharedRequestsState;
  progress: OfferProgressState;
  placements: ReadOf<BusinessPlacement>;
  roster: ReadOf<BusinessRosterWorker>;
  finance: ReadOf<BusinessFinanceRecord>;
  now: Date;
}): AgencyBusinessView {
  const { connections, progress, placements, now } = input;
  const roster = input.roster.kind === "ok" ? input.roster.rows.filter((w) => w.status === null || w.status === "active") : null;

  // The shared-requests read covers every agency the ACCOUNT runs; the home
  // speaks for THIS agency, so only its own connections' shares count.
  const ownConnectionIds =
    connections.kind === "ok"
      ? new Set(connections.rows.filter((c) => c.agencyCompanyId === input.agencyCompanyId).map((c) => c.id))
      : null;
  const shared: SharedRequestsState =
    input.shared.kind === "ok" && ownConnectionIds
      ? { kind: "ok", rows: input.shared.rows.filter((s) => ownConnectionIds.has(s.connectionId)) }
      : input.shared.kind === "ok"
        ? { kind: "error" }
        : input.shared;

  const proposedOn = new Map<string, Set<string>>();
  if (progress.kind === "ok") {
    for (const o of progress.rows) {
      const set = proposedOn.get(o.requestId) ?? new Set<string>();
      set.add(o.workerId);
      proposedOn.set(o.requestId, set);
    }
  }

  const placementOutcomes =
    placements.kind === "ok"
      ? { kind: "ok" as const, rows: placements.rows.map((p) => ({ offerId: p.offerId, bookingStatus: p.bookingStatus, engagementStatus: p.engagementStatus })) }
      : { kind: "error" as const };
  const awaiting =
    shared.kind === "ok" && progress.kind === "ok" ? sharedNeedsAwaitingWorker(shared, progress, placementOutcomes) : null;
  const shareByRequest = new Map(shared.kind === "ok" ? shared.rows.map((s) => [s.requestId, s]) : []);

  const needs: NeedToFill[] | null = awaiting
    ? awaiting.flatMap((a) => {
        const s = shareByRequest.get(a.requestId);
        if (!s) return [];
        const already = proposedOn.get(a.requestId) ?? new Set<string>();
        return [
          {
            shareId: s.shareId,
            connectionId: s.connectionId,
            requestId: s.requestId,
            title: s.title,
            country: s.country,
            reason: a.reason,
            fits: roster ? fitsForNeed(s, roster, already) : [],
            proposable: roster ? roster.filter((w) => !already.has(w.workerId)).length : 0,
          },
        ];
      })
    : null;

  const activeClients = ownConnectionIds && connections.kind === "ok"
    ? connections.rows.filter((c) => ownConnectionIds.has(c.id) && c.status === "active").length
    : null;

  // ── at most three next steps, most valuable first ──────────────────────
  const actions: NextAction[] = [];
  const firstFit = needs?.find((n) => n.fits.length > 0);
  if (firstFit) {
    actions.push({
      kind: "propose",
      shareId: firstFit.shareId,
      workerId: firstFit.fits[0]!.workerId,
      workerLabel: firstFit.fits[0]!.label,
      needTitle: firstFit.title,
    });
  }
  if (progress.kind === "ok" && shared.kind === "ok") {
    const stale = progress.rows
      .filter((o) => o.offerStatus === "offered" && shareByRequest.has(o.requestId))
      .map((o) => ({ o, days: Math.floor((now.getTime() - Date.parse(o.createdAt)) / DAY_MS) }))
      .filter((x) => Number.isFinite(x.days) && x.days >= FOLLOW_UP_AFTER_DAYS)
      .sort((a, b) => b.days - a.days || a.o.offerId.localeCompare(b.o.offerId))[0];
    if (stale) {
      const s = shareByRequest.get(stale.o.requestId)!;
      actions.push({ kind: "follow-up", connectionId: s.connectionId, needTitle: s.title, days: stale.days });
    }
  }
  if (roster && roster.length === 0) actions.push({ kind: "add-workers" });
  // A new client is the next source of needs when none waits to be filled.
  if (activeClients !== null && (activeClients === 0 || (needs !== null && needs.length === 0))) {
    actions.push({ kind: "invite-client" });
  }

  return {
    needs: needs ? needs.slice(0, NEEDS_SHOWN) : null,
    pipeline: pipelineCounts(progress, placements),
    earnings: earningsOf(input.finance, input.agencyCompanyId),
    activeClients,
    rosterSize: roster ? roster.length : null,
    nextActions: actions.slice(0, MAX_NEXT_ACTIONS),
  };
}
