import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  SPOKEN_LANGUAGE_CODES,
  WORKER_LANGUAGES,
  WORKER_RECORDABLE_LANGUAGES,
  WORKER_SPOKEN_LANGUAGES_WIDENED,
  isWorkerLanguage,
  workerLanguageName,
} from "@/lib/worker/worker-languages-model";

/**
 * THE LANGUAGES A WORKER SPEAKS (owner decision 2026-12-02).
 *
 *  1. They are ISO 639-1 (`SPOKEN_LANGUAGE_CODES`), named from CLDR — never
 *     the interface locales of `lib/i18n/config.ts`.
 *  2. The code never offers a language the database refuses: until the RED
 *     migration `*_worker_spoken_languages_iso639_v1.sql` is applied (listed
 *     in docs/APPLIED_LEDGER.md), only the 12 stored today are recordable.
 *  3. When that migration is in the repo, its CHECK and its RPC admit exactly
 *     `SPOKEN_LANGUAGE_CODES`.
 */

const APP = join(__dirname, "..", "..");
const REPO = join(APP, "..", "..");
const MIGRATION_SUFFIX = "_worker_spoken_languages_iso639_v1.sql";

describe("worker spoken languages", () => {
  it("are the ISO 639-1 set, distinct, and include every language stored today", () => {
    expect(new Set(SPOKEN_LANGUAGE_CODES).size).toBe(SPOKEN_LANGUAGE_CODES.length);
    for (const code of SPOKEN_LANGUAGE_CODES) expect(code).toMatch(/^[a-z]{2}$/);
    for (const code of WORKER_LANGUAGES) expect(SPOKEN_LANGUAGE_CODES as readonly string[]).toContain(code);
    expect(SPOKEN_LANGUAGE_CODES as readonly string[]).toContain("tr");
  });

  it("are not the interface locales: the model imports nothing from i18n", () => {
    const model = readFileSync(join(APP, "lib/worker/worker-languages-model.ts"), "utf8");
    expect(model).not.toMatch(/from "@\/lib\/i18n|from "\.\.\/i18n/);
  });

  it("every spoken language has a name", () => {
    for (const code of SPOKEN_LANGUAGE_CODES) expect(workerLanguageName(code).trim().length).toBeGreaterThan(0);
    expect(workerLanguageName("tr")).toBe("Türkçe");
    expect(workerLanguageName("lt")).toBe("Lietuvių");
  });

  it("only what the database admits is recordable", () => {
    const ledger = readFileSync(join(REPO, "docs/APPLIED_LEDGER.md"), "utf8");
    const applied = ledger.includes(MIGRATION_SUFFIX);
    if (!applied) expect(WORKER_SPOKEN_LANGUAGES_WIDENED, "flag stays off until the owner applies the RED migration").toBe(false);
    expect([...WORKER_RECORDABLE_LANGUAGES]).toEqual(
      WORKER_SPOKEN_LANGUAGES_WIDENED ? [...SPOKEN_LANGUAGE_CODES] : [...WORKER_LANGUAGES],
    );
    expect(isWorkerLanguage("en")).toBe(true);
    expect(isWorkerLanguage("tr")).toBe(WORKER_SPOKEN_LANGUAGES_WIDENED);
  });

  it("the widening migration, when in the repo, admits exactly the spoken set (CHECK and RPC)", () => {
    const dir = join(REPO, "supabase", "migrations");
    const file = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith(MIGRATION_SUFFIX)) : undefined;
    if (!file) return; // the RED PR is not merged yet — the pinned list rules
    const sql = readFileSync(join(dir, file), "utf8");
    const lists = [...sql.matchAll(/in \(\s*((?:'[a-z]{2}',?\s*)+)\)/g)].map((m) =>
      [...m[1].matchAll(/'([a-z]{2})'/g)].map((x) => x[1]),
    );
    const spoken = lists.filter((l) => l.length > 100);
    expect(spoken.length, "the CHECK and save_worker_language_v1").toBeGreaterThanOrEqual(2);
    for (const l of spoken) expect(l).toEqual([...SPOKEN_LANGUAGE_CODES]);
  });
});
