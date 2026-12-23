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
 * Recorded work that states no duration, or states it in days, is carried as
 * such beside the hours: it is work, never "0 hours".
 * Nothing here scores, orders by output or compares people.
 *
 * NO INVENTED HOURS. A plan gets an hour total only where its SHIFT PATTERN
 * names the working days and the entry states a daily window. A window with
 * no pattern states dates and a daily window; its calendar days are never
 * multiplied by a day length (the rule of `lib/planning/workload-model.ts`).
 */
import { playerInitials } from "@/lib/identity/player-identity";
import { moveSimulationHref } from "@/lib/navigation/cross-surface-doors";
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
      /** Work recorded in `days` units: its own figure, never turned into hours. */
      readonly dayUnits: number;
      readonly entries: number;
      /** Of `entries`: those that state no duration. Work that exists, with
       *  an unstated amount: never read as zero hours. */
      readonly entriesWithoutDuration: number;
      readonly atLeast: boolean;
    }
  /** The person works here through a team: the hours are in the team's log,
   *  which names nobody to this viewer. */
  | { readonly kind: "teamLog" }
  | { readonly kind: "unknown" };

/** A daily window as the plan states it, with the calendar days it covers. */
export interface PlannedWindow {
  readonly from: string;
  readonly to: string;
  readonly days: number;
}

export type PlannedHours =
  | {
      readonly kind: "known";
      /** Hours of the days a shift pattern names as working days and that
       *  carry a start and an end time; `null` = the plan has no such day. */
      readonly hours: number | null;
      /** The part of `hours` up to and including today. */
      readonly hoursToDate: number | null;
      /** Every planned day: shift days, and the calendar days of a window
       *  without a pattern. */
      readonly days: number;
      /** Windows WITHOUT a shift pattern that state a daily window: the
       *  calendar days and the window as stated, one row per distinct
       *  window. Never an hour total: which of those days are worked is not
       *  stated. */
      readonly windows: readonly PlannedWindow[];
      readonly daysWithoutTimes: number;
      readonly atLeast: boolean;
    }
  | { readonly kind: "none" }
  | { readonly kind: "unknown" };

export type PersonAbsence =
  | { readonly kind: "now" | "next"; readonly from: string; readonly to: string }
  /** No approved leave this viewer can read: not proof that there is none. */
  | { readonly kind: "noneVisible" }
  /** The read failed, or stopped at its ceiling with no row for the person. */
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
  /** The person's own (not a team's) assignment and the role stated on it.
   *  Absent = no own assignment, or roles are not in the database. */
  readonly projectRole?: ProjectPersonRole;
}

/** What a person does on ONE project, in the manager's words. A label. */
export interface ProjectPersonRole {
  readonly assignmentId: string;
  /** `null` = none stated. */
  readonly role: string | null;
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
  /** Only where the row's shift pattern names the working days. */
  readonly hours: number | null;
  readonly days: number;
  /** The daily window as stated, when the row has no hour total. */
  readonly window: { readonly from: string; readonly to: string } | null;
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
  readonly planHref: string;
  readonly hoursHref: string;
  /** The move simulation with this project as its source (FN-11.3), bound to
   *  the project's own organization. Null when there is nobody to move, or the
   *  simulation would not list the project: a completed one, or a row merged
   *  into another project. */
  readonly moveHref: string | null;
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
  /** Worker id → own assignment and role; absent / `null` = not read. */
  readonly roles?: ReadonlyMap<string, ProjectPersonRole> | null;
  /** Keeps the page's workspace on its links. */
  readonly bind: (href: string) => string;
  /** The project's status is `completed` (its roster is closed). */
  readonly completed?: boolean;
  /** The row is a duplicate merged into another project. */
  readonly merged?: boolean;
  /**
   * Binds the door to the move simulation. The simulation reads the ACTIVE
   * organization workspace, so its door names the project's OWN organization
   * whichever workspace this page was opened in; the planning page's gate then
   * offers the switch before any read. Absent = `bind`.
   */
  readonly bindMove?: (href: string) => string;
}

