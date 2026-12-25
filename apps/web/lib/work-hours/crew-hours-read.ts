import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { countedOnce } from "@/lib/journal/counted-once";
import {
  JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
  liveJournalEntriesOnly,
  readAllPages,
  type JournalConfirmationRow,
} from "@/lib/journal/journal-list-core";
import { deriveIndependentReviewResult } from "@/lib/journal/review-status";
import { deriveEntryWorkTime, type WorkTimeMetricRow } from "@/lib/journal/work-time";
import { NO_READABLE_NAME, resolveWorkerName, WORKER_NAME_FIELDS } from "@/lib/journal/worker-name";
import { createClient } from "@/lib/supabase/server";
import { readOrganizationTimesheetsInPeriod } from "@/lib/timesheets/timesheets";
import { getAllocationsForRange } from "@/lib/work-hours/allocations";
import { isCountedAllocation } from "@/lib/work-hours/allocations-model";
import { crewHoursRows, type CrewHoursRow, type CrewJournalEntry } from "@/lib/work-hours/crew-hours";

/**
 * The reads behind the crew hours file. Every one runs as the signed-in
 * manager, for the ACTIVE workspace's organization (resolved here, never taken
 * from the request), and RLS decides again: the hour records through their own
 * reader, the journal entries of the organization's engagements, the
 * timesheets that decided them. No service role, no SQL function.
 *
 * One failed or unfinished read fails the file: a shorter file would read as
 * fewer hours worked.
 */

/** Ids per `.in()` filter: a URL-length bound, every id is still read. */
const ID_CHUNK = 100;

type EntryRow = {
  id: string;
  worker_id: string | null;
  created_at: string;
  correction_of: string | null;
  project_id: string | null;
  engagement_contexts: { profile_id: string | null; journal_review_enabled: boolean | null } | null;
  journal_entry_metrics: WorkTimeMetricRow[] | null;
  journal_entry_confirmations: JournalConfirmationRow[] | null;
};

export class ReadFailed extends Error {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readAll<T>(what: string, build: () => any): Promise<T[]> {
  const read = await readAllPages<T>(build);
  if (read.error || read.truncated) {
    console.error(`[crew-hours] ${what} read failed:`, (read.error as { code?: string } | null)?.code ?? "ceiling");
    throw new ReadFailed(what);
  }
  return read.rows;
}

/** `readAll` over a set of ids, in chunks. */
async function readByIds<T>(
  what: string,
  ids: Iterable<string>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  build: (chunk: string[]) => any,
): Promise<T[]> {
  const unique = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += ID_CHUNK) {
    const chunk = unique.slice(i, i + ID_CHUNK);
    out.push(...(await readAll<T>(what, () => build(chunk))));
  }
  return out;
}

const nextDay = (iso: string): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The organization's live journal entries WORKED in the period: those saved
 *  in it, and those whose stated work day falls in it, each corrected entry
 *  once. The entry text is never selected. */
