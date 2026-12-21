"use server";

import "server-only";

import { getWorkspaceContext } from "@/lib/company/active-organization";
import { getTeamBrigadesData } from "@/lib/company/team-brigades";
import { getEmployerWorkerAvailability, unavailabilityOverlaps } from "@/lib/planning/employer-availability";
import { checkWorkersReservation } from "@/lib/planning/worker-reservation";
import { readMoveSourceStanding } from "@/lib/projects/move-source-standing";
import { sourceTeamSide, staysOnSourceThroughTeam } from "@/lib/projects/move-source-standing-model";
import { deriveProjectReadinessRatio } from "@/lib/projects/operations-centre-model";
import { getProjectOperations } from "@/lib/projects/operations";
import { sameProfileSet } from "@/lib/projects/project-square-model";
import { loadProjectsForResult } from "@/lib/projects/project-workspace";
import { suggestedReadinessItemKeys } from "@/lib/projects/readiness-items";
import { getProjectTeamAssignments } from "@/lib/projects/team-assignment";
import { createClient } from "@/lib/supabase/server";
import { OPEN_WORK_TASK_STATUSES, WORK_TASK_READ_LIMIT, type WorkTask } from "@/lib/tasks/task-model";
import { listProjectTasks } from "@/lib/tasks/tasks";
import type { ReservationVerdict } from "@/lib/workforce/commitment-reservation";
import { readWorkerSkillReadings } from "@/lib/workforce/workforce";

import { isStaleWorkspaceContext } from "./dispatch-core";
import { deriveGroupMove, hasWorkerRecord, mayStayThroughTeam, teamsOnProject } from "./project-group-move-model";
import {
  GROUP_MOVE_PEOPLE_LIMIT,
  type GroupMovePeopleResult,
  type GroupMoveProjectsResult,
  type GroupMoveWhatIfResult,
  type MoveOptionsResult,
  type MoveProjectOption,
  type MoveWhatIfResult,
  type MoveWorkerOption,
} from "./project-move-contract";

/** Bounded: the what-if reads every project's operations once. */
const MOVE_PROJECT_LIMIT = 12;

/**
 * §11 (owner contract 2026-09-04): "MOVE PERSON PROJECT X → PROJECT Y — show
 * consequences on BOTH sides; only confirmation changes canonical state."
 *
 * The options: the company's projects (the SAME list the panel shows) and
 * every ACTIVE assignment on them, read through the operations centre's own
 * read (`getProjectOperations`, RLS-scoped: a project the caller may not
 * manage answers null and is skipped). No new table, no cached roster.
 */
export async function loadProjectMoveOptionsForChat(): Promise<MoveOptionsResult> {
  const list = await loadProjectsForResult();
  if (list.kind === "no-company-context") return { kind: "no-company" };
  if (list.kind === "blocked") return { kind: "unavailable" };
  if (list.kind === "empty") return { kind: "ok", workers: [], projects: [] };

  const projects: MoveProjectOption[] = [];
  const workers: MoveWorkerOption[] = [];
  for (const row of list.projects.slice(0, MOVE_PROJECT_LIMIT)) {
    const ops = await getProjectOperations(row.projectId);
    if (!ops) continue;
    projects.push({
      projectId: row.projectId,
      title: row.title,
      city: ops.project.city,
      country: ops.project.country,
      headcount: ops.workers.length,
      startDate: ops.project.startDate,
      endDate: ops.project.endDate,
    });
    for (const w of ops.workers) {
      workers.push({
        workerProfileId: w.workerProfileId,
        workerId: w.workerId,
        name: w.name,
        projectId: row.projectId,
        projectTitle: row.title,
      });
    }
  }
  return { kind: "ok", workers, projects };
}

/**
 * The consequences of moving ONE person from project X to project Y, each
 * from a canonical read the operations centre already performs:
 *   - headcount on both sides (active assignments ± 1);
 *   - the person's OPEN work packages on X (`listProjectTasks`, assignee) —
 *     they are not reassigned by a move, so the manager sees what stays;
 *   - the per-project readiness checklist: X's checked/total for this person,
 *     Y's starts empty (the default item set);
 *   - unavailability spans overlapping Y's dates (the employer leave model);
 *   - whether the country changes (document requirements differ by country);
 *   - how the person stands on X, by the one classifier the confirm refuses
 *     by: only through a team → no move is offered (`via-team-only`); also
 *     through a team → they stay on X through it; team rows unread → whether
 *     they stay is not known (null), never "they leave".
 * Nothing is written. A source that does not answer yields null, said as such.
 */
