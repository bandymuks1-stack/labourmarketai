import { describe, expect, it } from "vitest";

import {
  deriveWorkIntelligence,
  type WorkIntelligence,
  type WorkIntelligenceEntry,
} from "@/lib/journal/work-intelligence";
import {
  buildTeamNeedComparison,
  pickedTeams,
  skillEvidenceOf,
  statedNeed,
  type ComparisonMemberInput,
  type NeedForComparison,
} from "./team-need-comparison";

/**
 * TWO TEAMS BESIDE ONE STATED NEED. The model states facts per requirement
 * and per person; it holds no total, no percentage, no winner and no order
 * of "better" (PRODUCT_CONSTITUTION §19). Synthetic people only.
 */

const TODAY = "2026-03-15";

const SKILLS = [
  { skillId: "s-tiling", slug: "tiling", verified: true, source: "manager_confirmed" },
  { skillId: "s-plaster", slug: "plastering", verified: false, source: "work_journal" },
  { skillId: "s-paint", slug: "painting", verified: false, source: null },
  { skillId: "s-weld", slug: "welding", verified: false, source: null },
];

function entry(id: string, day: string, linked: string[]): WorkIntelligenceEntry {
  return {
    entryId: id,
    createdAt: `${day}T12:00:00.000Z`,
    originalText: id,
    metrics: [
      { metric_slug: "work_date", value_text: day, value_numeric: null, unit_slug: null },
      { metric_slug: "quantity", value_text: null, value_numeric: 8, unit_slug: "hours", source: "worker_input" },
    ],
    engagementContextId: "ctx-a1",
    reviewResult: "submitted",
    linkedSkillIds: linked,
  };
}

function reading(skillSlugs: readonly string[], entries: WorkIntelligenceEntry[] = []): WorkIntelligence {
  return deriveWorkIntelligence({
    todayIso: TODAY,
    entries,
    skills: SKILLS.filter((s) => skillSlugs.includes(s.slug)),
    coverage: { entriesRead: entries.length, truncated: false },
    organizationRecords: null,
  });
}

const person = (n: number, wi: WorkIntelligence | null, workerId: string | null = `w${n}`): ComparisonMemberInput => ({
  profileId: `p${n}`,
  workerId,
  name: `Darbuotojas Nr. ${n}`,
  wi,
});

const NEED: NeedForComparison = {
  id: "need-1",
  title: "Plytelių klojimas",
  skillSlugs: ["welding", "tiling", "painting"],
  startIso: "2026-04-06",
  endIso: "2026-04-17",
};

const team = (teamId: string, members: readonly ComparisonMemberInput[], outsideOrganization = 0) => ({
  teamId,
  name: `Komanda ${teamId}`,
  members,
  outsideOrganization,
});

const OK_ABSENCES = { status: "ok", unavailability: [] } as const;
const OK_COMMITMENTS = { status: "ok", commitments: [], undatedProjects: [] } as const;

function compare(over: Partial<Parameters<typeof buildTeamNeedComparison>[0]> = {}) {
  return buildTeamNeedComparison({
    need: NEED,
    teams: [
      team("b", [person(3, reading(["tiling"])), person(4, reading(["painting"], [entry("e", "2026-02-10", ["s-paint"])]))]),
      team("a", [person(1, reading(["painting", "tiling"])), person(2, null)]),
    ],
    viewerProfileId: "viewer",
    absences: OK_ABSENCES,
    commitments: OK_COMMITMENTS,
    ...over,
  });
}

describe("statedNeed — only a need whose author stated the requirements", () => {
  const base = { id: "n", title: " Plytelių klojimas ", skillSlugs: ["tiling", "tiling", " painting ", ""], startIso: "2026-04-06", endIso: "2026-04-17" };

  it("keeps the need's own order, each skill once", () => {
    expect(statedNeed({ ...base, source: "human_structured" })).toEqual({
      id: "n",
      title: "Plytelių klojimas",
      skillSlugs: ["tiling", "painting"],
      startIso: "2026-04-06",
      endIso: "2026-04-17",
    });
    expect(statedNeed({ ...base, source: "esco_mapped" })?.skillSlugs).toEqual(["tiling", "painting"]);
  });

  it.each(["recognized_from_text", "profession_expanded", null, ""])("a requirement set from %s is not a stated one", (source) => {
    expect(statedNeed({ ...base, source })).toBeNull();
  });

  it("a need with no requirement is not offered; an end before the start states no end", () => {
    expect(statedNeed({ ...base, skillSlugs: [], source: "human_structured" })).toBeNull();
    expect(statedNeed({ ...base, source: "human_structured", endIso: "2026-04-01" })?.endIso).toBeNull();
    expect(statedNeed({ ...base, source: "human_structured", startIso: null })).toMatchObject({ startIso: null, endIso: null });
  });
});

