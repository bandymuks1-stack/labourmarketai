import { describe, expect, it } from "vitest";

import {
  deriveWorkIntelligence,
  type WorkIntelligence,
  type WorkIntelligenceEntry,
} from "@/lib/journal/work-intelligence";
import { countShiftDays, type ShiftPattern } from "@/lib/planning/shift-pattern";
import { dayHoursOf, planFactsOf } from "@/lib/projects/team-view-model";
import {
  buildTeamPeriodWork,
  plannedInWindow,
  resolveTeamWorkScope,
  teamScopeOptions,
  TEAM_PERIOD_MAX,
  type TeamPeriodMemberInput,
  type TeamScopePerson,
} from "./team-work-summary";

/**
 * "KOMANDOS DARBAS" — the work of a team over a chosen period is N × the ONE
 * reader, reshaped. Every model here is built by `deriveWorkIntelligence`
 * (what the reader hands back), with synthetic people only.
 *
 * TENANT ISOLATION IS THE FIRST TEST: a person who works for organization A
 * and organization B has entries of both in one reading (RLS decides rows);
 * standing in A, only the entries recorded under A's engagements count, only
 * A's plans count, and only teams with a member on A's roster are offered.
 */

const TODAY = "2026-03-15";
const WINDOW = { startIso: "2026-02-01", endIso: "2026-02-28" } as const;
const ORG_A = "org-a";
const ORG_B = "org-b";
/** Engagements of organization A. Organization B's are never in this set. */
const A_CONTEXTS: ReadonlySet<string> = new Set(["ctx-a1", "ctx-a2", "ctx-a3"]);

const SKILLS = [
  { skillId: "s-tiling", slug: "tiling", verified: true, source: "manager_confirmed" },
  { skillId: "s-plaster", slug: "plastering", verified: false, source: "work_journal" },
  { skillId: "s-paint", slug: "painting", verified: false, source: null },
];

function entry(
  id: string,
  day: string,
  hours: number,
  context: string | null,
  linked: string[] = [],
  approved = false,
): WorkIntelligenceEntry {
  return {
    entryId: id,
    createdAt: `${day}T12:00:00.000Z`,
    originalText: id,
    metrics: [
      { metric_slug: "work_date", value_text: day, value_numeric: null, unit_slug: null },
      { metric_slug: "quantity", value_text: null, value_numeric: hours, unit_slug: "hours", source: "worker_input" },
    ],
    engagementContextId: context,
    reviewResult: approved ? "approved" : "submitted",
    linkedSkillIds: linked,
  };
}

function reading(
  entries: WorkIntelligenceEntry[],
  options: { truncated?: boolean; window?: { startIso: string; endIso: string } } = {},
): WorkIntelligence {
  return deriveWorkIntelligence({
    todayIso: TODAY,
    focusRange: options.window ?? WINDOW,
    entries,
    skills: SKILLS,
    coverage: { entriesRead: entries.length, truncated: options.truncated ?? false },
    organizationRecords: null,
  });
}

type PlanRow = {
  organizationId: string;
  workerId: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  status: string;
  recurrence: ShiftPattern | null;
};

const person = (n: number, wi: WorkIntelligence | null, workerId: string | null = `w${n}`): TeamPeriodMemberInput => ({
  profileId: `p${n}`,
  workerId,
  name: `Darbuotojas Nr. ${n}`,
  wi,
});

function build(
  members: readonly TeamPeriodMemberInput[],
  over: Partial<Parameters<typeof buildTeamPeriodWork>[0]> = {},
) {
  return buildTeamPeriodWork({
    window: WINDOW,
    members,
    scopeTotal: members.length,
    rosterCapped: false,
    outsideOrganization: 0,
    organizationContextIds: A_CONTEXTS,
    contextsCut: false,
    plan: { applied: true, entries: [] },
    organizationId: ORG_A,
    ...over,
  });
}

