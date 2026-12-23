/**
 * Monthly euro cap through the LIVE server wrapper: a refusal by the cap is a
 * pre-dispatch block, so its cost row lands as `rejected` and never sums into
 * the month's spend (no vendor, no network, no DB — every boundary is faked).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/config/request-host", () => ({ readRequestHost: vi.fn(async () => null) }));
vi.mock("@/lib/telemetry/analytics-attribution", () => ({
  resolveAnalyticsAttribution: vi.fn(async () => ({ organizationId: null })),
}));
vi.mock("./runtime/config", async () => {
  const core = await import("./runtime/config-core");
  return {
    getAiRuntimeConfig: () =>
      core.resolveAiRuntimeConfig({
        mode: "live", provider: "anthropic", apiKey: "test-key", model: undefined,
        timeoutMs: undefined, maxRetries: undefined, maxOutputTokens: undefined,
        dailyRunBudget: 10,
      }),
    getAiProviderStates: () => undefined,
  };
});
vi.mock("./runtime/audit-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./runtime/audit-store")>()),
  persistAiRunAudit: vi.fn(async () => true),
  countAiRunsTodayBestEffort: vi.fn(async () => 0),
}));
vi.mock("@/lib/usage/usage-cost-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/usage-cost-store")>()),
  persistUsageCostEvent: vi.fn(async () => true),
  usageLedgerReadClient: vi.fn(),
}));

import { runAiAgent } from "./run-agent-server";
import {
  readMonthAiSpendEurBestEffort,
  resetMonthAiSpendCache,
  type MonthSpendDb,
} from "./runtime/monthly-cost-cap";
import {
  buildUsageCostEventRow,
  persistUsageCostEvent,
  usageLedgerReadClient,
} from "@/lib/usage/usage-cost-store";
import type { AiRoutingAuditRecord } from "./runtime/task-routing";

/** One-page ledger holding `cents` of spend this month. */
function ledger(cents: number): MonthSpendDb {
  const page = { data: [{ cost: { actualCents: cents }, status: "success" }], error: null };
  const chain = {
    select: () => chain, eq: () => chain, neq: () => chain, gte: () => chain,
    lt: () => chain, order: () => chain, range: () => Promise.resolve(page),
  };
  return { from: () => chain } as unknown as MonthSpendDb;
}

describe("runAiAgent (live) — monthly cap refusal is not spend", () => {
  beforeEach(() => {
    resetMonthAiSpendCache();
    vi.stubEnv("AI_MONTHLY_COST_CAP_EUR", "1");
    vi.mocked(usageLedgerReadClient).mockResolvedValue(
      ledger(100) as unknown as Awaited<ReturnType<typeof usageLedgerReadClient>>,
    );
    vi.mocked(persistUsageCostEvent).mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("persists the refusal as a rejected row and leaves the month total unchanged", async () => {
    const out = await runAiAgent(
      "matching_explanation",
      {
        workerSkills: ["tiling"],
        companyNeed: "Two tilers for a six-week bathroom renovation in Vilnius.",
      },
      { locale: "en" },
    );
    expect(out.status).toBe("needs_review");
    if (out.status === "needs_review") {
      expect(out.reason).toBe("budget_exceeded");
      expect(out.detail).toContain("monthly AI cost cap reached");
    }
    expect(out.routing?.blocked).toBe("monthly_cost_cap");

    expect(persistUsageCostEvent).toHaveBeenCalledTimes(1);
    const record = vi.mocked(persistUsageCostEvent).mock.calls[0]![0] as AiRoutingAuditRecord;
    const row = buildUsageCostEventRow(record);
    // The refusal keeps the pre-run estimate: only the status keeps it out of spend.
    expect(row.cost.estimatedCents).toBeGreaterThan(0);
    expect(row.status).toBe("rejected");

    // The instance total is still the €1 the ledger holds — the refusal's
    // estimate was not added on top.
    expect(await readMonthAiSpendEurBestEffort(undefined, new Date(), 1)).toBeCloseTo(1, 10);
    expect(usageLedgerReadClient).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["global daily run budget", { runsToday: 10 }, "daily_run_budget", "daily run budget reached"],
    [
      "per-organization daily cap",
      { orgRunsToday: 3, orgDailyRunCap: 3 },
      "org_daily_run_cap",
      "organization daily AI allowance reached",
    ],
  ] as const)(
    "a %s refusal persists as rejected and never adds to the month's spend",
    async (_label, budgetOpts, blocked, detail) => {
      // Under the monthly cap (€1 spent of €5): only the daily guard refuses.
      vi.stubEnv("AI_MONTHLY_COST_CAP_EUR", "5");
      const out = await runAiAgent(
        "matching_explanation",
        {
          workerSkills: ["tiling"],
          companyNeed: "Two tilers for a six-week bathroom renovation in Vilnius.",
        },
        { locale: "en", ...budgetOpts },
      );
      expect(out.status).toBe("needs_review");
      if (out.status === "needs_review") {
        expect(out.reason).toBe("budget_exceeded");
        expect(out.detail).toContain(detail);
      }
      expect(out.routing?.blocked).toBe(blocked);

      expect(persistUsageCostEvent).toHaveBeenCalledTimes(1);
      const record = vi.mocked(persistUsageCostEvent).mock.calls[0]![0] as AiRoutingAuditRecord;
      const row = buildUsageCostEventRow(record);
      expect(row.cost.estimatedCents).toBeGreaterThan(0);
      expect(row.status).toBe("rejected");
      expect(await readMonthAiSpendEurBestEffort(undefined, new Date(), 5)).toBeCloseTo(1, 10);
    },
  );
});
