#!/usr/bin/env node
// PRODUCTION WALK BRAKES — automatic load and error brakes in front of every
// production walk (.github/workflows/prod-qa-walk.yml).
//
// Why (owner order 2026-10-23): one brigade-formation walk (run 39795574869,
// 2026-10-22 14:26–14:33 UTC) made ~8,100 Supabase requests in 6.5 minutes.
// The daily budget is raised to 200 walks, so a count alone is not a safe
// limit: a walk must also not start while production is slow, while the last
// walks are failing for infrastructure reasons, while Supabase is answering
// 5xx / 429, or right on the heels of the previous walk.
//
// Subcommands (each prints one summary line; a refusal prints `::error::` and
// exits 1; a skipped optional signal prints `::notice::` and exits 0):
//
//   health    3 x GET /api/health, 5 s apart: refuse if ANY sample is not
//             HTTP 200, not ok, has db.ms or auth.ms > 1500, or no
//             vacancyFreshness answer. NOT bypassable by budget_override.
//   deploy    refuse while a deploy-vps.yml run is in progress or queued, or
//             within 5 min of the last one ending (the blue/green switch runs
//             two servers on one origin: run 39978076973 got Cloudflare 522s
//             and 45 s timeouts during deploys). NOT bypassable.
//             Inside a deploy-vps.yml run (the post-deploy checks, called with
//             WALK_BRAKE_OWN_DEPLOY_RUN = that run's id): its own run is not
//             "another deploy", runs waiting in the `deploy-vps` group cannot
//             start before it ends, and the quiet period counts from its own
//             `deploy` job's end.
//   errors    refuse when the last 2 walks that reached production both failed
//             in their FIRST step or with infrastructure / 5xx errors, and the
//             latest of them ended < 60 min ago (circuit breaker: after the
//             cool-down one probe walk may run). Bypassable by budget_override.
//   supabase  OPTIONAL: with secret SUPABASE_ACCESS_TOKEN, count 5xx and 429
//             answers at the Supabase edge in the last 15 min; refuse above 25
//             5xx or 10 x 429. Absent token or unreadable logs: skipped.
//             Bypassable by budget_override.
//   gap       keep >= 180 s between the end of the previous walk and the start
//             of this one: WAITS out the remainder (at most 180 s), because the
//             walk job is queued behind the `prod-qa-walk` concurrency group —
//             a refusal there would stop the acceptance campaign's chain.
//             NOT bypassable.
//   build     read /api/health `.build` (the deployed commit, 8 hex chars) and
//             print it as the tested build. A push-triggered walk refuses (NOT
//             RUN) unless it equals the pushed commit (WALK_SHA): otherwise the
//             walk would record that commit's specs against an older build.
//             Other events only report it. NOT bypassable.
//   count     production walks that reached production in the last 24 h,
//             cheaply (artifact list + in-flight runs), printed as `used=<n>`.
//
// The pure judges are exported for the unit test
// (apps/web/lib/guards/walk-brakes.test.ts). Nothing here reads or prints a
// secret, a session, a person or a production row: only HTTP status codes,
// latencies, run conclusions and counts.

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** Every threshold in one place (documented in prod-qa-walk.yml). */
export const THRESHOLDS = Object.freeze({
  /** /api/health database probe latency above this refuses. */
  healthDbMs: 1500,
  /** /api/health auth probe latency above this refuses. */
  healthAuthMs: 1500,
  /** Health is sampled this many times, this far apart; EVERY sample must be
   *  HTTP 200 and within the latency thresholds (coordinator 2026-10-23). */
  healthSamples: 3,
  healthSampleGapMs: 5_000,
  /** No walk while a deploy runs or is queued, nor this soon after one ended
   *  (blue/green switch: two Next servers on one origin; run 39978076973 got
   *  Cloudflare 522s and 45 s timeouts during deploys). */
  deployQuietMinutes: 5,
  /** How often `deploy --wait` re-reads the deploy runs while it waits. */
  deployWaitPollMs: 30_000,
  /** The error brake looks at this many latest walks that reached production. */
  errorLookback: 2,
  /** …and trips only while the latest of them ended less than this long ago. */
  errorCooldownMinutes: 60,
  /** Supabase edge window and limits (optional brake). */
  supabaseWindowMinutes: 15,
  supabaseMax5xx: 25,
  supabaseMax429: 10,
  /** Minimum gap between the previous walk's end and the next walk's start. */
  minGapSeconds: 180,
});

/** Failures that are the platform's, not the product's. */
const INFRA_PATTERN =
  /\b(?:500|502|503|504)\b|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out|net::ERR_|ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket hang up|PGRST\d{3}.*(?:timeout|connection)|57014|too many connections|rate limit/i;

// ── Pure judges ──────────────────────────────────────────────────────────────

