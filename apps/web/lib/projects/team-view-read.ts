import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { ORG_EMPLOYEE_ENGAGEMENTS_LIMIT, listOrgEmployeeEngagements } from "@/lib/company/org-employee-engagements";
import { getEmployerWorkerAvailability, type EmployerAvailabilityResult } from "@/lib/planning/employer-availability";
import { listWorkPlanEntries, type WorkPlanReadResult } from "@/lib/planning/work-plan";
import { getAvatarForVisibleWorker } from "@/lib/profile/avatar";
import { getProjectHoursSideBySide, type ProjectHoursSideBySide } from "@/lib/projects/project-hours";
import { callerManagesProject } from "@/lib/projects/project-manage-authority";
import type { ProjectStagesData } from "@/lib/projects/stages-model";
import type { ProjectPersonRole } from "@/lib/projects/team-view-model";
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

/** The one photo rule answers one person at a time (a database decision and
 *  a signature each), so the view asks for one screenful of cards; beyond
 *  this the person is their initials. */
export const TEAM_VIEW_PHOTO_LIMIT = 24;

export async function loadProjectTeamFacts(
  projectId: string,
  /** The viewer's day ("YYYY-MM-DD…"), the same one the view is built with. */
  today: string | Promise<string>,
): Promise<ProjectTeamFacts | null> {
  const day = Promise.resolve(today).then((iso) => iso.slice(0, 10));
  day.catch(() => {}); // read below, or never: no unhandled rejection either way
  if (!(await callerManagesProject(projectId))) return null;
  const [hours, plan, absences] = await Promise.all([
    orNull(getProjectHoursSideBySide(projectId)),
    // The whole plan of this project, whatever its dates.
    orNull(listWorkPlanEntries({ rangeStart: "1900-01-01", rangeEnd: "2999-12-31", projectId })),
    // Leave that is not over yet: the view shows "away now" and "away from",
    // and years of finished leave must not push today's out of a bounded read.
    orNull(day.then((from) => getEmployerWorkerAvailability(undefined, { endingOnOrAfter: from }))),
  ]);
  return { hours, plan, absences };
}

export interface ProjectTeamPeople {
  /** Worker ids the viewer may open (`can_view_worker` RLS); null = not read. */
  readonly openable: ReadonlySet<string> | null;
  readonly photos: ReadonlyMap<string, string | null>;
  /** Stage engagement → profile; null = not readable. */
  readonly responsible: ReadonlyMap<string, string> | null;
  /** Worker id → own active assignment and the role stated on it; null = the
   *  roles are not in the database (20261223080000) or could not be read. */
  readonly roles: ReadonlyMap<string, ProjectPersonRole> | null;
}

export async function loadProjectTeamPeople(
  projectId: string,
  organizationId: string | null,
  workerIds: readonly string[],
  stages: Promise<ProjectStagesData | null>,
): Promise<ProjectTeamPeople | null> {
  if (!(await callerManagesProject(projectId))) return null;
  const ids = [...new Set(workerIds)].filter(Boolean);
  const [openable, photos, responsible, roles] = await Promise.all([
    orNull(readOpenable(ids)),
    Promise.all(
      ids.slice(0, TEAM_VIEW_PHOTO_LIMIT).map(async (id) => [id, await getAvatarForVisibleWorker(id)] as const),
    ).then((rows) => new Map(rows)),
    orNull(readResponsible(organizationId, stages)),
    orNull(readProjectRoles(projectId)),
  ]);
  return { openable, photos, responsible, roles };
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

async function readProjectRoles(projectId: string): Promise<ReadonlyMap<string, ProjectPersonRole> | null> {
  const supabase = (await createClient()) as SupabaseClient;
  const { data, error } = await supabase
    .from("project_worker_assignments")
    .select("id, worker_id, project_role")
    .eq("project_id", projectId)
    .eq("status", "active");
  if (error) return null;
  const rows = (data ?? []) as { id: string; worker_id: string; project_role: string | null }[];
  return new Map(rows.map((r) => [r.worker_id, { assignmentId: r.id, role: r.project_role }]));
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
  const byEngagement = new Map(read.rows.map((r) => [r.engagementId, r.profileId]));
  // One bounded page: a responsible person it does not hold may simply lie
  // past it, so who is responsible is then not known (never "an outsider").
  const cut = read.rows.length >= ORG_EMPLOYEE_ENGAGEMENTS_LIMIT;
  if (cut && stages.stages.some((s) => s.responsibleEngagementId && !byEngagement.has(s.responsibleEngagementId))) return null;
  return byEngagement;
}
