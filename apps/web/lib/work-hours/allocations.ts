import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { readAllPages } from "@/lib/journal/journal-list-core";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import {
  isAllocationMigrationMissingCode,
  isValidAllocationStatus,
  type WorkHourAllocation,
} from "@/lib/work-hours/allocations-model";

/**
 * WORK-HOUR ALLOCATIONS — reads.
 *
 * The organization is ALWAYS resolved server-side through the one employer
 * context resolver, exactly as `lib/objects` does. A client-supplied
 * organization id is never trusted, and RLS is the second lock behind it:
 * `owns_worker OR manages_organization OR is_admin`, the same predicate
 * `timesheets` uses, so an operator sees the same people in both surfaces.
 */

/** `work_hour_allocations` is newer than the generated Database types, and
 *  the same escape hatch `lib/objects/objects.ts` uses for `work_objects`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return c as any;
}

const SELECT_COLUMNS =
  "id, organization_id, worker_id, entered_by, work_date, work_object_id, " +
  "hours_numeric, note, source, status, journal_entry_id, correction_of, " +
  "superseded_by, created_at";

type Row = {
  id: string;
  organization_id: string;
  worker_id: string;
  entered_by: string;
  work_date: string;
  work_object_id: string;
  hours_numeric: number | string;
  note: string | null;
  source: string | null;
  status: string | null;
  journal_entry_id: string | null;
  correction_of: string | null;
  superseded_by: string | null;
  created_at: string;
  /** Present only on the person-scoped read (`WORKER_SELECT_COLUMNS`). */
  work_objects?: { project_id: string | null } | null;
};

/** The person's own ledger read also names each line's project (the work
 *  object's `project_id`, under the same RLS) so the one professional history
 *  can tell a timesheet line on another project from the same work the person
 *  wrote in the journal (owner 2026-12-05). Unreadable object = no project. */
const WORKER_SELECT_COLUMNS = `${SELECT_COLUMNS}, work_objects(project_id)`;

function toAllocation(r: Row): WorkHourAllocation | null {
  const status = r.status ?? "recorded";
  if (!isValidAllocationStatus(status)) return null;
  // numeric(5,2) arrives as a string over PostgREST; a silent NaN here would
  // become a missing hour on somebody's payslip.
  const hours = typeof r.hours_numeric === "string" ? Number(r.hours_numeric) : r.hours_numeric;
  if (!Number.isFinite(hours)) return null;
  return {
    id: r.id,
    organizationId: r.organization_id,
    workerId: r.worker_id,
    enteredBy: r.entered_by,
    workDate: r.work_date,
    workObjectId: r.work_object_id,
    hours,
    note: r.note ?? null,
    source: r.source ?? "manual",
    status,
    journalEntryId: r.journal_entry_id ?? null,
    correctionOf: r.correction_of ?? null,
    supersededBy: r.superseded_by ?? null,
    createdAt: r.created_at,
    ...(r.work_objects !== undefined ? { workObjectProjectId: r.work_objects?.project_id ?? null } : {}),
  };
}

export type AllocationsResult =
  | {
      readonly kind: "ok";
      readonly organizationId: string;
      readonly rows: readonly WorkHourAllocation[];
    }
  /** The table is not in this database yet. Distinct from "no rows", because
   *  "nobody worked" and "the feature is not installed" must never look the
   *  same to an operator. */
  | { readonly kind: "needs-migration" }
  | { readonly kind: "no-company" }
  | { readonly kind: "error" };

async function readAllocations(
  build: (q: ReturnType<ReturnType<typeof asAny>["from"]>) => unknown,
): Promise<AllocationsResult> {
  const ctx = await resolveEmployerCompanyContext();
  if (ctx.kind !== "ok") return { kind: "no-company" };

  const supabase = await createClient();
  const base = asAny(supabase)
    .from("work_hour_allocations")
    .select(SELECT_COLUMNS)
    .eq("organization_id", ctx.organizationId);

  const res = await (build(base) as Promise<{
    data: Row[] | null;
    error: { code?: string; message?: string } | null;
  }>);

  if (res.error) {
    if (isAllocationMigrationMissingCode(res.error.code)) {
      return { kind: "needs-migration" };
    }
    // Code only — a message can carry row content.
    console.error("[work-hours] read failed:", res.error.code);
    return { kind: "error" };
  }
  const rows = (res.data ?? [])
    .map(toAllocation)
    .filter((a): a is WorkHourAllocation => a !== null);
  return { kind: "ok", organizationId: ctx.organizationId, rows };
}

