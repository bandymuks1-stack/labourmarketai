import { describe, expect, it } from "vitest";

import { buildCareerUniverse } from "@/lib/career/career-universe-model";
import { buildFutureCommand, FUTURE_STEP_HREF, MAX_FUTURE_ACTIONS } from "@/lib/career/future-command-model";
import { buildLearningCompass, type CompassInput } from "@/lib/learning/learning-compass-model";
import { publicDemandRead } from "@/lib/market/public-demand";

const SKILLS = [
  { slug: "tiling", evidence: "work_journal" as const },
  { slug: "grouting", evidence: "manager_confirmed" as const },
  { slug: "painting", evidence: "self_declared" as const },
  { slug: "plastering", evidence: "work_journal" as const },
];

function compassOf(over: Partial<CompassInput> = {}) {
  return buildLearningCompass({
    professionSlug: "tiler",
    skills: SKILLS.map((s) => ({ slug: s.slug, evidence: s.evidence })),
    journalEntryCount: 4,
    education: [{ institutionName: "Mokykla Nr. 1", programOrField: null, educationTypeSlug: "vocational", isCurrent: false }],
    opportunities: [],
    availabilityKnown: true,
    ...over,
  });
}

const universe = buildCareerUniverse({
  skills: SKILLS,
  professionSlugs: ["tiler"],
  primaryProfessionSlug: "tiler",
  demand: publicDemandRead([{ profession_slug: "painter", active_vacancies: 3 }], 100),
});

describe("buildFutureCommand — the goal and the doors that move the person", () => {
  it("the goal is the person's own primary direction, with held/registry counts and demand", () => {
    const fc = buildFutureCommand({ compass: compassOf(), universe });
    expect(fc.goal.kind).toBe("profession");
    if (fc.goal.kind !== "profession") return;
    expect(fc.goal.profession.professionSlug).toBe("tiler");
    expect(fc.goal.profession.held.map((s) => s.slug).sort()).toEqual(["grouting", "tiling"]);
    expect(fc.goal.profession.openDemand).toBe(0);
  });

  it("no direction → no goal, and choosing one is the first action", () => {
    const fc = buildFutureCommand({ compass: compassOf({ professionSlug: null }), universe: null });
    expect(fc.goal.kind).toBe("none");
    expect(fc.actions[0]).toEqual({ kind: "step", step: "choose_direction", href: FUTURE_STEP_HREF.choose_direction });
  });

  it("every action opens an existing place, never an action of its own", () => {
    const fc = buildFutureCommand({
      compass: compassOf({
        journalEntryCount: 0,
        availabilityKnown: false,
        opportunities: [
          {
            requestId: "r1",
            roleSlug: "tiler",
            companyName: "Įmonė Nr. 1",
            country: "LT",
            status: "strong",
            matchedSkillSlugs: ["tiling", "painting"],
            missingSkillSlugs: ["mosaic-tiling"],
          },
        ],
      }),
      universe,
    });
    const kinds = fc.actions.map((a) => a.kind);
    expect(kinds[0]).toBe("step");
    expect(kinds).toContain("opportunities");
    expect(kinds).toContain("learn");
    expect(kinds).toContain("evidence"); // painting: asked for, only declared
    for (const a of fc.actions) {
      expect(a.href).toMatch(/^\/(dashboard\/(profile|journal|opportunities)|jobs)/);
    }
    // the compass's interest / evidence steps are carried as concrete actions
    expect(fc.actions.some((a) => a.kind === "step" && (a.step as string) === "express_interest")).toBe(false);
    expect(fc.actions.length).toBeLessThanOrEqual(MAX_FUTURE_ACTIONS);
  });

  it("a neighbour with measured open demand becomes one 'explore' door to the public job ads", () => {
    const fc = buildFutureCommand({ compass: compassOf(), universe });
    const explore = fc.actions.find((a) => a.kind === "explore");
    expect(explore).toEqual({ kind: "explore", professionSlug: "painter", openDemand: 3, href: "/jobs?profession=painter" });
  });

  it("unknown demand never becomes an explore door (UNKNOWN ≠ ZERO)", () => {
    const blind = buildCareerUniverse({ skills: SKILLS, professionSlugs: ["tiler"], primaryProfessionSlug: "tiler", demand: null });
    const fc = buildFutureCommand({ compass: compassOf(), universe: blind });
    expect(fc.actions.some((a) => a.kind === "explore")).toBe(false);
    if (fc.goal.kind === "profession") expect(fc.goal.profession.openDemand).toBeNull();
  });

  it("works from the universe alone when the compass could not be read", () => {
    const fc = buildFutureCommand({ compass: null, universe });
    expect(fc.goal.kind).toBe("profession");
    expect(fc.actions.every((a) => a.kind !== "step")).toBe(true);
  });

  it("other declared professions travel with the goal", () => {
    const two = buildCareerUniverse({ skills: SKILLS, professionSlugs: ["tiler", "painter"], primaryProfessionSlug: "tiler", demand: null });
    const fc = buildFutureCommand({ compass: compassOf(), universe: two });
    expect(fc.goal.kind === "profession" && fc.goal.alsoDeclared).toEqual(["painter"]);
  });
});