export async function loadProjectMoveWhatIfForChat(input: {
  workerProfileId: string;
  fromProjectId: string;
  toProjectId: string;
}): Promise<MoveWhatIfResult> {
  const workerProfileId = String(input.workerProfileId ?? "").trim();
  const fromProjectId = String(input.fromProjectId ?? "").trim();
  const toProjectId = String(input.toProjectId ?? "").trim();
  if (!workerProfileId || !fromProjectId || !toProjectId || fromProjectId === toProjectId) {
    return { kind: "not-found" };
  }

  const [from, to] = await Promise.all([getProjectOperations(fromProjectId), getProjectOperations(toProjectId)]);
  if (!from || !to) return { kind: "unavailable" };
  const worker = from.workers.find((w) => w.workerProfileId === workerProfileId);
  if (!worker) return { kind: "not-found" };
  // A one-person move ends the INDIVIDUAL assignment only. Someone on the
  // source only through a team is not moved here (the move would leave them on
  // both projects): said, with the project page where the team is changed.
  const standing = await readMoveSourceStanding(fromProjectId, workerProfileId);
  if (standing.kind === "unavailable") return { kind: "unavailable" };
  if (standing.kind === "absent") return { kind: "not-found" };
  if (standing.kind === "team-only") {
    return {
      kind: "via-team-only",
      workerName: worker.name,
      fromProjectId,
      fromTitle: from.project.title ?? "",
      teams: standing.teams,
    };
  }
  const stays = staysOnSourceThroughTeam(standing);
  const staysViaTeams = standing.kind === "both" ? standing.teams : stays === null ? null : [];
  const alreadyThere = to.workers.some((w) => w.workerProfileId === workerProfileId);

  const [tasks, availability] = await Promise.all([listProjectTasks(fromProjectId), getEmployerWorkerAvailability()]);
  const openTasksForWorker =
    tasks.status === "ok"
      ? tasks.tasks.filter(
          (t) =>
            (OPEN_WORK_TASK_STATUSES as readonly string[]).includes(t.status) &&
            t.assigneeProfileId === workerProfileId,
        ).length
      : 0;

  const ratio = deriveProjectReadinessRatio([worker]);

  let unavailabilitySpans: number | null = null;
  if (availability.status === "ok" && to.project.startDate && to.project.endDate) {
    const window = { startDate: to.project.startDate, endDate: to.project.endDate };
    unavailabilitySpans = availability.unavailability.filter(
      (u) => u.workerId === worker.workerId && unavailabilityOverlaps(window, u.item),
    ).length;
  }

  return {
    kind: "ok",
    whatIf: {
      workerName: worker.name,
      workerProfileId,
      from: {
        projectId: fromProjectId,
        title: from.project.title ?? "",
        country: from.project.country,
        headcountBefore: from.workers.length,
        // Still on the source through a team: the headcount does not drop.
        // Not known whether a team keeps them: the "after" is not known.
        headcountAfter: stays === null ? null : Math.max(0, from.workers.length - 1) + (stays ? 1 : 0),
        openTasksForWorker,
        readinessChecked: ratio.checked,
        readinessTotal: ratio.total,
        staysViaTeams,
      },
      to: {
        projectId: toProjectId,
        title: to.project.title ?? "",
        country: to.project.country,
        headcountBefore: to.workers.length,
        headcountAfter: alreadyThere ? to.workers.length : to.workers.length + 1,
        startDate: to.project.startDate,
        endDate: to.project.endDate,
        // How many rows the target project would SUGGEST to agree — not a
        // universal list; A1 / posting only when the move changes country.
        readinessTotal: suggestedReadinessItemKeys({
          crossBorder: (from.project.country ?? null) !== (to.project.country ?? null),
        }).length,
        unavailabilitySpans,
      },
      countryChanges: (from.project.country ?? null) !== (to.project.country ?? null),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Several people, or a whole team, at once — the same reads           */
/* ------------------------------------------------------------------ */

/** What the screen was rendered for. Never authority: it can only refuse. */
type Displayed = { readonly expectedWorkspaceId?: string | null };

/**
 * A screen rendered for workspace A, asked after a switch to B in another
 * tab, would list B's projects on A's page. The SAME comparison the
 * dispatcher makes for a write (`isStaleWorkspaceContext`, the ONE resolver):
 * a stale screen reads nothing. Absent = nothing to compare (the MCP door).
 */
async function staleScreen(input: Displayed | undefined): Promise<boolean> {
  const expected = input?.expectedWorkspaceId;
  if (typeof expected !== "string" || expected === "") return false;
  return isStaleWorkspaceContext(expected, (await getWorkspaceContext()).activeWorkspaceId);
}

/**
 * The projects a scenario may name: the acting organization's own, without
 * completed ones (their roster is closed; left out by the read itself, before
 * its bound). The two loads below accept only a project of THIS list, so an id
 * of another organization answers not-found even when the person manages that
 * one too.
 */
export async function loadGroupMoveProjects(input?: Displayed): Promise<GroupMoveProjectsResult> {
  if (await staleScreen(input)) return { kind: "stale-context" };
  const list = await loadProjectsForResult("unfinished");
  if (list.kind === "no-company-context") return { kind: "no-company" };
  if (list.kind === "blocked") return { kind: "unavailable" };
  if (list.kind === "empty") return { kind: "ok", projects: [] };
  return {
    kind: "ok",
    projects: list.projects
      .filter((p) => p.status !== "completed")
      .map((p) => ({ projectId: p.projectId, title: p.title, city: p.city })),
  };
}

/** Who is on the source project now, and which teams they belong to: teams
 *  assigned to it, and the organization's own teams whose members are on it. */
export async function loadGroupMovePeople(input: { fromProjectId: string } & Displayed): Promise<GroupMovePeopleResult> {
  const fromProjectId = String(input?.fromProjectId ?? "").trim();
  const list = await loadGroupMoveProjects(input);
  if (list.kind !== "ok") return list;
  if (!list.projects.some((p) => p.projectId === fromProjectId)) return { kind: "not-found" };

  const [ops, assigned, brigades] = await Promise.all([
    getProjectOperations(fromProjectId),
    getProjectTeamAssignments([fromProjectId]),
    getTeamBrigadesData(),
  ]);
  if (!ops) return { kind: "unavailable" };
  return {
    kind: "ok",
    people: ops.workers
      .filter((w) => w.workerProfileId !== "")
      .map((w) => ({ workerProfileId: w.workerProfileId, name: w.name })),
    teams: teamsOnProject(ops.workers, [
      ...(assigned.status === "ok" ? (assigned.byProject.get(fromProjectId) ?? []) : []).map((t) => ({
        teamId: t.teamOrgId,
        name: t.teamName,
        memberIds: t.members.map((m) => m.profileId),
      })),
      ...(brigades.applied ? brigades.teams : []).map((t) => ({
        teamId: t.id,
        name: t.name,
        memberIds: t.members.map((m) => m.profileId),
      })),
    ]),
  };
}

/** A project's tasks, or null when they were not read IN FULL (a failed read,
 *  or a read cut at its bound): a partial count is never shown as the count. */
async function allTasksOf(projectId: string): Promise<readonly WorkTask[] | null> {
  const res = await listProjectTasks(projectId);
  if (res.status !== "ok" || res.error || res.tasks.length >= WORK_TASK_READ_LIMIT) return null;
  return res.tasks;
}

/**
 * The consequences of moving SEVERAL people from X to Y as ONE scenario, from
 * the reads the one-person what-if uses plus two that already exist: the
 * reservation rule (other projects, bookings, trips, plans, absences on Y's
 * dates) and the skills as the workforce view reads them. Nothing is written.
 */
export async function loadProjectGroupMoveWhatIf(
  input: {
    workerProfileIds: readonly string[];
    fromProjectId: string;
    toProjectId: string;
    /** A TEAM move (the project square): the team assignment row that moves.
     *  Only that row ends; whoever another team, row or their own assignment
     *  keeps on the source stays. */
    teamAssignmentId?: string | null;
  } & Displayed,
): Promise<GroupMoveWhatIfResult> {
  const ids = Array.isArray(input?.workerProfileIds) ? input.workerProfileIds : [];
  const selected = new Set(ids.map((id) => String(id).trim()).filter(Boolean));
  const fromProjectId = String(input?.fromProjectId ?? "").trim();
  const toProjectId = String(input?.toProjectId ?? "").trim();
  if (selected.size === 0 || selected.size > GROUP_MOVE_PEOPLE_LIMIT || fromProjectId === toProjectId) {
    return { kind: "not-found" };
  }
  const list = await loadGroupMoveProjects(input);
  if (list.kind !== "ok") return list;
  const own = new Set(list.projects.map((p) => p.projectId));
  if (!own.has(fromProjectId) || !own.has(toProjectId)) return { kind: "not-found" };

  const [from, to, fromTasks, toTasks, teams, supabase] = await Promise.all([
    getProjectOperations(fromProjectId),
    getProjectOperations(toProjectId),
    allTasksOf(fromProjectId),
    allTasksOf(toProjectId),
    getProjectTeamAssignments([fromProjectId]),
    createClient(),
  ]);
  if (!from || !to) return { kind: "unavailable" };
  const moving = from.workers.filter((w) => selected.has(w.workerProfileId));
  // Someone left the source meanwhile: the scenario asked about is not this one.
  if (moving.length !== selected.size) return { kind: "not-found" };
  const movingAssignmentId = String(input?.teamAssignmentId ?? "").trim() || null;
  if (movingAssignmentId) {
    // Whether the rest of the team rows keep someone cannot be said unread.
    if (teams.status !== "ok") return { kind: "unavailable" };
    // The row is no longer active on the source: not the scenario asked about.
    const row = (teams.byProject.get(fromProjectId) ?? []).find((t) => t.id === movingAssignmentId);
    if (!row) return { kind: "not-found" };
    // The row's members now are not the people asked about (one left the team
    // while another team keeps them on the source: the counts can still
    // match): not the scenario asked about. Compared as sets, never counts.
    if (!sameProfileSet([...selected], row.members.map((m) => m.profileId))) return { kind: "not-found" };
  }

  // Unread team rows (a failed read, or a store that is not there) are not
  // "no teams": whether a team keeps someone on the source is then unknown.
  // The same reading the confirmed move classifies by.
  const teamSide = sourceTeamSide(teams, fromProjectId);
  const dates = { startDate: to.project.startDate, endDate: to.project.endDate };
  const calendarIds = (people: readonly { workerId: string; workerProfileId: string }[]) =>
    people.filter(hasWorkerRecord).map((w) => w.workerId);
  // A person a team keeps (or may keep) on the source is asked about with the
  // source counted: it still holds their days after the individual move.
  // A team move: the side once that one row ends (people counted once).
  const sideAfter = movingAssignmentId ? sourceTeamSide(teams, fromProjectId, movingAssignmentId) : teamSide;
  const onSourceIds = calendarIds(mayStayThroughTeam(moving, sideAfter, movingAssignmentId));
  const everyone = new Map([...from.workers, ...to.workers].map((w) => [w.workerId, w]));

  const [skills, verdicts, verdictsOnSource] = await Promise.all([
    readWorkerSkillReadings(
      supabase,
      [...everyone.values()]
        .filter((w) => w.workerId !== "")
        .map((w) => ({ workerId: w.workerId, profileId: w.workerProfileId || null })),
    ),
    checkWorkersReservation({ workerIds: calendarIds(moving), window: dates, exclude: [fromProjectId, toProjectId] }),
    onSourceIds.length > 0
      ? checkWorkersReservation({ workerIds: onSourceIds, window: dates, exclude: [toProjectId] })
      : new Map<string, ReservationVerdict>(),
  ]);

  return {
    kind: "ok",
    whatIf: deriveGroupMove({
      from,
      to,
      selected,
      fromTasks,
      toTasks,
      skills,
      verdicts,
      verdictsOnSource,
      teamSide: sideAfter,
      movingAssignmentId,
    }),
  };
}
