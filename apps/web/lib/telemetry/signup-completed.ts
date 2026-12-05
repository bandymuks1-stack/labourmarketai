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
 * (lib/telemetry/signup-completed-actions.ts, from SessionTelemetry: on mount,
 * and when consent is given later on the page or in another tab). The wizard
 * marks the repair PENDING before it submits with a yes, because the
 * onboarding write's outcome cannot reach the browser through the redirect
 * (lib/telemetry/signup-repair-marker.ts; Codex P1).
 *
 * EXACTLY ONCE is held by the database, not by this module
 * (migration `20261204150000_signup_completed_once_per_account.sql`):
 *   - the ONLY writer is the SECURITY DEFINER recorder
 *     `record_signup_completed_v1` (reached through recordTelemetryEvent);
 *     any direct insert of the event, by any role, is refused, so a client
 *     insert can never become the canonical row;
 *   - the recorder takes the caller's own account, requires the exact
 *     consent word "granted", onboarding within the window, dates the row
 *     at the completion (`profiles.onboarded_at`), rebuilds the metadata
 *     from the app's allowlist, decides the environment one-way, and writes
 *     ONE row per account: a canonical row in any environment answers
 *     "exists" to a call from every other (the unique index on the account
 *     is the backstop, under any isolation level); the row takes the
 *     environment of the request that writes it, and a later-visit repair
 *     writes only from production; an old browser row never blocks it;
 *   - every reader counts ONE completion per account
 *     (lib/telemetry/signup-completed-canonical.ts).
 * So the retry below and the later-visit repair are safe: a second attempt
 * answers "exists".
 *
 * ROLLOUT (Codex P2). The app deploys FIRST, the migration follows right
 * after the deploy is healthy (minutes): the migration refuses the old
 * browser writer, so the other order would lose the completions of the gap.
 * Until the migration is applied the recorder is missing (PGRST202 / 42883);
 * that is a RETRYABLE failure here ({@link isRetryableSignupCompletedFailure}):
 * nothing is written and the later-visit repair stays pending, then records
 * the completion (dated at onboarding) once the migration is in, for anyone
 * who returns within {@link SIGNUP_RECORD_WINDOW_DAYS} days of onboarding.
 * Residual, inherent (the consent lives only in the browser, so the server
 * cannot backfill): a completion in the deploy gap whose person never returns
 * within that window is not counted.
 *
 * ATTRIBUTION. The account record's first-touch campaign wins, read by the
 * recorder itself from `auth.users.raw_user_meta_data` (never from the
 * caller; Codex P5). Only when the account has none (an OAuth sign-up whose
 * metadata copy was lost) is the caller's first-touch record, sent only after
 * an explicit yes, the fallback. The row stores where its campaign came from
 * (`campaign_source`: `account` | `first_touch`). A later write may add a
 * campaign to a canonical row that has none; a campaign already on the row
 * (`account` or `first_touch`) is never replaced.
 * RESIDUAL (stated, Codex P2): the onboarding submit sends the device's
 * first-touch record as it stands at submit; on a SHARED browser that may be
 * another person's earlier click. It is used only when the account record
 * has no campaign, the same exposure as main's browser event, which read the
 * same device record.
 *
 * PRE-CUTOVER ONBOARDING (Codex P2). The recorder answers `skipped` for an
 * account that finished onboarding BEFORE the migration's recorded cutover:
 * that completion is represented by its legacy browser row, and a canonical
 * row would move it to another reporting week.
 *
 * Synthetic QA identities (lib/qa/synthetic-fixture.ts) are never counted:
 * production walks create and onboard such accounts, and a walk must not
 * change the statistics.
 */
import "server-only";

import { createHash } from "node:crypto";

import { isSyntheticViewer } from "@/lib/qa/synthetic-fixture";
import type { RecordPilotEventResult } from "./actions";
import { FUNNEL_EVENTS } from "./funnel-events";
import { recordServerFunnelEvent } from "./server-funnel";

/** The pseudo-session label. The database keys its once-per-account index on
 *  `session_id = 'server:signup'`; keep the two in step. */
export const SIGNUP_COMPLETED_SOURCE = "signup";

