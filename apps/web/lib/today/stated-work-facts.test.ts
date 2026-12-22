import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";

import { activeLocales } from "@/lib/i18n/config";
import { mobilityLabels, statedCountryCodes } from "@/lib/people/person-page-labels";
import * as identityStrip from "@/lib/player-card/identity-facts";
import * as statedFacts from "@/lib/today/stated-work-facts";
import { deriveStatedWorkFacts, type StatedWorkFactsRow } from "@/lib/today/stated-work-facts";
import { statedWorkFactLines } from "@/lib/today/stated-work-facts-labels";
import { PAST_GRACE_DAYS, deriveWorkCardChecks } from "@/lib/worker/work-card-plausibility";
import en from "@/messages/en.json";
import lt from "@/messages/lt.json";

const WEB = join(__dirname, "..", "..");
const source = (path: string) => readFileSync(join(WEB, path), "utf8");
const catalogue = (locale: string) => JSON.parse(source(`messages/${locale}.json`));

const TODAY = "2026-12-17";
const row = (p: Partial<StatedWorkFactsRow> = {}): StatedWorkFactsRow => ({
  availability_status: null,
  available_from: null,
  current_location_country: null,
  preferred_countries: null,
  salary_min_eur: null,
  salary_max_eur: null,
  ...p,
});
const facts = (p: Partial<StatedWorkFactsRow>) => deriveStatedWorkFacts(row(p), TODAY);
const fullLines = (p: Partial<StatedWorkFactsRow>, locale: "lt" | "en" = "lt") => {
  const messages = locale === "lt" ? lt : en;
  const t = createTranslator({ locale, messages: messages as never, namespace: "auth.dashboard.workCard" as never });
  return statedWorkFactLines(facts(p), locale, t as never);
};
const lines = (p: Partial<StatedWorkFactsRow>, locale: "lt" | "en" = "lt") =>
  fullLines(p, locale).map((l) => l.value.replace(/[  ]/g, " "));

describe("what the person said about their next job", () => {
  it("no row (none, or a failed read) says nothing — never 'not stated'", () => {
    expect(deriveStatedWorkFacts(null, TODAY)).toEqual([]);
  });

  it("an empty row names three missing facts, in the human order", () => {
    expect(facts({})).toEqual([
      { id: "availability", kind: "missing" },
      { id: "location", kind: "missing" },
      { id: "pay", kind: "missing" },
    ]);
  });

  it("a future start date is the answer; once it has passed, the chosen status speaks", () => {
    expect(facts({ available_from: "2027-01-12", availability_status: "busy" })[0]).toEqual({
      id: "availability", kind: "from", date: "2027-01-12",
    });
    expect(facts({ available_from: "2026-12-17", availability_status: "unavailable" })[0]).toMatchObject({ status: "unavailable" });
    expect(facts({ available_from: "2025-03-01", availability_status: "available" })[0]).toEqual({
      id: "availability", kind: "status", status: "available",
    });
  });

  it("an unknown status is not turned into a known one", () => {
    expect(facts({ availability_status: "something-new" })[0]).toEqual({ id: "availability", kind: "missing" });
  });

  it("wanted countries lead, without repeats; the current country stands in only when none was named", () => {
    expect(facts({ preferred_countries: ["NL", "nl", "DE", "BE", "LU", "DK"], current_location_country: "LT" })[1]).toEqual({
      id: "location", kind: "countries", codes: ["NL", "DE", "BE"], more: 2,
    });
    expect(facts({ preferred_countries: [], current_location_country: "lt" })[1]).toMatchObject({ codes: ["LT"], more: 0 });
  });

  it("the lines use the work card's own words and the reader's number format", () => {
    expect(lines({ available_from: "2027-01-12", preferred_countries: ["NL", "DE"], salary_min_eur: 2400, salary_max_eur: 3100 })).toEqual([
      expect.stringMatching(/^nuo .*2027/),
      "Nyderlandai, Vokietija",
      "2 400–3 100 €/mėn.",
    ]);
    expect(lines({})).toEqual(["Dar nenurodyta", "Dar nenurodyta", "Dar nenurodyta"]);
    expect(lines({ salary_min_eur: 0, salary_max_eur: null }, "en")[2]).not.toBe("Not set yet");
  });
});

