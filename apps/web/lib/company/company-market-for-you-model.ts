import type { OfferableDemand } from "@/lib/market/team-offer-model";
import type { DiscoverableOfferingRow } from "@/lib/marketplace/service-requests-shared";
import { OPEN_NEEDS_BOARD_HREF } from "@/lib/company/needs-page-doors";
import { destinationPathFor } from "@/lib/marketplace/market-model";
import { workspaceHref } from "@/lib/navigation/workspace-href";

/**
 * THE MARKET FOR YOU — the outward half of the company home (owner priority
 * 2026-12-14: from the first sign-in a company must see what LabourMarket.ai
 * gives it). The home already answers "what is happening inside"; this model
 * answers "what is out there for us", from two reads that already exist and
 * already carry their own rules:
 *
 *   ORDERS WE COULD TAKE  `listOfferableDemand` — other verified
 *                         organisations' open needs this organisation may
 *                         offer itself against (the "What we offer" board,
 *                         `/dashboard/services`). Never whose need it is.
 *   PARTNERS WHO OFFER    `listDiscoverableOfferings` — other providers'
 *                         active service offerings (never our own).
 *
 * Pure: no reads, no I18N. Ranking only puts what is nearer first (same
 * country as one of our needs or as the company, or remote); it never hides
 * a row the reads returned, and the totals are the reads' own counts.
 */

export const MARKET_FOR_YOU_LIMIT = 3;

/** The offer form on the "What we offer" page, opened on ONE need. */
export const OFFER_ON_NEED_PARAM = "need";

/**
 * The door names the organization it was rendered for (`org`, PR #4014's
 * binding): a switch to another workspace in another tab between the render
 * and the click makes the services page's gate offer the switch back, never
 * an offer form that acts for the other organization (PR #4077).
 */
export function offerOnNeedHref(requestId: string, organizationId: string): string {
  return workspaceHref(
    `/dashboard/services?${OFFER_ON_NEED_PARAM}=${encodeURIComponent(requestId)}#team-demand-offer-section-${organizationId}`,
    organizationId,
  );
}

/** "All open orders": the organization's open-needs board, bound the same way. */
export function openNeedsBoardHref(organizationId: string): string {
  return workspaceHref(OPEN_NEEDS_BOARD_HREF, organizationId);
}

/** The request surface, anchored on the offering — the ONE canonical destination. */
export function requestOfferingHref(offeringId: string): string {
  return destinationPathFor("service_offerings", offeringId);
}

const norm = (v: string | null | undefined): string | null => {
  const s = (v ?? "").trim().toUpperCase();
  return s === "" ? null : s.slice(0, 2);
};

/** Countries that count as "near": the company's own and those of its open needs. */
export function nearCountries(
  companyCountry: string | null | undefined,
  needCountries: readonly (string | null | undefined)[],
): ReadonlySet<string> {
  const out = new Set<string>();
  for (const c of [companyCountry, ...needCountries]) {
    const n = norm(c);
    if (n) out.add(n);
  }
  return out;
}

/** Stable: near rows first, otherwise the read's own order (newest first). */
function nearFirst<T>(rows: readonly T[], isNear: (row: T) => boolean): T[] {
  return rows
    .map((row, i) => ({ row, i, near: isNear(row) ? 0 : 1 }))
    .sort((a, b) => a.near - b.near || a.i - b.i)
    .map((x) => x.row);
}

export type ReadState<T> =
  | { kind: "ok"; rows: readonly T[] }
  /** The read failed or the database is not ready — never shown as "none". */
  | { kind: "unreadable" }
  /** This person may not do this for the organisation (or there is none). */
  | { kind: "hidden" };

export interface OrdersToTake {
  readonly shown: readonly OfferableDemand[];
  /** Needs we have not offered on yet. */
  readonly open: number;
  /** Needs we already offered on (waiting or answered). */
  readonly offered: number;
}

export function selectOrdersToTake(
  rows: readonly OfferableDemand[],
  near: ReadonlySet<string>,
  limit = MARKET_FOR_YOU_LIMIT,
): OrdersToTake {
  const open = rows.filter((r) => r.openOfferId === null);
  const ranked = nearFirst(open, (r) => {
    const c = norm(r.country);
    return c !== null && near.has(c);
  });
  return { shown: ranked.slice(0, limit), open: open.length, offered: rows.length - open.length };
}

export interface PartnersOffering {
  readonly shown: readonly DiscoverableOfferingRow[];
  readonly total: number;
}

export function selectPartnerOfferings(
  rows: readonly DiscoverableOfferingRow[],
  near: ReadonlySet<string>,
  limit = MARKET_FOR_YOU_LIMIT,
): PartnersOffering {
  const ranked = nearFirst(rows, (r) => {
    const c = norm(r.locationCountry);
    return r.remote || (c !== null && near.has(c));
  });
  return { shown: ranked.slice(0, limit), total: rows.length };
}
