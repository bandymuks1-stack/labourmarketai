/* eslint-disable @typescript-eslint/no-explicit-any -- a PostgREST-shaped fake client */
import { readFileSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  METRIC_RULE_KEYS,
  RPC_CATALOGUE,
  SIGNUP_ARRIVALS_LEGACY_KEY,
  SIGNUP_DEFINITION_FIELD,
  signupReaderFromResponse,
  computeProductMetrics,
  metricReal,
  metricTotal,
} from "./product-metrics";
import { SIGNALS, evaluateSignals } from "./product-monitor";

const NOW = Date.parse("2026-10-12T12:00:00Z");
const WEB = join(__dirname, "..", "..");
const SQL = readFileSync(join(WEB, "..", "..", "supabase/migrations/20261012090000_ops_product_metrics_v1.sql"), "utf8");

const split = (REAL: number, TEST = 0, INTERNAL = 0) => ({ REAL, TEST, INTERNAL });

function fakeClient(rpc: { data: unknown; error: unknown }, tables: Record<string, unknown[] | "error"> = {}) {
  const q = (rows: unknown[] | "error") => {
    const b: any = {
      select: () => b,
      gte: () => b,
      limit: () => b,
      then: (r: (v: unknown) => void) =>
        r(rows === "error" ? { data: null, error: { code: "42501" } } : { data: rows, error: null }),
    };
    return b;
  };
  return { rpc: async () => rpc, from: (t: string) => q(tables[t] ?? []) } as any;
}

describe("the SQL function is the one computation", () => {
  it("returns numbers only and is callable by service_role alone", () => {
    expect(SQL).toMatch(/security definer/);
    expect(SQL).toMatch(/set search_path = public, auth/);
    for (const role of ["public", "anon", "authenticated"]) {
      expect(SQL).toContain(`revoke all on function public.ops_product_metrics_v1() from ${role};`);
    }
    expect(SQL).toContain("grant execute on function public.ops_product_metrics_v1() to service_role;");
    expect(SQL).not.toMatch(/grant execute[^;]*to (anon|authenticated|public)/i);
    // No row-level field is ever a key of the result object.
    const body = SQL.slice(SQL.indexOf("select jsonb_build_object("));
    expect(body).not.toMatch(/'(email|full_name|legal_name|display_name|body|subject|title|id)'\s*,/);
  });

  it("produces every catalogue key", () => {
    // The first body, plus the keys the latest body (20261204150000) adds.
    const LATEST = readFileSync(join(WEB, "..", "..", "supabase/migrations/20261204150000_signup_completed_once_per_account.sql"), "utf8");
    const produced = new Set([...(SQL + "\n" + LATEST).matchAll(/^\s+'([a-z0-9_]+)',/gm)].map((m) => m[1]));
    const nested: Record<string, RegExp> = {
      invites: /^invites_/,
      team_offers: /^team_offers_/,
      service_requests: /^service_requests_/,
    };
    for (const d of RPC_CATALOGUE) {
      const viaNest = Object.entries(nested).some(([k, rx]) => rx.test(d.key) && produced.has(k));
      expect(produced.has(d.key) || viaNest, d.key).toBe(true);
    }
  });

  it("uses the QA cast markers and the admin role to split populations", () => {
    expect(SQL).toContain("qa_synthetic");
    expect(SQL).toContain("labourmarket\\.ai$'");
    expect(SQL).toContain("QA[-_ ]SYNTHETIC");
    expect(SQL).toContain("p.active_role = 'admin'");
  });
});

