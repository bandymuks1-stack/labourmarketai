import "server-only";

/**
 * THE SCHEDULED EUROSTAT REFRESH — one bounded import session with fixed
 * inputs: the four allowlisted datasets for the one geography the product
 * shows (EU27_2020), so one request per dataset, the recorded session bound.
 * Twelve periods cover every window imported before and leave no gap between
 * runs. Everything else (fetch, validation, kill switch, supersede) is the
 * existing importer and writer; nothing here takes a caller's input.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { EUROSTAT_DATASETS } from "@/lib/intelligence/eurostat-source-v1";
import { EUROSTAT_CONTEXT_SUBJECT } from "@/lib/intelligence/intelligence-read";
import { runEurostatImport } from "./eurostat-importer";
import {
  writeEurostatObservations,
  type ObservationInsertClient,
} from "./eurostat-observation-writer";

const REFRESH_PERIODS = 12;

/** lm-cron.sh gives the call 300 s and logs nothing when it runs out, so the
 *  run ends itself earlier: the requests first, then the whole of it. */
const REQUEST_BUDGET_MS = 240_000;
const TOTAL_BUDGET_MS = 285_000;

export type EurostatRefreshResult =
  | { readonly kind: "off"; readonly reason: string }
  | {
      readonly kind: "done";
      readonly inserted: number;
      readonly duplicates: number;
      /** `<dataset>:<code>` of every dataset that brought no usable figure. */
      readonly failed: readonly string[];
    };

export async function refreshEurostatObservations(
  nowMs: number,
): Promise<EurostatRefreshResult> {
  const requests = new AbortController();
  const requestTimer = setTimeout(() => requests.abort(), REQUEST_BUDGET_MS);
  let totalTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      runRefresh(nowMs, requests.signal),
      new Promise<never>((_, reject) => {
        totalTimer = setTimeout(
          () => reject(new Error("eurostat_time_budget_spent")),
          TOTAL_BUDGET_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(requestTimer);
    clearTimeout(totalTimer);
  }
}

async function runRefresh(
  nowMs: number,
  signal: AbortSignal,
): Promise<EurostatRefreshResult> {
  const nowIso = new Date(nowMs).toISOString();
  const sessionId = `eurostat-refresh-${nowIso}`;
  const result = await runEurostatImport({
    mode: "persist",
    datasetCodes: EUROSTAT_DATASETS.map((d) => d.code),
    geos: [EUROSTAT_CONTEXT_SUBJECT],
    lastTimePeriod: REFRESH_PERIODS,
    nowMs,
    sessionId,
    startedAtIso: nowIso,
    finishedAtIso: nowIso,
    signal,
    persist: async (rows) => {
      const written = await writeEurostatObservations(
        createAdminClient() as unknown as ObservationInsertClient,
        rows,
        sessionId,
      );
      if (!written.ok) throw new Error(`eurostat_refused:${written.reasonCode}`);
      return written;
    },
  });
  if (!result.operational) {
    return { kind: "off", reason: result.blockedReason ?? "not_operational" };
  }
  return {
    kind: "done",
    inserted: result.persistedInserted,
    duplicates: result.persistedDuplicates,
    failed: result.outcomes
      .filter((o) => o.errorCode !== null || o.accepted === 0)
      .map((o) => `${o.datasetCode}:${o.errorCode ?? "nothing_accepted"}`),
  };
}
