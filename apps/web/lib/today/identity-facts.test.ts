import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";

import { deriveIdentityFacts, type IdentityFactsRow } from "@/lib/today/identity-facts";
import { identityFactLines } from "@/lib/today/identity-facts-labels";
import en from "@/messages/en.json";
import lt from "@/messages/lt.json";

const TODAY = "2026-12-17";
const row = (p: Partial<IdentityFactsRow> = {}): IdentityFactsRow => ({
  availability_status: null,
  available_from: null,
  current_location_country: null,
  preferred_countries: null,
  salary_min_eur: null,
  salary_max_eur: null,
  ...p,
});
const facts = (p: Partial<IdentityFactsRow>) => deriveIdentityFacts(row(p), TODAY);
const lines = (p: Partial<IdentityFactsRow>, locale: "lt" | "en" = "lt") => {
  const messages = locale === "lt" ? lt : en;
  const t = (namespace: string) =>
    createTranslator({ locale, messages: messages as never, namespace: namespace as never }) as never;
  return identityFactLines(facts(p), locale, t("auth.dashboard.workCard")).map((l) =>
    l.value.replace(/[\u00a0\u202f]/g, " "),
  );
};

describe("what the person said about their next job", () => {
  it("no row (none, or a failed read) says nothing — never 'not stated'", () => {
    expect(deriveIdentityFacts(null, TODAY)).toEqual([]);
  });

  it("an empty row names three missing facts, in the human order", () => {
    expect(facts({})).toEqual([
      { id: "availability", kind: "missing" },
      { id: "location", kind: "missing" },
      { id: "pay", kind: "missing" },
    ]);
  });

  it("a future start date is the answer; a passed one is not", () => {
    expect(facts({ available_from: "2027-01-12", availability_status: "busy" })[0]).toEqual({
      id: "availability", kind: "from", date: "2027-01-12",
    });
    expect(facts({ available_from: "2026-12-17", availability_status: "unavailable" })[0]).toMatchObject({ status: "unavailable" });
    expect(facts({ available_from: "2026-11-01" })[0]).toMatchObject({ kind: "status", status: "available" });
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
      "2 400–3 100 €",
    ]);
    expect(lines({})).toEqual(["Dar nenurodyta", "Dar nenurodyta", "Dar nenurodyta"]);
    expect(lines({ salary_min_eur: 2400 }, "en")[2]).toMatch(/2,400/);
    expect(lines({ salary_max_eur: 3100 }, "en")[2]).toMatch(/3,100/);
    expect(lines({ salary_min_eur: 2400, salary_max_eur: 2400 }, "en")[2]).toBe("€2,400");
    expect(lines({ salary_min_eur: 0, salary_max_eur: null }, "en")[2]).not.toBe("Not set yet");
  });
});