describe("computeProductMetrics", () => {
  it("maps the function's numbers onto the catalogue, nested groups flattened", async () => {
    const s = await computeProductMetrics(
      fakeClient({
        data: {
          teams_total: split(1, 2),
          invites: { team_created: split(3), all_opened: split(4, 1) },
          team_offers: { accepted: split(0, 1) },
          need_to_first_offer_hours_p50: "5.5",
          integrity_offer_on_missing_need: 0,
          stale_offers_real_7d: 2,
        },
        error: null,
      }),
      NOW,
    );
    const v = (k: string) => s.metrics.find((m) => m.key === k)!.value;
    expect(v("teams_total")).toEqual(split(1, 2));
    expect(v("invites_team_created_90d")).toEqual(split(3));
    expect(v("invites_all_opened_90d")).toEqual(split(4, 1));
    expect(v("team_offers_accepted")).toEqual(split(0, 1));
    expect(v("need_to_first_offer_hours_p50")).toBe(5.5);
    expect(v("signin_dau")).toBeNull(); // absent from the payload → UNKNOWN, not 0
    expect(s.integrity.stale_offers_real_7d).toBe(2);
    expect(s.integrity.integrity_accepted_without_acceptor).toBeNull();
    for (const m of s.metrics) {
      expect(m.source.length, m.key).toBeGreaterThan(0);
      expect(m.rule.length, m.key).toBeGreaterThan(0);
      expect(m.window.length, m.key).toBeGreaterThan(0);
    }
  });

  it("without the function every population metric is UNKNOWN and the reason is listed", async () => {
    const s = await computeProductMetrics(fakeClient({ data: null, error: { code: "PGRST202" } }), NOW);
    expect(s.unknown).toContainEqual({ source: "ops_product_metrics_v1", reason: "PGRST202" });
    expect(s.metrics.filter((m) => m.group !== "technical").every((m) => m.value === null)).toBe(true);
    expect(metricTotal(null)).toBeNull();
    expect(metricReal(split(2, 5, 1))).toBe(2);
  });

  it("counts the runs no AI provider answered", async () => {
    const s = await computeProductMetrics(
      fakeClient(
        { data: {}, error: null },
        {
          ai_runs: [
            { provider: "disabled", schema_validation: "skipped", fallback_applied: false, blocked_reason: null, latency_ms: null },
            { provider: "disabled", schema_validation: "skipped", fallback_applied: false, blocked_reason: null, latency_ms: null },
            { provider: "gemini", schema_validation: "passed", fallback_applied: false, blocked_reason: null, latency_ms: 900 },
            { provider: "none", schema_validation: "skipped", fallback_applied: false, blocked_reason: "cost_unpriced", latency_ms: null },
          ],
        },
      ),
      NOW,
    );
    const v = (k: string) => s.metrics.find((m) => m.key === k)!.value;
    expect(v("ai_runs_7d")).toBe(4);
    expect(v("ai_runs_runtime_disabled_7d")).toBe(2);
    expect(v("ai_runs_blocked_7d")).toBe(1);
    // provider 'disabled' is vendorless (its own signal), cost_unpriced a technical failure.
    expect(v("ai_outcome_vendorless_7d")).toBe(2);
    expect(v("ai_outcome_price_missing_7d")).toBe(1);
    expect(v("ai_runs_attempted_7d")).toBe(2);
    expect(v("ai_technical_failures_7d")).toBe(1);
    expect(v("ai_technical_failure_rate_pct_7d")).toBe(50);
  });

  it("counts route_reason-only vendor failures and never counts an egress refusal as one", async () => {
    const vendor = (tail: string) => ({ provider: "gemini", schema_validation: "skipped", blocked_reason: null, route_reason: `preferred tier — vendor call failed: ${tail}` });
    const s = await computeProductMetrics(
      fakeClient(
        { data: {}, error: null },
        {
          ai_runs: [
            vendor("provider_error: gemini http 429 — RESOURCE_EXHAUSTED"),
            vendor("timeout: policy latency ceiling 8000ms exceeded"),
            { provider: "gemini", schema_validation: "passed", blocked_reason: null, route_reason: "preferred tier" },
            { provider: "none", schema_validation: "skipped", blocked_reason: "egress_refused", route_reason: "preferred tier" },
          ],
        },
      ),
      NOW,
    );
    const v = (k: string) => s.metrics.find((m) => m.key === k)!.value;
    expect(v("ai_outcome_rate_limit_7d")).toBe(1);
    expect(v("ai_outcome_timeout_7d")).toBe(1);
    expect(v("ai_outcome_privacy_refused_7d")).toBe(1);
    expect(v("ai_runs_attempted_7d")).toBe(3);
    expect(v("ai_technical_failures_7d")).toBe(2);
  });

  it("nothing attempted leaves the failure rate unknown, never 0 %", async () => {
    const s = await computeProductMetrics(
      fakeClient({ data: {}, error: null }, { ai_runs: [{ provider: "disabled", schema_validation: "skipped", blocked_reason: null }] }),
      NOW,
    );
    expect(s.metrics.find((m) => m.key === "ai_technical_failure_rate_pct_7d")!.value).toBeNull();
  });

  it("an unreadable ai_runs leaves the disabled count UNKNOWN, not 0", async () => {
    const s = await computeProductMetrics(fakeClient({ data: {}, error: null }, { ai_runs: "error" }), NOW);
    expect(s.metrics.find((m) => m.key === "ai_runs_runtime_disabled_7d")!.value).toBeNull();
    expect(s.metrics.find((m) => m.key === "ai_runs_attempted_7d")!.value).toBeNull();
  });

  it("vacancy lag takes each provider's freshest cursor", async () => {
    const s = await computeProductMetrics(
      fakeClient(
        { data: {}, error: null },
        {
          vacancy_import_cursors: [
            { provider_key: "af", last_success_at: new Date(NOW - 58 * 86_400_000).toISOString() },
            { provider_key: "af", last_success_at: new Date(NOW - 2 * 3_600_000).toISOString() },
            { provider_key: "nav", last_success_at: new Date(NOW - 1 * 3_600_000).toISOString() },
          ],
        },
      ),
      NOW,
    );
    expect(s.metrics.find((m) => m.key === "vacancy_sync_lag_hours_max")!.value).toBe(2);
  });
});

