import { NextResponse } from "next/server";

import { authorizeCronRequest } from "@/lib/api/cron-auth";
import { runPlatformEmailSweep } from "@/lib/email/platform-email-delivery-store";

/**
 * THE ONE SWEEP of the platform e-mails (lib/email/platform-email-delivery.ts holds
 * every rule):
 *   1. retries the company registration notices, welcome e-mails, request alerts
 *      and operator alerts whose earlier try failed, and closes attempts whose
 *      outcome is unknown;
 *   2. raises the operator alerts (owner decision 2026-11-11): the reminder once an
 *      application has waited LM_INTAKE_OVERDUE_HOURS (24 h) and the escalation at
 *      twice that (48 h), to the administration mailbox, once per application and stage.
 *
 * AUTH: `authorizeCronRequest`, the CRON_SECRET machine check (401 while it is
 * unset). nginx answers 404 for /api/cron/* from the internet, so only the VPS
 * itself reaches it (ops/vps/lm-cron.sh, every 10 minutes) — no second scheduler
 * and no second secret.
 *
 * Each call retries at most 20 due e-mails and raises at most 20 new alerts. Every
 * e-mail is one recorded event with a unique key, so calling it twice sends nothing
 * twice. The body is counts only — no ids, no addresses.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const auth = authorizeCronRequest(request);
  if (auth !== "ok") {
    return NextResponse.json({ ok: false, reason: auth }, { status: 401 });
  }
  const result = await runPlatformEmailSweep();
  if (result.kind === "unavailable") {
    return NextResponse.json({ ok: false, reason: result.code === "not_applied" ? "needs_migration" : "unavailable" }, { status: 503 });
  }
  return NextResponse.json({ ok: true, ...result.report, operatorAlerts: result.operatorAlerts });
}
