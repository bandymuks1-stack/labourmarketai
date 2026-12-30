import { describe, expect, it, vi } from "vitest";

import { readForecastProof, type ForecastProofSnapshot } from "./prod-qa-forecast-proof";

const now = () => Date.parse("2026-10-25T13:00:00Z");
function snapshot(version: number, lastVersion: number): ForecastProofSnapshot {
  return {
    cadence: "weekly",
    cadenceEnabled: true,
    latest: { version, computedAt: "2026-10-01T10:00:00Z", mode: "weekly" },
    state: { last_version: lastVersion, last_computed_at: "2026-10-25T01:00:00Z" },
  };
}

describe("the project execution walk's stored forecast evidence", () => {
  it("accepts an old unchanged v1 after a fresh recompute of v1", async () => {
    const read = vi.fn(async () => snapshot(1, 1));
    expect(await readForecastProof(read, now)).toMatchObject({ latest: { version: 1 }, ageDays: 0.5 });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("rejects a stale v1 when both reads of the scheduler report v7", async () => {
    const read = vi.fn(async () => snapshot(1, 7));
    await expect(readForecastProof(read, now)).rejects.toThrow("do not match");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("accepts the exact newer version after one concurrent write", async () => {
    const read = vi.fn(async () => snapshot(7, 7)).mockResolvedValueOnce(snapshot(1, 7));
    expect(await readForecastProof(read, now)).toMatchObject({ latest: { version: 7 }, ageDays: 0.5 });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reports an empty project only when both first reads are empty", async () => {
    const empty = { latest: null, state: null };
    expect(await readForecastProof(async () => empty, now)).toBeNull();
    const read = vi.fn(async (): Promise<ForecastProofSnapshot> => empty).mockResolvedValueOnce(snapshot(1, 7));
    await expect(readForecastProof(read, now)).rejects.toThrow("do not match");
  });

  it("requires a real current cadence even when the stored mode is known", async () => {
    await expect(readForecastProof(async () => ({ ...snapshot(1, 1), cadence: undefined }), now)).rejects.toThrow("cadence");
  });

  it.each([false, undefined])("keeps a stored version distinct from an inactive or unknown schedule (%s)", async (cadenceEnabled) => {
    const read = async () => ({ ...snapshot(1, 1), cadence: "hourly", cadenceEnabled });
    expect(await readForecastProof(read, now)).toMatchObject({
      latest: { version: 1 }, cadence: "hourly", schedule: cadenceEnabled === false ? "disabled" : "unknown",
    });
  });

  it("rejects a stale scheduler state even when its version matches", async () => {
    const old = snapshot(1, 1);
    old.state = { last_version: 1, last_computed_at: "2026-10-17T13:00:00Z" };
    await expect(readForecastProof(async () => old, now)).rejects.toThrow("past eight days");
  });
});
