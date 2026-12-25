import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildCareerUniverse, heldByState } from "@/lib/career/career-universe-model";
import { buildFutureCommand, MAX_POTENTIAL_ACTIONS, STUDENT_WORDED_STEPS } from "@/lib/career/future-command-model";
import {
  deriveWorkIntelligence,
  type WorkIntelligenceEntry,
  type WorkIntelligenceSkillRow,
} from "@/lib/journal/work-intelligence";
import { LOG_WORK_HREF } from "@/lib/home/opportunity-focus";
import { buildLearningCompass, type CompassInput } from "@/lib/learning/learning-compass-model";
import { publicDemandRead, type PublicDemandRead } from "@/lib/market/public-demand";

const TODAY = "2026-12-01";

function entry(id: string, day: string, h: number, linked: string[]): WorkIntelligenceEntry {
  const at = `${day}T09:00:00.000Z`;
  return {
    entryId: id,
    createdAt: at,
    metrics: [
      { metric_slug: "work_date", value_text: day, value_numeric: null, unit_slug: null, created_at: at },
      { metric_slug: "quantity", value_text: null, value_numeric: h, unit_slug: "hours", created_at: at },
    ],
    engagementContextId: "ctx-a",
    reviewResult: "submitted",
    linkedSkillIds: linked,
  };
}

/** Synthetic person "Darbuotojas Nr. 1": tiles, plasters and paints; flooring is only declared. */
const SKILL_ROWS: WorkIntelligenceSkillRow[] = [
  { skillId: "s-tile", slug: "tiling", verified: true, source: null },
  { skillId: "s-plaster", slug: "plastering", verified: false, source: "work_journal" },
  { skillId: "s-paint", slug: "painting", verified: false, source: "work_journal" },
  { skillId: "s-floor", slug: "flooring", verified: false, source: null },
];
const WI = deriveWorkIntelligence({
  todayIso: TODAY,
  focus: "all",
  skills: SKILL_ROWS,
  entries: [
    entry("e-tile", "2026-11-28", 6, ["s-tile"]),
    entry("e-plaster", "2026-11-20", 5, ["s-plaster"]),
    entry("e-paint", "2026-11-18", 4, ["s-paint"]),
  ],
});

const universeOf = (professionSlugs: string[], demand: PublicDemandRead | null) =>
  buildCareerUniverse({ wi: WI, professionSlugs, demand });
const universe = universeOf(["tiler"], publicDemandRead([{ profession_slug: "painter", active_vacancies: 3 }], 100));

function compassOf(over: Partial<CompassInput> = {}) {
  return buildLearningCompass({
    professionSlug: "tiler",
    skills: [
      { slug: "tiling", evidence: "manager_confirmed" },
      { slug: "plastering", evidence: "work_journal" },
      { slug: "painting", evidence: "work_journal" },
      { slug: "flooring", evidence: "self_declared" },
    ],
    journalEntryCount: 3,
    education: [{ institutionName: "Mokykla Nr. 1", programOrField: null, educationTypeSlug: "vocational", isCurrent: false }],
    opportunities: [],
    availabilityKnown: true,
    ...over,
  });
}

describe("buildFutureCommand — the goal", () => {
  it("is the person's own primary direction, its skills by evidence state and its demand", () => {
    const fc = buildFutureCommand({ compass: compassOf(), universe, onStudentPath: false });
    expect(fc.goal.kind).toBe("profession");
    if (fc.goal.kind !== "profession") return;
    expect(fc.goal.profession.professionSlug).toBe("tiler");
    const held = heldByState(fc.goal.profession);
    // confirmed and declared are separate figures, never "2 held"
    expect(held.confirmed.map((s) => s.slug)).toEqual(["tiling"]);
    expect(held.recorded).toEqual([]);
    expect(held.declared.map((s) => s.slug)).toEqual(["flooring"]);
    expect(fc.goal.profession.openDemand).toBe(0);
  });

  it("other declared professions travel with the goal", () => {
    const fc = buildFutureCommand({ compass: compassOf(), universe: universeOf(["tiler", "painter"], null), onStudentPath: false });
    expect(fc.goal.kind === "profession" && fc.goal.alsoDeclared).toEqual(["painter"]);
  });

  it("works from the universe alone when the compass could not be read", () => {
    const fc = buildFutureCommand({ compass: null, universe, onStudentPath: false });
    expect(fc.goal.kind).toBe("profession");
    expect(fc.steps).toEqual([]);
    expect(fc.recommendations).toEqual([]);
  });
});

