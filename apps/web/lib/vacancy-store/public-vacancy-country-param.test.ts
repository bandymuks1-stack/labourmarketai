import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { boardHrefWithoutCountry, readCountryParam } from "./public-vacancy-country-param";

describe("readCountryParam", () => {
  it("no parameter, or an empty one, is no request", () => {
    for (const raw of [undefined, null, "", "  ", 42]) {
      expect(readCountryParam(raw)).toEqual({ requested: false });
    }
  });

  it("a two-letter code is named, whatever its case", () => {
    expect(readCountryParam("NO")).toEqual({ requested: true, code: "NO" });
    expect(readCountryParam("se")).toEqual({ requested: true, code: "SE" });
    expect(readCountryParam(["no", "se"])).toEqual({ requested: true, code: "NO" });
  });

  it("anything else is still a request, but names no country", () => {
    expect(readCountryParam("Norway")).toEqual({ requested: true, code: null });
    expect(readCountryParam("<b>")).toEqual({ requested: true, code: null });
  });
});

describe("boardHrefWithoutCountry", () => {
  it("drops only the country and keeps the rest of the search", () => {
    expect(boardHrefWithoutCountry({ country: "NO" })).toBe("/jobs");
    expect(boardHrefWithoutCountry({ country: "NO", q: "suvirintojas", page: "2" })).toBe(
      "/jobs?q=suvirintojas&page=2",
    );
    expect(boardHrefWithoutCountry({ country: ["SE"], profession: "welder", saved: "1" })).toBe(
      "/jobs?profession=welder&saved=1",
    );
  });

  it("keeps every other parameter as it came: unknown ones, repeats and empties", () => {
    expect(boardHrefWithoutCountry({ country: "NO", utm_source: "x" })).toBe("/jobs?utm_source=x");
    expect(boardHrefWithoutCountry({ country: ["NO", "SE"], q: ["a", "b"] })).toBe("/jobs?q=a&q=b");
    expect(boardHrefWithoutCountry({ country: "NO", q: "", page: undefined })).toBe("/jobs?q=");
  });

  it("encodes values, so a parameter cannot change the path", () => {
    expect(boardHrefWithoutCountry({ country: "NO", q: "a&b=c /?#" })).toBe("/jobs?q=a%26b%3Dc+%2F%3F%23");
  });

  it("the answer never names a country, so it cannot redirect again", () => {
    const href = boardHrefWithoutCountry({ country: ["NO"], q: "x" });
    expect(readCountryParam(new URL(href, "https://x.test").searchParams.get("country") ?? undefined)).toEqual({
      requested: false,
    });
  });
});

/**
 * The board must never look filtered by a country it did not filter by
 * (owner 2026-11-09), and it explains nothing (owner 2026-12-20): a request
 * with `?country=` is redirected to the same search without it.
 */
describe("/jobs never shows a country it did not filter by", () => {
  const page = readFileSync(
    join(__dirname, "..", "..", "app", "[locale]", "(marketing)", "jobs", "page.tsx"),
    "utf8",
  );

  it("reads the parameter and answers it with the honest URL, not a note", () => {
    expect(page).toContain("readCountryParam(sp.country)");
    expect(page).toMatch(/requested\)\s*redirect\(\{\s*href: boardHrefWithoutCountry\(sp\)/);
    expect(page).not.toContain("public-jobs-country-not-filtered");
    expect(page).not.toContain("COUNTRY_NOT_FILTERED");
  });

  it("does not pass a country to the search or carry it into page links", () => {
    expect(page).not.toMatch(/countryCode\s*:/);
    expect(page).not.toMatch(/qs\.set\(\s*"country"/);
  });
});
