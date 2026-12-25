import "server-only";
import { dayStartInstantIso } from "@/lib/time/local-day";
import { viewerWorkToday } from "@/lib/time/viewer-day";

import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { liveJournalEntriesOnly } from "@/lib/journal/journal-list-core";
import { getJournalWindowReport, journalWindowOfWorkers } from "@/lib/journal/journal-window-report";
import { createClient } from "@/lib/supabase/server";
import {
  getProjectOperations,
  type ProjectOperations,
} from "@/lib/projects/operations";

/**
 * Stadium read service (TASK 07 slice 3 — the live project visualization).
 *
 * Composes ONLY already-RLS'd reads on the existing canonical model:
 *   - getProjectOperations() — the manager-gated operations view (assigned
 *     workers, confirmed skills, open review items, F5 checklist roll-ups)
 *   - worker_professions + professions — each fielded worker's PRIMARY
 *     profession = their position on the pitch (null = honestly unknown)
 *   - journal_entries — TODAY's pulse: entries the manager's session may
 *     read, written today by the assigned workers. A count of real rows
 *     under RLS; degrades to 0 on any error, never fabricated.
 *
 * No migration, no new grant, no fake liveliness (DESIGN_SOUL §1; handoff
 * T07.3: only real data or honest empty states).
 */

export interface StadiumWorkerPosition {
  readonly workerId: string;
  /** Primary profession slug, or null when the worker has not set one. */
  readonly professionSlug: string | null;
}

export interface ProjectStadium {
  readonly ops: ProjectOperations;
  readonly positions: ReadonlyMap<string, string | null>;
  /** Journal entries written TODAY by assigned workers (RLS-readable), or
   *  null when the count could not be read (SEP-7: UNKNOWN ≠ 0). */
  readonly entriesToday: number | null;
  /** The count is the journal report's own figure for this project's workers,
   *  so the report can list exactly these entries. False for a project of
   *  another organization than the active one. */
  readonly entriesListed: boolean;
}

/** Today's entries of a project, one by one: the journal report of its workers. */
export function projectEntriesTodayHref(projectId: string): string {
  return `/dashboard/reports?view=journal&journalWindow=today&project=${projectId}#journal`;
}

/**
 * Start of the VIEWER's calendar day as a UTC instant (audit 2026-10-16,
 * C-3). The previous `setHours(0,0,0,0)` was the server's midnight — UTC on
 * Vercel — so for a manager in Vilnius an entry written at 01:30 local
 * counted for "yesterday" until 03:00. The viewer's zone comes from the
 * same `lm_tz` cookie the journal and planning surfaces use (#2159).
 */
async function viewerDayStartIso(): Promise<string> {
  const today = await viewerWorkToday();
  return dayStartInstantIso(today.todayIso, today.timeZone);
}

/** Null = the report could not be read. */
async function listedToday(workerIds: readonly string[]): Promise<number | null> {
  const report = journalWindowOfWorkers(await getJournalWindowReport("today"), workerIds);
  return report.applied ? report.totals.entries : null;
}

async function writtenToday(workerIds: readonly string[]): Promise<number | null> {
  const [supabase, dayStart] = await Promise.all([createClient(), viewerDayStartIso()]);
  const res = await liveJournalEntriesOnly(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from("journal_entries")
      .select("*", { count: "exact", head: true })
      .in("worker_id", workerIds),
  ).gte("created_at", dayStart);
  return !res.error && typeof res.count === "number" ? res.count : null;
}

export async function getProjectStadium(
  projectId: string,
): Promise<ProjectStadium | null> {
  const ops = await getProjectOperations(projectId);
  if (!ops) return null;

  const supabase = await createClient();
  const workerIds = ops.workers.map((w) => w.workerId);
  const positions = new Map<string, string | null>(
    workerIds.map((id) => [id, null]),
  );
  let entriesToday: number | null = workerIds.length > 0 ? null : 0;
  let entriesListed = false;

  if (workerIds.length > 0) {
    const employer = await requireEmployerCompany().catch(() => null);
    // One rule for the figure and the list it opens (the day the work was
    // done, in this organization's engagements); a project of another
    // organization has no such list here and keeps its plain count.
    const inActiveOrganization =
      employer?.ok === true && ops.project.organizationId === employer.organizationId;
    try {
      const [profRes, today] = await Promise.all([
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from("worker_professions")
          .select("worker_id, professions(slug)")
          .in("worker_id", workerIds)
          .eq("is_primary", true),
        inActiveOrganization ? listedToday(workerIds) : writtenToday(workerIds),
      ]);
      for (const row of (profRes.data ?? []) as {
        worker_id: string;
        professions: { slug: string | null } | null;
      }[]) {
        positions.set(row.worker_id, row.professions?.slug ?? null);
      }
      entriesToday = today;
      entriesListed = inActiveOrganization && today !== null;
    } catch {
      // positions stay null, entriesToday stays null — honest degradation
    }
  }

  return { ops, positions, entriesToday, entriesListed };
}
