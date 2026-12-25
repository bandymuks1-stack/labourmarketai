import { NextResponse } from "next/server";

/**
 * The organization pilot pass (1 € once → the paid plan for 30 days) ENDED on
 * 2026-11-22 and is no longer sold (FN-7.6). The only paid path is the normal
 * subscription checkout (/api/billing/test-checkout).
 *
 * This route stays only so an old bookmark, a cached form or a stale client
 * gets an honest answer instead of a 404: 410 Gone, reason `offer_ended`. It
 * reads no request, resolves no user and creates NO provider session — the
 * one-time payment session no longer exists in the billing provider at all.
 *
 * Past passes are still READ: the webhook records late events for old pass
 * sessions (pilot-pass-core parsePilotPassGrant / summarizePilotPassSession),
 * and the entitlement read keeps an ended pass `expired`
 * (effectivePilotPassStatus), so billing history and admin show them as they were.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  return NextResponse.json({ ok: false, reason: "offer_ended" }, { status: 410 });
}
