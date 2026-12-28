import { describe, expect, it } from "vitest";
import {
  mapWorkJournalSuggestions,
  matchProjectNameToEngagement,
  resolveProjectEngagement,
} from "./journal-ai-suggestions-model";

describe("work_journal envelope → journal AI suggestions", () => {
  it("maps skills, achievements, experience and project names with bounds", () => {
    const out = mapWorkJournalSuggestions({
      possible_skills: ["Plytelių klijavimas", "plytelių klijavimas", "  ", "x"],
      suggested_achievements: [
        { title: "Užbaigtas 120 m2 objektas", year: 2026 },
        { title: "ab", year: 2026 }, // too short → dropped
        { title: "Be metų", year: 99 }, // invalid year → null
      ],
      suggested_experience_periods: [
        {
          title: "Plytelių klojėjas — UAB Statyba",
          start_year: 2023,
          end_year: null,
          is_current: true,
        },
      ],
      suggested_project_names: ["Vilniaus objektas"],
    });
    expect(out).not.toBeNull();
    // case-insensitive dedupe + min length 2 filter
    expect(out?.skillLabels).toEqual(["Plytelių klijavimas"]);
    expect(out?.achievements).toEqual([
      { title: "Užbaigtas 120 m2 objektas", year: 2026 },
      { title: "Be metų", year: null },
    ]);
    expect(out?.experiencePeriods).toEqual([
      {
        title: "Plytelių klojėjas — UAB Statyba",
        startYear: 2023,
        endYear: null,
        isCurrent: true,
      },
    ]);
    expect(out?.projectNames).toEqual(["Vilniaus objektas"]);
  });

  it("returns null when the model suggested nothing actionable (honest empty)", () => {
    expect(mapWorkJournalSuggestions({})).toBeNull();
    expect(mapWorkJournalSuggestions(undefined)).toBeNull();
    expect(
      mapWorkJournalSuggestions({ possible_skills: [], suggested_project_names: [] }),
    ).toBeNull();
  });

  it("re-bounds counts so upstream drift can never flood the review UI", () => {
    const out = mapWorkJournalSuggestions({
      possible_skills: Array.from({ length: 40 }, (_, i) => `Skill ${i}`),
      suggested_achievements: Array.from({ length: 20 }, (_, i) => ({
        title: `Achievement ${i}`,
        year: null,
      })),
      suggested_experience_periods: Array.from({ length: 9 }, (_, i) => ({
        title: `Role ${i}`,
        start_year: null,
        end_year: null,
        is_current: false,
      })),
      suggested_project_names: Array.from({ length: 9 }, (_, i) => `Proj ${i}`),
    });
    expect(out?.skillLabels.length).toBe(20);
    expect(out?.achievements.length).toBe(10);
    expect(out?.experiencePeriods.length).toBe(5);
    expect(out?.projectNames.length).toBe(5);
  });

  it("never invents fields: malformed rows are dropped, not repaired", () => {
    const out = mapWorkJournalSuggestions({
      suggested_achievements: [null, 42, { year: 2020 }, { title: 7, year: 2020 }],
      suggested_experience_periods: ["oops"],
    });
    expect(out).toBeNull();
  });
});

describe("project name → engagement matching (worker's OWN contexts only)", () => {
  const engagements = [
    { id: "e1", label: "UAB Statyba · Darbuotojas" },
    { id: "e2", label: "Vilniaus objektas" },
  ];
  it("matches case-insensitively in either containment direction", () => {
    expect(matchProjectNameToEngagement("vilniaus objektas", engagements)).toBe(
      "e2",
    );
    expect(matchProjectNameToEngagement("UAB Statyba", engagements)).toBe("e1");
  });
  it("an unmatched or too-short name yields null (nothing to render)", () => {
    expect(matchProjectNameToEngagement("Kauno aikštelė", engagements)).toBeNull();
    expect(matchProjectNameToEngagement("x", engagements)).toBeNull();
  });
});

describe("resolveProjectEngagement", () => {
  const north = { id: "north", label: "Oak Yard North" };
  const south = { id: "south", label: "Oak Yard South" };
  const exact = { id: "oak", label: "Oak Yard" };

  it("reports distinct partial or exact choices as ambiguous regardless of order", () => {
    for (const choices of [[north, south], [south, north], [exact, { ...exact, id: "other" }]]) {
      expect(resolveProjectEngagement("Oak Yard", choices)).toEqual({ kind: "ambiguous" });
      expect(matchProjectNameToEngagement("Oak Yard", choices)).toBeNull();
    }
  });

  it("prefers an exact normalized label even if other labels include it", () => {
    const cafe = { id: "cafe", label: "Café Yard" };
    expect(resolveProjectEngagement(" CAFE\u0301   YARD ", [
      { id: "longer", label: "Café Yard North" }, cafe, { ...cafe },
    ])).toEqual({ kind: "match", ...cafe });
  });

  it("returns the worker's full label for one distinct id, in both containment directions", () => {
    expect(resolveProjectEngagement("Oak Yard", [north, { ...north }])).toEqual({ kind: "match", ...north });
    expect(resolveProjectEngagement("Works at Oak Yard North", [north])).toEqual({ kind: "match", ...north });
  });

  it("rejects mid-word and number fragments in either direction and treats punctuation literally", () => {
    for (const [name, label] of [
      ["Oak", "Oakley Yard"], ["Oakley Yard", "Oak"], ["Site 12", "Site 120"],
      ["álaga", "Málaga"], ["Ža", "Žalias parkas"], ["..", "Site .. North"],
      ["A.B", "AXB north"],
    ] as const) {
      expect(resolveProjectEngagement(name, [{ id: "site", label }])).toEqual({ kind: "none" });
    }
    const dotted = { id: "dot", label: "A.B · Operator" };
    expect(resolveProjectEngagement("A.B", [dotted])).toEqual({ kind: "match", ...dotted });
  });
});
