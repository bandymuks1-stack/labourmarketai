import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { activeLocales } from "@/lib/i18n/config";
import {
  foldForMatch,
  matchProfessionAcrossLocales,
  matchProfessionByLabel,
} from "./public-vacancy-profession-match";
import {
  __SOURCE_TERM_OCCUPATIONS,
  boardPublisherTerms,
  isPublisherTermForProfession,
  publisherTermsForTypedWord,
} from "./public-vacancy-source-terms";

const catalogue = (locale: string) =>
  Object.entries(
    JSON.parse(readFileSync(join(process.cwd(), "messages", locale, "professions.json"), "utf8")) as Record<string, string>,
  ).map(([slug, label]) => ({ slug, label }));

/**
 * Production, 2026-11-14, signed out: `slaugytoja`, `медсестра`, `pielęgniarka`,
 * `Krankenschwester`, `verpleegkundige`, `buhalteris`, `бухгалтер`, `księgowy`,
 * `Buchhalter`, `boekhouder` each answered "0 vacancies" while the board held
 * nursing and accounting ads in the publishers' languages.
 */
describe("a typed job word with publisher search terms", () => {
  it("offers the nursing ads in every publisher language, for each reader language", () => {
    for (const word of ["slaugytoja", "nurse", "медсестра", "pielęgniarka", "Krankenschwester", "verpleegkundige"]) {
      expect(publisherTermsForTypedWord(word), word).toEqual([
        { language: "nb", term: "sykepleier" },
        { language: "sv", term: "sjuksköterska" },
      ]);
    }
  });

  it("offers the accounting ads likewise", () => {
    for (const word of ["buhalteris", "accountant", "bookkeeper", "бухгалтер", "księgowy", "Buchhalter", "boekhouder"]) {
      const terms = publisherTermsForTypedWord(word).map((t) => `${t.language}:${t.term}`);
      expect(terms, word).toEqual([
        "nb:regnskapsfører",
        "nb:regnskapsmedarbeider",
        "sv:redovisningsekonom",
        "sv:ekonomiassistent",
      ]);
    }
  });

  it("takes an inflected or unaccented form", () => {
    expect(publisherTermsForTypedWord("slaugytojos").length).toBeGreaterThan(0);
    expect(publisherTermsForTypedWord("pielegniarka").length).toBeGreaterThan(0);
    expect(publisherTermsForTypedWord("NURSE").length).toBeGreaterThan(0);
  });

  it("prefers no country or language: languages come in code order", () => {
    for (const [key, o] of Object.entries(__SOURCE_TERM_OCCUPATIONS)) {
      const langs = publisherTermsForTypedWord(o.typed[0]!).map((t) => t.language);
      expect(langs, key).toEqual([...langs].sort());
      expect(new Set(langs).size, `${key} names every publisher language`).toBe(
        Object.keys(o.publisher).length,
      );
    }
  });

  it("offers nothing for a publisher's own word, an unknown word or a short one", () => {
    expect(publisherTermsForTypedWord("sjuksköterska")).toEqual([]);
    expect(publisherTermsForTypedWord("psykolog")).toEqual([]);
    expect(publisherTermsForTypedWord("qqxzvw")).toEqual([]);
    expect(publisherTermsForTypedWord("nu")).toEqual([]);
    expect(publisherTermsForTypedWord("")).toEqual([]);
  });

  it("only the promoted words overlap with the catalogue, always for the same role", () => {
    const matches: Record<string, string> = {};
    for (const locale of activeLocales) {
      const options = catalogue(locale);
      for (const [key, o] of Object.entries(__SOURCE_TERM_OCCUPATIONS)) {
        for (const word of o.typed) {
          const slug = matchProfessionByLabel(word, options);
          if (slug === null) continue;
          expect(slug).toBe(o.profession);
          matches[[key, locale, word].join("/")] = slug;
        }
      }
    }
    expect(matches).toEqual({
      "accountant/en/accountant": "accountant",
      "accountant/lt/buhalteris": "accountant",
      "accountant/lt/buhalterė": "accountant",
      "accountant/ru/бухгалтер": "accountant",
      "accountant/pl/księgowy": "accountant",
      "accountant/pl/księgowa": "accountant",
      "accountant/de/buchhalter": "accountant",
      "accountant/de/buchhalterin": "accountant",
      "accountant/nl/boekhouder": "accountant",
      "project_manager/en/project manager": "project_manager",
      "project_manager/lt/projektų vadovas": "project_manager",
      "project_manager/pl/kierownik projektu": "project_manager",
      "project_manager/de/projektleiter": "project_manager",
      "salesperson/de/vertriebsmitarbeiter": "sales_specialist",
    });
  });

  it("no typed word names two occupations", () => {
    const seen = new Map<string, string>();
    for (const [key, o] of Object.entries(__SOURCE_TERM_OCCUPATIONS)) {
      for (const word of o.typed) {
        const f = foldForMatch(word);
        expect(seen.get(f) ?? key, `"${word}"`).toBe(key);
        seen.set(f, key);
      }
    }
  });
});