describe("a start date without a status never becomes a stated availability", () => {
  const NOT_AVAILABLE = { kind: "status", status: "available" };

  it("a date that passed long ago, with no status, is not stated at all", () => {
    // The reviewer's case: 2025-03-01 and no status once read "Laisvas darbui".
    const [fact] = facts({ available_from: "2025-03-01" });
    expect(fact).toEqual({ id: "availability", kind: "missing" });
    const [line] = fullLines({ available_from: "2025-03-01" });
    expect(line).toMatchObject({ value: "Dar nenurodyta", stated: false });
    expect(fullLines({ available_from: "2025-03-01" }, "en")[0]!.value).not.toBe("Available for work");
  });

  it("a date that passed recently is shown as the date the person gave", () => {
    const [fact] = facts({ available_from: "2026-12-01" });
    expect(fact).toEqual({ id: "availability", kind: "from", date: "2026-12-01" });
    expect(fact).not.toMatchObject(NOT_AVAILABLE);
    expect(lines({ available_from: "2026-12-01" })[0]).toBe("nuo 2026-12-01");
    // Today itself is a date, not a status.
    expect(facts({ available_from: TODAY })[0]).toEqual({ id: "availability", kind: "from", date: TODAY });
  });

  it("the line between the two is the work card's own stale-date rule, day for day", () => {
    const day = (offset: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    for (const offset of [-PAST_GRACE_DAYS + 1, -PAST_GRACE_DAYS, -PAST_GRACE_DAYS - 1, -PAST_GRACE_DAYS - 2]) {
      const date = day(offset);
      const stale = deriveWorkCardChecks(
        { pay: null, availabilityStatus: null, availableFrom: date },
        TODAY,
      ).some((c) => c.code === "available_from_past");
      expect(facts({ available_from: date })[0], date).toEqual(
        stale ? { id: "availability", kind: "missing" } : { id: "availability", kind: "from", date },
      );
    }
    expect(facts({ available_from: day(-PAST_GRACE_DAYS) })[0]).toMatchObject({ kind: "from" });
    expect(facts({ available_from: day(-PAST_GRACE_DAYS - 1) })[0]).toMatchObject({ kind: "missing" });
  });

  it("no input without a status yields 'available'", () => {
    for (const available_from of [null, "", "not-a-date", "2020-01-01", "2026-12-16", TODAY, "2026-12-18", "2030-01-01"]) {
      expect(facts({ available_from })[0], String(available_from)).not.toMatchObject(NOT_AVAILABLE);
    }
  });

  it("a timestamp is read as its day; a value that is no date is not stated", () => {
    expect(facts({ available_from: "2027-01-12T00:00:00+00:00" })[0]).toMatchObject({ kind: "from", date: "2027-01-12" });
    expect(facts({ available_from: "soon" })[0]).toEqual({ id: "availability", kind: "missing" });
    expect(facts({ available_from: 20270112 as never })[0]).toEqual({ id: "availability", kind: "missing" });
  });
});

describe("a bad row cannot take the home down", () => {
  it("a NULL element in the countries array is skipped, not trimmed", () => {
    const bad = { preferred_countries: ["NL", null, "  ", 7, "de"] as never };
    expect(() => facts(bad)).not.toThrow();
    expect(facts(bad)[1]).toEqual({ id: "location", kind: "countries", codes: ["NL", "DE"], more: 0 });
    expect(facts({ preferred_countries: [null] as never, current_location_country: "LT" })[1]).toMatchObject({ codes: ["LT"] });
  });

  it("a countries value that is no array, and a country that is no string, are not stated", () => {
    expect(facts({ preferred_countries: "NL" as never })[1]).toEqual({ id: "location", kind: "missing" });
    expect(facts({ preferred_countries: {} as never, current_location_country: 7 as never })[1]).toEqual({
      id: "location", kind: "missing",
    });
    expect(facts({ current_location_country: "   " })[1]).toEqual({ id: "location", kind: "missing" });
  });

  it("a pay figure that is no number is not stated", () => {
    expect(facts({ salary_min_eur: "2400" as never, salary_max_eur: Number.NaN })[2]).toEqual({ id: "pay", kind: "missing" });
    expect(() => lines({ salary_min_eur: "2400" as never })).not.toThrow();
  });

  it("the guard is the ONE the player card and the person page use for the same column", () => {
    expect(statedCountryCodes(["NL", null, "", " ", 7, "DK"])).toEqual(["NL", "DK"]);
    expect(statedCountryCodes(null)).toEqual([]);
    expect(statedCountryCodes("NL")).toEqual([]);
    const lookup = { has: () => false, get: (k: string) => k };
    expect(mobilityLabels(["NL", null, "DK"] as unknown[], lookup)).toEqual(["NL", "DK"]);
    const card = source("lib/player-card/player-card.ts");
    expect(card).toContain("preferredCountries: statedCountryCodes(worker?.preferred_countries)");
    expect(source("lib/today/stated-work-facts.ts")).not.toMatch(/\.trim\(\)\.toUpperCase\(\)\)\.filter\(Boolean\)/);
  });
});

