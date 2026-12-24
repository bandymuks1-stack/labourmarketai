import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  assembleCareerRead,
  buildCareerUniverse,
  careerEvidenceState,
  demandMapHref,
  heldByState,
} from "@/lib/career/career-universe-model";
import { deriveGrowthReading } from "@/lib/journal/growth-reading";
import {
  deriveWorkIntelligence,
  type WorkIntelligence,
  type WorkIntelligenceEntry,
  type WorkIntelligenceSkillRow,
} from "@/lib/journal/work-intelligence";
import { publicDemandRead } from "@/lib/market/public-demand";
import { skillsForProfession } from "@/lib/taxonomy/profession-skills";

/**
 * The Career Universe is read from the ONE work-intelligence model, through
 * the ONE growth reading (`deriveGrowthReading`) — the same reading the Living
 * CV's career-journey horizon and "work in numbers" show. The fixture is the
 * REAL `deriveWorkIntelligence` over a synthetic person's rows.
 */

const TODAY = "2026-12-01";

type Row = { metric_slug: string; value_text: string | null; value_numeric: number | null; unit_slug: string | null };
const hours = (h: number): Row => ({ metric_slug: "quantity", value_text: null, value_numeric: h, unit_slug: "hours" });
const workDate = (iso: string): Row => ({ metric_slug: "work_date", value_text: iso, value_numeric: null, unit_slug: null });

function entry(id: string, day: string, h: number, linked: string[]): WorkIntelligenceEntry {
  return {
    entryId: id,
    createdAt: `${day}T09:00:00.000Z`,
    metrics: [workDate(day), hours(h)].map((m) => ({ ...m, created_at: `${day}T09:00:00.000Z` })),
    engagementContextId: "ctx-a",
    reviewResult: "submitted",
    linkedSkillIds: linked,
  };
}

/**
 * Synthetic person "Darbuotojas Nr. 1": a tiler who also plasters and paints.
 * Work-backed: tiling, grouting, plastering, painting. Declared only (no entry
 * behind them): drywall, floor-screeding, waterproofing, wallpapering.
 */
const SKILLS: WorkIntelligenceSkillRow[] = [
  { skillId: "s-tile", slug: "tiling", verified: false, source: "work_journal" },
  { skillId: "s-grout", slug: "grouting", verified: true, source: null },
  // no journal source on the row, but an entry is linked to it
  { skillId: "s-plaster", slug: "plastering", verified: false, source: null },
  { skillId: "s-paint", slug: "painting", verified: true, source: null },
  { skillId: "s-drywall", slug: "drywall", verified: false, source: null },
  { skillId: "s-screed", slug: "floor-screeding", verified: false, source: null },
  { skillId: "s-wp", slug: "waterproofing", verified: false, source: null },
  { skillId: "s-wall", slug: "wallpapering", verified: false, source: null },
];

const ENTRIES = [
  entry("e-tile", "2026-11-28", 6, ["s-tile"]),
  entry("e-grout", "2026-11-27", 2, ["s-grout"]),
  entry("e-plaster", "2026-11-20", 5, ["s-plaster"]),
  entry("e-paint", "2026-11-18", 4, ["s-paint"]),
];

function model(skills = SKILLS, entries = ENTRIES): WorkIntelligence {
  return deriveWorkIntelligence({ todayIso: TODAY, focus: "all", skills, entries });
}

const tiler = (over: Partial<Parameters<typeof buildCareerUniverse>[0]> = {}) =>
  buildCareerUniverse({ wi: model(), professionSlugs: ["tiler"], demand: null, ...over });

