import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { WorkIntelligence } from "@/lib/journal/work-intelligence";
import { loadOwnWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import { finishedProjectsOf, type FinishedProjectsRead } from "@/lib/journal/work-milestones";
import { createClient } from "@/lib/supabase/server";

/**
 * Which of the projects a person's recorded work names are FINISHED — the
 * one fact the work milestones (`work-milestones.ts`) need that the work
 * model does not carry. Read under the caller's own RLS from `projects`, for
 * exactly the project ids the work model already holds: nothing is listed
 * that the person has no recorded work on.
 *
 * The status is asked for EVERY such project, finished or not, so the reader
 * can tell the two apart: a project that comes back is finished exactly when
 * its status is `completed` (the lifecycle's terminal state); a project that
 * does NOT come back is one this reader may not see (a worker's access to a
 * project can end with the project) — counted in `unread`, UNKNOWN, never
 * "not finished". The project's planned end day is not read: it is not the
 * day the project was finished.
 *
 * `null` = the read failed (UNKNOWN). `{ finished: [], unread: 0 }` = every
 * project was seen and none is finished.
 */

const ID_CHUNK = 100;

/** Every project id the work model names: journal lines and organization records. */
export function projectIdsOfWorkModel(wi: WorkIntelligence): string[] {
  const ids = new Set<string>();
  for (const l of wi.journalAllTime) if (l.projectId) ids.add(l.projectId);
  const records = [
    ...(wi.organizationDayRecords ?? wi.organizationContextRecords ?? []),
    ...(wi.organizationPeriodRecords ?? []),
  ];
  for (const r of records) {
    const id = r.context?.project?.id;
    if (id) ids.add(id);
  }
  return [...ids].sort();
}

export async function readFinishedProjects(
  supabase: SupabaseClient,
  wi: WorkIntelligence | null,
): Promise<FinishedProjectsRead | null> {
  if (!wi) return null;
  const ids = projectIdsOfWorkModel(wi);
  if (ids.length === 0) return { finished: [], unread: 0 };
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) chunks.push(ids.slice(i, i + ID_CHUNK));
  type Row = { id: string; title: string | null; status: string | null };
  const reads = await Promise.all(
    chunks.map(
      (chunk) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any).from("projects").select("id, title, status").in("id", chunk) as Promise<{
          data: Row[] | null;
          error: { code?: string } | null;
        }>,
    ),
  );
  const rows: Row[] = [];
  for (const { data, error } of reads) {
    if (error) {
      console.error("[work-milestones] finished projects read failed:", error.code);
      return null;
    }
    rows.push(...(data ?? []));
  }
  return finishedProjectsOf(ids, rows);
}

/** The signed-in person's own finished projects, over the request-cached own
 *  work model (the same reading the page shows; it is not read a second time). */
export async function readOwnFinishedProjects(): Promise<FinishedProjectsRead | null> {
  const wi = await loadOwnWorkIntelligence();
  if (!wi) return null;
  return readFinishedProjects(await createClient(), wi);
}
