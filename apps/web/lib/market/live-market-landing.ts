import "server-only";

import { unstable_cache } from "next/cache";
import {
  createClient as createSupabaseClient,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { requireSupabaseClientEnv } from "@/lib/env";
import type { Database } from "@/lib/supabase/types";
import {
  readPublicVacancySupplyCounts,
  searchPublicVacancyPreviews,
  type PublicVacancyPreview,
} from "@/lib/vacancy-store/public-vacancy-preview";
import {
  publicVacancyCardFacts,
  publicVacancyForeignLanguage,
  publicVacancyLanguage,
} from "@/components/marketing/public-vacancy-card-facts";
import { isPublisherOccupationOutsideCatalogue } from "@/lib/vacancy-sources/publisher-occupation-conflicts";

export type LiveMarketJob = {
  readonly id: string;
  /** The source OCCUPATION label, not the raw ad title: the anonymous
   *  projection withholds titles because they embed employer and location
   *  wording (owner anonymous-boundary directive). */
  readonly title: string;
};

export type LiveMarketProfession = {
  readonly slug: string;
  readonly totalCount: number | null;
  readonly jobs: readonly LiveMarketJob[];
  readonly basis: "live" | "unavailable";
};

/**
 * VERIFIED MARKET DATA carries only what the canonical public reader actually
 * returned. `null` means "the live count is unavailable right now", never a
 * substituted constant: a measured floor rendered under a "verified" heading
 * would present an old, rounded number as current truth. There is no `regions`
 * field, because the public vacancy contract exposes no region count — the
 * former value was a static coverage fact, not live data.
 */
export type LiveMarketLandingSnapshot = {
  readonly activeVacancies: number | null;
  readonly distinctEmployers: number | null;
  readonly lastRefreshedAt: string | null;
  readonly basis: "live" | "unavailable";
  readonly professions: readonly LiveMarketProfession[];
  /** A few REAL, CURRENT vacancies for the public landing (owner directive
   *  PUBLIC_LANDING_REAL_JOB_DISCOVERY) — see `readVacancySample` below. */
  readonly sample: LiveMarketVacancySample;
};

/**
 * THE LANDING'S REAL-JOB SAMPLE — the same rows `/jobs` page 1 shows.
 *
 * Owner directive (PUBLIC_LANDING_REAL_JOB_DISCOVERY): expose a bounded
 * section of real, current vacancies by REUSING the canonical public jobs
 * query and card — never a second jobs implementation, and never a gated
 * field. So this is exactly one call to the ONE anonymous reader,
 * `searchPublicVacancyPreviews({ page: 1 })` — unfiltered, the same parameter
 * tuple the board's first page asks, so the two share that reader's
 * coalescing and result cache — and the rows are its `PublicVacancyPreview`
 * projection untouched: no employer, no place, no raw title, no named
 * source, because the database function never returns them and `toPreview`
 * drops the last two again before any component sees a row.
 *
 * `unavailable` covers "the read did not answer" AND "not switched on"; the
 * landing omits the band for both, and for an empty `live` page too. Unknown
 * is never rendered as "no jobs".
 *
 * The cached snapshot holds that page AS THE BOARD RETURNED IT; the few rows a
 * visitor sees are picked at render time by `pickLandingVacancySample`, for
 * the visitor's language (the owner's language-first decision, dated in
 * `lib/guards/landing-freeze.ts`). The snapshot itself is
 * shared by every locale, so it stays language-neutral.
 */
export type LiveMarketVacancySample = {
  readonly basis: "live" | "unavailable";
  readonly vacancies: readonly PublicVacancyPreview[];
};

/** How many real vacancies the landing shows. A glimpse, not a board: the
 *  whole board is one link away. */
export const LANDING_VACANCY_SAMPLE_SIZE = 4;

const UNAVAILABLE_SAMPLE: LiveMarketVacancySample = {
  basis: "unavailable",
  vacancies: [],
};

/**
 * A bounded set of canonical taxonomy slugs for the public landing filter.
 * The result is sorted by the current anonymous vacancy counts, so this list
 * is not a ranking and does not pin a statistic.
 */
const PROFESSION_FILTER_SLUGS = [
  "electrician",
  "caregiver",
  "driver",
  "cook",
  "production_worker",
  "software_developer",
  "warehouse_worker",
  "cleaner",
  "carpenter",
  "farm_worker",
] as const;

/**
 * ── WHY THIS READS ONE PROFESSION AT A TIME, AND WHY IT STOPS ─────────────
 *
 * Measured on production; the dated evidence and the failing-before proof are
 * pinned in `lib/guards/landing-fanout-is-sequential.test.ts` (this file may
 * carry no bare four-digit literal, so the date lives there — see the
 * hardcoded-total guard in `verified-market-data-live.test.ts`).
 *
 * This module was the SOURCE of the public vacancy RPC timeouts, and the
 * shape of the evidence names it exactly: the
 * postgres log carries `canceling statement due to statement timeout` in
 * groups of EXACTLY TEN inside a single second (14:58:41, 15:07:04), and ten
 * is the length of the list above. One landing render issued all ten
 * profession reads through `Promise.all`, so a single render was ten
 * concurrent anonymous statements against a 377 MB table.
 *
 * They are ten DIFFERENT queries — one per slug — so the RPC-result
 * coalescing added for the same symptom cannot merge them, and must not: its
 * key is the parameter tuple, and two different professions are not the same
 * question. The fan-out had to be removed where it is CREATED, which is here.
 *
 * The per-call cost is not small when the table is cold. Warm, the ten total
 * 947 ms (47–452 ms each). On a cold buffer cache a single profession read
 * measured 2.5 s, and one measured 9.8 s. `farm_worker` is the worst case for
 * a structural reason: it has no active vacancies at all, so its `LIMIT` can
 * never be satisfied early and it scans to the end — 6.6 s, returning zero
 * rows. Ten of those at once is what exceeded the `anon` role's 3 s
 * statement_timeout together.
 *
 * A budget is not a timeout. An abandoned statement keeps running inside
 * postgres, so racing one would HIDE the work rather than remove it. This
 * declines to START further reads once the snapshot has spent its budget,
 * which genuinely does less. A profession that was not read carries
 * `basis: "unavailable"` — never a substituted zero, which would claim there
 * are no such jobs.
 */
const PROFESSION_READ_BUDGET_MS = 6_000;

async function readOrNull<T>(reader: () => Promise<T>): Promise<T | null> {
  try {
    return await reader();
  } catch {
    // No retry. A statement timeout no longer throws — the public reader
    // returns an honest `unavailable` — so a throw here is an UNRECOGNISED
    // failure, and immediately repeating it would only add load to a database
    // that has just failed. The previous one-shot retry doubled every wave.
    return null;
  }
}

function unavailableSnapshot(): LiveMarketLandingSnapshot {
  return {
    activeVacancies: null,
    distinctEmployers: null,
    lastRefreshedAt: null,
    basis: "unavailable",
    professions: PROFESSION_FILTER_SLUGS.map((slug) => ({
      slug,
      totalCount: null,
      jobs: [],
      basis: "unavailable",
    })),
    sample: UNAVAILABLE_SAMPLE,
  };
}

/**
 * WHAT AN ANONYMOUS CARD CAN SHOW OF A ROW — the facts two sample cards must
 * differ on (owner directive of 24 Sep, "landing verified at 375px"; the
 * dated production evidence lives in `live-market-landing.test.ts`, because
 * this file may carry no bare four-digit literal — see the hard-coded-total
 * guard in `verified-market-data-live.test.ts`).
 *
 * Measured anonymously on production: the sample rendered two cards reading
 * "Sandėlio darbuotojas / Terminalarbetare / Ne visa darbo diena / 10 vietos
 * / <the same date>" — two DIFFERENT vacancies (different ids, different
 * detail pages) that a visitor could not tell apart, which reads as a
 * duplicate bug rather than as two jobs. The anonymous projection
 * deliberately carries no employer, place or raw title (the owner's
 * anonymous-boundary directive, see `public-vacancy-preview.ts`), so there
 * is no distinguishing fact to ADD to the card; the honest move is to not
 * pick two rows the card would paint identically.
 *
 * The fingerprint is exactly what `<PublicVacancyCard>` renders from a row:
 * the heading (profession, else occupation), the occupation subline, and the
 * projection of the rest — `publicVacancyCardFacts`, the pure module beside
 * the card that declares the key sets its chips exist for, and is pinned to
 * the card by rendering it (`landing-open-jobs-band.test.ts`). That
 * projection is `null` wherever the card paints nothing: an employment form
 * or working time the card has no label for (`unknown`, which is about half
 * of production, or `assignment`) paints no chip, exactly as `null` does, so
 * two rows that differ only there still look alike and only one is picked.
 * The positions chip exists only above one, and the date is the UTC day the
 * card prints, without the time. Compensation is in the row but the card
 * does not render it, so it is not here: two rows that differ only in a fact
 * nobody sees still look identical.
 */
export function landingVacancyFingerprint(
  v: PublicVacancyPreview,
  visitorLanguage?: string,
): string {
  const facts = publicVacancyCardFacts(v);
  const occupation = v.occupation?.trim() || null;
  // The card heads with the profession in the visitor's language when the row
  // has a slug and its occupation is not one the catalogue leaves out
  // (`publicJobCatalogueName`); otherwise with the occupation itself.
  const catalogueHeads =
    !!v.professionSlug && !isPublisherOccupationOutsideCatalogue(v.occupation);
  // The advert's language chip, by the card's own predicate. An advert in
  // another language paints the chip and no occupation line under a
  // localized heading (owner rule dated in landing-freeze.ts). Without a
  // visitor language there is no chip and the line counts.
  const foreignLanguage =
    visitorLanguage === undefined
      ? null
      : publicVacancyForeignLanguage(v.sourceLanguage, visitorLanguage);
  return JSON.stringify([
    catalogueHeads ? `profession:${v.professionSlug}` : occupation,
    catalogueHeads && !foreignLanguage ? occupation : null,
    foreignLanguage,
    facts.employmentForm,
    facts.workingTime,
    facts.positions,
    facts.publishedDay,
  ]);
}

/**
 * The same language test the band and `/jobs` use to say "original in …":
 * the advert's language is the visitor's when its code starts with the
 * visitor's two-letter locale ("sv", "sv-SE" → Swedish).
 */
export function isVisitorLanguage(code: string | null, locale: string): boolean {
  const lang = publicVacancyLanguage(code);
  return lang !== null && lang === locale.slice(0, 2).toLowerCase();
}

/**
 * The first few rows of the board's own first page, in the board's own
 * order — SELECTED, never re-ranked by a score and never filtered by a
 * profession.
 *
 * Owner decision (dated in `lib/guards/landing-freeze.ts`): adverts in the
 * VISITOR'S LANGUAGE come first,
 * then the other suitable adverts. It is an ORDER, never a filter: an advert
 * in another language (another EU country's, today almost all Swedish) is
 * never left out for its language; it simply follows the visitor's own. The
 * landing applies no profession, skill or place filter, so there is nothing
 * for the language to outweigh here.
 *
 * Inside each language group, three preferences, all about the reader
 * rather than the market:
 *   · a row with a canonical `professionSlug` heads the card in the
 *     VISITOR'S language (the anonymous title is withheld, so the heading is
 *     the profession name), while a row without one can only head with the
 *     publisher's occupation words — so slugged rows come first;
 *   · a row with neither a slug nor an occupation has nothing honest to head
 *     with (the card would print a dash), so it is not chosen at all;
 *   · a row whose card would look IDENTICAL to one already chosen (see
 *     `landingVacancyFingerprint`) is skipped in favour of the next row that
 *     looks different — and when the page holds fewer distinct-looking rows
 *     than the sample size, the sample is SHORTER, never padded with a
 *     look-alike.
 * The relative order inside each group is the RPC's, unchanged. Without a
 * `visitorLanguage` every row is in one group, as before.
 */
export function pickLandingVacancySample(
  vacancies: readonly PublicVacancyPreview[],
  visitorLanguage?: string,
): PublicVacancyPreview[] {
  const own = (v: PublicVacancyPreview) =>
    visitorLanguage !== undefined && isVisitorLanguage(v.sourceLanguage, visitorLanguage);
  const groups = [
    vacancies.filter((v) => own(v) && v.professionSlug),
    vacancies.filter((v) => own(v) && !v.professionSlug && v.occupation),
    vacancies.filter((v) => !own(v) && v.professionSlug),
    vacancies.filter((v) => !own(v) && !v.professionSlug && v.occupation),
  ];
  const seen = new Set<string>();
  const picked: PublicVacancyPreview[] = [];
  for (const candidate of groups.flat()) {
    if (picked.length >= LANDING_VACANCY_SAMPLE_SIZE) break;
    const look = landingVacancyFingerprint(candidate, visitorLanguage);
    if (seen.has(look)) continue;
    seen.add(look);
    picked.push(candidate);
  }
  return picked;
}

async function readVacancySample(
  publicClient: SupabaseClient,
): Promise<LiveMarketVacancySample> {
  // ONE unfiltered read — never `professionSlug`: a filtered read of a
  // profession with few live ads scans to the end of the table cold, which
  // is the timeout class documented above. `page: 1` with no filter is the
  // cheapest statement the public contract has.
  const result = await readOrNull(() =>
    searchPublicVacancyPreviews({ page: 1 }, publicClient),
  );
  if (result?.status !== "ok") return UNAVAILABLE_SAMPLE;
  // The board's page as it came back: the cached snapshot is shared by every
  // locale, so the visitor's pick (`pickLandingVacancySample`) is made at
  // render time, where the visitor's language is known.
  return {
    basis: "live",
    vacancies: result.vacancies,
  };
}

/**
 * The one anonymous-safe projection for the live-map owner review.
 *
 * It intentionally carries no vacancy coordinates, employer identities or
 * worker rows. The current public SQL contract does not expose those values,
 * so the map may truthfully resolve supply to Sweden but not invent a city or
 * region distribution inside Sweden. The vacancy `sample` is that same public
 * contract's preview rows, so it carries none of them either.
 */
export async function readFreshLiveMarketLandingSnapshot(
  /** Injected only by the concurrency guard, which has to observe how many
   *  statements this snapshot puts in flight at once. Production passes
   *  nothing and gets the anonymous client built below. */
  suppliedClient?: SupabaseClient,
  /** See `resolveProfessions` on the exported reader. */
  resolveProfessions: boolean = true,
): Promise<LiveMarketLandingSnapshot> {
  let publicClient: SupabaseClient;
  if (suppliedClient) {
    publicClient = suppliedClient;
  } else {
    let publicEnv: ReturnType<typeof requireSupabaseClientEnv>;
    try {
      publicEnv = requireSupabaseClientEnv();
    } catch {
      // Local/CI prerenders may intentionally have no public Supabase env. The
      // panel then renders no counts at all; production with env continues
      // through the live readers below.
      return unavailableSnapshot();
    }
    const { url, anonKey } = publicEnv;
    publicClient = createSupabaseClient<Database>(url, anonKey, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    });
  }

  const supplyResult = await readOrNull(() =>
    readPublicVacancySupplyCounts(publicClient),
  );

  // Sequential, like every read here: the counts, then the one unfiltered
  // sample page, then (LIVE only) the professions. It runs BEFORE the
  // profession budget starts, so it can never cost LIVE a profession read.
  // LIVE does not render it today; it is one cached statement per freshness
  // window, and a second mode flag would only fork the snapshot's shape.
  const sample = await readVacancySample(publicClient);

  const startedAt = Date.now();
  const professionResults: (Awaited<
    ReturnType<typeof searchPublicVacancyPreviews>
  > | null)[] = [];
  for (const slug of resolveProfessions ? PROFESSION_FILTER_SLUGS : []) {
    if (Date.now() - startedAt >= PROFESSION_READ_BUDGET_MS) {
      professionResults.push(null);
      continue;
    }
    // Sequential on purpose: see PROFESSION_READ_BUDGET_MS above. One
    // anonymous statement at a time from this path, never ten.
    professionResults.push(
      await readOrNull(() =>
        searchPublicVacancyPreviews(
          { professionSlug: slug, page: 1 },
          publicClient,
        ),
      ),
    );
  }

  const supply =
    supplyResult?.status === "ok"
      ? {
          activeVacancies: supplyResult.activeVacancies,
          distinctEmployers: supplyResult.distinctEmployers,
          lastRefreshedAt: supplyResult.lastRefreshedAt,
          basis: "live" as const,
        }
      : {
          activeVacancies: null,
          distinctEmployers: null,
          lastRefreshedAt: null,
          basis: "unavailable" as const,
        };

  return {
    ...supply,
    professions: PROFESSION_FILTER_SLUGS.map((slug, index) => {
      const result = professionResults[index];
      return {
        slug,
        totalCount: result?.status === "ok" ? result.totalCount : null,
        jobs:
          result?.status === "ok"
            ? result.vacancies
                .slice(0, 3)
                .map((vacancy) => ({
                  id: vacancy.id,
                  // Anonymous boundary: title is NULL by design; the
                  // occupation label is the public-safe display line.
                  title: vacancy.occupation ?? "",
                }))
                .filter((job) => job.title.length > 0)
            : [],
        basis: result?.status === "ok" ? "live" : "unavailable",
      } satisfies LiveMarketProfession;
    }).sort((a, b) => (b.totalCount ?? -1) - (a.totalCount ?? -1)),
    sample,
  };
}

