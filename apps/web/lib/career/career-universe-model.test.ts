import { describe, expect, it } from "vitest";

import { buildCareerUniverse, evidenceState } from "@/lib/career/career-universe-model";
import { publicDemandRead } from "@/lib/market/public-demand";
import { skillsForProfession } from "@/lib/taxonomy/profession-skills";

/** Synthetic person "Darbuotojas Nr. 1": a tiler who also paints a little. */
const TILER = [
  { slug: "tiling", evidence: "work_journal" as const },
  { slug: "grouting", evidence: "manager_confirmed" as const },
  { slug: "floor-screeding", evidence: "self_declared" as const },
  { slug: "flooring", evidence: "self_declared" as const },
  { slug: "painting", evidence: "self_declared" as const },
  { slug: "plastering", evidence: "work_journal" as const },
];

describe("buildCareerUniverse — neighbours from the person's own skills", () => {
  it("maps the evidence ladder to plain states and keeps them apart", () => {
    expect(evidenceState("manager_confirmed")).toBe("confirmed");
    expect(evidenceState("work_journal")).toBe("recorded");
    expect(evidenceState("self_declared")).toBe("declared");
    const u = buildCareerUniverse({ skills: TILER, professionSlugs: ["tiler"], primaryProfessionSlug: "tiler", demand: null });
    expect(u.counts).toMatchObject({ confirmed: 1, recorded: 2, declared: 3 });
  });

  it("never lists the person's own declared professions as a neighbour", () => {
    const u = buildCareerUniverse({
      skills: TILER,
      professionSlugs: ["tiler", "painter"],
      primaryProfessionSlug: "tiler",
      demand: null,
    });
    const ids = u.neighbours.map((n) => n.professionSlug);
    expect(ids).not.toContain("tiler");
    expect(ids).not.toContain("painter");
    expect(u.own.map((p) => p.professionSlug)).toEqual(["tiler", "painter"]);
  });

  it("a neighbour names held skills with their state and missing skills from the canonical map", () => {
    const u = buildCareerUniverse({ skills: TILER, professionSlugs: ["tiler"], primaryProfessionSlug: "tiler", demand: null });
    const painter = u.neighbours.find((n) => n.professionSlug === "painter");
    expect(painter).toBeDefined();
    expect(painter!.held).toEqual([
      { slug: "plastering", state: "recorded" },
      { slug: "painting", state: "declared" },
    ]);
    const registry = skillsForProfession("painter");
    expect(painter!.registryTotal).toBe(registry.length);
    expect(painter!.missingTotal).toBe(registry.length - 2);
    for (const m of painter!.missing) expect(registry).toContain(m.slug);
  });

  it("a missing skill the recorded work points at is POTENTIAL, listed first, with its source", () => {
    const u = buildCareerUniverse({ skills: TILER, professionSlugs: ["tiler"], primaryProfessionSlug: "tiler", demand: null });
    const painter = u.neighbours.find((n) => n.professionSlug === "painter")!;
    // plastering is recorded in work → skim-coating is potential (decision 0023)
    expect(painter.missing[0]).toEqual({ slug: "skim-coating", potentialFrom: ["plastering"] });
    expect(u.counts.potential).toBeGreaterThan(0);
  });

  it("a DECLARED-only skill never makes anything potential", () => {
    const u = buildCareerUniverse({
      skills: [
        { slug: "plastering", evidence: "self_declared" },
        { slug: "painting", evidence: "self_declared" },
      ],
      professionSlugs: [],
      primaryProfessionSlug: null,
      demand: null,
    });
    expect(u.counts.potential).toBe(0);
    for (const n of u.neighbours) for (const m of n.missing) expect(m.potentialFrom).toEqual([]);
  });

  it("demand: a measured count, a measured zero when the list is exhaustive, null when not read", () => {
    const short = publicDemandRead([{ profession_slug: "painter", active_vacancies: 7 }], 100);
    const u = buildCareerUniverse({ skills: TILER, professionSlugs: ["tiler"], primaryProfessionSlug: "tiler", demand: short });
    expect(u.demandRead).toBe(true);
    expect(u.neighbours.find((n) => n.professionSlug === "painter")!.openDemand).toBe(7);
    expect(u.own[0]!.openDemand).toBe(0);

    const none = buildCareerUniverse({ skills: TILER, professionSlugs: ["tiler"], primaryProfessionSlug: "tiler", demand: null });
    expect(none.demandRead).toBe(false);
    for (const n of none.neighbours) expect(n.openDemand).toBeNull();

    const full = publicDemandRead([{ profession_slug: "painter", active_vacancies: 7 }], 1);
    const truncated = buildCareerUniverse({ skills: TILER, professionSlugs: ["tiler"], primaryProfessionSlug: "tiler", demand: full });
    expect(truncated.own[0]!.openDemand).toBeNull();
  });

  it("too few skills is said as a limitation, never a made-up list", () => {
    const u = buildCareerUniverse({
      skills: [{ slug: "tiling", evidence: "work_journal" }],
      professionSlugs: ["tiler"],
      primaryProfessionSlug: "tiler",
      demand: null,
    });
    expect(u.limitation).toBe("insufficient_skills");
    expect(u.neighbours).toEqual([]);
  });

  it("is deterministic and carries no score field", () => {
    const a = buildCareerUniverse({ skills: TILER, professionSlugs: ["tiler"], primaryProfessionSlug: "tiler", demand: null });
    const b = buildCareerUniverse({ skills: [...TILER].reverse(), professionSlugs: ["tiler"], primaryProfessionSlug: "tiler", demand: null });
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).not.toMatch(/score|percent|rank|rating/i);
  });

  it("one state per skill: a repeated row keeps the strongest state", () => {
    const u = buildCareerUniverse({
      skills: [
        { slug: "painting", evidence: "self_declared" },
        { slug: "painting", evidence: "manager_confirmed" },
        { slug: "plastering", evidence: "work_journal" },
      ],
      professionSlugs: [],
      primaryProfessionSlug: null,
      demand: null,
    });
    expect(u.counts).toMatchObject({ confirmed: 1, recorded: 1, declared: 0 });
  });
});
