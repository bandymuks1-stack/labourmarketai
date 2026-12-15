import type { MarketCount, PublicMarketFacts } from "@/lib/market/public-market-facts";

/**
 * FIRST VALUE ON THE FIRST SIGN-IN — the PURE model of the home's "start
 * here" block for a person who has just arrived (owner direction 2026-12-14:
 * "from the first login every user must see concrete platform value and be
 * able to use it").
 *
 * The gap it closes: a brand-new person (no profession from the catalogue, no
 * skills) met a home of quiet regions — the opportunity region needs a
 * profession or skills before it has anything to say, and the one next action
 * sent them away to the profile. Now the home asks ONE question (which trade,
 * from the existing profession catalogue) and, the moment it is answered,
 * shows on the same screen:
 *
 *   - how many jobs for that trade are open right now (exact counts from the
 *     ONE public market read, `getPublicMarketFacts`),
 *   - the skills those jobs ask for — each one the person may hold is one tap
 *     to add through the profile's own skill write
 *     (`POST /api/workers/:id/skills`, scope guard unchanged),
 *   - and the countries / cities where the work is.
 *
 * Nothing here is a new source of truth, a new fit engine or a new write. It
 * only decides WHICH of three states the block is in, from facts the loader
 * read. It disappears once the person has the first few skills on record
 * (`FIRST_VALUE_SKILL_TARGET`): from then on the regular opportunity region
 * carries the market in names.
 *
 * Honesty: a read that failed hides the block (the rest of the home still
 * names its own failures) — it never shows a zero that was not read.
 */

/** Skills on record after which the person is past their first steps. */
export const FIRST_VALUE_SKILL_TARGET = 3;
/** Skills from the market the block names. */
export const FIRST_VALUE_SKILLS_SHOWN = 8;
/** Countries / cities the block names. */
export const FIRST_VALUE_PLACES_SHOWN = 5;

/** The board — it already directs itself at the person's declared trade. */
export const FIRST_VALUE_JOBS_HREF = "/dashboard/opportunities";
/** Where the person changes or adds the work they do. */
export const FIRST_VALUE_PROFESSION_HREF = "/dashboard/profile#profile-edit";

export type FirstValueSkillState =
  /** Already on the person's record. */
  | "held"
  /** In the catalogue for the person's own work directions: one tap adds it. */
  | "addable"
  /** Asked for by the jobs, but outside what the profile write accepts for
   *  the person's directions — named, not offered as a button. */
  | "asked";

export interface FirstValueSkill {
  readonly slug: string;
  /** How many of the counted ads ask for it. */
  readonly ads: number;
  readonly state: FirstValueSkillState;
  /** Catalogue id — present only when `state === "addable"`. */
  readonly skillId: string | null;
}

export interface FirstValueInput {
  /** The signed-in account has a worker row. */
  readonly hasWorker: boolean;
  /** Whether the person's professions and skills could be read. */
  readonly readsOk: boolean;
  /** Catalogue profession slugs the person holds, primary first. */
  readonly professionSlugs: readonly string[];
  /** The person named their work in their OWN words (no catalogue row). */
  readonly hasOwnWordsProfession: boolean;
  /** Catalogue slugs of the skills on the person's record. */
  readonly heldSkillSlugs: readonly string[];
  /** How many skill rows the person has (a row may lack a slug). */
  readonly heldSkillCount: number;
  /** The market read for the first profession, or null when it failed /
   *  is not provisioned. */
  readonly facts: PublicMarketFacts | null;
  /** slug → catalogue id, for market skills inside the person's directions. */
  readonly addableSkillIds: ReadonlyMap<string, string>;
}

export type FirstValueView =
  | { readonly kind: "hidden" }
  | {
      readonly kind: "pick-profession";
      /** "primary" for a person with no work stated at all; "direction" when
       *  they named it in their own words — their words stay primary. */
      readonly mode: "primary" | "direction";
    }
  | {
      readonly kind: "market";
      readonly professionSlug: string;
      readonly activeAds: number;
      readonly newAds7d: number;
      readonly rankingWindowAds: number;
      readonly rankingWindowCoversAll: boolean;
      readonly skills: readonly FirstValueSkill[];
      readonly countries: readonly MarketCount[];
      readonly cities: readonly MarketCount[];
    };

const HIDDEN: FirstValueView = { kind: "hidden" };

export function deriveFirstValue(input: FirstValueInput): FirstValueView {
  if (!input.hasWorker || !input.readsOk) return HIDDEN;
  // Past the first steps: the regular opportunity region takes over.
  if (input.heldSkillCount >= FIRST_VALUE_SKILL_TARGET) return HIDDEN;

  const profession = input.professionSlugs.find((s) => s.trim() !== "") ?? null;
  if (!profession) {
    return { kind: "pick-profession", mode: input.hasOwnWordsProfession ? "direction" : "primary" };
  }

  const facts = input.facts;
  // A market that could not be read is not an empty market: say nothing.
  if (!facts || facts.professionSlug !== profession) return HIDDEN;

  const held = new Set(input.heldSkillSlugs);
  const skills: FirstValueSkill[] = facts.topSkills
    .filter((s) => s.key.trim() !== "")
    .slice(0, FIRST_VALUE_SKILLS_SHOWN)
    .map((s) => {
      if (held.has(s.key)) return { slug: s.key, ads: s.ads, state: "held", skillId: null };
      const id = input.addableSkillIds.get(s.key) ?? null;
      return id
        ? { slug: s.key, ads: s.ads, state: "addable", skillId: id }
        : { slug: s.key, ads: s.ads, state: "asked", skillId: null };
    });

  return {
    kind: "market",
    professionSlug: profession,
    activeAds: facts.activeAds,
    newAds7d: facts.newAds7d,
    rankingWindowAds: facts.rankingWindowAds,
    rankingWindowCoversAll: facts.rankingWindowCoversAll,
    skills,
    countries: facts.countries.filter((c) => c.key.trim() !== "").slice(0, FIRST_VALUE_PLACES_SHOWN),
    cities: facts.topCities.filter((c) => c.key.trim() !== "").slice(0, FIRST_VALUE_PLACES_SHOWN),
  };
}

/**
 * The full skill set the profile write receives when one skill is added.
 * `POST /api/workers/:id/skills` REPLACES the set (and retires the person's
 * own unconfirmed skills that are missing from it), so the request must carry
 * every id already on record plus the ones added in this session — never only
 * the new one.
 */
export function skillSetWith(
  heldSkillIds: readonly string[],
  addedSkillIds: readonly string[],
  next: string,
): string[] {
  return [...new Set([...heldSkillIds, ...addedSkillIds, next].filter((id) => id.trim() !== ""))];
}
