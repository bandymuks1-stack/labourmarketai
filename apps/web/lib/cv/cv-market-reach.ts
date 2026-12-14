import type { MarketCount, PublicMarketFacts } from "@/lib/market/public-market-facts";

/**
 * LIVING CV -> MARKET (owner #4040 vision: the CV, the map and the market as
 * one environment). The person's own CV answers "where in Europe is my work
 * advertised, and which of my proven skills do those ads ask for?" and every
 * country is a door to the opportunities board filtered to exactly that
 * profession and country.
 *
 * A pure projection of the EXISTING `getPublicMarketFacts` read (imported
 * public advertisements, authenticated, under RLS) against the skills the CV
 * already holds. No new read, no new number: every count shown is a count
 * the facts already carry, and nothing here scores, ranks or judges the
 * person. Skills are split by what stands behind them on the CV:
 *
 *  - proven: confirmed by a manager or backed by live recorded work;
 *  - onCv:   held on the CV in another state (declared, or raw evidence);
 *  - notYet: asked for by the ads but not on the CV at all.
 *
 * A skill appears in exactly one group (proven wins over onCv).
 */

export interface CvMarketCountry {
  /** ISO-3166-1 alpha-2, upper case. */
  readonly code: string;
  readonly ads: number;
  /** The opportunities board, filtered to this profession and country. */
  readonly jobsHref: string;
}

export interface CvMarketSkill {
  readonly slug: string;
  /** Ads in the ranking window that ask for this skill. */
  readonly ads: number;
}

export type CvMarketReach =
  | {
      readonly kind: "ok";
      readonly professionSlug: string;
      readonly activeAds: number;
      readonly windowAds: number;
      readonly windowCoversAll: boolean;
      readonly countries: readonly CvMarketCountry[];
      /** Countries beyond the shown ones (still reachable from the map). */
      readonly moreCountries: number;
      readonly proven: readonly CvMarketSkill[];
      readonly onCv: readonly CvMarketSkill[];
      readonly notYet: readonly CvMarketSkill[];
      /** The whole board for this profession, every country. */
      readonly allJobsHref: string;
    }
  /** The market genuinely advertises nothing for this profession now. */
  | { readonly kind: "none"; readonly professionSlug: string };

export const CV_MARKET_MAX_COUNTRIES = 6;
export const CV_MARKET_MAX_SKILLS = 6;
export const CV_MARKET_MAX_NOT_YET = 3;

const ISO2 = /^[A-Z]{2}$/;

/** The opportunities board address for one profession (and optionally one
 *  country) — the same `?profession=&country=` discovery params the board
 *  already parses (`parseDiscoveryParams`). */
export function opportunitiesHrefFor(professionSlug: string, country?: string | null): string {
  const params = new URLSearchParams({ profession: professionSlug });
  if (country) params.set("country", country.toUpperCase());
  return `/dashboard/opportunities?${params.toString()}`;
}

function byAdsThenKey(a: { ads: number; key: string }, b: { ads: number; key: string }): number {
  return b.ads - a.ads || a.key.localeCompare(b.key);
}

/** Country counts, upper-cased, invalid codes dropped, duplicates merged. */
function normalizeCountries(counts: readonly MarketCount[]): { key: string; ads: number }[] {
  const merged = new Map<string, number>();
  for (const c of counts) {
    const code = (c.key ?? "").trim().toUpperCase();
    if (!ISO2.test(code) || !(c.ads > 0)) continue;
    merged.set(code, (merged.get(code) ?? 0) + c.ads);
  }
  return [...merged.entries()].map(([key, ads]) => ({ key, ads })).sort(byAdsThenKey);
}

export function buildCvMarketReach(input: {
  readonly facts: Pick<
    PublicMarketFacts,
    "professionSlug" | "activeAds" | "rankingWindowAds" | "rankingWindowCoversAll" | "topSkills" | "countries"
  >;
  /** Confirmed skills + skills live recorded work backs. */
  readonly provenSkillSlugs: readonly string[];
  /** Every other skill state the CV holds (declared, raw evidence, claims). */
  readonly heldSkillSlugs: readonly string[];
  readonly maxCountries?: number;
  readonly maxSkills?: number;
  readonly maxNotYet?: number;
}): CvMarketReach {
  const { facts } = input;
  const professionSlug = facts.professionSlug;
  if (!(facts.activeAds > 0)) return { kind: "none", professionSlug };

  const maxCountries = input.maxCountries ?? CV_MARKET_MAX_COUNTRIES;
  const maxSkills = input.maxSkills ?? CV_MARKET_MAX_SKILLS;
  const maxNotYet = input.maxNotYet ?? CV_MARKET_MAX_NOT_YET;

  const countriesAll = normalizeCountries(facts.countries);
  const countries = countriesAll.slice(0, maxCountries).map((c) => ({
    code: c.key,
    ads: c.ads,
    jobsHref: opportunitiesHrefFor(professionSlug, c.key),
  }));

  const proven = new Set(input.provenSkillSlugs.filter(Boolean));
  const held = new Set(input.heldSkillSlugs.filter((s) => s && !proven.has(s)));

  const provenAsked: CvMarketSkill[] = [];
  const onCvAsked: CvMarketSkill[] = [];
  const notYet: CvMarketSkill[] = [];
  const seen = new Set<string>();
  const skills = facts.topSkills
    .filter((s) => s.key && s.ads > 0)
    .map((s) => ({ key: s.key, ads: s.ads }))
    .sort(byAdsThenKey);
  for (const s of skills) {
    if (seen.has(s.key)) continue;
    seen.add(s.key);
    const row = { slug: s.key, ads: s.ads };
    if (proven.has(s.key)) provenAsked.push(row);
    else if (held.has(s.key)) onCvAsked.push(row);
    else notYet.push(row);
  }

  return {
    kind: "ok",
    professionSlug,
    activeAds: facts.activeAds,
    windowAds: facts.rankingWindowAds,
    windowCoversAll: facts.rankingWindowCoversAll,
    countries,
    moreCountries: Math.max(0, countriesAll.length - countries.length),
    proven: provenAsked.slice(0, maxSkills),
    onCv: onCvAsked.slice(0, maxSkills),
    notYet: notYet.slice(0, maxNotYet),
    allJobsHref: opportunitiesHrefFor(professionSlug),
  };
}
