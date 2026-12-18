import { describe, expect, it } from "vitest";

import type { WorkPlanEntry } from "@/lib/planning/work-plan-model";
import type { WorkerOps } from "@/lib/projects/operations-derive";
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
  });
});

describe("hours, plans, leave: unknown is never zero", () => {
  const hours = {
    allocated: { state: "measured", hours: 99, rows: 2 },
    journaled: {
      state: "measured",
      hours: 30,
      confirmedHours: 10,
      entries: 5,
      truncated: false,
      people: [{ workerId: "w1", hours: 18, confirmedHours: 10, entries: 3 }],
    },
  } as unknown as TeamViewInput["hours"];

  it("each person's own hours, the team log named as such, the remainder kept apart", () => {
    const v = buildProjectTeamView(input({ hours, workers: [worker(1), worker(2, { viaTeam: true }), worker(3)] }));
    expect(v.people[0].recorded).toEqual({ kind: "known", hours: 18, confirmedHours: 10, entries: 3, atLeast: false });
    expect(v.people[1].recorded).toEqual({ kind: "teamLog" });
    expect(v.people[2].recorded).toMatchObject({ kind: "known", entries: 0 });
    expect(v.figures.unnamedHours).toBe(12);
    // The organization's own ledger is named beside, never added.
    expect(v.figures.ledgerHours).toBe(99);
    expect(v.figures.recorded).toMatchObject({ hours: 30 });
  });

  it("unread facts stay unknown", () => {
    const v = buildProjectTeamView(input({ tasks: null }));
    expect(v.people[0].recorded.kind).toBe("unknown");
    expect(v.people[0].planned.kind).toBe("unknown");
    expect(v.people[0].absence.kind).toBe("unknown");
    expect(v.people[0].openTasks).toBeNull();
    expect(v.figures.tasks).toBeNull();
  });

  it("a plan is days times its hours, with days without times kept apart", () => {
    expect(plannedOf([plan({}), plan({ id: "e2", startTime: null, endTime: null, endDate: "2026-12-10" })], TODAY, false)).toEqual({
      kind: "known",
      hours: 32,
      hoursToDate: 16,
      days: 6,
      daysWithoutTimes: 2,
      atLeast: false,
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
