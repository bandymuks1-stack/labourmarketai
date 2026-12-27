import { NextResponse } from "next/server";

import { authorizeCronRequest } from "@/lib/api/cron-auth";
import { refreshEurostatObservations } from "@/lib/eurostat-import/eurostat-refresh";

/**
 * EUROSTAT IMPORT — the weekly refresh of the official EU figures on the
 * intelligence page (docs/intelligence/eurostat-source-v1.md §11).
 *
 * Scheduled by the VPS cron (ops/vps/labourmarket.cron → lm-cron.sh
 * eurostat-import). It takes no input: datasets, geography and periods are
 * fixed in lib/eurostat-import/eurostat-refresh.ts.
 *
 * AUTH: `authorizeCronRequest` — CRON_SECRET; refused 401 while unset.
 * Inert a second time while EUROSTAT_SOURCE_ENABLED is not on or the kill
 * switch is engaged: 503, no request, no write. A run in which any dataset
 * brought nothing also answers 503, because the cron log keeps only the
 * status; what the other datasets brought stays written.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const auth = authorizeCronRequest(request);
  if (auth !== "ok") {
    return NextResponse.json({ ok: false, reason: auth }, { status: 401 });
  }
  try {
    const result = await refreshEurostatObservations(Date.now());
    if (result.kind === "off") {
      return NextResponse.json({ ok: false, reason: result.reason }, { status: 503 });
    }
    const { inserted, duplicates, failed } = result;
    const ok = failed.length === 0;
    // The cron log keeps only the status, so name the datasets here (codes only).
    if (!ok) console.error("[cron/eurostat-import] failed:", JSON.stringify(failed));
    return NextResponse.json({ ok, inserted, duplicates, failed }, { status: ok ? 200 : 503 });
  } catch (error) {
    console.error("[cron/eurostat-import]", error instanceof Error ? error.message.slice(0, 200) : "failed");
    return NextResponse.json({ ok: false, reason: "unavailable" }, { status: 503 });
  }
}
