import "server-only";

import {
  TIMESHEET_CSV_COLUMNS,
  timesheetExportRows,
  type TimesheetRow,
} from "@/lib/timesheets/timesheets-model";

/**
 * THE TIMESHEET AS AN EXCEL WORKBOOK — the same table as the CSV download
 * (`timesheetExportRows`), encoded as .xlsx so an accountant or a payroll
 * tool opens it with numbers as numbers and dates as text that keeps its
 * ISO form.
 *
 * WRITE-ONLY and value-only: every cell is a plain string or number. No
 * formula, hyperlink or macro is ever written, so text a person typed
 * that starts with "=" stays text in the file (the CSV needs a quote guard
 * for that; a typed .xlsx cell does not). One sheet, a bold frozen header
 * row, nothing else.
 */
export async function buildTimesheetXlsx(sheet: TimesheetRow): Promise<Buffer> {
  // Loaded on demand, like the reader (`lib/timesheet-import/xlsx-read.ts`).
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  // A fixed creation date keeps the file deterministic for one timesheet.
  workbook.created = new Date(`${sheet.periodStart}T00:00:00Z`);
  const ws = workbook.addWorksheet("timesheet", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  ws.addRow([...TIMESHEET_CSV_COLUMNS]);
  ws.getRow(1).font = { bold: true };
  for (const row of timesheetExportRows(sheet)) {
    ws.addRow([...row]);
  }
  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