describe("monitor signals", () => {
  const snap = (
    values: Record<string, unknown>,
    integrity: Record<string, number | null> = {},
    unknown: { source: string; reason: string }[] = [],
  ) =>
    ({
      computedAt: new Date(NOW).toISOString(),
      unknown,
      integrity: {
        integrity_accepted_without_acceptor: 0,
        integrity_offer_on_missing_need: 0,
        integrity_confirmation_on_deleted_entry: 0,
        integrity_staff_accept_without_relationship: 0,
        stale_offers_real_7d: 0,
        ...integrity,
      },
      metrics: Object.entries(values).map(([key, value]) => ({ key, value, group: "users", source: "s", rule: "r", window: "w" })),
    }) as any;

  it("every signal has a severity, a condition, an interval and a responder", () => {
    for (const s of SIGNALS) {
      expect(["P1", "P2", "P3"]).toContain(s.severity);
      expect(s.condition.length).toBeGreaterThan(10);
      expect(s.interval.length).toBeGreaterThan(0);
      expect(s.responder.length).toBeGreaterThan(0);
    }
  });

  it("fires on the condition, stays OK otherwise, and treats a missing input as UNKNOWN", () => {
    const res = evaluateSignals(
      snap(
        { registration_started_7d: 5, onboarding_completed_7d: 0, teams_total: split(2), teams_with_member: split(0) },
        { integrity_offer_on_missing_need: 1, stale_offers_real_7d: 1 },
      ),
      { searchMedianMs: 6900 },
    );
    const st = (id: string) => res.find((r) => r.id === id)!.state;
    expect(st("signup-broken")).toBe("BREACH");
    expect(st("team-formation-stalled")).toBe("BREACH");
    expect(st("search-slow")).toBe("BREACH");
    expect(st("data-integrity")).toBe("BREACH");
    expect(st("b2b-offers-unanswered")).toBe("BREACH");
    expect(st("review-queue-stale")).toBe("UNKNOWN");
    expect(st("metrics-unreadable")).toBe("OK");
  });

  it("signup health compares like with like: the server-side onboarding count, never the consent-gated one (Codex P2 round 16)", () => {
    const st = (v: Record<string, unknown>, id: string) =>
      evaluateSignals(snap(v), { searchMedianMs: 700 }).find((r) => r.id === id)!;
    // People finished onboarding, but without analytics consent: the
    // consent-gated count is 0. No false P1, no false P2.
    const noConsent = { registration_started_7d: 12, signup_completed_7d: 0, onboarding_completed_7d: 7 };
    expect(st(noConsent, "signup-broken").state).toBe("OK");
    expect(st(noConsent, "signup-unfinished").state).toBe("OK");
    expect(st(noConsent, "signup-broken").observed).toBe("started 12, onboarding completed 7 (7 d)");
    // Nobody finished onboarding at all: the real breakage still fires.
    const broken = { registration_started_7d: 12, signup_completed_7d: 0, onboarding_completed_7d: 0 };
    expect(st(broken, "signup-broken").state).toBe("BREACH");
    expect(st(broken, "signup-unfinished").state).toBe("BREACH");
    // Few finish: P2 only.
    expect(st({ registration_started_7d: 20, onboarding_completed_7d: 2 }, "signup-unfinished").state).toBe("BREACH");
    expect(st({ registration_started_7d: 20, onboarding_completed_7d: 2 }, "signup-broken").state).toBe("OK");
    // The completion count unreadable (the ops body before the migration): UNKNOWN, never a guess
    // from the consent-gated number.
    const before = { registration_started_7d: 12, signup_completed_7d: 0 };
    expect(st(before, "signup-broken").state).toBe("UNKNOWN");
    expect(st(before, "signup-unfinished").state).toBe("UNKNOWN");
    for (const id of ["signup-broken", "signup-unfinished"]) {
      expect(SIGNALS.find((d) => d.id === id)!.condition).toContain("onboarding_completed");
      expect(SIGNALS.find((d) => d.id === id)!.condition).not.toContain("signup_completed");
    }
  });

  it("onboarding_completed_7d is an admin-only aggregate of the ops function, not consent-gated", async () => {
    const sql = await readFile(
      join(WEB, "..", "..", "supabase", "migrations", "20261204150000_signup_completed_once_per_account.sql"),
      "utf8",
    );
    const line = sql.split("\n").find((l) => l.trimStart().startsWith("'onboarding_completed_7d',"))!;
    expect(line).toBeDefined();
    // A count of accounts, from profiles.onboarded_at, synthetic QA excluded; no pilot_events (consent) read.
    expect(line).toMatch(/^\s*'onboarding_completed_7d', \(select count\(\*\) from public\.profiles op join auth\.users su on su\.id = op\.id where op\.onboarded_at > now\(\) - interval '7 days' and op\.onboarded_at <= now\(\) \+ interval '1 minute' and not public\.is_synthetic_qa_account_v1\(su\.email, su\.raw_app_meta_data\)\),$/);
    expect(line).not.toMatch(/pilot_events/);
    // A future-dated onboarded_at (past now() + 1 minute of skew) is no
    // completion of the window (Codex P2, 2026-12-05).
    expect(line).toContain("and op.onboarded_at <= now() + interval '1 minute'");
    // The function stays service_role only.
    expect(sql).toContain("revoke all on function public.ops_product_metrics_v1() from authenticated;");
    expect(RPC_CATALOGUE.find((d) => d.key === "onboarding_completed_7d")?.source).toBe("profiles");
  });

  it("a switched-off AI runtime is a breach, not silence (provider 'disabled' carries no blocked_reason)", () => {
    const at = (runs: number, off: number | null) =>
      evaluateSignals(snap({ ai_runs_7d: runs, ai_runs_runtime_disabled_7d: off, ai_runs_attempted_7d: runs - (off ?? 0), ai_technical_failures_7d: 0 }), { searchMedianMs: 700 });
    const st = (res: ReturnType<typeof evaluateSignals>, id: string) => res.find((r) => r.id === id)!;
    // Every run unanswered: provider 'disabled' is not attempted, so ai-failing stays OK —
    // ai-runtime-disabled is the signal that names it.
    const allOff = at(40, 40);
    expect(st(allOff, "ai-failing").state).toBe("OK");
    expect(st(allOff, "ai-runtime-disabled").state).toBe("BREACH");
    expect(st(allOff, "ai-runtime-disabled").observed).toBe("40 of 40 runs had no AI provider (7 d)");
    // A single unanswered run already counts; none is OK; an unread count is UNKNOWN, never OK.
    expect(st(at(25, 1), "ai-runtime-disabled").state).toBe("BREACH");
    expect(st(at(25, 0), "ai-runtime-disabled").state).toBe("OK");
    expect(st(at(25, null), "ai-runtime-disabled").state).toBe("UNKNOWN");
  });

  it("ai-failing is technical failures over attempted runs; intentional refusals never breach it", () => {
    const at = (v: Record<string, unknown>) =>
      evaluateSignals(snap(v), { searchMedianMs: 700 }).find((r) => r.id === "ai-failing")!;
    // 40 egress refusals + 10 served: the old rule read 80 % blocked as a breach.
    const refused = at({ ai_runs_7d: 50, ai_runs_attempted_7d: 10, ai_technical_failures_7d: 0, ai_outcome_privacy_refused_7d: 40 });
    expect(refused.state).toBe("OK");
    expect(refused.observed).toBe("10 attempted, 0 technical failures, 40 privacy refusals (intentional) (7 d)");
    // Quota / timeout failures recorded only in route_reason now breach it.
    expect(at({ ai_runs_attempted_7d: 10, ai_technical_failures_7d: 4 }).state).toBe("BREACH");
    expect(at({ ai_runs_attempted_7d: 9, ai_technical_failures_7d: 9 }).state).toBe("OK");
    expect(at({ ai_runs_attempted_7d: null, ai_technical_failures_7d: 0 }).state).toBe("UNKNOWN");
  });

  it("observed text is aggregate numbers only, and an unreadable source is itself a breach", () => {
    const res = evaluateSignals(snap({}, {}, [{ source: "ops_product_metrics_v1", reason: "42501" }]), { searchMedianMs: 700 });
    for (const r of res) expect(r.observed).not.toMatch(/@|[0-9a-f]{8}-[0-9a-f]{4}/i);
    expect(res.find((r) => r.id === "metrics-unreadable")!.state).toBe("BREACH");
  });
});

