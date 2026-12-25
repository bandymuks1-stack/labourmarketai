import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";

import { buildTimesheetXlsx } from "@/lib/timesheets/timesheet-xlsx";
import {
  buildTimesheetCsv,
  deriveTimesheetTotals,
  TIMESHEET_CSV_COLUMNS,
  timesheetExportRows,
  timesheetXlsxFilename,
  type TimesheetLine,
  type TimesheetExportSheet,
} from "@/lib/timesheets/timesheets-model";

function line(partial: Partial<TimesheetLine>): TimesheetLine {
  return {
    lineKey: "je-1#f1",
    journalEntryId: "je-1",
    fragmentIndex: 1,
    day: "2026-08-03",
    title: "Poured concrete",
    evidencePhrase: null,
    workTypeKey: null,
    value: 8,
    unit: "hours",
    derivedFrom: "fragment_time",
    metricSource: "worker_input",
    projectId: null,
    projectTitle: null,
    taskId: null,
    taskTitle: null,
    taskLinkCount: 0,
    ...partial,
  };
}

function sheetOf(lines: TimesheetLine[]): TimesheetExportSheet {
  return {
    id: "t-1",
    organizationId: "o-1",
    workerId: "w-1",
    workerName: "Šarūnas Žukas",
    organizationName: "Statyba, UAB",
    periodStart: "2026-08-01",
    periodEnd: "2026-08-31",
    status: "approved",
    submittedAt: "2026-08-20T10:00:00Z",
    decidedAt: "2026-08-21T10:00:00Z",
    createdAt: "2026-08-19T10:00:00Z",
    snapshot: {
      computedAt: "2026-08-20T10:00:00Z",
      source: "journal_entry_metrics",
      conflicts: [],
      lines,
      totals: deriveTimesheetTotals(lines),
    },
  };
}

const lines = [
  line({ value: 8, unit: "hours", projectTitle: "=HYPERLINK(\"x\")" }),
  line({ lineKey: "je-1#f2", value: 90, unit: "minutes" }),
  line({ lineKey: "je-2#f1", value: 2, unit: "days" }),
];
const sheet = sheetOf(lines);
const col = (name: (typeof TIMESHEET_CSV_COLUMNS)[number]) =>
  TIMESHEET_CSV_COLUMNS.indexOf(name);

describe("the one export table", () => {
  const rows = timesheetExportRows(sheet);

  it("every row has exactly one cell per column, TOTAL rows included", () => {
    for (const row of rows) expect(row).toHaveLength(TIMESHEET_CSV_COLUMNS.length);
  });

  it("TOTAL rows put value, unit and hours in their own columns", () => {
    const [hoursTotal, daysTotal] = rows.slice(-2);
    expect(hoursTotal[col("title")]).toBe("TOTAL");
    expect(hoursTotal[col("value")]).toBe(9.5);
    expect(hoursTotal[col("unit")]).toBe("hours");
    // Empty, so a sum over the hours column counts each line once.
    expect(hoursTotal[col("hours")]).toBe("");
    expect(daysTotal[col("value")]).toBe(2);
    expect(daysTotal[col("unit")]).toBe("days");
    expect(daysTotal[col("hours")]).toBe("");
  });

  it("summing the hours column gives the total once, never twice", () => {
    const sum = rows.reduce(
      (acc, r) => acc + (typeof r[col("hours")] === "number" ? (r[col("hours")] as number) : 0),
      0,
    );
    expect(sum).toBe(sheet.snapshot.totals.totalHours);
  });

  it("every row names the worker and the organization; an unreadable name is said", () => {
    for (const row of rows) expect(row.slice(0, 2)).toEqual(["Šarūnas Žukas", "Statyba, UAB"]);
    const nameless = { ...sheet, workerName: null, organizationName: null };
    expect(timesheetExportRows(nameless)[0].slice(0, 2)).toEqual(["unknown", "unknown"]);
    expect(timesheetXlsxFilename({ ...nameless, workerId: "abcdef12-0000" })).toBe(
      "timesheet-abcdef12-2026-08-01-2026-08-31.xlsx",
    );
  });

  it("the CSV is the same table, aligned to its header", () => {
    // The organization's comma is quoted, so it is taken out before splitting.
    const csvRows = buildTimesheetCsv({ ...sheet, organizationName: "Statyba" }).trim().split("\r\n");
    expect(csvRows).toHaveLength(rows.length + 1);
    const total = csvRows[csvRows.length - 2].split(",");
    expect(total[col("value")]).toBe("9.5");
    expect(total[col("unit")]).toBe("hours");
  });
});

describe("Excel download", () => {
  it("round-trips the same header and rows, amounts as numbers", async () => {
    const buf = await buildTimesheetXlsx(sheet);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    const read = (r: number) =>
      TIMESHEET_CSV_COLUMNS.map((_, i) => ws.getRow(r).getCell(i + 1).value);

    expect(read(1)).toEqual([...TIMESHEET_CSV_COLUMNS]);
    const rows = timesheetExportRows(sheet);
    expect(ws.rowCount).toBe(rows.length + 1);
    const first = read(2);
    expect(first[col("worker")]).toBe("Šarūnas Žukas");
    expect(first[col("organization")]).toBe("Statyba, UAB");
    expect(first[col("value")]).toBe(8);
    expect(first[col("hours")]).toBe(8);
    expect(read(3)[col("hours")]).toBe(1.5);
    expect(read(rows.length)[col("value")]).toBe(9.5);
  });

  it("text that looks like a formula stays text", async () => {
    const buf = await buildTimesheetXlsx(sheet);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const cell = wb.worksheets[0].getRow(2).getCell(col("project") + 1);
    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(cell.value).toBe("=HYPERLINK(\"x\")");
  });

  it("an empty timesheet is a header plus a zero total, nothing invented", async () => {
    const buf = await buildTimesheetXlsx(sheetOf([]));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.rowCount).toBe(2);
    expect(ws.getRow(2).getCell(col("title") + 1).value).toBe("TOTAL");
    expect(ws.getRow(2).getCell(col("value") + 1).value).toBe(0);
  });

  it("filename names the worker and the period", () => {
    expect(timesheetXlsxFilename(sheet)).toBe("timesheet-sarunas-zukas-2026-08-01-2026-08-31.xlsx");
  });
});
