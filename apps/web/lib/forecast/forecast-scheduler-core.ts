import { computeProjectForecast, FORECAST_ENGINE_VERSION, type ProjectForecast } from "./forecast-engine";
import { buildForecastFacts, type ForecastFactRows } from "./forecast-facts";
import { compareForecasts, factsFingerprint, forecastStatement } from "./forecast-history";
import { isForecastMode, recomputeDecision, type ForecastMode } from "./forecast-modes";

/**
 * THE RECOMPUTE PASS — one bounded sweep of due projects (Stage 7).
 *
 * Runs ONLY in the scheduler (the VPS cron route, every 5 minutes), never in
 * a user request. Each pass:
 *   1. reads at most `limit` CANDIDATES from the database (coarse cadence
 *      prefilter, signalled live projects first);
 *   2. asks THE cadence rule (`recomputeDecision`) whether each is due — a
 *      live project still inside its debounce window is left for a later tick;
 *   3. reads the project's fact rows, builds the facts through the canonical
 *      rules, runs THE engine, fingerprints the inputs, compares with the
 *      previous version;
 *   4. records it — a NEW VERSION only when the forecast or its inputs
 *      changed; otherwise only the "last computed" mark moves (bounded
 *      storage) — and consumes the signals it has seen.
 * Stops early at `timeBudgetMs`. One project failing never stops the pass.
 *
 * Pure orchestration: the store is injected; `nowIso` is passed in.
 */

export interface ForecastCandidate {
  readonly projectId: string;
  readonly mode: string;
  readonly enabled: boolean;
  readonly lastComputedAt: string | null;
  readonly lastVersion: number | null;
  readonly lastInputsHash: string | null;
  readonly firstSignalAt: string | null;
  readonly lastSignalAt: string | null;
  readonly maxSignalId: number | null;
  readonly lastForecast: ProjectForecast | null;
  /** projects.status. A project that became `completed` since its last
   *  forecast gets ONE final recompute, whatever the cadence, so the stored
   *  history ends with the actual (error measurement). */
  readonly projectStatus?: string | null;
}

export interface ForecastRecord {
  readonly projectId: string;
  readonly mode: ForecastMode;
  readonly reason: string;
  readonly computedAt: string;
  readonly asOf: string;
  readonly engineVersion: string;
  readonly inputsHash: string;
  readonly forecast: ProjectForecast;
  readonly comparison: unknown;
  readonly factsSummary: Record<string, unknown>;
  readonly storeVersion: boolean;
  readonly consumedSignalId: number | null;
}

export interface ForecastStore {
  dueCandidates(limit: number): Promise<readonly ForecastCandidate[] | null>;
  factRows(projectId: string, today: string): Promise<ForecastFactRows | null>;
  record(r: ForecastRecord): Promise<number | null>;
}

export interface RecomputePassResult {
  readonly candidates: number;
  readonly computed: number;
  readonly newVersions: number;
  readonly unchanged: number;
  readonly notDue: number;
  readonly failed: number;
  readonly stoppedEarly: boolean;
}

export const RECOMPUTE_PASS_LIMIT = 25;
export const RECOMPUTE_PASS_BUDGET_MS = 60_000;

type Facts = ReturnType<typeof buildForecastFacts>;

/** The unit the engine counts (leaf tasks, else stages; UNKNOWN tasks = no
 *  unit) — read from the FACTS, so the summary exists even when the forecast
 *  itself is not applicable (a completed project). */
function unitOf(facts: Facts) {
  if (facts.tasks && facts.tasks.total > 0) return facts.tasks;
  if (facts.tasks === null) return null;
  return facts.stages && facts.stages.total > 0 ? facts.stages : null;
}

/** Numbers-only snapshot stored with each version: what the error
 *  measurement needs once the actual is known. */
