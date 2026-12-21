import "server-only";

import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getAvatarForVisibleWorker } from "@/lib/profile/avatar";
import { listProjectAssignmentsForProjects } from "@/lib/projects/projects";
import { crewOf, type ProjectCrew } from "@/lib/projects/project-crew-model";
import { getProjectTeamAssignments } from "@/lib/projects/team-assignment";
import { createClient } from "@/lib/supabase/server";

/**
 * The crews of the ACTING organization's unfinished projects, through the same
 * reads the project square uses. The organization is resolved by the server; a
 * project of another organization is left out, exactly as on that board. A
 * project whose people or teams could not be read has no entry (UNKNOWN is not
 * "nobody"). Read-only, under the caller's own access.
 */
export async function loadProjectCrews(projectIds: readonly string[]): Promise<ProjectCrew[]> {
  if (projectIds.length === 0) return [];
  const context = await resolveEmployerCompanyContext();
  if (context.kind !== "ok") return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select("id, organization_id, status")
    .in("id", [...projectIds]);
  if (error) return [];
  const own = (data ?? []).filter((p) => p.organization_id === context.organizationId);
  // A finished project is known to have nobody at work: an empty crew, not a gap.
  const finished = own
    .filter((p) => p.status === "completed")
    .map((p): ProjectCrew => ({ projectId: p.id, teams: [], people: [] }));
  const ids = own.filter((p) => p.status !== "completed").map((p) => p.id);
  if (ids.length === 0) return finished;

  const [assignments, teams] = await Promise.all([listProjectAssignmentsForProjects(ids), getProjectTeamAssignments(ids)]);
  if (teams.status !== "ok") return finished;
  const readable = ids.filter((id) => !assignments.unread.has(id));
  const workerIds = new Set(
    readable.flatMap((id) => [
      ...(assignments.byProject.get(id) ?? []).map((a) => a.workerId),
      ...(teams.byProject.get(id) ?? []).flatMap((row) => row.members.map((m) => m.workerId)),
    ]).filter((id): id is string => Boolean(id)),
  );
  // THE one photo rule: the database decides; null = initials.
  const avatars = new Map(await Promise.all([...workerIds].map(async (id) => [id, await getAvatarForVisibleWorker(id)] as const)));
  const running = readable.map((id) =>
    crewOf({
      projectId: id,
      assignments: assignments.byProject.get(id) ?? [],
      teams: teams.byProject.get(id) ?? [],
      avatarOf: (workerId) => avatars.get(workerId) ?? null,
    }),
  );
  return [...finished, ...running];
}