const LIVE_STAGE: ReadonlySet<StageStatus> = new Set<StageStatus>(["planned", "in_progress", "blocked"]);
const round1 = (n: number) => Math.round(n * 10) / 10;
const dayOf = (iso: string | null): string | null => (iso ? iso.slice(0, 10) : null);

function minutesOf(time: string | null): number | null {
  const m = time ? /^(\d{2}):(\d{2})$/.exec(time) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Hours of ONE planned day, or null when the plan names no times. THE one
 *  reading of a plan's daily window (also the team's period view). */
export function dayHoursOf(e: Pick<WorkPlanEntry, "startTime" | "endTime">): number | null {
  const a = minutesOf(e.startTime);
  const b = minutesOf(e.endTime);
  return a !== null && b !== null && b > a ? (b - a) / 60 : null;
}

/** PURE: what ONE plan entry states. An hour total only where the entry's
 *  shift pattern names the working days; a window without a pattern keeps its
 *  calendar days and its daily window apart. */
export function planFactsOf(
  e: Pick<WorkPlanEntry, "startDate" | "endDate" | "startTime" | "endTime" | "recurrence">,
  /** Count only the days inside this window (a period view); absent = the
   *  whole plan window, which is every earlier caller. */
  clip?: { readonly startDate: string; readonly endDate: string },
): {
  readonly days: number;
  /** The stated daily window in hours; null = the entry names no times. */
  readonly perDay: number | null;
  /** True when a shift pattern names the working days, so `days` are worked. */
  readonly worked: boolean;
} {
  const pattern = e.recurrence ?? null;
  return { days: countShiftDays(pattern, e.startDate, e.endDate, clip), perDay: dayHoursOf(e), worked: pattern !== null };
}

/** PURE: what a set of plan entries adds up to. */
export function plannedOf(entries: readonly WorkPlanEntry[], todayIso: string, atLeast: boolean): PlannedHours {
  if (entries.length === 0) return atLeast ? { kind: "unknown" } : { kind: "none" };
  const today = todayIso.slice(0, 10);
  let hours = 0;
  let toDate = 0;
  let summed = false;
  let days = 0;
  let daysWithoutTimes = 0;
  const windows = new Map<string, PlannedWindow>();
  for (const e of entries) {
    const f = planFactsOf(e);
    days += f.days;
    if (f.perDay === null || !e.startTime || !e.endTime) {
      daysWithoutTimes += f.days;
    } else if (!f.worked) {
      const key = `${e.startTime}-${e.endTime}`;
      windows.set(key, { from: e.startTime, to: e.endTime, days: (windows.get(key)?.days ?? 0) + f.days });
    } else {
      summed = true;
      hours += f.days * f.perDay;
      if (e.startDate <= today) {
        toDate += f.perDay * countShiftDays(e.recurrence ?? null, e.startDate, e.endDate < today ? e.endDate : today);
      }
    }
  }
  return {
    kind: "known",
    hours: summed ? round1(hours) : null,
    hoursToDate: summed ? round1(toDate) : null,
    days,
    windows: [...windows.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)),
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
  // Oldest first and bounded: past its ceiling the read says nothing about a
  // person it has no current row for.
  if (!next) return input.absences.mayBeCut ? { kind: "unknown" } : { kind: "noneVisible" };
  return { kind: next.from <= today ? "now" : "next", ...next };
}

