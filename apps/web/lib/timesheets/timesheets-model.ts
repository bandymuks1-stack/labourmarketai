import { csvExportCell, exportFileSlug } from "@/lib/projects/operations-report";
import { formatUtcDateRange, weekdayName } from "@/lib/time/display";
import { isValidTimeZone, localDayKey } from "@/lib/time/local-day";

/**
 * Pure timesheet model (functional completion train V2, audit WORK section —
 * the MISSING "timesheet" row) — shared by the server read service, the
 * server actions, the CSV export route, the guard test and the planning-page
 * timesheets section. No server-only imports, no IO.
 *
 * The model codes against the `public.timesheets` contract the SEPARATE,
 * human-gated migration 20260817170000_timesheets_v1 proposes. That migration
 * IS APPLIED in production (and its derivation was replaced by
 * 20260818150000_journal_canonical_work_time_v1); the read/action layers keep
 * their honest degradation path for stacks where it is absent — nothing here
 * fakes an hour.
 *
 * DERIVED, NEVER A SECOND HOURS STORE: a timesheet's lines are a frozen COPY
 * of journal-derived rows — the CANONICAL source is `journal_entry_metrics`
 * (`fragment_time`, or entry-level `quantity` in a time unit), resolved by
 * `lib/journal/work-time` and by `timesheet_compute_lines_v1`.
 *
 * It is NOT `journal_entry_work_items`. That table has zero lifetime inserts
 * and no writer anywhere; an earlier revision of this comment named it, and a
 * later audit re-diagnosed the whole feature from this sentence rather than
 * from the deployed function. The deployed function reports its own source as
 * `journal_entry_metrics` — trust that, not this comment. The Work Journal
 * stays the only live hours truth; correcting hours happens in the journal,
 * then refresh + resubmit. Approval runs on the canonical Workflow & Approval
 * Engine (context_entity_type = 'timesheet') — nothing re-implemented here.
 */

export const TIMESHEET_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "reopened",
] as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[number];

/** Statuses the worker can still act on (refresh / submit). */
export const EDITABLE_TIMESHEET_STATUSES = ["draft", "reopened"] as const;

/** Statuses an org manager can reopen from (history note required). */
export const REOPENABLE_TIMESHEET_STATUSES = ["approved", "rejected"] as const;

export const TIMESHEET_EVENT_ACTIONS = [
  "created",
  "refreshed",
  "submitted",
  "approved",
  "rejected",
  "reopened",
] as const;
export type TimesheetEventAction = (typeof TIMESHEET_EVENT_ACTIONS)[number];

/** Period bounds — mirrored by the gated RPC + table CHECK (≤31 inclusive
 *  days; end never before start). Single contract. */
export const TIMESHEET_MAX_PERIOD_DAYS = 31;
export const TIMESHEET_REOPEN_NOTE_MIN = 3;
export const TIMESHEET_REOPEN_NOTE_MAX = 500;

/** Bounded reads everywhere — timesheet surfaces never stream unbounded rows. */
export const TIMESHEET_READ_LIMIT = 50;

/**
 * Postgres/PostgREST error codes that mean "the timesheets migration is not
 * applied yet": missing relation, missing column, missing function, and the
 * PostgREST schema-cache miss for an RPC. The read layer and the actions map
 * ALL of these to the honest "not available yet" state — never a crash.
 */
export const TIMESHEET_MIGRATION_MISSING_ERROR_CODES = [
  "42P01",
  "42703",
  "42883",
  "PGRST202",
] as const;

export function isTimesheetMigrationMissingCode(
  code: string | undefined,
): boolean {
  return (
    TIMESHEET_MIGRATION_MISSING_ERROR_CODES as readonly string[]
  ).includes(code ?? "");
}

export function isValidTimesheetStatus(v: string): v is TimesheetStatus {
  return (TIMESHEET_STATUSES as readonly string[]).includes(v);
}

export function isEditableTimesheetStatus(status: TimesheetStatus): boolean {
  return (EDITABLE_TIMESHEET_STATUSES as readonly string[]).includes(status);
}

export function isReopenableTimesheetStatus(status: TimesheetStatus): boolean {
  return (REOPENABLE_TIMESHEET_STATUSES as readonly string[]).includes(status);
}

const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;

/** Strict "YYYY-MM-DD" shape check (calendar validity is the DB's job). */
export function isIsoDay(v: string): boolean {
  return DAY_RX.test(v);
}

/**
 * Inclusive day count of a period, or null when the shape/order is invalid
 * or the span exceeds the 31-day bound — the SAME rule the RPC and the table
 * CHECK enforce, so the form can refuse before a round trip.
 */
