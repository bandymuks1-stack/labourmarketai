/**
 * Guard: a polled read in an e2e walk never waits for an element.
 *
 * The CR-0a / T-3 team-invite flake (signup-isolated, ~10% of walks): after
 * "add", the previous invitation link stays on screen for a moment; the
 * walk's `fresher()` did `count()` (1), then `code.first().innerText()`.
 * React removed the link in between (the product asked for the address),
 * and innerText() WAITED for a link that never came back. Its `.catch()`
 * never fired, so one call hung the whole `expect.poll` for 30 s while the
 * address field was on screen (probe timelines, run 47275152452).
 *
 * `count()` followed by a waiting read of the same locator is a
 * check-then-act race. Inside a poll, read what is there NOW:
 * `allInnerTexts()` / `allTextContents()`, or pass a short `{ timeout }`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const E2E = resolve(__dirname, "..", "..", "tests", "e2e");
const specs = readdirSync(E2E).filter((f) => f.endsWith(".spec.ts"));
const read = (f: string) => readFileSync(resolve(E2E, f), "utf8");

/** `if ((await x.count()) === 0) return …;` then `x.first().innerText()` with no timeout. */
const COUNT_THEN_WAITING_READ =
  /if \(\(await (\w+)\.count\(\)\) === 0\) return[^;]*;\s*\n[^\n]*\b\1\.first\(\)\.(?:innerText|textContent|inputValue|getAttribute)\(\)/g;

describe("e2e polls never wait inside a read", () => {
  it("no spec reads a locator with a waiting call right after counting it", () => {
    const offenders = specs.flatMap((f) =>
      [...read(f).matchAll(COUNT_THEN_WAITING_READ)].map((m) => `${f}: ${m[0].split("\n")[0].trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it("the team-invite walks read the link without waiting", () => {
    for (const f of [
      "client-review-isolated.spec.ts",
      "subcontractor-chain-isolated.spec.ts",
      "teams-projects-isolated.spec.ts",
    ]) {
      const src = read(f);
      const fresher = src.slice(src.indexOf("const fresher = async"), src.indexOf("};", src.indexOf("const fresher = async")));
      expect(fresher, f).toContain("allInnerTexts()");
      expect(fresher, f).not.toMatch(/\.innerText\(/);
    }
  });

  it("the pattern this guard looks for is the one that hung", () => {
    const racy = `  const fresher = async () => {
    if ((await code.count()) === 0) return "";
    const text = (await code.first().innerText().catch(() => "")).trim();`;
    expect([...racy.matchAll(COUNT_THEN_WAITING_READ)]).toHaveLength(1);
  });
});
