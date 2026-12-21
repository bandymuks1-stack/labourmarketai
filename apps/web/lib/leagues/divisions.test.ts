import { describe, expect, it } from "vitest";

import { deriveWorkIntelligence, type WorkIntelligenceEntry } from "@/lib/journal/work-intelligence";

import {
  LEAGUE_MEASURES,
  deriveOrganizationLeague,
  figureLabel,
  derivePersonDivisions,
  membershipWindow,
  memberWindows,
  organizationHoursOf,
  stepPath,
  parseLeagueMeasure,
  parseLeaguePeriod,
  type LeagueMemberInput,
} from "./divisions";

const TODAY = "2026-09-11";

const metric = (slug: string, v: { n?: number; t?: string; unit?: string }) => ({
  metric_slug: slug,
  value_numeric: v.n ?? null,
  value_text: v.t ?? null,
  unit_slug: v.unit ?? null,
  source: "worker_input",
  created_at: "2026-01-01T00:00:00Z",
});

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

let seq = 0;
/** `days` daily entries of 8 h from `start`, all naming one kind of work (or none). */
function work(o: {
  start: string;
  days: number;
  activity: string | null;
  review?: WorkIntelligenceEntry["reviewResult"];
  project?: string;
}): WorkIntelligenceEntry[] {
  return Array.from({ length: o.days }, (_, i) => {
    const day = addDays(o.start, i);
    seq += 1;
    return {
      entryId: `e-${seq}`,
      createdAt: `${day}T18:00:00Z`,
      metrics: [
        metric("work_date", { t: day }),
        metric("parsed_fragment", { t: "1|phrase" }),
        metric("fragment_time", { n: 8, unit: "hours", t: "1" }),
        ...(o.activity ? [metric("fragment_activity", { t: `1|${o.activity}` })] : []),
      ],
      engagementContextId: "ctx-org",
      reviewResult: o.review ?? "submitted",
      linkedSkillIds: [],
      projectId: o.project ?? null,
    };
  });
}

/** One entry another party approved that names a kind of work and states no hours. */
const untimed = (day: string, activity: string): WorkIntelligenceEntry => ({
  entryId: `e-untimed-${day}`,
  createdAt: `${day}T18:00:00Z`,
  metrics: [
    metric("work_date", { t: day }),
    metric("parsed_fragment", { t: "1|phrase" }),
    metric("fragment_activity", { t: `1|${activity}` }),
  ],
  engagementContextId: "ctx-org",
  reviewResult: "approved",
  linkedSkillIds: [],
  projectId: null,
});

const modelOf = (entries: WorkIntelligenceEntry[], extra: Partial<Parameters<typeof deriveWorkIntelligence>[0]> = {}) =>
  deriveWorkIntelligence({ entries, skills: [], todayIso: TODAY, ...extra });

/** Every key of a reading, at any depth. */
function keysOf(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) for (const v of node) keysOf(v, out);
  else if (node && typeof node === "object")
    for (const [k, v] of Object.entries(node)) {
      out.add(k);
      keysOf(v, out);
    }
  return out;
}
const FORBIDDEN_KEY = /overall|total|score|rating|rank|ovr|level|tier|grade|points|place/i;

