import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Design QA 2026-12-20 (V3, decision 0032): the full public footer opened
 * with a "Market overview" label over an ornamental dot grid. With no axis,
 * legend or figure it read as invented market data. The strip and its label
 * are gone; the footer starts with its real columns.
 */
const web = process.cwd();
const footer = readFileSync(join(web, "components/layouts/site-footer.tsx"), "utf8");

describe("public footer carries no decorative market strip", () => {
  it("renders no ornamental dot map and no market-overview label", () => {
    expect(footer).not.toMatch(/function ActivityMap|<ActivityMap/);
    expect(footer).not.toContain('t("activity")');
    expect(footer).not.toContain("data-decor");
  });

  it("no catalogue keeps the orphaned footer.activity label", () => {
    const catalogues = readdirSync(join(web, "messages")).filter((f) => f.endsWith(".json"));
    expect(catalogues.length).toBeGreaterThan(5);
    for (const file of catalogues) {
      const json = JSON.parse(readFileSync(join(web, "messages", file), "utf8")) as {
        footer?: Record<string, unknown>;
      };
      expect(json.footer, file).toBeDefined();
      expect(json.footer && "activity" in json.footer, file).toBe(false);
    }
  });

  it("keeps the legal disclosure, copyright and contact", () => {
    expect(footer).toContain('data-testid="footer-entity-disclosure"');
    expect(footer).toContain('data-testid="footer-copyright"');
    expect(footer).toContain('data-testid="footer-contact"');
  });
});