async function readJournalEntries(
  supabase: SupabaseClient,
  organizationId: string,
  range: { readonly start: string; readonly end: string },
): Promise<CrewJournalEntry[]> {
  const live = (select: string) =>
    liveJournalEntriesOnly(
      asAny(supabase)
        .from("journal_entries")
        .select(select)
        .eq("engagement_contexts.organization_id", organizationId),
    );
  const ORG = "engagement_contexts!inner(organization_id, profile_id, journal_review_enabled)";
  const SELECT = [
    "id, worker_id, created_at, correction_of, project_id",
    ORG,
    "journal_entry_metrics(id, metric_slug, value_text, value_numeric, unit_slug, source, created_at)",
    JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
  ].join(", ");

  const [saved, stated] = await Promise.all([
    readAll<EntryRow>("entries", () =>
      live(SELECT)
        .gte("created_at", `${range.start}T00:00:00.000Z`)
        .lt("created_at", `${nextDay(range.end)}T00:00:00.000Z`)
        .order("id", { ascending: true }),
    ),
    readAll<{ entry_id: string }>("work days", () =>
      asAny(supabase)
        .from("journal_entry_metrics")
        .select("entry_id")
        .eq("metric_slug", "work_date")
        .gte("value_text", range.start)
        .lte("value_text", range.end)
        .order("id", { ascending: true }),
    ),
  ]);
  const byId = new Map(saved.map((r) => [r.id, r]));
  for (const r of await readByIds<EntryRow>(
    "entries by work day",
    stated.map((m) => m.entry_id).filter((id) => !byId.has(id)),
    (ids) => live(SELECT).in("id", ids).order("id", { ascending: true }),
  )) {
    byId.set(r.id, r);
  }

  // A correction dated outside the period still replaces its original in it.
  const corrections = await readByIds<{ id: string; correction_of: string }>(
    "corrections",
    byId.keys(),
    (ids) => live(`id, correction_of, ${ORG}`).in("correction_of", ids).order("id", { ascending: true }),
  );
  const replaced = new Set(corrections.map((c) => c.correction_of));

  return countedOnce([...byId.values()])
    .filter((r) => r.worker_id !== null && !replaced.has(r.id))
    .map((r) => ({
      workerId: r.worker_id!,
      correctionOf: r.correction_of,
      projectId: r.project_id,
      work: deriveEntryWorkTime({
        entryId: r.id,
        createdAt: r.created_at,
        metrics: r.journal_entry_metrics ?? [],
      }),
      // The engagement names its person, also when their worker row is no
      // longer readable: an own approval is never the organization's.
      review: deriveIndependentReviewResult(
        r.journal_entry_confirmations,
        r.engagement_contexts?.profile_id ?? null,
      ),
      reviewEnabled: r.engagement_contexts?.journal_review_enabled !== false,
    }))
    .filter((e) => e.work.day >= range.start && e.work.day <= range.end);
}

/** The counted hour records of an organization that point at each entry,
 *  whatever day the record is on: a record of 1 December for an entry of 30
 *  November is the same work, and must not be counted in both months' files. A
 *  record keeps pointing at the version it was made from, so every earlier version of an entry counts too:
 *  an edit before confirmation links by `superseded_by`, after it by `correction_of`. */
export async function readRecordsOfEntries(
  supabase: SupabaseClient,
  organizationId: string,
  entries: readonly { readonly entryId: string; readonly correctionOf: string | null }[],
): Promise<Map<string, string[]>> {
  // Version id → the entries in the file that came from it.
  const versions = new Map<string, Set<string>>();
  let step = new Map<string, Set<string>>();
  const add = (id: string, heads: Iterable<string>) => {
    const known = versions.get(id) ?? new Set<string>();
    const fresh = [...heads].filter((h) => !known.has(h));
    if (fresh.length === 0) return;
    versions.set(id, new Set([...known, ...fresh]));
    step.set(id, new Set([...(step.get(id) ?? []), ...fresh]));
  };
  for (const e of entries) {
    add(e.entryId, [e.entryId]);
    if (e.correctionOf) add(e.correctionOf, [e.entryId]);
  }
  while (step.size > 0) {
    const from = step;
    step = new Map();
    const version = (what: string, by: "id" | "superseded_by") =>
      readByIds<{ id: string; superseded_by: string | null; correction_of: string | null }>(
        what,
        from.keys(),
        (ids) =>
          asAny(supabase)
            .from("journal_entries")
            .select("id, superseded_by, correction_of")
            .in(by, ids)
            .order("id", { ascending: true }),
      );
    const [reached, replaced] = await Promise.all([
      version("versions", "id"),
      version("earlier versions", "superseded_by"),
    ]);
    for (const v of reached) {
      if (v.correction_of) add(v.correction_of, from.get(v.id) ?? []);
    }
    for (const v of replaced) add(v.id, from.get(v.superseded_by!) ?? []);
  }

  const records = await readByIds<{ id: string; journal_entry_id: string; status: string | null }>(
    "records of the entries",
    versions.keys(),
    (ids) =>
      asAny(supabase)
        .from("work_hour_allocations")
        .select("id, journal_entry_id, status")
        .eq("organization_id", organizationId)
        .is("superseded_by", null)
        .in("journal_entry_id", ids)
        .order("id", { ascending: true }),
  );
  const recordsOf = new Map<string, string[]>();
  for (const r of records.filter(isCountedAllocation)) {
    for (const id of versions.get(r.journal_entry_id) ?? []) {
      recordsOf.set(id, [...(recordsOf.get(id) ?? []), r.id]);
    }
  }
  return recordsOf;
}

