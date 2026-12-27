/**
 * WORK HOURS EXPORT — a REPRESENTATION of canonical work-time facts, never a
 * second ledger (owner command 2026-09-28 §13: "Export is a representation
 * of canonical work-time facts, not a second ledger").
 *
 * Input is exactly what `deriveEntryWorkTime` (lib/journal/work-time.ts)
 * produced from `journal_entry_metrics` — the one rule the timesheet, the
 * calendar and the journal already share. This module only selects a period
 * and writes CSV; it computes no hour of its own. Pure: no IO, no Date.now().
 *
 * PROVENANCE is kept on every row: the work day and its basis (stated by
 * the person, or the save day standing in), the entry, the rule that
 * produced the line, the metric row's own source, the work context and the
 * project. `days` units stay days — there is no approved workday length, so
 * they are never converted into hours. No prices, pay or invoices.
 */
import { statesDuration, type EntryWorkTime } from "@/lib/journal/work-time";
import { csvExportCell, csvSafeCell } from "@/lib/projects/operations-report";

export const HOURS_EXPORT_PERIODS = ["week", "2weeks", "month"] as const;
export type HoursExportPeriod = (typeof HOURS_EXPORT_PERIODS)[number];

const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;

export function isHoursExportPeriod(v: unknown): v is HoursExportPeriod {
  return typeof v === "string" && (HOURS_EXPORT_PERIODS as readonly string[]).includes(v);
}

