/**
 * THE PROJECT'S TEAM BY STAGE — pure, client-safe model (owner vision V, X,
 * XVIII). A PROJECTION over rows the manager's project page already reads: no
 * IO, no stored state, no write.
 *
 *   lane      a project stage with the people who really hold work in it: an
 *             OPEN task of that stage (their own, or their team's), or the
 *             stage names them as responsible
 *   unplaced  people on the project with neither
 *   open      a live stage nobody holds, or an open task nobody was given
 *   figures   people, recorded / planned hours, finished / all tasks
 *
 * UNKNOWN IS NEVER ZERO (SEP-7). A read that failed, or was cut at its limit,
 * makes the figure unknown or "at least"; no stage is called empty unless
 * every read that could name its people answered. Plans (`work_plan_entries`)
 * and recorded work (`journal_entries`) are separate figures, never summed.
 * Nothing here scores, orders by output or compares people.
 */
import { playerInitials } from "@/lib/identity/player-identity";
import type { EmployerAvailabilityResult } from "@/lib/planning/employer-availability";
import { countShiftDays } from "@/lib/planning/shift-pattern";
import type { WorkPlanReadResult } from "@/lib/planning/work-plan";
import type { WorkPlanEntry } from "@/lib/planning/work-plan-model";
import type { ReadinessStatus, WorkerOps } from "@/lib/projects/operations-derive";
import { collectCountableLeaves, countTaskTree } from "@/lib/projects/progress-model";
import type { ProjectHoursSideBySide } from "@/lib/projects/project-hours";
import { teamsByPerson } from "@/lib/projects/project-page-teams";
import { personTimelineHref, stageTimelineHref, taskTimelineHref } from "@/lib/projects/stage-gantt";
import type { ProjectStage, ProjectStagesData, StageStatus } from "@/lib/projects/stages-model";
import type { TeamAssignmentRow } from "@/lib/projects/team-assignment-model";
import {
  WORK_TASK_READ_LIMIT,
  isOpen,
  type MyTasksResult,
  type WorkTask,
  type WorkTaskStatus,
} from "@/lib/tasks/task-model";

/** Rows a records list shows; the rest is counted and one link away. */
export const TEAM_VIEW_LIST_MAX = 30;

export interface TeamViewTask {
  readonly id: string;
  readonly title: string;
  readonly status: WorkTaskStatus;
  readonly dueDay: string | null;
  readonly overdue: boolean;
  readonly href: string;
}

export type RecordedHours =
  | {
      readonly kind: "known";
      readonly hours: number;
      readonly confirmedHours: number;
      readonly entries: number;
      readonly atLeast: boolean;
    }
  /** The person works here through a team: the hours are in the team's log,
   *  which names nobody to this viewer. */
  | { readonly kind: "teamLog" }
  | { readonly kind: "unknown" };

export type PlannedHours =
  | {
      readonly kind: "known";
      /** Days that carry a start and an end time; `null` = none of them does. */
      readonly hours: number | null;
      /** The part of `hours` up to and including today. */
      readonly hoursToDate: number | null;
      readonly days: number;
      readonly daysWithoutTimes: number;
      readonly atLeast: boolean;
    }
  | { readonly kind: "none" }
  | { readonly kind: "unknown" };

export type PersonAbsence =
  | { readonly kind: "now" | "next"; readonly from: string; readonly to: string }
  /** No approved leave this viewer can read: not proof that there is none. */
  | { readonly kind: "noneVisible" }
  | { readonly kind: "unknown" }
  /** The viewer: the employer read leaves the caller's own leave out. */
  | { readonly kind: "self" };

export interface TeamViewPerson {
  readonly workerId: string;
  readonly profileId: string;
  readonly name: string;
  readonly initials: string;
  readonly photoUrl: string | null;
  readonly profession: string;
  readonly teams: readonly (string | null)[];
  /** The person page, only when this viewer may open it. */
  readonly href: string | null;
  readonly responsibleFor: readonly string[];
  /** Open tasks; `null` = the tasks could not be read. */
  readonly openTasks: readonly TeamViewTask[] | null;
  readonly recorded: RecordedHours;
  readonly planned: PlannedHours;
  readonly absence: PersonAbsence;
  readonly checklist: readonly { readonly label: string; readonly status: ReadinessStatus }[];
  readonly docsMissing: number;
  readonly confirmedSkills: number | null;
  readonly openReviewItems: number | null;
  readonly lastEntryDay: string | null;
}