/** @returns {{ ok: boolean, reasons: string[], summary: string }} */
export function judgeHealth(report, t = THRESHOLDS) {
  const reasons = [];
  if (!report || typeof report !== "object") {
    return { ok: false, reasons: ["health answer is not JSON"], summary: "health: unreadable" };
  }
  const db = report.checks?.db ?? {};
  const auth = report.checks?.auth ?? {};
  const fresh = report.vacancyFreshness ?? {};
  if (report.ok !== true) reasons.push("ok=false");
  if (db.ok !== true) reasons.push(`db not ok${db.reason ? ` (${db.reason})` : ""}`);
  if (auth.ok !== true) reasons.push(`auth not ok${auth.reason ? ` (${auth.reason})` : ""}`);
  if (!(typeof db.ms === "number" && db.ms <= t.healthDbMs)) reasons.push(`db.ms=${db.ms ?? "?"} > ${t.healthDbMs}`);
  if (!(typeof auth.ms === "number" && auth.ms <= t.healthAuthMs))
    reasons.push(`auth.ms=${auth.ms ?? "?"} > ${t.healthAuthMs}`);
  if (fresh.ok !== true) reasons.push(`vacancyFreshness not ok${fresh.reason ? ` (${fresh.reason})` : ""}`);
  const summary = `health: ok=${report.ok} db=${db.ms ?? "?"}ms auth=${auth.ms ?? "?"}ms vacancyFreshness=${fresh.ok === true ? fresh.state ?? "ok" : "not ok"} build=${report.build ?? "?"}`;
  return { ok: reasons.length === 0, reasons, summary };
}

/**
 * All health samples together: EVERY sample must be an HTTP 200 whose report
 * passes `judgeHealth`. `samples` = [{ status, report }] (status 0 = no answer).
 * @returns {{ ok: boolean, reasons: string[] }}
 */
export function judgeHealthSamples(samples, t = THRESHOLDS) {
  const reasons = [];
  if (samples.length < t.healthSamples) reasons.push(`only ${samples.length} of ${t.healthSamples} samples taken`);
  samples.forEach((s, i) => {
    if (s.status !== 200) reasons.push(`sample ${i + 1}: HTTP ${s.status || "no answer"}`);
    const v = judgeHealth(s.report, t);
    if (!v.ok) reasons.push(`sample ${i + 1}: ${v.reasons.join(", ")}`);
  });
  return { ok: reasons.length === 0, reasons };
}

/**
 * Which build does the walk test, and is it the commit the walk checked out?
 * /api/health `.build` is the first 8 hex characters of the deployed commit
 * (app/api/health/route.ts; deploy-vps.yml checks `${SHA:0:8}` the same way).
 *
 * A push-triggered walk checks out the pushed commit's specs. If that commit
 * never deployed (Quality Gates red, a deploy freeze, a docs-only skip, or a
 * newer push already deployed), production serves another build, and a pass
 * or fail would be recorded under a commit production never ran: refuse (NOT
 * RUN). A dispatched or scheduled walk is not tied to one commit: it walks the
 * build production serves, which is only reported.
 * @returns {{ ok: boolean, build: string | null, why: string }}
 */
export function judgeDeployedBuild({ event, sha, report }) {
  const raw = report && typeof report === "object" ? report.build : null;
  const build = typeof raw === "string" && /^[0-9a-f]{7,40}$/.test(raw) ? raw : null;
  const want = typeof sha === "string" ? sha.slice(0, 8) : "";
  if (event !== "push") {
    return { ok: true, build, why: `tested build ${build ?? "unread"} (${event || "unknown"} event: not tied to one commit)` };
  }
  if (!build) return { ok: false, build, why: `the deployed build is unreadable; the pushed commit is ${want || "?"}` };
  if (!want || build.slice(0, 8) !== want) {
    return { ok: false, build, why: `deployed build ${build} is not the pushed commit ${want || "?"}` };
  }
  return { ok: true, build, why: `tested build ${build} = the pushed commit ${want}` };
}

const DEPLOY_ACTIVE = new Set(["in_progress", "queued", "waiting", "requested", "pending"]);

/**
 * Did a finished deploy-vps.yml run actually touch production? Only when its `deploy` job's
 * "Ship + activate" step ran (any outcome but skipped: a failed or cancelled ship may still have
 * switched builds). A run cancelled while pending (GitHub keeps one pending run per concurrency
 * group, so every merge burst cancels several), a run whose gate refused or was skipped, a
 * docs-only run and a never-backwards skip all shipped nothing and hold no quiet period
 * (deploy run 45472560135: eleven such cancelled runs kept restarting the 5-minute window).
 * @param {readonly { name: string, conclusion?: string | null, steps?: readonly { name: string, conclusion?: string | null }[] }[]} jobs
 */
export function runShippedFromJobs(jobs) {
  // filter=all includes every attempt; any attempt may have switched production.
  return (jobs ?? []).some((job) => job.name === "deploy" &&
    (job.steps ?? []).some((step) => /^Ship \+ activate/.test(step.name) &&
      step.conclusion !== "skipped" && step.conclusion != null));
}

