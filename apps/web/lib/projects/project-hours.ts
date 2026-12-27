import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { countedOnce } from "@/lib/journal/counted-once";
import {
  JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
  JOURNAL_ENTRY_METRICS_EMBED,
  liveJournalEntriesOnly,
  readAllPages,
} from "@/lib/journal/journal-list-core";
import { teamHourRowsToWindowRows, type TeamHourRow } from "@/lib/projects/project-team-hours-model";
import {
  deriveWindowWorkTime,
  type JournalWindowEntryRow,
} from "@/lib/journal/journal-window-report";
import { listWorkObjectIdsForProject } from "@/lib/objects/objects";
import { getAllocationsForObjects } from "@/lib/work-hours/allocations";
import { sumHours } from "@/lib/work-hours/allocations-model";
import { viewerWorkToday } from "@/lib/time/viewer-day";

/**
 * ONE PROJECT, TWO LEDGERS, SIDE BY SIDE — allocated vs journaled hours.
 *
 * The organization keeps its own hour records (`work_hour_allocations`,
 * keyed on the project's work objects) and the people keep their journal
 * (`journal_entries.project_id`, hours through the one work-time rule,
 * confirmed = APPROVED review). The two are BRIDGED, never merged (owner
 * §19 / canonical seams): this module reads each through its existing
 * reader and hands both back as separate figures. Nothing here adds an
 * allocated hour to a journaled one, and no figure is derived twice.
 *
 * Three states per ledger, kept apart (SEP-7):
 *   measured  — read, figures are the ledger's own (0 h is a measured 0)
 *   none      — the ledger is not installed in this database (no store)
 *   unknown   — a read failed; the surface says "could not be read"
 */

/** The ceiling inside `project_team_journal_hour_rows_v1`: at it, rows may be missing. */
const TEAM_HOUR_ROWS_LIMIT = 1000;

/** Bounded like every project read — the report's own entry ceiling. */
const JOURNAL_READ_LIMIT = 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export type ProjectAllocatedHours =
  | {
      readonly state: "measured";
      /** Hours on live rows the organization has not rejected. */
      readonly hours: number;
      readonly rows: number;
      /** Rows a timesheet rejected — visible, counted nowhere. */
      readonly rejectedHours: number;
      /** Objects the figure rests on (0 = the project has no work object
       *  yet, so the ledger cannot hold hours for it). */
      readonly objects: number;
    }
  | { readonly state: "none" }
  | { readonly state: "unknown" };

export type ProjectJournaledHours =
  | {
      readonly state: "measured";
      readonly hours: number;
      /** Of `hours`: entries whose current review result is APPROVED. */
      readonly confirmedHours: number;
      /** Work recorded in `days` units — never converted into hours. */
      readonly dayUnits: number;
      readonly entries: number;
      /** Of `entries`: those that state no duration at all (not zero work). */
      readonly entriesWithoutDuration: number;
      /** The read stopped at its ceiling — figures rest on the first N. */
      readonly truncated: boolean;
      /** The same entries per person (`workers.id`), each through the same
       *  work-time rule. Team-context entries arrive with opaque keys and
       *  name nobody, so they are in `hours` and in no person's line. */
      readonly people: readonly ProjectPersonHours[];
    }
  | { readonly state: "unknown" };

export interface ProjectPersonHours {
  readonly workerId: string;
  readonly hours: number;
  readonly confirmedHours: number;
  readonly dayUnits: number;
  readonly entries: number;
  readonly entriesWithoutDuration: number;
}

export interface ProjectHoursSideBySide {
  readonly allocated: ProjectAllocatedHours;
  readonly journaled: ProjectJournaledHours;
}

async function readAllocated(projectId: string): Promise<ProjectAllocatedHours> {
  const objects = await listWorkObjectIdsForProject(projectId);
  if (objects.kind === "needs-migration") return { state: "none" };
  if (objects.kind !== "ok") return { state: "unknown" };
  if (objects.ids.length === 0) {
    return { state: "measured", hours: 0, rows: 0, rejectedHours: 0, objects: 0 };
  }
  const read = await getAllocationsForObjects(objects.ids);
  if (read.kind === "needs-migration") return { state: "none" };
  if (read.kind !== "ok") return { state: "unknown" };
  const live = read.rows.filter((r) => r.status !== "rejected");
  const rejected = read.rows.filter((r) => r.status === "rejected");
  return {
    state: "measured",
    hours: sumHours(live.map((r) => r.hours)),
    rows: live.length,
    rejectedHours: sumHours(rejected.map((r) => r.hours)),
    objects: objects.ids.length,
  };
}

