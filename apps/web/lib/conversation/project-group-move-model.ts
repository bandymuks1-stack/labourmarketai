import { deriveProjectReadinessRatio } from "@/lib/projects/operations-centre-model";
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

export interface GroupMoveInput {
  readonly from: Side;
  readonly to: Side;
  readonly selected: ReadonlySet<string>;
  readonly fromTasks: readonly Task[] | null;
  readonly toTasks: readonly Task[] | null;
  /** worker id → recorded skill slugs; null = the skills could not be read. */
  readonly skills: ReadonlyMap<string, readonly string[]> | null;
  /** worker id → the calendar verdict for the destination's dates. */
  readonly verdicts: ReadonlyMap<string, ReservationVerdict>;
  /** Everyone an active team assignment brings to the source; null = unread. */
  readonly teamMemberIds: ReadonlySet<string> | null;
}

/** A person without a worker record carries the profile id as a stand-in row
 *  key (`opsAssignmentsOf`), so no calendar or skill row can be theirs. */
export function hasWorkerRecord(p: Pick<Person, "workerId" | "workerProfileId">): boolean {
  return p.workerId !== "" && p.workerId !== p.workerProfileId;
}

const isOpen = (t: Task): boolean => (OPEN_WORK_TASK_STATUSES as readonly string[]).includes(t.status);

function skillsOf(
  people: readonly Person[],
  skills: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  return new Set(people.flatMap((p) => skills.get(p.workerId) ?? []));
}

const onlyIn = (a: ReadonlySet<string>, b: ReadonlySet<string>): string[] =>
  [...a].filter((s) => !b.has(s)).sort();

export function deriveGroupMove(input: GroupMoveInput): GroupMoveWhatIf {
  const { from, to, selected, skills } = input;
  const moving = from.workers.filter((w) => selected.has(w.workerProfileId));
  const staying = from.workers.filter((w) => !selected.has(w.workerProfileId));
  const there = new Set(to.workers.map((w) => w.workerProfileId));
  const arriving = moving.filter((w) => !there.has(w.workerProfileId));
  const ratio = deriveProjectReadinessRatio(moving);

  const people = moving.map((w): GroupMovePerson => {
    const verdict = hasWorkerRecord(w) ? input.verdicts.get(w.workerId) : undefined;
    return {
      workerProfileId: w.workerProfileId,
      name: w.name,
      alreadyThere: there.has(w.workerProfileId),
      through: w.viaTeam
        ? "team"
        : input.teamMemberIds === null
          ? null
          : input.teamMemberIds.has(w.workerProfileId)
            ? "team"
            : "person",
      openTasks:
        input.fromTasks?.filter((t) => isOpen(t) && t.assigneeProfileId === w.workerProfileId).map((t) => t.title) ??
        null,
      dates: verdict?.state === "collides" ? "clash" : verdict?.state === "clear" ? "clear" : "unknown",
      clashes: (verdict?.collisions ?? []).map((c) => ({
        source: c.source,
        label: c.label,
        start: c.overlapStart,
        end: c.overlapEnd,
      })),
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
      headcountAfter: staying.length,
      openTasksLeft: input.fromTasks ? people.reduce((n, p) => n + (p.openTasks?.length ?? 0), 0) : null,
      readinessChecked: ratio.checked,
      readinessTotal: ratio.total,
      skillsLost: skills ? onlyIn(skillsOf(moving, skills), skillsOf(staying, skills)) : null,
      stayingWithoutSkills: skills ? staying.filter((w) => !skills.get(w.workerId)?.length).length : null,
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
      skillsGained: skills ? onlyIn(skillsOf(arriving, skills), skillsOf(to.workers, skills)) : null,
    },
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