/**
 * The public supply changes daily, not second-by-second. A five-minute shared
 * cache keeps the command view current without putting the anonymous RPCs in
 * front of every visitor's first paint. The next request after expiry refreshes
 * the bounded anonymous snapshot; no user/session state enters this cache.
 *
 * `unstable_cache` keys on the arguments as well as the key parts, so the two
 * modes below occupy two entries and never serve each other's result.
 *
 * The key part is VERSIONED BY SHAPE. Next derives the entry key from this
 * callback's source text plus the key parts, and the callback did not change
 * when the snapshot gained `sample` — so under the old key a data-cache entry
 * written before a deploy would be served to code that reads `sample` and
 * finds nothing. A new shape gets a new key.
 *
 * v3 (the language-first owner decision): `sample.vacancies` is now the board's whole
 * first page, not the four rows picked from it — the pick moved to render
 * time, per visitor language. An old v2 entry would hand the new code only
 * four language-blind rows, so v2 is not read.
 */
const readCachedSnapshot = unstable_cache(
  (resolveProfessions: boolean) =>
    readFreshLiveMarketLandingSnapshot(undefined, resolveProfessions),
  ["live-market-landing-v3"],
  { revalidate: 300 },
);

/**
 * ── WHY THE DEFAULT LANDING ASKS FOR LESS ─────────────────────────────────
 *
 * Every consumer of this snapshot was enumerated. `/` (FOCUS) reads the three
 * supply fields — `activeVacancies`, `distinctEmployers`, `lastRefreshedAt` —
 * through `focus-landing.tsx` and `market-proof-band.tsx`, plus the unfiltered
 * `sample` through `landing-open-jobs-band.tsx`, and reads `professions`
 * NOWHERE. The profession chips that band renders come from its
 * own static `TOP_PROFESSION_FAMILY_SLUGS` list, which is a different set from
 * `PROFESSION_FILTER_SLUGS` above and is not derived from live data at all.
 *
 * The only consumers of `professions` are the two `/live-market-review` files,
 * which render a per-profession count and one sample vacancy.
 *
 * So the profession reads were work the default landing paid for and never
 * used. `resolveProfessions: false` declines to issue them. This is ONE
 * reader, not two: both surfaces resolve the same supply counts through the
 * same function and the same freshness window, so the two presentations can
 * never drift into showing different market numbers.
 *
 * An unresolved profession stays `unavailable` with a `null` count. It is not
 * zero and must never become zero: "we did not ask" is not "there are none".
 */
export function readLiveMarketLandingSnapshot(options?: {
  /** Default `true`. `false` skips the per-profession reads entirely. */
  readonly resolveProfessions?: boolean;
}): Promise<LiveMarketLandingSnapshot> {
  return readCachedSnapshot(options?.resolveProfessions ?? true);
}
