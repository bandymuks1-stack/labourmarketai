/**
 * `signup_completed` — ONE completed registration, counted exactly ONCE
 * (owner requirement 2026-12-04), and ONLY WITH ANALYTICS CONSENT.
 *
 * WHAT COUNTS. A registration is complete when the account finishes its first
 * onboarding: `complete_onboarding` sets `profiles.onboarded_at` for the first
 * time (it is `coalesce(onboarded_at, now())`, so it is set once per account).
 * That is a server fact, so the event is recorded by the server, never by a
 * browser. No device marker, cookie or URL flag decides the count: which
 * browser or device, a reload, a second tab, a later sign-in, or analytics
 * consent withdrawn and given again cannot add a count.
 *
 * CONSENT (coordinator decision 2026-12-04). The Cookie Policy and the
 * consent banner promise usage measurement, including the sign-up steps
 * reached, only with the person's consent. So the row is written only when
 * the person's analytics choice on the device they use is an explicit,
 * unexpired yes (lib/consent/analytics-consent.ts). The choice lives in that
 * device's storage, not in a cookie, so the browser sends it with the call
 * (`analytics_consent` on the onboarding form; the argument of the later-visit
 * repair) and the server parses it with {@link parseAnalyticsConsent}.
 * Anything but "granted" records nothing and reads nothing: no account
 * campaign, no attribution. The value can only REMOVE a count: a forged yes
 * counts only the caller's own account, once.
 *
 * WHEN. At onboarding completion (lib/auth/actions.ts), and, when that write
 * was lost (both attempts failed) or consent was given later, once at a later
 * authenticated visit within {@link SIGNUP_RECORD_WINDOW_DAYS} of onboarding
 * (lib/telemetry/signup-completed-actions.ts, from SessionTelemetry).
 *
 * EXACTLY ONCE is held by the database, not by this module
 * (migration `20261204150000_signup_completed_once_per_account.sql`):
 *   - a unique index allows one server-path `signup_completed` row per account;
 *   - a BEFORE INSERT check refuses the row unless it is the caller's own
 *     account, onboarding completed within the same window, and no earlier
 *     `signup_completed` row exists; it writes the surface (the account's
 *     first sign-in method) from the auth record itself.
 * So the retry below and the later-visit repair are safe: a second attempt
 * can only be refused.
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

/** How long after onboarding the row may still be written (the later-visit
 *  repair). The database trigger holds the same bound (`interval '7 days'`). */
export const SIGNUP_RECORD_WINDOW_DAYS = 7;

/** Each write attempt gives up after this long; onboarding never waits on
 *  telemetry for more than two attempts. */
export const SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS = 2000;

export type AnalyticsConsentAnswer = "granted" | "refused" | "none";

/** Pure: the analytics choice the browser sent. Only the exact word
 *  "granted" is a yes; anything else, missing or malformed, is not. */
export function parseAnalyticsConsent(value: unknown): AnalyticsConsentAnswer {
  if (value === "granted") return "granted";
  if (value === "refused") return "refused";
  return "none";
}

export type SignupCompletedSubject = {
  readonly email?: string | null;
  readonly app_metadata?: unknown;
};

/** Pure: should this call record `signup_completed`?
 *  `wasOnboarded` is the account's `onboarded_at` read BEFORE the RPC:
 *  true = set already (a re-submit), false = not set, null = unknown (the
 *  read failed; the database decides). No consent, no row. */
export function shouldRecordSignupCompleted(
  user: SignupCompletedSubject,
  wasOnboarded: boolean | null,
  consent: AnalyticsConsentAnswer,
): boolean {
  if (consent !== "granted") return false;
  if (wasOnboarded === true) return false;
  if (isSyntheticViewer(user)) return false;
  return true;
}

/** Pure: is `onboardedAt` inside the window the database accepts? */
export function isWithinSignupRecordWindow(
  onboardedAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!onboardedAt) return false;
  const at = Date.parse(onboardedAt);
  if (!Number.isFinite(at)) return false;
  const age = now.getTime() - at;
  return age >= -60_000 && age <= SIGNUP_RECORD_WINDOW_DAYS * 86_400_000;
}

/** Pure: may a failed write be tried once more? Only a transport or server
 *  failure (or a timeout). A refusal by the database (already recorded, not
 *  the caller's account, outside the window) or a local origin is final. */
export function isRetryableSignupCompletedFailure(result: RecordPilotEventResult): boolean {
  if (result.ok || result.code !== "insert_failed") return false;
  return !/signup_completed_|duplicate key|23505/i.test(result.message);
}

/** recorded = the row was written; refused = the database (or the local
 *  origin rule) said no, final; failed = transport failure or timeout, a
 *  later visit may try again; skipped = nothing was attempted. */
export type SignupCompletedOutcome = "recorded" | "refused" | "failed" | "skipped";

type Recorder = typeof recordServerFunnelEvent;

function withTimeout(
  run: () => Promise<RecordPilotEventResult>,
  ms: number,
): Promise<RecordPilotEventResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<RecordPilotEventResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, code: "insert_failed", message: "timeout" }),
      ms,
    );
  });
  return Promise.race([run(), timeout]).finally(() => clearTimeout(timer));
}

/** Record `signup_completed` once (onboarding completion, or the later-visit
 *  repair). Awaited so the row is written before the action returns, tried at
 *  most twice with {@link SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS} per attempt, and
 *  never throws: a lost telemetry row must not break onboarding. */
export async function recordSignupCompleted(
  user: SignupCompletedSubject,
  wasOnboarded: boolean | null,
  consent: AnalyticsConsentAnswer,
  record: Recorder = recordServerFunnelEvent,
  timeoutMs: number = SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS,
): Promise<SignupCompletedOutcome> {
  if (!shouldRecordSignupCompleted(user, wasOnboarded, consent)) return "skipped";
  const attempt = () =>
    withTimeout(
      () =>
        record(FUNNEL_EVENTS.signupCompleted, {
          source: SIGNUP_COMPLETED_SOURCE,
          route: "/onboarding",
          result: "info",
          analyticsConsent: "granted",
        }),
      timeoutMs,
    );
  try {
    let result = await attempt();
    if (!result.ok && isRetryableSignupCompletedFailure(result)) result = await attempt();
    if (result.ok) return "recorded";
    return isRetryableSignupCompletedFailure(result) ? "failed" : "refused";
  } catch {
    return "failed";
  }
}
