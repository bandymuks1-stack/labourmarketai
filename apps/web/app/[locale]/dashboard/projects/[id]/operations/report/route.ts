import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";

import { askedPeriod } from "@/lib/journal/hours-export";
import { normalizeWorkspaceParam, WORKSPACE_PARAM } from "@/lib/navigation/workspace-href";
import { createClient } from "@/lib/supabase/server";
import { getProjectOperations } from "@/lib/projects/operations";
import {
  buildOperationsCsv,
  exportDisposition,
  operationsCsvFilename,
} from "@/lib/projects/operations-report";
import { callerManagesProject } from "@/lib/projects/project-manage-authority";
import { buildXlsxTable, XLSX_CONTENT_TYPE } from "@/lib/reports/xlsx-table";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { currentMonthPeriod } from "@/lib/timesheets/timesheets-model";
import { acceptanceActFilename, acceptanceActSheet } from "@/lib/work-hours/acceptance-act";
import { readAcceptanceAct } from "@/lib/work-hours/acceptance-act-read";

export const dynamic = "force-dynamic";

/**
 * Operational status report (CSV) for one project — Pilot Operations Launch v1.
 *
 * Scoped to the authenticated owner/manager only: it requires authority over
 * this project AND that the project be readable under the caller's RLS (getProjectOperations
 * returns null otherwise). The CSV serialises ONLY rows already read under that
 * RLS — no private worker data outside the caller's project/company scope.
 *
 * `?format=act&from=&to=` answers with the project's work-acceptance act of
 * that period (both days included, default: this month) as Excel, behind the
 * same two gates. Without confirmed hours, or when a read failed, it goes back
 * to the form: never an act that is short of hours.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ locale: string; id: string }> },
) {
  const { id, locale } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const manages = await callerManagesProject(id).catch(() => null);
  if (manages === null) {
    return NextResponse.json({ error: "temporarily_unavailable" }, { status: 503 });
  }
  if (!manages) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const ops = await getProjectOperations(id);
  if (!ops) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const query = new URL(request.url).searchParams;
  if (query.get("format") === "act") {
    const range = askedPeriod(query, currentMonthPeriod((await viewerWorkToday()).todayIso));
    const read = await readAcceptanceAct(id, range);
    if (read.status !== "ok") {
      const back = new URLSearchParams({ from: range.start, to: range.end });
      const org = normalizeWorkspaceParam(query.get(WORKSPACE_PARAM));
      // The page answers a link made in another workspace itself (the switch).
      if (org !== null) back.set(WORKSPACE_PARAM, org);
      if (read.status !== "other-workspace") back.set("act", read.status);
      return new NextResponse(null, {
        status: 303,
        headers: {
          Location: `/${locale}/dashboard/projects/${id}/operations?${back}#ops-hours`,
          "Cache-Control": "no-store",
        },
      });
    }
    const [t, tOps] = await Promise.all([
      getTranslations({ locale, namespace: "reports.org.hours" }),
      getTranslations({ locale, namespace: "projectOps" }),
    ]);
    const facts = {
      projectTitle: ops.project.title?.trim() || tOps("untitledProject"),
      contractor: read.contractor,
      customer: read.customer,
      range,
    };
    const sheet = acceptanceActSheet(read.act, facts, (key) => t(key));
    const body = await buildXlsxTable({ sheetName: "act", ...sheet, createdDay: range.start });
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        "Content-Type": XLSX_CONTENT_TYPE,
        "Content-Disposition": exportDisposition(acceptanceActFilename(facts)),
        "Cache-Control": "no-store",
      },
    });
  }

  const csv = buildOperationsCsv(ops);
  const filename = operationsCsvFilename(ops);

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
