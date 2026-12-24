import "server-only";

import { createClient } from "@/lib/supabase/server";
import { readActiveAssignmentRows, toOpsAssignmentRows } from "@/lib/projects/operations";
import { getProjectTeamAssignments } from "@/lib/projects/team-assignment";

import { classifyMoveSource, sourceTeamSide, teamsOf, type MoveSourceStanding } from "./move-source-standing-model";

/**
 * THE READS behind a move's source standing (§11 move, defect 2026-12-18).
 * The classification itself is ONE pure function, shared with the move
 * simulation: `move-source-standing-model.ts`. Every move step (the what-if,
 * the prepare and the confirm) asks it first, from the two canonical reads the
 * roster itself is built from — the active person assignments and the actively
 * assigned teams with their members as of now. Nothing here writes.
 */

/** Whether the person holds an ACTIVE individual assignment on the project;
 *  null when the read failed. RLS-scoped as the caller. */
export async function hasIndividualAssignment(projectId: string, workerProfileId: string): Promise<boolean | null> {
  try {
    const supabase = await createClient();
    const res = await readActiveAssignmentRows(supabase, projectId);
    if (res.error) return null;
    return toOpsAssignmentRows(res.data ?? []).some((a) => a.workerProfileId === workerProfileId);
  } catch {
    return null;
  }
}

/** The person's standing on the source project, from the canonical reads. */
export async function readMoveSourceStanding(projectId: string, workerProfileId: string): Promise<MoveSourceStanding> {
  if (!projectId || !workerProfileId) return { kind: "absent" };
  const [individual, teams] = await Promise.all([
    hasIndividualAssignment(projectId, workerProfileId),
    getProjectTeamAssignments([projectId]).catch(() => ({ status: "unavailable" as const })),
  ]);
  return classifyMoveSource({ individual, teams: teamsOf(sourceTeamSide(teams, projectId), workerProfileId) });
}