export function factsSummaryOf(facts: Facts): Record<string, unknown> {
  const unit = unitOf(facts);
  const done = unit ? Math.min(unit.done, unit.total) : null;
  const sorted = unit ? [...unit.completedOn].sort() : [];
  return {
    projectStatus: facts.project.status,
    hoursBasis: facts.hours?.basis ?? null,
    totalHours: facts.hours && facts.hours.complete ? facts.hours.totalHours : null,
    confirmedHours: facts.hours && facts.hours.complete ? facts.hours.confirmedHours : null,
    unitsDone: done,
    unitsTotal: unit ? unit.total : null,
    unitsRemaining: unit && done !== null ? unit.total - done : null,
    // The day the last finished unit was finished — the ACTUAL completion
    // day once nothing remains.
    lastUnitCompletedOn: sorted.length ? sorted[sorted.length - 1] : null,
    activePeople: facts.team?.activePeople ?? null,
    actualCostCents: facts.economics?.actualCostCents ?? null,
  };
}

export async function runRecomputePass(
  store: ForecastStore,
  opts: { readonly nowIso: string; readonly limit?: number; readonly timeBudgetMs?: number; readonly clockMs?: () => number },
): Promise<RecomputePassResult | null> {
  const limit = opts.limit ?? RECOMPUTE_PASS_LIMIT;
  const budget = opts.timeBudgetMs ?? RECOMPUTE_PASS_BUDGET_MS;
  // An ADVANCING monotonic clock: the budget must really bound the pass
  // (`nowIso` is the forecast's "as of" instant, not a stopwatch).
  const clock = opts.clockMs ?? (() => performance.now());
  const started = clock();
  const today = opts.nowIso.slice(0, 10);

  const candidates = await store.dueCandidates(limit);
  if (candidates === null) return null;

  let computed = 0;
  let newVersions = 0;
  let unchanged = 0;
  let notDue = 0;
  let failed = 0;
  let stoppedEarly = false;

  for (const c of candidates) {
    if (clock() - started > budget) {
      stoppedEarly = true;
      break;
    }
    const mode: ForecastMode = isForecastMode(c.mode) ? c.mode : "weekly";
    const finalRun = c.enabled && c.projectStatus === "completed";
    const decision = finalRun
      ? ({ due: true, reason: "final" } as const)
      : recomputeDecision(
          { mode, enabled: c.enabled, lastComputedAt: c.lastComputedAt, firstSignalAt: c.firstSignalAt, lastSignalAt: c.lastSignalAt },
          opts.nowIso,
        );
    if (!decision.due) {
      notDue++;
      continue;
    }
    try {
      const rows = await store.factRows(c.projectId, today);
      if (rows === null) {
        failed++;
        continue;
      }
      const facts = buildForecastFacts(c.projectId, today, rows);
      const forecast = computeProjectForecast(facts);
      const inputsHash = factsFingerprint(facts);
      let previousInputsHash = c.lastInputsHash;
      // A stored dated hash is equivalent only if the current evidence reproduces it exactly.
      if (c.lastForecast && previousInputsHash && previousInputsHash !== inputsHash &&
          previousInputsHash === factsFingerprint(facts, c.lastForecast.asOf)) {
        previousInputsHash = inputsHash;
      }
      const changed = c.lastForecast === null || previousInputsHash !== inputsHash ||
        forecastStatement(c.lastForecast) !== forecastStatement(forecast);
      const comparison =
        c.lastForecast && c.lastVersion !== null && previousInputsHash
          ? compareForecasts({ version: c.lastVersion, forecast: c.lastForecast, inputsHash: previousInputsHash }, { forecast, inputsHash })
          : null;
      const version = await store.record({
        projectId: c.projectId,
        mode,
        reason: decision.reason,
        computedAt: opts.nowIso,
        asOf: today,
        engineVersion: FORECAST_ENGINE_VERSION,
        inputsHash,
        forecast,
        comparison,
        factsSummary: factsSummaryOf(facts),
        storeVersion: changed,
        consumedSignalId: c.maxSignalId,
      });
      if (version === null) {
        failed++;
        continue;
      }
      computed++;
      if (changed) newVersions++;
      else unchanged++;
    } catch {
      failed++;
    }
  }

  return { candidates: candidates.length, computed, newVersions, unchanged, notDue, failed, stoppedEarly };
}
