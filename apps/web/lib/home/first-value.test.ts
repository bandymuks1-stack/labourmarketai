import { describe, expect, it } from "vitest";

import type { PublicMarketFacts } from "@/lib/market/public-market-facts";

import {
  deriveFirstValue,
  FIRST_VALUE_PLACES_SHOWN,
  FIRST_VALUE_SKILL_TARGET,
  FIRST_VALUE_SKILLS_SHOWN,
  skillSetWith,
  type FirstValueInput,
} from "./first-value";

const FACTS: PublicMarketFacts = {
  professionSlug: "tiler",
  measuredAtIso: "2026-12-14T08:00:00.000Z",
  activeAds: 42,
  newAds7d: 5,
  newAds30d: 18,
  adsStatingPay: 0,
  rankingWindowAds: 42,
  rankingWindowCoversAll: true,
  topSkills: [
    { key: "wall_tiling", ads: 30 },
    { key: "floor_tiling", ads: 25 },
    { key: "waterproofing", ads: 12 },
    { key: "forklift", ads: 3 },
  ],
  topCities: [
    { key: "Oslo", ads: 9 },
    { key: "Berlin", ads: 7 },
  ],
  countries: [
    { key: "NO", ads: 20 },
    { key: "DE", ads: 15 },
    { key: "", ads: 7 },
  ],
};

const NEW_PERSON: FirstValueInput = {
  hasWorker: true,
  readsOk: true,
  professionSlugs: [],
  hasOwnWordsProfession: false,
  heldSkillSlugs: [],
  heldSkillCount: 0,
  facts: null,
  addableSkillIds: new Map(),
};

describe("first value on the first sign-in", () => {
  it("asks ONE question — the trade — when the person holds no catalogue profession", () => {
    expect(deriveFirstValue(NEW_PERSON)).toEqual({ kind: "pick-profession", mode: "primary" });
  });

  it("keeps a trade stated in the person's own words primary: the catalogue answer is added as a direction", () => {
    expect(deriveFirstValue({ ...NEW_PERSON, hasOwnWordsProfession: true })).toEqual({
      kind: "pick-profession",
      mode: "direction",
    });
  });

  it("with a trade, shows the open jobs, the skills they ask for and where the work is", () => {
    const view = deriveFirstValue({
      ...NEW_PERSON,
      professionSlugs: ["tiler"],
      heldSkillSlugs: ["floor_tiling"],
      heldSkillCount: 1,
      facts: FACTS,
      addableSkillIds: new Map([
        ["wall_tiling", "id-wall"],
        ["waterproofing", "id-water"],
      ]),
    });
    expect(view.kind).toBe("market");
    if (view.kind !== "market") return;
    expect(view.professionSlug).toBe("tiler");
    expect(view.activeAds).toBe(42);
    expect(view.newAds7d).toBe(5);
    expect(view.skills).toEqual([
      { slug: "wall_tiling", ads: 30, state: "addable", skillId: "id-wall" },
      { slug: "floor_tiling", ads: 25, state: "held", skillId: null },
      { slug: "waterproofing", ads: 12, state: "addable", skillId: "id-water" },
      // Outside the person's directions: named, never offered as a button.
      { slug: "forklift", ads: 3, state: "asked", skillId: null },
    ]);
    // An ad without a country is not a place.
    expect(view.countries.map((c) => c.key)).toEqual(["NO", "DE"]);
    expect(view.cities.map((c) => c.key)).toEqual(["Oslo", "Berlin"]);
  });

  it("an empty market is an answer (zero is shown), not a hidden block", () => {
    const view = deriveFirstValue({
      ...NEW_PERSON,
      professionSlugs: ["tiler"],
      facts: { ...FACTS, activeAds: 0, newAds7d: 0, topSkills: [], topCities: [], countries: [] },
    });
    expect(view).toMatchObject({ kind: "market", activeAds: 0, skills: [], countries: [] });
  });

  it("reads the market of the FIRST (primary) trade and refuses facts about another one", () => {
    const input = { ...NEW_PERSON, professionSlugs: ["tiler", "painter"], facts: FACTS };
    expect(deriveFirstValue(input).kind).toBe("market");
    expect(deriveFirstValue({ ...input, professionSlugs: ["painter", "tiler"] })).toEqual({ kind: "hidden" });
  });

  it("caps the named skills and places", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, ads: 12 - i }));
    const view = deriveFirstValue({
      ...NEW_PERSON,
      professionSlugs: ["tiler"],
      facts: { ...FACTS, topSkills: many, countries: many, topCities: many },
    });
    if (view.kind !== "market") throw new Error("expected market");
    expect(view.skills).toHaveLength(FIRST_VALUE_SKILLS_SHOWN);
    expect(view.countries).toHaveLength(FIRST_VALUE_PLACES_SHOWN);
    expect(view.cities).toHaveLength(FIRST_VALUE_PLACES_SHOWN);
  });

  it("is hidden once the person is past the first steps", () => {
    expect(
      deriveFirstValue({ ...NEW_PERSON, professionSlugs: ["tiler"], facts: FACTS, heldSkillCount: FIRST_VALUE_SKILL_TARGET }),
    ).toEqual({ kind: "hidden" });
    // …even without a trade: someone with skills on record is not new.
    expect(deriveFirstValue({ ...NEW_PERSON, heldSkillCount: FIRST_VALUE_SKILL_TARGET })).toEqual({ kind: "hidden" });
  });

  it("says nothing when a read failed or there is no worker — never a zero that was not read", () => {
    expect(deriveFirstValue({ ...NEW_PERSON, readsOk: false })).toEqual({ kind: "hidden" });
    expect(deriveFirstValue({ ...NEW_PERSON, hasWorker: false })).toEqual({ kind: "hidden" });
    expect(deriveFirstValue({ ...NEW_PERSON, professionSlugs: ["tiler"], facts: null })).toEqual({ kind: "hidden" });
  });
});

describe("the skill set sent to the profile's skill write", () => {
  it("carries every id on record plus the ones added in this session, never only the new one", () => {
    expect(skillSetWith(["a", "b"], ["c"], "d")).toEqual(["a", "b", "c", "d"]);
  });

  it("does not repeat an id", () => {
    expect(skillSetWith(["a"], ["a", "b"], "b")).toEqual(["a", "b"]);
  });
});
