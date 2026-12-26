/**
 * CREW HOURS — the organization's hours of a period as one table, for the
 * person who pays a crew or invoices a client. Pure: no IO, no Date.now().
 *
 * A representation, never a third ledger: the rows are the organization's own
 * hour records (`work_hour_allocations`) and the workers' journal entries in
 * its engagements (the one work-time rule, `lib/journal/work-time.ts`).
 *
 * EVERY WORK HOUR ONCE (decision 0025). The `hours` column may be summed:
 *   · a record the organization rejected is listed, and not counted;
 *   · a journal entry the organization's record points at, or one on a day the
 *     organization recorded that person's hours itself, may be the same work.
 *     It is listed with its hours beside, and not added: doubt is shown, not
 *     guessed (the rule `organization-all-time.ts` applies to its periods).
 * UNKNOWN IS NOT ZERO: an entry with no stated duration says "unknown", and
 * day units stay days.
 */
import type { EntryWorkTime } from "@/lib/journal/work-time";
import type { ReviewResult } from "@/lib/journal/review-status";
import { csvExportCell, csvSafeCell, exportFileSlug } from "@/lib/projects/operations-report";
import type { TimesheetLine, TimesheetStatus } from "@/lib/timesheets/timesheets-model";
import {
  isCountedAllocation,
  type WorkHourAllocation,
} from "@/lib/work-hours/allocations-model";

export type CrewConfirmation = "approved" | "awaiting" | "recorded" | "returned" | "rejected";
export type CrewNotCounted = "rejected" | "companyRecord";
export type CrewHoursSource = "company" | "journal";

export type CrewJournalEntry = {
  readonly workerId: string;
  readonly correctionOf: string | null;
  readonly projectId: string | null;
  readonly work: EntryWorkTime;
  /** The current review result by someone other than the worker. */
  readonly review: ReviewResult;
  /** False = the organization does not review this engagement's entries. */
  readonly reviewEnabled: boolean;
};

export type CrewTimesheet = {
  readonly status: TimesheetStatus;
  readonly lines: readonly Pick<TimesheetLine, "lineKey" | "value" | "unit">[];
};

export type CrewHoursInput = {
  readonly allocations: readonly WorkHourAllocation[];
  readonly entries: readonly CrewJournalEntry[];
  /** Entry id → the counted records of the organization that point at it: through
   *  any earlier version of the entry, and also from a record dated outside the
   *  period. */
  readonly recordsOfEntries: ReadonlyMap<string, readonly string[]>;
  /** The organization's timesheets that touch the period: their decision is
   *  the confirmation of the lines they froze. */
  readonly timesheets: readonly CrewTimesheet[];
  readonly workerNames: ReadonlyMap<string, string>;
  readonly sites: ReadonlyMap<string, { readonly name: string; readonly projectId: string | null }>;
  readonly projectTitles: ReadonlyMap<string, string>;
};

/** `null` = it exists and could not be read or was not stated (unknown);
 *  `""` = the record names none. */
export type CrewHoursRow = {
  readonly workerId: string;
  readonly workerName: string | null;
  readonly day: string;
  readonly site: string | null;
  readonly project: string | null;
  readonly projectId: string | null;
  /** The recorded amount; `null` = no duration was stated. */
  readonly hours: number | null;
  readonly dayUnits: number;
  readonly confirmation: CrewConfirmation;
  readonly source: CrewHoursSource;
  readonly notCounted: CrewNotCounted | null;
  /** The organization's own hour record: this row's, or those that point at
   *  this row's journal entry. */
  readonly recordIds: readonly string[];
};

type FrozenLine = { readonly value: number; readonly unit: string; readonly status: TimesheetStatus };

const DECISION_ORDER: readonly TimesheetStatus[] = ["approved", "rejected", "submitted"];

/** The timesheet decision about a record: only when EVERY line of it stands in
 *  the document with the same amount. A record changed since is undecided. */
function timesheetDecision(
  frozen: ReadonlyMap<string, readonly FrozenLine[]>,
  lines: readonly { readonly key: string; readonly value: number; readonly unit: string }[],
): TimesheetStatus | null {
  if (lines.length === 0) return null;
  return (
    DECISION_ORDER.find((status) =>
      lines.every((l) =>
        (frozen.get(l.key) ?? []).some(
          (f) => f.status === status && f.value === l.value && f.unit === l.unit,
        ),
      ),
    ) ?? null
  );
}

const BY_TIMESHEET: Partial<Record<TimesheetStatus, CrewConfirmation>> = {
  approved: "approved",
  submitted: "awaiting",
  rejected: "returned",
};

function allocationConfirmation(a: WorkHourAllocation, sheet: TimesheetStatus | null): CrewConfirmation {
  if (a.status === "rejected") return "rejected";
  if (a.status === "approved") return "approved";
  return (sheet && BY_TIMESHEET[sheet]) ?? (a.status === "submitted" ? "awaiting" : "recorded");
}

function entryConfirmation(e: CrewJournalEntry, sheet: TimesheetStatus | null): CrewConfirmation {
  if (e.review === "approved") return "approved";
  if (e.review === "rejected") return "rejected";
  if (e.review !== "submitted") return "returned";
  return (sheet && BY_TIMESHEET[sheet]) ?? (e.reviewEnabled ? "awaiting" : "recorded");
}

