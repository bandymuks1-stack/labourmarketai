import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { readWorkerCoreRow } from "@/lib/data/worker-core";
import {
  computeThermometer,
  type ThermometerResult,
} from "./thermometer";

/**
 * Thermometer data builder (S4) — assembles the two owner-formula components
 * for the signed-in worker under their own RLS + the aggregate RPC, and
 * degrades HONESTLY at every seam:
 *  - no worker / no primary profession / no (single) project link →
 *    insufficient_data with the position component missing;
 *  - migrations not applied yet (42P01 table / PGRST202·42883 function) →
 *    the affected component is simply missing — never an error surface,
 *    never a fake number.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export const SMALL_SAMPLE_N = 5;

export interface OwnThermometer {
  readonly result: ThermometerResult;
  /** Sample size behind the position average (workers with declared ranges). */
  readonly positionSampleN: number | null;
  /** Mandatory small-sample flag (n < SMALL_SAMPLE_N) when a score exists. */
  readonly smallSample: boolean;
  readonly country: string | null;
}

/** Map the own-thermometer read to the player-card view-model — one mapper
 *  for every mount (page + today screen), zero duplication. */
export function toThermometerView(
  t: OwnThermometer | null,
):
  | { kind: "score"; scoreEur: number; smallSample: boolean }
  | { kind: "insufficient_data"; missing: "position" | "market" | "both" }
  | null {
  if (!t) return null;
  return t.result.kind === "score"
    ? { kind: "score", scoreEur: t.result.scoreEur, smallSample: t.smallSample }
    : { kind: "insufficient_data", missing: t.result.missing };
}

const MISSING_FN_CODES = new Set(["42883", "PGRST202"]);
const MISSING_TABLE_CODE = "42P01";

export async function getOwnThermometer(): Promise<OwnThermometer | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // The ONE request-cached `workers` row (lib/data/worker-core). A failed or
  // absent row is "no thermometer", as before.
  const workerRead = await readWorkerCoreRow({ supabase, userId: user.id });
  const worker = workerRead.ok ? workerRead.value : null;
  if (!worker?.id) return null;
  const country: string | null = worker.current_location_country ?? null;

  // THE TWO WORKER-KEYED READS RUN TOGETHER, AND SO DO THE TWO AVERAGES
  // (phone LCP 2026-12-02). The profession and the assignment need only
  // `worker.id`; the position average and the market average need only
  // what those two return. Production traces showed them as five sequential
  // waves at the tail of the journal and the profile. Same reads, same
  // inputs, same degradations — two waves fewer.
  //
  // Primary profession — the "position" of the formula.
  // The worker's single active project assignment (ambiguous → no link).
  // This is NOT a headcount: it only finds the one roster project the salary
  // aggregate (project_position_salary_avg) is asked about. That aggregate is a
  // peer-salary read and is deliberately NOT widened to team members
  // (20261003150700), so a team-only worker honestly gets no project link here
  // rather than a figure computed over people they are not rostered with.
  const [{ data: wp }, { data: pwa }] = await Promise.all([
    asAny(supabase)
      .from("worker_professions")
      .select("profession_id")
      .eq("worker_id", worker.id)
      .eq("is_primary", true)
      .maybeSingle(),
    asAny(supabase)
      .from("project_worker_assignments")
      .select("project_id")
      .eq("worker_id", worker.id)
      .eq("status", "active"),
  ]);
  const professionId: string | null = wp?.profession_id ?? null;
  let projectId: string | null = null;
  if (Array.isArray(pwa) && pwa.length === 1) {
    projectId = pwa[0]?.project_id ?? null;
  }

  const [position, market] = await Promise.all([
    // Component 1 — position average (aggregate RPC; missing fn → missing).
    readPositionAverage(supabase, projectId, professionId),
    // Component 2 — admin-entered market average for profession × country.
    readMarketAverage(supabase, professionId, country),
  ]);
  const { positionAvgEur, positionSampleN } = position;
  const marketAvgEur = market;

  const result = computeThermometer({ positionAvgEur, marketAvgEur });
  return {
    result,
    positionSampleN,
    smallSample:
      result.kind === "score" &&
      (positionSampleN === null || positionSampleN < SMALL_SAMPLE_N),
    country,
  };
}

/** Component 1 of the thermometer — the position average (aggregate RPC;
 *  a missing function or any error degrades to missing, never a partial
 *  score). Unchanged logic, lifted so it can run beside component 2. */
async function readPositionAverage(
  supabase: SupabaseClient,
  projectId: string | null,
  professionId: string | null,
): Promise<{ positionAvgEur: number | null; positionSampleN: number | null }> {
  let positionAvgEur: number | null = null;
  let positionSampleN: number | null = null;
  if (projectId && professionId) {
    const { data, error } = await asAny(supabase).rpc(
      "project_position_salary_avg",
      { p_project_id: projectId, p_profession_id: professionId },
    );
    if (!error && Array.isArray(data) && data.length > 0) {
      const row = data[0] as { avg_mid_eur: number | null; sample_n: number | null };
      if (
        typeof row.avg_mid_eur === "number" ||
        typeof row.avg_mid_eur === "string"
      ) {
        const avg = Number(row.avg_mid_eur);
        if (Number.isFinite(avg) && avg > 0) {
          positionAvgEur = avg;
          positionSampleN = typeof row.sample_n === "number" ? row.sample_n : null;
        }
      }
    } else if (error && !MISSING_FN_CODES.has(error.code ?? "")) {
      // Any non-"not applied yet" error still degrades to missing — but we
      // never surface a partial score.
      positionAvgEur = null;
    }
  }
  return { positionAvgEur, positionSampleN };
}

/** Component 2 — the admin-entered market average for profession × country
 *  (a missing table or any error degrades to missing). Unchanged logic. */
async function readMarketAverage(
  supabase: SupabaseClient,
  professionId: string | null,
  country: string | null,
): Promise<number | null> {
  let marketAvgEur: number | null = null;
  if (professionId && country) {
    const { data, error } = await asAny(supabase)
      .from("market_rate_averages")
      .select("avg_rate_eur")
      .eq("profession_id", professionId)
      .eq("country", country)
      .eq("is_active", true)
      .maybeSingle();
    if (!error && data) {
      const avg = Number((data as { avg_rate_eur: unknown }).avg_rate_eur);
      if (Number.isFinite(avg) && avg > 0) marketAvgEur = avg;
    } else if (error && error.code !== MISSING_TABLE_CODE) {
      marketAvgEur = null;
    }
  }
  return marketAvgEur;
}
