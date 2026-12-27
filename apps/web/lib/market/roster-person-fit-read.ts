import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { isDemandKind } from "@/lib/demand/market-direction";
import { compareMatches, type MatchStatus } from "@/lib/market/match-v1";
import { readOrganizationOpenNeeds } from "@/lib/market/organization-open-needs-read";
import { matchRosterPersonToNeed } from "@/lib/market/roster-person-match";
import { readSignalsForRosterPeople } from "@/lib/organization-evidence/history-signals-read";

/**
 * HOW ONE HISTORICAL PERSON FITS THE ORGANIZATION'S OWN OPEN NEEDS
 * (decision 0020, owner 2026-10-07 B) - the company-side, manager-authorized,
 * ORGANIZATION-INTERNAL matching of a roster person with no account.
 *
 * Reads, all under the CALLER's RLS and pinned to the organization the caller
 * governs: the roster person's history signals, and the organization's own
 * demands (own rows or rows stamped with the organization - the same filter
 * scouting uses; read by `readOrganizationOpenNeeds`). Nothing is written and
 * nothing leaves the organization: the result is a status and counts per need,
 * never a record, never a name, and it is not offered to any other organization. No consent gate is added for this
 * internal use; the cross-organization disclosure boundary stays separate.
 *
 * Honest degradation: unreadable signals or needs are `unavailable`, never an
 * empty list that reads as "fits nothing".
 */

export interface RosterPersonFitRow {
  readonly requestId: string;
  readonly title: string;
  readonly status: MatchStatus;
  readonly matched: number;
  readonly total: number;
  /** Of the matched skills, how many are held ONLY through organization
   *  history (class ORGANIZATION_REPORTED). */
  readonly organizationReported: number;
}

export type RosterPersonFitRead =
  | { readonly kind: "ok"; readonly rows: readonly RosterPersonFitRow[]; readonly needsConsidered: number }
  | { readonly kind: "no-signals" }
  | { readonly kind: "unavailable" };

const MAX_ROWS = 8;

export async function readRosterPersonFit(
  supabase: SupabaseClient,
  input: { readonly userId: string; readonly organizationId: string; readonly personId: string },
): Promise<RosterPersonFitRead> {
  const signalsRead = await readSignalsForRosterPeople(supabase, [input.personId]);
  if (signalsRead.kind !== "ok") return { kind: "unavailable" };
  const signals = signalsRead.byPerson.get(input.personId);
  // A person whose history names no canonical skill is UNKNOWN to matching,
  // not a zero-fit: say that instead of ranking them against anything.
  if (!signals || signals.length === 0) return { kind: "no-signals" };

  // The organization's own open needs: THE one read and the one assembly
  // (`readOrganizationOpenNeeds`), shared with the two-teams comparison.
  const needsRead = await readOrganizationOpenNeeds(supabase, {
    userId: input.userId,
    organizationId: input.organizationId,
  });
  if (needsRead.kind !== "ok") return { kind: "unavailable" };

  const rows: (RosterPersonFitRow & { readonly result: ReturnType<typeof matchRosterPersonToNeed> })[] = [];
  let considered = 0;
  for (const r of needsRead.needs) {
    if (!isDemandKind(r.kind)) continue;
    const built = r.built;
    // A need nothing could be derived from is not matched - never guessed.
    if (built.source === null) continue;
    considered += 1;
    const result = matchRosterPersonToNeed(built.need, signals);
    rows.push({
      requestId: r.id,
      title: r.title,
      status: result.status,
      matched: result.skillFit?.matchedTotal ?? 0,
      total: result.skillFit?.needTotal ?? 0,
      organizationReported: result.evidence.matchedOrganizationReported ?? 0,
      result,
    });
  }
  rows.sort((a, b) => compareMatches(a.result, b.result) || a.requestId.localeCompare(b.requestId));
  return {
    kind: "ok",
    needsConsidered: considered,
    rows: rows
      // Only needs the history actually speaks to; the rest are not listed as
      // "no fit" - history naming nothing relevant is not a verdict.
      .filter((r) => r.matched > 0)
      .slice(0, MAX_ROWS)
      .map((r) => ({
        requestId: r.requestId,
        title: r.title,
        status: r.status,
        matched: r.matched,
        total: r.total,
        organizationReported: r.organizationReported,
      })),
  };
}