export function timesheetPeriodDays(
  periodStart: string,
  periodEnd: string,
): number | null {
  if (!isIsoDay(periodStart) || !isIsoDay(periodEnd)) return null;
  const a = Date.parse(`${periodStart}T00:00:00Z`);
  const b = Date.parse(`${periodEnd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  const days = Math.round((b - a) / 86_400_000) + 1;
  return days <= TIMESHEET_MAX_PERIOD_DAYS ? days : null;
}

/** `iso` moved by `days` calendar days (UTC), or null for a malformed day. */
export function addIsoDays(iso: string, days: number): string | null {
  if (!isIsoDay(iso)) return null;
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

/** The last day a period starting on `periodStart` may end on (the 31-day
 *  bound, inclusive) — what the form offers as the end field's `max`. */
export function timesheetLatestPeriodEnd(periodStart: string): string | null {
  return addIsoDays(periodStart, TIMESHEET_MAX_PERIOD_DAYS - 1);
}

/**
 * Whether a new period overlaps one of the person's own timesheets for the
 * same organization — the SAME rule `create_timesheet_v1` enforces (inclusive
 * date ranges, any status), so the form can refuse before a round trip.
 */
export function timesheetPeriodOverlaps(
  existing: readonly {
    readonly organizationId: string;
    readonly periodStart: string;
    readonly periodEnd: string;
  }[],
  organizationId: string,
  periodStart: string,
  periodEnd: string,
): boolean {
  if (!isIsoDay(periodStart) || !isIsoDay(periodEnd)) return false;
  return existing.some(
    (s) =>
      s.organizationId === organizationId &&
      s.periodStart <= periodEnd &&
      periodStart <= s.periodEnd,
  );
}

/** First/last day of the month containing `todayIso` — the form's default
 *  period (a natural month always satisfies the 31-day bound). */
export function currentMonthPeriod(todayIso: string): {
  readonly start: string;
  readonly end: string;
} {
  const month = todayIso.slice(0, 7);
  const first = `${month}-01`;
  const d = new Date(`${first}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return { start: first, end: d.toISOString().slice(0, 10) };
}

export type TimesheetRow = {
  readonly id: string;
  readonly organizationId: string;
  readonly workerId: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly status: TimesheetStatus;
  readonly submittedAt: string | null;
  readonly decidedAt: string | null;
  readonly createdAt: string;
  readonly snapshot: TimesheetSnapshot;
};

/** One derived line — a frozen COPY of a canonical work-time value derived
 *  from the entry's own `journal_entry_metrics` (owner ruling 2026-08-18). */
export type TimesheetLine = {
  /** Deterministic identity of the derived line: `<entryId>#f<index>` for a
   *  per-activity line, `<entryId>#entry` for an entry-level one. */
  readonly lineKey: string;
  readonly journalEntryId: string;
  /** 1-based activity index within the entry; null for an entry-level line. */
  readonly fragmentIndex: number | null;
  readonly day: string;
  readonly title: string;
  /** The worker's own phrase this duration was recorded against. */
  readonly evidencePhrase: string | null;
  readonly workTypeKey: string | null;
  /** The recorded numeric value in its RECORDED unit — never converted by
   *  invention. */
  readonly value: number;
  readonly unit: "hours" | "minutes" | "days";
  /** Which canonical rule produced this line. `work_hour_allocation` lines
   *  come from the canonical `work_hour_allocations` row-level hour fact
   *  (M3, 20260831170000) rather than from journal metrics. */
  readonly derivedFrom: "fragment_time" | "entry_quantity" | "work_hour_allocation";
  /** `journal_entry_metrics.source` of the row behind this line. */
  readonly metricSource: string | null;
  readonly projectId: string | null;
  readonly projectTitle: string | null;
  /**
   * Chain step A — the task these hours evidence, attributed ONLY when the
   * journal entry has EXACTLY ONE live task link. Two or more links leave
   * this null: the hours still count in full, exactly once, they are simply
   * not claimed for any one task. Never a guess.
   */
  readonly taskId: string | null;
  readonly taskTitle: string | null;
  /**
   * How many live task links the entry carries. Emitted so the ambiguity is
   * VISIBLE rather than silent — a reader sees "3 linked, so not attributed"
   * instead of wondering why taskId is empty. 0 on snapshots frozen before
   * attribution existed.
   */
  readonly taskLinkCount: number;
};

/** An entry-level duration the per-activity rule superseded. Reported so the
 *  ambiguity is visible on the document, never silently dropped. */
export type TimesheetConflict = {
  readonly journalEntryId: string;
  readonly reason: string;
  readonly value: number;
  readonly unit: string;
};

export type TimesheetTotals = {
  /** hours + minutes/60 lines, in hours. */
  readonly totalHours: number;
  /** 'days'-unit lines, totalled separately — NEVER multiplied into hours. */
  readonly totalDayUnits: number;
  readonly lineCount: number;
};

export type TimesheetSnapshot = {
  readonly computedAt: string | null;
  /** Which store the lines were derived from. `journal_entry_metrics` is the
   *  canonical answer; anything else means an old snapshot. */
  readonly source: string | null;
  readonly lines: readonly TimesheetLine[];
  /** Entries whose entry-level duration was NOT counted because the worker
   *  also recorded per-activity times. */
  readonly conflicts: readonly TimesheetConflict[];
  readonly totals: TimesheetTotals;
};

export const EMPTY_TIMESHEET_TOTALS: TimesheetTotals = {
  totalHours: 0,
  totalDayUnits: 0,
  lineCount: 0,
};

const LINE_UNITS = new Set(["hours", "minutes", "days"]);

/**
 * Parse the jsonb snapshot defensively — a malformed line is DROPPED, never
 * guessed at, and totals are re-derived from the surviving lines so the CSV
 * can never disagree with its own rows.
 */
export function parseTimesheetSnapshot(raw: unknown): TimesheetSnapshot {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const rawLines = Array.isArray(obj.lines) ? obj.lines : [];
  const lines: TimesheetLine[] = [];
  for (const entry of rawLines) {
    if (!entry || typeof entry !== "object") continue;
    const l = entry as Record<string, unknown>;
    const day = typeof l.day === "string" ? l.day : "";
    const unit = typeof l.unit === "string" ? l.unit : "";
    const value = typeof l.value === "number" ? l.value : Number.NaN;
    if (!DAY_RX.test(day) || !LINE_UNITS.has(unit) || !Number.isFinite(value)) {
      continue;
    }
    lines.push({
      lineKey: String(l.lineKey ?? ""),
      journalEntryId: String(l.journalEntryId ?? ""),
      fragmentIndex:
        typeof l.fragmentIndex === "number" && Number.isInteger(l.fragmentIndex)
          ? l.fragmentIndex
          : null,
      day,
      title: typeof l.title === "string" ? l.title : "",
      evidencePhrase:
        typeof l.evidencePhrase === "string" ? l.evidencePhrase : null,
      workTypeKey: typeof l.workTypeKey === "string" ? l.workTypeKey : null,
      value,
      unit: unit as TimesheetLine["unit"],
      derivedFrom:
        l.derivedFrom === "entry_quantity" ||
        l.derivedFrom === "work_hour_allocation"
          ? l.derivedFrom
          : "fragment_time",
      metricSource:
        typeof l.metricSource === "string" ? l.metricSource : null,
      projectId: typeof l.projectId === "string" ? l.projectId : null,
      projectTitle:
        typeof l.projectTitle === "string" ? l.projectTitle : null,
      // Absent on every snapshot frozen before chain step A. A missing field
      // reads as "not attributed", never as an error — a historic timesheet
      // must keep parsing exactly as it did.
      taskId: typeof l.taskId === "string" ? l.taskId : null,
      taskTitle: typeof l.taskTitle === "string" ? l.taskTitle : null,
      taskLinkCount:
        typeof l.taskLinkCount === "number" && Number.isInteger(l.taskLinkCount)
          ? l.taskLinkCount
          : 0,
    });
  }
  const rawConflicts = Array.isArray(obj.conflicts) ? obj.conflicts : [];
  const conflicts: TimesheetConflict[] = [];
  for (const entry of rawConflicts) {
    if (!entry || typeof entry !== "object") continue;
    const c = entry as Record<string, unknown>;
    const value = typeof c.value === "number" ? c.value : Number.NaN;
    if (!Number.isFinite(value)) continue;
    conflicts.push({
      journalEntryId: String(c.journalEntryId ?? ""),
      reason: typeof c.reason === "string" ? c.reason : "",
      value,
      unit: typeof c.unit === "string" ? c.unit : "",
    });
  }
  return {
    computedAt: typeof obj.computedAt === "string" ? obj.computedAt : null,
    source: typeof obj.source === "string" ? obj.source : null,
    lines,
    conflicts,
    totals: deriveTimesheetTotals(lines),
  };
}

/** Re-derive totals from lines (pure) — the display/CSV truth. */
export function deriveTimesheetTotals(
  lines: readonly TimesheetLine[],
): TimesheetTotals {
  let totalHours = 0;
  let totalDayUnits = 0;
  for (const line of lines) {
    if (line.unit === "hours") totalHours += line.value;
    else if (line.unit === "minutes") totalHours += line.value / 60;
    else totalDayUnits += line.value;
  }
  return {
    totalHours: Math.round(totalHours * 100) / 100,
    totalDayUnits: Math.round(totalDayUnits * 100) / 100,
    lineCount: lines.length,
  };
}

/** Hours a line contributes (0 for 'days' lines — no invented conversion). */
export function lineHours(line: Pick<TimesheetLine, "value" | "unit">): number {
  if (line.unit === "hours") return line.value;
  if (line.unit === "minutes") return Math.round((line.value / 60) * 100) / 100;
  return 0;
}

/* ------------------------------------------------------------------ */
/* CSV export — REAL hours (closes the audit's "exports carry no       */
/* hours"). RFC-4180 quoting, UTF-8, deterministic column order.       */
/* ------------------------------------------------------------------ */

/** A timesheet as it leaves the product: the document and who it is about.
 *  `null` = the name could not be read; the file says so. */
export type TimesheetExportSheet = TimesheetRow & {
  readonly workerName: string | null;
  readonly organizationName: string | null;
};

export const TIMESHEET_CSV_COLUMNS = [
  "worker",
  "organization",
  "period_start",
  "period_end",
  "status",
  "day",
  "title",
  "work_type",
  "project",
  "task",
  "value",
  "unit",
  "hours",
  "derived_from",
  "evidence",
] as const;

function csvRow(cells: readonly string[]): string {
  return cells.map(csvExportCell).join(",");
}

/** One cell of the export table: text stays text, an amount stays a number. */
export type TimesheetExportCell = string | number;

/**
 * THE ONE EXPORT TABLE. CSV and Excel are two encodings of these rows, so
 * the two downloads can never disagree on a column or a total. One row per
 * line (real hours per line), then a TOTAL row per unit family, aligned to
 * `TIMESHEET_CSV_COLUMNS` (value, unit and hours in their own columns). An
 * empty timesheet exports its header + zero totals honestly — never
 * invented rows.
 */
export function timesheetExportRows(
  sheet: TimesheetExportSheet,
): readonly (readonly TimesheetExportCell[])[] {
  const rows: TimesheetExportCell[][] = [];
  const parties = [sheet.workerName ?? "unknown", sheet.organizationName ?? "unknown"];
  for (const line of sheet.snapshot.lines) {
    rows.push([
      ...parties,
      sheet.periodStart,
      sheet.periodEnd,
      sheet.status,
      line.day,
      line.title,
      line.workTypeKey ?? "",
      line.projectTitle ?? "",
      // Empty when the entry's task link was ambiguous — an unattributed
      // hour is exported as unattributed, never as a guess.
      line.taskTitle ?? "",
      line.value,
      line.unit,
      lineHours(line),
      line.derivedFrom,
      line.evidencePhrase ?? "",
    ]);
  }
  const totals = sheet.snapshot.totals;
  const totalRow = (value: number, unit: "hours" | "days"): TimesheetExportCell[] => [
    ...parties,
    sheet.periodStart,
    sheet.periodEnd,
    sheet.status,
    "",
    "TOTAL",
    "",
    "",
    "",
    value,
    unit,
    "",
    "",
    "",
  ];
  // The `hours` cell of a TOTAL row stays EMPTY: a sum over the hours
  // column (in the CSV, or SUM over that column in Excel) must count every
  // line once, not the lines plus their own total. Day units are never
  // converted into hours either.
  rows.push(totalRow(totals.totalHours, "hours"));
  if (totals.totalDayUnits > 0) rows.push(totalRow(totals.totalDayUnits, "days"));
  return rows;
}

/** The timesheet as CSV (RFC-4180, UTF-8, CRLF), from the one export table. */
export function buildTimesheetCsv(sheet: TimesheetExportSheet): string {
  const rows: string[] = [csvRow([...TIMESHEET_CSV_COLUMNS])];
  for (const row of timesheetExportRows(sheet)) {
    rows.push(csvRow(row.map((cell) => String(cell))));
  }
  // BOM so spreadsheet apps read a name such as "Šarūnas" as UTF-8.
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

/** Ten people's files for one month must be told apart in a folder: the name,
 *  or the start of the worker's id when no name could be read. */
function timesheetFilename(
  sheet: Pick<TimesheetExportSheet, "workerId" | "workerName" | "periodStart" | "periodEnd">,
  extension: "csv" | "xlsx",
): string {
  const who = exportFileSlug(sheet.workerName ?? "") || sheet.workerId.slice(0, 8);
  return `timesheet-${who}-${sheet.periodStart}-${sheet.periodEnd}.${extension}`;
}

export function timesheetCsvFilename(sheet: Parameters<typeof timesheetFilename>[0]): string {
  return timesheetFilename(sheet, "csv");
}

export function timesheetXlsxFilename(sheet: Parameters<typeof timesheetFilename>[0]): string {
  return timesheetFilename(sheet, "xlsx");
}

/* ------------------------------------------------------------------ */
/* Notices — the honest `?ts=` outcomes the actions navigate back with */
/* ------------------------------------------------------------------ */

export const TIMESHEET_NOTICES = [
  "created",
  "refreshed",
  "submitted",
  "reopened",
  "approved",
  "rejected",
  "synced_pending",
  "no_instance",
  "no_template",
  "template_created",
  "schedule_saved",
  "overlap",
  "invalid_period",
  "no_worker",
  "not_editable",
  "not_decided",
  "not_submitted",
  "already_submitted",
  "no_approvers",
  "not_published",
  "invalid",
  "needs_migration",
  "not_authorized",
  "not_found",
  "limit_reached",
  "error",
  "unconfirmed",
] as const;
export type TimesheetNotice = (typeof TIMESHEET_NOTICES)[number];

export function isTimesheetNotice(v: string): v is TimesheetNotice {
  return (TIMESHEET_NOTICES as readonly string[]).includes(v);
}

/** Map an RPC outcome string onto the notice vocabulary (1:1 where the words
 *  match; everything unknown is an honest "error"). */
export function timesheetNoticeForOutcome(outcome: string): TimesheetNotice {
  switch (outcome) {
    case "created":
    case "refreshed":
    case "submitted":
    case "reopened":
    case "approved":
    case "rejected":
    case "no_instance":
    case "overlap":
    case "invalid_period":
    case "no_worker":
    case "not_editable":
    case "not_decided":
    case "not_submitted":
    case "already_submitted":
    case "invalid":
    case "not_found":
    case "limit_reached":
      return outcome;
    case "still_pending":
      return "synced_pending";
    default:
      return "error";
  }
}

/** Only these recorded outcomes refer to a submitted report. */
export function lastSubmittedTimesheetId(schedule: {
  last_run_at: string | null; last_outcome: string | null; last_timesheet_id: string | null;
}): string | null {
  return schedule.last_run_at && (schedule.last_outcome === "submitted" || schedule.last_outcome === "already_submitted")
    ? schedule.last_timesheet_id : null;
}

/**
 * Preview only. Match run_due_timesheet_schedules_v1's saved due day,
 * including delayed runs. Count local calendar days, never 24-hour intervals.
 * The runner alone decides whether there is anything to submit.
 */
export function scheduledTimesheetPeriod(
  schedule: {
    readonly enabled: boolean;
    readonly next_run_at: string;
    readonly time_zone: string;
    readonly frequency: "daily" | "weekly" | "monthly";
  },
  locale: string,
) {
  if (!schedule.enabled || !isValidTimeZone(schedule.time_zone)) return null;
  const stamp = schedule.next_run_at;
  if (typeof stamp !== "string" || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/i.test(stamp)) return null;
  const instant = new Date(stamp);
  if (!Number.isFinite(instant.getTime())) return null;
  const due = localDayKey(instant, schedule.time_zone);
  const end = addIsoDays(due, -1);
  if (!end) return null;
  let start: string | null;
  switch (schedule.frequency) {
    case "daily": start = end; break;
    case "weekly": start = addIsoDays(due, -7); break;
    case "monthly": {
      const prior = addIsoDays(currentMonthPeriod(due).start, -1);
      start = prior && currentMonthPeriod(prior).start;
      break;
    }
    default: return null;
  }
  if (!start) return null;
  const label = formatUtcDateRange(start, end, locale);
  return label ? { start, end, label } : null;
}

/** One report schedule's setting in words: "Weekly · Friday · 17:00". */
export function scheduleSettingLine(
  t: (key: `schedule.${"daily" | "weekly" | "monthly"}`) => string,
  s: { frequency: "daily" | "weekly" | "monthly"; weekday: number; local_time: string },
  locale: string,
): string {
  return [
    t(`schedule.${s.frequency}`),
    ...(s.frequency === "weekly" ? [weekdayName(s.weekday, locale)] : []),
    s.local_time.slice(0, 5),
  ].join(" · ");
}