/**
 * The deploy brake: `runs` = the latest deploy-vps.yml runs ({ id, status,
 * updated_at }). Refuse while one is running or queued, or within
 * `deployQuietMinutes` of the latest one ending.
 * @returns {{ refuse: boolean, reason: string }}
 */
export function judgeDeployBrake(runs, now = new Date(), t = THRESHOLDS, own = null) {
  if (own) {
    // Called from the checks of deploy-vps.yml run `own.id`. That run holds the `deploy-vps`
    // concurrency group, so a run WAITING in it cannot start before this one ends; another run
    // IN PROGRESS would be outside the queue and still refuses.
    if (!Number.isFinite(Date.parse(own.deployEndedAt ?? ""))) {
      return { refuse: true, reason: `the end of this run's own deploy job (run ${own.id}) is unreadable` };
    }
    runs = runs
      .filter((r) => r.id !== own.id && (r.status === "completed" || r.status === "in_progress"))
      .concat([{ id: own.id, status: "completed", updated_at: own.deployEndedAt }]);
  }
  const active = runs.filter((r) => DEPLOY_ACTIVE.has(r.status));
  // A finished run whose deploy job was skipped shipped nothing (docs only, or Quality Gates failed).
  runs = runs.filter((r) => !r.deploySkipped);
  if (active.length > 0) {
    return {
      refuse: true,
      reason: `a production deploy is ${active.map((r) => `${r.status} (run ${r.id})`).join(", ")}: the blue/green switch runs two servers on one origin, so a walk now measures the deploy, not the product. Re-dispatch ${t.deployQuietMinutes} min after it ends.`,
    };
  }
  const ended = runs
    .filter((r) => r.status === "completed")
    .map((r) => Date.parse(r.updated_at ?? ""))
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];
  if (ended !== undefined) {
    const ageMin = (now.getTime() - ended) / 60_000;
    if (ageMin < t.deployQuietMinutes) {
      return {
        refuse: true,
        reason: `the last production deploy ended ${Math.max(0, Math.round(ageMin * 10) / 10)} min ago (quiet period ${t.deployQuietMinutes} min). Re-dispatch after ${new Date(ended + t.deployQuietMinutes * 60_000).toISOString()}.`,
      };
    }
    return { refuse: false, reason: `no deploy running; the last ended ${Math.round(ageMin)} min ago` };
  }
  return { refuse: false, reason: "no deploy run found" };
}

/**
 * One finished walk that reached production, judged from its own record.
 * `result` is the Playwright JSON report (or null when it is missing), `log`
 * the list reporter's text (or "").
 * @returns {{ bad: boolean, why: string }}
 */
export function judgeWalkRun({ walkConclusion, provisionFailed, result, log = "" }) {
  if (walkConclusion === "success") return { bad: false, why: "passed" };
  if (provisionFailed) return { bad: true, why: "the session mint failed (first step)" };
  if (!result) return { bad: true, why: "failed with no result file (infrastructure)" };
  const tests = flattenTests(result);
  const first = tests.find((x) => x.status !== "skipped");
  if (first && first.status !== "passed" && first.status !== "expected" && first.status !== "flaky") {
    return { bad: true, why: `the first step failed (${first.status})` };
  }
  const messages = withoutSourceLocations(tests.flatMap((x) => x.errors).join("\n"));
  if (INFRA_PATTERN.test(messages) || INFRA_PATTERN.test(withoutSourceLocations(log))) {
    return { bad: true, why: "infrastructure / 5xx error in the walk" };
  }
  return { bad: false, why: "a product assertion failed (not an infrastructure signal)" };
}

/**
 * Source positions are not HTTP statuses. A failed walk's log names its
 * steps as `prod-x.spec.ts:504:5` and prints numbered code frames
 * (`> 504 |   await …`); a step that happened to sit on line 500–504
 * tripped the 5xx pattern and the circuit breaker paused every walk for an
 * hour (project-execution 41359872373 / 41360971243, 2026-11-01: E-13 had
 * moved to line 504). File:line positions and code-frame gutters are removed
 * before the pattern is applied; a real "504 Gateway Timeout" still matches.
 */
export function withoutSourceLocations(text) {
  return String(text)
    .replace(/\.(?:[cm]?[jt]sx?):\d+(?::\d+)?/g, ".$SRC")
    .replace(/^[ \t>]*\d+ \|/gm, "|");
}

/** Tests of a Playwright JSON report in file order: { status, errors[] }. */
export function flattenTests(result) {
  const out = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const results = test.results ?? [];
        const last = results[results.length - 1];
        const status = last?.status ?? test.status ?? "unknown";
        const errors = results.flatMap((r) => [
          ...(r.errors ?? []).map((e) => String(e?.message ?? "")),
          ...(r.error ? [String(r.error.message ?? "")] : []),
        ]);
        out.push({ status: test.status === "skipped" ? "skipped" : status, errors });
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const s of result?.suites ?? []) walk(s);
  return out;
}

