import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getProjectOperations } from "@/lib/projects/operations";
import {
  buildOperationsCsv,
  operationsCsvFilename,
} from "@/lib/projects/operations-report";
import { callerManagesProject } from "@/lib/projects/project-manage-authority";

export const dynamic = "force-dynamic";

/**
 * Operational status report (CSV) for one project — Pilot Operations Launch v1.
 *
 * Scoped to the authenticated owner/manager only: it requires authority over
 * this project AND that the project be readable under the caller's RLS (getProjectOperations
 * returns null otherwise). The CSV serialises ONLY rows already read under that
 * RLS — no private worker data outside the caller's project/company scope.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string; id: string }> },
) {
  const { id } = await params;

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