describe("a person's divisions", () => {
  it("one division per kind of work, read from confirmed hours only; kinds of work are never combined", () => {
    const wi = modelOf([
      ...work({ start: "2026-01-05", days: 13, activity: "tiler", review: "approved" }), // 104 h confirmed
      ...work({ start: "2026-02-01", days: 60, activity: "plasterer", review: "approved" }), // 480 h confirmed
      ...work({ start: "2026-05-01", days: 5, activity: "welder" }), // 40 h, own record only
    ]);
    const reading = derivePersonDivisions({ wi, organizationHours: { recorded: 0, confirmed: 0, estimated: 0 } });
    if (reading.status !== "read") throw new Error("expected a reading");
    // 104 + 480 would cross the 500 h step if kinds of work were added. They are not.
    expect(reading.divisions.map((d) => [d.activityKey, d.confirmedHours, d.step, d.hoursToNextStep])).toEqual([
      ["plasterer", 480, 100, 20],
      ["tiler", 104, 100, 396],
    ]);
    expect(reading.withoutDivision.map((d) => [d.activityKey, d.recordedHours, d.confirmedHours, d.step, d.nextStep, d.hoursToNextStep])).toEqual([
      ["welder", 40, 0, null, 100, 100],
    ]);
    expect([...keysOf(reading)].filter((k) => FORBIDDEN_KEY.test(k))).toEqual([]);
  });

  it("the person's own record alone gives no division, however many hours it holds", () => {
    const wi = modelOf(work({ start: "2026-01-05", days: 40, activity: "tiler" })); // 320 h, nobody confirmed
    const reading = derivePersonDivisions({ wi, organizationHours: { recorded: 0, confirmed: 0, estimated: 0 } });
    if (reading.status !== "read") throw new Error("expected a reading");
    expect(reading.divisions).toEqual([]);
    expect(reading.withoutDivision.map((d) => [d.activityKey, d.recordedHours, d.confirmedHours, d.step])).toEqual([
      ["tiler", 320, 0, null],
    ]);
  });

  it("confirmed hours that name no kind of work stand apart and enter no division", () => {
    const wi = modelOf([
      ...work({ start: "2026-01-05", days: 20, activity: null, review: "approved" }), // 160 h confirmed, unnamed
      ...work({ start: "2026-03-01", days: 3, activity: "tiler", review: "approved" }), // 24 h
    ]);
    const reading = derivePersonDivisions({ wi, organizationHours: { recorded: 800, confirmed: 800, estimated: 0 } });
    if (reading.status !== "read") throw new Error("expected a reading");
    expect(reading.divisions).toEqual([]);
    expect(reading.withoutDivision.map((d) => d.activityKey)).toEqual(["tiler"]);
    expect(reading.unattributed).toEqual({
      journalRecordedHours: 160,
      journalConfirmedHours: 160,
      organizationRecordedHours: 800,
      organizationEstimatedHours: 0,
      organizationConfirmedHours: 800,
    });
  });

  it("a history made only of an organization's records has confirmed hours and no division", () => {
    const reading = derivePersonDivisions({ wi: modelOf([]), organizationHours: { recorded: 800, confirmed: 800, estimated: 0 } });
    expect(reading).toEqual({
      status: "read",
      divisions: [],
      withoutDivision: [],
      unattributed: {
        journalRecordedHours: 0,
        journalConfirmedHours: 0,
        organizationRecordedHours: 800,
        organizationEstimatedHours: 0,
        organizationConfirmedHours: 800,
      },
    });
  });

  it("work that states no hours is no row at all, never a row of 0 h", () => {
    const reading = derivePersonDivisions({
      wi: modelOf([untimed("2026-03-02", "tiler"), untimed("2026-03-03", "tiler")]),
      organizationHours: { recorded: 0, confirmed: 0, estimated: 0 },
    });
    expect(reading).toEqual({
      status: "read",
      divisions: [],
      withoutDivision: [],
      unattributed: {
        journalRecordedHours: 0,
        journalConfirmedHours: 0,
        organizationRecordedHours: 0,
        organizationEstimatedHours: 0,
        organizationConfirmedHours: 0,
      },
    });
  });

  it("organization records that were not read stay unknown, never zero", () => {
    const reading = derivePersonDivisions({ wi: modelOf([]), organizationHours: null });
    if (reading.status !== "read") throw new Error("expected a reading");
    expect(reading.unattributed.organizationConfirmedHours).toBeNull();
    expect(reading.unattributed.organizationRecordedHours).toBeNull();
  });

  it("an unreadable, cut-short or windowed history states no division at all", () => {
    const entries = work({ start: "2026-01-05", days: 13, activity: "tiler", review: "approved" });
    expect(derivePersonDivisions({ wi: null, organizationHours: { recorded: 0, confirmed: 0, estimated: 0 } })).toEqual({ status: "unknown", reason: "unread" });
    expect(
      derivePersonDivisions({ wi: modelOf(entries, { coverage: { truncated: true } }), organizationHours: { recorded: 0, confirmed: 0, estimated: 0 } }),
    ).toEqual({ status: "unknown", reason: "partial" });
    expect(derivePersonDivisions({ wi: modelOf(entries, { focus: "month" }), organizationHours: { recorded: 0, confirmed: 0, estimated: 0 } })).toEqual({
      status: "unknown",
      reason: "unread",
    });
  });
});