export function crewHoursRows(input: CrewHoursInput): CrewHoursRow[] {
  const frozen = new Map<string, FrozenLine[]>();
  for (const sheet of input.timesheets) {
    for (const l of sheet.lines) {
      const list = frozen.get(l.lineKey) ?? [];
      list.push({ value: l.value, unit: l.unit, status: sheet.status });
      frozen.set(l.lineKey, list);
    }
  }

  const companyDays = new Set<string>();
  for (const a of input.allocations) {
    if (!isCountedAllocation(a)) continue;
    companyDays.add(`${a.workerId}|${a.workDate}`);
  }

  const name = (workerId: string) => input.workerNames.get(workerId) ?? null;
  const project = (id: string | null) => (id === null ? "" : (input.projectTitles.get(id) ?? null));

  const rows: CrewHoursRow[] = input.allocations.map((a) => {
    const site = input.sites.get(a.workObjectId);
    const sheet = timesheetDecision(frozen, [{ key: `alloc:${a.id}`, value: a.hours, unit: "hours" }]);
    return {
      workerId: a.workerId,
      workerName: name(a.workerId),
      day: a.workDate,
      site: site?.name ?? null,
      project: site ? project(site.projectId) : null,
      projectId: site?.projectId ?? null,
      hours: a.hours,
      dayUnits: 0,
      confirmation: allocationConfirmation(a, sheet),
      source: "company",
      notCounted: isCountedAllocation(a) ? null : "rejected",
      recordIds: [a.id],
    };
  });

  for (const e of input.entries) {
    const { work } = e;
    const sheet = timesheetDecision(
      frozen,
      work.lines.map((l) => ({ key: l.lineKey, value: l.value, unit: l.unit })),
    );
    const confirmation = entryConfirmation(e, sheet);
    const recordIds = input.recordsOfEntries.get(work.entryId) ?? [];
    const companyRecord =
      companyDays.has(`${e.workerId}|${work.day}`) || recordIds.length > 0;
    rows.push({
      workerId: e.workerId,
      workerName: name(e.workerId),
      day: work.day,
      site: "",
      project: project(e.projectId),
      projectId: e.projectId,
      hours: work.totalHours > 0 ? work.totalHours : null,
      dayUnits: work.totalDayUnits,
      confirmation,
      source: "journal",
      notCounted:
        confirmation === "rejected" ? "rejected" : companyRecord ? "companyRecord" : null,
      recordIds,
    });
  }

  // People together, their days in order. An unreadable name goes last.
  return rows.sort(
    (a, b) =>
      Number(a.workerName === null) - Number(b.workerName === null) ||
      (a.workerName ?? "").localeCompare(b.workerName ?? "") ||
      a.workerId.localeCompare(b.workerId) ||
      a.day.localeCompare(b.day) ||
      a.source.localeCompare(b.source),
  );
}

export const CREW_HOURS_COLUMNS = [
  "worker",
  "date",
  "site",
  "project",
  "hours",
  "days",
  "confirmation",
  "source",
  "notCountedHours",
  "notCountedDays",
  "notCountedReason",
  "workerId",
] as const;

/** Words of the file in the reader's language: `columns.worker`, `unknown`… */
export type CrewHoursWords = (key: string) => string;

export type CrewHoursCell = string | number;

/** THE ONE TABLE behind the CSV and the Excel download. No total row: a sum
 *  over the hours column counts every line once. */
export function crewHoursTable(
  rows: readonly CrewHoursRow[],
  t: CrewHoursWords,
): { readonly header: readonly string[]; readonly rows: readonly (readonly CrewHoursCell[])[] } {
  const unknown = t("unknown");
  return {
    header: CREW_HOURS_COLUMNS.map((c) => t(`columns.${c}`)),
    rows: rows.map((r) => {
      // Work stated in days carries no hour figure; nothing stated is unknown.
      const amount: CrewHoursCell = r.hours ?? (r.dayUnits > 0 ? "" : unknown);
      const counted = r.notCounted === null;
      return [
        r.workerName ?? unknown,
        r.day,
        r.site ?? unknown,
        r.project ?? unknown,
        counted ? amount : "",
        counted && r.dayUnits > 0 ? r.dayUnits : "",
        t(`confirmation.${r.confirmation}`),
        t(`source.${r.source}`),
        counted ? "" : amount,
        !counted && r.dayUnits > 0 ? r.dayUnits : "",
        r.notCounted ? t(`notCounted.${r.notCounted}`) : "",
        r.workerId,
      ];
    }),
  };
}

export function crewHoursCsv(table: ReturnType<typeof crewHoursTable>): string {
  const cell = (v: CrewHoursCell) =>
    typeof v === "number" ? csvExportCell(String(v)) : csvSafeCell(v);
  const lines = [table.header, ...table.rows].map((row) => row.map(cell).join(","));
  // BOM so spreadsheet apps read Lithuanian letters as UTF-8.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function crewHoursFilename(
  organizationName: string,
  range: { readonly start: string; readonly end: string },
  extension: "csv" | "xlsx",
): string {
  return `${["worker-hours", exportFileSlug(organizationName), range.start, range.end]
    .filter(Boolean)
    .join("-")}.${extension}`;
}
