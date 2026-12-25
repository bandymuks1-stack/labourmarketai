"use client";

/**
 * The per-account marker of the `signup_completed` later-visit repair, on
 * this device (lib/telemetry/signup-completed-actions.ts; Codex P1/P2
 * 2026-12-04). Browser-only; every function is a no-op without a window.
 *
 * The key is hashed from the account id (`lm.funnel.signup_repair.<hash>`),
 * so the id itself is never stored, and it lives under `lm.funnel.`, so a
 * refusal of analytics removes it with every other analytics item
 * (lib/consent/analytics-consent.ts).
 *
 * Two values:
 *   - "1"       SETTLED: the server answered "done" for this account (recorded,
 *               already counted, a final refusal, outside the window); the
 *               repair is not asked again on this device;
 *   - "pending" the repair MUST be asked: written by the onboarding wizard
 *               right before it submits with a yes, because the onboarding
 *               write's outcome cannot reach the browser (the action ends in
 *               a redirect). A pending (or absent) marker never stops the
 *               repair; only "1" does.
 */
import { hasAnalyticsConsent } from "@/lib/consent/analytics-consent";
import { createClient } from "@/lib/supabase/client";
import { boundCampaignRecord } from "@/lib/telemetry/first-touch-user-metadata";
import { onboardingFirstTouchPayload, signupRepairFirstTouchPayload } from "@/lib/telemetry/attribution";

/** The retired device-wide marker (one marker for every account). */
export const LEGACY_SIGNUP_REPAIR_KEY = "lm.funnel.signup_repair";
/** Per-account marker prefix; the suffix is a hash of the account id. */
export const SIGNUP_REPAIR_KEY_PREFIX = "lm.funnel.signup_repair.";
export const SIGNUP_REPAIR_SETTLED = "1";
export const SIGNUP_REPAIR_PENDING = "pending";

/** Pure: does this stored value end the repair on this device? */
export function isSignupRepairSettled(value: string | null | undefined): boolean {
  return value === SIGNUP_REPAIR_SETTLED;
}

/** The marker key for an account id, or null without hashing. */
export async function signupRepairKeyFor(accountId: string | null | undefined): Promise<string | null> {
  try {
    if (!accountId || typeof window === "undefined" || !window.crypto?.subtle) return null;
    const digest = await window.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`lm.signup_repair:${accountId}`),
    );
    const hex = Array.from(new Uint8Array(digest).slice(0, 12))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return `${SIGNUP_REPAIR_KEY_PREFIX}${hex}`;
  } catch {
    return null;
  }
}

/** Pure: the marker key for the account the SERVER answered about (its
 *  `account`, signupRepairAccountKey in lib/telemetry/signup-completed.ts:
 *  24 hex characters), or null for anything else. */
export function signupRepairKeyFromAnswer(account: unknown): string | null {
  return typeof account === "string" && /^[0-9a-f]{24}$/.test(account)
    ? `${SIGNUP_REPAIR_KEY_PREFIX}${account}`
    : null;
}

/** The repair's answer (lib/telemetry/signup-completed-actions.ts). */
export type SignupRepairAnswerShape = {
  result: "done" | "retry" | "retry_later";
  account: string | null;
  /** Only with `retry_later`: the time left in the server's grace. */
  retryAfterMs?: number;
};

/** The server's grace after onboarding (SIGNUP_REPAIR_GRACE_MS in
 *  lib/telemetry/signup-completed.ts, server-only; pinned equal by a test):
 *  the longest a scheduled retry ever waits for it. */
export const SIGNUP_REPAIR_RETRY_MAX_MS = 5 * 60_000;
/** Jitter added after the grace end, so the retry lands after the server's
 *  own clock has passed it and tabs do not fire together. */
export const SIGNUP_REPAIR_RETRY_JITTER_MIN_MS = 1_000;
export const SIGNUP_REPAIR_RETRY_JITTER_SPAN_MS = 2_000;

/** Pure: the delay of the one scheduled retry after `retry_later` (Codex P2,
 *  2026-12-05): the grace the server reported (clamped to
 *  [0, {@link SIGNUP_REPAIR_RETRY_MAX_MS}]; the whole grace when it sent
 *  none) plus a small jitter. */
