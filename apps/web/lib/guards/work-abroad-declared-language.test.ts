import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const page = readFileSync(join(root, "app/[locale]/(marketing)/work-abroad/page.tsx"), "utf8");
const crawl = readFileSync(join(root, "scripts/public-cta-crawl.mjs"), "utf8");

// The work-abroad hub lists the Russian and Turkish guides on every locale.
// Those links cross locales on purpose; they must DECLARE it (hreflang inside
// content marked with the same lang), and the release crawl must still report
// every undeclared crossing.
describe("work-abroad guide links declare their language", () => {
  it("each guide-list section carries lang and each guide link carries hreflang", () => {
    expect(page).toMatch(/<section key=\{language\} lang=\{language\}/);
    expect(page).toMatch(/locale=\{g\.homeLocale\}\s+hrefLang=\{language\}/);
  });

  it("the crawl exempts only declared crossings and still reports the rest", () => {
    expect(crawl).toContain('hreflang: (a.getAttribute("hreflang") || "").toLowerCase()');
    expect(crawl).toContain('lang: (a.closest("[lang]")?.getAttribute("lang") || "").toLowerCase()');
    expect(crawl).toMatch(/report\("locale-leak"/);
    expect(crawl).toMatch(/!declaresLanguageCrossing\(link, from, to\)\)\s*\n\s*report\("locale-leak"/);
  });

  it("the declared-crossing rule needs hreflang, a different locale, a matching lang and the right landing locale", () => {
    const body = crawl.match(/function declaresLanguageCrossing\(link, from, to\) \{\n([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(body).not.toBe("");
    const activeLocaleSet = new Set(["en", "lt", "ru", "de", "nl", "pl", "sv"]);
    const rule = new Function("activeLocaleSet", "link", "from", "to", body) as (
      s: Set<string>,
      l: { hreflang: string; lang: string },
      f: string,
      t: string,
    ) => boolean;
    const r = (l: { hreflang: string; lang: string }, f: string, t: string) => rule(activeLocaleSet, l, f, t);
    expect(r({ hreflang: "ru", lang: "ru" }, "sv", "ru")).toBe(true);
    expect(r({ hreflang: "tr", lang: "tr" }, "de", "en")).toBe(true);
    // declared, but lands in the wrong locale: still a leak
    expect(r({ hreflang: "ru", lang: "ru" }, "sv", "lt")).toBe(false);
    expect(r({ hreflang: "tr", lang: "tr" }, "de", "lt")).toBe(false);
    // not declared, or declared inconsistently: still a leak
    expect(r({ hreflang: "", lang: "ru" }, "sv", "ru")).toBe(false);
    expect(r({ hreflang: "ru", lang: "" }, "sv", "ru")).toBe(false);
    expect(r({ hreflang: "ru", lang: "sv" }, "sv", "ru")).toBe(false);
    expect(r({ hreflang: "sv", lang: "sv" }, "sv", "ru")).toBe(false);
  });
});
