import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { activeLocales } from "@/lib/i18n/config";
import { gatedLanguage } from "@/lib/structuring/sentence-language";
import { parseTimeWindow } from "@/lib/structuring/time-window";
import { looksDanish } from "@/lib/structuring/looks-danish";
import { looksSwedish } from "@/lib/structuring/looks-swedish";

/**
 * ACTIVATING DANISH CHANGES NOTHING FOR THE OTHER LANGUAGES (da, FN-8.5)
 *
 * Every Danish word a reader or the router knows opens only for a sentence
 * `looksDanish` recognises. `other-languages-unchanged-by-sv.test.ts` pins what
 * every reader says for ~2 000 real lt/en/ru/de/nl/pl sentences, and it runs
 * with the Danish vocabulary in place, so a leak fails THERE. This file pins the
 * gate itself, over whole catalogues, Swedish included.
 */
type Json = string | { [key: string]: Json };
function strings(value: Json, out: string[] = []): string[] {
  // Placeholder names (`{inviter}`) are code, not the sentence.
  if (typeof value === "string") out.push(value.replace(/\{[a-zA-Z]+\}/g, " "));
  else if (value && typeof value === "object") for (const child of Object.values(value)) strings(child, out);
  return out;
}
const catalogue = (locale: string): string[] =>
  strings(JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")) as Json);

describe("no other language's sentence is read as Danish", () => {
  it.each(activeLocales.filter((locale) => locale !== "da"))("%s: the whole catalogue", (locale) => {
    expect(catalogue(locale).filter((sentence) => looksDanish(sentence))).toEqual([]);
  });

  // Words Danish shares with Dutch, German and English are no evidence alone.
  it.each([
    "We zoeken 3 mensen voor deze opgaven vanaf 2027-01-01 voor 2 maanden",
    "Welke opgaven er zijn",
    "Kosten per mandag",
    "Vacature en annonce",
    "Wir suchen ledige Personen ab Januar für 2 Monate",
    "Die Annonce ist fertig",
    "Dine-in restaurant needs 3 cooks for 2 months",
    "Care giver wanted for 6 months",
  ])("%s", (sentence) => {
    expect(gatedLanguage(sentence)).toBeNull();
  });

  it("a Dutch need with \"opgaven\" keeps its end date", () => {
    const window = parseTimeWindow("We zoeken 3 mensen voor deze opgaven vanaf 2027-01-01 voor 2 maanden", "2026-12-24");
    expect(window).toMatchObject({ startIso: "2027-01-01", endIso: "2027-03-01" });
  });

  it("Swedish sentences keep the Swedish reading", () => {
    const swedish = catalogue("sv").filter((sentence) => looksSwedish(sentence));
    expect(swedish.length).toBeGreaterThan(5000);
    expect(swedish.filter((sentence) => gatedLanguage(sentence) !== "sv")).toEqual([]);
  });
});

describe("…and a Danish sentence is read as Danish, also where it resembles Swedish", () => {
  it.each([
    "Jeg har arbejdet 8 timer på byggepladsen",
    "Vis mine projekter",
    "Vi har brug for 5 svejsere",
    "Hvem er ledig i morgen?",
    "Jeg taler dansk og svensk",
    "Ledige job",
    "Kan du starte på mandag?",
    "Opret annonce",
    "Opgaven er klar",
  ])("%s", (sentence) => {
    expect(gatedLanguage(sentence)).toBe("da");
  });

  it("a word alone that says no language keeps the neutral reading", () => {
    for (const s of ["Okay", "Jonas", "Message Søren", "I worked in Aarhus for 2 years"]) {
      expect(gatedLanguage(s), s).toBeNull();
    }
  });
});
