import { NextResponse } from "next/server";

import { isSameOriginRequest } from "@/lib/http/same-origin-request";
import { clientKeyFromHeaders, rateLimit } from "@/lib/security/rate-limit";
import { createClient } from "@/lib/supabase/server";
import {
  repairSignupCompleted,
  type SignupRepairAnswer,
  type SignupRepairSession,
} from "@/lib/telemetry/signup-completed-actions";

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
 * the origin, rate-limits, checks the signed-in session BEFORE it reads the
 * body (an unauthenticated request is never buffered), refuses a declared
 * length over the cap, reads the stream with a byte cap, and answers its
 * closed shape
 * ({ result: "done" | "retry" | "retry_later", account }; "retry_later" =
 * onboarding completed less than SIGNUP_REPAIR_GRACE_MS ago, the completing
 * request's own write may still be running). Anything unusable answers "retry"
 * with no account, so the browser simply asks again on a later visit.
 */

export const dynamic = "force-dynamic";

/** The body: consent word + a first-touch record of six bounded keys + a
 *  capture time; far below this. Counted in BYTES as they arrive. */
const MAX_BODY_BYTES = 4096;

const RETRY: SignupRepairAnswer = { result: "retry", account: null };
const reply = (answer: SignupRepairAnswer) =>
  NextResponse.json(answer, { headers: { "Cache-Control": "no-store" } });

/**
 * The body, read from the stream with a BYTE cap (Codex P2, round 16): the
 * bytes are counted as they arrive (not UTF-16 units of a decoded string)
 * and the stream is cancelled as soon as they pass `max`, so an oversized
 * body is never buffered whole. null = over the cap.
 */
async function readBodyCapped(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json(RETRY, { status: 403 });
  const limited = rateLimit({
    name: "signup-repair",
    key: clientKeyFromHeaders(request.headers),
    limit: 10,
    windowMs: 60_000,
  });
  if (limited.limited) return NextResponse.json(RETRY, { status: 429 });

  // THE SESSION FIRST (Codex P2, round 16): nobody without a signed-in
  // session gets the body read at all. The same session is handed to the
  // repair, so the auth server is asked once.
  let session: SignupRepairSession;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json(RETRY, { status: 401 });
    session = { supabase, user };
  } catch {
    return NextResponse.json(RETRY, { status: 401 });
  }

  // A declared length over the cap is refused before a byte is read.
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > MAX_BODY_BYTES) {
    return NextResponse.json(RETRY, { status: 413 });
  }

  let body: unknown;
  try {
    const text = await readBodyCapped(request, MAX_BODY_BYTES);
    if (text === null) return NextResponse.json(RETRY, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json(RETRY, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json(RETRY, { status: 400 });
  const { consent, firstTouch, capturedAt } = body as Record<string, unknown>;
  return reply(await repairSignupCompleted(consent, firstTouch ?? null, capturedAt ?? null, session));
}