/**
 * The error brake: `recent` = the latest walks that reached production,
 * NEWEST FIRST, each { bad, why, endedAt }.
 * @returns {{ refuse: boolean, reason: string }}
 */
export function judgeErrorBrake(recent, now = new Date(), t = THRESHOLDS) {
  const last = recent.slice(0, t.errorLookback);
  if (last.length < t.errorLookback) return { refuse: false, reason: `only ${last.length} earlier walk(s) to judge` };
  if (!last.every((r) => r.bad)) return { refuse: false, reason: "the latest walks did not fail for infrastructure" };
  const endedMs = Date.parse(last[0].endedAt ?? "");
  const ageMin = Number.isFinite(endedMs) ? (now.getTime() - endedMs) / 60_000 : 0;
  if (ageMin >= t.errorCooldownMinutes) {
    return {
      refuse: false,
      reason: `the last ${t.errorLookback} walks failed, but the latest ended ${Math.round(ageMin)} min ago (cool-down ${t.errorCooldownMinutes} min): one probe walk may run`,
    };
  }
  return {
    refuse: true,
    reason: `the last ${t.errorLookback} walks that reached production failed (${last.map((r) => r.why).join("; ")}); the latest ended ${Math.round(ageMin)} min ago. Wait ${Math.ceil(t.errorCooldownMinutes - ageMin)} min (cool-down), or fix the cause first.`,
  };
}

/** Seconds still to wait so `minGapSeconds` separate the previous walk's end from now. */
export function gapRemainingSeconds(lastEndedAtIso, now = new Date(), t = THRESHOLDS) {
  const ended = Date.parse(lastEndedAtIso ?? "");
  if (!Number.isFinite(ended)) return 0;
  return Math.max(0, Math.ceil(t.minGapSeconds - (now.getTime() - ended) / 1000));
}

/** @returns {{ refuse: boolean, reason: string }} */
export function judgeSupabaseEdge({ e5, e429 }, t = THRESHOLDS) {
  if (e5 > t.supabaseMax5xx || e429 > t.supabaseMax429) {
    return {
      refuse: true,
      reason: `Supabase edge in the last ${t.supabaseWindowMinutes} min: ${e5} x 5xx (limit ${t.supabaseMax5xx}), ${e429} x 429 (limit ${t.supabaseMax429})`,
    };
  }
  return { refuse: false, reason: `Supabase edge in the last ${t.supabaseWindowMinutes} min: ${e5} x 5xx, ${e429} x 429` };
}

/**
 * SR-1 READINGS PRIVACY (2026-11-09). The readings artefact is public like every
 * artefact of this repo, so it is published only when every line is a reading
 * tests/e2e/prod-sr1-first-search.spec.ts writes: a JSON object with known
 * fields, scalar values and no mail address. Anything else withholds the whole
 * file. `why` names a line number, never a field or a value.
 */
export const SR1_READING_KEYS = Object.freeze([
  "at",
  "browser",
  "mode",
  "rounds",
  "round",
  "actor",
  "term",
  "outcome",
  "board_ms",
  "search_ms",
  "ttfb_ms",
  "dcl_ms",
  "full_page_load",
  "to_profession_filter",
  "signed_in",
  "kind",
]);
const SR1_MAX_TEXT = 80;

/** @returns {{ publish: boolean, why: string }} */
export function judgeSr1Readings(text) {
  const lines = String(text)
    .split("\n")
    .filter((l) => l.trim() !== "");
  if (lines.length === 0) return { publish: false, why: "no readings" };
  for (const [i, line] of lines.entries()) {
    const at = `line ${i + 1}`;
    // The raw line, not only the parsed one: a duplicated key would hide its first value from JSON.parse.
    if (line.includes("@")) return { publish: false, why: `${at} holds an address` };
    let reading;
    try {
      reading = JSON.parse(line);
    } catch {
      return { publish: false, why: `${at} is not JSON` };
    }
    if (!reading || typeof reading !== "object" || Array.isArray(reading)) {
      return { publish: false, why: `${at} is not a reading object` };
    }
    for (const [key, value] of Object.entries(reading)) {
      if (!SR1_READING_KEYS.includes(key)) return { publish: false, why: `${at} has a field no reading writes` };
      if (value !== null && !["string", "number", "boolean"].includes(typeof value)) {
        return { publish: false, why: `${at} has a value that is not a single text, number or flag` };
      }
      if (typeof value === "string" && (value.length > SR1_MAX_TEXT || value.includes("@"))) {
        return { publish: false, why: `${at} has a text that is too long or holds an address` };
      }
    }
  }
  return { publish: true, why: `${lines.length} readings checked` };
}