describe("the path through the steps", () => {
  it("fills equal stretches, confirmed inside recorded, and nothing past the hours", () => {
    const path = stepPath({ confirmedHours: 300, recordedHours: 602 });
    expect(path.map((s) => s.step)).toEqual([100, 500, 1000, 2000, 5000, 10000]);
    expect(path.map((s) => s.confirmed)).toEqual([1, 0.5, 0, 0, 0, 0]);
    expect(path.map((s) => Math.round(s.recorded * 1000) / 1000)).toEqual([1, 1, 0.204, 0, 0, 0]);
  });

  it("own records alone fill no confirmed stretch, and hours past the last step stay full", () => {
    expect(stepPath({ confirmedHours: 0, recordedHours: 602 }).every((s) => s.confirmed === 0)).toBe(true);
    expect(stepPath({ confirmedHours: 12000, recordedHours: 12000 }).every((s) => s.confirmed === 1)).toBe(true);
  });

  it("recorded hours that name no kind of work are stated, not dropped", () => {
    const reading = derivePersonDivisions({
      wi: modelOf([
        ...work({ start: "2026-01-05", days: 20, activity: null }),
        ...work({ start: "2026-03-01", days: 3, activity: "tiler" }),
      ]),
      organizationHours: { recorded: 3000, confirmed: 0, estimated: 0 },
    });
    if (reading.status !== "read") throw new Error("expected a reading");
    expect(reading.unattributed).toEqual({
      journalRecordedHours: 160,
      journalConfirmedHours: 0,
      organizationRecordedHours: 3000,
      organizationEstimatedHours: 0,
      organizationConfirmedHours: 0,
    });
  });
});

describe("the confirmed part of an organization's records in a person's history", () => {
  type Experience = NonNullable<Parameters<typeof organizationHoursOf>[0]>;
  const experience = (organizationUnknown: boolean) =>
    ({
      hours: { organizationUnknown },
      lines: [
        { key: "journal:a", source: "journal" },
        { key: "org-day:b", source: "organization_day" },
        { key: "org-period:c", source: "organization_period" },
      ],
      ledger: {
        lines: [
          { key: "journal:a", byState: { actual: 0, reported: 0, estimated: 0, confirmed: 40 } },
          { key: "org-day:b", byState: { actual: 9.5, reported: 0, estimated: 0, confirmed: 120.5 } },
          { key: "org-period:c", byState: { actual: 0, reported: 200, estimated: 50, confirmed: 600 } },
        ],
      },
    }) as unknown as Experience;

  it("is the ledger's hours on organization lines, all and attested, never the journal's", () => {
    expect(organizationHoursOf(experience(false))).toEqual({ recorded: 930, confirmed: 720.5, estimated: 50 });
  });

  const none = { actual: 0, reported: 0, estimated: 0, confirmed: 0 };
  const history = (
    rows: readonly { key: string; source?: string; inside?: { hours: number; confirmedHours: number }; byState: Partial<typeof none> }[],
  ) =>
    ({
      hours: { organizationUnknown: false },
      lines: rows.map((r) => ({ key: r.key, source: r.source ?? "organization_period", journalInside: r.inside })),
      ledger: { lines: rows.map((r) => ({ key: r.key, byState: { ...none, ...r.byState } })) },
    }) as unknown as Experience;

  it("an hour the journal already states inside a period is not stated again", () => {
    expect(
      organizationHoursOf(history([{ key: "period:a", inside: { hours: 200, confirmedHours: 0 }, byState: { reported: 800 } }])),
    ).toEqual({ recorded: 600, confirmed: 0, estimated: 0 });
  });

  it("journal hours come off their own period only: another month keeps its hours", () => {
    expect(
      organizationHoursOf(
        history([
          { key: "period:january", inside: { hours: 160, confirmedHours: 0 }, byState: { reported: 100 } },
          { key: "org-day:march", source: "organization_day", byState: { reported: 80 } },
        ]),
      ),
    ).toEqual({ recorded: 80, confirmed: 0, estimated: 0 });
  });

  it("hours confirmed in the journal are not confirmed a second time by the period", () => {
    expect(
      organizationHoursOf(
        history([
          { key: "period:january", inside: { hours: 60, confirmedHours: 60 }, byState: { confirmed: 100 } },
          { key: "org-day:march", source: "organization_day", byState: { reported: 80 } },
        ]),
      ),
    ).toEqual({ recorded: 120, confirmed: 40, estimated: 0 });
  });

  it("is unknown when the history or its organization records were not read", () => {
    expect(organizationHoursOf(null)).toBeNull();
    expect(organizationHoursOf(experience(true))).toBeNull();
    expect(organizationHoursOf({ ...experience(false), hours: null })).toBeNull();
  });
});

