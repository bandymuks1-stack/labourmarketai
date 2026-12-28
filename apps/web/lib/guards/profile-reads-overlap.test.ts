import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE PROFILE'S LATER READS OVERLAP (phone LCP 2026-12-02). The profile's
 * content paints when its HTML stream ends. Its last waves were two kinds of
 * reads that need only one earlier answer:
 *  - stage 6, which needs only `worker_professions`, waited for the whole
 *    stage-5 batch;
 *  - the overview's own reads, which need only the worker, started only
 *    when the overview began to render.
 * Both now start as soon as their one input is known. They still use the
 * same readers with the same inputs, and each is awaited where it was before.
 */
const ROOT = join(__dirname, "..", "..");
const PAGE = readFileSync(join(ROOT, "app/[locale]/dashboard/profile/page.tsx"), "utf8");
const HUB = readFileSync(join(ROOT, "components/app/profile-hub-overview.tsx"), "utf8");

describe("profile reads overlap", () => {
  it("stage 6 chains on worker_professions, not on the whole stage-5 batch", () => {
    expect(PAGE).toMatch(/const professionStageRead = workerProfessionsRead\.then\(\(\{ data \}\) => readProfessionStage\(data\)\);/);
    expect(PAGE).toMatch(/= await professionStageRead;/);
    // The stage-5 batch reuses the same read; worker_professions is read once.
    expect(PAGE.match(/\.from\("worker_professions"\)/g) ?? []).toHaveLength(1);
    expect(PAGE).toMatch(/^\s+(?:workerProfessionsRead|reads\.time\("professions", workerProfessionsRead\)),$/m);
  });

  it("keeps the background empty state hidden while another history page is available", () => {
    expect(PAGE).toContain('myOrgEvidence.kind === "ok" && (myOrgEvidence.records.length > 0 || myOrgEvidence.nextPage) ? null');
  });

  it("requests slow reads only on tabs that show them", () => {
    expect(PAGE).toContain('reads.time("compass", tab === "overview" || tab === "direction"');
    expect(PAGE).toContain('reads.time("workIntelligence", tab === "overview" || tab === "skills" || tab === "background"');
    expect(PAGE).toContain('reads.time("experienceRelationships", tab === "overview" || tab === "background"');
    expect(PAGE).toContain('reads.time("externalProfiles", tab === "background"');
    expect(PAGE).toContain('reads.time("trust", tab === "about"');
  });

  it("the overview's reads start as soon as the worker is known", () => {
    const start = PAGE.indexOf("const hubReads = tab === \"overview\" ? startProfileHubReads({ workerId, hasWorker: workerId !== null }) : undefined;");
    expect(start).toBeGreaterThan(PAGE.indexOf("const workerId = worker?.id ?? null;"));
    expect(start).toBeLessThan(PAGE.indexOf("if (workerId) {"));
    expect(PAGE).toMatch(/<ProfileHubOverview\s+reads=\{hubReads\}/);
    expect(HUB).toMatch(/await \(reads \?\? startProfileHubReads\(\{ workerId: workerId \?\? null, hasWorker \}\)\)/);
  });
});
