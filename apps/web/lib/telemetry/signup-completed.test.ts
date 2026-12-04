import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import type { RecordPilotEventResult } from "./actions";
import {
  SIGNUP_COMPLETED_SOURCE,
  isRetryableSignupCompletedFailure,
  recordSignupCompleted,
  shouldRecordSignupCompleted,
} from "./signup-completed";

const WEB = resolve(__dirname, "..", "..");
const REPO = resolve(WEB, "..", "..");
const read = (p: string) => readFileSync(p, "utf8");
const MIGRATION = join(REPO, "supabase", "migrations", "20261204150000_signup_completed_once_per_account.sql");
const ROLLBACK = join(REPO, "supabase", "rollbacks", "20261204150000_signup_completed_once_per_account.down.sql");
const REGRESSION = join(REPO, "supabase", "tests", "20261204150000_signup_completed_once_per_account_regression.sql");

const person = { email: "someone@example.test", app_metadata: {} };
const ok: RecordPilotEventResult = { ok: true };
const fail = (message: string, code: "insert_failed" | "non_production_origin" = "insert_failed"): RecordPilotEventResult => ({
  ok: false,
  code,
  message,
});

describe("shouldRecordSignupCompleted", () => {
  it("records the first onboarding of a real account", () => {
    expect(shouldRecordSignupCompleted(person, false)).toBe(true);
  });
  it("never records a re-submit of an onboarded account", () => {
    expect(shouldRecordSignupCompleted(person, true)).toBe(false);
  });
  it("leaves an unknown prior state to the database's once-per-account rule", () => {
    expect(shouldRecordSignupCompleted(person, null)).toBe(true);
  });
  it("never records a synthetic QA identity (a production walk must not change the statistics)", () => {
    expect(shouldRecordSignupCompleted({ email: "qa.fresh+1@labourmarket.ai" }, false)).toBe(false);
    expect(shouldRecordSignupCompleted({ email: "x@example.test", app_metadata: { qa_synthetic: true } }, false)).toBe(false);
  });
});