/** PURE: one project's counted entries, grouped by the person they name. */
export function projectHoursByPerson(
  counted: readonly JournalWindowEntryRow[],
  todayIso: string,
  horizonIso: string,
): ProjectPersonHours[] {
  const byWorker = new Map<string, JournalWindowEntryRow[]>();
  for (const r of counted) {
    if (!r.worker_id) continue;
    const list = byWorker.get(r.worker_id) ?? [];
    list.push(r);
    byWorker.set(r.worker_id, list);
  }
  return [...byWorker.entries()].map(([workerId, rows]) => {
    const work = deriveWindowWorkTime(rows, todayIso, horizonIso);
    return {
      workerId,
      hours: work.hours,
      confirmedHours: work.confirmedHours,
      dayUnits: work.dayUnits,
      entries: rows.length,
      entriesWithoutDuration: work.entriesWithoutDuration,
    };
  });
}

/**
 * Entries recorded on this project in a TEAM's context while the team held an
 * assignment on it (`project_team_journal_hour_rows_v1`, 20261019210000), in
 * the shape the ONE work-time rule reads. `[]` when there are none or the
 * door is not installed yet (42883 — the page then shows what it showed
 * before); `null` when the read failed, so the figure is UNKNOWN, not short.
 */
async function readTeamHourRows(
  supabase: SupabaseClient,
  projectId: string,
): Promise<JournalWindowEntryRow[] | null> {
  const { data, error } = await asAny(supabase).rpc("project_team_journal_hour_rows_v1", {
    p_project_id: projectId,
  });
  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") return [];
    console.error("[project-hours] team hours read failed:", error.code);
    return null;
  }
  return teamHourRowsToWindowRows((data ?? []) as TeamHourRow[]);
}

/** One live entry on the project. `engagement` names the workspace it was
 *  recorded in; the team door's opaque rows carry none. */
export type ProjectEntryRow = JournalWindowEntryRow & {
  readonly engagement?: {
    readonly organization_id: string | null;
    readonly profile_id: string | null;
  } | null;
};

/**
 * Every live entry on the project the caller may count, whichever workspace it
 * was recorded in — the ONE read behind the page's figures and the
 * work-acceptance act. Not yet `countedOnce`. `null` = a read failed.
 */
export async function readProjectEntryRows(
  supabase: SupabaseClient,
  projectId: string,
  maxPages = 1,
): Promise<{ readonly rows: ProjectEntryRow[]; readonly truncated: boolean } | null> {
  // The report's own minimised projection — ids, timestamps, the review
  // rows and the metric rows. Never the entry text.
  const select = [
    "id, worker_id, created_at, correction_of, engagement_context_id, subject:workers(profile_id)",
    "engagement:engagement_contexts(organization_id, profile_id)",
    JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
    JOURNAL_ENTRY_METRICS_EMBED,
  ].join(", ");
  const direct = await readAllPages<ProjectEntryRow>(
    () =>
      liveJournalEntriesOnly(
        asAny(supabase).from("journal_entries").select(select).eq("project_id", projectId),
      )
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    { pageSize: JOURNAL_READ_LIMIT, maxPages },
  );
  if (direct.error) {
    console.error("[project-hours] journal read failed:", (direct.error as { code?: string }).code);
    return null;
  }
  // Work a BRIGADE did on this project through a team assignment lives in the
  // brigade's own context, which this caller's RLS does not read (B2B-9). The
  // hours-only door returns those entries — disjoint from the read above,
  // opaque keys, time metrics only, never the brigade's journal text.
  const team = await readTeamHourRows(supabase, projectId);
  if (team === null) return null;
  return {
    rows: [...direct.rows, ...team],
    truncated: direct.truncated || team.length >= TEAM_HOUR_ROWS_LIMIT,
  };
}

async function readJournaled(
  supabase: SupabaseClient,
  projectId: string,
  todayIso: string,
  horizonIso: string,
): Promise<ProjectJournaledHours> {
  const read = await readProjectEntryRows(supabase, projectId);
  if (read === null) return { state: "unknown" };
  const { rows } = read;
  // A confirmed entry the member corrected is one day of work, not two.
  const counted = countedOnce(rows);
  const work = deriveWindowWorkTime(counted, todayIso, horizonIso);
  return {
    state: "measured",
    hours: work.hours,
    confirmedHours: work.confirmedHours,
    dayUnits: work.dayUnits,
    entries: counted.length,
    entriesWithoutDuration: work.entriesWithoutDuration,
    truncated: rows.length >= JOURNAL_READ_LIMIT,
    people: projectHoursByPerson(counted, todayIso, horizonIso),
  };
}

/**
 * Both ledgers for one project, each through its own existing reader, each
 * under the caller's RLS. Returned side by side; never summed.
 */
export async function getProjectHoursSideBySide(
  projectId: string,
  todayIsoArg?: string,
): Promise<ProjectHoursSideBySide> {
  const supabase = await createClient();
  const viewer = await viewerWorkToday();
  const todayIso = todayIsoArg ?? viewer.todayIso;
  const horizonIso = todayIsoArg ? todayIsoArg : viewer.horizonIso;
  const [allocated, journaled] = await Promise.all([
    readAllocated(projectId),
    readJournaled(supabase, projectId, todayIso, horizonIso),
  ]);
  return { allocated, journaled };
}
