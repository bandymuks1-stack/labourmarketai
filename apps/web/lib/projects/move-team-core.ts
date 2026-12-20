import type { EndTeamAssignmentResult, TeamAssignResult } from "@/lib/projects/team-assignment";
import type { TeamAssignRefusal } from "@/lib/projects/team-assignment-model";

/**
 * A TEAM FROM ONE PROJECT TO ANOTHER, as a composition of the two existing
 * team assignment writes (WRK-6): `assign_team_to_work_v1` on the destination,
 * then `end_team_assignment_v1` on the source. The replace path of the assign
 * RPC is same-project only, so a move between projects is these two steps,
 * in the order `moveWorkerCore` uses for a person:
 *
 *   1. Assign the team to the destination FIRST (the database decides who may).
 *   2. End the source assignment.
 *   3. If ending the source fails and step 1 created the destination row, that
 *      row is ended again: a move is never left half-done unless the undo
 *      fails too, which is reported (`ended: false`), never as "moved".
 *
 * No read or write of its own: the steps arrive as functions.
 */

export type MoveTeamResult =
  | { readonly ok: true; readonly ended: boolean; readonly assignmentId: string }
  | { readonly ok: false; readonly code: TeamAssignRefusal | "not_moved" };

export interface MoveTeamSteps {
  readonly assign: (teamId: string, projectId: string) => Promise<TeamAssignResult>;
  readonly end: (assignmentId: string) => Promise<EndTeamAssignmentResult>;
}

export async function moveTeamCore(
  input: { readonly teamId: string; readonly fromAssignmentId: string; readonly toProjectId: string },
  steps: MoveTeamSteps,
): Promise<MoveTeamResult> {
  const assigned = await steps.assign(input.teamId, input.toProjectId);
  if (assigned.status !== "ok") return { ok: false, code: assigned.status };

  const ended = await steps.end(input.fromAssignmentId);
  if (ended.status === "ok") return { ok: true, ended: true, assignmentId: assigned.assignmentId };

  if (assigned.outcome !== "already_assigned") {
    const undone = await steps.end(assigned.assignmentId);
    if (undone.status === "ok") return { ok: false, code: "not_moved" };
  }
  return { ok: true, ended: false, assignmentId: assigned.assignmentId };
}