describe("B1 — one reading: the neighbours are the growth reading's, never a second variant", () => {
  it("lists exactly the growth reading's adjacent directions (the Living CV horizon's), in its order", () => {
    const wi = model();
    const growth = deriveGrowthReading(wi, { primaryProfessionSlug: "tiler" });
    const u = buildCareerUniverse({ wi, professionSlugs: ["tiler"], demand: null });
    expect(u.neighbours.map((n) => n.professionSlug)).toEqual(growth.expand.map((d) => d.professionId));
    expect(u.limitation).toBe(growth.limitation);
    expect(u.neighbours.map((n) => n.professionSlug)).toEqual(["painter"]);
  });

  it("a DECLARED-only skill never opens a neighbouring profession", () => {
    const ids = tiler().neighbours.map((n) => n.professionSlug);
    // plastering (worked) + drywall (only declared) would make two shared
    // skills for a drywaller; floor-screeding + waterproofing (both only
    // declared) two for a concrete worker. Neither is backed by two worked skills.
    expect(skillsForProfession("drywaller")).toEqual(expect.arrayContaining(["plastering", "drywall"]));
    expect(skillsForProfession("concrete_worker")).toEqual(expect.arrayContaining(["floor-screeding", "waterproofing"]));
    expect(ids).not.toContain("drywaller");
    expect(ids).not.toContain("concrete_worker");
  });

  it("the same person with the work behind those skills does get the neighbour", () => {
    const wi = model(SKILLS, [...ENTRIES, entry("e-drywall", "2026-11-10", 3, ["s-drywall"])]);
    const growth = deriveGrowthReading(wi, { primaryProfessionSlug: "tiler" });
    const u = buildCareerUniverse({ wi, professionSlugs: ["tiler"], demand: null });
    expect(u.neighbours.map((n) => n.professionSlug)).toContain("drywaller");
    expect(u.neighbours.map((n) => n.professionSlug)).toEqual(growth.expand.map((d) => d.professionId));
  });

  it("never lists the person's own declared professions as a neighbour", () => {
    const u = tiler({ professionSlugs: ["tiler", "painter"] });
    const ids = u.neighbours.map((n) => n.professionSlug);
    expect(ids).not.toContain("tiler");
    expect(ids).not.toContain("painter");
    expect(u.own.map((p) => p.professionSlug)).toEqual(["tiler", "painter"]);
    // nothing left next to them is said as a limitation, never an invented list
    expect(u.limitation).toBe("no_reliable_directions");
  });

  it("potential is the growth reading's own, with its source", () => {
    const wi = model();
    const growth = deriveGrowthReading(wi, { primaryProfessionSlug: "tiler" });
    const u = buildCareerUniverse({ wi, professionSlugs: ["tiler"], demand: null });
    expect(u.counts.potential).toBe(growth.potential?.length);
    expect(u.counts.potential).toBe(1);
    const painter = u.neighbours.find((n) => n.professionSlug === "painter")!;
    // plastering and painting are worked → skim-coating is potential (decision 0023), listed first
    expect(painter.missing[0]).toEqual({ slug: "skim-coating", potentialFrom: ["painting", "plastering"] });
  });

  it("only declared skills make nothing potential and no neighbour", () => {
    const u = buildCareerUniverse({
      wi: model(
        [
          { skillId: "s-plaster", slug: "plastering", verified: false, source: null },
          { skillId: "s-paint", slug: "painting", verified: false, source: null },
        ],
        [],
      ),
      professionSlugs: [],
      demand: null,
    });
    expect(u.counts).toEqual({ confirmed: 0, recorded: 0, declared: 2, potential: 0 });
    expect(u.neighbours).toEqual([]);
    expect(u.limitation).toBe("insufficient_skills");
  });

  it("the model does not compute adjacency or potential itself", () => {
    const src = readFileSync(join(__dirname, "career-universe-model.ts"), "utf8");
    expect(src).toMatch(/deriveGrowthReading\(input\.wi, \{ primaryProfessionSlug: primary \}\)/);
    expect(src).not.toMatch(/computeAdjacentDirections\(|derivePotentialSkills\(/);
  });
});

describe("B2 — evidence states stay apart (decision 0023)", () => {
  it("maps the evidence ladder to plain states; recorded work lifts a declared row to 'recorded', never to 'confirmed'", () => {
    expect(careerEvidenceState("manager_confirmed", false)).toBe("confirmed");
    expect(careerEvidenceState("work_journal", false)).toBe("recorded");
    expect(careerEvidenceState("self_declared", true)).toBe("recorded");
    expect(careerEvidenceState("self_declared", false)).toBe("declared");
  });

  it("counts every state on its own", () => {
    // confirmed: grouting, painting · recorded: tiling, plastering ·
    // declared: drywall, floor-screeding, waterproofing, wallpapering
    expect(tiler().counts).toMatchObject({ confirmed: 2, recorded: 2, declared: 4 });
  });

  it("a profession's held skills are split by state — no figure adds a declared skill to a confirmed one", () => {
    const painter = tiler().neighbours.find((n) => n.professionSlug === "painter")!;
    expect(painter.held).toEqual([
      { slug: "painting", state: "confirmed" },
      { slug: "plastering", state: "recorded" },
      { slug: "wallpapering", state: "declared" },
    ]);
    const split = heldByState(painter);
    expect(split.confirmed.map((s) => s.slug)).toEqual(["painting"]);
    expect(split.recorded.map((s) => s.slug)).toEqual(["plastering"]);
    expect(split.declared.map((s) => s.slug)).toEqual(["wallpapering"]);
    const registry = skillsForProfession("painter");
    expect(painter.registryTotal).toBe(registry.length);
    expect(split.confirmed.length + split.recorded.length + split.declared.length + painter.missingTotal).toBe(registry.length);
    for (const m of painter.missing) expect(registry).toContain(m.slug);
  });

  it("the own profession keeps its declared skills apart too", () => {
    const own = heldByState(tiler().own[0]!);
    expect(own.confirmed.map((s) => s.slug)).toEqual(["grouting"]);
    expect(own.recorded.map((s) => s.slug)).toEqual(["tiling"]);
    expect(own.declared.map((s) => s.slug)).toEqual(["floor-screeding"]);
  });

  it("the surfaces show the state in words and print no merged tally", () => {
    const dir = join(__dirname, "..", "..", "components", "app", "career");
    for (const file of ["career-universe-section.tsx", "future-command-section.tsx"]) {
      const src = readFileSync(join(dir, file), "utf8");
      // each state is a visible label with its own count
      expect(src, file).toMatch(/t\(`count_\$\{state\}`, \{ count: held\[state\]\.length \}\)/);
      // no "held of total" figure, and no state said only to screen readers
      expect(src, file).not.toMatch(/held: [^,}]*\.held\.length/);
      expect(src, file).not.toMatch(/sr-only/);
    }
    const messages = JSON.parse(readFileSync(join(__dirname, "..", "..", "messages", "lt.json"), "utf8")) as {
      careerUniverse: Record<string, string>;
    };
    for (const key of ["have", "registryHeld"]) expect(messages.careerUniverse[key], key).toBeUndefined();
    for (const key of ["count_confirmed", "count_recorded", "count_declared"]) {
      expect(messages.careerUniverse[key], key).toContain("{count}");
    }
  });
});

describe("B3 — a failed read is 'unavailable', never zero", () => {
  it("unreadable skills / entries → unavailable, not a universe of zero skills", () => {
    expect(assembleCareerRead({ wi: null, professionSlugs: ["tiler"], demand: null })).toEqual({ status: "unavailable" });
  });

  it("unreadable professions → unavailable, not 'no direction chosen'", () => {
    expect(assembleCareerRead({ wi: model(), professionSlugs: null, demand: null })).toEqual({ status: "unavailable" });
  });

  it("readable rows → the reading; a person with no skills reads as measured zeros", () => {
    const read = assembleCareerRead({ wi: model([], []), professionSlugs: [], demand: null });
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.universe.counts).toEqual({ confirmed: 0, recorded: 0, declared: 0, potential: 0 });
    expect(read.universe.limitation).toBe("insufficient_skills");
  });

  it("the reader uses only reads that say whether they answered", () => {
    const src = readFileSync(join(__dirname, "career-read.ts"), "utf8");
    expect(src).toMatch(/readWorkerCoreRow\(caller\)/);
    expect(src).toMatch(/readWorkerProfessionRows\(caller, worker\.value\.id\)/);
    expect(src).toMatch(/loadOwnWorkIntelligence\(\)/);
    expect(src).toMatch(/professions\.ok \? declaredCatalogueSlugs\(professions\.value\) : null/);
    // the readers that answer [] / null on a failed read are not used here
    expect(src).not.toMatch(/getWorkerSkillRows|getWorkerProfessionRows|getWorkerCoreRow|buildOwnWorkerContext/);
  });
});