describe("an organization's league", () => {
  const members: LeagueMemberInput[] = [
    {
      personKey: "w-a",
      name: "Darbuotojas Nr. 4",
      entries: work({ start: "2026-01-05", days: 65, activity: "tiler", review: "approved" }), // 520 h
    },
    {
      personKey: "w-b",
      name: "Darbuotojas Nr. 2",
      entries: work({ start: "2026-01-05", days: 13, activity: "tiler", review: "approved" }), // 104 h
    },
    {
      personKey: "w-c",
      name: "Darbuotojas Nr. 3",
      entries: [
        ...work({ start: "2026-01-05", days: 5, activity: "tiler", review: "approved" }), // 40 h
        ...work({ start: "2026-02-01", days: 13, activity: "welder", review: "approved" }), // 104 h
      ],
    },
    {
      personKey: "w-d",
      name: "Darbuotojas Nr. 1",
      entries: work({ start: "2026-03-01", days: 2, activity: "tiler" }), // 16 h, own record only
    },
    { personKey: "w-e", name: "Darbuotojas Nr. 5", entries: [] },
  ];
  const league = deriveOrganizationLeague({
    members,
    teams: [],
    todayIso: TODAY,
    period: "all",
    orderBy: "confirmed_hours",
    finishedProjectIds: new Set(),
  });

  it("per kind of work: how many people, and how they spread across the steps", () => {
    expect(league.activities.map((a) => [a.activityKey, a.people, a.peopleConfirmed])).toEqual([
      ["tiler", 4, 3],
      ["welder", 1, 1],
    ]);
    const tiler = league.activities[0]!;
    expect(tiler.spread.map((s) => [s.step, s.members.map((m) => m.name)])).toEqual([
      [500, ["Darbuotojas Nr. 4"]],
      [100, ["Darbuotojas Nr. 2"]],
    ]);
    expect(tiler.withoutDivision.map((m) => [m.name, m.recordedHours, m.confirmedHours, m.step, m.hoursToNextStep])).toEqual([
      ["Darbuotojas Nr. 1", 16, 0, null, 100],
      ["Darbuotojas Nr. 3", 40, 40, null, 60],
    ]);
  });

  it("a person stands in each kind of work on its own: no division in one, a division in another", () => {
    const welder = league.activities.find((a) => a.activityKey === "welder")!;
    expect(welder.spread.map((s) => [s.step, s.members.map((m) => [m.personKey, m.confirmedHours])])).toEqual([
      [100, [["w-c", 104]]],
    ]);
    // 40 h + 104 h of two kinds of work are never one figure of 144 h
    expect(JSON.stringify(league)).not.toContain("144");
  });

  it("someone with no recorded work in a kind of work is not in its league", () => {
    expect(JSON.stringify(league)).not.toContain("Darbuotojas Nr. 5");
  });

  it("someone whose entries state no hours is not in a league, and is never listed with 0 h", () => {
    const reading = deriveOrganizationLeague({
      members: [{ personKey: "w-u", name: "Darbuotojas Nr. 6", entries: [untimed("2026-03-02", "tiler")] }],
      teams: [],
      todayIso: TODAY,
      period: "all",
      orderBy: "confirmed_hours",
      finishedProjectIds: new Set(),
    });
    expect(reading.activities).toEqual([]);
  });

  it("inside a step people stand by name, never by their hours", () => {
    const l = deriveOrganizationLeague({
      members: [
        { personKey: "w-1", name: "Darbuotojas Nr. 2", entries: work({ start: "2026-01-05", days: 40, activity: "tiler", review: "approved" }) }, // 320 h
        { personKey: "w-2", name: "Darbuotojas Nr. 1", entries: work({ start: "2026-01-05", days: 15, activity: "tiler", review: "approved" }) }, // 120 h
      ],
      teams: [],
      todayIso: TODAY,
      period: "all",
      orderBy: "confirmed_hours",
      finishedProjectIds: null,
    });
    expect(l.activities[0]!.spread[0]!.members.map((m) => [m.name, m.confirmedHours])).toEqual([
      ["Darbuotojas Nr. 1", 120],
      ["Darbuotojas Nr. 2", 320],
    ]);
  });

  it("no field describes a person, a team or the organization across kinds of work", () => {
    expect([...keysOf(league)].filter((k) => FORBIDDEN_KEY.test(k))).toEqual([]);
    expect(Object.keys(league).sort()).toEqual(["activities", "orderedBy", "period"]);
  });

  it("a period's results count only work done inside it, and name the period", () => {
    const m: LeagueMemberInput[] = [
      {
        personKey: "w-a",
        name: "Darbuotojas Nr. 1",
        entries: [
          ...work({ start: "2026-01-05", days: 13, activity: "tiler", review: "approved", project: "p-old" }),
          ...work({ start: "2026-09-01", days: 3, activity: "tiler", review: "approved", project: "p-1" }), // 24 h in the month
          ...work({ start: "2026-09-04", days: 2, activity: "tiler", project: "p-2" }), // 16 h in the month, own record
        ],
      },
    ];
    const month = deriveOrganizationLeague({
      members: m,
      teams: [],
      todayIso: TODAY,
      period: "month",
      orderBy: "confirmed_hours",
      finishedProjectIds: new Set(["p-1", "p-old"]),
    });
    expect(month.period).toEqual({ key: "month", startIso: "2026-08-13", endIso: TODAY });
    expect(month.activities[0]!.periodResult).toEqual({ people: 1, recordedHours: 40, confirmedHours: 24, finishedProjects: 1 });
    // the division is still read from the whole history, not from the month
    expect(month.activities[0]!.spread.map((s) => s.step)).toEqual([100]);

    const unread = deriveOrganizationLeague({
      members: m,
      teams: [],
      todayIso: TODAY,
      period: "month",
      orderBy: "confirmed_hours",
      finishedProjectIds: null,
    });
    expect(unread.activities[0]!.periodResult.finishedProjects).toBeNull();
  });
});