describe("pickedTeams — two different teams this organization's screen offers", () => {
  const offered = [{ teamId: "a" }, { teamId: "b" }, { teamId: "c" }];

  it("keeps the order the manager picked", () => {
    expect(pickedTeams(offered, "b", "a")).toEqual(["b", "a"]);
    expect(pickedTeams(offered, "a", "b")).toEqual(["a", "b"]);
  });

  it("one team, the same team twice, or another organization's team is no comparison", () => {
    expect(pickedTeams(offered, "a", null)).toBeNull();
    expect(pickedTeams(offered, "a", "a")).toBeNull();
    expect(pickedTeams(offered, "a", "team-of-organization-b")).toBeNull();
    expect(pickedTeams([{ teamId: "a" }], "a", "b")).toBeNull();
  });
});

describe("buildTeamNeedComparison — the need's rows, the picked teams, facts only", () => {
  it("rows are the need's requirements in the need's order; teams stay in the order picked", () => {
    const c = compare();
    expect(c.requirements.map((r) => r.slug)).toEqual(["welding", "tiling", "painting"]);
    expect(c.teams.map((t) => t.teamId)).toEqual(["b", "a"]);
    for (const r of c.requirements) expect(r.cells).toHaveLength(2);
    // The other order is the other order: nothing sorts the teams.
    const swapped = compare({ teams: [...compare().teams].reverse().map((t) => team(t.teamId, [])) });
    expect(swapped.teams.map((t) => t.teamId)).toEqual(["a", "b"]);
  });

  it("names who has each required skill and the evidence state of each, in the team's own order", () => {
    const [welding, tiling, painting] = compare().requirements;
    // Nobody holds welding: an empty cell, and the unread person is said so.
    expect(welding?.cells).toEqual([
      { holders: [], unread: 0 },
      { holders: [], unread: 1 },
    ]);
    expect(tiling?.cells[0]?.holders).toEqual([{ profileId: "p3", workerId: "w3", name: "Darbuotojas Nr. 3", evidence: "manager_confirmed" }]);
    expect(tiling?.cells[1]?.holders.map((h) => [h.name, h.evidence])).toEqual([["Darbuotojas Nr. 1", "manager_confirmed"]]);
    // Declared with linked journal work is "recorded"; declared alone stays declared.
    expect(painting?.cells[0]?.holders.map((h) => [h.name, h.evidence])).toEqual([["Darbuotojas Nr. 4", "work_journal"]]);
    expect(painting?.cells[1]?.holders.map((h) => [h.name, h.evidence])).toEqual([["Darbuotojas Nr. 1", "self_declared"]]);
  });

  it("keeps the three evidence states apart", () => {
    expect(skillEvidenceOf({ tier: "manager_confirmed", entries: 0 })).toBe("manager_confirmed");
    expect(skillEvidenceOf({ tier: "manager_confirmed", entries: 9 })).toBe("manager_confirmed");
    expect(skillEvidenceOf({ tier: "work_journal", entries: 0 })).toBe("work_journal");
    expect(skillEvidenceOf({ tier: "self_declared", entries: 2 })).toBe("work_journal");
    expect(skillEvidenceOf({ tier: "self_declared", entries: 0 })).toBe("self_declared");
  });

  it("a person whose reading failed is 'unread' in every row, never 'does not have it'", () => {
    const c = compare();
    for (const r of c.requirements) expect(r.cells[1]?.unread).toBe(1);
    expect(JSON.stringify(c.requirements)).not.toContain("Darbuotojas Nr. 2");
    // The person is still listed in the team, with availability of their own.
    expect(c.teams[1]?.members.map((m) => m.name)).toContain("Darbuotojas Nr. 2");
  });

  it("holds no total, count for a team, percentage, winner or ordering field", () => {
    const keys = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) {
          keys.add(k);
          walk(x);
        }
      }
    };
    walk(compare());
    expect([...keys].sort()).toEqual([
      "availability", "cells", "endIso", "evidence", "holders", "id", "members", "name", "need", "outsideOrganization",
      "profileId", "requirements", "skillSlugs", "slug", "startIso", "state", "teamId", "teams", "title", "unread", "workerId",
    ]);
    for (const k of keys) expect(k).not.toMatch(/score|rank|rating|percent|share|total|sum|count|winner|best|better|fit|match|coverage|order|position/i);
  });
});

