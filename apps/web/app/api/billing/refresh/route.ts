import { NextResponse } from "next/server";

import { refreshMyBillingStatus } from "@/lib/billing/refresh-billing-status";

/**
 * Refresh my billing status - authenticated, cookie session only. Workspace,
 * customer and subscription are resolved server-side from the session
 * (lib/billing/refresh-billing-status.ts), so a caller can never name a
 * subscription or workspace. The ONE body field read is `expectedWorkspaceId`
 * (the billing subject the page displayed): it can only refuse a stale page,
 * never pick anything; every other field is ignored. Read-only toward the
 * payment provider. The response is one status word, never an id.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const expectedWorkspaceId = await displayedSubjectOf(req);
  let res: Awaited<ReturnType<typeof refreshMyBillingStatus>>;
  try {
    res = await refreshMyBillingStatus({ expectedWorkspaceId });
  } catch {
    // Never leak an exception message (it could carry provider ids).
    res = { http: 500, body: { ok: false, status: "try_later" } };
  }
  return NextResponse.json(res.body, {
    status: res.http,
    headers: { "Cache-Control": "no-store" },
  });
}

/** The displayed billing subject a JSON body carried; nothing otherwise. */
async function displayedSubjectOf(req: Request): Promise<string | undefined> {
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return undefined;
  try {
    const body = (await req.json()) as { expectedWorkspaceId?: unknown } | null;
    const value = body?.expectedWorkspaceId;
    return typeof value === "string" && value.length > 0 && value.length <= 64 ? value : undefined;
  } catch {
    return undefined;
  }
}
