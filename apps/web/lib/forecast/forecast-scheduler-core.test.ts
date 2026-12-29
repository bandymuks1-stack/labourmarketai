import { describe, expect, it } from "vitest";

import type { ForecastFactRows } from "./forecast-facts";
import { actualFromVersions } from "./forecast-history";
import { runRecomputePass, type ForecastCandidate, type ForecastRecord, type ForecastStore } from "./forecast-scheduler-core";

const ROWS: ForecastFactRows = {
  project: { status: "live", start_date: "2026-09-01", end_date: "2026-12-01" },
  tasks: { rows: [{ key: "a", parent_key: null, status: "todo", resolved_at: null }], truncated: false },
  stages: { rows: [], truncated: false },
  journal: { rows: [], truncated: false },
  allocations: { rows: [], truncated: false },
  team: { active_people: 1, absences: [] },
  defects: { rows: [], failed_corrections: 0 },
  readiness: { workers_with_missing: 0 },
  economics: { budget_total_cents: null, budget_lines_cents: null, budget_lines: 0, actual_cost_cents: 0 },
};

const candidate = (over: Partial<ForecastCandidate>): ForecastCandidate => ({
  projectId: "p1",
  mode: "daily",
  enabled: true,
  lastComputedAt: null,
  lastVersion: null,
  lastInputsHash: null,
  firstSignalAt: null,
  lastSignalAt: null,
  maxSignalId: null,
  lastForecast: null,
  ...over,
});

function fakeStore(candidates: ForecastCandidate[], rows: ForecastFactRows | null = ROWS) {
  const records: ForecastRecord[] = [];
  const factReads: string[] = [];
  const store: ForecastStore = {
    dueCandidates: async () => candidates,
    factRows: async (id) => {
      factReads.push(id);
      return rows;
    },
    record: async (r) => {
      records.push(r);
      return (candidates.find((c) => c.projectId === r.projectId)?.lastVersion ?? 0) + (r.storeVersion ? 1 : 0);
    },
  };
  return { store, records, factReads };
}

const NOW = "2026-10-21T10:00:00.000Z"; // a Wednesday

