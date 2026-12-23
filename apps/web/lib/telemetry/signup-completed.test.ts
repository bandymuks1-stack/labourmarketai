import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { activeLocales } from "@/lib/i18n/config";
import { isSyntheticViewer } from "@/lib/qa/synthetic-fixture";
import type { RecordPilotEventResult } from "./actions";
import {
  PATH_LIKE_ATTRIBUTION_KEYS,
  SIGNUP_COMPLETED_DROPPED_KEYS,
  bareReferrerHost,
  signupAttribution,
  signupRouteTemplate,
  templatePathAttribution,
} from "./signup-completed-canonical";
import {
  SIGNUP_COMPLETED_SOURCE,
  SIGNUP_REPAIR_GRACE_MS,
  SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS,
  SIGNUP_RECORD_TOTAL_BUDGET_MS,
  SIGNUP_RECORD_WINDOW_DAYS,
  firstTouchWithinSignupWindow,
  isRetryableSignupCompletedFailure,
  isSignupRepairTooEarly,
  isWithinSignupRecordWindow,
  onboardingCompletedInWindow,
  onboardingSignupRecordOptions,
  parseFirstTouchCapturedAtField,
  parseAnalyticsConsent,
  parseFirstTouchField,
  recordSignupCompleted,
  shouldRecordSignupCompleted,
  signupRepairAccountKey,
  signupRepairGraceRemainingMs,
} from "./signup-completed";
import {
  SIGNUP_REPAIR_KEY_PREFIX,
  SIGNUP_REPAIR_PENDING,
  SIGNUP_REPAIR_PENDING_WAIT_MS,
  SIGNUP_REPAIR_RETRY_JITTER_MIN_MS,
  SIGNUP_REPAIR_RETRY_JITTER_SPAN_MS,
  SIGNUP_REPAIR_RETRY_MAX_MS,
  SIGNUP_REPAIR_SETTLED,
  createSignupRepairRetry,
  isSignupRepairSettled,
  markSignupRepairPending,
  repairSignupOncePerAccount,
  signupRepairKeyFor,
  signupRepairKeyFromAnswer,
  signupRepairRetryDelayMs,
  submitOnboardingWithSignupConsent,
} from "./signup-repair-marker";

// The later-visit repair's IO (behaviour test below): the account read and
// the recorder call. Every other test here passes its own `record`.
const repairIo = vi.hoisted(() => ({
  onboardedAt: null as string | null,
  createdAt: null as string | null,
  recorder: null as null | (() => Promise<unknown>),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({
      data: { user: { id: "acct-r", email: "someone@example.test", app_metadata: {}, created_at: repairIo.createdAt ?? undefined } },
    }) },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { onboarded_at: repairIo.onboardedAt }, error: null }) }),
      }),
    }),
  }),
}));
vi.mock("./server-funnel", () => ({
  recordServerFunnelEvent: (...args: unknown[]) => (repairIo.recorder as (...a: unknown[]) => Promise<unknown>)(...args),
}));

const WEB = resolve(__dirname, "..", "..");
const REPO = resolve(WEB, "..", "..");
const read = (p: string) => readFileSync(p, "utf8");
const MIGRATION = join(REPO, "supabase", "migrations", "20261208190000_signup_completed_once_per_account.sql");
const ROLLBACK = join(REPO, "supabase", "rollbacks", "20261208190000_signup_completed_once_per_account.down.sql");
const REGRESSION = join(REPO, "supabase", "tests", "20261208190000_signup_completed_once_per_account_regression.sql");
const DEDUPE_BEFORE = join(REPO, "supabase", "tests", "20261208190000_signup_completed_once_per_account_dedupe_before.sql");
const DEDUPE_AFTER = join(REPO, "supabase", "tests", "20261208190000_signup_completed_once_per_account_dedupe_after.sql");
const RACE_A = join(REPO, "supabase", "tests", "20261208190000_signup_completed_once_per_account_race_a.sql");
const RACE_B = join(REPO, "supabase", "tests", "20261208190000_signup_completed_once_per_account_race_b.sql");

/** The route-template cases, shared by the app rule and the SQL regression (C24). */
const ROUTE_CASES: ReadonlyArray<readonly [string | null, string]> = [
  ["https://labourmarket.ai/lt/invite/Zx81kQ_tok3n?ref=mail#top", "/lt/invite/[token]"],
  ["/invite/abc123/accept", "/invite/[token]"],
  ["/en/invite/abc", "/en/invite/[token]"],
  ["/auth/callback?code=s3cr3t&next=%2Finvite%2Ftok", "/auth/callback"],
  ["/lt/auth/reset-password/Ab12_x9", "/lt/auth/reset-password/[token]"],
  ["/auth/confirm", "/auth/confirm"],
  ["/onboarding?next=%2Finvite%2Ftok#x", "/onboarding"],
  ["/lt/dashboard/cv", "/lt/dashboard/cv"],
  ["//evil.example/invite/tok", "/invite/[token]"],
  ["//user:pass@evil.example/lt/dashboard", "/lt/dashboard"],
  ["https://user:pass@labourmarket.ai/lt/onboarding", "/lt/onboarding"],
  ["https:/\\user:pass@host/lt/cv", "/lt/cv"],
  ["/\\user:pass@host/lt/cv", "/lt/cv"],
  ["///user:pass@host/x", "/x"],
  ["mailto:someone@example.test", "/"],
  ["/lt/u/someone@example.test/cv", "/lt/u/[token]"],
  ["", "/"],
  [null, "/"],
];

const person = { email: "someone@example.test", app_metadata: {} };
const ok: RecordPilotEventResult = { ok: true };
const fail = (message: string, code: "insert_failed" | "non_production_origin" = "insert_failed"): RecordPilotEventResult => ({
  ok: false,
  code,
  message,
});

describe("parseAnalyticsConsent", () => {
  it("only the exact word granted is a yes", () => {
    expect(parseAnalyticsConsent("granted")).toBe("granted");
    expect(parseAnalyticsConsent("refused")).toBe("refused");
    for (const v of [null, undefined, "", "GRANTED", "yes", "none", 1, true]) {
      expect(parseAnalyticsConsent(v)).toBe("none");
    }
  });
});

describe("shouldRecordSignupCompleted", () => {
  it("records the first onboarding of a real account that said yes", () => {
    expect(shouldRecordSignupCompleted(person, false, "granted")).toBe(true);
  });
  it("records nothing without an explicit yes (refused, or no choice)", () => {
    expect(shouldRecordSignupCompleted(person, false, "refused")).toBe(false);
    expect(shouldRecordSignupCompleted(person, false, "none")).toBe(false);
    expect(shouldRecordSignupCompleted(person, null, "none")).toBe(false);
  });
  it("never records a re-submit of an onboarded account", () => {
    expect(shouldRecordSignupCompleted(person, true, "granted")).toBe(false);
  });
  it("leaves an unknown prior state to the database's once-per-account rule", () => {
    expect(shouldRecordSignupCompleted(person, null, "granted")).toBe(true);
  });
  it("never records a synthetic QA identity (a production walk must not change the statistics)", () => {
    expect(shouldRecordSignupCompleted({ email: "qa.fresh+1@labourmarket.ai" }, false, "granted")).toBe(false);
    expect(shouldRecordSignupCompleted({ email: "x@example.test", app_metadata: { qa_synthetic: true } }, false, "granted")).toBe(false);
  });
});

describe("isWithinSignupRecordWindow", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  it("accepts the 30 days after onboarding, the same bound as the database (Codex P1: the deploy gap)", () => {
    expect(SIGNUP_RECORD_WINDOW_DAYS).toBe(30);
    expect(isWithinSignupRecordWindow("2026-12-10T11:59:00Z", now)).toBe(true);
    expect(isWithinSignupRecordWindow("2026-11-20T12:00:00Z", now)).toBe(true);
    expect(isWithinSignupRecordWindow("2026-11-10T12:00:01Z", now)).toBe(true);
    expect(isWithinSignupRecordWindow("2026-11-10T11:59:00Z", now)).toBe(false);
  });
  it("refuses no onboarding, a malformed date and the future", () => {
    expect(isWithinSignupRecordWindow(null, now)).toBe(false);
    expect(isWithinSignupRecordWindow("not a date", now)).toBe(false);
    expect(isWithinSignupRecordWindow("2026-12-10T12:05:00Z", now)).toBe(false);
  });
});

describe("isRetryableSignupCompletedFailure", () => {
  it("retries a transport or server failure, and a timeout", () => {
    expect(isRetryableSignupCompletedFailure(fail("pilot_events insert rejected: fetch failed"))).toBe(true);
    expect(isRetryableSignupCompletedFailure(fail("timeout"))).toBe(true);
  });
  it("never retries a database refusal or a duplicate", () => {
    for (const m of [
      "pilot_events insert rejected: signup_completed_refused",
      'pilot_events insert rejected: duplicate key value violates unique constraint "uq_pilot_events_signup_completed_once"',
    ]) {
      expect(isRetryableSignupCompletedFailure(fail(m))).toBe(false);
    }
  });
  it("retries a MISSING recorder (PGRST202 / 42883): the app is deployed before the migration (Codex P2)", () => {
    for (const m of [
      "pilot_events insert rejected: [PGRST202] Could not find the function public.record_signup_completed_v1(p_app_version, p_attribution, p_consent, p_locale, p_metadata, p_route) in the schema cache",
      "pilot_events insert rejected: [42883] function public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb) does not exist",
      "pilot_events insert rejected: [unknown] record_signup_completed_v1 failed",
      "pilot_events insert rejected: [57014] canceling statement due to statement timeout",
      "signup_completed_unknown",
    ]) {
      expect(isRetryableSignupCompletedFailure(fail(m))).toBe(true);
    }
  });
  it("final only on the recorder's explicit answers, the trigger's explicit refusal, or a duplicate", () => {
    for (const m of [
      "signup_completed_skipped",
      "signup_completed_refused",
      "signup_completed_not_onboarded",
      "pilot_events insert rejected: [P0001] signup_completed_refused",
      "pilot_events insert rejected: [23505] duplicate key value violates unique constraint",
    ]) {
      expect(isRetryableSignupCompletedFailure(fail(m))).toBe(false);
    }
    // A word that only STARTS like an answer is not one.
    expect(isRetryableSignupCompletedFailure(fail("signup_completed_refused_v2 missing"))).toBe(true);
  });
  it("never retries a refused local origin, nor a success", () => {
    expect(isRetryableSignupCompletedFailure(fail("local", "non_production_origin"))).toBe(false);
    expect(isRetryableSignupCompletedFailure(ok)).toBe(false);
  });
});

describe("recordSignupCompleted", () => {
  it("writes ONE server row: signup_completed, server:signup, consent granted, no client surface", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await expect(recordSignupCompleted(person, false, "granted", { record })).resolves.toBe("recorded");
    expect(record).toHaveBeenCalledTimes(1);
    const [event, opts] = record.mock.calls[0];
    expect(event).toBe("signup_completed");
    expect(opts).toEqual({
      source: SIGNUP_COMPLETED_SOURCE,
      route: "/onboarding",
      result: "info",
      analyticsConsent: "granted",
      mayStart: expect.any(Function),
    });
    // The surface is written by the database from the account's first identity.
    expect(JSON.stringify(opts)).not.toMatch(/surface/);
  });
  it("passes the device's first-touch record as the attribution fallback", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await recordSignupCompleted(person, false, "granted", { record, firstTouch: { utm_campaign: "spring" } });
    expect(record.mock.calls[0][1]).toMatchObject({ firstTouchFallback: { utm_campaign: "spring" } });
    const plain = vi.fn().mockResolvedValue(ok);
    await recordSignupCompleted(person, false, "granted", { record: plain, firstTouch: "not json" as unknown as null });
    expect(plain.mock.calls[0][1]).not.toHaveProperty("firstTouchFallback");
  });
  it("without a yes, nothing is attempted (and so nothing, not even a stale campaign, is read)", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await expect(recordSignupCompleted(person, false, "refused", { record })).resolves.toBe("skipped");
    await expect(recordSignupCompleted(person, false, "none", { record })).resolves.toBe("skipped");
    expect(record).not.toHaveBeenCalled();
  });
  it("writes nothing for a re-submit or a synthetic identity", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await expect(recordSignupCompleted(person, true, "granted", { record })).resolves.toBe("skipped");
    await expect(recordSignupCompleted({ email: "qa.invited@labourmarket.ai" }, false, "granted", { record })).resolves.toBe("skipped");
    expect(record).not.toHaveBeenCalled();
  });
  it("tries a failed write once more, and only once", async () => {
    const record = vi.fn().mockResolvedValueOnce(fail("fetch failed")).mockResolvedValueOnce(ok);
    await expect(recordSignupCompleted(person, false, "granted", { record })).resolves.toBe("recorded");
    expect(record).toHaveBeenCalledTimes(2);
    const always = vi.fn().mockResolvedValue(fail("fetch failed"));
    await expect(recordSignupCompleted(person, false, "granted", { record: always })).resolves.toBe("failed");
    expect(always).toHaveBeenCalledTimes(2);
  });
  it("a timed-out attempt that had not started its write never starts it later (Codex P2 round 12)", async () => {
    // The recorder is still preparing (session, headers) when the time runs out.
    let prepared: () => void = () => undefined;
    const write = vi.fn();
    const preparing = vi.fn().mockImplementation(async (_event: string, opts: { mayStart?: () => boolean }) => {
      await new Promise<void>((done) => {
        prepared = done;
      });
      // Exactly what recordTelemetryEvent does right before the database call.
      if (opts.mayStart && !opts.mayStart()) return fail("not started");
      write();
      return ok;
    });
    await expect(recordSignupCompleted(person, false, "granted", { record: preparing, timeoutMs: 5 })).resolves.toBe("failed");
    prepared();
    await new Promise((r) => setTimeout(r, 0));
    expect(write).not.toHaveBeenCalled();
    expect(preparing).toHaveBeenCalledTimes(1);
    // In time, the gate is open and the write starts.
    const quick = vi.fn().mockImplementation(async (_event: string, opts: { mayStart?: () => boolean }) => {
      expect(opts.mayStart?.()).toBe(true);
      return ok;
    });
    await expect(recordSignupCompleted(person, false, "granted", { record: quick })).resolves.toBe("recorded");
  });
  it("the recorder checks the start gate with nothing awaited before the database call", () => {
    const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
    const gate = actionsSrc.indexOf('if (typeof input.mayStart === "function" && !input.mayStart()) {');
    const call = actionsSrc.indexOf('await rpcAny("record_signup_completed_v1"');
    expect(gate).toBeGreaterThan(0);
    expect(call).toBeGreaterThan(gate);
    expect(actionsSrc.slice(gate, call)).not.toMatch(/await /);
    const funnel = read(join(WEB, "lib", "telemetry", "server-funnel.ts"));
    expect(funnel).toContain("...(opts.mayStart ? { mayStart: opts.mayStart } : {}),");
  });
  it("gives each attempt an explicit timeout (2 s), so onboarding never hangs on telemetry", async () => {
    expect(SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS).toBe(2000);
    const hang = vi.fn().mockImplementation(() => new Promise<RecordPilotEventResult>(() => undefined));
    await expect(recordSignupCompleted(person, false, "granted", { record: hang, timeoutMs: 5 })).resolves.toBe("failed");
    // Codex P2 (2026-12-05): a timed-out first attempt may still commit, so
    // it is NOT tried again in the same request; the repair settles it.
    expect(hang).toHaveBeenCalledTimes(1);
  });
  it("a timeout is never followed by a second attempt in the same request; a late first commit is left to the repair (Codex P2)", async () => {
    let finish: (r: RecordPilotEventResult) => void = () => undefined;
    const slow = vi
      .fn()
      .mockImplementationOnce(() => new Promise<RecordPilotEventResult>((done) => { finish = done; }))
      .mockResolvedValue(ok);
    await expect(recordSignupCompleted(person, false, "granted", { record: slow, timeoutMs: 5 })).resolves.toBe("failed");
    expect(slow).toHaveBeenCalledTimes(1);
    finish(ok); // the first call commits after the action stopped waiting
    await Promise.resolve();
    expect(slow).toHaveBeenCalledTimes(1);
    // A database-side cancel wrote nothing: still tried once more.
    const cancelled = vi
      .fn()
      .mockResolvedValueOnce(fail("pilot_events insert rejected: [57014] canceling statement due to statement timeout"))
      .mockResolvedValueOnce(ok);
    await expect(recordSignupCompleted(person, false, "granted", { record: cancelled })).resolves.toBe("recorded");
    expect(cancelled).toHaveBeenCalledTimes(2);
    // The timed-out outcome stays retryable for the later-visit repair.
    expect(isRetryableSignupCompletedFailure(fail("timeout"))).toBe(true);
    const src = read(join(WEB, "lib", "telemetry", "signup-completed.ts"));
    expect(src).toContain(
      "if (!result.ok && result !== ATTEMPT_TIMED_OUT && isRetryableSignupCompletedFailure(result)) {",
    );
  });
  it("does not retry when the recorder gives a final answer", async () => {
    for (const m of ["signup_completed_refused", "signup_completed_skipped", "signup_completed_not_onboarded"]) {
      expect(isRetryableSignupCompletedFailure(fail(m))).toBe(false);
    }
    const record = vi.fn().mockResolvedValue(fail("signup_completed_refused"));
    await expect(recordSignupCompleted(person, false, "granted", { record })).resolves.toBe("refused");
    expect(record).toHaveBeenCalledTimes(1);
  });
  it("a missing recorder leaves the completion PENDING (failed, retried), never refused (Codex P2)", async () => {
    const missing = vi.fn().mockResolvedValue(
      fail("pilot_events insert rejected: [PGRST202] Could not find the function public.record_signup_completed_v1 in the schema cache"),
    );
    await expect(recordSignupCompleted(person, false, "granted", { record: missing })).resolves.toBe("failed");
    expect(missing).toHaveBeenCalledTimes(2);
  });
  it("never throws, so onboarding cannot fail on telemetry", async () => {
    const record = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(recordSignupCompleted(person, false, "granted", { record })).resolves.toBe("failed");
  });
});

