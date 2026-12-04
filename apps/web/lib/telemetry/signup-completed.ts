/**
 * `signup_completed` — ONE completed registration, counted exactly ONCE
 * (owner requirement 2026-12-04).
 *
 * WHAT COUNTS. A registration is complete when the account finishes its first
 * onboarding: `complete_onboarding` sets `profiles.onboarded_at` for the first
 * time (it is `coalesce(onboarded_at, now())`, so it is set once per account).
 * That is a server fact, so the event is recorded here, by the server action
 * that ran the RPC, never by a browser. No device marker, cookie or URL flag
 * takes part: which browser or device, a reload, a second tab, a later
 * sign-in, or analytics consent withdrawn and given again cannot add a count.
 *
 * EXACTLY ONCE is held by the database, not by this module
 * (migration `20261204150000_signup_completed_once_per_account.sql`):
 *   - a unique index allows one `signup_completed` row per account;
 *   - a BEFORE INSERT check refuses a `signup_completed` row unless the
 *     account's onboarding completed within the last 15 minutes and no
 *     earlier `signup_completed` row exists for it, and it writes the surface
 *     (the account's first sign-in method) from the auth record itself.
 * So the retry below is safe: a second attempt can only be refused.
 *
 * CONSENT. Like every server-emitted funnel event (lib/telemetry/server-funnel.ts)
 * this reads and stores nothing on the person's device, so the device-consent
 * gate (lib/consent/analytics-consent.ts, ePrivacy Art. 5(3)) does not apply
 * to it; the row is first-party product analytics under GDPR Art. 6(1)(f)
 * (data-flow matrix M37). The campaign keys ride only when the account record
 * holds them, which it does only after a yes and never after a refusal
 * (lib/consent/account-campaign.ts).
 *
 * Synthetic QA identities (lib/qa/synthetic-fixture.ts) are never counted:
 * production walks create and onboard such accounts, and a walk must not
 * change the statistics.
 */
import "server-only";

import { isSyntheticViewer } from "@/lib/qa/synthetic-fixture";
import type { RecordPilotEventResult } from "./actions";
import { FUNNEL_EVENTS } from "./funnel-events";
import { recordServerFunnelEvent } from "./server-funnel";

/** The pseudo-session label. The database keys its once-per-account index on
 *  `session_id = 'server:signup'`; keep the two in step. */
export const SIGNUP_COMPLETED_SOURCE = "signup";

export type SignupCompletedSubject = {
  readonly email?: string | null;
  readonly app_metadata?: unknown;
};

/** Pure: should this onboarding submit record `signup_completed`?
 *  `wasOnboarded` is the account's `onboarded_at` read BEFORE the RPC:
 *  true = set already (a re-submit), false = not set, null = unknown (the
 *  read failed; the database decides). */
export function shouldRecordSignupCompleted(
  user: SignupCompletedSubject,
  wasOnboarded: boolean | null,
): boolean {
  if (wasOnboarded === true) return false;
  if (isSyntheticViewer(user)) return false;
  return true;
}

/** Pure: may a failed write be tried once more? Only a transport or server
 *  failure. A refusal by the database (already recorded, not onboarded,
 *  outside the window) or a local origin is final. */
export function isRetryableSignupCompletedFailure(result: RecordPilotEventResult): boolean {
  if (result.ok || result.code !== "insert_failed") return false;
  return !/signup_completed_|duplicate key|23505/i.test(result.message);
}

type Recorder = typeof recordServerFunnelEvent;

/** Record `signup_completed` for the onboarding that just completed. Awaited
 *  so the row is written before the action returns, tried at most twice, and
 *  never throws: a lost telemetry row must not break onboarding. Resolves true
 *  when a row was written. */
export async function recordSignupCompleted(
  user: SignupCompletedSubject,
  wasOnboarded: boolean | null,
  record: Recorder = recordServerFunnelEvent,
): Promise<boolean> {
  if (!shouldRecordSignupCompleted(user, wasOnboarded)) return false;
  const attempt = () =>
    record(FUNNEL_EVENTS.signupCompleted, {
      source: SIGNUP_COMPLETED_SOURCE,
      route: "/onboarding",
      result: "info",
    });
  try {
    let result = await attempt();
    if (!result.ok && isRetryableSignupCompletedFailure(result)) result = await attempt();
    return result.ok;
  } catch {
    return false;
  }
}
