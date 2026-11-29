/**
 * Platform-wide MONTHLY euro cap on AI vendor runs (cost guardrail).
 *
 * The daily run budget and the per-organization cap (org-run-cap.ts) count
 * RUNS; neither knows what a run cost. This caps the money itself: once this
 * calendar month's recorded vendor spend reaches the cap, further vendor runs
 * refuse with the same honest `budget_exceeded` outcome the other guards use.
 * Deterministic resolutions engage no vendor and are never capped.
 *
 * SOURCE OF TRUTH: `usage_cost_events` (event_type='usage'), the canonical
 * EUR-cent ledger that every live vendor run already writes once
 * (run-agent-server.ts → usage-cost-store.ts). Same read handle as the org cap
 * (`usageLedgerReadClient`); no second cost store, no migration. A row's spend
 * is its `cost.actualCents`, else its `cost.estimatedCents` (a run with only an
 * estimate still spent something); a row with neither adds nothing. Rows with
 * `status='rejected'` (pre-dispatch refusals — no vendor ran) are excluded.
 *
 * An estimate-only row counts at its estimate: conservative, so a free-tier
 * run that records an estimate but no billed cost moves the total towards the
 * cap even if the vendor charged nothing. An operator who sets a small cap on
 * free-tier traffic should expect it to bite early for that reason.
 *
 * MONTH: the UTC calendar month containing `now` — [1st 00:00Z, next 1st 00:00Z).
 *
 * READ COST (review 2026-11-15): the ledger is NOT scanned on every run. Each
 * server instance keeps one month total: a full read on first use, on a month
 * change and when the total is older than `RESYNC_MS`; in between, every run
 * this instance writes to the ledger adds its own cents (`noteMonthAiSpend`).
 * Another instance's spend is seen at the next resync, so the cap can be
 * overshot by at most what other instances spend inside one resync window.
 * There is NO row-count ceiling: the row count follows the number of AI calls,
 * not the money, so the month is always summed to the end (or until the sum
 * already reaches the cap, which proves the refusal). Only an unreadable
 * ledger refuses.
 *
 * FAILURE POLICY: FAIL-CLOSED. Unlike the org cap, this is an explicit money
 * ceiling the operator chose to set; an unreadable ledger means the platform
 * cannot prove it is under that ceiling, so the vendor run refuses (honest
 * `budget_exceeded`) instead of spending blind. With the cap unset nothing is
 * read and nothing changes.
 *
 * Env: AI_MONTHLY_COST_CAP_EUR — a non-negative number of euros (e.g. "20" or
 * "7.50"). Unset, empty or unparsable = OFF (no cap, no read). 0 means "no
 * vendor AI runs this month".
 */

