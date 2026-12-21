import type {
  InterestLabelBag,
  OpportunitiesResultExternalRow,
  OpportunitiesResultMatch,
  OpportunitiesResultView,
} from "@/lib/marketplace/worker-opportunities-contract";
import type { InterestStatus } from "@/lib/opportunities/interest-snapshot";
import { deriveFitBand, type FitBand } from "@/lib/opportunities/fit-band";

import type { SkillLearning } from "./skill-learning";

/**
 * "TAVO GALIMYBĖS" IN NAMES — the PURE model that turns the opportunity
 * region's band counts into what a person can act on from the home
 * (owner priority 2026-12-14: on every sign-in the person sees THEIR value —
 * concrete opportunities now, the skills that already earn them, and the next
 * growth step that opens more).
 *
 * WHAT THIS IS NOT. Not a second fit engine, not a second ranking and not a
 * second read. It reads ONLY the rows `loadOpportunitiesResultAction`
 * already returned for the same home (`loadTodayOpportunities`, request-
 * cached) — the very rows the conversation's opportunities result renders:
 *
 *   named rows  ← the reader's displayed slice, in the reader's own order
 *                 (platform matches are ranked best-first by the ONE engine;
 *                 external ads follow, each with its source attribution)
 *   strengths   ← `matchedSkillSlugs` — the person's OWN recorded skills that
 *                 the matched needs ask for, counted over the same rows
 *   unlock      ← `missingSkillSlugs` — the requirement that appears most
 *                 often among the person's matches and is not on their
 *                 record yet; the count is how many of the SHOWN matches list
 *                 it, never a projection of the whole market
 *
 * Nothing is invented: a view that is not `ready`, or that has no rows, has
 * no focus (`null`) — the region then says exactly what it said before
 * ("Tuščia = tvarkinga" and SEP-7 are unchanged).
 *
 * Pure and deterministic: no IO, no `Date`, no locale. Ties are broken by the
 * reader's own order (the first row that names a skill wins), so the same
 * rows always give the same sentence.
 */

/** How many concrete opportunities the home names; the board keeps the rest. */
export const HOME_OPPORTUNITIES_NAMED = 3;
/** How many of the person's matching skills the home names. */
export const HOME_STRENGTHS_NAMED = 3;

/** The board, opened at one platform match (its row carries `id="opp-<id>"`). */
export const opportunityBoardHref = (requestId: string): string =>
  `/dashboard/opportunities?view=all#opp-${requestId}`;
/** The board itself — where an external ad is shown with its own action. */
export const OPPORTUNITY_BOARD_HREF = "/dashboard/opportunities";
/** The conversation's work-log flow: the assistant prepares a journal entry
 *  from the person's words and the person confirms it (preview + explicit
 *  confirm — the ONE journal write path). Recorded work is how a skill
 *  becomes evidence on the Living CV. */
export const LOG_WORK_HREF = "/dashboard?intent=log-work";
/** Where the person states a skill on their own profile. */
export const PROFILE_SKILLS_HREF = "/dashboard/profile?tab=skills#capabilities";
/** The person's Living CV. */
export const LIVING_CV_HREF = "/cv";

export type FocusRow =
  | {
      readonly kind: "match";
      readonly key: string;
      readonly requestId: string;
      readonly roleSlug: string | null;
      readonly companyName: string | null;
      readonly locationLabel: string | null;
      readonly country: string | null;
      readonly band: FitBand;
      /** The engine's own basis — matched of needed skills. */
      readonly matched: number;
      readonly need: number;
      readonly isNew: boolean;
      readonly href: string;
      /** The person's OWN interest on this need, straight from the reader's
       *  row (`interestStatus`), never guessed: it seeds the canonical
       *  `WorkerInterestButton` so a sent interest shows as sent. */
      readonly interestStatus: InterestStatus | null;
    }
  | {
      readonly kind: "external";
      readonly key: string;
      readonly title: string;
      readonly employerName: string | null;
      readonly city: string | null;
      readonly country: string | null;
      readonly band: FitBand;
      /** Mandatory provenance — an external ad is never shown without it. */
      readonly attributionText: string;
      readonly href: string;
      /** The ad's row id in the public vacancy store, so the row can open it
       *  in the workspace as a `vacancy`; null when the row carries none. */
      readonly vacancyId: string | null;
    };