export interface TeamViewLane {
  readonly id: string;
  readonly name: string;
  readonly status: StageStatus;
  readonly start: string | null;
  readonly end: string | null;
  readonly peopleIds: readonly string[];
  /** Holders of work here who are not on this project's team list. */
  readonly outside: number;
  readonly openTasks: readonly TeamViewTask[];
  /** A live stage nobody holds (and no loose task already says so). */
  readonly needsPerson: boolean;
  readonly href: string;
  /** The existing task form with this project and stage chosen. */
  readonly assignHref: string;
}

export interface TeamViewPlanRow {
  readonly id: string;
  readonly name: string | null;
  readonly from: string;
  readonly to: string;
  readonly hours: number | null;
  readonly days: number;
}

export interface ProjectTeamView {
  readonly people: readonly TeamViewPerson[];
  readonly lanes: readonly TeamViewLane[];
  /** Finished and cancelled stages nobody holds work in any more. */
  readonly closedStages: readonly { readonly id: string; readonly name: string; readonly status: StageStatus; readonly href: string }[];
  readonly hasStages: boolean;
  readonly unplacedIds: readonly string[];
  /** Open tasks with neither a person nor a stage. */
  readonly looseTasks: readonly TeamViewTask[];
  /** False when a read that says who is where failed or was cut. */
  readonly placementKnown: boolean;
  readonly openPlaces: number | null;
  readonly figures: {
    readonly recorded: RecordedHours;
    /** Recorded hours with no person's line here: the team log, and people
     *  who are no longer on the project. */
    readonly unnamedHours: number;
    readonly planned: PlannedHours;
    readonly planRows: readonly TeamViewPlanRow[];
    /** The organization's own hour records — a second ledger, never added. */
    readonly ledgerHours: number | null;
    readonly tasks: { readonly done: number; readonly total: number; readonly atLeast: boolean } | null;
    readonly taskRows: readonly TeamViewTask[];
  };
  readonly tasksHref: string;
  readonly assignPeopleHref: string;
  readonly planHref: string;
  readonly hoursHref: string;
}

export interface TeamViewInput {
  readonly projectId: string;
  readonly todayIso: string;
  readonly viewerProfileId: string;
  readonly workers: readonly WorkerOps[];
  readonly professionOf: (workerId: string) => string;
  readonly stages: ProjectStagesData | null;
  readonly tasks: MyTasksResult | null;
  /** `null` = the team assignments could not be read. */
  readonly teams: readonly TeamAssignmentRow[] | null;
  /** engagement id → profile id; `null` = not readable. */
  readonly responsible: ReadonlyMap<string, string> | null;
  readonly hours: ProjectHoursSideBySide | null;
  readonly plan: WorkPlanReadResult | null;
  readonly absences: EmployerAvailabilityResult | null;
  readonly photos: ReadonlyMap<string, string | null>;
  /** Worker ids whose person page this viewer may open; `null` = not read. */
  readonly openable: ReadonlySet<string> | null;
  /** Keeps the page's workspace on its links. */
  readonly bind: (href: string) => string;
}

const LIVE_STAGE: ReadonlySet<StageStatus> = new Set<StageStatus>(["planned", "in_progress", "blocked"]);
const round1 = (n: number) => Math.round(n * 10) / 10;
const dayOf = (iso: string | null): string | null => (iso ? iso.slice(0, 10) : null);

