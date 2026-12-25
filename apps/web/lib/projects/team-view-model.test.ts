import { describe, expect, it, vi } from "vitest";

// The reader's pure per-person grouping is checked below; its object read is not loaded.
vi.mock("@/lib/objects/objects", () => ({ listWorkObjectIdsForProject: vi.fn() }));

import type { JournalWindowEntryRow } from "@/lib/journal/journal-window-report";
import type { WorkPlanEntry } from "@/lib/planning/work-plan-model";
import type { WorkerOps } from "@/lib/projects/operations-derive";
import { projectHoursByPerson } from "@/lib/projects/project-hours";
import type { ProjectStage } from "@/lib/projects/stages-model";
import type { WorkTask } from "@/lib/tasks/task-model";
import { buildProjectTeamView, plannedOf, type TeamViewInput } from "@/lib/projects/team-view-model";

const P = "p1";
const TODAY = "2026-12-10";

const stage = (p: Partial<ProjectStage> & { id: string }): ProjectStage => ({
  name: p.id,
  stageOrder: 0,
  status: "in_progress",
  plannedStart: null,
  plannedEnd: null,
  actualStart: null,
  actualEnd: null,
  blockedReason: null,
  completionCriteria: null,
  ...p,
});
const worker = (n: number, p: Partial<WorkerOps> = {}): WorkerOps => ({
  workerId: `w${n}`,
  workerProfileId: `u${n}`,
  name: `Darbuotojas Nr. ${n}`,
  assignedAt: "2026-12-01T00:00:00Z",
  journalEntries: 0,
  declaredSkills: 0,
  confirmedSkills: 0,
  openReviewItems: 0,
  lastActivity: null,
  ready: false,
  missing: [],
  needsFollowUp: false,
  readinessUnknown: false,
  operationalStatus: null,
  readinessItems: [],
  docsMissing: 0,
  docsToAgree: 0,
  docsReceived: 0,
  docsChecked: 0,
  docsBlocked: 0,
  ...p,
});
const task = (p: Partial<WorkTask> & { id: string }): WorkTask => ({
  projectId: P,
  objectId: null,
  stageId: null,
  parentTaskId: null,
  title: p.id,
  description: null,
  status: "todo",
  priority: "normal",
  assigneeProfileId: null,
  createdBy: "u0",
  dueAt: null,
  createdAt: "2026-12-01T00:00:00Z",
  resolvedAt: null,
  ...p,
});
const plan = (p: Partial<WorkPlanEntry>): WorkPlanEntry =>
  ({
    id: "e1",
    workerId: "w1",
    workerName: "Darbuotojas Nr. 1",
    projectId: P,
    status: "planned",
    startDate: "2026-12-09",
    endDate: "2026-12-12",
    startTime: "08:00",
    endTime: "16:00",
    recurrence: null,
    ...p,
  }) as WorkPlanEntry;

function input(p: Partial<TeamViewInput> = {}): TeamViewInput {
  return {
    projectId: P,
    todayIso: TODAY,
    viewerProfileId: "u0",
    workers: [worker(1), worker(2), worker(3)],
    professionOf: () => "Mūrininkas",
    stages: { applied: true, stages: [stage({ id: "s1" }), stage({ id: "s2", stageOrder: 1, status: "planned" })], error: null },
    tasks: { status: "ok", tasks: [], error: null, structure: true },
    teams: [],
    responsible: new Map(),
    hours: null,
    plan: null,
    absences: null,
    photos: new Map(),
    openable: new Set(["w1", "w2", "w3"]),
    bind: (href) => href,
    ...p,
  } as TeamViewInput;
}
const tasksOf = (...tasks: WorkTask[]) => ({ status: "ok", tasks, error: null, structure: true }) as TeamViewInput["tasks"];

