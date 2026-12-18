import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { listOrgEmployeeEngagements } from "@/lib/company/org-employee-engagements";
import { getEmployerWorkerAvailability, type EmployerAvailabilityResult } from "@/lib/planning/employer-availability";
import { listWorkPlanEntries, type WorkPlanReadResult } from "@/lib/planning/work-plan";
import { getAvatarForVisibleWorker } from "@/lib/profile/avatar";
import { getProjectHoursSideBySide, type ProjectHoursSideBySide } from "@/lib/projects/project-hours";
import { callerManagesProject } from "@/lib/projects/project-manage-authority";
import type { ProjectStagesData } from "@/lib/projects/stages-model";
import { createClient } from "@/lib/supabase/server";

/**
 * The reads behind the project's team view that the page did not make before.
 *
 * MANAGERS ONLY, asked of the PROJECT (`callerManagesProject` = the database's
 * `can_manage_project`) before anything is read: a worker on the project and a
 * person from another organization get `null`, with no row requested. Each read
 * below is an existing reader under the caller's own session; RLS still
 * decides every row. No write.
 */
export interface ProjectTeamFacts {
  readonly hours: ProjectHoursSideBySide | null;
  readonly plan: WorkPlanReadResult | null;
  readonly absences: EmployerAvailabilityResult | null;
}

const orNull = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/** Photos are signed one by one; beyond this the person is their initials. */
const PHOTO_LIMIT = 60;

export async function loadProjectTeamFacts(projectId: string): Promise<ProjectTeamFacts | null> {
  if (!(await callerManagesProject(projectId))) return null;
  const [hours, plan, absences] = await Promise.all([
    orNull(getProjectHoursSideBySide(projectId)),
    // The whole plan of this project, whatever its dates.
    orNull(listWorkPlanEntries({ rangeStart: "1900-01-01", rangeEnd: "2999-12-31", projectId })),
    orNull(getEmployerWorkerAvailability()),
  ]);
  return { hours, plan, absences };
}

export interface ProjectTeamPeople {
  /** Worker ids the viewer may open (`can_view_worker` RLS); null = not read. */
  readonly openable: ReadonlySet<string> | null;
  readonly photos: ReadonlyMap<string, string | null>;
  /** Stage engagement → profile; null = not readable. */
  readonly responsible: ReadonlyMap<string, string> | null;
}

export async function loadProjectTeamPeople(
  projectId: string,
  organizationId: string | null,
  workerIds: readonly string[],
  stages: Promise<ProjectStagesData | null>,
): Promise<ProjectTeamPeople | null> {
  if (!(await callerManagesProject(projectId))) return null;
  const ids = [...new Set(workerIds)].filter(Boolean);
  const [openable, photos, responsible] = await Promise.all([
    orNull(readOpenable(ids)),
    Promise.all(
      ids.slice(0, PHOTO_LIMIT).map(async (id) => [id, await getAvatarForVisibleWorker(id)] as const),
    ).then((rows) => new Map(rows)),
    orNull(readResponsible(organizationId, stages)),
  ]);
  return { openable, photos, responsible };
}

async function readOpenable(ids: readonly string[]): Promise<ReadonlySet<string> | null> {
  const supabase = (await createClient()) as SupabaseClient;
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from("workers").select("id").in("id", ids.slice(i, i + 100));
    if (error) return null;
    for (const r of (data ?? []) as { id: string }[]) out.add(r.id);
  }
  return out;
}

async function readResponsible(
  organizationId: string | null,
  stagesRead: Promise<ProjectStagesData | null>,
): Promise<ReadonlyMap<string, string> | null> {
  const stages = await stagesRead;
  if (!stages?.applied || !stages.stages.some((s) => s.responsibleEngagementId)) return new Map();
  if (!organizationId) return null;
  const read = await listOrgEmployeeEngagements(organizationId);
  if (read.kind !== "ok") return null;
  return new Map(read.rows.map((r) => [r.engagementId, r.profileId]));
}