function minutesOf(time: string | null): number | null {
  const m = time ? /^(\d{2}):(\d{2})$/.exec(time) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Hours of ONE planned day, or null when the plan names no times. */
function dayHoursOf(e: WorkPlanEntry): number | null {
  const a = minutesOf(e.startTime);
  const b = minutesOf(e.endTime);
  return a !== null && b !== null && b > a ? (b - a) / 60 : null;
}

/** PURE: what a set of plan entries adds up to. */
export function plannedOf(entries: readonly WorkPlanEntry[], todayIso: string, atLeast: boolean): PlannedHours {
  if (entries.length === 0) return atLeast ? { kind: "unknown" } : { kind: "none" };
  let hours = 0;
  let toDate = 0;
  let days = 0;
  let daysWithoutTimes = 0;
  for (const e of entries) {
    const n = countShiftDays(e.recurrence ?? null, e.startDate, e.endDate);
    days += n;
    const perDay = dayHoursOf(e);
    if (perDay === null) {
      daysWithoutTimes += n;
      continue;
    }
    hours += n * perDay;
    if (e.startDate <= todayIso) {
      toDate += perDay * countShiftDays(e.recurrence ?? null, e.startDate, e.endDate < todayIso ? e.endDate : todayIso);
    }
  }
  const timed = days > daysWithoutTimes;
  return {
    kind: "known",
    hours: timed ? round1(hours) : null,
    hoursToDate: timed ? round1(toDate) : null,
    days,
    daysWithoutTimes,
    atLeast,
  };
}

function absenceOf(profileId: string, workerId: string, input: TeamViewInput): PersonAbsence {
  if (profileId === input.viewerProfileId) return { kind: "self" };
  if (input.absences?.status !== "ok") return { kind: "unknown" };
  const today = input.todayIso.slice(0, 10);
  const next = input.absences.unavailability
    .filter((u) => u.workerId === workerId && u.item.startDate)
    .map((u) => ({ from: u.item.startDate!.slice(0, 10), to: (u.item.endDate ?? u.item.startDate!).slice(0, 10) }))
    .filter((r) => r.to >= today)
    .sort((a, b) => a.from.localeCompare(b.from))[0];
  if (!next) return { kind: "noneVisible" };
  return { kind: next.from <= today ? "now" : "next", ...next };
}

/** PURE: the whole view from the page's own reads. */
export function buildProjectTeamView(input: TeamViewInput): ProjectTeamView {
  const { projectId, bind } = input;
  const today = input.todayIso.slice(0, 10);

  const tasksRead = input.tasks?.status === "ok" && !input.tasks.error ? input.tasks : null;
  const tasksAbsent = input.tasks?.status === "needs-migration";
  const tasks: readonly WorkTask[] = tasksRead
    ? tasksRead.tasks.filter((t) => t.projectId === null || t.projectId === projectId)
    : [];
  const tasksCut = (tasksRead?.tasks.length ?? 0) >= WORK_TASK_READ_LIMIT;

  const stagesKnown = input.stages !== null && (!input.stages.applied || !input.stages.error);
  const stages: readonly ProjectStage[] =
    input.stages?.applied && !input.stages.error
      ? [...input.stages.stages].sort((a, b) => a.stageOrder - b.stageOrder || a.name.localeCompare(b.name))
      : [];
  const namesResponsible = stages.some((s) => s.responsibleEngagementId);
  const placementKnown =
    stagesKnown &&
    input.teams !== null &&
    (stages.length === 0
      ? tasksRead !== null || tasksAbsent
      : tasksRead !== null && tasksRead.structure === true) &&
    (!namesResponsible || input.responsible !== null) &&
    !tasksCut;

  // ── who holds what ──────────────────────────────────────────────────────
  const byProfile = new Map(input.workers.filter((w) => w.workerProfileId).map((w) => [w.workerProfileId, w.workerId] as const));
  const teamHolders = new Map<string, string[]>();
  for (const row of input.teams ?? []) {
    if (!row.taskId || row.projectId !== projectId) continue;
    teamHolders.set(row.taskId, [...(teamHolders.get(row.taskId) ?? []), ...row.members.map((m) => m.profileId)]);
  }
  const holdersOf = (t: WorkTask): string[] => [
    ...new Set([...(t.assigneeProfileId ? [t.assigneeProfileId] : []), ...(teamHolders.get(t.id) ?? [])]),
  ];
  const hasHolder = (t: WorkTask) => t.assigneeProfileId !== null || teamHolders.has(t.id);

  const taskById = new Map(tasks.map((t) => [t.id, t] as const));
  /** A subtask without its own stage belongs to its parent's. */
  const stageOf = (t: WorkTask): string | null => {
    let at: WorkTask | undefined = t;
    for (let i = 0; at && i < 8; i++) {
      if (at.stageId) return at.stageId;
      at = at.parentTaskId ? taskById.get(at.parentTaskId) : undefined;
    }
    return null;
  };
  const leaves = new Set(collectCountableLeaves(tasks).leaves.map((t) => t.id));
  const viewTask = (t: WorkTask): TeamViewTask => {
    const dueDay = dayOf(t.dueAt);
    return {
      id: t.id,
      title: t.title,
      status: t.status,
      dueDay,
      overdue: isOpen(t.status) && dueDay !== null && dueDay < today,
      href: bind(taskTimelineHref(projectId, t.id)),
    };
  };

  const openTasks = tasks.filter((t) => isOpen(t.status));
  const stageIds = new Set(stages.map((s) => s.id));
  const held = new Map<string, Set<string>>();
  const outside = new Map<string, Set<string>>();
  const loose = new Map<string, WorkTask[]>();
  const looseNoStage: WorkTask[] = [];
  const place = (stageId: string, profileId: string) => {
    const worker = byProfile.get(profileId);
    const into = worker ? held : outside;
    into.set(stageId, (into.get(stageId) ?? new Set()).add(worker ?? profileId));
  };
  for (const t of openTasks) {
    const own = stageOf(t);
    const stageId = own && stageIds.has(own) ? own : null;
    if (stageId) for (const p of holdersOf(t)) place(stageId, p);
    if (hasHolder(t) || !leaves.has(t.id)) continue;
    if (stageId) loose.set(stageId, [...(loose.get(stageId) ?? []), t]);
    else looseNoStage.push(t);
  }
  const responsibleFor = new Map<string, string[]>();
  for (const s of stages) {
    if (!s.responsibleEngagementId || !LIVE_STAGE.has(s.status)) continue;
    const profile = input.responsible?.get(s.responsibleEngagementId);
    place(s.id, profile ?? `engagement:${s.responsibleEngagementId}`);
    const worker = profile ? byProfile.get(profile) : undefined;
    if (worker) responsibleFor.set(worker, [...(responsibleFor.get(worker) ?? []), s.name]);
  }

  const order = new Map(
    [...input.workers].sort((a, b) => a.name.localeCompare(b.name)).map((w, i) => [w.workerId, i] as const),
  );
  const inOrder = (ids: Iterable<string>) => [...ids].sort((a, b) => order.get(a)! - order.get(b)!);

  const lanes: TeamViewLane[] = [];
  const closedStages: ProjectTeamView["closedStages"][number][] = [];
  for (const s of stages) {
    const people = held.get(s.id);
    const others = outside.get(s.id)?.size ?? 0;
    const tasksHere = loose.get(s.id) ?? [];
    const href = bind(stageTimelineHref(projectId, s.id));
    if (!LIVE_STAGE.has(s.status) && !people && others === 0 && tasksHere.length === 0) {
      closedStages.push({ id: s.id, name: s.name, status: s.status, href });
      continue;
    }
    lanes.push({
      id: s.id,
      name: s.name,
      status: s.status,
      start: dayOf(s.actualStart ?? s.plannedStart),
      end: dayOf(s.actualEnd ?? s.plannedEnd),
      peopleIds: inOrder(people ?? []),
      outside: others,
      openTasks: tasksHere.map(viewTask),
      needsPerson: placementKnown && LIVE_STAGE.has(s.status) && !people && others === 0 && tasksHere.length === 0,
      href,
      assignHref: bind(`/dashboard/tasks?project=${projectId}&stage=${s.id}&create=1#tasks-create`),
    });
  }
  const placed = new Set(lanes.flatMap((l) => l.peopleIds));

  // ── figures ─────────────────────────────────────────────────────────────
  const journaled = input.hours?.journaled.state === "measured" ? input.hours.journaled : null;
  const personHours = new Map((journaled?.people ?? []).map((p) => [p.workerId, p] as const));
  const planRead = input.plan?.applied && !input.plan.readFailed ? input.plan : null;
  const planCut = planRead?.mayBeCut === true;
  const planEntries = planRead ? planRead.entries.filter((e) => e.projectId === projectId && e.status === "planned") : [];
  const plannedFor = (entries: readonly WorkPlanEntry[]): PlannedHours =>
    planRead ? plannedOf(entries, today, planCut) : input.plan && !input.plan.applied ? { kind: "none" } : { kind: "unknown" };

  const teamNames = teamsByPerson(input.teams ?? []);
  const people: TeamViewPerson[] = [...input.workers]
    .sort((a, b) => order.get(a.workerId)! - order.get(b.workerId)!)
    .map((w) => {
      const h = personHours.get(w.workerId);
      const recorded: RecordedHours = !journaled
        ? { kind: "unknown" }
        : w.viaTeam && !h
          ? { kind: "teamLog" }
          : {
              kind: "known",
              hours: h?.hours ?? 0,
              confirmedHours: h?.confirmedHours ?? 0,
              entries: h?.entries ?? 0,
              // A team member may have more in the team's log.
              atLeast: journaled.truncated || w.viaTeam === true,
            };
      const mayOpen = input.openable ? input.openable.has(w.workerId) : w.workerId !== w.workerProfileId;
      return {
        workerId: w.workerId,
        profileId: w.workerProfileId,
        name: w.name,
        initials: playerInitials(w.name),
        photoUrl: input.photos.get(w.workerId) ?? null,
        profession: input.professionOf(w.workerId),
        teams: teamNames.get(w.workerProfileId) ?? teamNames.get(w.workerId) ?? [],
        href: mayOpen ? bind(personTimelineHref(w.workerId)!) : null,
        responsibleFor: responsibleFor.get(w.workerId) ?? [],
        openTasks: tasksRead ? openTasks.filter((t) => holdersOf(t).includes(w.workerProfileId)).map(viewTask) : tasksAbsent ? [] : null,
        recorded,
        planned: plannedFor(planEntries.filter((e) => e.workerId === w.workerId)),
        absence: absenceOf(w.workerProfileId, w.workerId, input),
        checklist: w.readinessItems.map((i) => ({ label: i.label, status: i.status })),
        docsMissing: w.docsMissing,
        confirmedSkills: w.confirmedSkills,
        openReviewItems: w.openReviewItems,
        lastEntryDay: dayOf(w.lastActivity),
      };
    });

  const tree = countTaskTree(tasks);
  const namedHours = people.reduce((n, p) => n + (p.recorded.kind === "known" ? p.recorded.hours : 0), 0);
  const openPlaces = placementKnown
    ? (people.length === 0 ? 1 : 0) + lanes.filter((l) => l.needsPerson).length + lanes.reduce((n, l) => n + l.openTasks.length, 0) + looseNoStage.length
    : null;

  return {
    people,
    lanes,
    closedStages,
    hasStages: stages.length > 0,
    unplacedIds: people.filter((p) => !placed.has(p.workerId)).map((p) => p.workerId),
    looseTasks: looseNoStage.map(viewTask),
    placementKnown,
    openPlaces,
    figures: {
      recorded: journaled
        ? {
            kind: "known",
            hours: round1(journaled.hours),
            confirmedHours: round1(journaled.confirmedHours),
            entries: journaled.entries,
            atLeast: journaled.truncated,
          }
        : { kind: "unknown" },
      unnamedHours: journaled ? Math.max(0, round1(journaled.hours - namedHours)) : 0,
      planned: plannedFor(planEntries),
      planRows: planEntries.map((e) => {
        const days = countShiftDays(e.recurrence ?? null, e.startDate, e.endDate);
        const perDay = dayHoursOf(e);
        return { id: e.id, name: e.workerName, from: e.startDate, to: e.endDate, days, hours: perDay === null ? null : round1(perDay * days) };
      }),
      ledgerHours: input.hours?.allocated.state === "measured" && input.hours.allocated.rows > 0 ? round1(input.hours.allocated.hours) : null,
      tasks: tasksRead ? { done: tree.done, total: tree.total, atLeast: tasksCut } : tasksAbsent ? { done: 0, total: 0, atLeast: false } : null,
      taskRows: [...tasks].filter((t) => leaves.has(t.id)).sort((a, b) => Number(a.status === "done") - Number(b.status === "done")).map(viewTask),
    },
    tasksHref: bind(`/dashboard/tasks?project=${projectId}`),
    assignPeopleHref: bind("/dashboard/projects#assign-worker"),
    planHref: bind("/dashboard/company/planning#work-plan"),
    hoursHref: bind("/dashboard/hours"),
  };
}
