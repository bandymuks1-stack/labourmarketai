import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * OI-197 owner rules: a CV translation is a DERIVED VIEW. The original CV is
 * always kept unchanged; a translation never alters the person's facts,
 * competences or work history. The per-person AI meter only READS the
 * existing ledger. So the add-on modules below contain no write of any kind:
 * no insert / update / upsert / delete / rpc, and no import of a CV, profile,
 * journal or skills write action.
 */

const ROOT = join(__dirname, "..", "..");

const FILES = [
  ...readdirSync(join(ROOT, "lib/person-addons"))
    .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f))
    .map((f) => `lib/person-addons/${f}`),
  "lib/billing/person-ai-allowance.ts",
  "lib/billing/person-ai-allowance-core.ts",
];

const WRITES: readonly RegExp[] = [
  /\.insert\s*\(/,
  /\.update\s*\(/,
  /\.upsert\s*\(/,
  /\.delete\s*\(/,
  /\.rpc\s*\(/,
  /from\s+["'][^"']*-actions["']/,
];

describe("person add-on CV translation and AI meter never write", () => {
  it("the scanned modules exist", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(4);
    for (const f of FILES) expect(existsSync(join(ROOT, f)), f).toBe(true);
  });

  it("no write call and no write-action import", () => {
    const offenders: string[] = [];
    for (const f of FILES) {
      const src = readFileSync(join(ROOT, f), "utf8");
      for (const re of WRITES) if (re.test(src)) offenders.push(`${f} ~ ${re}`);
    }
    expect(offenders).toEqual([]);
  });

  it("every translated view is marked as a machine translation of the person's own CV", () => {
    const src = readFileSync(join(ROOT, "lib/person-addons/cv-translation-core.ts"), "utf8");
    expect(src).toMatch(/machine_translation_of_own_cv/);
    expect(src).toMatch(/machineTranslated:\s*true/);
  });
});