export function signupRepairRetryDelayMs(
  retryAfterMs: unknown,
  random: () => number = Math.random,
): number {
  const base =
    typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs)
      ? Math.min(SIGNUP_REPAIR_RETRY_MAX_MS, Math.max(0, retryAfterMs))
      : SIGNUP_REPAIR_RETRY_MAX_MS;
  const r = Math.min(1, Math.max(0, random()));
  return Math.round(base + SIGNUP_REPAIR_RETRY_JITTER_MIN_MS + r * SIGNUP_REPAIR_RETRY_JITTER_SPAN_MS);
}

export type SignupRepairRetryTimers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now: () => number;
};

/** ONE pending retry of the repair on this page (Codex P2, 2026-12-05):
 *  `retry_later` left the marker pending with nothing scheduled, so the row
 *  waited for a later visit. `schedule` sets a single timer (a newer one
 *  replaces it); `runIfDue` runs it early when the page becomes visible
 *  again or navigates after the due time (a background tab's timer may be
 *  throttled); `cancel` drops it when the page unmounts. The run itself is
 *  the ordinary repair: consent and the settled marker are checked again.
 *  MOUNTED ONLY (Codex P3, 2026-12-05, round 26): a surface that may run the
 *  repair `attach`es while it is mounted and calls the returned detach on
 *  unmount. With nothing attached `schedule` is a no-op and a timer that
 *  still fires runs nothing, so an in-flight answer that arrives after the
 *  unmount can never schedule a retry on a public page. */
export function createSignupRepairRetry(
  run: () => void,
  timers: SignupRepairRetryTimers = {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
    now: () => Date.now(),
  },
) {
  let handle: unknown = null;
  let dueAt: number | null = null;
  let attached = 0;
  const cancel = () => {
    if (handle !== null) timers.clearTimeout(handle);
    handle = null;
    dueAt = null;
  };
  const fire = () => {
    cancel();
    if (attached > 0) run();
  };
  return {
    /** Mark a mounted surface; returns its (idempotent) detach. */
    attach(): () => void {
      attached += 1;
      let detached = false;
      return () => {
        if (detached) return;
        detached = true;
        attached = Math.max(0, attached - 1);
        if (attached === 0) cancel();
      };
    },
    schedule(delayMs: number): void {
      if (attached === 0) return;
      if (handle !== null) timers.clearTimeout(handle);
      const ms = Math.max(0, Number.isFinite(delayMs) ? delayMs : SIGNUP_REPAIR_RETRY_MAX_MS);
      dueAt = timers.now() + ms;
      handle = timers.setTimeout(fire, ms);
    },
    runIfDue(): boolean {
      if (dueAt === null || timers.now() < dueAt) return false;
      fire();
      return true;
    },
    cancel,
    pending(): boolean {
      return dueAt !== null;
    },
  };
}

/** What {@link repairSignupOncePerAccount} needs; injected so the account
 *  rule is pinned by a behaviour test. */
export type SignupRepairSteps = {
  /** The marker key of the session's account, as this tab sees it now. */
  readKey: () => Promise<string | null>;
  /** The person's analytics choice on this device, read when called. */
  consent: () => boolean;
  /** This device's localStorage, or null. */
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** The server's repair, over its route handler (it authenticates on its
   *  own; askSignupRepairOverHttp). */
  ask: () => Promise<SignupRepairAnswerShape>;
  /** Schedules ONE retry after `retry_later` (createSignupRepairRetry);
   *  without it the next visit asks again. */
  scheduleRetry?: (delayMs: number) => void;
};

/**
 * Ask the server once per account on this device (Codex P2, 2026-12-04): a
 * second account in the same browser still gets its own repair, and a
 * consent withdrawn while the call was in flight leaves no marker. Only a
 * SETTLED marker ("1") stops it; a "pending" one or none asks the server.
 *
 * The SETTLED marker is written for the account the SERVER settled (its
 * `account` answer), never for the key derived here before the call (Codex
 * P2, round 11): the action authenticates on its own, and the session may
 * have switched to another account in another tab meanwhile. The derived
 * key only decides whether to ask.
 */