/** Names of the people in the file. The organization's own name for a linked
 *  person stands in when the account row is no longer readable (someone who
 *  has left still has hours to be paid). */
async function readWorkerNames(
  supabase: SupabaseClient,
  organizationId: string,
  workerIds: readonly string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const w of await readByIds<{ id: string } & Parameters<typeof resolveWorkerName>[0]>(
    "workers",
    workerIds,
    (ids) =>
      asAny(supabase)
        .from("workers")
        .select(`id, ${WORKER_NAME_FIELDS}`)
        .in("id", ids)
        .order("id", { ascending: true }),
  )) {
    const name = resolveWorkerName(w);
    if (name !== NO_READABLE_NAME) names.set(w.id, name);
  }
  for (const p of await readByIds<{ linked_worker_id: string; display_name: string | null }>(
    "roster names",
    workerIds.filter((id) => !names.has(id)),
    (ids) =>
      asAny(supabase)
        .from("organization_people")
        .select("linked_worker_id, display_name")
        .eq("organization_id", organizationId)
        .in("linked_worker_id", ids)
        .order("id", { ascending: true }),
  )) {
    const name = p.display_name?.trim();
    if (name) names.set(p.linked_worker_id, name);
  }
  return names;
}

export type CrewHoursResult =
  | { readonly status: "ok"; readonly organizationName: string; readonly rows: readonly CrewHoursRow[] }
  | { readonly status: "no-company" }
  | { readonly status: "other-workspace" }
  | { readonly status: "error" };

/** `askedOrg` = the organization whose form asked. It grants nothing: when it
 *  is no longer the active one, there is no file (never another company's). */
export async function readCrewHours(
  range: { readonly start: string; readonly end: string },
  askedOrg: string | null = null,
): Promise<CrewHoursResult> {
  const ctx = await resolveEmployerCompanyContext();
  if (ctx.kind !== "ok") return { status: "no-company" };
  if (askedOrg !== null && askedOrg !== ctx.organizationId) return { status: "other-workspace" };
  const { organizationId, organizationName } = ctx;
  const supabase = await createClient();

  try {
    const [allocations, entries, timesheets] = await Promise.all([
      getAllocationsForRange(range.start, range.end),
      readJournalEntries(supabase, organizationId, range),
      readOrganizationTimesheetsInPeriod(organizationId, range.start, range.end),
    ]);
    if (allocations.kind !== "ok" || timesheets.status !== "ok") return { status: "error" };

    const sites = await readByIds<{ id: string; name: string; project_id: string | null }>(
      "sites",
      allocations.rows.map((a) => a.workObjectId),
      (ids) =>
        asAny(supabase)
          .from("work_objects")
          .select("id, name, project_id")
          .eq("organization_id", organizationId)
          .in("id", ids)
          .order("id", { ascending: true }),
    );
    const [recordsOfEntries, workerNames, projects] = await Promise.all([
      readRecordsOfEntries(
        supabase,
        organizationId,
        entries.map((e) => ({ entryId: e.work.entryId, correctionOf: e.correctionOf })),
      ),
      readWorkerNames(supabase, organizationId, [
        ...new Set([...allocations.rows, ...entries].map((r) => r.workerId)),
      ]),
      readByIds<{ id: string; title: string | null }>(
        "projects",
        [...sites.map((s) => s.project_id), ...entries.map((e) => e.projectId)].filter(
          (id): id is string => id !== null,
        ),
        (ids) => asAny(supabase).from("projects").select("id, title").in("id", ids).order("id", { ascending: true }),
      ),
    ]);

    return {
      status: "ok",
      organizationName,
      rows: crewHoursRows({
        allocations: allocations.rows,
        entries,
        recordsOfEntries,
        timesheets: timesheets.sheets.map((s) => ({ status: s.status, lines: s.snapshot.lines })),
        workerNames,
        sites: new Map(sites.map((s) => [s.id, { name: s.name, projectId: s.project_id }])),
        projectTitles: new Map(
          projects.flatMap((p) => (p.title?.trim() ? [[p.id, p.title.trim()] as const] : [])),
        ),
      }),
    };
  } catch (e) {
    if (e instanceof ReadFailed) return { status: "error" };
    throw e;
  }
}