describe("buildCareerUniverse — demand and honesty", () => {
  it("demand: a measured count, a measured zero when the list is exhaustive, null when not read", () => {
    const short = publicDemandRead([{ profession_slug: "painter", active_vacancies: 7 }], 100);
    const u = tiler({ demand: short });
    expect(u.demandRead).toBe(true);
    expect(u.neighbours.find((n) => n.professionSlug === "painter")!.openDemand).toBe(7);
    expect(u.own[0]!.openDemand).toBe(0);

    const none = tiler();
    expect(none.demandRead).toBe(false);
    for (const n of none.neighbours) expect(n.openDemand).toBeNull();

    const full = publicDemandRead([{ profession_slug: "painter", active_vacancies: 7 }], 1);
    expect(tiler({ demand: full }).own[0]!.openDemand).toBeNull();
  });

  it("too few worked skills is said as a limitation, never a made-up list", () => {
    const u = buildCareerUniverse({
      wi: model(SKILLS, [entry("e-tile", "2026-11-28", 6, ["s-tile"])]),
      professionSlugs: ["tiler"],
      demand: null,
    });
    expect(u.limitation).toBe("insufficient_skills");
    expect(u.neighbours).toEqual([]);
  });

  it("is deterministic and carries no score field", () => {
    const a = tiler();
    const b = buildCareerUniverse({
      wi: model([...SKILLS].reverse(), [...ENTRIES].reverse()),
      professionSlugs: ["tiler"],
      demand: null,
    });
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).not.toMatch(/score|percent|rank|rating/i);
  });
});

