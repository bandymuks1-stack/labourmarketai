import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The caller's own `workers` row is read ONCE per render (DB load,
 * 2026-12-02). One profile load read that row several times, each with its
 * own column list (measured in production; evidence in the private record).
 * These readers only needed columns the
 * request-cached core row (`lib/data/worker-core.ts`) already carries, so they
 * read it from there; each keeps its own outcome for a failed read.
 */
const APP = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(APP, rel), "utf8");
const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

const READERS = [
  "lib/documents/readiness.ts",
  "lib/market/thermometer-data.ts",
  "lib/cv/athlete-profile-read.ts",
] as const;

describe("subset readers of the own worker row use the cached core row", () => {
  it.each(READERS)("%s reads the row through readWorkerCoreRow, not its own select", (rel) => {
    const src = code(rel);
    expect(src).toMatch(/import \{ readWorkerCoreRow \} from "@\/lib\/data\/worker-core"/);
    expect(src).toMatch(/readWorkerCoreRow\(\{ supabase, userId: (user\.id|profileId) \}\)/);
    expect(src).not.toMatch(/\.from\("workers"\)/);
  });

  it("the core row carries every column these readers use", () => {
    const core = read("lib/data/worker-core.ts");
    const full = core.slice(core.indexOf("const WORKER_FULL_COLS"), core.indexOf(";", core.indexOf("const WORKER_FULL_COLS")));
    const base = core.slice(core.indexOf("const WORKER_BASE_COLS"), core.indexOf(";", core.indexOf("const WORKER_BASE_COLS")));
    for (const column of ["id", "availability_status", "available_from", "current_location_country"]) {
      expect(full).toContain(column);
      expect(base).toContain(column);
    }
  });

  it("each reader keeps its own outcome for a failed read", () => {
    const docs = code("lib/documents/readiness.ts");
    expect(docs).toMatch(/if \(documentId && !workerRead\.ok\) return \{ kind: "error"/);
    expect(docs).toMatch(/if \(!worker\) return \{ kind: "no-worker" \};/);
    const thermometer = code("lib/market/thermometer-data.ts");
    expect(thermometer).toMatch(/const worker = workerRead\.ok \? workerRead\.value : null;\s*if \(!worker\?\.id\) return null;/);
    const athlete = code("lib/cv/athlete-profile-read.ts");
    expect(athlete).toMatch(/if \(!data\) return \{ workerId: null, countryCode: null \};/);
    expect(athlete).toMatch(/catch \{\s*return \{ workerId: null, countryCode: null \};/);
  });
});