describe("team results in one kind of work", () => {
  const members: LeagueMemberInput[] = [
    {
      personKey: "w-a",
      name: "Darbuotojas Nr. 1",
      entries: [
        ...work({ start: "2026-01-05", days: 10, activity: "tiler", review: "approved" }), // before joining
        ...work({ start: "2026-08-20", days: 5, activity: "tiler", review: "approved", project: "p-1" }), // 40 h as a member
      ],
    },
    {
      personKey: "w-b",
      name: "Darbuotojas Nr. 2",
      entries: [
        ...work({ start: "2026-02-02", days: 10, activity: "tiler", review: "approved" }), // 80 h as a member
        ...work({ start: "2026-09-01", days: 5, activity: "tiler", review: "approved" }), // after leaving
      ],
    },
    {
      personKey: "w-c",
      name: "Darbuotojas Nr. 3",
      entries: work({ start: "2026-09-01", days: 6, activity: "tiler", project: "p-2" }), // 48 h, own record
    },
    {
      personKey: "w-d",
      name: "Darbuotojas Nr. 4",
      entries: work({ start: "2026-09-01", days: 2, activity: "welder", review: "approved" }),
    },
  ];
  const teams = [
    {
      teamId: "t-1",
      name: "Brigada A",
      memberships: [
        { personKey: "w-a", fromIso: "2026-03-01", toIso: null },
        { personKey: "w-b", fromIso: "2026-01-01", toIso: "2026-02-28" },
        { personKey: "w-gone", fromIso: "2026-01-01", toIso: null },
      ],
    },
    { teamId: "t-2", name: "Brigada B", memberships: [{ personKey: "w-c", fromIso: "2026-01-01", toIso: null }] },
    { teamId: "t-3", name: "Brigada C", memberships: [{ personKey: "w-d", fromIso: "2026-01-01", toIso: null }] },
  ];
  const leagueBy = (orderBy: (typeof LEAGUE_MEASURES)[number], finished: ReadonlySet<string> | null = new Set(["p-1"])) =>
    deriveOrganizationLeague({ members, teams, todayIso: TODAY, period: "month", orderBy, finishedProjectIds: finished })
      .activities.find((a) => a.activityKey === "tiler")!.teams;

  it("a team's work is its members' work while they were members", () => {
    const [a, b] = leagueBy("confirmed_hours");
    // w-a: only the 40 h after joining; w-b: nothing in the month (left in February)
    expect(a).toEqual({
      teamId: "t-1",
      name: "Brigada A",
      step: 100, // 40 h (w-a as a member) + 80 h (w-b as a member) = 120 h confirmed, all time
      allTimeConfirmedHours: 120,
      people: 1,
      recordedHours: 40,
      confirmedHours: 40,
      finishedProjects: 1,
    });
    expect(b).toEqual({
      teamId: "t-2",
      name: "Brigada B",
      step: null,
      allTimeConfirmedHours: 0,
      people: 1,
      recordedHours: 48,
      confirmedHours: 0,
      finishedProjects: 0,
    });
  });

  it("the table is ordered by the one named measure, and a different measure gives a different order", () => {
    expect(leagueBy("confirmed_hours").map((t) => t.teamId)).toEqual(["t-1", "t-2"]);
    expect(leagueBy("recorded_hours").map((t) => t.teamId)).toEqual(["t-2", "t-1"]);
    expect(leagueBy("finished_projects").map((t) => t.teamId)).toEqual(["t-1", "t-2"]);
    // equal on the measure: by name
    expect(leagueBy("people").map((t) => t.teamId)).toEqual(["t-1", "t-2"]);
  });

  it("a team with no work in the kind of work is not in its table", () => {
    expect(leagueBy("confirmed_hours").some((t) => t.teamId === "t-3")).toBe(false);
  });

  it("unreadable projects leave the project figure unknown, and it orders after every read one", () => {
    expect(leagueBy("finished_projects", null).map((t) => t.finishedProjects)).toEqual([null, null]);
  });

  it("a measure that could not be read orders nothing: the table stands by confirmed hours and names them", () => {
    // By name "Brigada B" (t-2) comes first; by confirmed hours t-1 does.
    const renamed = teams.map((t) => (t.teamId === "t-1" ? { ...t, name: "Brigada Z" } : t));
    const leagueOf = (finishedProjectIds: ReadonlySet<string> | null) =>
      deriveOrganizationLeague({
        members,
        teams: renamed,
        todayIso: TODAY,
        period: "month",
        orderBy: "finished_projects",
        finishedProjectIds,
      });
    const unread = leagueOf(null);
    expect(unread.orderedBy).toBe("confirmed_hours");
    expect(unread.activities.find((a) => a.activityKey === "tiler")!.teams.map((t) => [t.teamId, t.finishedProjects])).toEqual([
      ["t-1", null],
      ["t-2", null],
    ]);
    // read projects: the measure asked for is the one named
    expect(leagueOf(new Set(["p-1"])).orderedBy).toBe("finished_projects");
  });

  it("overlapping membership rows of one person never count a day twice", () => {
    const doubled = teams.map((t) =>
      t.teamId === "t-1"
        ? {
            ...t,
            memberships: [
              ...t.memberships,
              // the same person again, an ended row covering the same days
              { personKey: "w-a", fromIso: "2026-03-01", toIso: "2026-12-31" },
              { personKey: "w-b", fromIso: "2026-02-01", toIso: "2026-02-28" },
            ],
          }
        : t,
    );
    const once = leagueBy("confirmed_hours")[0]!;
    const twice = deriveOrganizationLeague({
      members,
      teams: doubled,
      todayIso: TODAY,
      period: "month",
      orderBy: "confirmed_hours",
      finishedProjectIds: new Set(["p-1"]),
    }).activities.find((a) => a.activityKey === "tiler")!.teams.find((t) => t.teamId === "t-1")!;
    expect(twice).toEqual(once);
  });

  it("no team figure combines measures or kinds of work", () => {
    const rows = leagueBy("confirmed_hours");
    expect(Object.keys(rows[0]!).sort()).toEqual(
      ["allTimeConfirmedHours", "confirmedHours", "finishedProjects", "name", "people", "recordedHours", "step", "teamId"].sort(),
    );
  });
});