describe("the service-role metrics section stays behind the superadmin gate", () => {
  /**
   * This check reads every non-test .ts/.tsx under app/, components/ and lib/
   * (~2,200 files, ~21 MB). Measured on Windows 2026-10-23: the directory walk
   * is ~0.2-0.4 s; the READ pass is the cost — 4.2-8.6 s when the files are read
   * one by one with readFileSync (an antivirus scan on every open), 1.8 s when
   * they are read concurrently. So the walk uses dirents (no stat per entry)
   * and the reads run in parallel. The test still reads the whole tree — a
   * narrower glob would let an importer outside it slip past — so it keeps an
   * explicit ceiling equal to the guards project's CI ceiling (vitest.config.ts):
   * it is a whole-tree structural scan like those guards, and under a full
   * local suite's contention the parallel read can still pass the 5 s unit
   * default with nothing wrong. A slow scan can only time out; a real importer
   * still fails on the assertion.
   */
  it("is rendered only by the launch-readiness page, which calls requireSuperadmin first", async () => {
    const walk = (d: string, out: string[] = []): string[] => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.name === "node_modules" || e.name.startsWith(".")) continue;
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
      }
      return out;
    };
    const files = ["app", "components", "lib"].flatMap((d) => walk(join(WEB, d)));
    const imports = await Promise.all(
      files.map(async (f) => /from "@\/components\/admin\/product-metrics-section"/.test(await readFile(f, "utf8"))),
    );
    const importers = files
      .filter((_, i) => imports[i])
      .map((f) => f.slice(WEB.length + 1).split("\\").join("/"));
    expect(importers).toEqual(["app/[locale]/dashboard/admin/launch-readiness/page.tsx"]);
    const page = readFileSync(join(WEB, importers[0]!), "utf8");
    expect(page.indexOf("await requireSuperadmin(locale)")).toBeGreaterThan(-1);
    expect(page.indexOf("await requireSuperadmin(locale)")).toBeLessThan(page.indexOf("<ProductMetricsSection />"));
  }, 30_000);
});