/**
 * ONE PERSON's live hour records, across every organization that recorded
 * them — the Work Journal's "work in numbers" reads these beside the diary
 * (issue #1689, owner §19: the imported-timesheet ledger must not stay a
 * second hour universe invisible to the person).
 *
 * No employer context: the caller passes the worker id and RLS decides —
 * `owns_worker(worker_id)` for the person, `manages_organization` for a
 * manager reading a member (the person page). Superseded rows are excluded
 * (a corrected figure is counted once). Bounded by the same read limit the
 * operator grid uses. Distinguishes "the table is not installed" from "no
 * rows" and from "the read failed": the consumer must render UNKNOWN for a
 * failure, never a zero that reads as "nothing recorded" (SEP-7).
 */
export type WorkerAllocationsResult =
  | { readonly kind: "ok"; readonly rows: readonly WorkHourAllocation[] }
  | { readonly kind: "needs-migration" }
  | { readonly kind: "error" };

/** 20 pages of 1000: the ceiling for ONE person's whole ledger. */
const WORKER_LEDGER_MAX_PAGES = 20;

export async function readAllocationsForWorker(
  supabase: SupabaseClient,
  workerId: string,
): Promise<WorkerAllocationsResult> {
  // PAGED (the server answers at most 1000 rows per request): a single
  // .limit(2000) silently returned the newest 1000 records, and every total
  // built on them — experience, Living CV, work in numbers — read as complete
  // while the oldest records were missing. A person's whole ledger is read;
  // past the ceiling the read is UNKNOWN, never a lower figure shown as all.
  const res = await readAllPages<Row>(
    () =>
      asAny(supabase)
        .from("work_hour_allocations")
        .select(WORKER_SELECT_COLUMNS)
        .eq("worker_id", workerId)
        .is("superseded_by", null)
        .order("work_date", { ascending: false })
        .order("id", { ascending: false }),
    { pageSize: 1000, maxPages: WORKER_LEDGER_MAX_PAGES },
  );
  if (res.error) {
    const code = (res.error as { code?: string }).code;
    if (isAllocationMigrationMissingCode(code)) {
      return { kind: "needs-migration" };
    }
    console.error("[work-hours] worker read failed:", code);
    return { kind: "error" };
  }
  if (res.truncated) {
    console.error("[work-hours] worker ledger exceeds the read ceiling");
    return { kind: "error" };
  }
  const rows = res.rows
    .map(toAllocation)
    .filter((a): a is WorkHourAllocation => a !== null);
  return { kind: "ok", rows };
}

/** Everything recorded for one day, newest first — the quick-entry surface's
 *  running list, and what the operator checks before moving on. */
export async function getAllocationsForDate(
  workDate: string,
): Promise<AllocationsResult> {
  return readAllocationsPaged((q) =>
    q
      .eq("work_date", workDate)
      .is("superseded_by", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }),
  );
}

/** 20 pages of 1000: the ceiling for one organization-scoped ledger read. */
const ORG_LEDGER_MAX_PAGES = 20;

/**
 * THE ORGANIZATION'S LEDGER READ, PAGED (audit 2026-10-20). The server
 * answers at most 1000 rows per request; the month grid, the range report,
 * the project's hours and the re-import duplicate check each asked for
 * `.limit(2000)` and silently worked from the first 1000 — a project page
 * that disagreed with the CV, and a re-imported month whose late rows passed
 * the duplicate check and were written twice. Every page of the same ordered
 * read is fetched; past the ceiling the read is an error (UNKNOWN), never a
 * partial list read as complete. `build` must order by a stable key.
 */
