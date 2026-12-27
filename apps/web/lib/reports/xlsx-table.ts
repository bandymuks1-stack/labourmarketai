import "server-only";

/** One cell of an exported table: text stays text, an amount stays a number. */
export type XlsxCell = string | number;

/**
 * THE ONE EXCEL WRITER — a header and rows in, an .xlsx workbook out.
 *
 * Every download that offers Excel encodes the SAME rows its CSV encodes, so
 * the two files cannot disagree. Values only: no formula, hyperlink or macro
 * is ever written, so text a person typed that starts with "=" stays text (a
 * CSV needs a quote guard for that; a typed .xlsx cell does not). One sheet,
 * a bold frozen header row, nothing else — unless the sheet is a document to
 * print, which names its column widths and its bold lines.
 *
 * `exceljs` is loaded on demand, like the reader
 * (`lib/timesheet-import/xlsx-read.ts`), so no page bundle carries it.
 */
export async function buildXlsxTable(input: {
  readonly sheetName: string;
  readonly header: readonly string[];
  readonly rows: readonly (readonly XlsxCell[])[];
  /** ISO day; a fixed creation date keeps the file deterministic. */
  readonly createdDay: string;
  readonly columnWidths?: readonly number[];
  /** Sheet row numbers (the header is 1). */
  readonly boldRows?: readonly number[];
}): Promise<Buffer> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date(`${input.createdDay}T00:00:00Z`);
  const ws = workbook.addWorksheet(input.sheetName, {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  ws.addRow([...input.header]);
  ws.getRow(1).font = { bold: true };
  for (const row of input.rows) ws.addRow([...row]);
  if (input.columnWidths) {
    input.columnWidths.forEach((width, i) => (ws.getColumn(i + 1).width = width));
    // One A4 page wide, as many pages long as it takes.
    ws.pageSetup = { ...ws.pageSetup, paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  }
  for (const n of input.boldRows ?? []) ws.getRow(n).font = { bold: true };
  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export const XLSX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