// ── I/O (only when run as a script) ──────────────────────────────────────────

const REPO = process.env.GITHUB_REPOSITORY ?? "";
const RUN_ID = Number(process.env.GITHUB_RUN_ID ?? 0);
const WORKFLOW = "prod-qa-walk.yml";

function say(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}
function refuse(reason) {
  say(`::error::walk brake: ${reason}`);
  process.exit(1);
}
function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}
function ghJson(path) {
  return JSON.parse(gh(["api", path]));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The walk job of a run and whether it reached production (Provision started). */
function walkJobOf(runId) {
  const jobs = ghJson(`repos/${REPO}/actions/runs/${runId}/jobs?filter=all&per_page=100`).jobs ?? [];
  const walk = jobs.find((j) => j.name === "walk");
  if (!walk) return null;
  const provision = (walk.steps ?? []).find((s) => String(s.name).startsWith("Provision"));
  const reached =
    !!provision &&
    (provision.status === "in_progress" || provision.status === "completed") &&
    provision.conclusion !== "skipped";
  return { walk, provision, reached };
}

/** The latest runs of this workflow other than this one, newest first. */
function recentRuns(perPage = 30) {
  return (ghJson(`repos/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=${perPage}`).workflow_runs ?? []).filter(
    (r) => r.id !== RUN_ID,
  );
}

async function cmdHealth() {
  const url = process.env.HEALTH_URL ?? "https://labourmarket.ai/api/health";
  const samples = [];
  for (let n = 1; n <= THRESHOLDS.healthSamples; n++) {
    let status = 0;
    let report = null;
    try {
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      status = res.status;
      report = await res.json().catch(() => null);
    } catch (e) {
      say(`health sample ${n}: no answer (${e?.name ?? "error"})`);
    }
    samples.push({ status, report });
    if (report) say(`${judgeHealth(report).summary} http=${status} (sample ${n}/${THRESHOLDS.healthSamples})`);
    if (n < THRESHOLDS.healthSamples) await sleep(THRESHOLDS.healthSampleGapMs);
  }
  const verdict = judgeHealthSamples(samples);
  if (!verdict.ok) {
    refuse(`production is not healthy enough for a walk: ${verdict.reasons.join("; ")}. Every one of ${THRESHOLDS.healthSamples} samples must be HTTP 200 with ok=true, db.ms and auth.ms <= ${THRESHOLDS.healthDbMs} ms and vacancyFreshness answered.`);
  }
  say(`health brake: clear (${THRESHOLDS.healthSamples}/${THRESHOLDS.healthSamples} samples within thresholds)`);
}

/** The build production serves vs the commit this walk checked out (judgeDeployedBuild). */
async function cmdBuild() {
  const url = process.env.HEALTH_URL ?? "https://labourmarket.ai/api/health";
  let report = null;
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    report = await res.json().catch(() => null);
  } catch (e) {
    say(`build check: no answer from health (${e?.name ?? "error"})`);
  }
  const verdict = judgeDeployedBuild({ event: process.env.WALK_EVENT ?? "", sha: process.env.WALK_SHA ?? "", report });
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `build=${verdict.build ?? "unread"}\n`);
  if (!verdict.ok) {
    say(`**BLOCKED / NOT RUN: ${verdict.why}. The walk did not run; nothing is recorded as a pass or a failure for this commit.**`);
    refuse(verdict.why);
  }
  say(`build check: ${verdict.why}`);
}

/**
 * Run lists are ordered by creation, not by a rerun's completion. Pending runs
 * can also hide a recent ship beyond the first page. Environment deployments
 * belong to individual job executions, including reruns, so their newest
 * verified deploy job supplies the quiet-period clock without a lifetime scan.
 * `production-vps` is also used by the read-only vps-status workflow. Only that
 * known job or a proven skipped ship may be ignored. Missing or ambiguous
 * execution identity refuses the walk; incomplete ship steps keep its quiet period.
 * At most 5 active-run reads + 1 deployment page + 3 reads per 50 candidates.
 * @param {(path: string) => any} api Injected GitHub JSON reader (no writes).
 */