export async function repairSignupOncePerAccount(steps: SignupRepairSteps): Promise<void> {
  let storage: ReturnType<SignupRepairSteps["storage"]> = null;
  try {
    storage = steps.storage();
    storage?.removeItem(LEGACY_SIGNUP_REPAIR_KEY);
  } catch {
    /* localStorage unavailable */
  }
  const key = await steps.readKey();
  try {
    if (key && isSignupRepairSettled(storage?.getItem(key))) return;
  } catch {
    /* localStorage unavailable — ask the server; the database keeps it once */
  }
  if (!steps.consent()) return;
  let answer: SignupRepairAnswerShape;
  try {
    answer = await steps.ask();
  } catch {
    return;
  }
  // Re-checked AFTER the response: a refusal given meanwhile wins.
  if (!steps.consent()) return;
  // "retry_later" (Codex P2, round 23): onboarding completed moments ago and
  // its own write may not have run yet; the server wrote nothing. The marker
  // stays PENDING (written so for the account the server named), never
  // settled, so a later visit asks again. ONE retry is scheduled for the
  // grace end (plus jitter) while the page stays mounted (Codex P2,
  // 2026-12-05).
  if (answer?.result === "retry_later") {
    const pending = signupRepairKeyFromAnswer(answer.account);
    try {
      if (pending && !isSignupRepairSettled(storage?.getItem(pending))) {
        storage?.setItem(pending, SIGNUP_REPAIR_PENDING);
      }
    } catch {
      /* localStorage unavailable */
    }
    steps.scheduleRetry?.(signupRepairRetryDelayMs(answer.retryAfterMs));
    return;
  }
  if (answer?.result !== "done") return;
  const settled = signupRepairKeyFromAnswer(answer.account);
  if (!settled) return;
  try {
    storage?.setItem(settled, SIGNUP_REPAIR_SETTLED);
  } catch {
    /* localStorage unavailable */
  }
}

/** The route handler of the repair (app/api/telemetry/signup-repair). */
export const SIGNUP_REPAIR_ENDPOINT = "/api/telemetry/signup-repair";

/** Path segments of the pages that start or submit registration or
 *  onboarding: the repair never runs there (Codex P2, round 15). */
const REGISTRATION_SEGMENTS = new Set(["onboarding", "auth", "invite", "oauth"]);

/** Pure: is this pathname a registration / onboarding / auth page (with or
 *  without the locale prefix)? The later-visit repair never runs on one, so
 *  it can never compete with the registration's own form action. */
