import "server-only";

import type { WorkerProjectListItem } from "@/lib/projects/worker-project-access";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { MANAGED_PROJECTS_BUCKET_LIMIT } from "@/lib/projects/projects";

export type ResponsibleCard = {
  id: string;
  organizationId: string | null;
  title: string | null;
  city: string | null;
  country: string | null;
  status: string | null;
  startDate: string | null;
  endDate: string | null;
};

export type ResponsibilityRead =
  | { status: "unavailable" }
  | { status: "ok"; rows: ResponsibleCard[]; page: number; more: boolean; total: number | null };

type Options = {
  organizationId?: string | null | undefined;
  projectId?: string;
  assignmentIds?: string[];
  page?: string | undefined;
  supplementManagerMap?: boolean;
};

/**
 * The session-only view checks the current pointer. A named responsibility
 * does not make someone a project member, a manager or an assignee.
 */
export async function readProjectResponsibilities(opts: Options): Promise<ResponsibilityRead> {
  const size = MANAGED_PROJECTS_BUCKET_LIMIT;
  const requested = Number(opts.page);
  const page = !opts.projectId && requested > 0 && Number.isSafeInteger(requested)
    && Number.isSafeInteger(requested * size) ? requested : 1;
  const first = (page - 1) * size;
  const client: SupabaseClient = await createClient();
  let query = client.from("my_responsible_projects_v1")
    .select("id, organization_id, title, status, city, country, start_date, end_date",
      opts.supplementManagerMap ? { count: "exact" } : {});
  if (opts.organizationId) query = query.eq("organization_id", opts.organizationId);
  if (opts.projectId !== undefined) query = query.eq("id", opts.projectId);
  if (opts.supplementManagerMap) query = query.eq("already_visible", false);
  if (opts.assignmentIds) query = query.in("id", opts.assignmentIds);
  const { data, error, count } = await query
    .order("start_date", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .range(first, opts.projectId === undefined ? first + size : first);
  if (error || !data) return { status: "unavailable" };
  return {
    status: "ok", page, more: data.length > size,
    total: count ?? (page === 1 && data.length <= size ? data.length : null),
    rows: data.slice(0, size).map((p) => ({
      id: p.id, organizationId: p.organization_id, title: p.title,
      status: p.status, city: p.city, country: p.country,
      startDate: p.start_date, endDate: p.end_date,
    })),
  };
}

/** Resolve the worker's own cards before the workspace filter. Page changes
 * in the responsibility list must never lose a team link or its badge. */
export async function workerResponsibilityCards(
  projects: WorkerProjectListItem[],
  scope: string | null | undefined,
  read: ResponsibilityRead,
) {
  const byId = new Map(
    read.status === "ok" ? read.rows.map((p) => [p.id, p] as const) : [],
  );
  let unavailable = false;
  if (read.status === "ok" && (read.more || read.page > 1)) {
    const ids = projects.filter((p) => !byId.has(p.projectId)).map((p) => p.projectId);
    for (let i = 0; i < ids.length; i += MANAGED_PROJECTS_BUCKET_LIMIT) {
      const match = await readProjectResponsibilities({
        organizationId: scope,
        assignmentIds: ids.slice(i, i + MANAGED_PROJECTS_BUCKET_LIMIT),
      });
      if (match.status !== "ok") {
        unavailable = true;
        break;
      }
      for (const card of match.rows) byId.set(card.id, card);
    }
  }
  const rows = projects.map((project) => {
    const card = byId.get(project.projectId);
    if (!card || (project.organizationId && project.organizationId !== card.organizationId)) {
      return { ...project, responsible: false };
    }
    return {
      ...project, responsible: true,
      title: project.title ?? card.title,
      organizationId: project.organizationId ?? card.organizationId,
      city: project.city ?? card.city,
      country: project.country ?? card.country,
    };
  });
  return { rows, unavailable };
}
