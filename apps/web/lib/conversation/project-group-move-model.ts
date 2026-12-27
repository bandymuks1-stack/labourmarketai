import { deriveProjectReadinessRatio } from "@/lib/projects/operations-centre-model";
import {
  classifyMoveSource,
  moveSourceRefusalCode,
  staysAfterTeamMove,
  staysOnSourceThroughTeam,
  teamsOf,
  type MoveSourceStanding,
  type SourceTeamSide,
} from "@/lib/projects/move-source-standing-model";
import type { ProjectSummary, WorkerOps } from "@/lib/projects/operations-derive";
import { suggestedReadinessItemKeys } from "@/lib/projects/readiness-items";
import { OPEN_WORK_TASK_STATUSES, type WorkTask } from "@/lib/tasks/task-model";
import type { ReservationVerdict } from "@/lib/workforce/commitment-reservation";

import type { GroupMovePerson, GroupMoveTeam, GroupMoveWhatIf } from "./project-move-contract";

/**
 * SEVERAL PEOPLE FROM X TO Y, PURE. Both projects before and after, counted
 * from rows the caller has already read (`project-move.ts`). Nothing here
 * reads, writes, scores or recommends. A source that did not answer arrives as
 * `null` and leaves as `null`.
 */

type Person = Pick<WorkerOps, "workerId" | "workerProfileId" | "name" | "viaTeam" | "readinessItems">;
type Side = { readonly project: ProjectSummary; readonly workers: readonly Person[] };
type Task = Pick<WorkTask, "title" | "status" | "assigneeProfileId">;

export interface SkillReading {
  readonly skills: readonly string[];
  readonly known: boolean;
}

export interface GroupMoveInput {
  readonly from: Side;
  readonly to: Side;
  readonly selected: ReadonlySet<string>;
  readonly fromTasks: readonly Task[] | null;
  readonly toTasks: readonly Task[] | null;
  /** worker id → the skills as the workforce view reads them. `known` false
   *  (or no entry) = the list is what this caller can see, not the whole
   *  answer: it proves what is there, never what is missing. */
  readonly skills: ReadonlyMap<string, SkillReading>;
  /** worker id → the calendar verdict for the destination's dates with the
   *  source project left out: the answer for a person who leaves it. */
  readonly verdicts: ReadonlyMap<string, ReservationVerdict>;
  /** The same verdict with the source project counted: the answer for a
   *  person a team keeps there (asked for `mayStayThroughTeam` only). */
  readonly verdictsOnSource: ReadonlyMap<string, ReservationVerdict>;
  /** Who the active team assignments bring to the source; null = unread. */
  readonly teamSide: SourceTeamSide;
  /** Set = a TEAM move of this one assignment row (the project square), and
   *  `teamSide` is then read without that row (`sourceTeamSide(…, id)`): a
   *  member another team or row brings, or who holds an individual
   *  assignment, stays. Absent or null = a move of people (individual
   *  assignments end). */
  readonly movingAssignmentId?: string | null;
}

/** A person without a worker record carries the profile id as a stand-in row
 *  key (`opsAssignmentsOf`), so no calendar row can be theirs. */
export function hasWorkerRecord(p: Pick<Person, "workerId" | "workerProfileId">): boolean {
  return p.workerId !== "" && p.workerId !== p.workerProfileId;
}

/**
 * How a person the roster lists stands on the source, by the ONE classifier
 * the confirmed move refuses by (`classifyMoveSource`): the scenario never
 * offers a move that action refuses, nor withholds one it runs. `viaTeam`
 * false = a person assignment exists (`assigned-people.ts`); a row that is
 * there solely through a team is brought by a team even where the team rows
 * were not read here (its name is then not known).
 */
export function sourceStandingOf(
  person: Pick<Person, "workerProfileId" | "viaTeam">,
  teamSide: SourceTeamSide,
): MoveSourceStanding {
  const teams = teamsOf(teamSide, person.workerProfileId);
  return classifyMoveSource({
    individual: !person.viaTeam,
    teams: person.viaTeam && !teams?.length ? [null] : teams,
  });
}

/** Does this person stay on the source after the move? People: a team keeps
 *  them once the individual assignment ends. Team move (`movingAssignmentId`
 *  set, `teamSide` read without that row): another team or row, or their own
 *  assignment, keeps them. null = not known. */
export function staysOnSource(
  person: Pick<Person, "workerProfileId" | "viaTeam">,
  teamSide: SourceTeamSide,
  movingAssignmentId?: string | null,
): boolean | null {
  return movingAssignmentId
    ? staysAfterTeamMove({ workerProfileId: person.workerProfileId, viaTeam: person.viaTeam === true }, teamSide)
    : staysOnSourceThroughTeam(sourceStandingOf(person, teamSide));
}

/** The people whose calendar must also be asked with the source counted:
 *  those who stay, or may stay, on it after the move. */
export function mayStayThroughTeam<P extends Pick<Person, "workerProfileId" | "viaTeam">>(
  people: readonly P[],
  teamSide: SourceTeamSide,
  movingAssignmentId?: string | null,
): P[] {
  return people.filter((p) => staysOnSource(p, teamSide, movingAssignmentId) !== false);
}

