/**
 * P0 Marketplace — service-offering request loop (Phase 1) — shared constants
 * and types.
 *
 * These live OUTSIDE the `"use server"` action module because a server-action
 * file may only export async functions. A request is a real buyer→provider
 * intent with a structured status — never fake demand, never payment.
 */

export const REQUEST_STATUSES = ["sent", "accepted", "declined", "withdrawn"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** Decisions a provider may set on an incoming request. */
export const RESPOND_DECISIONS = ["accepted", "declined"] as const;
export type RespondDecision = (typeof RESPOND_DECISIONS)[number];

/**
 * Repeat action (Capability G, PR 6b): whether the BUYER may send a NEW
 * request for the same offering after this outgoing request concluded
 * ("request again"). Pure and default-closed: only `declined` (provider said
 * no) and `withdrawn` (buyer took it back). Never `sent` (still open —
 * withdraw instead) and never `accepted` (the next step is the conversation,
 * not a duplicate request). The one-open-request unique index is PARTIAL
 * (status='sent' only), so the DB allows a fresh request after a concluded
 * one; an already-open request still surfaces the honest `duplicate` result.
 */
export function canRequestAgain(status: RequestStatus): boolean {
  return status === "declined" || status === "withdrawn";
}

/**
 * Discovery is a BOUNDED read (owner scale constraint 2026-09-05: design for
 * ≥1M users — never an unbounded list). Newest active offerings first, at most
 * this many per page; a narrower question is asked with the country filter,
 * not by reading more rows.
 */
export const DISCOVERY_READ_LIMIT = 100;

const COUNTRY_CODE_RX = /^[A-Z]{2}$/;

/**
 * Normalize a discovery country filter from a query string: a 2-letter code
 * (case-insensitive) or nothing. Anything else is ignored rather than passed
 * to the database — the filter never becomes an error surface.
 */
export function normalizeDiscoveryCountry(raw: string | null | undefined): string | null {
  const v = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  return COUNTRY_CODE_RX.test(v) ? v : null;
}

/**
 * Normalize a discovery category filter: free text matched IN MEMORY over the
 * bounded page (`filterByCategory`) — never an `ilike` scan over the table.
 * Bounded to a short needle; empty → no filter.
 */
export function normalizeDiscoveryCategory(raw: string | null | undefined): string | null {
  const v = typeof raw === "string" ? raw.trim().slice(0, 80) : "";
  return v.length > 0 ? v : null;
}

/**
 * In-memory category match over an already-bounded discovery page (G-E1,
 * window 6). `category_slug` is free text in production ("apdaila", "DI
 * sprendimai, Automatizacija, …"), so the honest filter is a case-insensitive
 * substring over the rows already read — pure, no I/O, no table scan.
 */
export function filterByCategory<T extends { readonly categorySlug: string | null }>(
  rows: readonly T[],
  category: string | null,
): T[] {
  if (!category) return [...rows];
  const needle = category.toLocaleLowerCase();
  return rows.filter((r) => (r.categorySlug ?? "").toLocaleLowerCase().includes(needle));
}

/** The two sides of a request, in the database's own words. */
export type RequestSide = "buyer" | "provider";

/** What either side may record on an ACCEPTED request (FN-6.23,
 *  `record_service_request_outcome_v1`). The status stays `accepted`. */
export const OUTCOME_ACTIONS = ["complete", "cancel", "report_problem"] as const;
export type OutcomeAction = (typeof OUTCOME_ACTIONS)[number];

/** Longest reason a side may write (the columns' own limit). */
export const OUTCOME_REASON_LIMIT = 2000;

/** What the two sides recorded after the acceptance. Statements, not a verdict:
 *  a mark of one side never stands for the other. */
export interface RequestOutcome {
  readonly cancelledAt: string | null;
  readonly cancelledBy: RequestSide | null;
  readonly cancelReason: string | null;
  readonly completedAt: Readonly<Record<RequestSide, string | null>>;
  readonly problemAt: Readonly<Record<RequestSide, string | null>>;
  readonly problem: Readonly<Record<RequestSide, string | null>>;
}

/** Where an accepted request stands: `completed` needs both sides' marks. */
export function outcomeState(outcome: RequestOutcome | null): "open" | "completed" | "cancelled" {
  if (outcome?.cancelledAt) return "cancelled";
  return outcome?.completedAt.buyer && outcome.completedAt.provider ? "completed" : "open";
}

/** What `side` can still do. The database decides again (same rules). */
export function availableOutcomeActions(outcome: RequestOutcome | null, side: RequestSide): OutcomeAction[] {
  if (!outcome) return [];
  const open = !outcome.cancelledAt && !outcome.completedAt[side];
  return OUTCOME_ACTIONS.filter((a) => (a === "report_problem" ? !outcome.problemAt[side] : open));
}

/** A discoverable (active) offering — only the fields the provider published. */
export interface DiscoverableOfferingRow {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly categorySlug: string | null;
  readonly locationCountry: string | null;
  readonly remote: boolean;
  readonly rateText: string | null;
  // No provider id (decision 0033): a request goes by offeringId, and a
  // stable profile id would tie a provider's offerings together.
  readonly createdAt: string;
}

/** A buyer's own outgoing request (status view). */
export interface OutgoingRequestRow {
  readonly id: string;
  readonly offeringId: string;
  readonly offeringTitle: string | null;
  readonly status: RequestStatus;
  readonly message: string | null;
  readonly responseNote: string | null;
  readonly respondedAt: string | null;
  readonly createdAt: string;
  /** Null while the request is not accepted, or the database does not record
   *  outcomes yet (migration 20261224110000). */
  readonly outcome: RequestOutcome | null;
}

/** A provider's incoming request (inbox view). */
export interface IncomingRequestRow {
  readonly id: string;
  readonly offeringId: string;
  readonly offeringTitle: string | null;
  readonly status: RequestStatus;
  readonly message: string | null;
  readonly responseNote: string | null;
  readonly respondedAt: string | null;
  readonly createdAt: string;
  /** Null while the request is not accepted, or the database does not record
   *  outcomes yet (migration 20261224110000). */
  readonly outcome: RequestOutcome | null;
  /**
   * Minimum-safe requester identity — the buyer's display name ONLY, supplied by
   * the `requester_identities_for_provider` SECURITY DEFINER RPC and only for
   * requests addressed to this provider. Null when the RPC is absent/errors
   * (rollout-safe: the inbox still renders) or the buyer set no name. Never
   * carries email/phone/contact/location/avatar or any other profile field.
   */
  readonly requesterDisplayName: string | null;
}

/** Real status counts for a buyer's own outgoing requests (dashboard summary). */
export interface OutgoingRequestSummary {
  readonly sent: number;
  readonly accepted: number;
  readonly declined: number;
}

/**
 * "New since last seen" counts for the request loop — a real other-party update
 * after the user last opened /dashboard/service-requests.
 *   providerNew = incoming requests a buyer sent after my last visit.
 *   buyerNew    = outgoing requests a provider responded to after my last visit.
 * Both 0 when the user has never opened the loop (seen_at null) — never fabricated.
 */
export interface ServiceRequestsNewCounts {
  readonly providerNew: number;
  /** Accepted incoming requests the buyer marked, cancelled or reported on. */
  readonly providerUpdates: number;
  readonly buyerNew: number;
}

function happenedAfter(value: string | null, seenAt: string): boolean {
  return value !== null && Date.parse(value) > Date.parse(seenAt);
}

/** The other side (`by`) marked, cancelled or reported on this request after seenAt. */
function outcomeSince(outcome: RequestOutcome | null | undefined, by: RequestSide, seenAt: string): boolean {
  if (!outcome) return false;
  return (
    (outcome.cancelledBy === by && happenedAfter(outcome.cancelledAt, seenAt)) ||
    happenedAfter(outcome.completedAt[by], seenAt) ||
    happenedAfter(outcome.problemAt[by], seenAt)
  );
}

/** Incoming requests on which the BUYER recorded an outcome after seenAt. */
export function incomingServiceUpdatesSince<T extends { outcome?: RequestOutcome | null }>(
  rows: readonly T[],
  seenAt: string | null,
): T[] {
  return seenAt ? rows.filter((row) => outcomeSince(row.outcome, "buyer", seenAt)) : [];
}

/** Outgoing requests the PROVIDER answered, or recorded an outcome on, after seenAt. */
export function outgoingServiceResponsesSince<
  T extends { status: RequestStatus; respondedAt: string | null; outcome?: RequestOutcome | null },
>(
  rows: readonly T[],
  seenAt: string | null,
): T[] {
  if (!seenAt) return [];
  return rows.filter(
    (row) =>
      ((row.status === "accepted" || row.status === "declined") && happenedAfter(row.respondedAt, seenAt)) ||
      outcomeSince(row.outcome, "provider", seenAt),
  );
}

/**
 * Pure "new since last seen" compute (no I/O — unit-testable).
 *   providerNew = incoming requests a BUYER sent (status 'sent') AFTER seenAt —
 *                 a real other-party action; never my own respond/withdraw
 *                 (those are accepted/declined/withdrawn, not 'sent').
 *   buyerNew    = outgoing requests a PROVIDER responded to (accepted/declined)
 *                 AFTER seenAt — never my own request (that is 'sent').
 * seenAt null (never opened the loop) → { 0, 0 }. Comparison is timestamp-based
 * (NaN-safe), never fabricated.
 */
export function computeNewCounts(
  seenAt: string | null,
  incoming: ReadonlyArray<{ status: RequestStatus; createdAt: string; outcome?: RequestOutcome | null }>,
  outgoing: ReadonlyArray<{ status: RequestStatus; respondedAt: string | null; outcome?: RequestOutcome | null }>,
): ServiceRequestsNewCounts {
  if (!seenAt) return { providerNew: 0, providerUpdates: 0, buyerNew: 0 };
  return {
    providerNew: incoming.filter((r) => r.status === "sent" && happenedAfter(r.createdAt, seenAt)).length,
    providerUpdates: incomingServiceUpdatesSince(incoming, seenAt).length,
    buyerNew: outgoingServiceResponsesSince(outgoing, seenAt).length,
  };
}

export type DiscoveryListResult =
  | { kind: "ok"; rows: DiscoverableOfferingRow[] }
  | { kind: "needs-migration" }
  /** The read failed — never shown as "no offerings" (SEP-7, audit 2026-10-16). */
  | { kind: "unavailable" }
  | { kind: "not-authed" };

export type OutgoingListResult =
  | { kind: "ok"; rows: OutgoingRequestRow[] }
  | { kind: "needs-migration" }
  | { kind: "not-authed" }
  /** The read failed — UNKNOWN, never "no requests" (SEP-7). */
  | { kind: "error" };

export type IncomingListResult =
  | { kind: "ok"; rows: IncomingRequestRow[] }
  | { kind: "needs-migration" }
  | { kind: "not-authed" }
  /** The read failed — UNKNOWN, never "no requests" (SEP-7). */
  | { kind: "error" };

export type RequestMutateResult =
  | { kind: "ok"; id?: string; detail?: string }
  | { kind: "needs-migration" }
  | { kind: "not-authed" }
  | { kind: "invalid"; field: string }
  | { kind: "duplicate" }
  /** The offering is no longer active (RPC `offering_not_active`) — surfaced
   *  honestly instead of a generic "try again" (repeat actions, PR 6b). */
  | { kind: "inactive" }
  | { kind: "error"; message: string };

export type OutcomeMutateResult =
  | { kind: "ok" }
  /** The request moved on meanwhile (the other side acted first). */
  | { kind: "changed" }
  | { kind: "error" };

/** The status string a status-returning RPC handed back; anything that is not a
 *  string is treated as an unknown (non-ok) outcome, never as success. */
export function rpcOutcome(data: unknown): string {
  return typeof data === "string" && data.length > 0 ? data : "unknown";
}