describe("B1 — the compass's steps and recommendations are its own, not re-derived or re-worded", () => {
  it("on the student path, steps and recommendations are the compass's own lists", () => {
    const compass = compassOf({
      journalEntryCount: 0,
      availabilityKnown: false,
      opportunities: [
        {
          requestId: "r1",
          roleSlug: "tiler",
          companyName: "Įmonė Nr. 1",
          country: "LT",
          status: "strong",
          matchedSkillSlugs: ["tiling", "flooring"],
          missingSkillSlugs: ["mosaic-tiling"],
        },
      ],
    });
    const fc = buildFutureCommand({ compass, universe, onStudentPath: true });
    expect(fc.steps).toBe(compass.nextSteps);
    expect(fc.recommendations).toBe(compass.recommendations);
    // nothing filtered out: the compass's interest / evidence steps stay its own lines
    expect(fc.steps).toEqual(expect.arrayContaining(["log_first_entry", "set_availability", "express_interest"]));
    // and this view adds no copy of them among its own doors
    for (const a of fc.actions) expect(["evidence", "explore"]).toContain(a.kind);
  });

  it("a student reads the learner-worded steps when they apply", () => {
    const compass = compassOf({ journalEntryCount: 0, education: [], availabilityKnown: false });
    expect(compass.nextSteps).toEqual(expect.arrayContaining(["add_current_education", "log_first_entry", "set_availability"]));
    const fc = buildFutureCommand({ compass, universe, onStudentPath: true });
    expect(fc.steps).toEqual(compass.nextSteps);
    expect(fc.steps).toContain("add_current_education");
    expect(fc.steps).toContain("log_first_entry");
  });

  it("a person who is not on the student path never reads them; every other step stays, in the compass's order", () => {
    const compass = compassOf({
      professionSlug: null,
      skills: [],
      journalEntryCount: 0,
      education: [],
      availabilityKnown: false,
      opportunities: [
        {
          requestId: "r1",
          roleSlug: "tiler",
          companyName: "Įmonė Nr. 1",
          country: "LT",
          status: "possible",
          matchedSkillSlugs: [],
          missingSkillSlugs: ["mosaic-tiling"],
        },
      ],
    });
    expect(compass.nextSteps).toEqual(expect.arrayContaining(["add_current_education", "log_first_entry"]));
    const fc = buildFutureCommand({ compass, universe: null, onStudentPath: false });
    expect([...STUDENT_WORDED_STEPS].sort()).toEqual(["add_current_education", "log_first_entry"]);
    expect(fc.steps).not.toContain("add_current_education");
    expect(fc.steps).not.toContain("log_first_entry");
    expect(fc.steps).toEqual(compass.nextSteps.filter((s) => s !== "add_current_education" && s !== "log_first_entry"));
    expect(fc.steps).toEqual(["choose_direction", "declare_skills", "express_interest", "gain_evidence_for_missing"]);
    // the recommendations are not touched by the flag
    expect(fc.recommendations).toBe(compass.recommendations);
    // and the student path gets the same compass in full
    expect(buildFutureCommand({ compass, universe: null, onStudentPath: true }).steps).toBe(compass.nextSteps);
  });

  it("no direction → no goal, and the first step is the compass's 'choose a direction'", () => {
    const compass = compassOf({ professionSlug: null });
    const fc = buildFutureCommand({ compass, universe: null, onStudentPath: false });
    expect(fc.goal.kind).toBe("none");
    expect(fc.steps[0]).toBe("choose_direction");
    // without a compass reading either, that one step still opens the way
    expect(buildFutureCommand({ compass: null, universe: null, onStudentPath: false }).steps).toEqual(["choose_direction"]);
  });

  it("the section mounts the compass's own components and holds no step or reason strings of its own", () => {
    const web = join(__dirname, "..", "..");
    const section = readFileSync(join(web, "components/app/career/future-command-section.tsx"), "utf8");
    expect(section).toMatch(/<CompassNextSteps steps=\{steps\} \/>/);
    expect(section).toMatch(/<CompassRecommendations recommendations=\{recommendations\} \/>/);
    expect(section).toMatch(/import \{ CompassNextSteps, CompassRecommendations \} from "@\/components\/app\/learning-compass-section";/);
    expect(section).not.toMatch(/step_|whyDemand|whyDirection|whyWeak|actionLearn|actionOpportunities/);
    // a person whose overview already shows the compass gets a link, not a second copy
    expect(section).toMatch(/compassOnOverview \? \(\s*<Link\s+href=\{"\/dashboard\/profile#learning-compass"/);

    const compassSection = readFileSync(join(web, "components/app/learning-compass-section.tsx"), "utf8");
    expect(compassSection).toMatch(/<CompassNextSteps steps=\{nextSteps\} \/>/);
    expect(compassSection).toMatch(/<CompassRecommendations recommendations=\{recommendations\} \/>/);
    // one renderer of the step list in the whole file
    expect(compassSection.match(/t\(`step_\$\{step\}`\)/g)?.length).toBe(1);

    for (const locale of ["lt", "en", "de", "nl", "pl", "ru", "sv", "da", "uk"]) {
      const messages = JSON.parse(readFileSync(join(web, `messages/${locale}.json`), "utf8")) as {
        careerUniverse: Record<string, string>;
        learningCompass: Record<string, string>;
      };
      const keys = Object.keys(messages.careerUniverse);
      expect(keys.filter((k) => /^step_|^why(Demand|Direction|Weak)$|^action(Learn|Opportunities|sTitle|sNone)$/.test(k)), locale).toEqual([]);
      for (const k of ["title", "next", "step_choose_direction", "recTitle", "openJournal"]) {
        expect(typeof messages.learningCompass[k], `${locale}.learningCompass.${k}`).toBe("string");
      }
    }
  });
});

describe("buildFutureCommand — its own doors", () => {
  it("a skill of the goal the recorded work points at opens the conversation's work-log flow (potential, decision 0023)", () => {
    // tiling is worked → grouting is potential for the tiler goal
    const fc = buildFutureCommand({ compass: null, universe, onStudentPath: false });
    // FN-11.3: the step is done in the chat's prepared work-log flow (the one
    // journal write path), not on a page one step away from it.
    expect(LOG_WORK_HREF).toBe("/dashboard?intent=log-work");
    expect(fc.actions.filter((a) => a.kind === "evidence")).toEqual([
      { kind: "evidence", skillSlug: "grouting", href: LOG_WORK_HREF },
    ]);
    expect(fc.actions.filter((a) => a.kind === "evidence").length).toBeLessThanOrEqual(MAX_POTENTIAL_ACTIONS);
  });

  it("a skill the compass already recommends is not repeated as a door", () => {
    const compass = compassOf();
    const recommended = compass.recommendations.map((r) => r.skillSlug);
    expect(recommended).toContain("grouting");
    const fc = buildFutureCommand({ compass, universe, onStudentPath: false });
    for (const a of fc.actions) {
      if (a.kind === "evidence") expect(recommended).not.toContain(a.skillSlug);
    }
  });

  it("a neighbour with measured open demand becomes one 'explore' door to the public job ads", () => {
    const fc = buildFutureCommand({ compass: compassOf(), universe, onStudentPath: false });
    expect(fc.actions.filter((a) => a.kind === "explore")).toEqual([
      { kind: "explore", professionSlug: "painter", openDemand: 3, href: "/jobs?profession=painter" },
    ]);
  });

  it("unknown demand never becomes an explore door (UNKNOWN ≠ ZERO)", () => {
    const fc = buildFutureCommand({ compass: compassOf(), universe: universeOf(["tiler"], null), onStudentPath: false });
    expect(fc.actions.some((a) => a.kind === "explore")).toBe(false);
    if (fc.goal.kind === "profession") expect(fc.goal.profession.openDemand).toBeNull();
  });

  it("the goal opens the map on its vacancies only where demand was measured above zero (FN-11.3)", () => {
    const withDemand = buildFutureCommand({
      compass: null,
      universe: universeOf(["tiler"], publicDemandRead([{ profession_slug: "tiler", active_vacancies: 4 }], 100)),
      onStudentPath: false,
    });
    expect(withDemand.goal.kind === "profession" && withDemand.goal.mapHref).toBe(
      "/dashboard/market-map?layer=jobs&profession=tiler",
    );
    // a measured zero: nobody advertises, nothing to show on the map
    const zero = buildFutureCommand({ compass: null, universe, onStudentPath: false });
    expect(zero.goal.kind === "profession" && zero.goal.profession.openDemand).toBe(0);
    expect(zero.goal.kind === "profession" && zero.goal.mapHref).toBeNull();
    // not measured: UNKNOWN is not a place either
    const unknown = buildFutureCommand({ compass: null, universe: universeOf(["tiler"], null), onStudentPath: false });
    expect(unknown.goal.kind === "profession" && unknown.goal.mapHref).toBeNull();
    // a goal known only from the compass (no universe reading) has no measured demand
    const compassOnly = buildFutureCommand({ compass: compassOf(), universe: null, onStudentPath: false });
    expect(compassOnly.goal.kind === "profession" && compassOnly.goal.mapHref).toBeNull();
  });

  it("the section draws the goal's map door only from the model's href", () => {
    const section = readFileSync(join(__dirname, "..", "..", "components/app/career/future-command-section.tsx"), "utf8");
    expect(section).toMatch(/goal\.mapHref \? \(\s*<Link\s+href=\{goal\.mapHref as/);
    expect(section).toContain('data-testid="future-goal-map"');
    expect(section).not.toContain("/dashboard/market-map");
  });

  it("every door opens an existing place and nothing carries a score", () => {
    const fc = buildFutureCommand({ compass: compassOf(), universe, onStudentPath: false });
    for (const a of fc.actions) expect(a.href).toMatch(/^\/(dashboard\?intent=log-work$|jobs\?profession=)/);
    expect(JSON.stringify(fc)).not.toMatch(/score|percent|rank|rating/i);
  });
});
