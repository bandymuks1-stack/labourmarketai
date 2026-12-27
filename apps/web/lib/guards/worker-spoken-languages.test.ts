import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  SPOKEN_LANGUAGE_CODES,
  WORKER_LANGUAGES,
  WORKER_RECORDABLE_LANGUAGES,
  WORKER_SPOKEN_LANGUAGES_WIDENED,
  isWorkerLanguage,
} from "@/lib/worker/worker-languages-model";
import {
  exactSpokenLanguageOption,
  filterSpokenLanguageOptions,
  spokenLanguageName,
  spokenLanguageNamed,
  spokenLanguageOptionsForLocale,
} from "@/lib/worker/spoken-language-names";

/**
 * THE LANGUAGES A WORKER SPEAKS (owner decision 2026-12-02).
 *
 *  1. They are ISO 639-1 (`SPOKEN_LANGUAGE_CODES`), named from CLDR — never
 *     the interface locales of `lib/i18n/config.ts`.
 *  2. The code never offers a language the database refuses: the wide list may
 *     be on only while docs/APPLIED_LEDGER.md lists
 *     `*_worker_spoken_languages_iso639_v1.sql`.
 *  3. That migration's CHECK and its RPC admit exactly `SPOKEN_LANGUAGE_CODES`.
 *  4. A list of 183 is searched, not scrolled: every picker names the languages
 *     in the reader's language and finds one by any of its names.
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

  it("are not the interface locales: neither the model nor the names import anything from i18n", () => {
    for (const f of ["lib/worker/worker-languages-model.ts", "lib/worker/spoken-language-names.ts"]) {
      expect(readFileSync(join(APP, f), "utf8"), f).not.toMatch(/from "@\/lib\/i18n|from "\.\.\/i18n/);
    }
  });

  it("every spoken language has a name of its own in the language of every reader", () => {
    for (const locale of ["lt", "en", "ru", "nl", "de", "pl", "sv", "uk", "da", "et", "lv", "no"]) {
      const names = SPOKEN_LANGUAGE_CODES.map((code) => spokenLanguageName(code, locale));
      expect(new Set(names).size, locale).toBe(SPOKEN_LANGUAGE_CODES.length);
      // A bare code is what the reader would see when no name is known.
      SPOKEN_LANGUAGE_CODES.forEach((code, i) => expect(names[i], `${locale} ${code}`).not.toBe(code.toUpperCase()));
    }
    expect(spokenLanguageName("tr", "en")).toBe("Turkish");
    expect(spokenLanguageName("tr", "lt")).toBe("Turkų");
  });

  it("the picker's list holds every recordable language once, the ones an employer can require first", () => {
    const options = spokenLanguageOptionsForLocale("lt");
    expect(options.map((o) => o.value).sort()).toEqual([...WORKER_RECORDABLE_LANGUAGES].sort());
    expect(options.slice(0, WORKER_LANGUAGES.length).map((o) => o.value).sort()).toEqual([...WORKER_LANGUAGES].sort());
  });

  it("a language is found by its name on screen, in itself, in another language and by its code", () => {
    const options = spokenLanguageOptionsForLocale("lt");
    const first = (q: string) => filterSpokenLanguageOptions(options, q)[0]?.value;
    expect(filterSpokenLanguageOptions(options, "turk").map((o) => o.value).sort()).toEqual(["tk", "tr"]);
    for (const q of ["Türkçe", "turkce", "Turkish", "турецкий", "tr", "TR"]) expect(first(q), q).toBe("tr");
    expect(first("Українська")).toBe("uk");
    expect(first("arab")).toBe("ar");
    expect(filterSpokenLanguageOptions(options, "qqqq")).toEqual([]);
    expect(filterSpokenLanguageOptions(options, "")).toHaveLength(options.length);
    // Leaving the search keeps a complete name, never a bare code.
    expect(exactSpokenLanguageOption(options, "Turkish")?.value).toBe("tr");
    expect(exactSpokenLanguageOption(options, "tr")).toBeNull();
    expect(spokenLanguageNamed("Akan")).toBe("ak");
    expect(spokenLanguageNamed("Twi")).toBe("tw");
  });

  it("every picker is the searchable one, and a list drawn on the server is built there", () => {
    const read = (f: string) => readFileSync(join(APP, f), "utf8");
    const picker = read("components/app/spoken-language-picker.tsx");
    expect(picker).toMatch(/<DarkListbox[\s\S]*?\bsearchable\b/);
    for (const f of ["components/app/worker-languages-section.tsx", "components/app/conversation/inline-action-form.tsx"]) {
      expect(read(f), f).toContain("<SpokenLanguagePicker");
      // Browsers know fewer language names than the server.
      expect(read(f), f).not.toMatch(/spokenLanguageOptionsForLocale\(|spokenLanguageName\(/);
    }
    expect(read("app/[locale]/dashboard/profile/page.tsx")).toMatch(/options=\{spokenLanguageOptionsForLocale\(locale\)\}/);
  });

  it("only what the database admits is recordable", () => {
    const ledger = readFileSync(join(REPO, "docs/APPLIED_LEDGER.md"), "utf8");
    const applied = ledger.includes(MIGRATION_SUFFIX);
    if (!applied) expect(WORKER_SPOKEN_LANGUAGES_WIDENED, "off while the ledger does not list the migration").toBe(false);
    expect(WORKER_SPOKEN_LANGUAGES_WIDENED).toBe(true);
    expect([...WORKER_RECORDABLE_LANGUAGES]).toEqual([...SPOKEN_LANGUAGE_CODES]);
    expect(isWorkerLanguage("en")).toBe(true);
    expect(isWorkerLanguage("tr")).toBe(true);
    expect(isWorkerLanguage("xx")).toBe(false);
  });

  it("the widening migration admits exactly the spoken set (CHECK and RPC)", () => {
    const dir = join(REPO, "supabase", "migrations");
    const file = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith(MIGRATION_SUFFIX)) : undefined;
    expect(file, MIGRATION_SUFFIX).toBeDefined();
    const sql = readFileSync(join(dir, file!), "utf8");
    const lists = [...sql.matchAll(/in \(\s*((?:'[a-z]{2}',?\s*)+)\)/g)].map((m) =>
      [...m[1].matchAll(/'([a-z]{2})'/g)].map((x) => x[1]),
    );
    const spoken = lists.filter((l) => l.length > 100);
    expect(spoken.length, "the CHECK and save_worker_language_v1").toBeGreaterThanOrEqual(2);
    for (const l of spoken) expect(l).toEqual([...SPOKEN_LANGUAGE_CODES]);
  });
});