const isOpen = (t: Task): boolean => (OPEN_WORK_TASK_STATUSES as readonly string[]).includes(t.status);

/** Every skill of these people, or null when one of them is not known in
 *  full: an absence can be claimed only from a whole answer. */
function skillsOf(people: readonly Person[], skills: ReadonlyMap<string, SkillReading>): Set<string> | null {
  const out = new Set<string>();
  for (const p of people) {
    const own = skills.get(p.workerId);
    if (!own?.known) return null;
    for (const s of own.skills) out.add(s);
  }
  return out;
}

/** What these people are SEEN to hold, whole answer or not. */
function visibleSkillsOf(people: readonly Person[], skills: ReadonlyMap<string, SkillReading>): string[] {
  return [...new Set(people.flatMap((p) => skills.get(p.workerId)?.skills ?? []))].sort();
}

/** What `movers` have and `others` do not. Nobody moving = nothing changes;
 *  otherwise both sides must be known. */
function skillsOnlyOf(
  movers: readonly Person[],
  others: readonly Person[],
  skills: ReadonlyMap<string, SkillReading>,
): string[] | null {
  if (movers.length === 0) return [];
  const a = skillsOf(movers, skills);
  const b = skillsOf(others, skills);
  return a && b ? [...a].filter((s) => !b.has(s)).sort() : null;
}

const datesOf = (v: ReservationVerdict | undefined): GroupMovePerson["dates"] =>
  v?.state === "collides" ? "clash" : v?.state === "clear" ? "clear" : "unknown";

export function deriveGroupMove(input: GroupMoveInput): GroupMoveWhatIf {
  const { from, to, selected, skills, teamSide } = input;
  const moving = from.workers.filter((w) => selected.has(w.workerProfileId));
  const staying = from.workers.filter((w) => !selected.has(w.workerProfileId));
  const there = new Set(to.workers.map((w) => w.workerProfileId));
  const arriving = moving.filter((w) => !there.has(w.workerProfileId));
  const ratio = deriveProjectReadinessRatio(moving);

  // Who is really gone from the source afterwards. A person a team keeps
  // there is still on it; where that is not known, neither is the source's
  // "after".
  const staysOf = (w: Person) => staysOnSource(w, teamSide, input.movingAssignmentId);
  const kept = moving.filter((w) => staysOf(w) === true);
  const leaving = moving.filter((w) => staysOf(w) === false);
  const afterKnown = kept.length + leaving.length === moving.length;

  // The "stays through a team" mark. A people move: the one standing (a team
  // keeps them once the individual assignment ends). A team move: only
  // another team still assigned to the source; a person who stays by their
  // own assignment stays, but not through a team (their last team leaves).
  const throughTeamOf = (w: Person, stays: boolean | null): boolean | null => {
    if (!input.movingAssignmentId) return stays;
    const teams = teamsOf(teamSide, w.workerProfileId);
    return teams === null ? null : teams.length > 0;
  };

  const people = moving.map((w): GroupMovePerson => {
    const stays = staysOf(w);
    const record = hasWorkerRecord(w);
    const away = record ? input.verdicts.get(w.workerId) : undefined;
    const onSource = record ? input.verdictsOnSource.get(w.workerId) : undefined;
    const verdict = stays === true ? onSource : away;
    let dates = datesOf(verdict);
    // Not known whether a team keeps the person on the source: clear only
    // when the dates are clear with the source counted too.
    if (dates === "clear" && stays === null && onSource?.state !== "clear") dates = "unknown";
    // A start without an end is not a window (the rule reads it as one day):
    // a clash on that day is real, "clear" for the whole project is not known.
    if (dates === "clear" && !to.project.endDate) dates = "unknown";
    return {
      workerProfileId: w.workerProfileId,
      name: w.name,
      alreadyThere: there.has(w.workerProfileId),
      // The confirmed one-person move runs for exactly the standings the one
      // classifier does not refuse.
      through: moveSourceRefusalCode(sourceStandingOf(w, teamSide)) === null ? "person" : "team",
      staysThroughTeam: throughTeamOf(w, stays),
      openTasks:
        input.fromTasks?.filter((t) => isOpen(t) && t.assigneeProfileId === w.workerProfileId).map((t) => t.title) ??
        null,
      dates,
      clashes:
        dates === "clash"
          ? (verdict?.collisions ?? []).map((c) => ({
              source: c.source,
              label: c.label,
              start: c.overlapStart,
              end: c.overlapEnd,
            }))
          : [],
    };
  });

  const fromCountry = from.project.country;
  const toCountry = to.project.country;
  const countryChanges = fromCountry && toCountry ? fromCountry !== toCountry : null;

  return {
    people,
    from: {
      projectId: from.project.id,
      title: from.project.title ?? "",
      country: fromCountry,
      headcountBefore: from.workers.length,
      headcountAfter: afterKnown ? staying.length + kept.length : null,
      openTasksLeft: input.fromTasks ? people.reduce((n, p) => n + (p.openTasks?.length ?? 0), 0) : null,
      readinessChecked: ratio.checked,
      readinessTotal: ratio.total,
      skillsLost: afterKnown ? skillsOnlyOf(leaving, [...staying, ...kept], skills) : null,
    },
    to: {
      projectId: to.project.id,
      title: to.project.title ?? "",
      country: toCountry,
      startDate: to.project.startDate,
      endDate: to.project.endDate,
      headcountBefore: to.workers.length,
      headcountAfter: to.workers.length + arriving.length,
      unassignedTasks: input.toTasks?.filter((t) => isOpen(t) && t.assigneeProfileId === null).length ?? null,
      readinessSuggested: suggestedReadinessItemKeys({ crossBorder: countryChanges === true }).length,
      skillsGained: skillsOnlyOf(arriving, to.workers, skills),
    },
    movingSkills: visibleSkillsOf(moving, skills),
    countryChanges,
  };
}