describe("tenant isolation: standing in organization A", () => {
  it("counts only the hours recorded under A's engagements, never B's or personal ones", () => {
    const work = build([
      person(1, reading([
        entry("a", "2026-02-10", 8, "ctx-a1", ["s-tiling"]),
        entry("b", "2026-02-11", 5, "ctx-b1", ["s-plaster"]), // organization B
        entry("c", "2026-02-12", 3, null, ["s-paint"]), // personal
      ])),
    ]);
    expect(work.members[0]?.work).toEqual({ state: "recorded", hours: 8, confirmedHours: 0, entries: 1, atLeast: false });
    expect(work.recorded).toEqual({ hours: 8, confirmedHours: 0, entries: 1, people: 1, untimedPeople: 0, atLeast: false });
    // B's and the personal work evidence no skill on A's screen.
    expect(work.skills).toEqual([{ slug: "tiling", people: 1 }]);
  });

  it("a person whose entries are all for B has no entries in A: not B's hours, not zero hours", () => {
    const work = build([person(1, reading([entry("b", "2026-02-11", 5, "ctx-b1", ["s-plaster"])]))]);
    expect(work.members[0]?.work).toEqual({ state: "no_entries" });
    expect(work.recorded).toBeNull();
    expect(work.noEntries).toBe(1);
    expect(work.skills).toEqual([]);
  });

  it("counts only A's own live plans", () => {
    const weekdays = { kind: "weekly", days: [1, 2, 3, 4, 5] } as const;
    const plan = (organizationId: string, status: string): PlanRow => ({
      organizationId,
      workerId: "w1",
      startDate: "2026-02-02",
      endDate: "2026-02-06",
      startTime: "08:00",
      endTime: "16:00",
      status,
      recurrence: weekdays,
    });
    const work = build([person(1, reading([entry("a", "2026-02-03", 8, "ctx-a1")]))], {
      plan: { applied: true, entries: [plan(ORG_B, "planned"), plan(ORG_A, "cancelled")] },
    });
    expect(work.members[0]?.planned).toBeNull();
    expect(work.plan).toEqual({ state: "none" });
    const own = build([person(1, reading([entry("a", "2026-02-03", 8, "ctx-a1")]))], {
      plan: { applied: true, entries: [plan(ORG_B, "planned"), plan(ORG_A, "planned")] },
    });
    expect(own.members[0]?.planned).toEqual({ hours: 40, days: 5, daysWithoutHours: 0 });
  });

  it("offers only teams with a member on A's roster; another organization's team id names nothing", () => {
    const rosterA: TeamScopePerson[] = [
      { profileId: "p1", workerId: "w1", name: "Darbuotojas Nr. 1" },
      { profileId: "p2", workerId: "w2", name: "Darbuotojas Nr. 2" },
      { profileId: "p3", workerId: null, name: "Darbuotojas Nr. 3" },
    ];
    const teams = [
      { id: "team-a", name: "Komanda A", members: [{ profileId: "p2" }, { profileId: "p1" }, { profileId: "p9" }] },
      { id: "team-b", name: "Komanda B", members: [{ profileId: "p7" }, { profileId: "p8" }] }, // B's people only
    ];
    expect(teamScopeOptions(rosterA, teams)).toEqual([{ teamId: "team-a", name: "Komanda A", people: 2 }]);

    const b = resolveTeamWorkScope(rosterA, teams, "team-b");
    expect(b).toEqual({ kind: "organization", teamId: null, teamName: null, people: rosterA, outsideOrganization: 0 });
    expect(JSON.stringify(b)).not.toContain("Komanda B");
    expect(resolveTeamWorkScope(rosterA, teams, "no-such-team").kind).toBe("organization");
    expect(resolveTeamWorkScope(rosterA, teams, null).kind).toBe("organization");

    const a = resolveTeamWorkScope(rosterA, teams, "team-a");
    expect(a.kind).toBe("team");
    // A's roster people only, each once; the member off the roster is counted, not named.
    expect(a.people.map((p) => p.profileId)).toEqual(["p1", "p2"]);
    expect(a.outsideOrganization).toBe(1);
    expect(JSON.stringify(a)).not.toContain("p9");
  });

  it("without A's engagement list nothing is known: nobody reads as zero or as 'no entries'", () => {
    const work = build([person(1, reading([entry("a", "2026-02-10", 8, "ctx-a1")]))], { organizationContextIds: null });
    expect(work.members[0]?.work).toEqual({ state: "unknown", reason: "read_failed" });
    expect(work.recorded).toBeNull();
    expect(work.unknown).toBe(1);
    expect(work.noEntries).toBe(0);
  });
});

describe("the period", () => {
  it("includes the first and the last day, and nothing outside them", () => {
    const work = build([
      person(1, reading([
        entry("before", "2026-01-31", 7, "ctx-a1"),
        entry("first", "2026-02-01", 4, "ctx-a1"),
        entry("last", "2026-02-28", 2, "ctx-a1"),
        entry("after", "2026-03-01", 9, "ctx-a1"),
      ])),
    ]);
    expect(work.window).toEqual(WINDOW);
    expect(work.recorded).toMatchObject({ hours: 6, entries: 2 });
  });

  it("a reading made for another window is never shown as this one", () => {
    const other = reading([entry("a", "2026-01-10", 8, "ctx-a1")], { window: { startIso: "2026-01-01", endIso: "2026-01-31" } });
    const work = build([person(1, other)]);
    expect(work.members[0]?.work).toEqual({ state: "unknown", reason: "read_failed" });
    expect(work.recorded).toBeNull();
  });
});