export type UnlockStep = {
  /** The canonical skill slug the matches ask for and the record lacks. */
  readonly skillSlug: string;
  /** How many of the shown matches list it as missing. */
  readonly opens: number;
  /** How many matches were read (the shown slice). */
  readonly of: number;
  /** The assistant prepares the journal entry; the person confirms. */
  readonly logWorkHref: string;
  /** Or state the skill on the profile. */
  readonly profileHref: string;
  /** Where the platform's open learning groups prepare for a profession
   *  that uses this skill (`lib/home/skill-learning.ts`). Absent = not read. */
  readonly learn?: SkillLearning | null;
};

export type OpportunityFocus = {
  readonly rows: readonly FocusRow[];
  /** The person's own skills the matched needs ask for, most-asked first. */
  readonly strengths: readonly string[];
  readonly unlock: UnlockStep | null;
  /**
   * ONE TAP FROM THE HOME (person lane, 2026-12-14): the copy of the
   * canonical express-interest control, exactly as the reader resolved it for
   * the same rows (`view.interestLabels`, `lib/opportunities/interest-labels.ts`).
   * `null` = the interest store is not available, so a named match stays a
   * link and no button that cannot write is drawn. External ads never carry
   * it: their only route is the board and the publisher's own advertisement.
   */
  readonly interest: InterestLabelBag | null;
};

/** Count slugs over rows, keeping first-appearance order for ties. */
function rankSlugs(lists: readonly (readonly string[])[]): { slug: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const list of lists) {
    for (const slug of new Set(list)) {
      if (!slug) continue;
      counts.set(slug, (counts.get(slug) ?? 0) + 1);
    }
  }
  // Map iteration order IS first appearance; a stable sort keeps it on ties.
  return [...counts.entries()]
    .map(([slug, count]) => ({ slug, count }))
    .sort((a, b) => b.count - a.count);
}

function matchRow(m: OpportunitiesResultMatch): FocusRow {
  return {
    kind: "match",
    key: `m:${m.requestId}`,
    requestId: m.requestId,
    roleSlug: m.roleSlug,
    companyName: m.companyName,
    locationLabel: m.locationLabel,
    country: m.country,
    band: deriveFitBand({ status: m.fitStatus }).band,
    matched: m.basis.matchedTotal,
    need: m.basis.needTotal,
    isNew: m.isNew,
    href: opportunityBoardHref(m.requestId),
    interestStatus: m.interestStatus ?? null,
  };
}

function externalRow(r: OpportunitiesResultExternalRow): FocusRow {
  return {
    kind: "external",
    key: `x:${r.key}`,
    title: r.title,
    employerName: r.employerName,
    city: r.city,
    country: r.country,
    band: r.band,
    attributionText: r.attributionText,
    href: OPPORTUNITY_BOARD_HREF,
    vacancyId: r.vacancyId ?? null,
  };
}

export function deriveOpportunityFocus(view: OpportunitiesResultView | null): OpportunityFocus | null {
  if (!view || view.kind !== "ready") return null;
  if (view.matches.length === 0 && view.external.length === 0) return null;

  // An incompatible match (a hard criterion failed) is not something a
  // person can act on from the home; the board still lists it.
  const actionable = view.matches.filter((m) => deriveFitBand({ status: m.fitStatus }).band !== "conflict");

  const rows: FocusRow[] = [
    ...actionable.map(matchRow),
    ...view.external.filter((r) => r.band !== "conflict").map(externalRow),
  ].slice(0, HOME_OPPORTUNITIES_NAMED);

  const strengths = rankSlugs(actionable.map((m) => m.matchedSkillSlugs))
    .slice(0, HOME_STRENGTHS_NAMED)
    .map((s) => s.slug);

  const top = rankSlugs(actionable.map((m) => m.missingSkillSlugs))[0];
  const unlock: UnlockStep | null = top
    ? {
        skillSlug: top.slug,
        opens: top.count,
        of: actionable.length,
        logWorkHref: LOG_WORK_HREF,
        profileHref: PROFILE_SKILLS_HREF,
      }
    : null;

  if (rows.length === 0 && strengths.length === 0 && !unlock) return null;
  // The button is offered only when a named row can carry it.
  const interest = rows.some((r) => r.kind === "match") ? (view.interestLabels ?? null) : null;
  return { rows, strengths, unlock, interest };
}