describe("availability on the need's dates", () => {
  const members = [person(1, reading([])), person(2, reading([])), person(3, reading([])), person(4, reading([]), null)];
  const availabilityOf = (over: Partial<Parameters<typeof buildTeamNeedComparison>[0]>) =>
    buildTeamNeedComparison({
      need: NEED,
      teams: [team("a", members), team("b", [])],
      viewerProfileId: "viewer",
      absences: OK_ABSENCES,
      commitments: OK_COMMITMENTS,
      ...over,
    }).teams[0]!.members.map((m) => m.availability);

  it("both reads answered and hold nothing: 'nothing recorded' (not 'free'); no worker row: unknown", () => {
    expect(availabilityOf({})).toEqual([
      { state: "nothing_recorded" },
      { state: "nothing_recorded" },
      { state: "nothing_recorded" },
      { state: "unknown" },
    ]);
  });

  it("approved leave and dated work that overlap the dates are stated with their own dates; leave comes first", () => {
    const result = availabilityOf({
      absences: {
        status: "ok",
        unavailability: [
          { workerId: "w1", item: { startDate: "2026-04-17", endDate: "2026-04-20" } }, // touches the last day
          { workerId: "w2", item: { startDate: "2026-03-01", endDate: "2026-04-05" } }, // ends the day before
        ],
      },
      commitments: {
        status: "ok",
        commitments: [
          { workerId: "w1", startDate: "2026-04-01", endDate: "2026-04-30" },
          { workerId: "w2", startDate: "2026-04-10", endDate: null },
          { workerId: "w2", startDate: "2026-05-01", endDate: "2026-05-30" }, // after the need
        ],
        undatedProjects: [{ workerId: "w3" }],
      },
    });
    expect(result[0]).toEqual({ state: "away", from: "2026-04-17", to: "2026-04-20" });
    expect(result[1]).toEqual({ state: "committed", from: "2026-04-10", to: null });
    expect(result[2]).toEqual({ state: "committed_undated" });
  });

  it.each([
    ["the leave read failed", { absences: { status: "error" } as const }],
    ["the leave read was not made", { absences: null }],
    ["the leave read stopped at its ceiling", { absences: { status: "ok", unavailability: [], mayBeCut: true } as const }],
    ["the commitments read failed", { commitments: { status: "unavailable" } as const }],
    ["the commitments read was not made", { commitments: null }],
  ])("%s: unknown, never 'nothing recorded'", (_label, over) => {
    expect(availabilityOf(over).slice(0, 3)).toEqual([{ state: "unknown" }, { state: "unknown" }, { state: "unknown" }]);
  });

  it("the viewer's own leave is not in the employer read, so the viewer's own row is unknown", () => {
    expect(availabilityOf({ viewerProfileId: "p2" })[1]).toEqual({ state: "unknown" });
  });

  it("a need that states no dates asks nothing about availability", () => {
    expect(availabilityOf({ need: { ...NEED, startIso: null, endIso: null } })).toEqual([null, null, null, null]);
  });

  it("a need with a start and no end is asked for that first day", () => {
    const result = availabilityOf({
      need: { ...NEED, endIso: null },
      absences: {
        status: "ok",
        unavailability: [
          { workerId: "w1", item: { startDate: "2026-04-06", endDate: "2026-04-06" } },
          { workerId: "w2", item: { startDate: "2026-04-07", endDate: "2026-04-09" } },
        ],
      },
    });
    expect(result[0]).toEqual({ state: "away", from: "2026-04-06", to: "2026-04-06" });
    expect(result[1]).toEqual({ state: "nothing_recorded" });
  });
});
