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
    expect(crawl).toMatch(/!declaresLanguageCrossing\(link, from\)\)\s*\n\s*report\("locale-leak"/);
  });

  it("the declared-crossing rule needs hreflang, a different locale and a matching lang", () => {
    const body = crawl.match(/function declaresLanguageCrossing\(link, from\) \{\n([\s\S]*?)\n\}/)?.[1] ?? "";
    const rule = new Function("link", "from", body) as (l: { hreflang: string; lang: string }, f: string) => boolean;
    expect(rule({ hreflang: "ru", lang: "ru" }, "sv")).toBe(true);
    expect(rule({ hreflang: "tr", lang: "tr" }, "de")).toBe(true);
    expect(rule({ hreflang: "", lang: "ru" }, "sv")).toBe(false);
    expect(rule({ hreflang: "ru", lang: "" }, "sv")).toBe(false);
    expect(rule({ hreflang: "ru", lang: "sv" }, "sv")).toBe(false);
    expect(rule({ hreflang: "sv", lang: "sv" }, "sv")).toBe(false);
  });
});