/** PURE: the whole view from the page's own reads. */
export function buildProjectTeamView(input: TeamViewInput): ProjectTeamView {
  const { projectId, bind } = input;
  const today = input.todayIso.slice(0, 10);

  const tasksRead = input.tasks?.status === "ok" && !input.tasks.error ? input.tasks : null;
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
      ? tasksRead !== null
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
    // Who it is could not be read (`placementKnown` is false): the person is
    // neither placed nor counted as somebody from outside the project.
    if (!profile && input.responsible === null) continue;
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
      // The journal read is oldest first and stops at its ceiling: a person
      // with no row in a cut read may have every entry past it (unknown).
      const recorded: RecordedHours =
        !journaled || (!h && !w.viaTeam && journaled.truncated)
          ? { kind: "unknown" }
          : w.viaTeam && !h
            ? { kind: "teamLog" }
            : {
                kind: "known",
                hours: h?.hours ?? 0,
                confirmedHours: h?.confirmedHours ?? 0,
                dayUnits: h?.dayUnits ?? 0,
                entries: h?.entries ?? 0,
                entriesWithoutDuration: h?.entriesWithoutDuration ?? 0,
                // A team member may have more in the team's log.
                atLeast: journaled.truncated || w.viaTeam === true,
              };
      const mayOpen = input.openable ? input.openable.has(w.workerId) : w.workerId !== w.workerProfileId;
      const projectRole = input.roles?.get(w.workerId);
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
        openTasks: tasksRead ? openTasks.filter((t) => holdersOf(t).includes(w.workerProfileId)).map(viewTask) : null,
        recorded,
        planned: plannedFor(planEntries.filter((e) => e.workerId === w.workerId)),
        absence: absenceOf(w.workerProfileId, w.workerId, input),
        checklist: w.readinessItems.map((i) => ({ label: i.label, status: i.status })),
        docsMissing: w.docsMissing,
        confirmedSkills: w.confirmedSkills,
        openReviewItems: w.openReviewItems,
        lastEntryDay: dayOf(w.lastActivity),
        ...(projectRole ? { projectRole } : {}),
      };
    });

  const tree = countTaskTree(tasks);
  const namedHours = people.reduce((n, p) => n + (p.recorded.kind === "known" ? p.recorded.hours : 0), 0);
  // One per tile the view draws: a stage nobody holds, a task nobody was given.
  const openPlaces = placementKnown
    ? lanes.filter((l) => l.needsPerson).length + lanes.reduce((n, l) => n + l.openTasks.length, 0) + looseNoStage.length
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
            dayUnits: journaled.dayUnits,
            entries: journaled.entries,
            entriesWithoutDuration: journaled.entriesWithoutDuration,
            atLeast: journaled.truncated,
          }
        : { kind: "unknown" },
      unnamedHours: journaled ? Math.max(0, round1(journaled.hours - namedHours)) : 0,
      planned: plannedFor(planEntries),
      planRows: planEntries.map((e) => {
        const f = planFactsOf(e);
        const hours = f.worked && f.perDay !== null ? round1(f.days * f.perDay) : null;
        return {
          id: e.id,
          name: e.workerName,
          from: e.startDate,
          to: e.endDate,
          days: f.days,
          hours,
          window: hours === null && f.perDay !== null && e.startTime && e.endTime ? { from: e.startTime, to: e.endTime } : null,
        };
      }),
      ledgerHours: input.hours?.allocated.state === "measured" && input.hours.allocated.rows > 0 ? round1(input.hours.allocated.hours) : null,
      tasks: tasksRead ? { done: tree.done, total: tree.total, atLeast: tasksCut } : null,
      taskRows: [...tasks].filter((t) => leaves.has(t.id)).sort((a, b) => Number(a.status === "done") - Number(b.status === "done")).map(viewTask),
    },
    tasksHref: bind(`/dashboard/tasks?project=${projectId}`),
    planHref: bind("/dashboard/company/planning#work-plan"),
    hoursHref: bind("/dashboard/hours"),
    // The simulation moves people it can name (a profile id), as its own read
    // does, and lists unfinished projects that are not merged duplicates.
    moveHref:
      !input.completed && !input.merged && input.workers.some((w) => w.workerProfileId !== "")
        ? (input.bindMove ?? bind)(moveSimulationHref(projectId))
        : null,
  };
}