/** The cap in euros, or null when OFF (unset / empty / invalid / negative). */
export function resolveMonthlyCostCapEur(
  raw: string | number | undefined = process.env.AI_MONTHLY_COST_CAP_EUR,
): number | null {
  if (raw === undefined || raw === null || String(raw).trim() === "") return null;
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/** [start, end) of the UTC calendar month containing `now`, as ISO strings. */
export function utcMonthWindow(now: Date = new Date()): { startIso: string; endIso: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { startIso: start.toISOString(), endIso: end.toISOString() };
}

export type MonthlyCostCapAssessment = "ok" | "budget_exceeded";

/**
 * `spendEur === null` means the spend could not be read: with a cap set that
 * is a refusal (fail-closed, see docblock). A null cap is OFF.
 */
export function assessMonthlyCostCap(
  spendEur: number | null,
  capEur: number | null,
): MonthlyCostCapAssessment {
  if (capEur === null) return "ok";
  if (spendEur === null) return "budget_exceeded";
  return spendEur >= capEur ? "budget_exceeded" : "ok";
}

type LedgerPage = PromiseLike<{
  data: Array<{ cost: Record<string, unknown> | null }> | null;
  error: { message?: string } | null;
}>;

export interface MonthSpendDb {
  from(table: string): {
    select(cols: string): {
      eq(col: string, v: string): {
        neq(col: string, v: string): {
          gte(col: string, v: string): {
            lt(col: string, v: string): {
              order(col: string, opts: { ascending: boolean }): {
                range(from: number, to: number): LedgerPage;
              };
            };
          };
        };
      };
    };
  };
}

const PAGE_ROWS = 1000;
/** How long one instance trusts its month total before reading the ledger again. */
export const RESYNC_MS = 5 * 60 * 1000;

function centsOf(cost: Record<string, unknown> | null): number {
  const actual = cost?.["actualCents"];
  if (typeof actual === "number" && Number.isFinite(actual)) return actual;
  const estimated = cost?.["estimatedCents"];
  if (typeof estimated === "number" && Number.isFinite(estimated)) return estimated;
  return 0;
}

/**
 * This instance's month total. `atLeast` marks a read that stopped as soon as
 * the sum reached the cap it was given: a lower bound, valid only for refusing
 * under a cap no higher than `cents`.
 */
interface MonthTotal {
  readonly monthStartIso: string;
  cents: number;
  readonly atLeast: boolean;
  readonly syncedAtMs: number;
}
let monthTotal: MonthTotal | null = null;
let inFlight: Promise<MonthTotal | null> | null = null;

/** Test hook: forget the instance's month total. */
export function resetMonthAiSpendCache(): void {
  monthTotal = null;
  inFlight = null;
}

/**
 * Add one ledger row this instance just wrote to the month total. A row
 * outside the cached month, a `rejected` row, or no cached total is a no-op
 * (the next full read counts it).
 */
export function noteMonthAiSpend(row: {
  readonly status: string;
  readonly occurred_at: string;
  readonly cost: Record<string, unknown> | null;
}): void {
  if (!monthTotal || row.status === "rejected") return;
  const { startIso, endIso } = utcMonthWindow(new Date(monthTotal.monthStartIso));
  if (row.occurred_at < startIso || row.occurred_at >= endIso) return;
  monthTotal.cents += centsOf(row.cost);
}

async function sumMonth(
  db: MonthSpendDb | undefined,
  now: Date,
  capCents: number | null,
): Promise<MonthTotal | null> {
  try {
    const client =
      db ??
      ((await (await import("@/lib/usage/usage-cost-store")).usageLedgerReadClient()) as MonthSpendDb);
    const { startIso, endIso } = utcMonthWindow(now);
    let cents = 0;
    for (let page = 0; ; page += 1) {
      const from = page * PAGE_ROWS;
      const { data, error } = await client
        .from("usage_cost_events")
        .select("cost")
        .eq("event_type", "usage")
        // `rejected` = the router refused BEFORE dispatch (cost ceiling,
        // unpriced model, human gate). buildUsageCostEventRow keeps the pre-run
        // estimate on those rows, but no vendor ran — they are not spend.
        // `error` rows did dispatch and stay counted (conservative).
        .neq("status", "rejected")
        .gte("occurred_at", startIso)
        .lt("occurred_at", endIso)
        // PK order keeps the paging stable while new rows land.
        .order("event_id", { ascending: true })
        .range(from, from + PAGE_ROWS - 1);
      if (error) {
        console.warn("[ai/monthly-cap] month spend unavailable — failing closed", {
          message: (error.message ?? "unknown").slice(0, 200),
        });
        return null;
      }
      const rows = data ?? [];
      for (const r of rows) cents += centsOf(r.cost);
      const done = rows.length < PAGE_ROWS;
      // The cap is already reached: the refusal is proven, the rest of the
      // month cannot lower the sum.
      if (!done && capCents !== null && cents >= capCents) {
        return { monthStartIso: startIso, cents, atLeast: true, syncedAtMs: now.getTime() };
      }
      if (done) return { monthStartIso: startIso, cents, atLeast: false, syncedAtMs: now.getTime() };
    }
  } catch (err) {
    console.warn("[ai/monthly-cap] month spend unavailable — failing closed", {
      message: (err instanceof Error ? err.message : "unknown").slice(0, 200),
    });
    return null;
  }
}

function usable(t: MonthTotal | null, now: Date, capCents: number | null): t is MonthTotal {
  if (!t) return false;
  if (t.monthStartIso !== utcMonthWindow(now).startIso) return false;
  if (now.getTime() - t.syncedAtMs >= RESYNC_MS) return false;
  // A lower bound answers only "is the cap reached?" for a cap it reaches.
  if (t.atLeast && (capCents === null || t.cents < capCents)) return false;
  return true;
}

/**
 * This UTC month's recorded vendor spend in euros, or null if unreadable.
 * With `capEur`, the read may stop once the sum reaches the cap (the result
 * is then a lower bound ≥ the cap). A passed `db` always reads it (tests);
 * without one the instance's month total is used while fresh.
 */
export async function readMonthAiSpendEurBestEffort(
  db?: MonthSpendDb,
  now: Date = new Date(),
  capEur: number | null = null,
): Promise<number | null> {
  const capCents = capEur === null ? null : Math.round(capEur * 100);
  if (db) {
    const t = await sumMonth(db, now, capCents);
    return t === null ? null : t.cents / 100;
  }
  if (usable(monthTotal, now, capCents)) return monthTotal.cents / 100;
  if (!inFlight) {
    inFlight = sumMonth(undefined, now, capCents).finally(() => {
      inFlight = null;
    });
  }
  const t = await inFlight;
  // An unreadable ledger is never cached: the next run reads again.
  if (t !== null) monthTotal = t;
  return t === null ? null : t.cents / 100;
}
