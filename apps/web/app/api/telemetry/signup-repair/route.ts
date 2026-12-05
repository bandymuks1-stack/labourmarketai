import { NextResponse } from "next/server";

import { isSameOriginRequest } from "@/lib/http/same-origin-request";
import { clientKeyFromHeaders, rateLimit } from "@/lib/security/rate-limit";
import { repairSignupCompleted, type SignupRepairAnswer } from "@/lib/telemetry/signup-completed-actions";

/**
 * The transport of the `signup_completed` LATER-VISIT REPAIR (Codex P2,
 * round 15): a plain same-origin fetch from SessionTelemetry on the
 * dashboard, NOT a Server Action. A Server Action shares the page's action
 * queue, so a repair started on a page that also submits registration or
 * onboarding could run ahead of that form's action; a route handler never
 * enters that queue.
 *
 * The work is lib/telemetry/signup-completed-actions.ts repairSignupCompleted
 * (cookie session, consent, window, the one recorder). This file only checks
 * the origin, rate-limits, bounds the body and answers its closed shape
 * ({ result: "done" | "retry", account }). Anything unusable answers "retry"
 * with no account, so the browser simply asks again on a later visit.
 */

export const dynamic = "force-dynamic";

/** The body: consent word + a first-touch record of six bounded keys + a
 *  capture time; far below this. */
const MAX_BODY_BYTES = 4096;

const RETRY: SignupRepairAnswer = { result: "retry", account: null };
const reply = (answer: SignupRepairAnswer) =>
  NextResponse.json(answer, { headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json(RETRY, { status: 403 });
  const limited = rateLimit({
    name: "signup-repair",
    key: clientKeyFromHeaders(request.headers),
    limit: 10,
    windowMs: 60_000,
  });
  if (limited.limited) return NextResponse.json(RETRY, { status: 429 });

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return NextResponse.json(RETRY, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json(RETRY, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json(RETRY, { status: 400 });
  const { consent, firstTouch, capturedAt } = body as Record<string, unknown>;
  return reply(await repairSignupCompleted(consent, firstTouch ?? null, capturedAt ?? null));
}
