import "server-only";

import { buildXlsxTable } from "@/lib/reports/xlsx-table";
import {
  TIMESHEET_CSV_COLUMNS,
  timesheetExportRows,
  type TimesheetExportSheet,
} from "@/lib/timesheets/timesheets-model";

/**
 * THE TIMESHEET AS AN EXCEL WORKBOOK — the same table as the CSV download
 * (`timesheetExportRows`), encoded by the one Excel writer
 * (`lib/reports/xlsx-table.ts`), so an accountant or a payroll tool opens it
 * with numbers as numbers and dates as text that keeps its ISO form.
 */
export async function buildTimesheetXlsx(sheet: TimesheetExportSheet): Promise<Buffer> {
  return buildXlsxTable({
    sheetName: "timesheet",
    header: TIMESHEET_CSV_COLUMNS,
    rows: timesheetExportRows(sheet),
    createdDay: sheet.periodStart,
  });
}
