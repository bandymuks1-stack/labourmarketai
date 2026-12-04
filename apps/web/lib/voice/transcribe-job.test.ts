import { describe, expect, it } from "vitest";

import { createJob, createSlots, runInJob } from "../../../../services/transcribe/job.mjs";

/**
 * services/transcribe/job.mjs: the service frees its single job slot only after
 * `runInJob` settles, so it must settle only once the subprocess has EXITED, and
 * an aborted job (the client closed the tab) must kill the running subprocess.
 */
const sleeper = (ms: number) => [process.execPath, ["-e", `setTimeout(() => {}, ${ms})`]] as const;

describe("transcription job subprocesses", () => {
  it("abort kills the running subprocess and the run settles only after it exited", async () => {
    const job = createJob();
    const [cmd, args] = sleeper(20_000);
    const started = Date.now();
    const run = runInJob(job, cmd, [...args], 30_000);
    const [child] = [...job.children];
    expect(child).toBeDefined();
    setTimeout(() => job.abort(), 200);
    await expect(run).rejects.toBeDefined();
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    expect(job.children.size).toBe(0);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 20_000);

  it("a timeout also waits for the exit", async () => {
    const job = createJob();
    const [cmd, args] = sleeper(20_000);
    const run = runInJob(job, cmd, [...args], 300);
    const [child] = [...job.children];
    await expect(run).rejects.toBeDefined();
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  }, 20_000);

  it("an aborted job spawns nothing more", async () => {
    const job = createJob();
    job.abort();
    const [cmd, args] = sleeper(20_000);
    await expect(runInJob(job, cmd, [...args], 30_000)).rejects.toMatchObject({ code: "ABORTED" });
    expect(job.children.size).toBe(0);
  });

  it("a missing binary rejects without hanging", async () => {
    await expect(runInJob(createJob(), "definitely-not-installed-bin", [], 1_000)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("transcription slot pool", () => {
  it("refuses beyond max, and a double release frees only one slot", () => {
    const pool = createSlots(1);
    const release = pool.take();
    expect(release).not.toBeNull();
    expect(pool.full()).toBe(true);
    expect(pool.take()).toBeNull();
    release?.();
    release?.();
    expect(pool.inUse()).toBe(0);
    const a = pool.take();
    expect(a).not.toBeNull();
    expect(pool.take()).toBeNull();
  });
});
