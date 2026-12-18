import "server-only";

import { createClient } from "@/lib/supabase/server";
import { readActiveAssignmentRows, toOpsAssignmentRows } from "@/lib/projects/operations";
import { getProjectTeamAssignments } from "@/lib/projects/team-assignment";

/**
 * HOW A PERSON STANDS ON THE SOURCE OF A MOVE (§11 move, defect 2026-12-18).
 *
 * A one-person move ends the person's INDIVIDUAL assignment on the source
 * (`end_worker_project_assignment`). A person who reaches the source only
 * through a team has no such row: the end would change nothing and the move
 * would leave them on both projects. So every move step (the what-if, the
 * prepare and the confirm) asks this first, from the two canonical reads the
 * roster itself is built from — the active person assignments and the
 * actively assigned teams with their members as of now (one meaning of
 * "assigned", lib/projects/assigned-people.ts). Nothing here writes.
 *
 *   individual — an individual assignment, no team: the move can run;
 *   both       — individual AND through team(s): the move ends the individual
 *                assignment; the person stays on the source through the team;
 *   team-only  — only through team(s): refused; the team assignment is
 *                changed on the project page;
 *   absent     — not on the source at all;
 *   unavailable — a read failed: unknown, never read as "no assignment".
 */
export type MoveSourceStanding =
  | { readonly kind: "individual" }
  | { readonly kind: "both"; readonly teams: readonly (string | null)[] }
  | { readonly kind: "team-only"; readonly teams: readonly (string | null)[] }
  | { readonly kind: "absent" }
  | { readonly kind: "unavailable" };

/** Pure: the standing from the two facts. */
export function classifyMoveSource(input: {
  readonly individual: boolean;
  readonly teams: readonly (string | null)[];
}): MoveSourceStanding {
  if (input.individual) return input.teams.length > 0 ? { kind: "both", teams: input.teams } : { kind: "individual" };
  return input.teams.length > 0 ? { kind: "team-only", teams: input.teams } : { kind: "absent" };
}

/** The refusal code a move answers for a standing it cannot move, or null. */
export function moveSourceRefusalCode(s: MoveSourceStanding): "via_team_only" | "not_found" | "unavailable" | null {
  if (s.kind === "individual" || s.kind === "both") return null;
  if (s.kind === "team-only") return "via_team_only";
  return s.kind === "absent" ? "not_found" : "unavailable";
}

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
  if (individual === null || teams.status === "unavailable") return { kind: "unavailable" };
  // A database without team assignments has no team side: nobody is on a
  // project through a team there.
  const rows = teams.status === "ok" ? (teams.byProject.get(projectId) ?? []) : [];
  const names = rows
    .filter((t) => t.members.some((m) => m.profileId === workerProfileId))
    .map((t) => t.teamName?.trim() || null);
  return classifyMoveSource({ individual, teams: names });
}