export function readStandaloneDeployVerdict(api, repo, now = new Date(), t = THRESHOLDS) {
  const blocked = (reason) => ({ refuse: true, reason });
  const scanLimit = 50;
  const prefix = `repos/${repo}`;
  try {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isFinite(now.getTime())) {
      return blocked("the deploy evidence context is invalid");
    }
    for (const status of DEPLOY_ACTIVE) {
      const response = api(`${prefix}/actions/workflows/deploy-vps.yml/runs?status=${status}&per_page=1`);
      if (!Number.isSafeInteger(response?.total_count) || response.total_count < 0 ||
          !Array.isArray(response.workflow_runs) || response.workflow_runs.length !== Math.min(1, response.total_count)) {
        return blocked("the active deploy runs could not be verified");
      }
      if (response.total_count > 0) return blocked(`a production deploy is ${status}`);
    }
    const deployments = api(`${prefix}/deployments?environment=production-vps&per_page=${scanLimit}`);
    if (!Array.isArray(deployments) || deployments.length === 0 || deployments.length > scanLimit) {
      return blocked("the production-vps deployment history is unavailable");
    }
    // Refuse malformed ordering rather than treating a stale object as newest.
    let previousCreated = now.getTime();
    for (const deployment of deployments) {
      const created = Date.parse(deployment?.created_at ?? "");
      if (!Number.isSafeInteger(deployment?.id) || deployment.id <= 0 || deployment.environment !== "production-vps" ||
          !Number.isFinite(created) || created > previousCreated) {
        return blocked("the production-vps deployment history is malformed");
      }
      previousCreated = created;
    }
    for (const deployment of deployments) {
      const statuses = api(`${prefix}/deployments/${deployment.id}/statuses?per_page=1`);
      if (!Array.isArray(statuses) || statuses.length !== 1 ||
          !["success", "failure", "error", "inactive"].includes(statuses[0]?.state)) {
        return blocked("the latest production-vps deployment status is missing or not terminal");
      }
      const url = new URL(statuses[0].log_url);
      const parts = url.pathname.split("/");
      if (url.protocol !== "https:" || url.host !== "github.com" || url.username || url.password ||
          url.search || url.hash || parts.length !== 8 ||
          `${parts[1]}/${parts[2]}`.toLowerCase() !== repo.toLowerCase() ||
          parts[3] !== "actions" || parts[4] !== "runs" || parts[6] !== "job" ||
          !/^\d+$/.test(parts[5]) || !/^\d+$/.test(parts[7])) {
        return blocked("the production-vps deployment has no trusted run/job link");
      }
      const runId = Number(parts[5]);
      const jobId = Number(parts[7]);
      if (!Number.isSafeInteger(runId) || runId <= 0 || !Number.isSafeInteger(jobId) || jobId <= 0) {
        return blocked("the production-vps deployment run/job identity is invalid");
      }
      const job = api(`${prefix}/actions/jobs/${jobId}`);
      const run = api(`${prefix}/actions/runs/${runId}`);
      if (job?.id !== jobId || job.run_id !== runId || run?.id !== runId) {
        return blocked("the production-vps deployment run/job identity does not match");
      }
      const ended = Date.parse(job.completed_at ?? "");
      if (job.status !== "completed" || run.status !== "completed" ||
          !["success", "failure", "cancelled", "skipped", "timed_out", "neutral", "action_required", "startup_failure", "stale"].includes(job.conclusion) ||
          !Number.isFinite(ended) || ended < Date.parse(deployment.created_at) || ended > now.getTime()) {
        return blocked("the production-vps job completion could not be verified");
      }
      if (run.path === ".github/workflows/vps-status.yml" && job.name === "status") continue;
      if (run.path !== ".github/workflows/deploy-vps.yml" || job.name !== "deploy") {
        return blocked("the production-vps deployment came from an unknown workflow or job");
      }
      // A never-backwards skip creates an environment record but never ships.
      // Only known ship-step conclusions can prove that: absent/incomplete
      // steps keep the conservative quiet period from this job's completion.
      const shipSteps = Array.isArray(job.steps) && job.steps.every((step) => typeof step?.name === "string")
        ? job.steps.filter((step) => /^Ship \+ activate/.test(step.name))
        : [];
      if (shipSteps.length > 0 && shipSteps.every((step) => step.conclusion != null) &&
          !runShippedFromJobs([{ name: job.name, steps: shipSteps }])) continue;
      // The deploy queue serializes these jobs. The first verified deploy
      // object is the newest deploy execution; other environment jobs cannot
      // supply its clock. Even a failed/cancelled ship may have switched builds.
      return judgeDeployBrake([{ id: runId, status: "completed", updated_at: job.completed_at }], now, t);
    }
    return blocked(deployments.length === scanLimit
      ? "the production-vps deployment scan limit was reached before a deploy could be verified"
      : "no deploy job was found in the production-vps deployment history");
  } catch {
    return blocked("the production-vps deployment evidence could not be read");
  }
}