describe("isRetryableSignupCompletedFailure", () => {
  it("retries a transport or server failure", () => {
    expect(isRetryableSignupCompletedFailure(fail("pilot_events insert rejected: fetch failed"))).toBe(true);
  });
  it("never retries a database refusal or a duplicate", () => {
    for (const m of [
      "pilot_events insert rejected: signup_completed_already_recorded",
      "pilot_events insert rejected: signup_completed_not_at_onboarding",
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
  it("writes ONE server row: signup_completed, server:signup, no client surface", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await expect(recordSignupCompleted(person, false, record)).resolves.toBe(true);
    expect(record).toHaveBeenCalledTimes(1);
    const [event, opts] = record.mock.calls[0];
    expect(event).toBe("signup_completed");
    expect(opts).toEqual({ source: SIGNUP_COMPLETED_SOURCE, route: "/onboarding", result: "info" });
    // The surface is written by the database from the account's first identity.
    expect(JSON.stringify(opts)).not.toMatch(/surface/);
  });
  it("writes nothing for a re-submit or a synthetic identity", async () => {
    const record = vi.fn().mockResolvedValue(ok);
    await expect(recordSignupCompleted(person, true, record)).resolves.toBe(false);
    await expect(recordSignupCompleted({ email: "qa.invited@labourmarket.ai" }, false, record)).resolves.toBe(false);
    expect(record).not.toHaveBeenCalled();
  });
  it("tries a failed write once more, and only once", async () => {
    const record = vi.fn().mockResolvedValueOnce(fail("fetch failed")).mockResolvedValueOnce(ok);
    await expect(recordSignupCompleted(person, false, record)).resolves.toBe(true);
    expect(record).toHaveBeenCalledTimes(2);
    const always = vi.fn().mockResolvedValue(fail("fetch failed"));
    await expect(recordSignupCompleted(person, false, always)).resolves.toBe(false);
    expect(always).toHaveBeenCalledTimes(2);
  });
  it("does not retry when the database says it is already recorded", async () => {
    const record = vi.fn().mockResolvedValue(fail("signup_completed_already_recorded"));
    await expect(recordSignupCompleted(person, false, record)).resolves.toBe(false);
    expect(record).toHaveBeenCalledTimes(1);
  });
  it("never throws, so onboarding cannot fail on telemetry", async () => {
    const record = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(recordSignupCompleted(person, false, record)).resolves.toBe(false);
  });
});

describe("the onboarding action records it once, after the RPC", () => {
  const actions = read(join(WEB, "lib", "auth", "actions.ts"));
  it("reads onboarded_at BEFORE complete_onboarding and records AFTER it succeeded", () => {
    const fn = actions.slice(actions.indexOf("export async function completeOnboarding"));
    const prior = fn.indexOf('.select("onboarded_at")');
    const rpc = fn.indexOf('supabase.rpc("complete_onboarding"');
    const thrown = fn.indexOf("throw new Error(`complete_onboarding RPC failed");
    const recorded = fn.indexOf("await recordSignupCompleted(user, wasOnboarded)");
    expect(prior).toBeGreaterThan(0);
    expect(rpc).toBeGreaterThan(prior);
    expect(recorded).toBeGreaterThan(thrown);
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

describe("migration 20261204150000 (database half of exactly-once)", () => {
  const sql = read(MIGRATION);
  it("keys the unique index on the same pseudo-session the app writes", () => {
    expect(`server:${SIGNUP_COMPLETED_SOURCE}`).toBe("server:signup");
    expect(sql).toMatch(
      /create unique index if not exists uq_pilot_events_signup_completed_once\s+on public\.pilot_events \(profile_id\)\s+where event_name = 'signup_completed' and session_id = 'server:signup';/,
    );
    expect(sql).toMatch(/new\.session_id := 'server:signup';/);
  });
  it("refuses outside the onboarding moment, refuses a second row, and labels from the first identity", () => {
    expect(sql).toMatch(/v_onboarded_at < now\(\) - interval '15 minutes'/);
    expect(sql).toMatch(/signup_completed_already_recorded'\s+using errcode = '23505'/);
    expect(sql).toMatch(/from auth\.identities i\s+where i\.user_id = new\.profile_id\s+order by i\.created_at asc/);
    expect(sql).toMatch(/v_provider in \('email', 'google', 'linkedin_oidc', 'facebook'\)/);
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
    const code = sql.replace(/--[^\n]*/g, "");
    expect(code).not.toMatch(/insert\s+into\s+(public\.)?pilot_events/i);
    expect(code).not.toMatch(/\b(create|alter|drop)\s+policy\b/i);
    expect(code).not.toMatch(/\bgrant\b/i);
    expect(code).not.toMatch(/\bon\s+(table\s+)?public\.pilot_events\s+(to|from)\b/i);
  });
  it("is not human-gate annotated (awaits the owner) and ships a rollback and a regression test", () => {
    expect(sql).not.toMatch(/@human-gate-approved/);
    const down = read(ROLLBACK);
    expect(down).toMatch(/drop trigger if exists trg_pilot_events_signup_completed on public\.pilot_events;/);
    expect(down).toMatch(/drop function if exists public\.pilot_events_signup_completed_guard\(\);/);
    expect(down).toMatch(/drop index if exists public\.uq_pilot_events_signup_completed_once;/);
    const regression = read(REGRESSION);
    expect(regression).toMatch(/^begin;$/m);
    expect(regression.trimEnd()).toMatch(/rollback;$/);
    expect(read(join(REPO, ".github", "workflows", "signup-isolated.yml"))).toContain(
      "supabase/tests/20261204150000_signup_completed_once_per_account_regression.sql",
    );
  });
  it("carries no production counts", () => {
    for (const text of [sql, read(join(WEB, "lib", "telemetry", "signup-completed.ts"))]) {
      expect(text).not.toMatch(/\b\d+\s+(profiles|accounts|rows|signups)\b/i);
    }
  });
});