describe("the onboarding action records it once, after the RPC, with the form's consent", () => {
  const actions = read(join(WEB, "lib", "auth", "actions.ts"));
  const wizard = read(join(WEB, "components", "app", "onboarding-wizard.tsx"));
  it("the onboarding RPC runs before ANY analytics step; no telemetry await precedes it (Codex P2, registration-blocking)", () => {
    const fn = actions.slice(actions.indexOf("export async function completeOnboarding"));
    const code = fn.slice(0, fn.indexOf("\n}\n")).replace(/^\s*\/\/.*$/gm, "");
    const rpc = code.indexOf('supabase.rpc("complete_onboarding"');
    const thrown = code.indexOf("throw new Error(`complete_onboarding RPC failed");
    expect(rpc).toBeGreaterThan(0);
    expect(thrown).toBeGreaterThan(rpc);
    // Nothing analytics-related before the onboarding write: no consent or
    // first-touch read, no recorder, no telemetry call.
    const beforeRpc = code.slice(0, rpc);
    expect(beforeRpc).not.toMatch(
      /recordSignupCompleted|parseAnalyticsConsent|parseFirstTouchField|analytics_consent|analytics_first_touch|recordServerFunnelEvent|emitServerFunnelEvent|recordTelemetryEvent|trackFunnel|telemetry/i,
    );
    // NO onboarded_at read before the write (Codex P2, 2026-12-05,
    // registration-blocking): "is THIS request the completion?" is decided
    // in the after() step, from the request's own window around the RPC.
    expect(beforeRpc).not.toContain("onboarded_at");
    expect(beforeRpc).not.toContain("Promise.all(");
    // Every await before the RPC is a non-analytics step (named here).
    const awaitsBefore = [...beforeRpc.matchAll(/await\s+([A-Za-z_.]+)/g)].map((m) => m[1]);
    for (const a of awaitsBefore) expect(a, a).not.toMatch(/signup|analytic|telemetry|funnel/i);
    // After the RPC succeeded: consent read once, the recorder only with a yes.
    const consentAt = code.indexOf('const analyticsConsent = parseAnalyticsConsent(formData.get("analytics_consent"));');
    const gateAt = code.indexOf('if (analyticsConsent === "granted") {');
    const recorded = code.indexOf("await recordSignupCompleted(");
    expect(consentAt).toBeGreaterThan(thrown);
    expect(gateAt).toBeGreaterThan(consentAt);
    expect(recorded).toBeGreaterThan(gateAt);
    // The completion read is inside after(), after the gate, before the recorder.
    const readAt = code.indexOf('.select("onboarded_at")');
    expect(readAt).toBeGreaterThan(code.indexOf("after(async () => {"));
    expect(readAt).toBeGreaterThan(gateAt);
    expect(readAt).toBeLessThan(recorded);
    expect(code).toContain('const firstTouch = parseFirstTouchField(formData.get("analytics_first_touch"));');
    expect(code.match(/\.select\("onboarded_at"\)/g)).toHaveLength(1);
  });
  it("every onboarding write (profile, locale, professions, roles, education, invitation) runs BEFORE the telemetry (Codex P2 round 16)", () => {
    const fn = actions.slice(actions.indexOf("export async function completeOnboarding"));
    const code = fn.slice(0, fn.indexOf("\n}\n")).replace(/^\s*\/\/.*$/gm, "");
    const consentAt = code.indexOf("parseAnalyticsConsent(");
    const recorded = code.indexOf("await recordSignupCompleted(");
    expect(consentAt).toBeGreaterThan(0);
    expect(recorded).toBeGreaterThan(consentAt);
    // The last write of the onboarding comes before the first analytics step.
    const writes = [
      // Writes only: the completion READ in after() is not one.
      /\.from\("profiles"\)(?!\s*\.select\("onboarded_at"\))/g,
      /\.update\(\{ locale: onboardedLocale \}\)/g,
      /\.update\(\{ active_role: primary \}\)/g,
      /supabase\.rpc\("(complete_onboarding|add_role)"/g,
      /\.from\("(worker_professions|worker_education|workers)"\)/g,
      /acceptInvitedInvitation\(/g,
    ];
    for (const re of writes) {
      const hits = [...code.matchAll(re)].map((m) => m.index ?? -1);
      expect(hits.length, String(re)).toBeGreaterThan(0);
      for (const at of hits) expect(at, String(re)).toBeLessThan(consentAt);
    }
    // After the telemetry only the cache revalidation and the redirect remain.
    expect(code.slice(recorded)).not.toMatch(/\.from\(|supabase\.rpc\(|acceptInvitedInvitation\(/);
    // And the recorder never locks the profile row (an advisory lock instead).
    const sqlCode = read(MIGRATION).replace(/--[^\n]*/g, "");
    expect(sqlCode).not.toMatch(/from public\.profiles[^;]*for (no key )?(update|share)/i);
  });
  it("without consent the action awaits no analytics step at all, and with it the wait is bounded", async () => {
    // No yes: the recorder is never reached (behaviour of the gate's callee).
    const record = vi.fn().mockResolvedValue(ok);
    for (const c of ["refused", "none"] as const) {
      await expect(recordSignupCompleted(person, null, c, { record })).resolves.toBe("skipped");
    }
    expect(record).not.toHaveBeenCalled();
    // A yes with a recorder that never answers: back within the attempt timeout.
    vi.useFakeTimers();
    try {
      const hang = vi.fn(() => new Promise<RecordPilotEventResult>(() => undefined));
      const p = recordSignupCompleted(person, null, "granted", { record: hang, timeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(60);
      await expect(p).resolves.toBe("failed");
      expect(hang).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("both attempts together stay inside the total budget (Codex P2)", async () => {
    let clock = 0;
    const slowFail = vi.fn(async () => {
      clock += 2500; // the first failure took 2.5 s of a 3 s budget
      return fail("pilot_events insert rejected: fetch failed");
    });
    await expect(
      recordSignupCompleted(person, null, "granted", { record: slowFail, totalBudgetMs: 3000, now: () => clock }),
    ).resolves.toBe("failed");
    // A second attempt was allowed, but only with what was left (500 ms).
    expect(slowFail).toHaveBeenCalledTimes(2);
    let clock2 = 0;
    const spent = vi.fn(async () => {
      clock2 += 3000; // nothing left
      return fail("pilot_events insert rejected: fetch failed");
    });
    await expect(
      recordSignupCompleted(person, null, "granted", { record: spent, totalBudgetMs: 3000, now: () => clock2 }),
    ).resolves.toBe("failed");
    expect(spent).toHaveBeenCalledTimes(1);
    expect(SIGNUP_RECORD_TOTAL_BUDGET_MS).toBeLessThanOrEqual(2 * SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS);
  });
  it("the submitted consent is used by ONE call inside the request: at most two attempts, nothing after it (Codex P2)", () => {
    const code = actions.replace(/^\s*\/\/.*$/gm, "");
    // One read of the form's consent, one recorder call: no loop, no queue,
    // no later retry with the submit-time value.
    expect(code.match(/formData\.get\("analytics_consent"\)/g)).toHaveLength(1);
    expect(code.match(/recordSignupCompleted\(/g)).toHaveLength(1);
    expect(actions).toMatch(/CONSENT IS THE CHOICE AT SUBMIT \(Codex P2, 2026-12-05\)/);
    // The recorder itself: the second attempt only after a retryable failure
    // of the first, and nothing else (pinned by behaviour above).
    const signup = read(join(WEB, "lib", "telemetry", "signup-completed.ts"));
    const body = signup.slice(signup.indexOf("export async function recordSignupCompleted"));
    expect(body.slice(0, body.indexOf("\n}\n")).match(/await attempt\(/g)).toHaveLength(2);
    // The wizard does no signup_completed work after the action.
    const after = wizard.slice(wizard.indexOf("submit: completeOnboarding,"));
    expect(after.slice(0, after.indexOf('console.error("[onboarding] completeOnboarding failed:"'))).not.toMatch(
      /recordSignupCompleted|repairSignupCompleted|markSignupRepairPending\(|analytics_consent/,
    );
  });
  it("the wizard sends the device's analytics choice, and its first-touch only after a yes, read at the submit (Codex P2)", () => {
    // The wizard hands the reads to submitOnboardingWithSignupConsent, which
    // calls them after every await (behaviour test below); it never builds the
    // consent fields itself, before an await.
    expect(wizard).toContain("await submitOnboardingWithSignupConsent(form, {");
    expect(wizard).toContain('readChoice: () => readAnalyticsConsent()?.choice ?? "none",');
    expect(wizard).toContain("readFirstTouch: () => getStoredFirstTouchRecord(),");
    expect(wizard).toContain("markPending: markSignupRepairPending,");
    expect(wizard).toContain("submit: completeOnboarding,");
    expect(wizard).not.toMatch(/form\.set\("analytics_(consent|first_touch)"/);
    expect(wizard).not.toContain("await completeOnboarding(form);");
  });
  it("no browser path emits signup_completed any more", () => {
    for (const rel of [
      "components/app/session-telemetry.tsx",
      "components/app/signup-form.tsx",
      "components/app/google-button.tsx",
      "components/app/login-form.tsx",
      "lib/telemetry/task.ts",
      "app/[locale]/auth/callback/route.ts",
      "app/[locale]/onboarding/page.tsx",
    ]) {
      expect(read(join(WEB, rel)), rel).not.toMatch(/FUNNEL_EVENTS\.signupCompleted|markSignupPending|consumeSignupPending/);
    }
  });
});

describe("the later-visit repair (a lost row, or consent given after onboarding)", () => {
  const repair = read(join(WEB, "lib", "telemetry", "signup-completed-actions.ts"));
  const beacon = read(join(WEB, "components", "app", "session-telemetry.tsx"));
  it("reuses recordSignupCompleted, refuses without a yes before any read, and holds the window", () => {
    // Not a Server Action (Codex P2, round 15): reached only through its
    // route handler, so it never occupies the Server Action queue.
    expect(repair).not.toMatch(/^\s*["']use server["']/m);
    expect(repair).toContain('import "server-only";');
    const noYes = repair.indexOf('if (consent !== "granted") return { result: "done", account: null };');
    expect(noYes).toBeGreaterThan(0);
    expect(repair.indexOf("createClient()")).toBeGreaterThan(noYes);
    expect(repair).toContain("isWithinSignupRecordWindow(onboardedAt)");
    expect(repair).toMatch(
      /const accountCreatedAt = typeof user\.created_at === "string" \? user\.created_at : null;\s+const firstTouch = firstTouchWithinSignupWindow\(firstTouchCapturedAtValue, accountCreatedAt, onboardedAt\)\s+\? parseFirstTouchField\(firstTouchValue\)\s+: null;/,
    );
    expect(repair).toMatch(
      /recordSignupCompleted\(user, false, consent, \{\s+firstTouch,\s+firstTouchCapturedAt: firstTouch \? \(firstTouchCapturedAtValue as string\) : null,\s+repaired: true,\s+\}\)/,
    );
    expect(repair).not.toMatch(/\.from\("pilot_events"\)/);
  });
  const marker = read(join(WEB, "lib", "telemetry", "signup-repair-marker.ts"));
  const onboardingAction = read(join(WEB, "lib", "auth", "actions.ts"));
  it("is asked only after an explicit yes, once per ACCOUNT on a device (Codex P2)", () => {
    // The beacon asks only after a yes (mount and the consent listeners);
    // the repair itself checks consent again right before the call.
    expect(beacon).toContain("if (!hasAnalyticsConsent()) return;");
    expect(beacon).toContain("const { firstTouch, capturedAt } = getSignupRepairFirstTouch();");
    expect(beacon).toContain('return askSignupRepairOverHttp({ consent: "granted", firstTouch, capturedAt });');
    expect(beacon).not.toMatch(/repairSignupCompleted|signup-completed-actions/);
    expect(beacon).not.toMatch(/getFirstTouchAttribution\(\)/);
    expect(beacon).toContain("consent: hasAnalyticsConsent,");
    const fnA = marker.slice(marker.indexOf("export async function repairSignupOncePerAccount"));
    const yes = fnA.indexOf("if (!steps.consent()) return;");
    expect(yes).toBeGreaterThan(0);
    expect(fnA.indexOf("answer = await steps.ask();")).toBeGreaterThan(yes);
    // The marker is per account (hashed id, never the id itself) and an
    // analytics item: purged with the rest on a refusal.
    expect(marker).toContain('export const SIGNUP_REPAIR_KEY_PREFIX = "lm.funnel.signup_repair.";');
    expect(marker).toMatch(/crypto\.subtle\.digest\(\s*"SHA-256"/);
    expect(marker).toContain("return `${SIGNUP_REPAIR_KEY_PREFIX}${hex}`;");
    expect(beacon).not.toMatch(/setItem\("lm\.funnel\.signup_repair"/);
    expect(beacon).toContain('from "@/lib/telemetry/signup-repair-marker"');
  });
  it("writes the SETTLED marker only if consent still holds when the answer arrives (Codex P2)", () => {
    const fn = marker.slice(marker.indexOf("export async function repairSignupOncePerAccount"));
    const answer = fn.indexOf("answer = await steps.ask();");
    const recheck = fn.indexOf("if (!steps.consent()) return;", answer);
    const pending = fn.indexOf("storage?.setItem(pending, SIGNUP_REPAIR_PENDING);");
    const notDone = fn.indexOf('if (answer?.result !== "done") return;');
    const write = fn.indexOf("storage?.setItem(settled, SIGNUP_REPAIR_SETTLED);");
    expect(answer).toBeGreaterThan(0);
    expect(recheck).toBeGreaterThan(answer);
    expect(pending).toBeGreaterThan(recheck);
    expect(notDone).toBeGreaterThan(recheck);
    expect(write).toBeGreaterThan(notDone);
  });
  it("only a SETTLED marker stops the repair; a pending or absent one asks (Codex P1)", () => {
    expect(isSignupRepairSettled("1")).toBe(true);
    for (const v of [SIGNUP_REPAIR_PENDING, null, undefined, "", "0", "done"]) expect(isSignupRepairSettled(v)).toBe(false);
    expect(marker).toContain("if (key && isSignupRepairSettled(storage?.getItem(key))) return;");
    expect(marker).not.toMatch(/if \(key && storage\?\.getItem\(key\)\) return;/);
  });
  it("the wizard marks the repair PENDING before it submits with a yes; the action keeps the outcome (Codex P1)", () => {
    const fn = marker.slice(marker.indexOf("export async function submitOnboardingWithSignupConsent"));
    const pending = fn.indexOf("await waitAtMost(steps.markPending, steps.markPendingWaitMs ?? SIGNUP_REPAIR_PENDING_WAIT_MS);");
    expect(pending).toBeGreaterThan(0);
    expect(pending).toBeLessThan(fn.indexOf("await steps.submit(form);"));
    // Consent re-checked AFTER the key lookup, right before the write (Codex P3).
    const mark = marker.slice(marker.indexOf("export async function markSignupRepairPending"));
    const lookup = mark.indexOf("await (deps.readKey ?? signupRepairKey)()");
    const recheck = mark.indexOf("if (!consent()) return;", lookup);
    expect(lookup).toBeGreaterThan(0);
    expect(recheck).toBeGreaterThan(lookup);
    expect(recheck).toBeLessThan(mark.indexOf("writeSignupRepairMarker(key, SIGNUP_REPAIR_PENDING);"));
    expect(onboardingAction).toContain("const signupOutcome = await recordSignupCompleted(");
    expect(onboardingAction).toMatch(/if \(signupOutcome === "failed"\) \{\s+console\.warn\(/);
  });
  it("consent given AFTER mount (this page or another tab) runs the repair too (Codex P1)", () => {
    expect(beacon).toContain("window.addEventListener(ANALYTICS_CONSENT_EVENT, onConsentChange);");
    expect(beacon).toContain('window.addEventListener("storage", onStorage);');
    expect(beacon).toContain("if (e.key === null || e.key === ANALYTICS_CONSENT_KEY) onConsentChange();");
    expect(beacon).toMatch(/const onConsentChange = \(\) => \{\s+if \(hasAnalyticsConsent\(\)\) runSignupRepair\(\);/);
    // Removed on unmount; one repair in flight at a time.
    expect(beacon).toContain("window.removeEventListener(ANALYTICS_CONSENT_EVENT, onConsentChange);");
    expect(beacon).toContain('window.removeEventListener("storage", onStorage);');
    expect(beacon).toMatch(/if \(signupRepairInFlight\) return;/);
  });
});

describe("the signup monitor never compares a consent-gated completion count (Codex P2 round 16)", () => {
  it("registration_started is sent only by the consent-gated client pipe; signup_completed only on a yes", () => {
    const task = read(join(WEB, "lib", "telemetry", "task.ts"));
    expect(task).toMatch(/function fire\([\s\S]*?if \(!hasAnalyticsConsent\(\)\) return;/);
    for (const rel of ["components/app/signup-form.tsx", "components/app/google-button.tsx"]) {
      expect(read(join(WEB, rel)), rel).toMatch(/trackFunnel\(FUNNEL_EVENTS\.registrationStarted/);
    }
    expect(shouldRecordSignupCompleted(person, false, "none")).toBe(false);
    const monitor = read(join(WEB, "lib", "ops", "product-monitor.ts"));
    // The completion side is the server-side onboarding count, not consent-gated.
    expect(monitor).toContain("onboarding_completed / registration_started");
    expect(monitor).not.toMatch(/metric\(s, "signup_completed_7d"\)/);
  });
});

describe("server funnel: a known refusal never reads the account's campaign", () => {
  const funnel = read(join(WEB, "lib", "telemetry", "server-funnel.ts"));
  const attribution = read(join(WEB, "lib", "telemetry", "analytics-attribution.ts"));
  const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
  it("decides before reading and passes the decision to both campaign sources", () => {
    expect(funnel).toMatch(/const withCampaign = opts\.analyticsConsent === undefined \|\| opts\.analyticsConsent === "granted";/);
    expect(funnel).toContain("const withAccountCampaign = withCampaign && opts.signupRepaired !== true;");
    expect(funnel).toContain("analyticsAttributionMetadata({ campaign: withAccountCampaign })");
    expect(funnel).toContain("omitAccountCampaign: true");
    expect(attribution).toMatch(/opts\.campaign === false \? Promise\.resolve\(\{\}\) : resolveFirstTouchAttribution\(\)/);
    expect(actionsSrc).toMatch(/input\.omitAccountCampaign !== true\s+\? firstTouchFromUserMetadata/);
  });
});

describe("migration 20261208190000 (database half of exactly-once)", () => {
  const sql = read(MIGRATION);
  const code = sql.replace(/--[^\n]*/g, "");
  const recorder = code.slice(
    code.indexOf("create or replace function public.record_signup_completed_v1"),
    code.indexOf("comment on function public.record_signup_completed_v1"),
  );
  const guard = code.slice(
    code.indexOf("create or replace function public.pilot_events_signup_completed_guard"),
    code.indexOf("comment on function public.pilot_events_signup_completed_guard"),
  );
  it("refuses to apply unless PR #4003's onboarded_at write guard exists (Codex P2: apply order)", () => {
    const p = code.indexOf("do $precondition$");
    expect(p).toBeGreaterThan(0);
    const block = code.slice(p, code.indexOf("$precondition$;", p));
    expect(block).toMatch(/t\.tgrelid = 'public\.profiles'::regclass/);
    expect(block).toMatch(/t\.tgname = 'trg_profiles_onboarded_at_keep'/);
    expect(block).toMatch(/t\.tgenabled in \('O', 'A'\)/);
    expect(block).toMatch(/to_regprocedure\('public\.profiles_onboarded_at_keep_v1\(\)'\)/);
    expect(block).toMatch(/raise exception/);
    // Before every change, the md5 guard included.
    expect(p).toBeLessThan(code.indexOf("do $guard$"));
    expect(p).toBeLessThan(code.indexOf("create or replace function"));
    expect(p).toBeLessThan(code.indexOf("update public.pilot_events"));
    expect(sql).toMatch(/THIS MIGRATION REFUSES TO APPLY WITHOUT THAT TRIGGER/);
  });
  it("stops before any change unless the reader it replaces is production's body (md5 guard)", () => {
    const g = code.indexOf("1c73da29de1863deefc64c1677afe098");
    expect(g).toBeGreaterThan(0);
    expect(g).toBeLessThan(code.indexOf("create or replace function public.pilot_event_environment_v1"));
    expect(g).toBeLessThan(code.indexOf("update public.pilot_events"));
  });
  it("keys the unique index on the ACCOUNT alone, any environment (coordinator 2026-12-05, Codex P3 round 13)", () => {
    expect(`server:${SIGNUP_COMPLETED_SOURCE}`).toBe("server:signup");
    expect(sql).toMatch(
      /create unique index if not exists uq_pilot_events_signup_completed_once\s+on public\.pilot_events \(profile_id\)\s+where event_name = 'signup_completed' and session_id = 'server:signup';/,
    );
    // An index of the same name with another shape is replaced first.
    expect(code.indexOf("drop index public.uq_pilot_events_signup_completed_once;")).toBeGreaterThan(0);
    expect(code.indexOf("drop index public.uq_pilot_events_signup_completed_once;")).toBeLessThan(code.indexOf("create unique index"));
    expect(read(REGRESSION)).toContain("FAIL C9: the unique index let a second canonical row of another environment in");
    expect(sql).toMatch(/create or replace function public\.pilot_event_environment_v1\(p_metadata jsonb\)\s+returns text\s+language sql\s+immutable/);
  });
  it("dedupes earlier server rows per account BEFORE the index, non-destructively", () => {
    const dedupe = code.indexOf("set session_id = 'server:signup:dup'");
    expect(dedupe).toBeGreaterThan(0);
    expect(dedupe).toBeLessThan(code.indexOf("create unique index"));
    const stmt = code.slice(code.indexOf("update public.pilot_events"), code.indexOf("create unique index"));
    expect(stmt).toMatch(/where e\.event_name = 'signup_completed'\s+and e\.session_id = 'server:signup'/);
    expect(stmt).toMatch(/partition by p\.profile_id\s+order by p\.created_at asc, p\.id asc/);
    expect(stmt).toMatch(/where d\.rn > 1/);
    expect(code).not.toMatch(/\bdelete\s+from\b/i);
  });
  it("refuses EVERY insert of the event that is not the recorder's (Codex P2: no client row is canonical)", () => {
    expect(guard).toMatch(/security invoker/);
    expect(guard).toMatch(/current_user in \('anon', 'authenticated'\)/);
    expect(guard).toMatch(/current_setting\('lm\.signup_completed_recorder', true\), ''\) <> 'on'/);
    // The recorder dates the row; the guard keeps it inside [now() - 30 days, now()].
    expect(guard).toMatch(/new\.created_at := least\(greatest\(coalesce\(new\.created_at, now\(\)\), now\(\) - interval '30 days'\), now\(\)\);/);
    expect(guard).not.toMatch(/\bfrom\b/i);
    expect(sql).toMatch(/when \(new\.event_name = 'signup_completed'\)/);
  });
  it("the recorder: consent first, own account only, server time, once, bounded attribution", () => {
    expect(recorder).toMatch(/security definer\s+set search_path = public, pg_temp/);
    expect(recorder).toMatch(/v_uid\s+uuid := auth\.uid\(\);/);
    expect(recorder).not.toMatch(/p_profile_id/);
    const consent = recorder.indexOf("if p_consent is distinct from 'granted' then");
    expect(consent).toBeGreaterThan(0);
    expect(consent).toBeLessThan(recorder.indexOf("from public.profiles"));
    expect(recorder).toMatch(/v_onboarded_at < now\(\) - interval '30 days'/);
    expect(code).not.toMatch(/interval '7 days'\), now\(\)\)|v_onboarded_at < now\(\) - interval '7 days'/);
    // Dated at the completion, also for the later-visit repair (Codex P2).
    expect(recorder).toMatch(/\(v_uid, least\(v_onboarded_at, now\(\)\), 'server:signup',/);
    expect(recorder).toMatch(/exception when unique_violation then/);
    expect(recorder).toMatch(/length\(p_attribution ->> v_key\) between 1 and 120/);
    // The browser's record is read only when the caller's metadata has no campaign.
    // On a repair only with a capture time inside the registration window (Codex P2 round 21).
    expect(recorder).toMatch(/if not \(v_caller \?\| v_real_campaign_keys\) and jsonb_typeof\(p_attribution\) = 'object'\s+and \(not v_campaign_repair or v_captured_ok\) then/);
    // A canonical row WITH any campaign (account or first_touch) is never
    // changed; only one without a campaign is filled (Codex P2, round 17).
    expect(recorder).toMatch(/and not \(e\.metadata \?\| v_real_campaign_keys\);/);
    expect(recorder).toMatch(/if v_campaign_src is not null\s+and not \(v_row_meta \?\| v_real_campaign_keys\) then/);
    expect(recorder).not.toMatch(/campaign_source' is distinct from 'account'/);
    expect(recorder).toMatch(/v_provider in \('email', 'google', 'linkedin_oidc', 'facebook'\)/);
    expect(recorder).not.toMatch(/\bexecute\s+(format|'|\w+\s*;)/i);
  });
  it("skips a pre-cutover onboarding ONLY when it has a countable legacy row; one without is recorded (Codex P2 round 9, P1 round 10)", () => {
    expect(recorder).toMatch(
      /select c\.cutover_at into v_cutover_at from public\.signup_completed_cutover c;\s+if v_cutover_at is null then\s+return 'skipped';\s+end if;/,
    );
    expect(recorder).not.toContain("if v_cutover_at is null or v_onboarded_at < v_cutover_at then");
    const skip = recorder.indexOf("if v_onboarded_at < v_cutover_at");
    expect(skip).toBeGreaterThan(0);
    const stmt = recorder.slice(skip, recorder.indexOf("end if;", skip));
    // The legacy row the readers count: not canonical, same environment.
    expect(stmt).toMatch(/and l\.event_name = 'signup_completed'\s+and l\.session_id not like 'server:signup%'\s+and public\.pilot_event_environment_v1\(l\.metadata\) = v_env\)/);
    expect(stmt).toMatch(/return 'skipped';/);
    // After the window check and the environment decision, before any write.
    expect(skip).toBeGreaterThan(recorder.indexOf("v_onboarded_at < now() - interval '30 days'"));
    expect(skip).toBeGreaterThan(recorder.indexOf("v_env := public.pilot_event_environment_v1(v_meta);"));
    expect(skip).toBeLessThan(recorder.indexOf("for v_round in 1 .. 2 loop"));
    const reg = read(REGRESSION);
    expect(reg).toMatch(/C29\. PRE-CUTOVER ONBOARDING/);
    expect(reg).toMatch(/C29b\. PRE-CUTOVER ONBOARDING WITHOUT A LEGACY ROW/);
    expect(reg).toContain("update public.signup_completed_cutover set cutover_at = now() - interval '25 days';");
  });
  it("bounds the deploy-gap exception to 2 hours before the cutover (Codex P2 rounds 12, 13)", () => {
    const legacy = recorder.indexOf("if v_onboarded_at < v_cutover_at\n");
    const gap = recorder.indexOf("if v_onboarded_at < v_cutover_at - interval '2 hours' then\n    return 'skipped';\n  end if;");
    expect(legacy).toBeGreaterThan(0);
    expect(gap).toBeGreaterThan(legacy);
    expect(gap).toBeLessThan(recorder.indexOf("for v_round in 1 .. 2 loop"));
    expect(recorder).not.toContain("interval '1 day'");
    expect(sql).toMatch(/MUST be applied within 2 hours after the app deploy is healthy/);
    expect(read(REGRESSION)).toMatch(/C29c\. THE GAP WINDOW/);
  });
  it("the account lock is an advisory lock with its own lock_timeout, never a profiles row lock (Codex P2 round 16)", () => {
    expect(recorder).toContain("perform pg_advisory_xact_lock(20261204, hashtext(v_uid::text));");
    expect(recorder).not.toMatch(/for no key update|for update|for share/i);
    // The wait is bounded inside the database: a stalled holder makes the
    // call fail (retryable, the later-visit repair), never hang.
    const header = recorder.slice(0, recorder.indexOf("declare"));
    expect(header).toMatch(/set lock_timeout = '2s'/);
    // statement_timeout cannot be set from inside the call (it is armed when
    // the calling statement starts), so it is not pretended here.
    expect(recorder).not.toMatch(/statement_timeout/);
    // Proven in two real sessions (race phase 3, CI and scratch).
    expect(read(RACE_B)).toContain("PASS R4 a stalled recorder never blocks a profiles UPDATE");
    expect(read(RACE_B)).toContain("PASS R4 a second recorder call gives up after its lock_timeout");
    expect(read(RACE_A)).toContain("FAIL R4: session B never finished its checks against the stalled recorder");
  });
  it("one canonical row per account in ANY environment, checked under the account lock (Codex P2 round 12)", () => {
    const lock = recorder.indexOf("perform pg_advisory_xact_lock(20261204, hashtext(v_uid::text));");
    const cross = recorder.indexOf("and public.pilot_event_environment_v1(x.metadata) <> v_env) then\n    return 'exists';");
    expect(lock).toBeGreaterThan(0);
    expect(cross).toBeGreaterThan(lock);
    // Before any write or fill; after every skip rule.
    expect(cross).toBeLessThan(recorder.indexOf("for v_round in 1 .. 2 loop"));
    expect(lock).toBeGreaterThan(recorder.indexOf("if v_onboarded_at < v_cutover_at - interval '2 hours' then"));
    expect(lock).toBeGreaterThan(recorder.indexOf("if v_repaired and v_env_word <> 'production' then"));
    const reg = read(REGRESSION);
    expect(reg).toContain("FAIL C15: a production repair after a preview row answered %");
    expect(reg).toContain("FAIL C15: preview after a production row answered %");
  });
  it("the environment is the REQUEST's; no stored pilot_events row is read as evidence (coordinator 2026-12-05)", () => {
    expect(recorder).not.toMatch(/v_evidence_env/);
    expect(recorder).not.toMatch(/'(registration_started|onboarding_started|onboarding_completed)'/);
    // The only pilot_events reads: the legacy-row check, the canonical row lookups.
    expect(recorder.match(/from public\.pilot_events\b/g)?.length).toBe(3);
    expect(read(REGRESSION)).toMatch(/C31\. STORED ROWS ARE NOT EVIDENCE OF THE ENVIRONMENT/);
  });
  it("a later-visit repair writes only from a production request (coordinator 2026-12-05)", () => {
    const at = recorder.indexOf("if v_repaired and v_env_word <> 'production' then\n    return 'skipped';\n  end if;");
    expect(at).toBeGreaterThan(recorder.indexOf("v_env_word := case"));
    // Before any write, any fill and any lock.
    expect(at).toBeLessThan(recorder.indexOf("perform pg_advisory_xact_lock("));
    expect(at).toBeLessThan(recorder.indexOf("update public.pilot_events"));
    expect(at).toBeLessThan(recorder.indexOf("insert into public.pilot_events"));
    const reg = read(REGRESSION);
    expect(reg).toContain("FAIL C15: a preview repair answered %");
    expect(reg).toMatch(/C33\. THE REPAIR IS PRODUCTION-ONLY/);
    expect(read(RACE_B)).toContain("FAIL R3: % canonical rows (want 1)");
  });
  it("the byte cap is measured on the FINAL metadata, server fields and recorder mark included (Codex P3 round 11)", () => {
    const cap = recorder.indexOf("if octet_length((v_meta || jsonb_build_object('recorder', 'v1'))::text) > 2048 then");
    expect(cap).toBeGreaterThan(0);
    // After every server field, before the insert.
    expect(cap).toBeGreaterThan(recorder.indexOf("jsonb_build_object('deploy_env', v_env_word)"));
    expect(cap).toBeGreaterThan(recorder.indexOf("v_meta := v_meta || jsonb_build_object('surface', v_provider);"));
    expect(cap).toBeGreaterThan(recorder.indexOf("v_meta := v_meta || jsonb_build_object('repaired', true);"));
    expect(cap).toBeLessThan(recorder.indexOf("for v_round in 1 .. 2 loop"));
    // Campaign first, then only the server fields.
    expect(recorder).toMatch(/> 2048 then\s+v_meta := v_meta - v_campaign_keys - 'campaign_source';\s+end if;/);
    expect(recorder).toMatch(/> 2048 then\s+select coalesce\(jsonb_object_agg\(k, v_meta -> k\), '\{\}'::jsonb\) into v_meta\s+from unnest\(v_server_keys\) as k/);
    expect(recorder).toContain("v_server_keys  constant text[] := array['deploy_env', 'preview_host', 'surface', 'repaired'];");
    // No early cap that would let the server fields push the row over.
    expect(recorder).not.toMatch(/octet_length\(v_meta::text\) > 2048/);
    expect(read(REGRESSION)).toMatch(/C35\. THE FINAL BYTE CAP/);
  });
  it("a later-visit repair row is marked and stores no locale or build (Codex P3 round 11)", () => {
    expect(recorder).toContain("v_repaired := coalesce((p_metadata -> 'repaired') = 'true'::jsonb, false);");
    expect(recorder).toContain(
      "case when v_repaired then 'unknown' else left(coalesce(nullif(p_locale, ''), 'unknown'), 16) end,",
    );
    expect(recorder).toContain("case when v_repaired then null else left(nullif(p_app_version, ''), 64) end);");
    const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
    expect(actionsSrc).toContain("p_locale: repaired ? null : locale,");
    expect(actionsSrc).toContain("p_app_version: repaired ? null : stampedAppVersion || appVersion,");
    expect(actionsSrc).toMatch(/p_metadata: repaired\s+\? \{ \.\.\.signupMetadata, repaired: true \}\s+:/);
    expect(read(REGRESSION)).toMatch(/C34\. A LATER-VISIT REPAIR ROW/);
  });
  it("a campaign fill never takes the row's metadata over 2048 bytes (Codex P3 round 10)", () => {
    expect(recorder).toMatch(
      /where e\.id = v_row_id[\s\S]{0,300}and octet_length\(\(\(e\.metadata - v_campaign_keys - 'campaign_source'\) \|\| v_campaign\)::text\) <= 2048/,
    );
    expect(read(REGRESSION)).toMatch(/C32\. CAMPAIGN FILL BYTE CAP/);
  });
  it("the rollback refuses a drifted ops_product_metrics_v1 (md5 guard, Codex P2 round 10)", () => {
    const body = read(ROLLBACK).replace(/^\s*--.*$/gm, "");
    const g = body.indexOf("do $rb_guard$");
    expect(g).toBeGreaterThan(0);
    const block = body.slice(g, body.indexOf("$rb_guard$;", g));
    expect(block).toContain("'cddffee16871f6bcdd2f3bf789f9f3ed'");
    expect(block).toMatch(/raise exception/);
    // Before anything changes (after the lock).
    expect(g).toBeLessThan(body.indexOf("do $keep_recorder_rows$"));
    expect(g).toBeLessThan(body.indexOf("drop trigger if exists trg_pilot_events_signup_completed"));
    expect(g).toBeLessThan(body.indexOf("create or replace function public.ops_product_metrics_v1"));
  });
  it("the ACCOUNT's stored campaign wins over the caller's; a caller campaign is replaced by it later (Codex P5)", () => {
    // Read from the account record by the recorder itself, never from the caller.
    expect(recorder).toMatch(/else\s+select u\.raw_user_meta_data into v_user_meta from auth\.users u where u\.id = v_uid;/);
    // Bounded like lib/telemetry/first-touch-user-metadata.ts: 120 characters
    // AND 240 bytes (capCampaignValue), cut on a character boundary, trimmed
    // (Codex P3, 2026-12-05; SQL C38).
    expect(recorder).toContain(
      "v_txt := left(btrim(regexp_replace(v_user_meta ->> v_key, '[[:cntrl:]<>]', '', 'g')), 120);",
    );
    expect(recorder).toMatch(/while octet_length\(v_txt\) > 240 loop\s+v_txt := left\(v_txt, -1\);\s+end loop;\s+v_val := to_jsonb\(btrim\(v_txt\)\);/);
    expect(read(join(WEB, "lib", "telemetry", "first-touch-user-metadata.ts"))).toContain("export const CAMPAIGN_VALUE_MAX_BYTES = 240;");
    expect(read(REGRESSION)).toContain("PASS C38");
    expect(recorder).toMatch(
      /if v_acct \?\| v_real_campaign_keys then\s+v_campaign := v_acct;\s+v_campaign_src := 'account';\s+elsif v_caller \?\| v_real_campaign_keys then\s+v_campaign := v_caller;\s+v_campaign_src := 'first_touch';/,
    );
    // The caller's campaign keys never ride in the metadata on their own.
    expect(recorder).toContain("v_meta := v_meta - v_campaign_keys;");
    expect(recorder).toContain("v_campaign := v_campaign || jsonb_build_object('campaign_source', v_campaign_src);");
    const reg = read(REGRESSION);
    expect(reg).toMatch(/C14\. The ACCOUNT's stored campaign wins/);
    expect(reg).toMatch(/C30\. A CALLER campaign on the canonical row is NEVER REPLACED/);
    expect(reg).toContain("PASS C39");
    // Same six keys as the app's account read-back.
    const keys = /v_campaign_keys constant text\[\] :=\s+array\[([^\]]*)\]/.exec(recorder);
    expect([...keys![1]!.matchAll(/'([a-z_]+)'/g)].map((k) => k[1])).toEqual([
      "utm_source", "utm_medium", "utm_campaign", "utm_content", "referrer_host", "landing_path",
    ]);
  });
  it("a legacy browser row (arrival) never answers 'exists' (Codex P2: only the canonical row does)", () => {
    const lookups = recorder.match(/from public\.pilot_events e[\s\S]*?;/g) ?? [];
    expect(lookups.length).toBeGreaterThan(0);
    for (const l of lookups) expect(l).toMatch(/e\.session_id = 'server:signup'/);
  });
  it("rebuilds the caller's metadata from the app's own allowlist (Codex P2: a direct RPC caller)", () => {
    const m = /v_allowed_keys constant text\[\] := array\[([\s\S]*?)\];/.exec(recorder);
    expect(m).not.toBeNull();
    const sqlKeys = [...m![1]!.matchAll(/'([a-z_]+)'/g)].map((k) => k[1]).sort();
    const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
    const block = actionsSrc.slice(
      actionsSrc.indexOf("const ALLOWED_METADATA_KEYS = new Set<string>(["),
      actionsSrc.indexOf("]);", actionsSrc.indexOf("const ALLOWED_METADATA_KEYS = new Set<string>([")),
    );
    const appKeys = [...block.matchAll(/^\s*"([a-z_]+)",/gm)].map((k) => k[1]);
    // The server decides these three itself, and the organization keys are
    // never taken from a caller (Codex P2); every other app key is the SQL list.
    const decided = ["surface", "preview_host", "deploy_env"];
    expect([...SIGNUP_COMPLETED_DROPPED_KEYS].sort()).toEqual([
      "billing_subject", "need_country", "need_profession", "org_role", "organization_id", "utm_term",
    ]);
    expect(sqlKeys).toEqual(
      appKeys.filter((k) => !decided.includes(k!) && !SIGNUP_COMPLETED_DROPPED_KEYS.includes(k!)).sort(),
    );
    for (const k of SIGNUP_COMPLETED_DROPPED_KEYS) expect(recorder).not.toContain(`'${k}'`);
    expect(recorder).toMatch(/left\(v_val #>> '\{\}', 200\)/);
    expect(recorder).toMatch(/jsonb_typeof\(v_val\) in \('number', 'boolean'\)/);
    expect(recorder).toMatch(/in \('deterministic', 'goal', 'llm'\)/);
    expect(recorder).toMatch(/octet_length\(\(v_meta \|\| jsonb_build_object\('recorder', 'v1'\)\)::text\) > 2048/);
    // The caller's metadata is never stored as sent.
    expect(recorder).not.toMatch(/v_meta := case when jsonb_typeof\(p_metadata\)/);
  });
  it("environment is one-way: a server-only setting, else only a non-production caller marker", () => {
    expect(recorder).toMatch(/v_server_env\s+text := nullif\(current_setting\('lm\.deploy_env', true\), ''\);/);
    expect(recorder).toMatch(/p_metadata ->> 'deploy_env' in \('preview', 'local'\)/);
    expect(recorder).not.toMatch(/p_metadata ->> 'deploy_env' in \([^)]*'production'/);
    expect(recorder).toMatch(/jsonb_build_object\('deploy_env', v_env_word\)/);
    expect(sql).toMatch(/CONSENT\. `p_consent` is the person's own statement about their own row/);
  });
  it("grants: recorder to authenticated only; guard and helper to no client role", () => {
    for (const role of ["public", "anon"]) {
      expect(sql).toContain(
        `revoke all on function public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb) from ${role};`,
      );
    }
    expect(sql).toContain(
      "grant execute on function public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb) to authenticated;",
    );
    for (const role of ["public", "anon", "authenticated"]) {
      expect(sql).toContain(`revoke all on function public.pilot_events_signup_completed_guard() from ${role};`);
      expect(sql).toContain(`revoke all on function public.pilot_event_environment_v1(jsonb) from ${role};`);
    }
    expect(code).not.toMatch(/\b(create|alter|drop)\s+policy\b/i);
    expect(code).not.toMatch(/\bon\s+(table\s+)?public\.pilot_events\s+(to|from)\b/i);
  });
  it("the SQL reader counts ONBOARDED ACCOUNTS: the canonical row first, else a legacy row of a pre-cutover onboarding; synthetic excluded (Codex P1/P2)", () => {
    expect(code).toContain(
      "'signup_completed_7d',     (select count(*) from (select sc.profile_id, coalesce(min(sc.created_at) filter (where sc.session_id = 'server:signup'), min(op.onboarded_at) filter (where sc.session_id not like 'server:signup%' and op.onboarded_at < (select co.cutover_at from public.signup_completed_cutover co))) as first_at from public.pilot_events sc join public.profiles op on op.id = sc.profile_id and op.onboarded_at is not null where sc.event_name = 'signup_completed' and public.pilot_event_environment_v1(sc.metadata) = 'production' and not exists (select 1 from auth.users su where su.id = sc.profile_id and public.is_synthetic_qa_account_v1(su.email, su.raw_app_meta_data)) group by sc.profile_id) sc1 where sc1.first_at > now() - interval '7 days'),",
    );
    expect(code).not.toMatch(/count\(\*\) from events where event_name = 'signup_completed'/);
  });
  it("declares the dependency on #4003 (onboarded_at server-controlled) and the apply order", () => {
    expect(sql).toMatch(/PR #4003's migration 20261204130000 first/);
  });
  it("rollout order: the APP deploys first, then the migration; the gap stays pending for the repair (Codex P2)", () => {
    expect(sql).toMatch(/2\. THE APP DEPLOY FIRST \(merge of this PR, deploy-vps\), THEN\s+--\s+3\. this migration, WITHIN 2 HOURS AFTER THE APP DEPLOY IS HEALTHY/);
    expect(sql).toMatch(/PGRST202 \/ 42883/);
    expect(sql).toMatch(/this migration, WITHIN 2 HOURS AFTER THE APP DEPLOY IS HEALTHY\s+--\s+\(minutes is the plan\)/);
    expect(sql).toMatch(/RESIDUALS \(inherent, stated\)/);
    expect(read(join(WEB, "lib", "telemetry", "signup-completed.ts"))).toMatch(/ROLLOUT \(Codex P2\)\. The app deploys FIRST/);
  });
  it("synthetic QA accounts: the SQL rule IS the app's isSyntheticViewer, used by the recorder and the reader (Codex P2)", () => {
    const fn = code.slice(
      code.indexOf("create or replace function public.is_synthetic_qa_account_v1"),
      code.indexOf("comment on function public.is_synthetic_qa_account_v1"),
    );
    expect(fn).toMatch(/immutable/);
    expect(fn).toContain("coalesce(p_app_metadata -> 'qa_synthetic' = 'true'::jsonb, false)");
    const m = /coalesce\(p_email, ''\) ~\* '([^']+)'/.exec(fn);
    expect(m).not.toBeNull();
    // The SQL pattern, run as the app's case-insensitive regex, agrees with
    // isSyntheticViewer on every address (and the marker) below.
    const sqlRule = (email: string, meta: Record<string, unknown>) =>
      meta.qa_synthetic === true || new RegExp(m![1]!, "i").test(email);
    const fixture = read(join(WEB, "lib", "qa", "synthetic-fixture.ts"));
    expect(fixture).toContain(`/${m![1]}/i.test(user.email ?? "")`);
    // The dots are literal (Codex P3): exactly ^qa\.[^@]*@labourmarket\.ai$.
    expect(m![1]).toBe("^qa\\.[^@]*@labourmarket\\.ai$");
    for (const [email, meta, synthetic] of [
      ["qa.walk@labourmarket.ai", {}, true],
      ["QA.Invited@LabourMarket.ai", {}, true],
      ["qa.@labourmarket.ai", {}, true],
      ["qa-x@labourmarket.ai", {}, false],
      ["qatar@labourmarket.ai", {}, false],
      ["qa.walk@labourmarketxai", {}, false],
      ["worker.qa@labourmarket.ai", {}, false],
      ["qa.walk@labourmarket.ai.evil.test", {}, false],
      ["someone@example.test", { qa_synthetic: true }, true],
      ["someone@example.test", { qa_synthetic: "true" }, false],
      ["someone@example.test", {}, false],
    ] as const) {
      expect(sqlRule(email, meta)).toBe(isSyntheticViewer({ email, app_metadata: meta }));
      expect(isSyntheticViewer({ email, app_metadata: meta })).toBe(synthetic);
    }
    for (const role of ["public", "anon", "authenticated"]) {
      expect(sql).toContain(`revoke all on function public.is_synthetic_qa_account_v1(text, jsonb) from ${role};`);
    }
    // The recorder skips before any read of the profile; the reader excludes.
    const skip = recorder.indexOf("public.is_synthetic_qa_account_v1(u.email, u.raw_app_meta_data)");
    expect(skip).toBeGreaterThan(recorder.indexOf("if v_uid is null then"));
    expect(skip).toBeLessThan(recorder.indexOf("from public.profiles"));
    expect(recorder.slice(skip, skip + 120)).toMatch(/return 'skipped';/);
  });
  it("relabels every 'server:signup' row the recorder did not write untrusted, on every apply (Codex P1/P2)", () => {
    const at = code.indexOf("set session_id = 'server:signup:untrusted'");
    const stmt = code.slice(code.lastIndexOf("update public.pilot_events", at), code.indexOf(";", at + 100) + 1);
    // ONLY the ids the cutover row lists keep a row canonical: no mark, no
    // date, nothing a client could write (Codex P2). Set-based: the list is
    // unnested once and anti-joined, never scanned per row (Codex P3 round 12).
    expect(stmt).toMatch(
      /where e\.event_name = 'signup_completed'\s+and e\.session_id = 'server:signup'\s+and not exists \(select 1\s+from public\.signup_completed_cutover c\s+cross join lateral unnest\(c\.recorder_row_ids\) as t\(id\)\s+where t\.id = e\.id\);/,
    );
    expect(stmt).not.toContain("= any (");
    expect(stmt).not.toContain("recorder'");
    expect(stmt).not.toContain("created_at");
    expect(code).not.toContain("do $untrusted$");
    // Before the trigger and the index exist; after the cutover row.
    expect(at).toBeLessThan(code.indexOf("create unique index"));
    expect(at).toBeLessThan(code.indexOf("create trigger trg_pilot_events_signup_completed"));
    expect(at).toBeGreaterThan(code.indexOf("on conflict (singleton) do nothing;"));
    // Every apply: a canonical label on a never-onboarded account.
    expect(code).toMatch(
      /set session_id = 'server:signup:untrusted'\s+where e\.event_name = 'signup_completed'\s+and e\.session_id = 'server:signup'\s+and not exists \(select 1 from public\.profiles op\s+where op\.id = e\.profile_id and op\.onboarded_at is not null\);/,
    );
  });
  it("records the cutover once, durably; the rollback always keeps it (Codex P2)", () => {
    // One row, first apply's time, never moved by a re-apply.
    expect(code).toContain("singleton        boolean primary key default true check (singleton),");
    expect(code).toMatch(/insert into public\.signup_completed_cutover \(singleton, cutover_at\)\s+values \(true, now\(\)\)\s+on conflict \(singleton\) do nothing;/);
    expect(code).toContain("alter table public.signup_completed_cutover enable row level security;");
    for (const role of ["public", "anon", "authenticated"]) {
      expect(sql).toContain(`revoke all on table public.signup_completed_cutover from ${role};`);
    }
    // Under the write lock.
    expect(code.indexOf("lock table public.pilot_events in share row exclusive mode;")).toBeLessThan(
      code.indexOf("create table if not exists public.signup_completed_cutover"),
    );
    // The app's reader: admins only, the same row.
    const fn = code.slice(
      code.indexOf("create or replace function public.signup_completed_cutover_v1"),
      code.indexOf("comment on function public.signup_completed_cutover_v1"),
    );
    expect(fn).toMatch(/security definer/);
    expect(fn).toMatch(/where public\.is_admin\(\)/);
    expect(sql).toContain("revoke all on function public.signup_completed_cutover_v1() from anon;");
    expect(sql).toContain("grant execute on function public.signup_completed_cutover_v1() to authenticated;");
    const funnel = read(join(WEB, "lib", "admin", "conversion-funnel.ts"));
    expect(funnel).toContain('rpc("signup_completed_cutover_v1")');
    // The rollback: ids first, while the guard stands; the cutover row and
    // its table are NEVER deleted or dropped (Codex P2 2026-12-05), so a
    // re-apply keeps the first apply's cutover_at (D7 in CI).
    const rb = read(ROLLBACK);
    const keep = rb.indexOf("do $keep_recorder_rows$");
    expect(keep).toBeGreaterThan(0);
    expect(keep).toBeLessThan(rb.indexOf("drop trigger if exists trg_pilot_events_signup_completed"));
    const rbCode = rb.replace(/^\s*--.*$/gm, "");
    expect(rbCode).not.toMatch(/delete\s+from\s+public\.signup_completed_cutover/i);
    expect(rbCode).not.toMatch(/drop\s+table[^;]*signup_completed_cutover/i);
    expect(rbCode).not.toMatch(/truncate[^;]*signup_completed_cutover/i);
    expect(rb).toMatch(/the rollback NEVER\s+-- deletes the cutover row and never drops its table/);
    expect(rb).toContain("drop function if exists public.signup_completed_cutover_v1();");
  });
  it("the rollback takes the write lock first, before the id snapshot, held through DROP TRIGGER (Codex P2)", () => {
    const body = read(ROLLBACK).replace(/^\s*--.*$/gm, "");
    const TIMEOUT = "set local lock_timeout = '10s';";
    const LOCK = "lock table public.pilot_events in share row exclusive mode;";
    const begin = body.search(/^\s*begin\s*;/m);
    expect(begin).toBeGreaterThanOrEqual(0);
    // The first statements after BEGIN: the timeout, then the lock.
    const afterBegin = body.slice(begin).replace(/^\s*begin\s*;\s*/, "");
    expect(afterBegin.startsWith(TIMEOUT)).toBe(true);
    expect(afterBegin.slice(TIMEOUT.length).trimStart().startsWith(LOCK)).toBe(true);
    const lock = body.indexOf(LOCK);
    expect(lock).toBeLessThan(body.indexOf("do $keep_recorder_rows$"));
    expect(lock).toBeLessThan(body.indexOf("drop trigger if exists trg_pilot_events_signup_completed"));
    // ONE transaction (the lock lives to COMMIT, after DROP TRIGGER).
    expect(body.match(/^\s*begin\s*;/gim)?.length).toBe(1);
    expect(body.match(/^\s*commit\s*;/gim)?.length).toBe(1);
    expect(body.search(/^\s*commit\s*;/im)).toBeGreaterThan(
      body.indexOf("drop trigger if exists trg_pilot_events_signup_completed"),
    );
  });
  it("the recorder's mark is stamped by the trigger, never taken from a caller (Codex P2)", () => {
    expect(guard).toContain("new.metadata := coalesce(new.metadata, '{}'::jsonb) || jsonb_build_object('recorder', 'v1');");
    // The recorder's allowlist (the app's) has no 'recorder' key; the
    // recorder names it only to measure the final byte cap with it.
    const allow = /v_allowed_keys constant text\[\] := array\[([\s\S]*?)\];/.exec(recorder)![1]!;
    expect(allow).not.toContain("'recorder'");
    const uses = recorder.split("'recorder'").length - 1;
    const capUses = recorder.split("if octet_length((v_meta || jsonb_build_object('recorder', 'v1'))::text) > 2048 then").length - 1;
    expect(uses).toBe(capUses);
    expect(capUses).toBe(2);
  });
  it("takes a brief WRITE LOCK before the relabel, held through the index and the trigger (Codex P1)", () => {
    const lock = code.indexOf("lock table public.pilot_events in share row exclusive mode;");
    expect(lock).toBeGreaterThan(0);
    expect(code.indexOf("set local lock_timeout = '10s';")).toBeLessThan(lock);
    expect(lock).toBeLessThan(code.indexOf("update public.pilot_events"));
    expect(lock).toBeLessThan(code.indexOf("create unique index"));
    expect(lock).toBeLessThan(code.indexOf("create trigger trg_pilot_events_signup_completed"));
    // ONE transaction (the lock lives to its end): no commit inside the file.
    expect(code).not.toMatch(/^\s*(commit|begin)\s*;/im);
    expect(sql).toMatch(/THE BRIEF WRITE LOCK \(Codex P1\)/);
  });
  it("stores landing_path as its template too (Codex P2: no token in first-touch metadata)", () => {
    expect(recorder).toMatch(
      /if jsonb_typeof\(v_campaign -> 'landing_path'\) = 'string' then\s+v_campaign := v_campaign \|\| jsonb_build_object\('landing_path',\s+public\.pilot_event_route_template_v1\(v_campaign ->> 'landing_path'\)\);/,
    );
    // After the campaign is chosen (account or caller), before the byte cap and the insert.
    const t = recorder.indexOf("if jsonb_typeof(v_campaign -> 'landing_path') = 'string' then");
    expect(t).toBeGreaterThan(recorder.indexOf("v_campaign_src := 'first_touch';"));
    expect(t).toBeLessThan(recorder.indexOf("if octet_length((v_meta || jsonb_build_object('recorder', 'v1'))::text) > 2048 then"));
    expect(read(REGRESSION)).toMatch(/C26\. LANDING_PATH/);
  });
  it("a raced call takes the 'exists' path and fills missing attribution, the same rule as the repair (Codex P2)", () => {
    expect(recorder).toMatch(/for v_round in 1 \.\. 2 loop/);
    const start = recorder.indexOf("for v_round in 1 .. 2 loop");
    const loop = recorder.slice(start, recorder.indexOf("end loop;", start));
    expect(loop.length).toBeGreaterThan(0);
    // The lookup and the fill come BEFORE the insert inside the loop, so the
    // second round (after a lost race) reaches them.
    const fill = loop.indexOf("set metadata = (e.metadata - v_campaign_keys - 'campaign_source') || v_campaign");
    expect(fill).toBeGreaterThan(0);
    expect(fill).toBeLessThan(loop.indexOf("insert into public.pilot_events"));
    expect(loop).toMatch(/exception when unique_violation then\s+v_raced := true;/);
    expect(recorder).not.toMatch(/exception when unique_violation then\s+perform set_config\('lm\.signup_completed_recorder', '', true\);\s+return 'exists';/);
  });
  it("stores the route as its template, the same rule as the app (Codex P2: no invitation token)", () => {
    const fn = code.slice(
      code.indexOf("create or replace function public.pilot_event_route_template_v1"),
      code.indexOf("comment on function public.pilot_event_route_template_v1"),
    );
    expect(fn).toMatch(/immutable/);
    expect(fn).toContain("split_part(split_part(coalesce(p_route, ''), '#', 1), '?', 1)");
    expect(fn).toContain("if v_prev = 'invite' then");
    expect(fn).toContain("v_seg !~ '^[a-z]+(-[a-z]+)*$'");
    expect(recorder).toContain("public.pilot_event_route_template_v1(coalesce(nullif(p_route, ''), '/onboarding'))");
    for (const role of ["public", "anon", "authenticated"]) {
      expect(sql).toContain(`revoke all on function public.pilot_event_route_template_v1(text) from ${role};`);
    }
    expect(read(ROLLBACK)).toMatch(/drop function if exists public\.pilot_event_route_template_v1\(text\);/);
    // The SQL regression runs the same cases (C24).
    const regression = read(REGRESSION);
    for (const [input, output] of ROUTE_CASES) {
      if (input === null) continue;
      expect(regression).toContain(`('${input}', '${output}')`);
    }
  });
  it("the admin synthetic-id reader: admins only, ids only, bounded, the same rule (Codex P2)", () => {
    const fn = code.slice(
      code.indexOf("create or replace function public.signup_completed_synthetic_accounts_v1"),
      code.indexOf("comment on function public.signup_completed_synthetic_accounts_v1"),
    );
    expect(fn).toMatch(/returns setof uuid/);
    expect(fn).toMatch(/security definer\s+set search_path = public, pg_temp/);
    expect(fn).toMatch(/where public\.is_admin\(\)/);
    expect(fn).toContain("u.id = any ((coalesce(p_ids, '{}'::uuid[]))[1:1000])");
    expect(fn).toContain("public.is_synthetic_qa_account_v1(u.email, u.raw_app_meta_data)");
    expect(fn).toMatch(/select u\.id\s+from auth\.users u/);
    for (const role of ["public", "anon"]) {
      expect(sql).toContain(`revoke all on function public.signup_completed_synthetic_accounts_v1(uuid[]) from ${role};`);
    }
    expect(sql).toContain("grant execute on function public.signup_completed_synthetic_accounts_v1(uuid[]) to authenticated;");
    expect(read(ROLLBACK)).toMatch(/drop function if exists public\.signup_completed_synthetic_accounts_v1\(uuid\[\]\);/);
    // The funnel uses it and keeps its no-PII contract.
    const funnel = read(join(WEB, "lib", "admin", "conversion-funnel.ts"));
    expect(funnel).toContain('rpc("signup_completed_synthetic_accounts_v1", { p_ids: page })');
    expect(read(REGRESSION)).toMatch(/C25\. THE ADMIN SYNTHETIC-ID READER/);
  });
  it("ships an exact rollback and the regression and dedupe tests, wired into CI", () => {
    const down = read(ROLLBACK);
    expect(down).toMatch(/drop trigger if exists trg_pilot_events_signup_completed on public\.pilot_events;/);
    expect(down).toMatch(/drop function if exists public\.record_signup_completed_v1\(text, text, text, text, jsonb, jsonb\);/);
    expect(down).toMatch(/drop function if exists public\.pilot_events_signup_completed_guard\(\);/);
    expect(down).toMatch(/drop index if exists public\.uq_pilot_events_signup_completed_once;/);
    expect(down).toMatch(/drop function if exists public\.pilot_event_environment_v1\(jsonb\);/);
    expect(down).toMatch(/drop function if exists public\.is_synthetic_qa_account_v1\(text, jsonb\);/);
    // The reader is restored VERBATIM from 20261013140000.
    const v2 = read(join(REPO, "supabase", "migrations", "20261013140000_ops_product_metrics_staff_acceptance_v2.sql"));
    const body = (t: string) => t.slice(t.indexOf("create or replace function public.ops_product_metrics_v1()"), t.indexOf("$$;", t.indexOf("create or replace function public.ops_product_metrics_v1()")) + 3);
    expect(body(down)).toBe(body(v2));
    expect(down.indexOf("drop function if exists public.pilot_event_environment_v1")).toBeGreaterThan(down.indexOf("create or replace function public.ops_product_metrics_v1()"));
    const regression = read(REGRESSION);
    expect(regression).toMatch(/^begin;$/m);
    expect(regression.trimEnd()).toMatch(/rollback;$/);
    expect(regression).toMatch(/C8\. A CLIENT INSERT never becomes canonical/);
    expect(regression).toMatch(/C15\. Environment/);
    expect(regression).toMatch(/C16\. THE READERS count one per account/);
    expect(regression).toMatch(/C17\. METADATA IS REBUILT BY THE RECORDER/);
    expect(regression).toMatch(/C18\. ENVIRONMENT is one-way/);
    expect(regression).toMatch(/C19\. Apply order/);
    expect(regression).toMatch(/C20\. SYNTHETIC QA accounts never count/);
    expect(regression).toMatch(/C21\. A canonical row wins over an earlier legacy arrival/);
    expect(regression).toMatch(/'organization_id', '5c0e0000/);
    expect(read(DEDUPE_BEFORE)).toMatch(/^begin;$/m);
    expect(read(DEDUPE_AFTER).trimEnd()).toMatch(/rollback;$/);
    expect(read(DEDUPE_AFTER)).toMatch(/D3\. The readers/);
    expect(read(DEDUPE_AFTER)).toMatch(/D4\. The same account once it HAS finished onboarding/);
    expect(read(DEDUPE_AFTER)).toMatch(/D5\. RE-APPLY AFTER THE ROLLBACK \(Codex P2\)/);
    expect(read(DEDUPE_BEFORE)).toMatch(/apply → record → rollback → re-apply/);
    expect(regression).toMatch(/C27\. THE RECORDER'S MARK/);
    expect(read(DEDUPE_AFTER)).toMatch(/D1\. FIRST APPLY \(Codex P1\)/);
    expect(regression).toMatch(/C22\. The 30-day later-visit repair/);
    expect(regression).toMatch(/C24\. ROUTE TEMPLATE/);
    expect(read(RACE_B)).toMatch(/FAIL R1: the raced call answered % \(want attribution_filled\)/);
    // The race is ordered by an advisory-lock handshake, never by a sleep
    // (Codex P3): A commits only once B waits on A's uncommitted row.
    const raceA = read(RACE_A);
    const raceB = read(RACE_B);
    expect(raceA).not.toMatch(/pg_sleep\([1-9]/);
    expect(raceB).not.toMatch(/pg_sleep\([1-9]/);
    expect(raceA.indexOf("select pg_advisory_lock(5204, 1501);")).toBeLessThan(raceA.indexOf("insert into auth.users"));
    const recordA = raceA.indexOf("public.record_signup_completed_v1(");
    const unlockA = raceA.indexOf("select pg_advisory_unlock(5204, 1501);");
    expect(unlockA).toBeGreaterThan(recordA);
    expect(raceA.slice(recordA, unlockA)).toContain("a.wait_event = 'advisory'");
    const waitIndex = raceA.indexOf("l.classid = 20261204 and not l.granted");
    expect(waitIndex).toBeGreaterThan(unlockA);
    expect(raceA.slice(waitIndex)).toMatch(/pg_backend_pid\(\) = any \(pg_blocking_pids\(a\.pid\)\)[\s\S]*\ncommit;/);
    expect(raceB.indexOf("select pg_advisory_lock(5204, 1501);")).toBeLessThan(raceB.indexOf("public.record_signup_completed_v1("));
    // D7: the real rollback, then the real migration, in CI.
    expect(read(join(REPO, "supabase", "tests", "20261208190000_signup_completed_once_per_account_rollback_cutover_between.sql"))).toMatch(/FAIL D7: the rollback dropped the cutover table/);
    expect(read(join(REPO, "supabase", "tests", "20261208190000_signup_completed_once_per_account_rollback_cutover_after.sql"))).toMatch(/FAIL D7: the re-apply moved the cutover/);
    const workflow = read(join(REPO, ".github", "workflows", "signup-isolated.yml"));
    expect(workflow).toContain("supabase/tests/20261208190000_signup_completed_once_per_account_regression.sql");
    expect(workflow).toMatch(
      /cat supabase\/tests\/20261208190000_signup_completed_once_per_account_dedupe_before\.sql \\\s+supabase\/migrations\/20261208190000_signup_completed_once_per_account\.sql \\\s+supabase\/tests\/20261208190000_signup_completed_once_per_account_dedupe_after\.sql/,
    );
    expect(workflow).toContain("< supabase/tests/20261208190000_signup_completed_once_per_account_race_a.sql > \"$RUNNER_TEMP/signup-race-a.log\" 2>&1 &");
    expect(workflow).toContain("< supabase/tests/20261208190000_signup_completed_once_per_account_race_b.sql");
    expect(workflow).toMatch(
      /cat supabase\/tests\/20261208190000_signup_completed_once_per_account_rollback_cutover_before\.sql \\\s+supabase\/rollbacks\/20261208190000_signup_completed_once_per_account\.down\.sql \\\s+supabase\/tests\/20261208190000_signup_completed_once_per_account_rollback_cutover_between\.sql \\\s+supabase\/migrations\/20261208190000_signup_completed_once_per_account\.sql \\\s+supabase\/tests\/20261208190000_signup_completed_once_per_account_rollback_cutover_after\.sql/,
    );
  });
  it("the human-gate annotation is optional here: absent before the owner's approval, present after", () => {
    // RED class either way; the PR stays draft + needs-human-gate until approved.
    const annotations = sql.match(/--\s*@human-gate-approved/g) ?? [];
    expect(annotations.length).toBeLessThanOrEqual(1);
  });
  it("carries no production counts", () => {
    for (const text of [sql, read(join(WEB, "lib", "telemetry", "signup-completed.ts"))]) {
      expect(text).not.toMatch(/\b\d+\s+(profiles|accounts|rows|signups)\b/i);
    }
  });
});

describe("telemetry actions route signup_completed to the recorder only", () => {
  const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
  it("calls record_signup_completed_v1 before any direct insert, with the consent word", () => {
    const route = actionsSrc.indexOf('if (eventName === "signup_completed") {');
    expect(route).toBeGreaterThan(0);
    expect(route).toBeLessThan(actionsSrc.indexOf('await fromAny("pilot_events").insert('));
    expect(actionsSrc).toContain('rpcAny("record_signup_completed_v1", {');
    expect(actionsSrc).toContain('const consent = input.analyticsConsent === "granted" ? "granted" : "none";');
    expect(actionsSrc).toContain("firstTouchFromUserMetadata(input.firstTouchFallback ?? null)");
  });
  it("sends no organization attribution with the registration, and the error code for precise retry (Codex P2)", () => {
    const route = actionsSrc.slice(actionsSrc.indexOf('if (eventName === "signup_completed") {'), actionsSrc.indexOf('await fromAny("pilot_events").insert('));
    expect(route).toContain("filter(([k]) => !SIGNUP_COMPLETED_DROPPED_KEYS.includes(k))");
    expect(route).toMatch(/p_metadata: repaired\s+\? \{ \.\.\.signupMetadata, repaired: true \}\s+: input\.signupCompletedNow === true\s+\? \{ \.\.\.signupMetadata, completed_now: true \}\s+: signupMetadata,/);
    expect(route).not.toContain("p_metadata: sanitizedMetadata");
    expect(route).toContain('message: `pilot_events insert rejected: [${String(rpcError.code ?? "unknown").slice(0, 16)}]');
  });
});

describe("signupRouteTemplate (Codex P2: no token in the stored route)", () => {
  it("keeps the path only and replaces an invitation or auth token with [token]", () => {
    for (const [input, output] of ROUTE_CASES) expect(signupRouteTemplate(input)).toBe(output);
    expect(signupRouteTemplate(`/${"a".repeat(300)}`)).toHaveLength(240);
  });
  it("the app applies it before sending the route to the recorder", () => {
    const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
    expect(actionsSrc).toContain("p_route: signupRouteTemplate(route),");
  });
  it("landing_path (first-touch metadata) is reduced to its template too, in the app and at capture (Codex P2)", () => {
    expect([...PATH_LIKE_ATTRIBUTION_KEYS]).toEqual(["landing_path"]);
    expect(
      templatePathAttribution({ landing_path: "/lt/invite/Zx81kQ_tok3n?x=1", utm_source: "/invite/keep", n: 3 }),
    ).toEqual({ landing_path: "/lt/invite/[token]", utm_source: "/invite/keep", n: 3 });
    expect(templatePathAttribution({ utm_campaign: "c" })).toEqual({ utm_campaign: "c" });
    expect(templatePathAttribution({ landing_path: 5 })).toEqual({ landing_path: 5 });
    const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
    expect(actionsSrc).toContain("const signupMetadata = signupAttribution(");
    expect(actionsSrc).toContain(
      "...signupAttribution(firstTouchFromUserMetadata(input.firstTouchFallback ?? null)),",
    );
    expect(read(join(WEB, "lib", "telemetry", "attribution.ts"))).toContain(
      "const landing = sanitizeValue(signupRouteTemplate(window.location.pathname));",
    );
  });
});

describe("referrer_host is a bare host, in the app and the recorder (Codex P2, 2026-12-05)", () => {
  it("lower-cases and trims a host (with an optional port); drops anything else", () => {
    expect(bareReferrerHost("  WWW.Example.ORG:8080 ")).toBe("www.example.org:8080");
    expect(bareReferrerHost("google.com")).toBe("google.com");
    for (const bad of [
      "https://evil.example/p?email=a@b.c",
      "host.example/landing",
      "user:pw@host.example",
      "host example",
      "host.example?q=1",
      "host.example#x",
      "javascript:alert(1)",
      "host.example:",
      "",
      "   ",
      "höst.example",
    ]) {
      expect(bareReferrerHost(bad), bad).toBeNull();
    }
    expect(bareReferrerHost(7)).toBeNull();
    expect(bareReferrerHost(null)).toBeNull();
  });
  it("signupAttribution normalizes or drops it and templates the landing path", () => {
    expect(signupAttribution({ referrer_host: " Example.ORG ", landing_path: "/lt/invite/Zx81kQ_tok3n", utm_source: "fb" })).toEqual({
      referrer_host: "example.org",
      landing_path: "/lt/invite/[token]",
      utm_source: "fb",
    });
    expect(signupAttribution({ referrer_host: "https://x.example/a", utm_source: "fb" })).toEqual({ utm_source: "fb" });
    expect(signupAttribution({ utm_source: "fb" })).toEqual({ utm_source: "fb" });
  });
  it("the recorder applies the same pattern after lower/trim, and drops otherwise", () => {
    const sql = read(MIGRATION);
    expect(sql).toContain("and lower(btrim(v_campaign ->> 'referrer_host')) ~ '^[a-z0-9.-]+(:[0-9]+)?$' then");
    expect(sql).toContain("v_campaign := v_campaign - 'referrer_host';");
    // The same pattern both sides.
    const src = read(join(WEB, "lib", "telemetry", "signup-completed-canonical.ts"));
    expect(src).toContain("const BARE_HOST = /^[a-z0-9.-]+(:[0-9]+)?$/;");
  });
});

describe("parseFirstTouchField", () => {
  it("accepts an object or its JSON, nothing else", () => {
    expect(parseFirstTouchField({ utm_source: "a" })).toEqual({ utm_source: "a" });
    expect(parseFirstTouchField('{"utm_source":"a"}')).toEqual({ utm_source: "a" });
    for (const bad of [null, undefined, "", "x", "[]", "1", [1], 5, "x".repeat(2049)]) {
      expect(parseFirstTouchField(bad)).toBeNull();
    }
  });
});

describe("rollout gap: the app deployed, the migration not yet applied (Codex P2)", () => {
  it("the later-visit repair stays PENDING while the recorder is missing, and settles once it answers", async () => {
    const { repairSignupCompleted } = await import("./signup-completed-actions");
    repairIo.onboardedAt = new Date(Date.now() - 86_400_000).toISOString();
    const missing = vi.fn().mockResolvedValue(
      fail("pilot_events insert rejected: [PGRST202] Could not find the function public.record_signup_completed_v1 in the schema cache"),
    );
    repairIo.recorder = missing;
    await expect(repairSignupCompleted("granted")).resolves.toMatchObject({ result: "retry" });
    expect(missing).toHaveBeenCalledTimes(2);
    // The migration is applied: the next visit records it.
    repairIo.recorder = vi.fn().mockResolvedValue(ok);
    await expect(repairSignupCompleted("granted")).resolves.toMatchObject({ result: "done" });
    // An explicit final answer settles too; a refused consent asks nothing.
    repairIo.recorder = vi.fn().mockResolvedValue(fail("signup_completed_refused"));
    await expect(repairSignupCompleted("granted")).resolves.toMatchObject({ result: "done" });
    const untouched = vi.fn();
    repairIo.recorder = untouched;
    await expect(repairSignupCompleted("refused")).resolves.toMatchObject({ result: "done" });
    expect(untouched).not.toHaveBeenCalled();
  });
  it("a person from the gap who returns within 30 days is recorded; after 30 days nothing is asked (Codex P1)", async () => {
    const { repairSignupCompleted } = await import("./signup-completed-actions");
    repairIo.onboardedAt = new Date(Date.now() - 20 * 86_400_000).toISOString();
    const recorder = vi.fn().mockResolvedValue(ok);
    repairIo.recorder = recorder;
    await expect(repairSignupCompleted("granted")).resolves.toMatchObject({ result: "done" });
    expect(recorder).toHaveBeenCalledTimes(1);
    repairIo.onboardedAt = new Date(Date.now() - 31 * 86_400_000).toISOString();
    const late = vi.fn();
    repairIo.recorder = late;
    await expect(repairSignupCompleted("granted")).resolves.toMatchObject({ result: "done" });
    expect(late).not.toHaveBeenCalled();
  });
});

describe("the onboarding submit reads the analytics choice AFTER every await (Codex P2)", () => {
  const makeSteps = (choices: string[], opts: { firstTouch?: Record<string, unknown> } = {}) => {
    const log: string[] = [];
    let i = 0;
    const steps = {
      before: vi.fn(async () => {
        log.push("before");
      }),
      // Each read answers the next scripted choice (the last one repeats).
      readChoice: vi.fn(() => {
        const c = choices[Math.min(i, choices.length - 1)];
        i += 1;
        log.push(`read:${c}`);
        return c;
      }),
      readFirstTouch: vi.fn(
        (): Record<string, unknown> | null => opts.firstTouch ?? { utm_campaign: "welder-w1", captured_at: "2026-12-01T10:00:00.000Z" },
      ),
      markPending: vi.fn(async () => {
        log.push("pending");
      }),
      submit: vi.fn(async (form: FormData) => {
        log.push(`submit:${String(form.get("analytics_consent"))}:${String(form.get("analytics_first_touch"))}`);
      }),
    };
    return { steps, log };
  };

  it("a withdrawal while the invitation is accepted sends a non-granted value and no campaign", async () => {
    // Granted when the button is pressed; withdrawn during the invitation wait.
    const { steps, log } = makeSteps(["refused"]);
    steps.before.mockImplementation(async () => {
      log.push("before");
    });
    const form = new FormData();
    form.set("analytics_consent", "granted");
    form.set("analytics_first_touch", JSON.stringify({ utm_campaign: "stale" }));
    await submitOnboardingWithSignupConsent(form, steps);
    expect(steps.submit).toHaveBeenCalledTimes(1);
    const sent = steps.submit.mock.calls[0]![0] as FormData;
    expect(sent.get("analytics_consent")).toBe("refused");
    expect(sent.get("analytics_first_touch")).toBeNull();
    expect(steps.markPending).not.toHaveBeenCalled();
    expect(steps.readFirstTouch).not.toHaveBeenCalled();
    expect(log[0]).toBe("before");
  });

  it("a withdrawal during the pending-marker wait sends a non-granted value", async () => {
    // Yes after the invitation; withdrawn while the marker is written.
    const { steps, log } = makeSteps(["granted", "none"]);
    const form = new FormData();
    await submitOnboardingWithSignupConsent(form, steps);
    expect(log).toEqual(["before", "read:granted", "pending", "read:none", "submit:none:null"]);
  });

  it("a yes that still holds at the submit sends granted and the first-touch campaign", async () => {
    const { steps, log } = makeSteps(["granted"]);
    await submitOnboardingWithSignupConsent(new FormData(), steps);
    expect(log).toEqual([
      "before",
      "read:granted",
      "pending",
      "read:granted",
      `submit:granted:${JSON.stringify({ utm_campaign: "welder-w1" })}`,
    ]);
  });

  it("an unknown word is sent as none; no campaign without a yes", async () => {
    const { steps, log } = makeSteps(["maybe"]);
    await submitOnboardingWithSignupConsent(new FormData(), { ...steps, before: undefined });
    expect(log).toEqual(["read:maybe", "read:maybe", "submit:none:null"]);
  });

  it("a session read that never resolves does not hold the registration (Codex P2 round 12)", async () => {
    expect(SIGNUP_REPAIR_PENDING_WAIT_MS).toBe(300);
    const { steps, log } = makeSteps(["granted"]);
    // The marker's getSession never answers.
    steps.markPending.mockImplementation(() => new Promise<void>(() => undefined));
    const started = Date.now();
    await submitOnboardingWithSignupConsent(new FormData(), { ...steps, markPendingWaitMs: 20 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(steps.submit).toHaveBeenCalledTimes(1);
    expect(log.at(-1)).toBe(`submit:granted:${JSON.stringify({ utm_campaign: "welder-w1" })}`);
  });

  it("the default wait is bounded too, and a failing marker still submits", async () => {
    vi.useFakeTimers();
    try {
      const { steps } = makeSteps(["granted"]);
      steps.markPending.mockImplementation(() => new Promise<void>(() => undefined));
      const done = submitOnboardingWithSignupConsent(new FormData(), steps);
      await vi.advanceTimersByTimeAsync(SIGNUP_REPAIR_PENDING_WAIT_MS);
      await done;
      expect(steps.submit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
    const { steps } = makeSteps(["granted"]);
    steps.markPending.mockImplementation(async () => {
      throw new Error("session unavailable");
    });
    await submitOnboardingWithSignupConsent(new FormData(), steps);
    expect(steps.submit).toHaveBeenCalledTimes(1);
  });
});

describe("the later-visit repair credits only a campaign captured inside the account's registration window (Codex P2)", () => {
  const onboarded = () => new Date(Date.now() - 5 * 86_400_000).toISOString();
  const created = () => new Date(Date.now() - 7 * 86_400_000).toISOString();
  it("firstTouchWithinSignupWindow: from the account's creation to its onboarding only; unknown is never credited", () => {
    const createdAt = "2026-12-01T08:00:00.000Z";
    const at = "2026-12-01T10:00:00.000Z";
    expect(firstTouchWithinSignupWindow("2026-12-01T09:00:00.000Z", createdAt, at)).toBe(true);
    expect(firstTouchWithinSignupWindow(at, createdAt, at)).toBe(true);
    expect(firstTouchWithinSignupWindow(createdAt, createdAt, at)).toBe(true);
    expect(firstTouchWithinSignupWindow("2026-12-01T10:00:00.001Z", createdAt, at)).toBe(false);
    // Before the account existed: on a shared browser, possibly someone else's click.
    expect(firstTouchWithinSignupWindow("2026-12-01T07:59:59.999Z", createdAt, at)).toBe(false);
    for (const bad of [null, undefined, "", "soon", 1733047200000, {}, "x".repeat(65)]) {
      expect(firstTouchWithinSignupWindow(bad, createdAt, at)).toBe(false);
    }
    expect(firstTouchWithinSignupWindow("2026-12-01T09:00:00.000Z", createdAt, null)).toBe(false);
    expect(firstTouchWithinSignupWindow("2026-12-01T09:00:00.000Z", null, at)).toBe(false);
    expect(firstTouchWithinSignupWindow("2026-12-01T09:00:00.000Z", "never", at)).toBe(false);
  });
  it("organic completion, then a paid campaign on another device: no campaign is credited", async () => {
    const { repairSignupCompleted } = await import("./signup-completed-actions");
    repairIo.onboardedAt = onboarded();
    repairIo.createdAt = created();
    const recorder = vi.fn().mockResolvedValue(ok);
    repairIo.recorder = recorder;
    // The other device first saw the paid campaign AFTER the onboarding.
    const capturedAfter = new Date(Date.now() - 86_400_000).toISOString();
    await expect(
      repairSignupCompleted("granted", { utm_source: "fb", utm_campaign: "paid-w2" }, capturedAfter),
    ).resolves.toMatchObject({ result: "done" });
    expect(recorder).toHaveBeenCalledTimes(1);
    const meta = recorder.mock.calls[0]![1] as Record<string, unknown>;
    expect(meta).not.toHaveProperty("firstTouchFallback");
    // No capture time (a record from before capture times): no campaign either.
    const legacy = vi.fn().mockResolvedValue(ok);
    repairIo.recorder = legacy;
    await repairSignupCompleted("granted", { utm_campaign: "paid-w2" });
    expect(legacy.mock.calls[0]![1]).not.toHaveProperty("firstTouchFallback");
  });
  it("a shared browser: a campaign captured BEFORE this account existed is not credited", async () => {
    const { repairSignupCompleted } = await import("./signup-completed-actions");
    repairIo.onboardedAt = onboarded();
    repairIo.createdAt = created();
    const recorder = vi.fn().mockResolvedValue(ok);
    repairIo.recorder = recorder;
    // Someone else clicked the ad on this browser a month ago.
    const capturedEarlier = new Date(Date.now() - 30 * 86_400_000).toISOString();
    await repairSignupCompleted("granted", { utm_campaign: "someone-else" }, capturedEarlier);
    expect(recorder).toHaveBeenCalledTimes(1);
    expect(recorder.mock.calls[0]![1]).not.toHaveProperty("firstTouchFallback");
    // No server-known creation time: nothing is credited either.
    repairIo.createdAt = null;
    const unknown = vi.fn().mockResolvedValue(ok);
    repairIo.recorder = unknown;
    await repairSignupCompleted("granted", { utm_campaign: "welder-w1" }, new Date(Date.now() - 6 * 86_400_000).toISOString());
    expect(unknown.mock.calls[0]![1]).not.toHaveProperty("firstTouchFallback");
  });
  it("a campaign captured between the account's creation and its onboarding is still the fallback", async () => {
    const { repairSignupCompleted } = await import("./signup-completed-actions");
    repairIo.onboardedAt = onboarded();
    repairIo.createdAt = created();
    const recorder = vi.fn().mockResolvedValue(ok);
    repairIo.recorder = recorder;
    const capturedInside = new Date(Date.now() - 6 * 86_400_000).toISOString();
    await repairSignupCompleted("granted", { utm_campaign: "welder-w1" }, capturedInside);
    expect(recorder.mock.calls[0]![1]).toMatchObject({
      firstTouchFallback: { utm_campaign: "welder-w1" },
      firstTouchCapturedAt: capturedInside,
      signupRepaired: true,
    });
  });
  it("an out-of-window campaign sends no capture time either (Codex P2 round 21)", async () => {
    const { repairSignupCompleted } = await import("./signup-completed-actions");
    repairIo.onboardedAt = onboarded();
    repairIo.createdAt = created();
    const recorder = vi.fn().mockResolvedValue(ok);
    repairIo.recorder = recorder;
    await repairSignupCompleted("granted", { utm_campaign: "late" }, new Date(Date.now() - 86_400_000).toISOString());
    const sent = recorder.mock.calls[0]![1] as Record<string, unknown>;
    expect(sent).not.toHaveProperty("firstTouchFallback");
    expect(sent).not.toHaveProperty("firstTouchCapturedAt");
    expect(sent).toMatchObject({ signupRepaired: true });
  });
});

describe("a later-visit repair never reads the account metadata (Codex P2 round 21)", () => {
  const funnel = read(join(WEB, "lib", "telemetry", "server-funnel.ts"));
  const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
  const sql = read(MIGRATION);
  it("the app: no account campaign on a repair's metadata; the capture time goes to the recorder", () => {
    expect(funnel).toContain("analyticsAttributionMetadata({ campaign: withAccountCampaign })");
    expect(actionsSrc).toContain('const signupRepair = eventName === "signup_completed" && input.signupRepaired === true;');
    expect(actionsSrc).toMatch(/user && !signupRepair && input\.omitAccountCampaign !== true\s*\? firstTouchFromUserMetadata\(user\.user_metadata\)/);
    expect(actionsSrc).toContain("if (repaired) for (const k of USER_METADATA_FIRST_TOUCH_KEYS) delete signupMetadata[k];");
    expect(sql).toMatch(/if v_campaign_repair then\s+select u\.created_at into v_created_at from auth\.users u where u\.id = v_uid;\s+else\s+select u\.raw_user_meta_data into v_user_meta/);
    expect(actionsSrc).toMatch(/repaired && typeof input\.firstTouchCapturedAt === "string"[^?]*\? \{ captured_at: input\.firstTouchCapturedAt \}/);
  });
  it("the recorder: account metadata only on the immediate write; a repair only an in-window first touch", () => {
    expect(sql).toContain("v_repaired := coalesce((p_metadata -> 'repaired') = 'true'::jsonb, false);");
    const start = sql.search(/ {2}if v_campaign_repair then\r?\n {4}if jsonb_typeof\(p_attribution\) = 'object'/);
    const end = sql.indexOf("  elsif jsonb_typeof(v_user_meta) = 'object' then");
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const repairBranch = sql.slice(start, end);
    expect(repairBranch).not.toContain("v_acct :=");
    expect(repairBranch).toContain("v_captured_at >= date_trunc('milliseconds', v_created_at)");
    expect(repairBranch).toContain("v_captured_at <= v_onboarded_at");
    expect(sql).toMatch(/if not v_campaign_repair then\s+foreach v_key in array v_campaign_keys loop\s+if v_meta \? v_key then/);
    expect(sql).toContain("and (not v_campaign_repair or v_captured_ok) then");
  });
});

describe("only the request that completed onboarding prefers the account campaign (Codex P2, 2026-12-05)", () => {
  const onboarding = read(join(WEB, "lib", "auth", "actions.ts"));
  const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
  const funnel = read(join(WEB, "lib", "telemetry", "server-funnel.ts"));
  const sql = read(MIGRATION);
  it("GUARD (registration-blocking): no profiles read is awaited before complete_onboarding", () => {
    const fn = onboarding.slice(onboarding.indexOf("export async function completeOnboarding"));
    const code = fn.slice(0, fn.indexOf("\n}\n")).replace(/^\s*\/\/.*$/gm, "");
    const rpcAt = code.indexOf('supabase.rpc("complete_onboarding"');
    expect(rpcAt).toBeGreaterThan(0);
    const beforeWrite = code.slice(0, rpcAt);
    // The only profiles call before the write is the shell upsert.
    expect(beforeWrite).not.toMatch(/\.from\("profiles"\)\s*\.select\(/);
    expect(beforeWrite).not.toContain("onboarded_at");
    expect(beforeWrite).not.toMatch(/onboardedBefore|completesOnboarding/);
    // The window is noted around the write, and the value is read in after().
    expect(code).toMatch(/const completionWindowStart = Date\.now\(\);\s+const \{ error \} = await supabase\.rpc\("complete_onboarding"/);
    expect(code).toMatch(/\}\);\s+const completionWindowEnd = Date\.now\(\);\s+if \(error\) \{/);
    const afterAt = code.indexOf("after(async () => {");
    const readAt = code.indexOf('.select("onboarded_at")');
    expect(afterAt).toBeGreaterThan(rpcAt);
    expect(readAt).toBeGreaterThan(afterAt);
    expect(code).toMatch(
      /onboardingCompletedInWindow\(\s+\(onboardedRead\.data as \{ onboarded_at\?: string \| null \} \| null\)\?\.onboarded_at,\s+completionWindowStart,\s+completionWindowEnd,\s+\)/,
    );
    expect(code).not.toMatch(/formData\.get\("(completed_now|completes_onboarding|onboarded)"\)/);
    expect(code).toMatch(
      /onboardingSignupRecordOptions\(\{\s+completedNow,\s+firstTouch,\s+firstTouchCapturedAt,\s+\}\);/,
    );
    expect(code).toContain("await recordSignupCompleted(user, null, analyticsConsent, options);");
  });
  it("onboardingCompletedInWindow: only a value inside this request window is the completion", () => {
    const start = Date.parse("2026-12-05T10:00:00.000Z");
    const end = start + 120;
    const iso = (ms: number) => new Date(ms).toISOString();
    // This request's own write.
    expect(onboardingCompletedInWindow(iso(start + 10), start, end)).toBe(true);
    expect(onboardingCompletedInWindow(iso(start + 1), start, end)).toBe(true);
    // A resubmitted stale tab: onboarded long before.
    expect(onboardingCompletedInWindow(iso(start - 60_000), start, end)).toBe(false);
    // No clock tolerance below the start (Codex P2, round 26); a tie is the repair rule.
    expect(onboardingCompletedInWindow(iso(start), start, end)).toBe(false);
    expect(onboardingCompletedInWindow(iso(start - 1), start, end)).toBe(false);
    expect(onboardingCompletedInWindow(iso(start - 250), start, end)).toBe(false);
    // A completion outside this request's window takes the repair path.
    expect(onboardingCompletedInWindow(iso(end), start, end)).toBe(true);
    expect(onboardingCompletedInWindow(iso(end + 1), start, end)).toBe(false);
    expect(onboardingCompletedInWindow(iso(end + 1_000), start, end)).toBe(false);
    // Missing / unreadable / inverted window: not this request.
    expect(onboardingCompletedInWindow(null, start, end)).toBe(false);
    expect(onboardingCompletedInWindow("", start, end)).toBe(false);
    expect(onboardingCompletedInWindow("not a date", start, end)).toBe(false);
    expect(onboardingCompletedInWindow(iso(start + 10), end, start)).toBe(false);
  });
  it("a stale tab submitting 100 ms after another tab completed is a repair, not the completion", () => {
    const t0 = Date.parse("2026-12-05T10:00:00.000Z");
    const written = new Date(t0 + 10).toISOString(); // tab A's write
    expect(onboardingCompletedInWindow(written, t0, t0 + 60)).toBe(true); // A
    expect(onboardingCompletedInWindow(written, t0 + 110, t0 + 200)).toBe(false); // stale tab, 100 ms later
  });
  it("concurrent tabs: the tab that started after the first write is not the completion", () => {
    // Tab A completes at t=10 (coalesce keeps it). Tab B submits from t=400.
    const t0 = Date.parse("2026-12-05T10:00:00.000Z");
    const written = new Date(t0 + 10).toISOString();
    expect(onboardingCompletedInWindow(written, t0, t0 + 100)).toBe(true); // A
    expect(onboardingCompletedInWindow(written, t0 + 400, t0 + 520)).toBe(false); // B: repair rule
    // RESIDUAL (stated): two submits that both started before the write both
    // qualify; the recorder's per-account lock and the unique index keep one row.
    expect(onboardingCompletedInWindow(written, t0 + 5, t0 + 90)).toBe(true);
  });
  it("completedNow reaches the recorder as completed_now, never together with a repair", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await recordSignupCompleted(person, null, "granted", { record, completedNow: true });
    expect(record.mock.calls[0]![1]).toMatchObject({ signupCompletedNow: true });
    expect(record.mock.calls[0]![1]).not.toHaveProperty("signupRepaired");
    record.mockClear();
    await recordSignupCompleted(person, null, "granted", { record, completedNow: true, repaired: true });
    expect(record.mock.calls[0]![1]).not.toHaveProperty("signupCompletedNow");
    expect(record.mock.calls[0]![1]).toMatchObject({ signupRepaired: true });
    record.mockClear();
    await recordSignupCompleted(person, null, "granted", { record });
    expect(record.mock.calls[0]![1]).not.toHaveProperty("signupCompletedNow");
    expect(funnel).toContain("...(opts.signupCompletedNow === true && opts.signupRepaired !== true ? { signupCompletedNow: true } : {}),");
    expect(actionsSrc).toMatch(/: input\.signupCompletedNow === true\s+\? \{ \.\.\.signupMetadata, completed_now: true \}/);
  });
  it("the recorder reads the account record only with the mark, for an onboarding at most 10 minutes old", () => {
    expect(sql).toContain("v_completed_now := not v_repaired\n                       and coalesce((p_metadata -> 'completed_now') = 'true'::jsonb, false);".replace(/\n/g, sql.includes("\r\n") ? "\r\n" : "\n"));
    expect(sql).toMatch(/v_campaign_repair := v_repaired\s+or not v_completed_now\s+or v_onboarded_at < now\(\) - interval '10 minutes';/);
    // `completed_now` is never stored: not in the allowlist.
    const allow = /v_allowed_keys constant text\[\] := array\[([\s\S]*?)\];/.exec(sql)![1]!;
    expect(allow).not.toContain("completed_now");
  });
});

describe("a failed post-write read keeps the campaign with its capture time (Codex P2, 2026-12-05)", () => {
  const onboarding = read(join(WEB, "lib", "auth", "actions.ts"));
  const campaign = { utm_campaign: "welder-w1" };
  const at = "2026-12-01T10:00:00.000Z";
  it("parseFirstTouchCapturedAtField: only a parseable date string of at most 64 characters", () => {
    expect(parseFirstTouchCapturedAtField(at)).toBe(at);
    for (const bad of [null, undefined, "", "not a date", 42, "2".repeat(65), {}]) {
      expect(parseFirstTouchCapturedAtField(bad), String(bad)).toBeNull();
    }
  });
  it("a repair (the read failed, or not this request) carries the capture time; completed_now does not need it", () => {
    expect(onboardingSignupRecordOptions({ completedNow: false, firstTouch: campaign, firstTouchCapturedAt: at })).toEqual({
      options: { firstTouch: campaign, repaired: true, firstTouchCapturedAt: at },
      campaignWithoutCaptureTime: false,
    });
    expect(onboardingSignupRecordOptions({ completedNow: true, firstTouch: campaign, firstTouchCapturedAt: at })).toEqual({
      options: { firstTouch: campaign, completedNow: true },
      campaignWithoutCaptureTime: false,
    });
    // A legacy record without a capture time is flagged, never dropped silently.
    expect(
      onboardingSignupRecordOptions({ completedNow: false, firstTouch: campaign, firstTouchCapturedAt: null }),
    ).toEqual({ options: { firstTouch: campaign, repaired: true }, campaignWithoutCaptureTime: true });
    // No campaign: nothing to flag.
    expect(
      onboardingSignupRecordOptions({ completedNow: false, firstTouch: null, firstTouchCapturedAt: at }).campaignWithoutCaptureTime,
    ).toBe(false);
  });
  it("the repair options reach the recorder WITH the capture time (not discarded)", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    const { options } = onboardingSignupRecordOptions({ completedNow: false, firstTouch: campaign, firstTouchCapturedAt: at });
    await expect(recordSignupCompleted(person, null, "granted", { ...options, record })).resolves.toBe("recorded");
    expect(record.mock.calls[0]![1]).toMatchObject({
      signupRepaired: true,
      firstTouchFallback: campaign,
      firstTouchCapturedAt: at,
    });
  });
  it("the action reads the capture time from the form and logs a campaign it cannot credit", () => {
    const fn = onboarding.slice(onboarding.indexOf("export async function completeOnboarding"));
    const code = fn.slice(0, fn.indexOf("\n}\n")).replace(/^\s*\/\/.*$/gm, "");
    expect(code).toContain(
      'const firstTouchCapturedAt = parseFirstTouchCapturedAtField(formData.get("analytics_first_touch_captured_at"));',
    );
    expect(code).toMatch(/if \(campaignWithoutCaptureTime\) \{\s+console\.warn\(/);
    // A failed read is "not this request": completedNow stays false, so the
    // capture-time branch applies.
    expect(code).toMatch(/completedNow =\s+!onboardedRead\.error &&/);
  });
  it("the onboarding submit sends the stored record's capture time beside its campaign", async () => {
    const form = new FormData();
    const submit = vi.fn(async () => undefined);
    await submitOnboardingWithSignupConsent(form, {
      readChoice: () => "granted",
      readFirstTouch: () => ({ ...campaign, captured_at: at }),
      markPending: async () => undefined,
      submit,
    });
    expect(form.get("analytics_first_touch")).toBe(JSON.stringify(campaign));
    expect(form.get("analytics_first_touch_captured_at")).toBe(at);
    // No valid capture time, or no yes: no capture-time field.
    const legacy = new FormData();
    legacy.set("analytics_first_touch_captured_at", at);
    await submitOnboardingWithSignupConsent(legacy, {
      readChoice: () => "granted",
      readFirstTouch: () => ({ ...campaign }),
      markPending: async () => undefined,
      submit,
    });
    expect(legacy.get("analytics_first_touch")).toBe(JSON.stringify(campaign));
    expect(legacy.get("analytics_first_touch_captured_at")).toBeNull();
    const refused = new FormData();
    refused.set("analytics_first_touch_captured_at", at);
    await submitOnboardingWithSignupConsent(refused, {
      readChoice: () => "refused",
      readFirstTouch: () => ({ ...campaign, captured_at: at }),
      markPending: async () => undefined,
      submit,
    });
    expect(refused.get("analytics_first_touch_captured_at")).toBeNull();
  });
});

describe("a landing path alone is not a campaign (Codex P2, 2026-12-05)", () => {
  const sql = read(MIGRATION);
  it("the real campaign keys are the four utm keys; landing_path and referrer_host are context only", () => {
    const m = /v_real_campaign_keys constant text\[\] :=\s+array\[([^\]]*)\]/.exec(sql);
    expect(m).not.toBeNull();
    const keys = m![1]!.split(",").map((k) => k.trim().replace(/'/g, ""));
    expect(keys).toEqual(["utm_source", "utm_medium", "utm_campaign", "utm_content"]);
    expect(keys).not.toContain("landing_path");
    expect(keys).not.toContain("referrer_host");
  });
  it("a campaign_source is given only to a source with a real key; context-only keys never win", () => {
    expect(sql).toMatch(
      /if v_acct \?\| v_real_campaign_keys then\s+v_campaign := v_acct;\s+v_campaign_src := 'account';\s+elsif v_caller \?\| v_real_campaign_keys then\s+v_campaign := v_caller;\s+v_campaign_src := 'first_touch';\s+elsif v_acct <> '\{\}'::jsonb then\s+v_campaign := v_acct;\s+elsif v_caller <> '\{\}'::jsonb then\s+v_campaign := v_caller;\s+end if;/,
    );
  });
});

describe("the onboarding redirect never waits on the signup recording (Codex P3, 2026-12-05)", () => {
  const onboarding = read(join(WEB, "lib", "auth", "actions.ts"));
  const pkg = JSON.parse(read(join(WEB, "package.json"))) as { dependencies: Record<string, string> };
  it("the recording runs inside after() (next/server); nothing on the redirect path awaits it", () => {
    // after() is stable from Next 15.1; this app runs 15.5.
    const [major, minor] = pkg.dependencies.next!.replace(/^[^\d]*/, "").split(".").map(Number);
    expect(major! > 15 || (major === 15 && minor! >= 1)).toBe(true);
    expect(onboarding).toContain('import { after } from "next/server";');
    const fn = onboarding.slice(onboarding.indexOf("export async function completeOnboarding"));
    const code = fn.slice(0, fn.indexOf("\n}\n")).replace(/^\s*\/\/.*$/gm, "");
    const gate = code.indexOf('if (analyticsConsent === "granted") {');
    const afterAt = code.indexOf("after(async () => {", gate);
    const recorded = code.indexOf("await recordSignupCompleted(");
    expect(gate).toBeGreaterThan(0);
    expect(afterAt).toBeGreaterThan(gate);
    // The only recorder call is inside the after() callback.
    expect(recorded).toBeGreaterThan(afterAt);
    expect(code.match(/recordSignupCompleted\(/g)).toHaveLength(1);
    const callbackEnd = code.indexOf("\n    });", afterAt);
    expect(callbackEnd).toBeGreaterThan(recorded);
    // After the callback: the revalidation and the redirects, nothing awaited on telemetry.
    const rest = code.slice(callbackEnd);
    expect(rest).toContain("redirect(");
    expect(rest).not.toMatch(/recordSignupCompleted|signupOutcome|await\s+after/);
    expect(code.slice(gate, afterAt)).not.toMatch(/\bawait\b/);
  });
});

describe("the pending marker re-checks consent right before it is written (Codex P3)", () => {
  const install = () => {
    const map = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: { setItem: (k: string, v: string) => void map.set(k, v), getItem: (k: string) => map.get(k) ?? null },
    };
    return map;
  };
  it("a refusal given during the key lookup writes nothing", async () => {
    const map = install();
    try {
      let yes = true;
      await markSignupRepairPending({
        consent: () => yes,
        readKey: async () => {
          yes = false; // withdrawn while the session was read
          return "lm.funnel.signup_repair.abc";
        },
      });
      expect(map.size).toBe(0);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });
  it("a yes that holds writes the pending marker", async () => {
    const map = install();
    try {
      await markSignupRepairPending({ consent: () => true, readKey: async () => "lm.funnel.signup_repair.abc" });
      expect(map.get("lm.funnel.signup_repair.abc")).toBe(SIGNUP_REPAIR_PENDING);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });
});

describe("the settled marker goes to the account the server settled (Codex P2 round 11)", () => {
  const memoryStorage = () => {
    const map = new Map<string, string>();
    return {
      map,
      storage: {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => void map.set(k, v),
        removeItem: (k: string) => void map.delete(k),
      },
    };
  };
  it("the server's account key is the browser's key for the same id", async () => {
    const g = globalThis as { window?: unknown };
    g.window = { crypto: globalThis.crypto };
    try {
      for (const id of ["acct-r", "5c0e0000-0000-4000-8000-0000000000a1"]) {
        const browser = await signupRepairKeyFor(id);
        expect(browser).toBe(`${SIGNUP_REPAIR_KEY_PREFIX}${signupRepairAccountKey(id)}`);
        expect(signupRepairKeyFromAnswer(signupRepairAccountKey(id))).toBe(browser);
      }
    } finally {
      delete g.window;
    }
    expect(signupRepairAccountKey("acct-r")).toMatch(/^[0-9a-f]{24}$/);
    expect(signupRepairAccountKey("acct-r")).not.toContain("acct-r");
    for (const bad of [null, undefined, "", "acct-r", "ABCDEF0123456789abcdef01", "0".repeat(25), 7]) {
      expect(signupRepairKeyFromAnswer(bad)).toBeNull();
    }
  });
  it("the repair action answers with the account it authenticated", async () => {
    const { repairSignupCompleted } = await import("./signup-completed-actions");
    repairIo.onboardedAt = new Date(Date.now() - 86_400_000).toISOString();
    repairIo.recorder = vi.fn().mockResolvedValue(ok);
    await expect(repairSignupCompleted("granted")).resolves.toEqual({
      result: "done",
      account: signupRepairAccountKey("acct-r"),
    });
    // No yes: nothing read, no account.
    await expect(repairSignupCompleted("none")).resolves.toEqual({ result: "done", account: null });
  });
  it("account switched in another tab while the call ran: B's marker is settled, A's is not", async () => {
    const { map, storage } = memoryStorage();
    const keyA = `${SIGNUP_REPAIR_KEY_PREFIX}${signupRepairAccountKey("acct-a")}`;
    const keyB = `${SIGNUP_REPAIR_KEY_PREFIX}${signupRepairAccountKey("acct-b")}`;
    map.set(keyA, SIGNUP_REPAIR_PENDING);
    const ask = vi.fn().mockResolvedValue({ result: "done", account: signupRepairAccountKey("acct-b") });
    await repairSignupOncePerAccount({ readKey: async () => keyA, consent: () => true, storage: () => storage, ask });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(map.get(keyA)).toBe(SIGNUP_REPAIR_PENDING);
    expect(map.get(keyB)).toBe(SIGNUP_REPAIR_SETTLED);
    // A's repair is still asked on A's next visit.
    const askAgain = vi.fn().mockResolvedValue({ result: "done", account: signupRepairAccountKey("acct-a") });
    await repairSignupOncePerAccount({ readKey: async () => keyA, consent: () => true, storage: () => storage, ask: askAgain });
    expect(askAgain).toHaveBeenCalledTimes(1);
    expect(map.get(keyA)).toBe(SIGNUP_REPAIR_SETTLED);
  });
  it("no account in the answer, a retry, or a refusal meanwhile: no marker", async () => {
    for (const [answer, yesAfter] of [
      [{ result: "done", account: null }, true],
      [{ result: "retry", account: signupRepairAccountKey("acct-a") }, true],
      [{ result: "done", account: signupRepairAccountKey("acct-a") }, false],
    ] as const) {
      const { map, storage } = memoryStorage();
      let yes = true;
      await repairSignupOncePerAccount({
        readKey: async () => null,
        consent: () => yes,
        storage: () => storage,
        ask: async () => {
          yes = yesAfter;
          return answer;
        },
      });
      expect(map.size).toBe(0);
    }
  });
  it("a settled marker of the session's account stops the call; the retired device-wide marker is removed", async () => {
    const { map, storage } = memoryStorage();
    const key = `${SIGNUP_REPAIR_KEY_PREFIX}${signupRepairAccountKey("acct-a")}`;
    map.set(key, SIGNUP_REPAIR_SETTLED);
    map.set("lm.funnel.signup_repair", "1");
    const ask = vi.fn();
    await repairSignupOncePerAccount({ readKey: async () => key, consent: () => true, storage: () => storage, ask });
    expect(ask).not.toHaveBeenCalled();
    expect(map.has("lm.funnel.signup_repair")).toBe(false);
  });
});

describe("the repair never runs ahead of the completing request's own write (Codex P2, round 23)", () => {
  it("isSignupRepairTooEarly: less than five minutes after onboarding (or a future time) is too early", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(SIGNUP_REPAIR_GRACE_MS).toBe(5 * 60_000);
    expect(SIGNUP_REPAIR_GRACE_MS).toBeGreaterThan(SIGNUP_RECORD_TOTAL_BUDGET_MS);
    expect(isSignupRepairTooEarly("2026-12-10T12:00:00Z", now)).toBe(true);
    expect(isSignupRepairTooEarly("2026-12-10T11:55:00.001Z", now)).toBe(true);
    expect(isSignupRepairTooEarly("2026-12-10T12:00:30Z", now)).toBe(true);
    expect(isSignupRepairTooEarly("2026-12-10T11:55:00Z", now)).toBe(false);
    expect(isSignupRepairTooEarly("2026-12-09T12:00:00Z", now)).toBe(false);
    expect(isSignupRepairTooEarly(null, now)).toBe(false);
    expect(isSignupRepairTooEarly("not a date", now)).toBe(false);
  });
  it("inside the grace the repair answers retry_later and the recorder is never called", async () => {
    const { repairSignupCompleted } = await import("./signup-completed-actions");
    const recorder = vi.fn().mockResolvedValue(ok);
    repairIo.recorder = recorder;
    repairIo.onboardedAt = new Date(Date.now() - 60_000).toISOString();
    const early = await repairSignupCompleted("granted");
    expect(early).toMatchObject({ result: "retry_later", account: signupRepairAccountKey("acct-r") });
    // The time left in the grace rides along, so the device retries once at its end.
    expect(early.retryAfterMs).toBeGreaterThan(SIGNUP_REPAIR_GRACE_MS - 60_000 - 5_000);
    expect(early.retryAfterMs).toBeLessThanOrEqual(SIGNUP_REPAIR_GRACE_MS - 60_000);
    expect(recorder).not.toHaveBeenCalled();
    // Past the grace the same call writes.
    repairIo.onboardedAt = new Date(Date.now() - SIGNUP_REPAIR_GRACE_MS - 1000).toISOString();
    await expect(repairSignupCompleted("granted")).resolves.toMatchObject({ result: "done" });
    expect(recorder).toHaveBeenCalledTimes(1);
  });
  it("eligibility precedes the grace: a future-dated or too-old profile is settled, never retry_later (Codex P3, round 26)", async () => {
    const { repairSignupCompleted } = await import("./signup-completed-actions");
    const recorder = vi.fn().mockResolvedValue(ok);
    repairIo.recorder = recorder;
    // Dated 10 minutes in the future: outside the window, settled at once.
    repairIo.onboardedAt = new Date(Date.now() + 10 * 60_000).toISOString();
    const future = await repairSignupCompleted("granted");
    expect(future).toMatchObject({ result: "done", account: signupRepairAccountKey("acct-r") });
    expect(future.retryAfterMs).toBeUndefined();
    // Too old: settled.
    repairIo.onboardedAt = new Date(Date.now() - (SIGNUP_RECORD_WINDOW_DAYS + 1) * 86_400_000).toISOString();
    await expect(repairSignupCompleted("granted")).resolves.toMatchObject({ result: "done" });
    expect(recorder).not.toHaveBeenCalled();
    // Within the clock tolerance (30 s ahead) it is still in the window, so the grace applies.
    repairIo.onboardedAt = new Date(Date.now() + 30_000).toISOString();
    await expect(repairSignupCompleted("granted")).resolves.toMatchObject({ result: "retry_later" });
    expect(recorder).not.toHaveBeenCalled();
    const code = read(join(WEB, "lib", "telemetry", "signup-completed-actions.ts"));
    expect(code.indexOf("if (!isWithinSignupRecordWindow(onboardedAt))")).toBeLessThan(
      code.indexOf("if (isSignupRepairTooEarly(onboardedAt))"),
    );
  });
  it("retry_later keeps the device marker PENDING, never settled; a later done settles it", async () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };
    const key = `${SIGNUP_REPAIR_KEY_PREFIX}${signupRepairAccountKey("acct-a")}`;
    const later = vi.fn().mockResolvedValue({ result: "retry_later", account: signupRepairAccountKey("acct-a") });
    await repairSignupOncePerAccount({ readKey: async () => key, consent: () => true, storage: () => storage, ask: later });
    expect(map.get(key)).toBe(SIGNUP_REPAIR_PENDING);
    // The next visit asks again (pending never stops it) and settles on done.
    const done = vi.fn().mockResolvedValue({ result: "done", account: signupRepairAccountKey("acct-a") });
    await repairSignupOncePerAccount({ readKey: async () => key, consent: () => true, storage: () => storage, ask: done });
    expect(done).toHaveBeenCalledTimes(1);
    expect(map.get(key)).toBe(SIGNUP_REPAIR_SETTLED);
    // A refusal given while the call ran: no marker at all.
    map.clear();
    let yes = true;
    await repairSignupOncePerAccount({
      readKey: async () => null,
      consent: () => yes,
      storage: () => storage,
      ask: async () => {
        yes = false;
        return { result: "retry_later", account: signupRepairAccountKey("acct-a") };
      },
    });
    expect(map.size).toBe(0);
  });
});

describe("retry_later schedules ONE retry at the grace end (Codex P2, 2026-12-05)", () => {
  const fakeTimers = () => {
    let t = 0;
    const timers = new Map<number, { at: number; fn: () => void }>();
    let next = 1;
    return {
      t: () => t,
      advance(ms: number) {
        t += ms;
        for (const [h, x] of [...timers]) {
          if (x.at <= t) {
            timers.delete(h);
            x.fn();
          }
        }
      },
      count: () => timers.size,
      impl: {
        setTimeout: (fn: () => void, ms: number) => {
          const h = next++;
          timers.set(h, { at: t + ms, fn });
          return h;
        },
        clearTimeout: (h: unknown) => void timers.delete(h as number),
        now: () => t,
      },
    };
  };
  it("the device's cap equals the server's grace", () => {
    expect(SIGNUP_REPAIR_RETRY_MAX_MS).toBe(SIGNUP_REPAIR_GRACE_MS);
  });
  it("the server reports the time left in the grace, clamped", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(signupRepairGraceRemainingMs("2026-12-10T11:59:00Z", now)).toBe(SIGNUP_REPAIR_GRACE_MS - 60_000);
    expect(signupRepairGraceRemainingMs("2026-12-10T11:00:00Z", now)).toBe(0);
    expect(signupRepairGraceRemainingMs("2026-12-10T12:10:00Z", now)).toBe(SIGNUP_REPAIR_GRACE_MS);
    expect(signupRepairGraceRemainingMs("not a date", now)).toBe(0);
  });
  it("the delay is the reported grace plus a small jitter; none reported means the whole grace", () => {
    expect(signupRepairRetryDelayMs(60_000, () => 0)).toBe(60_000 + SIGNUP_REPAIR_RETRY_JITTER_MIN_MS);
    expect(signupRepairRetryDelayMs(60_000, () => 1)).toBe(
      60_000 + SIGNUP_REPAIR_RETRY_JITTER_MIN_MS + SIGNUP_REPAIR_RETRY_JITTER_SPAN_MS,
    );
    expect(signupRepairRetryDelayMs(undefined, () => 0)).toBe(SIGNUP_REPAIR_RETRY_MAX_MS + SIGNUP_REPAIR_RETRY_JITTER_MIN_MS);
    expect(signupRepairRetryDelayMs(10 * SIGNUP_REPAIR_RETRY_MAX_MS, () => 0)).toBe(
      SIGNUP_REPAIR_RETRY_MAX_MS + SIGNUP_REPAIR_RETRY_JITTER_MIN_MS,
    );
    expect(signupRepairRetryDelayMs(-5, () => 0)).toBe(SIGNUP_REPAIR_RETRY_JITTER_MIN_MS);
  });
  it("retry_later schedules one retry; the retry settles the marker; done or a refusal schedules nothing", async () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };
    const key = `${SIGNUP_REPAIR_KEY_PREFIX}${signupRepairAccountKey("acct-a")}`;
    const clock = fakeTimers();
    const answers = [
      { result: "retry_later" as const, account: signupRepairAccountKey("acct-a"), retryAfterMs: 30_000 },
      { result: "done" as const, account: signupRepairAccountKey("acct-a") },
    ];
    const ask = vi.fn(async () => answers.shift()!);
    const runs: Promise<void>[] = [];
    const run = () =>
      runs.push(
        repairSignupOncePerAccount({ readKey: async () => key, consent: () => true, storage: () => storage, ask, scheduleRetry }),
      );
    const retry = createSignupRepairRetry(run, clock.impl);
    retry.attach();
    const scheduleRetry = vi.fn((ms: number) => retry.schedule(ms));
    run();
    await Promise.all(runs);
    expect(map.get(key)).toBe(SIGNUP_REPAIR_PENDING);
    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    const delay = scheduleRetry.mock.calls[0]![0];
    expect(delay).toBeGreaterThanOrEqual(30_000 + SIGNUP_REPAIR_RETRY_JITTER_MIN_MS);
    expect(delay).toBeLessThanOrEqual(30_000 + SIGNUP_REPAIR_RETRY_JITTER_MIN_MS + SIGNUP_REPAIR_RETRY_JITTER_SPAN_MS);
    expect(clock.count()).toBe(1);
    expect(retry.runIfDue()).toBe(false);
    clock.advance(delay - 1);
    expect(ask).toHaveBeenCalledTimes(1);
    clock.advance(1);
    await Promise.all(runs);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(map.get(key)).toBe(SIGNUP_REPAIR_SETTLED);
    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    expect(retry.pending()).toBe(false);
    // A refusal given while the call ran: nothing scheduled.
    map.clear();
    let yes = true;
    const none = vi.fn();
    await repairSignupOncePerAccount({
      readKey: async () => null,
      consent: () => yes,
      storage: () => storage,
      ask: async () => {
        yes = false;
        return { result: "retry_later", account: signupRepairAccountKey("acct-a"), retryAfterMs: 1 };
      },
      scheduleRetry: none,
    });
    expect(none).not.toHaveBeenCalled();
  });
  it("a single timer: a newer schedule replaces it; a due retry runs on visibility/navigation; unmount cancels", () => {
    const clock = fakeTimers();
    const run = vi.fn();
    const retry = createSignupRepairRetry(run, clock.impl);
    retry.attach();
    retry.schedule(10_000);
    retry.schedule(20_000);
    expect(clock.count()).toBe(1);
    clock.advance(10_000);
    expect(run).not.toHaveBeenCalled();
    // A throttled background timer: the page comes back after the due time.
    clock.impl.setTimeout = () => 0; // nothing fires on its own any more
    retry.schedule(5_000);
    clock.advance(6_000);
    expect(run).not.toHaveBeenCalled();
    expect(retry.runIfDue()).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(retry.runIfDue()).toBe(false);
    retry.schedule(5_000);
    retry.cancel();
    clock.advance(10_000);
    expect(retry.runIfDue()).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("an answer that arrives after the unmount schedules no retry; a timer left over runs nothing (Codex P3, round 26)", async () => {
    const clock = fakeTimers();
    const run = vi.fn();
    const retry = createSignupRepairRetry(run, clock.impl);
    // Nothing mounted: schedule is a no-op.
    retry.schedule(1_000);
    expect(retry.pending()).toBe(false);
    expect(clock.count()).toBe(0);
    // Mounted, the repair is in flight; the page unmounts before the answer.
    const detach = retry.attach();
    let answer!: (a: { result: "retry_later"; account: string; retryAfterMs: number }) => void;
    const inFlight = repairSignupOncePerAccount({
      readKey: async () => null,
      consent: () => true,
      storage: () => null,
      ask: () => new Promise((r) => (answer = r)),
      scheduleRetry: (ms) => retry.schedule(ms),
    });
    await Promise.resolve();
    detach();
    detach(); // idempotent
    answer({ result: "retry_later", account: signupRepairAccountKey("acct-a"), retryAfterMs: 1_000 });
    await inFlight;
    expect(retry.pending()).toBe(false);
    expect(clock.count()).toBe(0);
    clock.advance(60_000);
    expect(retry.runIfDue()).toBe(false);
    expect(run).not.toHaveBeenCalled();
    // A timer scheduled while mounted that fires after the unmount runs nothing.
    const again = retry.attach();
    clock.impl.clearTimeout = () => undefined; // the timer survives the unmount
    retry.schedule(1_000);
    again();
    clock.advance(2_000);
    expect(run).not.toHaveBeenCalled();
    const beacon = read(join(WEB, "components", "app", "session-telemetry.tsx"));
    expect(beacon).toContain("const detachRetry = signupRepairRetry.attach();");
    expect(beacon).toContain("detachRetry();");
  });
  it("SessionTelemetry wires the retry, the visibility re-run, the navigation re-run and the unmount cancel", () => {
    const beacon = read(join(WEB, "components", "app", "session-telemetry.tsx"));
    expect(beacon).toContain("scheduleRetry: (delayMs) => signupRepairRetry.schedule(delayMs),");
    expect(beacon).toContain('if (document.visibilityState === "visible") signupRepairRetry.runIfDue();');
    expect(beacon).toContain("signupRepairRetry.cancel();");
    expect(beacon).toMatch(/useEffect\(\(\) => \{\s+if \(signupRepair\) signupRepairRetry\.runIfDue\(\);\s+\}, \[pathname, signupRepair\]\);/);
  });
});

describe("a repaired row stores no locale or build (Codex P3 round 11)", () => {
  it("the repair passes signupRepaired; the onboarding write does not", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await recordSignupCompleted({ email: "a@local.test" }, false, "granted", { record, repaired: true });
    expect(record.mock.calls[0]![1]).toMatchObject({ signupRepaired: true });
    const plain = vi.fn().mockResolvedValue(ok);
    await recordSignupCompleted({ email: "a@local.test" }, false, "granted", { record: plain });
    expect(plain.mock.calls[0]![1]).not.toHaveProperty("signupRepaired");
    const funnel = read(join(WEB, "lib", "telemetry", "server-funnel.ts"));
    expect(funnel).toContain("...(opts.signupRepaired === true ? { signupRepaired: true } : {}),");
  });
});

/**
 * THE COOKIE / STORAGE NOTICE is legal text (lib/guards/legal-texts-unchanged.test.ts,
 * owner decision on #3388): it changes only in a PR made for that legal
 * change. Its update for the keys this change writes is the dedicated legal
 * PR #4015 (branch docs/cc/storage-notice-signup-markers).
 * ENFORCED DEPENDENCY (Codex P2, 2026-12-05, round 26): these pins are NOT
 * skipped. Deploying this change without #4015 would write a device marker
 * the notice does not list, so this suite FAILS until #4015 is on the branch:
 * merge #4015 first, then merge main into this branch (the same pattern as
 * the #4003 precondition of migration 20261208190000).
 */
const NOTICE_MESSAGES = join(WEB, "messages");

describe("the cookie notice lists the storage keys the code uses today (Codex P2 round 11; requires #4015 merged first)", () => {
  const MESSAGES = NOTICE_MESSAGES;
  const files = readdirSync(MESSAGES).filter((f) => f.endsWith(".json"));
  type Catalog = { legal?: { cookies?: { analyticsItems?: { name: string; purpose: string }[] } } };
  it("every catalog with the notice names the per-account repair marker, never the retired one", () => {
    const withNotice = files.filter((f) => (JSON.parse(read(join(MESSAGES, f))) as Catalog).legal?.cookies?.analyticsItems);
    // Every routed locale carries the notice.
    for (const loc of activeLocales) expect(withNotice).toContain(`${loc}.json`);
    for (const loc of withNotice) {
      const items = (JSON.parse(read(join(MESSAGES, loc))) as Catalog).legal!.cookies!.analyticsItems!;
      const text = JSON.stringify(items);
      expect(text, loc).not.toContain("signup_pending");
      const named = items.flatMap((i) => [...i.name.matchAll(/lm\.[a-z]+\.(?:[a-z_]+(?:\.\*)?|<event>)/g)].map((m) => m[0])).sort();
      expect(named, loc).toEqual([
        "lm.attr.first",
        "lm.funnel.<event>",
        "lm.funnel.landing_fired",
        "lm.funnel.last_seen_day",
        "lm.funnel.login_succeeded",
        "lm.funnel.signup_repair.*",
        "lm.pilot.session",
      ]);
      // A per-page count-once marker is shown by example (Codex P2, 2026-12-05).
      expect(text, loc).toContain("lm.funnel.pricing_viewed.pricing");
      // No wildcard that would put the browser-storage repair marker under "tab storage".
      expect(text, loc).not.toContain("(lm.funnel.*)");
    }
    for (const f of files) expect(read(join(MESSAGES, f)), f).not.toContain("signup_pending");
    // The marker means "this browser finished checking the account's sign-up
    // (counted or not countable)", not "counted" (Codex P3 round 12).
    const en = JSON.stringify((JSON.parse(read(join(MESSAGES, "en.json"))) as Catalog).legal!.cookies!.analyticsItems);
    expect(en).toContain("finished checking its sign-up (counted, or not countable)");
    // ...and the PENDING state the wizard writes before the submit (Codex P2, 2026-12-05).
    expect(en).toContain("or that the check is still pending");
    expect(en).not.toContain("whether its sign-up has been counted");
  });
});

describe("the storage keys the code writes (code side of the storage notice; always pinned)", () => {
  const MESSAGES = NOTICE_MESSAGES;
  const files = readdirSync(MESSAGES).filter((f) => f.endsWith(".json"));
  type Catalog = { legal?: { cookies?: { analyticsItems?: { name: string; purpose: string }[] } } };
  it("the keys the code writes", () => {
    const marker = read(join(WEB, "lib", "telemetry", "signup-repair-marker.ts"));
    expect(marker).toContain(`export const SIGNUP_REPAIR_KEY_PREFIX = "lm.funnel.signup_repair.";`);
    const beacon = read(join(WEB, "components", "app", "session-telemetry.tsx"));
    expect(beacon).toContain('"lm.funnel.login_succeeded"');
    expect(beacon).toContain('"lm.funnel.last_seen_day"');
    expect(read(join(WEB, "components", "app", "marketing-funnel-beacon.tsx"))).toContain('"lm.funnel.landing_fired"');
  });
  it("the notice names EXACTLY the lm.funnel.* keys the code writes (scan, Codex P2 2026-12-05)", () => {
    // Every lm.funnel.* key literal or template in the app's source (tests
    // excluded). A key the code only REMOVES (a retired marker) is listed
    // in RETIRED and must not be named.
    const RETIRED = new Set(["lm.funnel.signup_pending", "lm.funnel.signup_repair"]);
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== "node_modules" && e.name !== ".next") walk(p);
        } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
          sources.push(p);
        }
      }
    };
    for (const d of ["app", "components", "lib"]) walk(join(WEB, d));
    const found = new Set<string>();
    for (const f of sources) {
      const src = read(f);
      for (const m of src.matchAll(/["'`](lm\.funnel\.[A-Za-z0-9_.]*)(\$\{)?/g)) {
        const literal = m[1]!;
        if (literal === "lm.funnel.") {
          // `lm.funnel.${event}…` is the per-event count-once marker; a bare
          // "lm.funnel." is the consent module's removal prefix, not a key.
          if (m[2]) found.add("lm.funnel.<event>");
        } else if (literal.endsWith(".")) {
          // A prefix (+ a computed suffix): one notice entry, `prefix.*`.
          found.add(`${literal}*`);
        } else if (!RETIRED.has(literal)) {
          found.add(literal);
        }
      }
    }
    expect([...found].sort()).toEqual([
      "lm.funnel.<event>",
      "lm.funnel.landing_fired",
      "lm.funnel.last_seen_day",
      "lm.funnel.login_succeeded",
      "lm.funnel.signup_repair.*",
    ]);
    // The notice names exactly these (requires #4015, enforced).
    for (const f of files) {
      const items = (JSON.parse(read(join(MESSAGES, f))) as Catalog).legal?.cookies?.analyticsItems;
      if (!items) continue;
      const named = new Set(
        items.flatMap((i) => [...i.name.matchAll(/lm\.funnel\.(?:[a-z_]+(?:\.\*)?|<event>)/g)].map((m) => m[0])),
      );
      expect([...named].sort(), f).toEqual([...found].sort());
    }
    // The repair marker's two written values, both described.
    const marker = read(join(WEB, "lib", "telemetry", "signup-repair-marker.ts"));
    expect(marker).toContain('export const SIGNUP_REPAIR_SETTLED = "1";');
    expect(marker).toContain('export const SIGNUP_REPAIR_PENDING = "pending";');
  }, 60_000);
  it("the public policy drafts name the current marker too (requires #4015 merged first)", () => {
    const dir = join(REPO, "docs", "legal", "gdpr-2026-10-15", "public");
    const docs = readdirSync(dir).filter((f) => f.startsWith("cookie-and-storage-policy-v2."));
    expect(docs.length).toBeGreaterThan(0);
    for (const loc of docs) {
      const doc = read(join(dir, loc));
      expect(doc, loc).not.toContain("signup_pending");
      expect(doc, loc).toContain("`lm.funnel.signup_repair.<hash>`");
      expect(doc, loc).toContain("`pricing_viewed.pricing`");
    }
  });
});
