import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import type { RecordPilotEventResult } from "./actions";
import {
  SIGNUP_COMPLETED_SOURCE,
  SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS,
  SIGNUP_RECORD_WINDOW_DAYS,
  isRetryableSignupCompletedFailure,
  isWithinSignupRecordWindow,
  parseAnalyticsConsent,
  recordSignupCompleted,
  shouldRecordSignupCompleted,
} from "./signup-completed";

const WEB = resolve(__dirname, "..", "..");
const REPO = resolve(WEB, "..", "..");
const read = (p: string) => readFileSync(p, "utf8");
const MIGRATION = join(REPO, "supabase", "migrations", "20261204150000_signup_completed_once_per_account.sql");
const ROLLBACK = join(REPO, "supabase", "rollbacks", "20261204150000_signup_completed_once_per_account.down.sql");
const REGRESSION = join(REPO, "supabase", "tests", "20261204150000_signup_completed_once_per_account_regression.sql");
const DEDUPE_BEFORE = join(REPO, "supabase", "tests", "20261204150000_signup_completed_once_per_account_dedupe_before.sql");
const DEDUPE_AFTER = join(REPO, "supabase", "tests", "20261204150000_signup_completed_once_per_account_dedupe_after.sql");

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
  it("accepts the 7 days after onboarding, the same bound as the database", () => {
    expect(SIGNUP_RECORD_WINDOW_DAYS).toBe(7);
    expect(isWithinSignupRecordWindow("2026-12-10T11:59:00Z", now)).toBe(true);
    expect(isWithinSignupRecordWindow("2026-12-03T12:00:01Z", now)).toBe(true);
    expect(isWithinSignupRecordWindow("2026-12-03T11:59:00Z", now)).toBe(false);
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
  it("never retries a refused local origin, nor a success", () => {
    expect(isRetryableSignupCompletedFailure(fail("local", "non_production_origin"))).toBe(false);
    expect(isRetryableSignupCompletedFailure(ok)).toBe(false);
  });
});

describe("recordSignupCompleted", () => {
  it("writes ONE server row: signup_completed, server:signup, consent granted, no client surface", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await expect(recordSignupCompleted(person, false, "granted", record)).resolves.toBe("recorded");
    expect(record).toHaveBeenCalledTimes(1);
    const [event, opts] = record.mock.calls[0];
    expect(event).toBe("signup_completed");
    expect(opts).toEqual({ source: SIGNUP_COMPLETED_SOURCE, route: "/onboarding", result: "info", analyticsConsent: "granted" });
    // The surface is written by the database from the account's first identity.
    expect(JSON.stringify(opts)).not.toMatch(/surface/);
  });
  it("without a yes, nothing is attempted (and so nothing, not even a stale campaign, is read)", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await expect(recordSignupCompleted(person, false, "refused", record)).resolves.toBe("skipped");
    await expect(recordSignupCompleted(person, false, "none", record)).resolves.toBe("skipped");
    expect(record).not.toHaveBeenCalled();
  });
  it("writes nothing for a re-submit or a synthetic identity", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await expect(recordSignupCompleted(person, true, "granted", record)).resolves.toBe("skipped");
    await expect(recordSignupCompleted({ email: "qa.invited@labourmarket.ai" }, false, "granted", record)).resolves.toBe("skipped");
    expect(record).not.toHaveBeenCalled();
  });
  it("tries a failed write once more, and only once", async () => {
    const record = vi.fn().mockResolvedValueOnce(fail("fetch failed")).mockResolvedValueOnce(ok);
    await expect(recordSignupCompleted(person, false, "granted", record)).resolves.toBe("recorded");
    expect(record).toHaveBeenCalledTimes(2);
    const always = vi.fn().mockResolvedValue(fail("fetch failed"));
    await expect(recordSignupCompleted(person, false, "granted", always)).resolves.toBe("failed");
    expect(always).toHaveBeenCalledTimes(2);
  });
  it("gives each attempt an explicit timeout (2 s), so onboarding never hangs on telemetry", async () => {
    expect(SIGNUP_RECORD_ATTEMPT_TIMEOUT_MS).toBe(2000);
    const hang = vi.fn().mockImplementation(() => new Promise<RecordPilotEventResult>(() => undefined));
    await expect(recordSignupCompleted(person, false, "granted", hang, 5)).resolves.toBe("failed");
    expect(hang).toHaveBeenCalledTimes(2);
  });
  it("does not retry when the database refuses", async () => {
    const record = vi.fn().mockResolvedValue(fail("signup_completed_refused"));
    await expect(recordSignupCompleted(person, false, "granted", record)).resolves.toBe("refused");
    expect(record).toHaveBeenCalledTimes(1);
  });
  it("never throws, so onboarding cannot fail on telemetry", async () => {
    const record = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(recordSignupCompleted(person, false, "granted", record)).resolves.toBe("failed");
  });
});