export function isRegistrationRoute(pathname: string | null | undefined): boolean {
  const segments = (pathname ?? "").split(/[?#]/)[0]!.split("/").filter(Boolean);
  return segments.slice(0, 2).some((segment) => REGISTRATION_SEGMENTS.has(segment.toLowerCase()));
}

/** Ask the server for the repair over a plain same-origin fetch to its route
 *  handler, never a Server Action (Codex P2, round 15): a Server Action
 *  shares the page's action queue; a fetch does not. Any non-2xx answer or
 *  unreadable body is "retry" with no account (a later visit asks again). */
export async function askSignupRepairOverHttp(
  body: { consent: "granted"; firstTouch: unknown; capturedAt: unknown },
  fetchImpl: typeof fetch = fetch,
): Promise<SignupRepairAnswerShape> {
  const res = await fetchImpl(SIGNUP_REPAIR_ENDPOINT, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) return { result: "retry", account: null };
  const json = (await res.json()) as Partial<SignupRepairAnswerShape> | null;
  const result = json?.result === "done" || json?.result === "retry_later" ? json.result : "retry";
  const account = typeof json?.account === "string" ? json.account : null;
  if (result === "retry_later" && typeof json?.retryAfterMs === "number" && Number.isFinite(json.retryAfterMs)) {
    return { result, account, retryAfterMs: Math.min(SIGNUP_REPAIR_RETRY_MAX_MS, Math.max(0, json.retryAfterMs)) };
  }
  return { result, account };
}

/** Write a marker value; storage unavailable is silent. */
export function writeSignupRepairMarker(key: string | null, value: string): void {
  if (!key) return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* localStorage unavailable */
  }
}

/** The marker key for the signed-in account, or null when the session or
 *  hashing is unavailable (then the repair simply asks the server). */
export async function signupRepairKey(): Promise<string | null> {
  try {
    const { data } = await createClient().auth.getSession();
    return await signupRepairKeyFor(data.session?.user?.id);
  } catch {
    return null;
  }
}

/** Mark this account's repair PENDING on this device (only with a yes):
 *  the onboarding wizard calls it right before it submits, so the repair is
 *  asked at the next authenticated surface whatever the onboarding write's
 *  outcome was (it cannot reach the browser through the redirect). */
export async function markSignupRepairPending(
  deps: { readKey?: () => Promise<string | null>; consent?: () => boolean } = {},
): Promise<void> {
  const consent = deps.consent ?? hasAnalyticsConsent;
  if (typeof window === "undefined" || !consent()) return;
  const key = await (deps.readKey ?? signupRepairKey)();
  // Re-checked AFTER the lookup (Codex P3): a refusal given while the key was
  // being read wins, and no analytics item is written.
  if (!consent()) return;
  writeSignupRepairMarker(key, SIGNUP_REPAIR_PENDING);
}

/** The longest the onboarding submit waits for the optional PENDING marker
 *  (Codex P2, round 12): the marker needs the browser session
 *  (auth.getSession), which can stall; registration must never wait on
 *  analytics. Past it the submit goes on and the marker may land later (its
 *  own consent re-check still holds) or not at all: an absent marker also
 *  asks the repair, so nothing is lost. */
export const SIGNUP_REPAIR_PENDING_WAIT_MS = 300;

/** Await `work` for at most `ms`; a rejection or the time limit both just
 *  end the wait. The work itself is not cancelled. */
async function waitAtMost(work: () => Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.resolve()
        .then(work)
        .catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** What {@link submitOnboardingWithSignupConsent} needs; injected so the
 *  order is pinned by a behaviour test. */
export type OnboardingSubmitSteps = {
  /** Work awaited BEFORE the submit (the invitation acceptance). */
  before?: () => Promise<void>;
  /** The person's analytics choice on this device, read when called. */
  readChoice: () => string | null | undefined;
  /** This device's stored first-touch record, as stored with its capture
   *  time (null / empty without a yes); validated here before it is sent. */
  readFirstTouch: () => Record<string, unknown> | null;
  /** Marks the later-visit repair PENDING (with a yes). */
  markPending: () => Promise<void>;
  /** The onboarding action. */
  submit: (form: FormData) => Promise<unknown>;
  /** The marker's wait limit (default {@link SIGNUP_REPAIR_PENDING_WAIT_MS}). */
  markPendingWaitMs?: number;
};

/**
 * The onboarding submit carries the analytics choice AS IT STANDS AT THE
 * SUBMIT (Codex P2): the choice and the first-touch campaign are read after
 * every await (the invitation acceptance, the pending marker), immediately
 * before the payload is built, with nothing awaited in between. A choice
 * withdrawn while the invitation was being accepted therefore sends a
 * non-granted value and no campaign. The server cannot check more: the
 * choice lives in this device's storage, and it only ever REMOVES a count.
 *
 * The PENDING marker is optional analytics: it is waited for at most
 * {@link SIGNUP_REPAIR_PENDING_WAIT_MS} and its failure is ignored, so a
 * stalled session read never holds the registration (Codex P2, round 12).
 */
export async function submitOnboardingWithSignupConsent(
  form: FormData,
  steps: OnboardingSubmitSteps,
): Promise<void> {
  if (steps.before) await steps.before();
  if (steps.readChoice() === "granted") {
    await waitAtMost(steps.markPending, steps.markPendingWaitMs ?? SIGNUP_REPAIR_PENDING_WAIT_MS);
  }
  // After the last await: the payload is built from the choice of NOW.
  const choice = steps.readChoice();
  form.set("analytics_consent", choice === "granted" || choice === "refused" ? choice : "none");
  form.delete("analytics_first_touch");
  form.delete("analytics_first_touch_captured_at");
  if (choice === "granted") {
    // The repair's templating and allowlist (Codex P2, round 15): only the
    // six recorder keys survive and `landing_path` is its route template (no
    // invitation or auth token). A legacy record WITHOUT a capture time is
    // accepted here (Codex P2, 2026-12-05): this is the completion's own
    // request, so its campaign plainly came first; only the later-visit
    // repair needs the capture time. Then bounded by bytes (Codex P2,
    // 2026-12-05): a record stored before the byte cap may hold 120
    // multibyte characters per value.
    const stored = steps.readFirstTouch();
    const validated = onboardingFirstTouchPayload(stored);
    const firstTouch = boundCampaignRecord(validated ?? {});
    if (Object.keys(firstTouch).length > 0) {
      form.set("analytics_first_touch", JSON.stringify(firstTouch));
      // Its capture time, when the record has a valid one (Codex P2,
      // 2026-12-05): if the server's call becomes a repair, the recorder
      // judges the campaign by it instead of discarding it.
      const { capturedAt } = signupRepairFirstTouchPayload(stored);
      if (capturedAt) form.set("analytics_first_touch_captured_at", capturedAt);
    }
  }
  await steps.submit(form);
}
