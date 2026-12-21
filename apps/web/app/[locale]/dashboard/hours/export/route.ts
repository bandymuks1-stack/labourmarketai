import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";

import { isIsoDay } from "@/lib/journal/hours-export";
import { exportDisposition } from "@/lib/projects/operations-report";
import { buildXlsxTable, XLSX_CONTENT_TYPE } from "@/lib/reports/xlsx-table";
import { normalizeWorkspaceParam, WORKSPACE_PARAM } from "@/lib/navigation/workspace-href";
import { createClient } from "@/lib/supabase/server";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { currentMonthPeriod } from "@/lib/timesheets/timesheets-model";
import { crewHoursCsv, crewHoursFilename, crewHoursTable } from "@/lib/work-hours/crew-hours";
import { readCrewHours } from "@/lib/work-hours/crew-hours-read";

/**
 * GET — the active organization's worker hours for `?from=&to=` (both days
 * included, default: this month) as CSV, or `?format=xlsx` as Excel: the same
 * rows. Read as the signed-in manager under RLS (`readCrewHours`), no service
 * role. A failed read goes back to the form with an error: never a file that
 * is short of hours.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ locale: string }> },
): Promise<NextResponse> {
  const { locale } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "not_authenticated" }, { status: 401 });
  }

  const query = request.nextUrl.searchParams;
  const month = currentMonthPeriod((await viewerWorkToday()).todayIso);
  const from = query.get("from");
  const to = query.get("to");
  const days = [isIsoDay(from) ? from : month.start, isIsoDay(to) ? to : month.end].sort();
  const range = { start: days[0]!, end: days[1]! };

  const org = normalizeWorkspaceParam(query.get(WORKSPACE_PARAM));
  const read = await readCrewHours(range, org);
  if (read.status !== "ok") {
    const back = new URLSearchParams({ view: "hours", from: range.start, to: range.end });
    // The page answers a link made in another workspace itself (the switch).
    if (org !== null) back.set(WORKSPACE_PARAM, org);
    if (read.status !== "other-workspace") back.set("failed", "1");
    // A relative Location: behind the proxy the request's own origin is not
    // the public one.
    return new NextResponse(null, {
      status: 303,
      headers: { Location: `/${locale}/dashboard/reports?${back}`, "Cache-Control": "no-store" },
    });
  }

  const t = await getTranslations({ locale, namespace: "reports.org.hours.file" });
  const table = crewHoursTable(read.rows, (key) => t(key));
  const xlsx = query.get("format") === "xlsx";
  const body = xlsx
    ? new Uint8Array(await buildXlsxTable({ sheetName: "hours", ...table, createdDay: range.start }))
    : crewHoursCsv(table);
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": xlsx ? XLSX_CONTENT_TYPE : "text/csv; charset=utf-8",
      "Content-Disposition": exportDisposition(
        crewHoursFilename(read.organizationName, range, xlsx ? "xlsx" : "csv"),
      ),
      "Cache-Control": "no-store",
    },
  });
}