describe("every hour once, confirmed kept apart", () => {
  it("an entry linked to two skills is its hours once, and one person behind each skill", () => {
    const work = build([person(1, reading([entry("a", "2026-02-10", 8, "ctx-a1", ["s-tiling", "s-plaster"])]))]);
    expect(work.recorded?.hours).toBe(8);
    expect(work.skills).toEqual([
      { slug: "plastering", people: 1 },
      { slug: "tiling", people: 1 },
    ]);
  });

  it("confirmed hours are a part of the recorded hours, stated beside them and never added", () => {
    const work = build([
      person(1, reading([entry("a", "2026-02-10", 8, "ctx-a1", [], true), entry("b", "2026-02-11", 6, "ctx-a1")])),
      person(2, reading([entry("c", "2026-02-12", 4, "ctx-a2", [], true)])),
    ]);
    expect(work.recorded).toEqual({ hours: 18, confirmedHours: 12, entries: 3, people: 2, untimedPeople: 0, atLeast: false });
    expect(work.members.map((m) => (m.work.state === "recorded" ? [m.work.hours, m.work.confirmedHours] : null))).toEqual([
      [14, 8],
      [4, 4],
    ]);
  });

  it("a skill is counted by the people whose work in this organization evidenced it", () => {
    const work = build([
      person(1, reading([entry("a", "2026-02-10", 8, "ctx-a1", ["s-tiling"])])),
      person(2, reading([entry("b", "2026-02-11", 8, "ctx-a2", ["s-tiling"]), entry("c", "2026-02-12", 2, "ctx-a2", ["s-paint"])])),
      person(3, reading([entry("d", "2026-02-12", 5, "ctx-b1", ["s-plaster"])])), // B only
    ]);
    expect(work.skills).toEqual([
      { slug: "tiling", people: 2 },
      { slug: "painting", people: 1 },
    ]);
    // A declared skill with no linked work in the window is not "covered".
    expect(work.skills.some((s) => s.slug === "plastering")).toBe(false);
    expect(work.skillsAtLeast).toBe(false);
  });
});

describe("no entries is not zero, and unknown is neither", () => {
  it("keeps the three states apart and out of each other's counts", () => {
    const work = build([
      person(1, reading([entry("a", "2026-02-10", 8, "ctx-a1")])),
      person(2, reading([])), // read whole, nothing there
      person(3, null), // the read failed
      person(4, reading([entry("x", "2026-02-10", 8, "ctx-a3")]), null), // no worker row readable
    ]);
    expect(work.members.map((m) => m.work.state)).toEqual(["recorded", "no_entries", "unknown", "unknown"]);
    expect(work.recorded).toEqual({ hours: 8, confirmedHours: 0, entries: 1, people: 1, untimedPeople: 0, atLeast: false });
    expect(work.noEntries).toBe(1);
    expect(work.unknown).toBe(2);
    // No member row carries a zero that stands for "no entries" or "unknown".
    for (const m of work.members) if (m.work.state !== "recorded") expect(m.work).not.toHaveProperty("hours");
  });

  it("a team where nobody has entries has no recorded total at all", () => {
    const work = build([person(1, reading([])), person(2, reading([]))]);
    expect(work.recorded).toBeNull();
    expect(work.noEntries).toBe(2);
  });

  it("a read that stopped at its ceiling is 'at least' with entries and unknown without", () => {
    const work = build([
      person(1, reading([entry("a", "2026-02-10", 8, "ctx-a1", ["s-tiling"])], { truncated: true })),
      person(2, reading([], { truncated: true })),
    ]);
    expect(work.members[0]?.work).toEqual({ state: "recorded", hours: 8, confirmedHours: 0, entries: 1, atLeast: true });
    expect(work.members[1]?.work).toEqual({ state: "unknown", reason: "read_cut" });
    expect(work.recorded?.atLeast).toBe(true);
    expect(work.skillsAtLeast).toBe(true);
    expect(work.noEntries).toBe(0);
  });

  it("a cut engagement list makes every figure 'at least' and nobody 'no entries'", () => {
    const work = build(
      [person(1, reading([entry("a", "2026-02-10", 8, "ctx-a1")])), person(2, reading([]))],
      { contextsCut: true },
    );
    expect(work.members[0]?.work).toMatchObject({ state: "recorded", atLeast: true });
    expect(work.members[1]?.work).toEqual({ state: "unknown", reason: "read_cut" });
  });
});