describe("who stands in which stage", () => {
  it("an open task, a team's task or being responsible places a person; everybody else is not placed yet", () => {
    const v = buildProjectTeamView(
      input({
        stages: {
          applied: true,
          stages: [stage({ id: "s1", responsibleEngagementId: "g3" }), stage({ id: "s2", stageOrder: 1 })],
          error: null,
        },
        workers: [worker(1), worker(2, { viaTeam: true }), worker(3), worker(4)],
        tasks: tasksOf(
          task({ id: "t1", stageId: "s1", assigneeProfileId: "u1" }),
          task({ id: "t2", stageId: "s2" }),
          task({ id: "t3", stageId: "s2", assigneeProfileId: "u4", status: "done" }),
        ),
        teams: [
          { id: "a", teamOrgId: "o", teamName: "Brigada", projectId: P, workObjectId: null, taskId: "t2", members: [{ profileId: "u2", workerId: "w2", name: null }] },
        ] as unknown as TeamViewInput["teams"],
        responsible: new Map([["g3", "u3"]]),
      }),
    );
    expect(v.lanes.map((l) => [l.id, l.peopleIds])).toEqual([
      ["s1", ["w1", "w3"]],
      ["s2", ["w2"]],
    ]);
    expect(v.unplacedIds).toEqual(["w4"]);
    expect(v.people.find((p) => p.workerId === "w3")?.responsibleFor).toEqual(["s1"]);
    expect(v.openPlaces).toBe(0);
  });

  it("a subtask belongs to its parent's stage", () => {
    const v = buildProjectTeamView(
      input({ tasks: tasksOf(task({ id: "t1", stageId: "s1" }), task({ id: "t2", parentTaskId: "t1", assigneeProfileId: "u1" })) }),
    );
    expect(v.lanes[0].peopleIds).toEqual(["w1"]);
  });
});