async function readAllocationsPaged(
  build: (q: ReturnType<ReturnType<typeof asAny>["from"]>) => unknown,
): Promise<AllocationsResult> {
  const ctx = await resolveEmployerCompanyContext();
  if (ctx.kind !== "ok") return { kind: "no-company" };
  const supabase = await createClient();
  const rows: Row[] = [];
  for (let page = 0; page < ORG_LEDGER_MAX_PAGES; page += 1) {
    const from = page * 1000;
    const q = asAny(supabase)
      .from("work_hour_allocations")
      .select(SELECT_COLUMNS)
      .eq("organization_id", ctx.organizationId);
    const res = (await (build(q) as { range: (a: number, b: number) => Promise<unknown> }).range(
      from,
      from + 999,
    )) as { data: Row[] | null; error: { code?: string; message?: string } | null };
    if (res.error) {
      if (isAllocationMigrationMissingCode(res.error.code)) return { kind: "needs-migration" };
      console.error("[work-hours] paged read failed:", res.error.code);
      return { kind: "error" };
    }
    const batch = res.data ?? [];
    rows.push(...batch);
    if (batch.length < 1000) {
      return {
        kind: "ok",
        organizationId: ctx.organizationId,
        rows: rows.map(toAllocation).filter((a): a is WorkHourAllocation => a !== null),
      };
    }
  }
  console.error("[work-hours] organization ledger exceeds the read ceiling");
  return { kind: "error" };
}

/**
 * One calendar month, for the manager grid and the export.
 *
 * `monthStart` is the first day (`YYYY-MM-01`); the range is half-open so the
 * last day of the month is included and the first of the next is not — the
 * off-by-one that would otherwise move hours between months.
 */
export async function getAllocationsForMonth(
  monthStart: string,
): Promise<AllocationsResult> {
  const start = new Date(`${monthStart}T00:00:00.000Z`);
  const next = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1),
  );
  const nextIso = next.toISOString().slice(0, 10);
  return readAllocationsPaged((q) =>
    q
      .gte("work_date", monthStart)
      .lt("work_date", nextIso)
      .is("superseded_by", null)
      .order("work_date", { ascending: true })
      .order("id", { ascending: true }),
  );
}

/**
 * An inclusive calendar-day window of the organization's live hour records
 * — the org-keyed read the windowed journal report composes BESIDE its
 * journal figures (owner §19: one ledger next to the other, never summed).
 * Same resolver, same RLS, same bound as the month grid.
 */
export async function getAllocationsForRange(
  startIso: string,
  endIso: string,
): Promise<AllocationsResult> {
  return readAllocationsPaged((q) =>
    q
      .gte("work_date", startIso)
      .lte("work_date", endIso)
      .is("superseded_by", null)
      .order("work_date", { ascending: true })
      .order("id", { ascending: true }),
  );
}

/**
 * The organization's live hour records on a set of work objects — the
 * per-project reading (a project's objects carry `work_objects.project_id`).
 * `objectIds` NARROWS the org-keyed read; it never widens it.
 */
export async function getAllocationsForObjects(
  objectIds: readonly string[],
): Promise<AllocationsResult> {
  // Every object, in chunks of 100 ids (a project with more objects lost
  // the hours of the rest to a silent slice).
  const unique = [...new Set(objectIds)];
  let organizationId: string | null = null;
  const rows: WorkHourAllocation[] = [];
  for (let i = 0; i < unique.length || i === 0; i += 100) {
    const ids = unique.slice(i, i + 100);
    const res = await readAllocationsPaged((q) =>
      q
        .in("work_object_id", ids)
        .is("superseded_by", null)
        .order("work_date", { ascending: true })
        .order("id", { ascending: true }),
    );
    if (res.kind !== "ok") return res;
    organizationId = res.organizationId;
    rows.push(...res.rows);
    if (unique.length === 0) break;
  }
  return { kind: "ok", organizationId: organizationId!, rows };
}

/**
 * The caller's most recent allocations, used ONLY to warn about an accidental
 * re-submit. Superseded rows are included deliberately: a correction should
 * not make the original invisible to the duplicate check.
 */
export async function getRecentAllocations(
  workDate: string,
  limit = 25,
): Promise<AllocationsResult> {
  return readAllocations((q) =>
    q.eq("work_date", workDate).order("created_at", { ascending: false }).limit(limit),
  );
}