/** How long after onboarding the row may still be written (the later-visit
 *  repair; 30 days so a completion of the deploy gap is recovered for anyone
 *  who returns within a month). The recorder and the database trigger hold
 *  the same bound (`interval '30 days'`). The row is always dated at the
 *  completion, so a late repair never moves a week's count. */
export const SIGNUP_RECORD_WINDOW_DAYS = 30;

/** Each write attempt gives up after this long; onboarding never waits on
 *  telemetry for more than two attempts. */
export const SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS = 2000;

/** The whole call (both attempts) never takes longer than this (Codex P2,
 *  2026-12-05): the onboarding redirect waits at most this long on analytics,
 *  and only after the onboarding write and only with an explicit yes. A
 *  second attempt starts only inside the budget and gets only what is left. */
export const SIGNUP_RECORD_TOTAL_BUDGET_MS = 3000;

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
 *  `wasOnboarded`: true = onboarded already (a re-submit), false = not,
 *  null = unknown, the database's once-per-account rule decides. The
 *  onboarding action passes null: it reads nothing for analytics before its
 *  onboarding write (Codex P2, 2026-12-05). No consent, no row. */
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

/** How long after onboarding the later-visit repair waits before it may write
 *  (Codex P2, round 23): the completing request records the row AFTER its
 *  response (next/server after()), so the first authenticated page can ask
 *  for the repair before that write had its chance. Inside this grace the
 *  repair answers `retry_later` and writes nothing; the device marker stays
 *  pending and a later visit asks again. Well above the immediate write's
 *  own budget ({@link SIGNUP_RECORD_TOTAL_BUDGET_MS}). */
export const SIGNUP_REPAIR_GRACE_MS = 5 * 60_000;

/** Pure: is it still too early for the repair to write? True while
 *  onboarding completed less than {@link SIGNUP_REPAIR_GRACE_MS} ago (a
 *  future time, from clock skew, also counts as too early). */
export function isSignupRepairTooEarly(
  onboardedAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!onboardedAt) return false;
  const at = Date.parse(onboardedAt);
  if (!Number.isFinite(at)) return false;
  return now.getTime() - at < SIGNUP_REPAIR_GRACE_MS;
}

/** Pure (Codex P2, 2026-12-05): how long until the grace ends, in ms,
 *  within [0, {@link SIGNUP_REPAIR_GRACE_MS}]. Sent with `retry_later` so
 *  the device schedules ONE retry at the grace end instead of waiting for
 *  the next visit (lib/telemetry/signup-repair-marker.ts). */
export function signupRepairGraceRemainingMs(
  onboardedAt: string | null | undefined,
  now: Date = new Date(),
): number {
  const at = Date.parse(onboardedAt ?? "");
  if (!Number.isFinite(at)) return 0;
  return Math.min(SIGNUP_REPAIR_GRACE_MS, Math.max(0, SIGNUP_REPAIR_GRACE_MS - (now.getTime() - at)));
}

/** Pure (Codex P2, 2026-12-05, registration-blocking): did THIS request's
 *  complete_onboarding set `onboarded_at`? The onboarding action reads
 *  nothing before its write; it notes its own clock just before the RPC and
 *  just after it returns, and the after() step reads `onboarded_at` once
 *  the response is sent. complete_onboarding writes
 *  `coalesce(onboarded_at, now())`, so only a value set by THIS request's RPC
 *  can be later than the moment the request started it.
 *  THE PRE-RPC START ONLY, STRICTLY (Codex P2, 2026-12-05, round 26): the
 *  value must be strictly after `windowStartMs`, with NO clock tolerance
 *  below it and no tolerance above the end. A stale tab that submits even
 *  100 ms after another tab completed finds a value BEFORE its own start and
 *  is a repair. A value equal to the start (a tie) is the repair rule too.
 *  The end only validates the window: a successful RPC sets the value no
 *  later than it returns, so an upper bound adds nothing.
 *  RESIDUAL (stated): if the database clock runs behind the app's, a real
 *  completion can read as "before the start" and is recorded under the
 *  repair rule (still counted once, campaign judged by the repair's window);
 *  never the other way round. Two submits that BOTH started before the
 *  write (within the same few milliseconds) both carry `completed_now`; the
 *  recorder's per-account lock and the unique index keep one row (first
 *  write wins), and both read the same account record.
 *  A missing or unreadable value is "not this request" (the repair rule). */