/** The teams a tap can select: each with its members who are on the source
 *  now. A team with nobody there is not offered; one team is listed once. */
export function teamsOnProject(
  people: readonly Pick<Person, "workerProfileId">[],
  teams: readonly { readonly teamId: string; readonly name: string | null; readonly memberIds: readonly string[] }[],
): GroupMoveTeam[] {
  const here = new Set(people.map((p) => p.workerProfileId));
  const out = new Map<string, { name: string | null; memberIds: Set<string> }>();
  for (const t of teams) {
    const row = out.get(t.teamId) ?? { name: null, memberIds: new Set<string>() };
    row.name ??= t.name?.trim() || null;
    for (const id of t.memberIds) if (here.has(id)) row.memberIds.add(id);
    out.set(t.teamId, row);
  }
  return [...out]
    .filter(([, t]) => t.memberIds.size > 0)
    .map(([teamId, t]) => ({ teamId, name: t.name, memberIds: [...t.memberIds] }));
}

/* ------------------------------------------------------------------ */
/* After a real move                                                    */
/* ------------------------------------------------------------------ */

/**
 * Whether a team keeps the moved person on the source, as the confirmed move
 * itself read it at confirm (`stillViaTeams` of `company.move-worker`: absent
 * = no team, a list = those teams, null = the team rows were not read).
 */
export function staysAfterMove(data: { readonly stillViaTeams?: unknown } | null | undefined): boolean | null {
  const teams = data?.stillViaTeams;
  if (teams === undefined) return false;
  return Array.isArray(teams) ? teams.length > 0 : null;
}

/**
 * Does the clash the confirmed move reported still stand? Its verdict is
 * computed while the person is still on the source, so the source project is
 * named as a clash with the destination. That one is gone when the move ended
 * the source assignment and no team keeps the person there; every other
 * collision stands, and so does this one while the person is, or may be,
 * still on the source. A verdict that cannot be read as a list is not
 * narrowed.
 */
export function clashAfterMove(input: {
  readonly reservation: { readonly state?: unknown; readonly collisions?: unknown } | null | undefined;
  readonly fromProjectId: string;
  readonly ended: boolean;
  readonly staysThroughTeam: boolean | null;
}): boolean {
  if (input.reservation?.state !== "collides") return false;
  if (!input.ended || input.staysThroughTeam !== false) return true;
  const collisions: unknown = input.reservation.collisions;
  if (!Array.isArray(collisions) || collisions.length === 0) return true;
  return (collisions as readonly ({ source?: unknown; sourceId?: unknown } | null)[]).some(
    (c) => !(c?.source === "project" && c.sourceId === input.fromProjectId),
  );
}

/**
 * The selection after a real move: the moved person is out of it, and so is
 * anyone the re-read source no longer lists (a person nobody can see must not
 * be counted or asked about). `present` null = the source could not be read
 * again; only the moved person is taken out.
 */
export function selectionAfterMove(
  selected: ReadonlySet<string>,
  present: readonly string[] | null,
  movedId: string,
): Set<string> {
  const here = present === null ? null : new Set(present);
  return new Set([...selected].filter((id) => id !== movedId && (here === null || here.has(id))));
}

/* ------------------------------------------------------------------ */
/* A read that was not answered                                         */
/* ------------------------------------------------------------------ */

/**
 * Is this notice a failure (shown as one, and retried while nothing is listed
 * yet)? Everything is, except "no company" where no organization workspace is
 * active: there the same request can only answer the same. In an organization
 * workspace "no company" stays a failure, because the project list folds
 * every refusal of the employer resolver into it, a read that failed for a
 * moment included.
 */
export function noticeIsFailure(notice: string, workspaceId: string | null): boolean {
  return !(notice === "noCompany" && workspaceId === null);
}

/** The confirmed one-person move (`company.move-worker`) does exactly what the
 *  scenario shows for this person: an individual assignment, not already on
 *  the destination, and no recorded date clash. The simulation and the project
 *  square offer that move on this answer only. */
export function confirmedMoveApplies(person: Pick<GroupMovePerson, "through" | "alreadyThere" | "dates">): boolean {
  return person.through === "person" && !person.alreadyThere && person.dates !== "clash";
}
