import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { WorkIntelligence } from "@/lib/journal/work-intelligence";
import { loadOwnWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import type { FinishedProjectFact } from "@/lib/journal/work-milestones";
import { createClient } from "@/lib/supabase/server";

/**
 * Which of the projects a person's recorded work names are FINISHED — the
 * one fact the work milestones (`work-milestones.ts`) need that the work
 * model does not carry. Read under the caller's own RLS from `projects`
 * (`status = completed`, the lifecycle's terminal state), for exactly the
 * project ids the work model already holds: nothing is listed that the
 * person has no recorded work on.
 *
 * `null` = not readable (UNKNOWN): no finished-project milestone is shown and
 * the reading says so. `[]` = read, none finished.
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
): Promise<FinishedProjectFact[] | null> {
  if (!wi) return null;
  const ids = projectIdsOfWorkModel(wi);
  if (ids.length === 0) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) chunks.push(ids.slice(i, i + ID_CHUNK));
  type Row = { id: string; title: string | null; end_date: string | null };
  const reads = await Promise.all(
    chunks.map(
      (chunk) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from("projects")
          .select("id, title, end_date")
          .in("id", chunk)
          .eq("status", "completed") as Promise<{ data: Row[] | null; error: { code?: string } | null }>,
    ),
  );
  const out: FinishedProjectFact[] = [];
  for (const { data, error } of reads) {
    if (error) {
      console.error("[work-milestones] finished projects read failed:", error.code);
      return null;
    }
    for (const row of data ?? []) {
      out.push({ projectId: row.id, title: row.title, endDate: row.end_date ? row.end_date.slice(0, 10) : null });
    }
  }
  return out;
}

/** The signed-in person's own finished projects, over the request-cached own
 *  work model (the same reading the page shows; it is not read a second time). */
export async function readOwnFinishedProjects(): Promise<FinishedProjectFact[] | null> {
  const wi = await loadOwnWorkIntelligence();
  if (!wi) return null;
  return readFinishedProjects(await createClient(), wi);
}