describe("the onboarding action records it once, after the RPC, with the form's consent", () => {
  const actions = read(join(WEB, "lib", "auth", "actions.ts"));
  const wizard = read(join(WEB, "components", "app", "onboarding-wizard.tsx"));
  it("reads onboarded_at BEFORE complete_onboarding and records AFTER it succeeded", () => {
    const fn = actions.slice(actions.indexOf("export async function completeOnboarding"));
    const prior = fn.indexOf('.select("onboarded_at")');
    const rpc = fn.indexOf('supabase.rpc("complete_onboarding"');
    const thrown = fn.indexOf("throw new Error(`complete_onboarding RPC failed");
    const recorded = fn.indexOf(
      'await recordSignupCompleted(user, wasOnboarded, parseAnalyticsConsent(formData.get("analytics_consent")))',
    );
    expect(prior).toBeGreaterThan(0);
    expect(rpc).toBeGreaterThan(prior);
    expect(recorded).toBeGreaterThan(thrown);
  });
  it("the wizard sends the device's analytics choice with the form", () => {
    expect(wizard).toMatch(/form\.set\("analytics_consent", readAnalyticsConsent\(\)\?\.choice \?\? "none"\)/);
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
    expect(repair).toMatch(/^"use server";/);
    const noYes = repair.indexOf('if (consent !== "granted") return "done";');
    expect(noYes).toBeGreaterThan(0);
    expect(repair.indexOf("createClient()")).toBeGreaterThan(noYes);
    expect(repair).toContain("isWithinSignupRecordWindow(onboardedAt)");
    expect(repair).toContain("recordSignupCompleted(user, false, consent)");
    expect(repair).not.toMatch(/\.from\("pilot_events"\)/);
  });
  it("is asked only after an explicit yes, once per device until settled", () => {
    const yes = beacon.indexOf("if (!hasAnalyticsConsent()) return;");
    const call = beacon.indexOf('repairSignupCompleted("granted")');
    expect(yes).toBeGreaterThan(0);
    expect(call).toBeGreaterThan(yes);
    // The marker is an analytics item: purged with the rest on a refusal.
    expect(beacon).toContain('"lm.funnel.signup_repair"');
  });
});

