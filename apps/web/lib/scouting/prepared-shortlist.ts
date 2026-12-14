/**
 * PREPARED SHORTLIST — the platform does the first pass of a company's
 * candidate review for it (owner direction 2026-12-14, #4040 vision: the AI
 * prepares real actions, the person confirms).
 *
 * Draft -> confirm over the EXISTING mechanisms only:
 *   - the draft is a pure selection over the candidates the scouting core
 *     already ranked for this need (`runScoutingCore`: same retrieval, same
 *     visibility and consent gates, same match-v1 ranking). Nobody who is not
 *     already on the scouting page can be proposed;
 *   - the confirm writes the existing `demand_shortlist` decision "saved"
 *     through `setShortlist` (owner / manage-demand check, closed-need
 *     refusal), one row per person. No new table, no new permission.
 *
 * NEVER OVERWRITES. Only people with no decision are proposed, the confirm
 * re-reads that on the server, and an unreadable shortlist proposes nobody.
 *
 * WHO IS PROPOSED. Only people the company has not decided on yet (no
 * shortlist status of its own), whom the engine judged a strong or possible
 * fit, and on whom the actionability verdict allows employer actions (a
 * withdrawn hand or a closed need is never proposed). The order is the
 * scouting order — fit first — and the list is capped, so a proposal is a
 * short, readable step, not the whole pool.
 *
 * THE CONFIRM NEVER TRUSTS THE CLIENT. `confirmablePicks` keeps only the ids
 * a FRESH selection (re-run on the server at confirm time) still proposes; an
 * id the page no longer shows, a person decided on in the meantime, or a
 * hand-made id is dropped, never written.
 */

import type { MatchStatus } from "@/lib/market/match-v1";
import {
  mayOfferEmployerActions,
  type CandidateActionabilityV1,
} from "@/lib/scouting/candidate-actionability";
import type { ShortlistStatus } from "@/lib/scouting/scout-safe-view";

/** At most this many people per proposal. */
export const PREPARED_SHORTLIST_MAX = 5;

/** The fit verdicts a proposal may carry. */
const PROPOSABLE_STATUS: ReadonlySet<MatchStatus> = new Set<MatchStatus>(["strong", "possible"]);

/** The candidate facts the selection reads (a subset of ScoutSafeCandidate). */
export interface PreparedShortlistInput {
  readonly workerId: string;
  readonly match: { readonly status: MatchStatus };
  readonly shortlistStatus: ShortlistStatus | null;
  readonly actionability: CandidateActionabilityV1;
}

export interface PreparedShortlistPick {
  readonly workerId: string;
  readonly status: "strong" | "possible";
}

/**
 * Select the proposal from candidates ALREADY ranked by the scouting core.
 * Pure and deterministic: the same candidates give the same proposal.
 */
export function prepareShortlist(
  candidates: readonly PreparedShortlistInput[],
  options: {
    /** The shortlist read did not answer (decision 0022): "no decision yet"
     *  is then UNKNOWN, and proposing could overwrite a real decision — so
     *  nothing is proposed. */
    readonly shortlistUnreadable?: boolean;
    readonly max?: number;
  } = {},
): PreparedShortlistPick[] {
  if (options.shortlistUnreadable) return [];
  const limit = Math.max(0, Math.floor(options.max ?? PREPARED_SHORTLIST_MAX));
  const picks: PreparedShortlistPick[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (picks.length >= limit) break;
    if (!c.workerId || seen.has(c.workerId)) continue;
    if (c.shortlistStatus !== null) continue;
    if (!PROPOSABLE_STATUS.has(c.match.status)) continue;
    if (!mayOfferEmployerActions(c.actionability)) continue;
    seen.add(c.workerId);
    picks.push({ workerId: c.workerId, status: c.match.status as "strong" | "possible" });
  }
  return picks;
}

/**
 * The ids from a confirm request that the fresh server-side proposal still
 * contains, in the proposal's order, each once. Anything else is dropped.
 */
export function confirmablePicks(
  requested: readonly unknown[],
  fresh: readonly PreparedShortlistPick[],
): string[] {
  const asked = new Set(requested.filter((id): id is string => typeof id === "string" && id.length > 0));
  return fresh.filter((p) => asked.has(p.workerId)).map((p) => p.workerId);
}

/** What one confirm did. `saved` + `failed` = the ids that were written or tried. */
export type PreparedShortlistResult =
  | { readonly kind: "ok"; readonly saved: number; readonly failed: number; readonly dropped: number }
  | { readonly kind: "closed" }
  | { readonly kind: "not-owner" }
  | { readonly kind: "error" };