describe("demandMapHref — the door from a profession to the map (FN-11.3)", () => {
  it("measured demand above zero opens the map's vacancy layer for that profession", () => {
    expect(demandMapHref({ professionSlug: "painter", openDemand: 7 })).toBe(
      "/dashboard/market-map?layer=jobs&profession=painter",
    );
  });

  it("no door for demand that is unknown, zero, or for a profession outside the catalogue", () => {
    expect(demandMapHref({ professionSlug: "painter", openDemand: null })).toBeNull();
    expect(demandMapHref({ professionSlug: "painter", openDemand: 0 })).toBeNull();
    expect(demandMapHref({ professionSlug: "LLM programuotojas", openDemand: 5 })).toBeNull();
  });

  it("the neighbour's door is drawn only from this href, beside its two existing doors", () => {
    const section = readFileSync(
      join(__dirname, "..", "..", "components/app/career/career-universe-section.tsx"),
      "utf8",
    );
    expect(section).toContain("const mapHref = demandMapHref(p);");
    expect(section).toMatch(/\{mapHref \? \(\s*<Link\s+href=\{mapHref as/);
    expect(section).toContain('data-testid="career-neighbour-map"');
    expect(section).toContain('data-testid="career-neighbour-jobs"');
    expect(section).toContain('data-testid="career-neighbour-board"');
    expect(section).not.toContain("/dashboard/market-map");
  });
});
