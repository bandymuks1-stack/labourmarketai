import { describe, expect, it } from "vitest";

import {
  deriveWorkIntelligence,
  type WorkIntelligence,
  type WorkIntelligenceEntry,
} from "@/lib/journal/work-intelligence";
import {
  reserveCapacity,
  type HeldTime,
  type ReservationSource,
  type ReservationVerdict,
} from "@/lib/workforce/commitment-reservation";
import {
  OPEN_ENDED_DAY,
  availabilityOfVerdict,
  buildTeamNeedComparison,
  needWindow,
  pickedTeams,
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
  outsideCatalogue: 0,
};

const team = (
  teamId: string,
  members: readonly ComparisonMemberInput[],
  outsideOrganization = 0,
  rosterPeople = members.length,
) => ({
  teamId,
  name: `Komanda ${teamId}`,
  members,
  rosterPeople,
  outsideOrganization,
});

/**
 * Verdicts as the reader hands them over: THE one reservation rule
 * (`reserveCapacity`) over the need's own window, per worker id. Nothing in
 * this file restates the overlap.
 */
function verdicts(
  need: NeedForComparison,
  held: Readonly<Record<string, readonly HeldTime[]>> = {},
  unreadableSources: readonly ReservationSource[] = [],
  workerIds: readonly string[] = ["w1", "w2", "w3", "w4"],
): Map<string, ReservationVerdict> {
  const window = needWindow(need);
  if (!window) return new Map();
  return new Map(workerIds.map((id) => [id, reserveCapacity({ window, held: held[id] ?? [], unreadableSources })]));
}
const leave = (id: string, startDate: string, endDate: string): HeldTime => ({ source: "absence", sourceId: id, label: null, startDate, endDate });
const work = (id: string, startDate: string | null, endDate: string | null, source: ReservationSource = "project"): HeldTime => ({
  source,
  sourceId: id,
  label: null,
  startDate,
  endDate,
});

function compare(over: Partial<Parameters<typeof buildTeamNeedComparison>[0]> = {}) {
  return buildTeamNeedComparison({
    need: NEED,
    teams: [
      team("b", [person(3, reading(["tiling"])), person(4, reading(["painting"], [entry("e", "2026-02-10", ["s-paint"])]))]),
      team("a", [person(1, reading(["painting", "tiling"])), person(2, null)]),
    ],
    verdicts: verdicts(NEED),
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
      outsideCatalogue: 0,
    });
    expect(statedNeed({ ...base, source: "esco_mapped" })?.skillSlugs).toEqual(["tiling", "painting"]);
  });

  it("requirements the catalogue does not hold are counted on the need, never dropped", () => {
    expect(statedNeed({ ...base, source: "esco_mapped", outsideCatalogue: 2 })?.outsideCatalogue).toBe(2);
    expect(statedNeed({ ...base, source: "esco_mapped", outsideCatalogue: -1 })?.outsideCatalogue).toBe(0);
    // Counted on the need the comparison carries.
    expect(compare({ need: { ...NEED, outsideCatalogue: 3 } }).need.outsideCatalogue).toBe(3);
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

  it("keeps the three evidence states apart, by the one tier rule", () => {
    const states = (wi: WorkIntelligence, slug: string) =>
      buildTeamNeedComparison({
        need: { ...NEED, skillSlugs: [slug] },
        teams: [team("a", [person(1, wi)]), team("b", [])],
        verdicts: null,
      }).requirements[0]!.cells[0]!.holders.map((h) => h.evidence);
    // Confirmed stays confirmed with or without linked work.
    expect(states(reading(["tiling"]), "tiling")).toEqual(["manager_confirmed"]);
    expect(states(reading(["tiling"], [entry("e", "2026-02-10", ["s-tiling"])]), "tiling")).toEqual(["manager_confirmed"]);
    // The stored journal tier, and a declared skill the person's own entries are linked to.
    expect(states(reading(["plastering"]), "plastering")).toEqual(["work_journal"]);
    expect(states(reading(["painting"], [entry("e", "2026-02-10", ["s-paint"])]), "painting")).toEqual(["work_journal"]);
    // Declared alone is never raised.
    expect(states(reading(["painting"]), "painting")).toEqual(["self_declared"]);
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
      "availability", "bound", "cells", "endIso", "evidence", "holders", "id", "members", "name", "need", "outsideCatalogue",
      "outsideOrganization", "people", "profileId", "requirements", "shown", "skillSlugs", "slug", "startIso", "state", "teamId",
      "teams", "title", "unread", "workerId",
    ]);
    for (const k of keys) expect(k).not.toMatch(/score|rank|rating|percent|share|total|sum|count|winner|best|better|fit|match|coverage|order|position/i);
  });
});

