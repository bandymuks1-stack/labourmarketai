import { describe, expect, it } from "vitest";

import { readTimer } from "./read-timing";

function clock() {
  let t = 0;
  return { now: () => t, set: (v: number) => { t = v; } };
}

describe("readTimer", () => {
  it("returns each read's own value and rejection unchanged", async () => {
    const timer = readTimer("test", { log: () => {} });
    await expect(timer.time("a", Promise.resolve(42))).resolves.toBe(42);
    await expect(timer.time("b", Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  });

  it("writes one line with labels and milliseconds when the batch was slow", async () => {
    const c = clock();
    const lines: string[] = [];
    const timer = readTimer("profile.worker", { now: c.now, log: (l) => lines.push(l), slowMs: 1000 });
    let finishSlow!: (v: { secret: string }) => void;
    const slow = timer.time("slow", new Promise<{ secret: string }>((r) => { finishSlow = r; }));
    c.set(100);
    await timer.time("fast", Promise.resolve("x"));
    c.set(1500);
    finishSlow({ secret: "never logged" });
    await slow;
    timer.flush();
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0]!);
    expect(line).toMatchObject({ event: "server_read_timing", surface: "profile.worker", total_ms: 1500, reads: 2 });
    expect(Object.keys(line.slowest)).toEqual(["slow", "fast"]);
    expect(lines[0]).not.toContain("never logged");
  });

  it("writes nothing for a fast batch", async () => {
    const lines: string[] = [];
    const timer = readTimer("profile.worker", { now: () => 0, log: (l) => lines.push(l) });
    await timer.time("a", Promise.resolve(1));
    timer.flush();
    expect(lines).toEqual([]);
  });
});