describe("the days of a period inside a membership", () => {
  const bounds = { startIso: "2026-08-13", endIso: "2026-09-11" };
  it("is the overlap, inclusive", () => {
    expect(membershipWindow(bounds, { fromIso: "2026-09-01", toIso: null })).toEqual({ startIso: "2026-09-01", endIso: "2026-09-11" });
    expect(membershipWindow(bounds, { fromIso: "2026-01-01", toIso: "2026-08-20" })).toEqual({ startIso: "2026-08-13", endIso: "2026-08-20" });
    expect(membershipWindow(bounds, { fromIso: null, toIso: null })).toEqual({ startIso: "2026-08-13", endIso: "2026-09-11" });
  });
  it("joins overlapping memberships into disjoint windows", () => {
    expect(
      memberWindows(bounds, [
        { fromIso: "2026-08-20", toIso: null },
        { fromIso: "2026-01-01", toIso: "2026-08-25" },
        { fromIso: "2026-01-01", toIso: "2026-02-01" },
      ]),
    ).toEqual([{ startIso: "2026-08-13", endIso: "2026-09-11" }]);
    expect(
      memberWindows(bounds, [
        { fromIso: "2026-08-13", toIso: "2026-08-15" },
        { fromIso: "2026-08-20", toIso: null },
      ]),
    ).toEqual([
      { startIso: "2026-08-13", endIso: "2026-08-15" },
      { startIso: "2026-08-20", endIso: "2026-09-11" },
    ]);
  });
  it("is nothing when the membership lies outside the period", () => {
    expect(membershipWindow(bounds, { fromIso: "2026-01-01", toIso: "2026-02-28" })).toBeNull();
    expect(membershipWindow(bounds, { fromIso: "2026-10-01", toIso: null })).toBeNull();
  });
  it("an all-time period starts where the membership starts", () => {
    expect(membershipWindow({ startIso: null, endIso: "2026-09-11" }, { fromIso: "2026-03-01", toIso: null })).toEqual({
      startIso: "2026-03-01",
      endIso: "2026-09-11",
    });
  });
  it("an unreadable bound places the membership nowhere", () => {
    expect(membershipWindow(bounds, { fromIso: "yesterday", toIso: null })).toBeNull();
  });
});

describe("addresses", () => {
  it("an unknown period or measure falls back to the default, never to a guess", () => {
    expect(parseLeaguePeriod("month")).toBe("month");
    expect(parseLeaguePeriod("decade")).toBe("year");
    expect(parseLeaguePeriod(undefined)).toBe("year");
    expect(parseLeagueMeasure("people")).toBe("people");
    expect(parseLeagueMeasure("overall")).toBe("confirmed_hours");
  });
});

describe("figureLabel — every row says what its figure measures", () => {
  it("names kind of work, measure and period, in that order", () => {
    expect(figureLabel("Plytelių klojimas", "Patvirtintos valandos", "Visas laikas")).toBe(
      "Plytelių klojimas · Patvirtintos valandos · Visas laikas",
    );
  });
});