describe("the recompute pass", () => {
  it("computes a due project and records version 1 with its provenance", async () => {
    const { store, records } = fakeStore([candidate({ maxSignalId: 7 })]);
    const r = await runRecomputePass(store, { nowIso: NOW });
    expect(r).toMatchObject({ candidates: 1, computed: 1, newVersions: 1, failed: 0 });
    expect(records[0]).toMatchObject({
      projectId: "p1",
      mode: "daily",
      reason: "first",
      computedAt: NOW,
      asOf: "2026-10-21",
      engineVersion: "forecast-engine-v1.1",
      storeVersion: true,
      consumedSignalId: 7,
      comparison: null,
    });
    expect(records[0].forecast.kind).toBe("forecast");
    expect(records[0].inputsHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("the same facts again add NO version — only the last-computed mark moves", async () => {
    const first = fakeStore([candidate({})]);
    await runRecomputePass(first.store, { nowIso: NOW });
    const prev = first.records[0];
    const again = fakeStore([
      candidate({ lastComputedAt: "2026-10-20T06:00:00.000Z", lastVersion: 1, lastInputsHash: prev.inputsHash, lastForecast: prev.forecast }),
    ]);
    const r = await runRecomputePass(again.store, { nowIso: NOW });
    expect(r).toMatchObject({ computed: 1, newVersions: 0, unchanged: 1 });
    expect(again.records[0].storeVersion).toBe(false);
    expect(again.records[0].comparison).toMatchObject({ previousVersion: 1, sameInputs: true });
  });

  const tomorrow = "2026-10-22T10:00:00.000Z";
  const progressRows: ForecastFactRows = {
    ...ROWS,
    tasks: {
      truncated: false,
      rows: ["done", "done", "done", "todo"].map((status, i) => ({
        key: String(i), parent_key: null, status, resolved_at: status === "done" ? "2026-10-19" : null,
      })),
    },
  };

  it.each([true, false])("a new UTC day keeps only real forecast changes (recorded hours: %s)", async (withHours) => {
    const rows: ForecastFactRows = withHours ? {
      ...progressRows,
      allocations: { truncated: false, rows: [{ worker_key: "worker", work_date: "2026-10-19", hours: 6, status: "approved" }] },
    } : progressRows;
    const first = fakeStore([candidate({})], rows);
    await runRecomputePass(first.store, { nowIso: NOW });
    const prev = first.records[0];
    // JSONB can return fields in a different order at every nesting level.
    const { completion, ...rest } = prev.forecast;
    const { method, ...details } = completion;
    const storedForecast = { ...rest, completion: { method, ...details } };
    const again = fakeStore([candidate({
      lastComputedAt: NOW, lastVersion: 1, lastInputsHash: prev.inputsHash, lastForecast: storedForecast,
    })], rows);
    const result = await runRecomputePass(again.store, { nowIso: tomorrow });

    expect(again.records[0]).toMatchObject({
      computedAt: tomorrow, inputsHash: prev.inputsHash, storeVersion: !withHours,
      forecast: { status: "ok", requiredHours: withHours ? 2 : null },
      comparison: { previousVersion: 1, sameInputs: true, completionShiftDays: withHours ? null : 1 },
    });
    if (withHours) {
      expect(again.records[0].forecast).toEqual({ ...prev.forecast, asOf: "2026-10-22" });
      expect(result).toMatchObject({ computed: 1, newVersions: 0, unchanged: 1 });
    } else {
      expect(prev.forecast.completion.date).toBe("2026-10-31");
      expect(again.records[0].forecast.completion.date).toBe("2026-11-01");
      expect(result).toMatchObject({ computed: 1, newVersions: 1, unchanged: 0 });
    }
  });

  it.each([true, false])("compares the old dated fingerprint to the recorded facts (unchanged: %s)", async (unchanged) => {
    const first = fakeStore([candidate({})]);
    await runRecomputePass(first.store, { nowIso: NOW });
    const rows = unchanged ? ROWS : { ...ROWS, project: { ...ROWS.project, start_date: "2026-09-02" } };
    // Persisted by the original algorithm for ROWS on October 21.
    const again = fakeStore([candidate({
      lastComputedAt: NOW, lastVersion: 1, lastInputsHash: "6faef1c75f9a3746", lastForecast: first.records[0].forecast,
    })], rows);
    await runRecomputePass(again.store, { nowIso: tomorrow });
    expect(again.records[0].forecast).toEqual({ ...first.records[0].forecast, asOf: "2026-10-22" });
    expect(again.records[0]).toMatchObject({
      storeVersion: !unchanged, comparison: { previousVersion: 1, sameInputs: unchanged },
    });
  });

  it("compares a stored v1 forecast and records the new engine version on the next due pass", async () => {
    const first = fakeStore([candidate({})]);
    await runRecomputePass(first.store, { nowIso: NOW });
    const previous = first.records[0];
    const next = fakeStore([candidate({
      lastVersion: 1,
      lastComputedAt: "2026-10-20T06:00:00.000Z",
      lastInputsHash: previous.inputsHash,
      lastForecast: { ...previous.forecast, engineVersion: "forecast-engine-v1" },
    })]);

    const result = await runRecomputePass(next.store, { nowIso: NOW });
    expect(result).toMatchObject({ computed: 1, newVersions: 1 });
    expect(next.records[0]).toMatchObject({
      engineVersion: "forecast-engine-v1.1",
      forecast: { engineVersion: "forecast-engine-v1.1" },
      comparison: { previousVersion: 1, sameInputs: true },
    });
  });

  it("a weekly project on a Wednesday, and a live project still debouncing, are left alone", async () => {
    const { store, factReads } = fakeStore([
      candidate({ projectId: "weekly", mode: "weekly" }),
      candidate({
        projectId: "live",
        mode: "live",
        lastComputedAt: "2026-10-21T08:00:00.000Z",
        firstSignalAt: "2026-10-21T09:59:30.000Z",
        lastSignalAt: "2026-10-21T09:59:30.000Z",
      }),
    ]);
    const r = await runRecomputePass(store, { nowIso: NOW });
    expect(r).toMatchObject({ computed: 0, notDue: 2 });
    expect(factReads).toEqual([]);
  });

  it("a switched-off organization is never computed", async () => {
    const { store, factReads } = fakeStore([candidate({ enabled: false })]);
    expect(await runRecomputePass(store, { nowIso: NOW })).toMatchObject({ computed: 0, notDue: 1 });
    expect(factReads).toEqual([]);
  });

  it("bounded: stops at the time budget, and one failing project never stops the pass", async () => {
    let t = 0;
    const { store, records } = fakeStore([candidate({ projectId: "a" }), candidate({ projectId: "b" }), candidate({ projectId: "c" })]);
    const r = await runRecomputePass(store, { nowIso: NOW, timeBudgetMs: 15, clockMs: () => (t += 10) });
    expect(r?.stoppedEarly).toBe(true);
    expect(records.length).toBeLessThan(3);

    const broken = fakeStore([candidate({ projectId: "x" })], null);
    expect(await runRecomputePass(broken.store, { nowIso: NOW })).toMatchObject({ computed: 0, failed: 1 });
  });

  // Two candidates whose fact read takes `readMs` — on the wall clock, or on an
  // injected one that `advance` moves.
  function slowStore(read: () => Promise<void>) {
    const records: ForecastRecord[] = [];
    const store: ForecastStore = {
      dueCandidates: async () => [candidate({ projectId: "a" }), candidate({ projectId: "b" })],
      factRows: async () => {
        await read();
        return ROWS;
      },
      record: async (r) => {
        records.push(r);
        return 1;
      },
    };
    return { store, records };
  }

  it("the DEFAULT clock really advances: a 1 ms budget stops a pass whose reads take 20 ms", async () => {
    const { store, records } = slowStore(() => new Promise((r) => setTimeout(r, 20)));
    const r = await runRecomputePass(store, { nowIso: NOW, timeBudgetMs: 1 });
    // A frozen clock would never stop the pass: both projects would be recorded.
    expect(r?.stoppedEarly).toBe(true);
    // The wall clock decides WHERE it stops: normally after the first project,
    // but a loaded machine can spend the 1 ms before the first one starts. The
    // second is never reached either way — its predecessor's read alone is 20 ms.
    // The exact count is pinned below, on an injected clock.
    expect(records.length).toBeLessThanOrEqual(1);
    expect(records.map((x) => x.projectId)).not.toContain("b");
  });

  it("the same pass on an injected clock: exactly the first project is recorded, then the budget stops it", async () => {
    let t = 0;
    const { store, records } = slowStore(async () => {
      t += 20;
    });
    const r = await runRecomputePass(store, { nowIso: NOW, timeBudgetMs: 1, clockMs: () => t });
    expect(r).toMatchObject({ candidates: 2, computed: 1, stoppedEarly: true });
    expect(records.map((x) => x.projectId)).toEqual(["a"]);
  });

  it("a project completed since its last forecast gets one final run that keeps the actual", async () => {
    const completed: ForecastFactRows = {
      ...ROWS,
      project: { ...ROWS.project, status: "completed" },
      tasks: { rows: [{ key: "a", parent_key: null, status: "done", resolved_at: "2026-10-20T15:00:00Z" }], truncated: false },
    };
    // A weekly project on a Wednesday: the cadence alone would wait for Sunday.
    const { store, records } = fakeStore(
      [candidate({ mode: "weekly", projectStatus: "completed", lastComputedAt: "2026-10-18T00:05:00.000Z", lastVersion: 3, lastInputsHash: "0".repeat(16) })],
      completed,
    );
    expect(await runRecomputePass(store, { nowIso: NOW })).toMatchObject({ computed: 1 });
    expect(records[0].reason).toBe("final");
    // The forecast is not applicable any more, but the facts summary still says what happened.
    expect(records[0].forecast.status).toBe("not_applicable");
    expect(records[0].factsSummary).toMatchObject({ projectStatus: "completed", unitsRemaining: 0, lastUnitCompletedOn: "2026-10-20" });
    expect(actualFromVersions([{ version: 4, factsSummary: records[0].factsSummary }])).toEqual({ completedOn: "2026-10-20", totalHours: 0 });
  });

  it("an unreadable candidate list is UNKNOWN (null), never 'nothing due'", async () => {
    const store: ForecastStore = { dueCandidates: async () => null, factRows: async () => null, record: async () => null };
    expect(await runRecomputePass(store, { nowIso: NOW })).toBeNull();
  });
});
