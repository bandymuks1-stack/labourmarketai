import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * TWO CI TIMING WINDOWS THAT DECIDE WHETHER A CHECK HAPPENS AT ALL (2026-12-07).
 *
 * 1. prod-qa-walk.yml `debounce`: with cancel-in-progress on push, every merge
 *    less than 120 min after the previous one cancelled the waiting walk; on
 *    2026-12-07 all 7 push walks were cancelled and none reached production.
 *    A waiting walk must never be cancelled; GitHub keeps only one pending run
 *    per group, so a burst still spends at most two walks.
 * 2. db-backup.yml guard: a backup younger than the skip window skips the run.
 *    At 18 h two dropped scheduler slots left the backup 27 h old, past the
 *    26 h freshness alarm (#4028). 12 h keeps a margin for that.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const walk = readFileSync(join(ROOT, ".github", "workflows", "prod-qa-walk.yml"), "utf8");
const backup = readFileSync(join(ROOT, ".github", "workflows", "db-backup.yml"), "utf8");

function jobBlock(yaml: string, job: string): string {
  const start = yaml.indexOf(`\n  ${job}:\n`);
  expect(start, `job ${job} exists`).toBeGreaterThan(-1);
  const rest = yaml.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

describe("CI reliability windows", () => {
  it("a waiting production walk is never cancelled by a newer push", () => {
    const debounce = jobBlock(walk, "debounce");
    expect(debounce).toMatch(/group: prod-qa-walk-debounce-/);
    expect(debounce).toMatch(/\n\s+cancel-in-progress: false\n/);
    expect(debounce).not.toMatch(/cancel-in-progress: \$\{\{/);
  });

  it("the backup skip window stays well under the 26 h freshness alarm", () => {
    const m = backup.match(/SKIP_WITHIN_S=\$\(\( (\d+) \* 3600 \)\)/);
    expect(m, "SKIP_WITHIN_S is set in hours").not.toBeNull();
    expect(Number(m![1])).toBe(12);
  });
});
