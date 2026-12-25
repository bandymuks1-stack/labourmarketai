import { describe, expect, it } from "vitest";

import { buildCvMarketReach, opportunitiesHrefFor } from "./cv-market-reach";

const facts = (over: Partial<Parameters<typeof buildCvMarketReach>[0]["facts"]> = {}) => ({
  professionSlug: "electrician",
  activeAds: 120,
  rankingWindowAds: 120,
  rankingWindowCoversAll: true,
  topSkills: [
    { key: "wiring", ads: 40 },
    { key: "plc", ads: 30 },
    { key: "solar", ads: 20 },
    { key: "safety", ads: 10 },
    { key: "forklift", ads: 5 },
  ],
  countries: [
    { key: "se", ads: 70 },
    { key: "NO", ads: 40 },
    { key: "xx1", ads: 9 },
    { key: "SE", ads: 5 },
  ],
  ...over,
});

describe("opportunitiesHrefFor", () => {
  it("uses the board's own discovery params, country upper-cased", () => {
    expect(opportunitiesHrefFor("electrician", "de")).toBe(
      "/dashboard/opportunities?profession=electrician&country=DE",
    );
    expect(opportunitiesHrefFor("electrician")).toBe("/dashboard/opportunities?profession=electrician");
  });
});

describe("buildCvMarketReach", () => {
  it("returns none when nothing is advertised", () => {
    expect(
      buildCvMarketReach({ facts: facts({ activeAds: 0 }), provenSkillSlugs: [], heldSkillSlugs: [] }),
    ).toEqual({ kind: "none", professionSlug: "electrician" });
  });

  it("normalizes, merges and ranks countries, each linking to its filtered board", () => {
    const r = buildCvMarketReach({ facts: facts(), provenSkillSlugs: [], heldSkillSlugs: [] });
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.countries).toEqual([
      { code: "SE", ads: 75, jobsHref: "/dashboard/opportunities?profession=electrician&country=SE" },
      { code: "NO", ads: 40, jobsHref: "/dashboard/opportunities?profession=electrician&country=NO" },
    ]);
    expect(r.moreCountries).toBe(0);
    expect(r.allJobsHref).toBe("/dashboard/opportunities?profession=electrician");
  });

  it("caps the country list and reports how many more there are", () => {
    const r = buildCvMarketReach({
      facts: facts(),
      provenSkillSlugs: [],
      heldSkillSlugs: [],
      maxCountries: 1,
    });
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.countries.map((c) => c.code)).toEqual(["SE"]);
    expect(r.moreCountries).toBe(1);
  });

  it("splits asked skills by what stands behind them on the CV; proven wins", () => {
    const r = buildCvMarketReach({
      facts: facts(),
      provenSkillSlugs: ["plc", "safety"],
      heldSkillSlugs: ["plc", "wiring"],
    });
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.proven).toEqual([
      { slug: "plc", ads: 30 },
      { slug: "safety", ads: 10 },
    ]);
    expect(r.onCv).toEqual([{ slug: "wiring", ads: 40 }]);
    expect(r.notYet).toEqual([
      { slug: "solar", ads: 20 },
      { slug: "forklift", ads: 5 },
    ]);
  });

  it("limits the not-yet list and ignores empty skill rows", () => {
    const r = buildCvMarketReach({
      facts: facts({ topSkills: [{ key: "", ads: 9 }, { key: "a", ads: 3 }, { key: "b", ads: 2 }, { key: "c", ads: 0 }] }),
      provenSkillSlugs: [],
      heldSkillSlugs: [],
      maxNotYet: 1,
    });
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.notYet).toEqual([{ slug: "a", ads: 3 }]);
  });
});