describe("a team past the bound says so", () => {
  it("states how many of the team's people are shown; the rest are neither read nor judged", () => {
    const c = buildTeamNeedComparison({
      need: NEED,
      teams: [team("a", [person(1, reading(["tiling"])), person(2, reading([]))], 0, 64), team("b", [person(3, reading([]))])],
      verdicts: verdicts(NEED),
    });
    expect(c.teams.map((t) => t.bound)).toEqual([
      { shown: 2, people: 64 },
      { shown: 1, people: 1 },
    ]);
    expect(c.teams[0]?.members).toHaveLength(2);
  });
});

describe("availability on the need's dates — the reservation rule's verdict, named", () => {
  const members = [person(1, reading([])), person(2, reading([])), person(3, reading([])), person(4, reading([]), null)];
  const availabilityOf = (over: Partial<Parameters<typeof buildTeamNeedComparison>[0]>) =>
    buildTeamNeedComparison({
      need: NEED,
      teams: [team("a", members), team("b", [])],
      verdicts: verdicts(NEED),
      ...over,
    }).teams[0]!.members.map((m) => m.availability);

  it("every source answered and holds nothing: 'nothing recorded' (not 'free'); no worker row: unknown", () => {
    expect(availabilityOf({})).toEqual([
      { state: "nothing_recorded" },
      { state: "nothing_recorded" },
      { state: "nothing_recorded" },
      { state: "unknown" },
    ]);
  });

  it("approved leave and dated work that overlap the dates are stated with their own dates; leave comes first", () => {
    const result = availabilityOf({
      verdicts: verdicts(NEED, {
        // Leave touches the need's last day; the work covers all of it.
        w1: [work("pr-1", "2026-04-01", "2026-04-30"), leave("ab-1", "2026-04-17", "2026-04-20")],
        // Leave ends the day before; one booking inside, one plan after the need.
        w2: [leave("ab-2", "2026-03-01", "2026-04-05"), work("bk-1", "2026-04-10", null, "booking"), work("pl-1", "2026-05-01", "2026-05-30", "plan")],
        // An assignment nobody dated.
        w3: [work("pr-2", null, null)],
      }),
    });
    expect(result[0]).toEqual({ state: "away", from: "2026-04-17", to: "2026-04-20" });
    expect(result[1]).toEqual({ state: "committed", from: "2026-04-10", to: null });
    expect(result[2]).toEqual({ state: "committed_undated" });
  });

  it.each([
    ["the leave read did not answer, or stopped at its ceiling", { verdicts: verdicts(NEED, {}, ["absence"]) }],
    ["the commitments read did not answer", { verdicts: verdicts(NEED, {}, ["project", "booking", "trip", "plan"]) }],
    ["the check failed or was not made", { verdicts: null }],
    ["the check holds no verdict for these people", { verdicts: new Map<string, ReservationVerdict>() }],
  ])("%s: unknown, never 'nothing recorded'", (_label, over) => {
    expect(availabilityOf(over).slice(0, 3)).toEqual([{ state: "unknown" }, { state: "unknown" }, { state: "unknown" }]);
  });

  it("a collision found by an incomplete read still stands; only 'nothing' needs every source", () => {
    const result = availabilityOf({ verdicts: verdicts(NEED, { w1: [leave("ab-1", "2026-04-08", "2026-04-09")] }, ["absence"]) });
    expect(result[0]).toEqual({ state: "away", from: "2026-04-08", to: "2026-04-09" });
    expect(result[1]).toEqual({ state: "unknown" });
  });

  it("a person shown but never asked about is unknown, never 'nothing recorded'", () => {
    // Only w1 was in the check: the others have no verdict.
    const result = availabilityOf({ verdicts: verdicts(NEED, {}, [], ["w1"]) });
    expect(result).toEqual([{ state: "nothing_recorded" }, { state: "unknown" }, { state: "unknown" }, { state: "unknown" }]);
  });

  it("names a verdict without restating the rule", () => {
    expect(availabilityOfVerdict(undefined)).toEqual({ state: "unknown" });
    expect(availabilityOfVerdict(null)).toEqual({ state: "unknown" });
    expect(availabilityOfVerdict({ state: "clear", collisions: [], gaps: [] })).toEqual({ state: "nothing_recorded" });
    expect(availabilityOfVerdict({ state: "unknown", collisions: [], gaps: [{ reason: "undated_window" }] })).toEqual({ state: "unknown" });
  });

  it("a need that states no dates asks nothing about availability", () => {
    const undated = { ...NEED, startIso: null, endIso: null };
    expect(needWindow(undated)).toBeNull();
    expect(availabilityOf({ need: undated, verdicts: null })).toEqual([null, null, null, null]);
  });

  it("a need that has begun is asked from today; one that is over, or seen on an unknown day, keeps its days", () => {
    // Before its first day, and on it: the need's own days.
    expect(needWindow(NEED, "2026-03-15")).toEqual({ startDate: "2026-04-06", endDate: "2026-04-17" });
    expect(needWindow(NEED, "2026-04-06")).toEqual({ startDate: "2026-04-06", endDate: "2026-04-17" });
    // Inside it, and on its last day: from today.
    expect(needWindow(NEED, "2026-04-13")).toEqual({ startDate: "2026-04-13", endDate: "2026-04-17" });
    expect(needWindow(NEED, "2026-04-17")).toEqual({ startDate: "2026-04-17", endDate: "2026-04-17" });
    // Open-ended and begun long ago: from today, still with no last day.
    expect(needWindow({ startIso: "2026-01-05", endIso: null }, "2026-04-13")).toEqual({
      startDate: "2026-04-13",
      endDate: OPEN_ENDED_DAY,
    });
    // Its last day has passed: the stated days, never an inverted window.
    expect(needWindow(NEED, "2026-05-02")).toEqual({ startDate: "2026-04-06", endDate: "2026-04-17" });
    // Today not known: nothing is narrowed.
    expect(needWindow(NEED, null)).toEqual(needWindow(NEED));
    expect(needWindow({ startIso: null, endIso: null }, "2026-04-13")).toBeNull();

    // The rule then reads leave that ended before today as nothing held.
    const begun = needWindow(NEED, "2026-04-13");
    const finishedLeave = [{ source: "absence" as const, sourceId: "ab-1", label: null, startDate: "2026-04-06", endDate: "2026-04-08" }];
    expect(availabilityOfVerdict(reserveCapacity({ window: begun!, held: finishedLeave }))).toEqual({ state: "nothing_recorded" });
    expect(availabilityOfVerdict(reserveCapacity({ window: needWindow(NEED)!, held: finishedLeave }))).toEqual({
      state: "away",
      from: "2026-04-06",
      to: "2026-04-08",
    });
  });

  it("a need with a start and no end is open-ended: what is held AFTER its first day is inside it", () => {
    const open = { ...NEED, endIso: null };
    expect(needWindow(open)).toEqual({ startDate: "2026-04-06", endDate: OPEN_ENDED_DAY });
    expect(needWindow(NEED)).toEqual({ startDate: "2026-04-06", endDate: "2026-04-17" });
    const result = availabilityOf({
      need: open,
      verdicts: verdicts(open, {
        w1: [leave("ab-1", "2026-04-06", "2026-04-06")],
        // From the second day on: a one-day window would have called this person free.
        w2: [leave("ab-2", "2026-04-07", "2026-04-09")],
        // Over before the need begins.
        w3: [work("pr-3", "2026-03-01", "2026-04-05")],
      }),
    });
    expect(result[0]).toEqual({ state: "away", from: "2026-04-06", to: "2026-04-06" });
    expect(result[1]).toEqual({ state: "away", from: "2026-04-07", to: "2026-04-09" });
    expect(result[2]).toEqual({ state: "nothing_recorded" });
  });
});