describe("open places lead to the existing screens", () => {
  it("an empty live stage opens the task form for it, a task without a person opens the task", () => {
    const v = buildProjectTeamView(input({ tasks: tasksOf(task({ id: "t1", stageId: "s1" }), task({ id: "t2" })) }));
    expect(v.lanes[0].needsPerson).toBe(false);
    expect(v.lanes[0].openTasks[0].href).toContain(`/dashboard/tasks?project=${P}&task=t1`);
    expect(v.lanes[1].needsPerson).toBe(true);
    expect(v.lanes[1].assignHref).toBe(`/dashboard/tasks?project=${P}&stage=s2&create=1#tasks-create`);
    expect(v.looseTasks.map((t) => t.id)).toEqual(["t2"]);
    expect(v.openPlaces).toBe(3);
  });

  it("the count is the tiles drawn, with or without people on the project", () => {
    const v = buildProjectTeamView(input({ workers: [], tasks: tasksOf(task({ id: "t1", stageId: "s1" })) }));
    const tiles = v.lanes.filter((l) => l.needsPerson).length + v.lanes.reduce((n, l) => n + l.openTasks.length, 0) + v.looseTasks.length;
    expect(tiles).toBe(2);
    expect(v.openPlaces).toBe(tiles);
  });

  it("finished and cancelled stages are never open places", () => {
    const v = buildProjectTeamView(
      input({ stages: { applied: true, stages: [stage({ id: "s1", status: "done" }), stage({ id: "s2", status: "cancelled" })], error: null } }),
    );
    expect(v.lanes).toEqual([]);
    expect(v.closedStages.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(v.openPlaces).toBe(0);
  });

  it.each([
    ["teams unread", { teams: null }],
    ["tasks unread", { tasks: null }],
    ["tasks failed", { tasks: { status: "ok", tasks: [], error: "x" } as TeamViewInput["tasks"] }],
    ["stages unread", { stages: null }],
    [
      "responsible people unread",
      { responsible: null, stages: { applied: true, stages: [stage({ id: "s1", responsibleEngagementId: "g" }), stage({ id: "s2" })], error: null } as TeamViewInput["stages"] },
    ],
  ])("%s: no place is called open and no count is given", (_, over) => {
    const v = buildProjectTeamView(input(over as Partial<TeamViewInput>));
    expect(v.placementKnown).toBe(false);
    expect(v.openPlaces).toBeNull();
    expect(v.lanes.some((l) => l.needsPerson)).toBe(false);
    // A responsible person nobody could read is not "somebody from outside".
    expect(v.lanes.every((l) => l.outside === 0)).toBe(true);
  });
});

describe("hours, plans, leave: unknown is never zero", () => {
  const hours = {
    allocated: { state: "measured", hours: 99, rows: 2 },
    journaled: {
      state: "measured",
      hours: 30,
      confirmedHours: 10,
      dayUnits: 0,
      entries: 5,
      entriesWithoutDuration: 0,
      truncated: false,
      people: [{ workerId: "w1", hours: 18, confirmedHours: 10, dayUnits: 0, entries: 3, entriesWithoutDuration: 0 }],
    },
  } as unknown as TeamViewInput["hours"];

  it("each person's own hours, the team log named as such, the remainder kept apart", () => {
    const v = buildProjectTeamView(input({ hours, workers: [worker(1), worker(2, { viaTeam: true }), worker(3)] }));
    expect(v.people[0].recorded).toEqual({
      kind: "known",
      hours: 18,
      confirmedHours: 10,
      dayUnits: 0,
      entries: 3,
      entriesWithoutDuration: 0,
      atLeast: false,
    });
    expect(v.people[1].recorded).toEqual({ kind: "teamLog" });
    expect(v.people[2].recorded).toMatchObject({ kind: "known", entries: 0 });
    expect(v.figures.unnamedHours).toBe(12);
    // The organization's own ledger is named beside, never added.
    expect(v.figures.ledgerHours).toBe(99);
    expect(v.figures.recorded).toMatchObject({ hours: 30 });
  });

  it("a journal read cut at its ceiling says nothing about a person it holds no row for", () => {
    // Oldest first, 1000 rows: a late joiner's entries may all lie past it.
    const cut = { ...hours!, journaled: { ...hours!.journaled, truncated: true } } as TeamViewInput["hours"];
    const v = buildProjectTeamView(
      input({ hours: cut, workers: [worker(1), worker(2, { lastActivity: "2026-12-18T09:00:00Z" }), worker(3, { viaTeam: true })] }),
    );
    expect(v.people[0].recorded).toEqual({
      kind: "known",
      hours: 18,
      confirmedHours: 10,
      dayUnits: 0,
      entries: 3,
      entriesWithoutDuration: 0,
      atLeast: true,
    });
    expect(v.people[1].recorded).toEqual({ kind: "unknown" });
    expect(v.people[1].lastEntryDay).toBe("2026-12-18");
    expect(v.people[2].recorded).toEqual({ kind: "teamLog" });
    // The same person in a complete read really has no entry here.
    expect(buildProjectTeamView(input({ hours })).people[1].recorded).toEqual({
      kind: "known",
      hours: 0,
      confirmedHours: 0,
      dayUnits: 0,
      entries: 0,
      entriesWithoutDuration: 0,
      atLeast: false,
    });
  });

  it("entries without a duration and work recorded in days are carried as such, never as zero hours", () => {
    const untimed = {
      allocated: { state: "none" },
      journaled: {
        state: "measured",
        hours: 12,
        confirmedHours: 4,
        dayUnits: 2,
        entries: 12,
        entriesWithoutDuration: 6,
        truncated: false,
        people: [
          // None of the five entries states a duration.
          { workerId: "w1", hours: 0, confirmedHours: 0, dayUnits: 0, entries: 5, entriesWithoutDuration: 5 },
          // Mixed: hours, two days recorded in days, one entry without a duration.
          { workerId: "w2", hours: 12, confirmedHours: 4, dayUnits: 2, entries: 7, entriesWithoutDuration: 1 },
        ],
      },
    } as unknown as TeamViewInput["hours"];
    const v = buildProjectTeamView(input({ hours: untimed }));
    expect(v.people[0].recorded).toEqual({
      kind: "known",
      hours: 0,
      confirmedHours: 0,
      dayUnits: 0,
      entries: 5,
      entriesWithoutDuration: 5,
      atLeast: false,
    });
    expect(v.people[1].recorded).toEqual({
      kind: "known",
      hours: 12,
      confirmedHours: 4,
      dayUnits: 2,
      entries: 7,
      entriesWithoutDuration: 1,
      atLeast: false,
    });
    // No entry at all is still a true zero.
    expect(v.people[2].recorded).toMatchObject({ kind: "known", hours: 0, dayUnits: 0, entries: 0, entriesWithoutDuration: 0 });
    expect(v.figures.recorded).toEqual({
      kind: "known",
      hours: 12,
      confirmedHours: 4,
      dayUnits: 2,
      entries: 12,
      entriesWithoutDuration: 6,
      atLeast: false,
    });
    expect(v.figures.unnamedHours).toBe(0);
  });

  it("the project reader counts each person's entries without a duration and keeps days apart from hours", () => {
    type Metric = NonNullable<JournalWindowEntryRow["journal_entry_metrics"]>[number];
    const quantity = (value: number, unit: string): Metric => ({
      metric_slug: "quantity",
      value_text: null,
      value_numeric: value,
      unit_slug: unit,
      source: "worker_input",
    });
    const row = (id: string, workerId: string, metrics: Metric[], approved = false): JournalWindowEntryRow => ({
      id,
      worker_id: workerId,
      created_at: "2026-12-08T08:00:00.000Z",
      engagement_context_id: "ctx-1",
      workers: null,
      subject: { profile_id: "subject" },
      journal_entry_confirmations: approved
        ? [{ confirmation_scope: { decision: "approved" }, created_at: "2026-12-09T08:00:00.000Z", confirmer_role: "manager" }]
        : [],
      journal_entry_metrics: metrics,
    });
    const people = projectHoursByPerson(
      [
        // w1: five entries, none with a duration (one of them approved).
        row("a1", "w1", []),
        row("a2", "w1", []),
        row("a3", "w1", [], true),
        row("a4", "w1", [quantity(12, "square_meters")]),
        row("a5", "w1", []),
        // w2: 8 h approved, 2 days recorded in days, one entry without a duration.
        row("b1", "w2", [quantity(8, "hours")], true),
        row("b2", "w2", [quantity(2, "days")]),
        row("b3", "w2", []),
      ],
      TODAY,
      TODAY,
    );
    expect(people.find((p) => p.workerId === "w1")).toEqual({
      workerId: "w1",
      hours: 0,
      confirmedHours: 0,
      dayUnits: 0,
      entries: 5,
      entriesWithoutDuration: 5,
    });
    // Two days are never sixteen hours.
    expect(people.find((p) => p.workerId === "w2")).toEqual({
      workerId: "w2",
      hours: 8,
      confirmedHours: 8,
      dayUnits: 2,
      entries: 3,
      entriesWithoutDuration: 1,
    });
  });

  it("unread facts stay unknown", () => {
    const v = buildProjectTeamView(input({ tasks: null }));
    expect(v.people[0].recorded.kind).toBe("unknown");
    expect(v.people[0].planned.kind).toBe("unknown");
    expect(v.people[0].absence.kind).toBe("unknown");
    expect(v.people[0].openTasks).toBeNull();
    expect(v.figures.tasks).toBeNull();
  });

  it("a window without a shift pattern states its days and daily window, never an hour total", () => {
    // 1–31 March, 08:00–17:00: 31 calendar days, weekends included. Not 279 h.
    const march = plan({ startDate: "2027-03-01", endDate: "2027-03-31", startTime: "08:00", endTime: "17:00" });
    expect(plannedOf([march], TODAY, false)).toEqual({
      kind: "known",
      hours: null,
      hoursToDate: null,
      days: 31,
      windows: [{ from: "08:00", to: "17:00", days: 31 }],
      daysWithoutTimes: 0,
      atLeast: false,
    });
    const v = buildProjectTeamView(input({ plan: { applied: true, entries: [march] } as unknown as TeamViewInput["plan"] }));
    expect(v.figures.planRows).toEqual([
      { id: "e1", name: "Darbuotojas Nr. 1", from: "2027-03-01", to: "2027-03-31", days: 31, hours: null, window: { from: "08:00", to: "17:00" } },
    ]);
    expect(v.people[0].planned).toMatchObject({ hours: null, days: 31 });
  });

  it("hours are counted only on the days a shift pattern names", () => {
    // The same March, Monday to Friday: 23 working days of 9 hours.
    const weekdays = plan({
      startDate: "2027-03-01",
      endDate: "2027-03-31",
      startTime: "08:00",
      endTime: "17:00",
      recurrence: { kind: "weekly", days: [1, 2, 3, 4, 5] },
    });
    expect(plannedOf([weekdays], "2027-03-09", false)).toEqual({
      kind: "known",
      hours: 207,
      // 1–5 and 8–9 March.
      hoursToDate: 63,
      days: 23,
      windows: [],
      daysWithoutTimes: 0,
      atLeast: false,
    });
    const v = buildProjectTeamView(input({ plan: { applied: true, entries: [weekdays] } as unknown as TeamViewInput["plan"] }));
    expect(v.figures.planRows[0]).toMatchObject({ days: 23, hours: 207, window: null });
  });

  it("pattern hours, stated windows and days without times stay three separate facts", () => {
    const shifts = plan({ id: "e1", recurrence: { kind: "cycle", on: 2, off: 2, offset: 0 } }); // 9–12 Dec: 9, 10 worked
    const window = plan({ id: "e2" }); // 9–12 Dec, 08:00–16:00, no pattern
    const sameWindow = plan({ id: "e3", startDate: "2026-12-14", endDate: "2026-12-15" });
    const other = plan({ id: "e4", startDate: "2026-12-14", endDate: "2026-12-14", startTime: "07:00", endTime: "12:00" });
    const untimed = plan({ id: "e5", startTime: null, endTime: null, endDate: "2026-12-10" });
    expect(plannedOf([shifts, window, sameWindow, other, untimed], TODAY, true)).toEqual({
      kind: "known",
      hours: 16,
      hoursToDate: 16,
      days: 11,
      windows: [
        { from: "07:00", to: "12:00", days: 1 },
        { from: "08:00", to: "16:00", days: 6 },
      ],
      daysWithoutTimes: 2,
      atLeast: true,
    });
    expect(plannedOf([], TODAY, false)).toEqual({ kind: "none" });
    expect(plannedOf([], TODAY, true)).toEqual({ kind: "unknown" });
  });

  it("another project's plan is not this project's", () => {
    const v = buildProjectTeamView(
      input({ plan: { applied: true, entries: [plan({ projectId: "other" })] } as unknown as TeamViewInput["plan"] }),
    );
    expect(v.figures.planned).toEqual({ kind: "none" });
  });

  it("leave: now, none visible, and nothing said about the viewer's own", () => {
    const v = buildProjectTeamView(
      input({
        viewerProfileId: "u3",
        absences: {
          status: "ok",
          unavailability: [
            { workerId: "w1", item: { startDate: "2026-12-09", endDate: "2026-12-11" } },
            { workerId: "w2", item: { startDate: "2026-11-01", endDate: "2026-11-02" } },
          ],
        } as unknown as TeamViewInput["absences"],
      }),
    );
    expect(v.people.map((p) => p.absence.kind)).toEqual(["now", "noneVisible", "self"]);
  });

  it("a leave read cut at its ceiling: a row found is shown, no row is unknown, never 'none'", () => {
    const v = buildProjectTeamView(
      input({
        absences: {
          status: "ok",
          mayBeCut: true,
          unavailability: [
            { workerId: "w1", item: { startDate: "2026-12-09", endDate: "2026-12-11" } },
            // Only finished leave was read for this person.
            { workerId: "w2", item: { startDate: "2026-11-01", endDate: "2026-11-02" } },
          ],
        } as unknown as TeamViewInput["absences"],
      }),
    );
    expect(v.people.map((p) => p.absence)).toEqual([
      { kind: "now", from: "2026-12-09", to: "2026-12-11" },
      { kind: "unknown" },
      { kind: "unknown" },
    ]);
  });
});

describe("the move simulation is offered only where it has people to move (FN-11.3)", () => {
  it("names this project as the source and keeps the page's workspace", () => {
    expect(buildProjectTeamView(input()).moveHref).toBe("/dashboard/company/planning?move=p1#move-simulation");
    const bound = buildProjectTeamView(input({ bind: (href) => `${href}|org` }));
    expect(bound.moveHref).toBe("/dashboard/company/planning?move=p1#move-simulation|org");
  });
  it("no door without people, without a person the simulation can name, or on a completed project", () => {
    expect(buildProjectTeamView(input({ workers: [] })).moveHref).toBeNull();
    expect(buildProjectTeamView(input({ workers: [worker(1, { workerProfileId: "" })] })).moveHref).toBeNull();
    expect(buildProjectTeamView(input({ completed: true })).moveHref).toBeNull();
  });
  it("no door on a row merged into another project: the simulation does not list it", () => {
    expect(buildProjectTeamView(input({ merged: true })).moveHref).toBeNull();
    expect(buildProjectTeamView(input({ merged: true, bindMove: (href) => `${href}|own` })).moveHref).toBeNull();
    expect(buildProjectTeamView(input({ merged: false })).moveHref).not.toBeNull();
  });
  it("the door is bound to the project's own organization, the page's other links to the page's workspace", () => {
    const view = buildProjectTeamView(input({ bind: (href) => `${href}|page`, bindMove: (href) => `${href}|own` }));
    expect(view.moveHref).toBe("/dashboard/company/planning?move=p1#move-simulation|own");
    expect(view.planHref).toBe("/dashboard/company/planning#work-plan|page");
    expect(view.tasksHref).toBe("/dashboard/tasks?project=p1|page");
  });
});

describe("the person page is linked only where this viewer may open it", () => {
  it("follows the readable worker rows; unread falls back to a real worker row", () => {
    expect(buildProjectTeamView(input({ openable: new Set(["w1"]) })).people.map((p) => p.href)).toEqual([
      "/dashboard/people/w1",
      null,
      null,
    ]);
    const noRow = buildProjectTeamView(input({ openable: null, workers: [worker(1, { workerId: "u1" })] }));
    expect(noRow.people[0].href).toBeNull();
  });
});

describe("the role on this project", () => {
  it("belongs to a person with their own assignment; a person here through a team has none", () => {
    const v = buildProjectTeamView(
      input({
        workers: [worker(1), worker(2, { viaTeam: true })],
        roles: new Map([["w1", { assignmentId: "a1", role: "Meistras" }]]),
      }),
    );
    expect(v.people.map((p) => p.projectRole)).toEqual([{ assignmentId: "a1", role: "Meistras" }, undefined]);
    expect(buildProjectTeamView(input({ roles: null })).people[0]).not.toHaveProperty("projectRole");
  });
});