export function isIsoDay(v: unknown): v is string {
  if (typeof v !== "string" || !DAY_RX.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** The period a download form asked for, in either order of its days; a missing
 *  or invalid day falls back to `fallback`'s. */
export function askedPeriod(
  query: URLSearchParams,
  fallback: { readonly start: string; readonly end: string },
): { readonly start: string; readonly end: string } {
  const from = query.get("from");
  const to = query.get("to");
  const days = [isIsoDay(from) ? from : fallback.start, isIsoDay(to) ? to : fallback.end].sort();
  return { start: days[0]!, end: days[1]! };
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * The calendar period that CONTAINS `anchor` (UTC, Monday-first — the same
 * arithmetic as the journal calendar):
 *   week   — Monday..Sunday of the anchor's week
 *   2weeks — the anchor's week and the week before it
 *   month  — the anchor's calendar month
 */
export function hoursExportRange(
  period: HoursExportPeriod,
  anchor: string,
): { readonly start: string; readonly end: string } {
  if (period === "month") {
    const start = `${anchor.slice(0, 7)}-01`;
    const next = new Date(`${start}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    return { start, end: addDays(next.toISOString().slice(0, 10), -1) };
  }
  const dow = (new Date(`${anchor}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const monday = addDays(anchor, -dow);
  const sunday = addDays(monday, 6);
  return period === "week" ? { start: monday, end: sunday } : { start: addDays(monday, -7), end: sunday };
}

export type HoursExportEntryContext = {
  readonly contextTitle: string | null;
  readonly organizationName: string | null;
  readonly projectTitle: string | null;
};

export type HoursExportRow = {
  readonly day: string;
  readonly dayBasis: EntryWorkTime["dayBasis"];
  readonly hours: number;
  readonly dayUnits: number;
  readonly work: string;
  readonly contextTitle: string;
  readonly organizationName: string;
  readonly projectTitle: string;
  readonly derivedFrom: string;
  readonly metricSource: string;
  readonly entryId: string;
};

export type HoursExportSummary = {
  readonly start: string;
  readonly end: string;
  readonly rows: readonly HoursExportRow[];
  readonly totalHours: number;
  readonly totalDayUnits: number;
  /** Entries in the period that record no duration: real work, not "0 h"
   *  (SEP-7) — counted so the export never implies it covers them. */
  readonly untimedEntries: number;
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function summarizeHours(
  entries: readonly EntryWorkTime[],
  range: { readonly start: string; readonly end: string },
  contextByEntry: ReadonlyMap<string, HoursExportEntryContext> = new Map(),
): HoursExportSummary {
  const rows: HoursExportRow[] = [];
  let untimedEntries = 0;
  let totalHours = 0;
  let totalDayUnits = 0;
  for (const entry of entries) {
    if (!DAY_RX.test(entry.day) || entry.day < range.start || entry.day > range.end) continue;
    if (!statesDuration(entry)) {
      untimedEntries += 1;
      continue;
    }
    const ctx = contextByEntry.get(entry.entryId);
    for (const line of entry.lines) {
      totalHours += line.hours;
      totalDayUnits += line.dayUnits;
      rows.push({
        day: entry.day,
        dayBasis: entry.dayBasis,
        hours: line.hours,
        dayUnits: line.dayUnits,
        work: line.title,
        contextTitle: ctx?.contextTitle ?? "",
        organizationName: ctx?.organizationName ?? "",
        projectTitle: ctx?.projectTitle ?? "",
        derivedFrom: line.derivedFrom,
        metricSource: line.metricSource ?? "",
        entryId: entry.entryId,
      });
    }
  }
  rows.sort((a, b) => a.day.localeCompare(b.day) || a.entryId.localeCompare(b.entryId));
  return {
    start: range.start,
    end: range.end,
    rows,
    totalHours: round2(totalHours),
    totalDayUnits: round2(totalDayUnits),
    untimedEntries,
  };
}

/** The ONE export cell rule (formula-injection guard + RFC-4180 quoting),
 *  shared with the journal, timesheet, finance and project exports. Only a
 *  numeric column (hours, day units, counts) may stay a plain signed number;
 *  a text column (work, organization, project title) is always guarded, so a
 *  title such as "-00042" stays text and is never turned into -42. */
function csvCell(v: string | number): string {
  return typeof v === "number" ? csvExportCell(String(v)) : csvSafeCell(v);
}

export const HOURS_CSV_HEADER = [
  "work_date",
  "work_date_basis",
  "hours",
  "day_units",
  "work",
  "work_context",
  "organization",
  "project",
  "derived_from",
  "metric_source",
  "journal_entry_id",
] as const;

/** One cell of the hours table: text stays text, an amount stays a number. */
export type HoursExportCell = string | number;

/**
 * THE ONE HOURS TABLE. The CSV and the Excel download are two encodings of
 * these rows, so they cannot disagree: one row per timed line, then the
 * period's total as its own clearly-labelled row (a sum of the lines above,
 * nothing more), then how many entries record no duration (SEP-7: real
 * work, not "0 h").
 */
export function hoursExportRows(
  summary: HoursExportSummary,
): readonly (readonly HoursExportCell[])[] {
  const rows: HoursExportCell[][] = summary.rows.map((r) => [
    r.day,
    r.dayBasis,
    r.hours,
    r.dayUnits,
    r.work,
    r.contextTitle,
    r.organizationName,
    r.projectTitle,
    r.derivedFrom,
    r.metricSource,
    r.entryId,
  ]);
  rows.push(["total", `${summary.start}..${summary.end}`, summary.totalHours, summary.totalDayUnits]);
  if (summary.untimedEntries > 0) {
    rows.push(["entries_without_duration", "", "", "", summary.untimedEntries]);
  }
  return rows;
}

export function buildHoursCsv(summary: HoursExportSummary): string {
  const lines: string[] = [HOURS_CSV_HEADER.join(",")];
  for (const row of hoursExportRows(summary)) lines.push(row.map(csvCell).join(","));
  // BOM so spreadsheet apps read Lithuanian letters as UTF-8.
  return `﻿${lines.join("\r\n")}\r\n`;
}

export function hoursCsvFilename(period: HoursExportPeriod, start: string, end: string): string {
  return `work-hours-${period}-${start}_${end}.csv`;
}

export function hoursXlsxFilename(period: HoursExportPeriod, start: string, end: string): string {
  return `work-hours-${period}-${start}_${end}.xlsx`;
}