export function onboardingCompletedInWindow(
  onboardedAt: string | null | undefined,
  windowStartMs: number,
  windowEndMs: number,
): boolean {
  if (typeof onboardedAt !== "string" || onboardedAt.length === 0) return false;
  const at = Date.parse(onboardedAt);
  if (!Number.isFinite(at) || !Number.isFinite(windowStartMs) || !Number.isFinite(windowEndMs)) return false;
  if (windowEndMs < windowStartMs) return false;
  return at > windowStartMs;
}

/** Pure (Codex P2): may the later-visit repair credit this device's
 *  first-touch campaign? Only when the device captured it INSIDE the
 *  account's own registration window: at or after the account was created
 *  (`auth.users.created_at`, server-known) and at or before its onboarding
 *  completed (`profiles.onboarded_at`).
 *  - after the onboarding: a campaign first seen later (an organic sign-up,
 *    then a paid ad clicked on another device or after the storage was
 *    cleared) did not bring the account;
 *  - before the account existed: on a SHARED browser the record may be
 *    someone else's earlier click, so the repair does not credit it (Codex
 *    P2, 2026-12-05). The onboarding submit itself (lib/auth/actions.ts)
 *    still carries the device's campaign; only this later fallback narrows.
 *  RESIDUAL (stated): another person who clicks an ad on the same browser
 *  between this account's creation and its onboarding is still credited.
 *  A missing or unreadable time (a record stored before capture times
 *  existed) is never credited. */
export function firstTouchWithinSignupWindow(
  capturedAt: unknown,
  accountCreatedAt: string | null | undefined,
  onboardedAt: string | null | undefined,
): boolean {
  if (typeof capturedAt !== "string" || capturedAt.length === 0 || capturedAt.length > 64) return false;
  if (!accountCreatedAt || !onboardedAt) return false;
  const captured = Date.parse(capturedAt);
  const created = Date.parse(accountCreatedAt);
  const onboarded = Date.parse(onboardedAt);
  if (!Number.isFinite(captured) || !Number.isFinite(created) || !Number.isFinite(onboarded)) return false;
  return captured >= created && captured <= onboarded;
}

/** The account part of the device's repair marker key
 *  (`lm.funnel.signup_repair.<this>`; lib/telemetry/signup-repair-marker.ts
 *  signupRepairKeyFor computes the same in the browser): the first 12 bytes
 *  of SHA-256 over `lm.signup_repair:<account id>`, as 24 hex characters, so
 *  the id itself never reaches the device's storage. The later-visit repair
 *  returns it for the account it ACTUALLY settled (Codex P2, round 11). */
export function signupRepairAccountKey(accountId: string): string {
  return createHash("sha256").update(`lm.signup_repair:${accountId}`, "utf8").digest("hex").slice(0, 24);
}

/** The recorder's closed-set answers that are FINAL (lib/telemetry/actions.ts
 *  turns them into `signup_completed_<answer>`), and the trigger's one
 *  explicit refusal (P0001 `signup_completed_refused`). A whole token only:
 *  `record_signup_completed_v1` (the function's name in a PostgREST
 *  "function not found" message) is NOT an answer. */
const FINAL_SIGNUP_ANSWER = /(?:^|[^a-z0-9_])signup_completed_(?:skipped|refused|not_onboarded)(?![a-z0-9_])/i;
/** A duplicate of the once-per-account row: already counted, final. */
const DUPLICATE_ROW = /\b23505\b|duplicate key/i;

/** Pure: may a failed write be tried again (now, or by the later-visit
 *  repair)? Classified PRECISELY (Codex P2): only the recorder's explicit
 *  final answers, the trigger's explicit refusal and a duplicate are final.
 *  Everything else is retryable: a transport failure, a timeout, a server
 *  error, and above all the recorder function MISSING (PostgREST PGRST202,
 *  Postgres 42883). The app is deployed BEFORE the migration (APPLY ORDER in
 *  migration 20261204150000); in that gap a completion must stay pending for
 *  the repair, never be settled as refused. A local origin is final. */