/** Injected reads and clock let the complete brake be exercised without GitHub. */
export function readDeployVerdict({ api = ghJson, repo = REPO, now = new Date(), ownId = Number(process.env.WALK_BRAKE_OWN_DEPLOY_RUN ?? 0) } = {}) {
  const runs = (api(`repos/${repo}/actions/workflows/deploy-vps.yml/runs?per_page=10`).workflow_runs ?? []).map(
    (r) => ({ id: r.id, status: r.status, updated_at: r.updated_at }),
  );
  // Only runs that could still hold the quiet period need their jobs read. Unreadable counts as a deploy.
  for (const r of runs) {
    if (r.status !== "completed" || now.getTime() - Date.parse(r.updated_at) >= THRESHOLDS.deployQuietMinutes * 60_000) continue;
    try {
      const response = api(`repos/${repo}/actions/runs/${r.id}/jobs?filter=all&per_page=100`);
      const jobs = response.jobs;
      // An incomplete or malformed response cannot prove that no attempt shipped.
      // Keep the quiet period rather than making additional calls on every poll.
      if (!Array.isArray(jobs) || !Number.isInteger(response.total_count) || response.total_count !== jobs.length) {
        throw new Error("incomplete deploy-job list");
      }
      r.deploySkipped = !runShippedFromJobs(jobs);
    } catch {
      r.deploySkipped = false;
    }
  }
  // Inside a deploy-vps.yml run: that run and the end of its own `deploy` job.
  let own = null;
  if (ownId) {
    let deployEndedAt = null;
    try {
      const jobs = api(`repos/${repo}/actions/runs/${ownId}/jobs?per_page=100`).jobs ?? [];
      const job = jobs.find((j) => j.name === "deploy" && j.status === "completed" && j.conclusion === "success");
      deployEndedAt = job?.completed_at ?? null;
    } catch {
      deployEndedAt = null;
    }
    own = { id: ownId, deployEndedAt };
  }
  const verdict = judgeDeployBrake(runs, now, THRESHOLDS, own);
  return verdict.refuse || own ? verdict : readStandaloneDeployVerdict(api, repo, now);
}

/**
 * The deploy brake. `deploy` judges once. `deploy --wait <minutes>` WAITS for the
 * quiet period instead of refusing at once (owner P0 2026-11-24: frequent deploys
 * refused walk after walk, and a refused walk is lost). The rule is unchanged —
 * no walk while a deploy runs or within `deployQuietMinutes` of one ending; it
 * still refuses when production is not quiet within the bound (at most 30 min).
 */
async function cmdDeploy() {
  const waitMin = deployWaitMinutes(process.argv);
  const until = Date.now() + waitMin * 60_000;
  let verdict = readDeployVerdict();
  while (verdict.refuse && Date.now() + THRESHOLDS.deployWaitPollMs <= until) {
    say(`deploy brake: waiting (${verdict.reason})`);
    await sleep(THRESHOLDS.deployWaitPollMs);
    verdict = readDeployVerdict();
  }
  if (verdict.refuse) refuse(waitMin > 0 ? `${verdict.reason} (still not quiet after waiting ${waitMin} min)` : verdict.reason);
  say(`deploy brake: clear (${verdict.reason})`);
}

/** `--wait <minutes>` from the arguments, bounded to 0..30; absent = 0 (judge once). */
export function deployWaitMinutes(argv) {
  const at = argv.indexOf("--wait");
  if (at === -1) return 0;
  const n = Number(argv[at + 1]);
  return Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : 0;
}

async function cmdErrors() {
  const judged = [];
  for (const run of recentRuns(40)) {
    if (judged.length >= THRESHOLDS.errorLookback) break;
    if (run.status !== "completed") continue;
    const job = walkJobOf(run.id);
    if (!job || !job.reached) continue;
    if (job.walk.conclusion === "cancelled" || job.walk.conclusion === "skipped") continue;
    let result = null;
    let log = "";
    if (job.walk.conclusion !== "success") {
      const dir = mkdtempSync(join(tmpdir(), `walk-${run.id}-`));
      try {
        gh(["run", "download", String(run.id), "-R", REPO, "-D", dir]);
      } catch {
        /* no artifact: judged as a failure with no result file */
      }
      const files = listFiles(dir);
      const resultFile = files.find((f) => f.endsWith("prod-qa-result.json"));
      const logFile = files.find((f) => f.endsWith("prod-qa-walk.log"));
      try {
        result = resultFile ? JSON.parse(readFileSync(resultFile, "utf8")) : null;
      } catch {
        result = null;
      }
      log = logFile ? readFileSync(logFile, "utf8") : "";
    }
    const verdict = judgeWalkRun({
      walkConclusion: job.walk.conclusion,
      provisionFailed: job.provision?.conclusion === "failure",
      result,
      log,
    });
    judged.push({ ...verdict, endedAt: job.walk.completed_at, id: run.id });
    say(`earlier walk ${run.id}: ${job.walk.conclusion} — ${verdict.why}`);
  }
  const verdict = judgeErrorBrake(judged);
  if (verdict.refuse) {
    if (process.env.OVERRIDE === "true") {
      say(`::warning::walk brake (errors) bypassed by budget_override: ${verdict.reason}`);
      return;
    }
    refuse(verdict.reason);
  }
  say(`error brake: clear (${verdict.reason})`);
}

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

