import { NextResponse } from "next/server";

import {
  buildTimesheetCsv,
  timesheetCsvFilename,
  timesheetXlsxFilename,
} from "@/lib/timesheets/timesheets-model";
import { exportDisposition } from "@/lib/projects/operations-report";
import { getTimesheetForExport } from "@/lib/timesheets/timesheets";
import { buildTimesheetXlsx } from "@/lib/timesheets/timesheet-xlsx";
import { XLSX_CONTENT_TYPE } from "@/lib/reports/xlsx-table";

/**
 * GET — download ONE timesheet as CSV with REAL hours per line (functional
 * completion train V2; closes the 2026-08-17 audit's "exports carry no
 * hours"). Mirrors the finance/journal export route pattern: the read is
 * the SAME bounded, RLS-scoped read the timesheets section uses (the worker
 * themselves, the org's managers, or admin) — no service role, no other
 * rows. While the owner-gated timesheets migration is unapplied the export
 * answers 503 honestly instead of fabricating an empty file.
 *
 * `?format=xlsx` returns the SAME table as an Excel workbook (same read,
 * same rows, same authorization); anything else is the CSV.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;
  const result = await getTimesheetForExport(id);

  if (result.status === "not-authed") {
    return NextResponse.json({ error: "not_authenticated" }, { status: 401 });
  }
  if (result.status === "needs-migration") {
    return NextResponse.json({ error: "needs_migration" }, { status: 503 });
  }
  if (result.status === "not-found") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (new URL(request.url).searchParams.get("format") === "xlsx") {
    const body = await buildTimesheetXlsx(result.sheet);
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        "Content-Type": XLSX_CONTENT_TYPE,
        "Content-Disposition": exportDisposition(timesheetXlsxFilename(result.sheet)),
        "Cache-Control": "no-store",
      },
    });
  }

  return new NextResponse(buildTimesheetCsv(result.sheet), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": exportDisposition(timesheetCsvFilename(result.sheet)),
      "Cache-Control": "no-store",
    },
  });
}
