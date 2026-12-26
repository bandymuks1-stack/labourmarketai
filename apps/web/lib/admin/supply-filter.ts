/**
 * Supply-panel filters for the admin matching workbench (server-rendered via
 * searchParams). Pure factual membership filters — never a ranking.
 *
 * Extracted from the deleted lib/admin/match-suggestions.ts (Wagon 4): the
 * token/evidence shortlist it carried was a DUPLICATE matching engine and the
 * workbench now runs the canonical lib/market/match-v1 engine instead.
 */

import { UNKNOWN_BUCKET } from "@/lib/admin/market-analysis";
import type { SupplyWorkerRow } from "@/lib/admin/matching-workbench";

export function filterSupply(
  supply: readonly SupplyWorkerRow[],
  opts: {
    country: string | null;
    availability: string | null;
    /** Only people who ARE in the country, as the league counts them; without
     *  it, people who would work there count too. `UNKNOWN_BUCKET` names the
     *  people who state no country. */
    locatedOnly?: boolean;
  },
): readonly SupplyWorkerRow[] {
  return supply.filter((w) => {
    if (opts.country && opts.locatedOnly) {
      const located = w.locationCountry?.trim().toUpperCase() || UNKNOWN_BUCKET;
      if (located.toUpperCase() !== opts.country.toUpperCase()) return false;
    } else if (opts.country) {
      const c = opts.country.toUpperCase();
      const hit =
        w.locationCountry?.toUpperCase() === c ||
        w.preferredCountries.some((p) => p.toUpperCase() === c);
      if (!hit) return false;
    }
    if (opts.availability && w.availabilityStatus !== opts.availability) {
      return false;
    }
    return true;
  });
}