describe("the signup monitor compares two consent-gated counts", () => {
  it("registration_started is sent only by the consent-gated client pipe; signup_completed only on a yes", () => {
    const task = read(join(WEB, "lib", "telemetry", "task.ts"));
    expect(task).toMatch(/function fire\([\s\S]*?if \(!hasAnalyticsConsent\(\)\) return;/);
    for (const rel of ["components/app/signup-form.tsx", "components/app/google-button.tsx"]) {
      expect(read(join(WEB, rel)), rel).toMatch(/trackFunnel\(FUNNEL_EVENTS\.registrationStarted/);
    }
    expect(shouldRecordSignupCompleted(person, false, "none")).toBe(false);
    const monitor = read(join(WEB, "lib", "ops", "product-monitor.ts"));
    expect(monitor).toContain("signup_completed / registration_started");
  });
});

describe("server funnel: a known refusal never reads the account's campaign", () => {
  const funnel = read(join(WEB, "lib", "telemetry", "server-funnel.ts"));
  const attribution = read(join(WEB, "lib", "telemetry", "analytics-attribution.ts"));
  const actionsSrc = read(join(WEB, "lib", "telemetry", "actions.ts"));
  it("decides before reading and passes the decision to both campaign sources", () => {
    expect(funnel).toMatch(/const withCampaign = opts\.analyticsConsent === undefined \|\| opts\.analyticsConsent === "granted";/);
    expect(funnel).toContain("analyticsAttributionMetadata({ campaign: withCampaign })");
    expect(funnel).toContain("omitAccountCampaign: true");
    expect(attribution).toMatch(/opts\.campaign === false \? Promise\.resolve\(\{\}\) : resolveFirstTouchAttribution\(\)/);
    expect(actionsSrc).toMatch(/input\.omitAccountCampaign !== true \? firstTouchFromUserMetadata/);
  });
});

describe("migration 20261204150000 (database half of exactly-once)", () => {
  const sql = read(MIGRATION);
  const code = sql.replace(/--[^\n]*/g, "");
  it("keys the unique index on the same pseudo-session the app writes", () => {
    expect(`server:${SIGNUP_COMPLETED_SOURCE}`).toBe("server:signup");
    expect(sql).toMatch(
      /create unique index if not exists uq_pilot_events_signup_completed_once\s+on public\.pilot_events \(profile_id\)\s+where event_name = 'signup_completed' and session_id = 'server:signup';/,
    );
    expect(sql).toMatch(/new\.session_id := 'server:signup';/);
  });
  it("dedupes earlier server rows BEFORE the index, non-destructively and only for this event", () => {
    const dedupe = code.indexOf("set session_id = 'server:signup:dup'");
    expect(dedupe).toBeGreaterThan(0);
    expect(dedupe).toBeLessThan(code.indexOf("create unique index"));
    const stmt = code.slice(code.indexOf("update public.pilot_events"), code.indexOf("create unique index"));
    expect(stmt).toMatch(/where e\.event_name = 'signup_completed'\s+and e\.session_id = 'server:signup'/);
    expect(stmt).toMatch(/row_number\(\) over \(partition by p\.profile_id order by p\.created_at asc, p\.id asc\)/);
    expect(stmt).toMatch(/where d\.rn > 1/);
    expect(code).not.toMatch(/\bdelete\s+from\b/i);
  });
  it("checks the caller's own account FIRST, before anything is read", () => {
    const fn = code.slice(code.indexOf("create or replace function public.pilot_events_signup_completed_guard"));
    const own = fn.indexOf("new.profile_id = v_uid");
    expect(own).toBeGreaterThan(0);
    expect(own).toBeLessThan(fn.indexOf("from public.profiles"));
    expect(own).toBeLessThan(fn.indexOf("from public.pilot_events"));
    expect(own).toBeLessThan(fn.indexOf("from auth.identities"));
    expect(fn).toMatch(/v_uid is null and coalesce\(v_role, 'service_role'\) = 'service_role'/);
    // NULL-safe: a NULL caller id (anon, a JWT without sub) is a refusal.
    expect(fn).toMatch(/or not coalesce\(\s+new\.profile_id = v_uid/);
  });
  it("answers every refusal with ONE generic error (no oracle)", () => {
    const raises = code.match(/raise exception '[^']+'/g) ?? [];
    expect(raises.length).toBe(3);
    expect(new Set(raises)).toEqual(new Set(["raise exception 'signup_completed_refused'"]));
    expect(code).not.toMatch(/errcode = '23505'/);
  });
  it("accepts only within 7 days of onboarding and labels from the first identity", () => {
    expect(sql).toMatch(/v_onboarded_at < now\(\) - interval '7 days'/);
    expect(sql).toMatch(/from auth\.identities i\s+where i\.user_id = new\.profile_id\s+order by i\.created_at asc/);
    expect(sql).toMatch(/v_provider in \('email', 'google', 'linkedin_oidc', 'facebook'\)/);
  });
  it("declares the dependency on #4003 (onboarded_at server-controlled) and the apply order", () => {
    expect(sql).toMatch(/PR #4003's migration 20261204070000 first/);
  });
  it("is a hardened definer that no client role can run, and fires only for this event", () => {
    expect(sql).toMatch(/security definer\s+set search_path = public, pg_temp/);
    for (const role of ["public", "anon", "authenticated"]) {
      expect(sql).toContain(`revoke all on function public.pilot_events_signup_completed_guard() from ${role};`);
    }
    expect(sql).toMatch(/when \(new\.event_name = 'signup_completed'\)/);
    expect(sql).not.toMatch(/\bexecute\s+(format|'|\w+\s*;)/i);
  });
  it("writes no pilot_events row from inside the database and changes no policy or table grant", () => {
    expect(code).not.toMatch(/insert\s+into\s+(public\.)?pilot_events/i);
    expect(code).not.toMatch(/\b(create|alter|drop)\s+policy\b/i);
    expect(code).not.toMatch(/\bgrant\b/i);
    expect(code).not.toMatch(/\bon\s+(table\s+)?public\.pilot_events\s+(to|from)\b/i);
  });
  it("ships a rollback and the regression and dedupe tests, wired into CI", () => {
    const down = read(ROLLBACK);
    expect(down).toMatch(/drop trigger if exists trg_pilot_events_signup_completed on public\.pilot_events;/);
    expect(down).toMatch(/drop function if exists public\.pilot_events_signup_completed_guard\(\);/);
    expect(down).toMatch(/drop index if exists public\.uq_pilot_events_signup_completed_once;/);
    const regression = read(REGRESSION);
    expect(regression).toMatch(/^begin;$/m);
    expect(regression.trimEnd()).toMatch(/rollback;$/);
    expect(regression).toMatch(/C10\. NO ORACLE/);
    expect(read(DEDUPE_BEFORE)).toMatch(/^begin;$/m);
    expect(read(DEDUPE_AFTER).trimEnd()).toMatch(/rollback;$/);
    const workflow = read(join(REPO, ".github", "workflows", "signup-isolated.yml"));
    expect(workflow).toContain("supabase/tests/20261204150000_signup_completed_once_per_account_regression.sql");
    expect(workflow).toMatch(
      /cat supabase\/tests\/20261204150000_signup_completed_once_per_account_dedupe_before\.sql \\\s+supabase\/migrations\/20261204150000_signup_completed_once_per_account\.sql \\\s+supabase\/tests\/20261204150000_signup_completed_once_per_account_dedupe_after\.sql/,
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