export function isRetryableSignupCompletedFailure(result: RecordPilotEventResult): boolean {
  if (result.ok) return false;
  // A SIZE failure is never final (Codex P2, 2026-12-05): the request goes
  // again without its campaign keys (lib/telemetry/actions.ts), and the
  // later-visit repair keeps the completion pending.
  if (result.code === "metadata_too_large") return true;
  if (result.code !== "insert_failed") return false;
  if (FINAL_SIGNUP_ANSWER.test(result.message)) return false;
  if (DUPLICATE_ROW.test(result.message)) return false;
  return true;
}

/** recorded = the row was written; refused = the database (or the local
 *  origin rule) said no, final; failed = transport failure or timeout, a
 *  later visit may try again; skipped = nothing was attempted. */
export type SignupCompletedOutcome = "recorded" | "refused" | "failed" | "skipped";

type Recorder = typeof recordServerFunnelEvent;

/** The answer of an attempt this module stopped WAITING for. The call itself
 *  is not cancelled (a server action cannot abort a PostgREST request that
 *  is already in flight), so the recorder may still commit after it. Compared
 *  by identity: only this module's own timeout is ambiguous; a database-side
 *  cancel (57014) or a transport error never wrote anything. */
const ATTEMPT_TIMED_OUT: RecordPilotEventResult = Object.freeze({
  ok: false,
  code: "insert_failed",
  message: "timeout",
});

/**
 * Run one attempt for at most `ms`. `run` receives a START GATE (Codex P2,
 * round 12): once the time is up the gate answers false, and the recorder
 * checks it right before it starts the database call (recordTelemetryEvent).
 * An attempt still preparing (session, headers) when it timed out therefore
 * never starts a write later with the consent read at submit. A call that
 * had already started cannot be recalled (see the RESIDUAL below).
 */
function withTimeout(
  run: (mayStart: () => boolean) => Promise<RecordPilotEventResult>,
  ms: number,
): Promise<RecordPilotEventResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeout = new Promise<RecordPilotEventResult>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve(ATTEMPT_TIMED_OUT);
    }, ms);
  });
  return Promise.race([run(() => !timedOut), timeout]).finally(() => clearTimeout(timer));
}

/** Pure: the device's first-touch record as the browser sent it (a JSON
 *  string in a form field, or an object from a server action argument).
 *  Anything malformed, oversized or not an object is null. Only the
 *  allowlisted keys survive later (firstTouchFromUserMetadata). */
