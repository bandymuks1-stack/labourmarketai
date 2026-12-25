import type { ProjectActionOk, ProjectActionResult } from "@/lib/projects/actions";
import { moveSourceRefusalCode, type MoveSourceStanding } from "@/lib/projects/move-source-standing-model";

/**
 * THE ONE MOVE OF A PERSON BETWEEN TWO PROJECTS (§11), as a composition of
 * canonical steps. Every door that moves a person — the chat, the planning
 * page's simulation, the MCP tool — ends in `moveWorkerAction`
 * (`lib/projects/actions.ts`), which runs THIS with the canonical reads and
 * writes; no door refuses or reports differently from another.
 *
 *   1. How the person stands on the source, asked at the moment of the write
 *      (`classifyMoveSource`, the classifier the what-ifs and the prepare step
 *      use): only an INDIVIDUAL source assignment moves. A person there only
 *      through a team, not there, or unreadable is refused; nothing is written.
 *   2. Assign to the destination FIRST, then end the source: ending first
 *      could close a placed worker's last assignment with this client (and
 *      the collaboration).
 *   3. If ending the source fails, the destination assignment THIS move added
 *      is ended again, so a move is never left half-done unless that undo
 *      fails too — which is reported (`ended: false`), never as "moved".
 *
 * No read or write of its own: the steps arrive as functions.
 */

export type MoveSourceRefusalCode = "via_team_only" | "not_found" | "unavailable";

type ProjectActionRefusal = Exclude<ProjectActionResult, ProjectActionOk>;

export type MoveWorkerResult =
  /** The destination assignment's own result (its id, the CAL-7 verdict),
   *  with what happened to the source. */
  | (ProjectActionOk & {
      /** The source assignment was ended. false = on both projects. */
      readonly ended: boolean;
      /** Still on the source through these teams (a null entry = a team whose
       *  name is not known). null = the team rows were not read: not known.
       *  Absent = no team keeps them there. */
      readonly stillViaTeams?: readonly (string | null)[] | null;
    })
  | { readonly ok: false; readonly code: MoveSourceRefusalCode; readonly message?: string }
  | ProjectActionRefusal;

export interface MoveWorkerSteps {
  readonly standing: (projectId: string, workerProfileId: string) => Promise<MoveSourceStanding>;
  /** null = could not be read. */
  readonly hasIndividual: (projectId: string, workerProfileId: string) => Promise<boolean | null>;
  readonly assign: (projectId: string, workerProfileId: string) => Promise<ProjectActionResult>;
  readonly end: (projectId: string, workerProfileId: string) => Promise<{ readonly ok: boolean }>;
}

export async function moveWorkerCore(
  input: { readonly workerProfileId: string; readonly fromProjectId: string; readonly toProjectId: string },
  steps: MoveWorkerSteps,
): Promise<MoveWorkerResult> {
  const { workerProfileId, fromProjectId, toProjectId } = input;
  const source = await steps.standing(fromProjectId, workerProfileId);
  const refusal = moveSourceRefusalCode(source);
  if (refusal) return { ok: false, code: refusal };

  const onDestinationBefore = await steps.hasIndividual(toProjectId, workerProfileId);
  const assigned = await steps.assign(toProjectId, workerProfileId);
  if (!assigned.ok) return assigned;

  const ended = await steps.end(fromProjectId, workerProfileId);
  if (!ended.ok && onDestinationBefore === false) {
    // No partial move: undo the destination this move added.
    const undone = await steps.end(toProjectId, workerProfileId);
    if (undone.ok) return { ok: false, code: "error", message: "The move could not be completed. Nothing changed." };
  }
  return {
    ...assigned,
    ended: ended.ok,
    ...(source.kind === "both" ? { stillViaTeams: source.teams } : {}),
    ...(source.kind === "individual-teams-unread" ? { stillViaTeams: null } : {}),
  };
}