describe("a phrase is not an inflected form of a one-word profession", () => {
  // Production 2026-11-14: /pl/jobs?q=kierownik projektu redirected to ?profession=driver.
  const pl = catalogue("pl");
  it("kierownik projektu is not a driver; kierowcy still is", () => {
    expect(matchProfessionByLabel("kierownik projektu", pl)).toBe("project_manager");
    expect(matchProfessionByLabel("kierowcy", pl)).toBe("driver");
    expect(matchProfessionByLabel("kierowców", pl)).toBe("driver");
  });
  it("and it is offered as the project manager search", () => {
    expect(publisherTermsForTypedWord("kierownik projektu").map((t) => t.term)).toEqual([
      "prosjektleder",
      "projektledare",
    ]);
  });
});

describe("English words that answered zero for an existing profession", () => {
  const own = catalogue("en");
  const others = activeLocales.filter((l) => l !== "en").map(catalogue);
  it.each([
    ["warehouse operative", "warehouse_worker"],
    ["warehouse operator", "warehouse_worker"],
    ["janitor", "cleaner"],
    ["care assistant", "caregiver"],
    ["care worker", "caregiver"],
  ])("%s becomes the %s filter", (word, slug) => {
    expect(matchProfessionAcrossLocales(word, own, others)).toBe(slug);
  });
});

describe("untagged publisher ads remain reachable after catalogue promotion", () => {
  const cases = [
    ["accountant", "buhalteris", ["nb:regnskapsfører", "nb:regnskapsmedarbeider", "sv:redovisningsekonom", "sv:ekonomiassistent"]],
    ["project_manager", "kierownik projektu", ["nb:prosjektleder", "sv:projektledare"]],
    ["sales_specialist", "vertriebsmitarbeiter", ["nb:selger", "sv:säljare"]],
  ] as const;

  it.each(activeLocales)("keeps publisher links in text search on the %s board", (locale) => {
    const own = catalogue(locale);
    const others = activeLocales.filter((l) => l !== locale).map(catalogue);
    const redirectTarget = (query: string) => {
      const mapped = matchProfessionAcrossLocales(query, own, others);
      return mapped && !isPublisherTermForProfession(query, mapped) ? mapped : null;
    };
    for (const [slug, typed, expected] of cases) {
      expect(redirectTarget(typed)).toBe(slug);
      const links = boardPublisherTerms(slug, "", false);
      expect(links.map(({ language, term }) => [language, term].join(":"))).toEqual(expected);
      for (const { term } of links) {
        expect(redirectTarget(term), term).toBeNull();
        expect(boardPublisherTerms(null, term, false)).toEqual([]);
      }
    }
    expect(redirectTarget("welder")).toBe("welder");
    expect(redirectTarget("bookkeeper")).toBeNull();
    expect(boardPublisherTerms(null, "bookkeeper", false)).toEqual(boardPublisherTerms("accountant", "", false));
  });

  it("exempts only exact folded publisher words for their own profession", () => {
    expect(isPublisherTermForProfession(" SÄLJARE ", "sales_specialist")).toBe(true);
    expect(isPublisherTermForProfession("säljare", "accountant")).toBe(false);
    expect(isPublisherTermForProfession("projektledare senior", "project_manager")).toBe(false);
    expect(isPublisherTermForProfession("buhalteris", "accountant")).toBe(false);
  });

  it("does not widen saved, combined or unrelated searches", () => {
    expect(boardPublisherTerms("accountant", "", true)).toEqual([]);
    expect(boardPublisherTerms(null, "bookkeeper", true)).toEqual([]);
    expect(boardPublisherTerms("accountant", "payroll", false)).toEqual([]);
    expect(boardPublisherTerms("welder", "", false)).toEqual([]);
    expect(boardPublisherTerms(null, "", false)).toEqual([]);
  });
});

describe("the board shows the same-job links (source guard)", () => {
  const page = readFileSync(
    join(process.cwd(), "app", "[locale]", "(marketing)", "jobs", "page.tsx"),
    "utf8",
  );
  it("keeps normal text-search links above both empty and partial results", () => {
    expect(page).toContain('if (!profession && query && sp.saved !== "1")');
    expect(page).toContain("if (mapped && !isPublisherTermForProfession(query, mapped))");
    expect(page).toContain("const publisherTerms = boardPublisherTerms(profession, query, wantsSaved)");
    expect(page).toContain("{publisherTerms.length > 0 && (");
    expect(page.indexOf("{publisherTerms.length > 0 && (")).toBeLessThan(page.indexOf("{result.vacancies.length === 0 ? ("));
    expect(page).toContain("href={`/jobs?q=${encodeURIComponent(t.term)}`}");
    expect(page).toContain('data-testid="public-jobs-same-job-search"');
  });
});