describe("signup_completed_7d is labelled by the definition in the SAME response (Codex P2, rounds 14-15)", () => {
  const calls: string[] = [];
  const client = (payload: Record<string, unknown>) =>
    ({
      rpc: async (fn: string) => {
        calls.push(fn);
        return { data: { signup_completed_7d: 9, registration_started_7d: 12, ...payload }, error: null };
      },
      from: () => {
        const b: any = { select: () => b, gte: () => b, limit: () => b, then: (r: (v: unknown) => void) => r({ data: [], error: null }) };
        return b;
      },
    }) as any;
  const find = (s: Awaited<ReturnType<typeof computeProductMetrics>>, k: string) => s.metrics.find((m) => m.key === k);

  it("the once-per-account body (definition accounts_v1): completed registrations, from ONE call", async () => {
    calls.length = 0;
    const s = await computeProductMetrics(client({ [SIGNUP_DEFINITION_FIELD]: "accounts_v1" }), NOW);
    expect(find(s, "signup_completed_7d")!.value).toBe(9);
    expect(find(s, SIGNUP_ARRIVALS_LEGACY_KEY)).toBeUndefined();
    // No second request decides the label (no probe RPC).
    expect(calls).toEqual(["ops_product_metrics_v1"]);
  });
  it("the OLD body (no definition field): never 'completed registrations'; the raw number is legacy arrivals", async () => {
    const s = await computeProductMetrics(client({}), NOW);
    const completed = find(s, "signup_completed_7d")!;
    expect(completed.value).toBeNull();
    expect(completed.rule).toMatch(/^UNKNOWN until migration 20261204150000/);
    const legacy = find(s, SIGNUP_ARRIVALS_LEGACY_KEY)!;
    expect(legacy.value).toBe(9);
    expect(legacy.rule).toMatch(/LEGACY reader: raw signup_completed events \(onboarding arrivals/);
    expect(legacy.rule).toContain("not completed registrations");
    // The monitor's signup signals read the completed count: UNKNOWN, not a raw-event comparison.
    const sig = evaluateSignals(s, { searchMedianMs: 700 }).find((x) => x.id === "signup-broken")!;
    expect(sig.state).toBe("UNKNOWN");
  });
  it("an unknown definition is UNKNOWN, never a count", async () => {
    expect(signupReaderFromResponse({ [SIGNUP_DEFINITION_FIELD]: "accounts_v2" })).toBe("unknown");
    expect(signupReaderFromResponse({ [SIGNUP_DEFINITION_FIELD]: null })).toBe("unknown");
    expect(signupReaderFromResponse({})).toBe("legacy");
    const s = await computeProductMetrics(client({ [SIGNUP_DEFINITION_FIELD]: "accounts_v2" }), NOW);
    expect(find(s, "signup_completed_7d")!.value).toBeNull();
    expect(find(s, SIGNUP_ARRIVALS_LEGACY_KEY)).toBeUndefined();
  });
  it("the migration's body carries the same definition word", async () => {
    const sql = await readFile(
      join(WEB, "..", "..", "supabase", "migrations", "20261204150000_signup_completed_once_per_account.sql"),
      "utf8",
    );
    expect(sql).toContain("'signup_completed_definition', 'accounts_v1',");
  });
  it("the new operator rule texts are translated (Codex P3, 2026-12-05): ruleKey in every catalog with adminMetrics", async () => {
    // Each signup state names its translated rule.
    const legacyRun = await computeProductMetrics(client({}), NOW);
    expect(find(legacyRun, "signup_completed_7d")!.ruleKey).toBe("signupUnknownLegacy");
    expect(find(legacyRun, SIGNUP_ARRIVALS_LEGACY_KEY)!.ruleKey).toBe("signupArrivalsLegacy");
    const unknownRun = await computeProductMetrics(client({ [SIGNUP_DEFINITION_FIELD]: "accounts_v2" }), NOW);
    expect(find(unknownRun, "signup_completed_7d")!.ruleKey).toBe("signupUnknownDefinition");
    const accountsRun = await computeProductMetrics(client({ [SIGNUP_DEFINITION_FIELD]: "accounts_v1" }), NOW);
    expect(find(accountsRun, "signup_completed_7d")!.ruleKey).toBe("signupCompletedAccounts");
    expect(RPC_CATALOGUE.find((d) => d.key === "onboarding_completed_7d")!.ruleKey).toBe("onboardingCompleted");
    // Every catalog that carries the operator page has every key, non-empty.
    const dir = join(WEB, "messages");
    let catalogs = 0;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
      const j = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (!j.adminMetrics) continue;
      catalogs += 1;
      for (const k of METRIC_RULE_KEYS) {
        expect(typeof j.adminMetrics.rules?.[k], `${f} ${k}`).toBe("string");
        expect(j.adminMetrics.rules[k].length, `${f} ${k}`).toBeGreaterThan(0);
      }
    }
    expect(catalogs).toBeGreaterThanOrEqual(9);
    // The page renders the translation when a key exists.
    const section = readFileSync(join(WEB, "components", "admin", "product-metrics-section.tsx"), "utf8");
    expect(section).toContain("{m.ruleKey ? t(`rules.${m.ruleKey}`) : m.rule}");
  });
});