export function parseFirstTouchField(value: unknown): Record<string, unknown> | null {
  let v: unknown = value;
  if (typeof v === "string") {
    if (v.length === 0 || v.length > 2048) return null;
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

/** Pure: the device's capture time of the first-touch record, as the
 *  onboarding form sends it (`analytics_first_touch_captured_at`). Only a
 *  string of at most 64 characters that parses as a date; anything else is
 *  null. */
export function parseFirstTouchCapturedAtField(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

/** Pure (Codex P2, 2026-12-05): the recorder options of the onboarding
 *  action's after() step. When THIS request completed the onboarding the
 *  call carries `completed_now`. Otherwise, INCLUDING when the post-write
 *  `onboarded_at` read failed, it is a repair, and the repair keeps the
 *  device's campaign WITH its capture time from the form, so the recorder
 *  judges it by the same [created_at, onboarded_at] window instead of
 *  discarding it. `campaignWithoutCaptureTime` is true when a campaign goes
 *  on a repair without a capture time (a legacy record): the recorder will
 *  not credit it, and the caller logs that instead of dropping it silently. */
export function onboardingSignupRecordOptions(input: {
  completedNow: boolean;
  firstTouch: Record<string, unknown> | null;
  firstTouchCapturedAt: string | null;
}): { options: RecordSignupCompletedOptions; campaignWithoutCaptureTime: boolean } {
  const { completedNow, firstTouch, firstTouchCapturedAt } = input;
  if (completedNow) return { options: { firstTouch, completedNow: true }, campaignWithoutCaptureTime: false };
  return {
    options: {
      firstTouch,
      repaired: true,
      ...(firstTouch && firstTouchCapturedAt ? { firstTouchCapturedAt } : {}),
    },
    campaignWithoutCaptureTime: firstTouch !== null && !firstTouchCapturedAt,
  };
}

export type RecordSignupCompletedOptions = {
  /** The browser's first-touch record (consent already checked there). */
  firstTouch?: Record<string, unknown> | null;
  /** The later-visit repair (Codex P3, round 11): the row is marked
   *  `repaired` and stores no locale or build (the return visit's are not
   *  the registration's). Only the repair action sets it. */
  repaired?: boolean;
  /** The onboarding action only, when ITS request completed the onboarding
   *  (profiles.onboarded_at was null before its complete_onboarding; Codex
   *  P2, 2026-12-05): the recorder then prefers the account's stored
   *  campaign. Without it a non-repair call takes the repair's campaign
   *  rule. Ignored on a repair. */
  completedNow?: boolean;
  /** The later-visit repair only: the device's capture time of
   *  `firstTouch` (ISO 8601). The recorder credits a repair's campaign only
   *  from a first touch captured inside [account created_at, onboarded_at]
   *  and never reads the account metadata on a repair (Codex P2, round 21). */
  firstTouchCapturedAt?: string | null;
  record?: Recorder;
  timeoutMs?: number;
  /** Total budget for both attempts (default SIGNUP_RECORD_TOTAL_BUDGET_MS). */
  totalBudgetMs?: number;
  /** Clock, for tests. */
  now?: () => number;
};

/** Record `signup_completed` once (onboarding completion, or the later-visit
 *  repair). Awaited so the row is written before the action returns, tried at
 *  most twice with {@link SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS} per attempt, and
 *  never throws: a lost telemetry row must not break onboarding.
 *
 *  TIMEOUT (Codex P2, 2026-12-05). When the first attempt TIMES OUT here, it
 *  is NOT tried again in the same request: the first call may still be
 *  running and commit. The outcome is "failed" (pending), and the later-visit
 *  repair settles it ("exists" if the first call committed; the unique index
 *  holds one row in any case). Only a failure that certainly wrote nothing
 *  (transport error, database error, missing recorder) gets the second try.
 *  RESIDUAL (stated, inherent to a consent held in the browser): the timed-out
 *  call carries the consent read at submit; if it commits after the person
 *  withdraws consent in another tab, the row stands, exactly like the
 *  browser event it replaces (main's client `signup_completed` insert, which
 *  also cannot be recalled once sent). */
export async function recordSignupCompleted(
  user: SignupCompletedSubject,
  wasOnboarded: boolean | null,
  consent: AnalyticsConsentAnswer,
  opts: RecordSignupCompletedOptions = {},
): Promise<SignupCompletedOutcome> {
  if (!shouldRecordSignupCompleted(user, wasOnboarded, consent)) return "skipped";
  const record = opts.record ?? recordServerFunnelEvent;
  const timeoutMs = opts.timeoutMs ?? SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS;
  const totalBudgetMs = opts.totalBudgetMs ?? SIGNUP_RECORD_TOTAL_BUDGET_MS;
  const now = opts.now ?? Date.now;
  const startedAt = now();
  const firstTouch = parseFirstTouchField(opts.firstTouch ?? null);
  const attempt = (ms: number) =>
    withTimeout(
      (mayStart) =>
        record(FUNNEL_EVENTS.signupCompleted, {
          mayStart,
          source: SIGNUP_COMPLETED_SOURCE,
          route: "/onboarding",
          result: "info",
          analyticsConsent: "granted",
          ...(firstTouch ? { firstTouchFallback: firstTouch } : {}),
          ...(opts.repaired === true ? { signupRepaired: true } : {}),
          ...(opts.completedNow === true && opts.repaired !== true ? { signupCompletedNow: true } : {}),
          ...(firstTouch && opts.repaired === true && typeof opts.firstTouchCapturedAt === "string"
            ? { firstTouchCapturedAt: opts.firstTouchCapturedAt }
            : {}),
        }),
      ms,
    );
  try {
    let result = await attempt(Math.min(timeoutMs, totalBudgetMs));
    if (!result.ok && result !== ATTEMPT_TIMED_OUT && isRetryableSignupCompletedFailure(result)) {
      const left = totalBudgetMs - (now() - startedAt);
      // No time left in the budget: pending for the later-visit repair.
      if (left <= 0) return "failed";
      result = await attempt(Math.min(timeoutMs, left));
    }
    if (result.ok) return "recorded";
    return isRetryableSignupCompletedFailure(result) ? "failed" : "refused";
  } catch {
    return "failed";
  }
}