describe("the home's stated facts and the identity stage's fact strip are two things with two names", () => {
  it("nothing in lib/today is called identity-facts", () => {
    expect(existsSync(join(WEB, "lib/today/identity-facts.ts"))).toBe(false);
    expect(existsSync(join(WEB, "lib/today/identity-facts-labels.ts"))).toBe(false);
    expect(existsSync(join(WEB, "lib/player-card/identity-facts.ts"))).toBe(true);
  });

  it("the two modules export no name in common", () => {
    const strip = Object.keys(identityStrip);
    expect(strip).toContain("buildIdentityFacts");
    expect(Object.keys(statedFacts).filter((name) => strip.includes(name))).toEqual([]);
  });

  it("the home's files name their facts StatedWorkFact, never IdentityFact", () => {
    for (const file of [
      "lib/today/stated-work-facts.ts",
      "lib/today/stated-work-facts-labels.ts",
      "components/app/today/today-identity.tsx",
      "components/app/today/today-screen.tsx",
    ]) {
      const code = source(file);
      expect(code, file).not.toMatch(/\bIdentityFact|deriveIdentityFacts|identityFactLines|today\/identity-facts/);
    }
    // The home's head awaits no player-card read (home-cls-stability), so it
    // cannot read the strip's journal figures; it does not pretend to.
    expect(source("components/app/today/today-screen.tsx")).not.toContain("player-card/identity-facts");
  });
});

describe("pay is a month's pay, and the home says so in the editor's unit", () => {
  it("every shape of the figure carries the unit", () => {
    expect(lines({ salary_min_eur: 2400, salary_max_eur: 3100 })[2]).toBe("2 400–3 100 €/mėn.");
    expect(lines({ salary_min_eur: 2400 })[2]).toBe("nuo 2 400 €/mėn.");
    expect(lines({ salary_max_eur: 3100 })[2]).toBe("iki 3 100 €/mėn.");
    expect(lines({ salary_min_eur: 2400, salary_max_eur: 2400 })[2]).toBe("2 400 €/mėn.");
    expect(lines({ salary_min_eur: 2400, salary_max_eur: 3100 }, "en")[2]).toBe("2,400–3,100 €/month");
    expect(lines({ salary_min_eur: 2400 }, "en")[2]).toBe("from 2,400 €/month");
    expect(lines({ salary_max_eur: 3100 }, "en")[2]).toBe("up to 3,100 €/month");
    expect(lines({ salary_min_eur: 2400, salary_max_eur: 2400 }, "en")[2]).toBe("2,400 €/month");
  });

  it("a rate shows its own unit and its cents, never a month", () => {
    const rate = { pay_rate_min: 20.4, pay_rate_max: 50, pay_rate_unit: "hour" };
    expect(lines(rate)[2]).toBe("20,40–50,00 €/val.");
    expect(lines(rate, "en")[2]).toBe("20.40–50.00 €/hour");
    expect(lines({ pay_rate_min: 150, pay_rate_max: null, pay_rate_unit: "day" })[2]).toBe("nuo 150 €/dieną");
  });

  it("in every routed language the unit is the one the editor's own field labels name", () => {
    for (const locale of activeLocales) {
      const messages = catalogue(locale);
      const unit: string = messages.cvImport.perMonth;
      const card = messages.auth.dashboard.workCard;
      expect(unit, locale).toMatch(/^€\/\S+$/);
      expect(card.value.unit.month, locale).toBe(unit);
      for (const u of ["hour", "day"] as const) expect(card.value.unit[u], `${locale} ${u}`).toMatch(/^€\/\S+$/);
      // The unit is chosen beside the figures, so the field labels name none.
      for (const key of ["salaryMinLabel", "salaryMaxLabel"] as const) expect(card.editor[key], locale).toMatch(/\(€\)$/);
      for (const key of ["payRange", "payFrom", "payTo"] as const) {
        expect(card.value[key].endsWith(" {unit}"), `${locale} ${key}: ${card.value[key]}`).toBe(true);
      }
    }
  });
});