async function cmdSupabase() {
  const token = process.env.SUPABASE_ACCESS_TOKEN ?? "";
  if (!token) {
    say("::notice::walk brake (Supabase edge errors) skipped: no SUPABASE_ACCESS_TOKEN secret");
    return;
  }
  const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.co/.exec(process.env.SUPABASE_URL ?? "")?.[1];
  if (!ref) {
    say("::notice::walk brake (Supabase edge errors) skipped: the project ref is not readable from the URL");
    return;
  }
  const end = new Date();
  const start = new Date(end.getTime() - THRESHOLDS.supabaseWindowMinutes * 60_000);
  const sql =
    "select countif(r.status_code >= 500) as e5, countif(r.status_code = 429) as e429, count(*) as n " +
    "from edge_logs cross join unnest(metadata) as m cross join unnest(m.response) as r";
  const qs = new URLSearchParams({
    sql,
    iso_timestamp_start: start.toISOString(),
    iso_timestamp_end: end.toISOString(),
  });
  try {
    const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/analytics/endpoints/logs.all?${qs}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      say(`::warning::walk brake (Supabase edge errors) skipped: logs API answered ${res.status}`);
      return;
    }
    const body = await res.json();
    const row = Array.isArray(body?.result) ? body.result[0] : null;
    if (!row) {
      say("::warning::walk brake (Supabase edge errors) skipped: no rows in the logs answer");
      return;
    }
    const verdict = judgeSupabaseEdge({ e5: Number(row.e5 ?? 0), e429: Number(row.e429 ?? 0) });
    if (verdict.refuse) {
      if (process.env.OVERRIDE === "true") {
        say(`::warning::walk brake (Supabase) bypassed by budget_override: ${verdict.reason}`);
        return;
      }
      refuse(verdict.reason);
    }
    say(`Supabase brake: clear (${verdict.reason}; ${row.n ?? "?"} requests)`);
  } catch (e) {
    say(`::warning::walk brake (Supabase edge errors) skipped: logs API unreachable (${e?.name ?? "error"})`);
  }
}

async function cmdGap() {
  let lastEnded = null;
  for (const run of recentRuns(20)) {
    const job = walkJobOf(run.id);
    if (!job || !job.reached) continue;
    if (job.walk.status !== "completed") continue; // a walk in flight: the concurrency group orders us after it
    lastEnded = job.walk.completed_at;
    break;
  }
  const wait = gapRemainingSeconds(lastEnded);
  if (wait > 0) {
    say(`::notice::walk brake (gap): the previous walk ended at ${lastEnded}; waiting ${wait} s so ${THRESHOLDS.minGapSeconds} s separate walks`);
    await sleep(wait * 1000);
  }
  say(`gap brake: clear (previous walk ended ${lastEnded ?? "unknown"}, minimum gap ${THRESHOLDS.minGapSeconds} s)`);
}

async function cmdCount() {
  // Completed walks: every walk job uploads `prod-qa-<spec>-<run id>` with
  // `if: always()` (the result, or the empty marker of a result the privacy
  // check withheld), so the artifact list names them in a few calls instead of
  // one jobs call per run (at 200 walks a day that was ~40k API calls a day,
  // past the GITHUB_TOKEN limit). In-flight runs are read one by one (few).
  const since = Date.now() - 24 * 3600_000;
  const runIds = new Set();
  for (let page = 1; page <= 20; page++) {
    const body = ghJson(`repos/${REPO}/actions/artifacts?per_page=100&page=${page}`);
    const artifacts = body.artifacts ?? [];
    let older = false;
    for (const a of artifacts) {
      const created = Date.parse(a.created_at ?? "");
      if (created < since) {
        older = true;
        continue;
      }
      const runId = a.workflow_run?.id;
      if (String(a.name).startsWith("prod-qa-") && runId && runId !== RUN_ID) runIds.add(runId);
    }
    if (older || artifacts.length < 100) break;
  }
  for (const run of recentRuns(30)) {
    if (run.status === "completed" || runIds.has(run.id)) continue;
    const job = walkJobOf(run.id);
    if (job?.reached) runIds.add(run.id);
  }
  console.log(`used=${runIds.size}`);
}

/** Exit 0 only when the readings file passes `judgeSr1Readings`. Prints the verdict, never the file. */
async function cmdSr1Check() {
  const file = process.argv[3] ?? "";
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    say("sr1 readings: the file could not be read");
    process.exit(1);
  }
  const verdict = judgeSr1Readings(text);
  say(`sr1 readings: ${verdict.why}`);
  if (!verdict.publish) process.exit(1);
}

const COMMANDS = {
  health: cmdHealth,
  build: cmdBuild,
  deploy: cmdDeploy,
  errors: cmdErrors,
  supabase: cmdSupabase,
  gap: cmdGap,
  count: cmdCount,
  "sr1-check": cmdSr1Check,
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const cmd = COMMANDS[process.argv[2] ?? ""];
  if (!cmd) {
    console.error(`usage: walk-brakes.mjs <${Object.keys(COMMANDS).join("|")}>`);
    process.exit(2);
  }
  await cmd();
}
