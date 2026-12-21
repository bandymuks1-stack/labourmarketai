import "server-only";

import { isEmployerContextFailure, resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getAvatarForVisibleWorker } from "@/lib/profile/avatar";
import { listProjectAssignmentsForProjects } from "@/lib/projects/projects";
import { crewOf, type ProjectCrew, type ProjectCrewsRead } from "@/lib/projects/project-crew-model";
import { getProjectTeamAssignments } from "@/lib/projects/team-assignment";
import { createClient } from "@/lib/supabase/server";

/** Ids one request may carry: the address of a longer one is refused. */
const WORKER_BATCH = 75;

const NOTHING: ProjectCrewsRead = { crews: [], unread: [] };

/**
 * The crews of the ACTING organization's unfinished projects, through the same
 * reads the project square uses. The organization is resolved by the server; a
 * project of another organization is left out, exactly as on that board. A
 * project whose people or teams could not be read is named in `unread` (UNKNOWN
 * is not "nobody"). Read-only, under the caller's own access.
 */
export async function loadProjectCrews(projectIds: readonly string[]): Promise<ProjectCrewsRead> {
  if (projectIds.length === 0) return NOTHING;
  const context = await resolveEmployerCompanyContext();
  if (context.kind !== "ok") {
    // No company to act for is an answer; a company that could not be read is not.
    return isEmployerContextFailure(context.reason) ? { crews: [], unread: projectIds } : NOTHING;
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select("id, organization_id, status")
    .in("id", [...projectIds]);
  if (error) {
    console.error("[project-crew] projects read failed:", error.message);
    return { crews: [], unread: projectIds };
  }
  const own = (data ?? []).filter((p) => p.organization_id === context.organizationId);
  // A finished project is known to have nobody at work: an empty crew, not a gap.
  const finished = own
    .filter((p) => p.status === "completed")
    .map((p): ProjectCrew => ({ projectId: p.id, teams: [], people: [] }));
  const ids = own.filter((p) => p.status !== "completed").map((p) => p.id);
  if (ids.length === 0) return { crews: finished, unread: [] };

  const [assignments, teams] = await Promise.all([listProjectAssignmentsForProjects(ids), getProjectTeamAssignments(ids)]);
  if (teams.status !== "ok") {
    console.error("[project-crew] team read unavailable");
    return { crews: finished, unread: ids };
  }
  const readable = ids.filter((id) => !assignments.unread.has(id));
  const workerIds = new Set(
    readable.flatMap((id) => [
      ...(assignments.byProject.get(id) ?? []).map((a) => a.workerId),
      ...(teams.byProject.get(id) ?? []).flatMap((row) => row.members.map((m) => m.workerId)),
    ]).filter((id): id is string => Boolean(id)),
  );
  const workers = [...workerIds];
  const [avatarRows, visible] = await Promise.all([
    // THE one photo rule: the database decides; null = initials.
    Promise.all(workers.map(async (id) => [id, await getAvatarForVisibleWorker(id)] as const)),
    // Whose page opens for this viewer: the same RLS read that page makes. A
    // member of a hired brigade is seen on the project, without a dead link.
    Promise.all(
      Array.from({ length: Math.ceil(workers.length / WORKER_BATCH) }, (_, i) =>
        supabase.from("workers").select("id").in("id", workers.slice(i * WORKER_BATCH, (i + 1) * WORKER_BATCH)),
      ),
    ),
  ]);
  const avatars = new Map(avatarRows);
  const linkError = visible.find((read) => read.error)?.error;
  if (linkError) console.error("[project-crew] workers read failed:", linkError.message);
  const opens = new Set(visible.flatMap((read) => read.data ?? []).map((w) => w.id));
  const running = readable.map((id) =>
    crewOf({
      projectId: id,
      assignments: assignments.byProject.get(id) ?? [],
      teams: teams.byProject.get(id) ?? [],
      avatarOf: (workerId) => avatars.get(workerId) ?? null,
      opens: (workerId) => opens.has(workerId),
    }),
  );
  return { crews: [...finished, ...running], unread: [...assignments.unread] };
}
