import { afterEach, describe, expect, it, vi } from "vitest";

import {
  observationToDbRow,
  writeEurostatObservations,
  type ObservationInsertClient,
  type ObservationUpdateFilter,
} from "./eurostat-observation-writer";
import type { IntelligenceObservationV1 } from "@/lib/intelligence/observation-contract";

function eurostatObs(
  overrides: Partial<IntelligenceObservationV1> = {},
): IntelligenceObservationV1 {
  return {
    subjectKind: "geo_market",
    subjectId: "EU27_2020",
    metricKey: "labour.employment_rate",
    geo: { country: null, region: null, city: null },
    window: { start: "2025-04-01", end: "2025-06-30" },
    valueNumeric: 76.1,
    unit: "pc_pop",
    statMethod: "ratio",
    sourceKind: "public_official",
    sourceKey: "eurostat",
    sourceUrl: "https://ec.europa.eu/eurostat/api/x",
    derivationIds: [],
    capturedAt: "2026-06-11T21:00:00.000Z",
    validFrom: "2026-06-11T21:00:00.000Z",
    validTo: null,
    sampleSize: null,
    confidence: null,
    transformVersion: "eurostat_v1",
    privacyClass: "public_aggregate",
    freshnessStatus: "fresh",
    provenance: [{ step: "dataset", ref: "lfsi_emp_q" }],
    contentHash: "hash_emp_eu",
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

/** An in-memory table with the three things the writer relies on: the unique
 *  content_hash, `lt` on captured_at and `is null` on valid_to. */
function memoryClient() {
  const rows: Record<string, unknown>[] = [];
  const update = vi.fn((values: Record<string, unknown>) => {
    const tests: ((r: Record<string, unknown>) => boolean)[] = [];
    const chain: ObservationUpdateFilter = {
      eq: (c, v) => (tests.push((r) => r[c] === v), chain),
      lt: (c, v) => (tests.push((r) => String(r[c]) < v), chain),
      is: (c, v) => (tests.push((r) => r[c] === v), chain),
      then: (done, fail) => {
        for (const r of rows) if (tests.every((t) => t(r))) Object.assign(r, values);
        return Promise.resolve({ error: null }).then(done, fail);
      },
    };
    return chain;
  });
  const insert = vi.fn(async (added: readonly Record<string, unknown>[]) => {
    if (rows.some((r) => r.content_hash === added[0].content_hash)) {
      return { error: { code: "23505", message: "duplicate key" } };
    }
    rows.push({ ...added[0] });
    return { error: null };
  });
  const client: ObservationInsertClient = { from: () => ({ insert, update }) };
  return { client, rows, insert, update };
}

function enable() {
  vi.stubEnv("EUROSTAT_SOURCE_ENABLED", "on");
  vi.stubEnv("EUROSTAT_KILL_SWITCH", "");
}

describe("observationToDbRow", () => {
  it("maps every field to the snake_case DB shape", () => {
    const row = observationToDbRow(eurostatObs());
    expect(row.metric_key).toBe("labour.employment_rate");
    expect(row.geo_country).toBeNull();
    expect(row.window_start).toBe("2025-04-01");
    expect(row.source_key).toBe("eurostat");
    expect(row.content_hash).toBe("hash_emp_eu");
    expect(row.transform_version).toBe("eurostat_v1");
    expect(row.privacy_class).toBe("public_aggregate");
  });
});

describe("writeEurostatObservations — last-gate refusals", () => {
  it("WRITES when eurostat is activated (boundary passes) — idempotent insert", async () => {
    // eurostat is now confirmed+on → the import boundary allows the write.
    enable();
    const { client, insert } = memoryClient();
    const res = await writeEurostatObservations(client, [eurostatObs()], "snap-1");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.attempted).toBe(1);
      expect(res.inserted).toBe(1);
      expect(res.duplicates).toBe(0);
    }
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("treats a unique-violation on content_hash as an idempotent duplicate, not an error", async () => {
    enable();
    const { client } = memoryClient();
    await writeEurostatObservations(client, [eurostatObs()], "snap-0");
    const res = await writeEurostatObservations(client, [eurostatObs()], "snap-1");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.inserted).toBe(0);
      expect(res.duplicates).toBe(1);
    }
  });

  it("REFUSES entirely when the kill switch is engaged (no client call)", async () => {
    vi.stubEnv("EUROSTAT_SOURCE_ENABLED", "on");
    vi.stubEnv("EUROSTAT_KILL_SWITCH", "on");
    const { client, insert } = memoryClient();
    const res = await writeEurostatObservations(client, [eurostatObs()], "snap-1");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reasonCode).toBe("not_operational");
    expect(insert).not.toHaveBeenCalled();
  });

  it("REFUSES a non-eurostat row", async () => {
    enable();
    const { client } = memoryClient();
    const res = await writeEurostatObservations(
      client,
      [eurostatObs({ sourceKey: "cvbankas_salary" })],
      "snap-1",
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reasonCode).toBe("not_eurostat_row");
  });
});

describe("writeEurostatObservations — a revision supersedes the earlier publication", () => {
  const revised = eurostatObs({
    valueNumeric: 76.4,
    capturedAt: "2026-09-11T09:00:00.000Z",
    validFrom: "2026-09-11T09:00:00.000Z",
    contentHash: "hash_emp_eu_revised",
  });
  const current = (rows: Record<string, unknown>[]) =>
    rows.filter((r) => r.valid_to === null).map((r) => r.content_hash);

  it("leaves one current row per figure and keeps the old value as history", async () => {
    enable();
    const { client, rows } = memoryClient();
    const others = [
      eurostatObs({ subjectId: "LT", contentHash: "other_geo" }),
      eurostatObs({ metricKey: "labour.unemployment_rate", contentHash: "other_metric" }),
      eurostatObs({ window: { start: "2025-01-01", end: "2025-03-31" }, contentHash: "other_window" }),
    ];
    await writeEurostatObservations(client, [eurostatObs(), ...others], "snap-1");
    await writeEurostatObservations(client, [revised], "snap-2");
    expect(current(rows)).toEqual(["other_geo", "other_metric", "other_window", "hash_emp_eu_revised"]);
    expect(rows[0]).toMatchObject({ value_numeric: 76.1, valid_to: "2026-09-11T09:00:00.000Z" });
  });

  it("a repeated run finishes an interrupted one, and an older publication closes nothing", async () => {
    enable();
    const { client, rows } = memoryClient();
    rows.push(observationToDbRow(eurostatObs()), observationToDbRow(revised));
    await writeEurostatObservations(client, [eurostatObs()], "older");
    expect(current(rows)).toEqual(["hash_emp_eu", "hash_emp_eu_revised"]);
    await writeEurostatObservations(client, [revised], "again");
    expect(current(rows)).toEqual(["hash_emp_eu_revised"]);
  });

  it("a failed close stops the run instead of reporting success", async () => {
    enable();
    const { client, update } = memoryClient();
    const failing = { ...client.from("t"), update: (v: Record<string, unknown>) => {
      const chain = update(v);
      chain.is = () => Promise.resolve({ error: { code: "42501", message: "denied" } }) as unknown as ObservationUpdateFilter;
      return chain;
    } };
    await expect(
      writeEurostatObservations({ from: () => failing }, [eurostatObs()], "snap-1"),
    ).rejects.toThrow("eurostat_supersede_failed:42501");
  });
});