describe("entries without a stated duration are never '0 h'", () => {
  /** Work recorded in days, or with no length at all: an entry, no hours. */
  const untimed = (id: string, day: string, context: string, unit: "days" | null): WorkIntelligenceEntry => ({
    entryId: id,
    createdAt: `${day}T12:00:00.000Z`,
    originalText: id,
    metrics: [
      { metric_slug: "work_date", value_text: day, value_numeric: null, unit_slug: null },
      ...(unit
        ? [{ metric_slug: "quantity", value_text: null, value_numeric: 2, unit_slug: unit, source: "worker_input" }]
        : []),
    ],
    engagementContextId: context,
    reviewResult: "submitted",
    linkedSkillIds: [],
  });

  it("a person whose entries state no duration has entries and NO hour figure", () => {
    const work = build([
      person(1, reading([untimed("a", "2026-02-10", "ctx-a1", "days"), untimed("b", "2026-02-11", "ctx-a1", null)])),
    ]);
    expect(work.members[0]?.work).toEqual({ state: "recorded", hours: null, confirmedHours: 0, entries: 2, atLeast: false });
    // The team figure follows: entries are counted, hours are not a zero.
    expect(work.recorded).toEqual({ hours: null, confirmedHours: 0, entries: 2, people: 1, untimedPeople: 1, atLeast: false });
    expect(work.noEntries).toBe(0);
  });

  it("beside timed work, the untimed person is counted and adds nothing to the hours", () => {
    const work = build([
      person(1, reading([entry("a", "2026-02-10", 8, "ctx-a1")])),
      person(2, reading([untimed("b", "2026-02-11", "ctx-a2", "days")])),
    ]);
    expect(work.recorded).toEqual({ hours: 8, confirmedHours: 0, entries: 2, people: 2, untimedPeople: 1, atLeast: false });
    expect(work.members.map((m) => (m.work.state === "recorded" ? m.work.hours : "x"))).toEqual([8, null]);
  });

  it("beside a plan, untimed recorded work is not '0 h recorded'", () => {
    const work = build([person(1, reading([untimed("a", "2026-02-03", "ctx-a1", "days")]))], {
      plan: {
        applied: true,
        entries: [{
          organizationId: ORG_A,
          workerId: "w1",
          startDate: "2026-02-02",
          endDate: "2026-02-06",
          startTime: "08:00",
          endTime: "16:00",
          status: "planned",
          recurrence: { kind: "weekly", days: [1, 2, 3, 4, 5] },
        }],
      },
    });
    expect(work.plan).toMatchObject({ state: "planned", hours: 40, recorded: { hours: null, people: 1, atLeast: false } });
  });

  it("no figure of the model is a zero that stands for work without a duration", () => {
    const work = build([person(1, reading([untimed("a", "2026-02-10", "ctx-a1", null)]))]);
    expect(JSON.stringify({ member: work.members[0]?.work, total: work.recorded })).not.toMatch(/"hours":0/);
  });
});

describe("plan beside fact, only where a plan exists", () => {
  const weekdays = { kind: "weekly", days: [1, 2, 3, 4, 5] } as const;
  const planEntry = (workerId: string, over: Partial<PlanRow> = {}): PlanRow => ({
    organizationId: ORG_A,
    workerId,
    startDate: "2026-01-15",
    endDate: "2026-02-10",
    startTime: "08:00",
    endTime: "16:00",
    status: "planned",
    recurrence: weekdays,
    ...over,
  });

  it("clips a plan to the window and sums hours only for days a shift pattern names", () => {
    // 1 February 2026 is a Sunday: the weekdays of 1–10 February are 2–6 and 9–10.
    expect(plannedInWindow([planEntry("w1")], WINDOW)).toEqual({ hours: 56, days: 7, daysWithoutHours: 0 });
    expect(plannedInWindow([planEntry("w1", { startDate: "2026-03-02", endDate: "2026-03-06" })], WINDOW)).toBeNull();
  });

  it("reads a plan by the plan's own rule: the same days and day length as the project team view", () => {
    // `planFactsOf` / `countShiftDays` with a clip: the whole plan window
    // holds 19 weekdays, the window of this screen 7 of them.
    const e = planEntry("w1");
    expect(planFactsOf(e)).toEqual({ days: 19, perDay: 8, worked: true });
    expect(planFactsOf(e, { startDate: WINDOW.startIso, endDate: WINDOW.endIso })).toEqual({ days: 7, perDay: 8, worked: true });
    expect(countShiftDays(weekdays, e.startDate, e.endDate, { startDate: WINDOW.startIso, endDate: WINDOW.endIso })).toBe(7);
    expect(countShiftDays(weekdays, e.startDate, e.endDate)).toBe(19);
    // A daily window is "HH:MM" as the plan stores it; anything else states no length.
    expect(dayHoursOf({ startTime: "08:00", endTime: "16:30" })).toBe(8.5);
    expect(dayHoursOf({ startTime: "08:00:00", endTime: "16:00:00" })).toBeNull();
    expect(dayHoursOf({ startTime: "16:00", endTime: "08:00" })).toBeNull();
  });

  it("a plan without a shift pattern, or without times, has days and no hour total", () => {
    expect(plannedInWindow([planEntry("w1", { recurrence: null, startDate: "2026-02-16", endDate: "2026-02-20" })], WINDOW))
      .toEqual({ hours: null, days: 5, daysWithoutHours: 5 });
    expect(plannedInWindow([planEntry("w1", { startTime: null, endTime: null, startDate: "2026-02-02", endDate: "2026-02-06" })], WINDOW))
      .toEqual({ hours: null, days: 5, daysWithoutHours: 5 });
  });

  it("states the plan and, beside it, the recorded hours of the same people", () => {
    const work = build(
      [
        person(1, reading([entry("a", "2026-02-03", 8, "ctx-a1"), entry("b", "2026-02-04", 7, "ctx-a1")])),
        person(2, reading([])),
        person(3, reading([entry("c", "2026-02-05", 6, "ctx-a3")])), // recorded, nothing planned
      ],
      {
        plan: {
          applied: true,
          entries: [planEntry("w1"), planEntry("w2", { recurrence: null, startDate: "2026-02-16", endDate: "2026-02-20" })],
        },
      },
    );
    expect(work.plan).toEqual({
      state: "planned",
      people: 2,
      hours: 56,
      hoursPeople: 1,
      days: 12,
      daysWithoutHours: 5,
      recorded: { hours: 15, people: 1, atLeast: false },
      atLeast: false,
    });
    // The whole team's recorded figure is not narrowed by the plan.
    expect(work.recorded?.hours).toBe(21);
  });

  it("no plan is 'none'; an unread, failed or unprovisioned plan is unknown, never 'none'", () => {
    const members = [person(1, reading([entry("a", "2026-02-03", 8, "ctx-a1")]))];
    expect(build(members).plan).toEqual({ state: "none" });
    expect(build(members, { plan: null }).plan).toEqual({ state: "unknown" });
    expect(build(members, { plan: { applied: false } }).plan).toEqual({ state: "unknown" });
    expect(build(members, { plan: { applied: true, entries: [], readFailed: true } }).plan).toEqual({ state: "unknown" });
    expect(build(members, { plan: { applied: true, entries: [], mayBeCut: true } }).plan).toEqual({ state: "unknown" });
  });
});

describe("the bound is stated as a fact", () => {
  it("reads at most the bound and says how many of how many", () => {
    const many = Array.from({ length: TEAM_PERIOD_MAX + 5 }, (_, i) => person(i + 1, reading([])));
    const work = build(many, { scopeTotal: 70, rosterCapped: true, outsideOrganization: 2 });
    expect(work.members).toHaveLength(TEAM_PERIOD_MAX);
    expect(work.bound).toEqual({ shown: TEAM_PERIOD_MAX, total: 70, totalAtLeast: true });
    expect(work.outsideOrganization).toBe(2);
  });

  it("keeps the people in the order given: nothing is ordered by a figure", () => {
    const work = build([
      person(1, reading([entry("a", "2026-02-10", 2, "ctx-a1")])),
      person(2, reading([entry("b", "2026-02-10", 9, "ctx-a2")])),
      person(3, reading([])),
    ]);
    expect(work.members.map((m) => m.name)).toEqual(["Darbuotojas Nr. 1", "Darbuotojas Nr. 2", "Darbuotojas Nr. 3"]);
  });

  it("carries no score, rank, rating or percentage of a person or a team", () => {
    const work = build([person(1, reading([entry("a", "2026-02-10", 8, "ctx-a1", ["s-tiling"], true)]))]);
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
    walk(work);
    for (const k of keys) expect(k).not.toMatch(/score|rank|rating|percent|share|best|top|position|grade/i);
  });
});
