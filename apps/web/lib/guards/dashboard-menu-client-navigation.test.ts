import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Dashboard menu entries are client navigations (screen-to-screen speed,
 * 2026-12-02). A plain `<a>` here reloads the whole dashboard document on
 * every category click: both layouts render again, the client messages are
 * sent again and the page hydrates from scratch.
 */
const APP = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(APP, rel), "utf8");

describe("LocalizedDocumentLink is a client navigation", () => {
  const src = read("components/navigation/localized-document-link.tsx");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

  it("renders the locale-aware router Link, not a bare anchor", () => {
    expect(code).toMatch(/import \{ Link \} from "@\/lib\/i18n\/navigation"/);
    expect(code).toMatch(/<Link\b/);
    expect(code).not.toMatch(/<a\b/);
  });

  it("is never prefetched, like every other signed-in dashboard link", () => {
    expect(code).toMatch(/prefetch=\{false\}/);
  });

  it("the caller cannot turn prefetch back on by accident (prefetch comes after the spread)", () => {
    expect(code.indexOf("{...rest}")).toBeLessThan(code.indexOf("prefetch={false}"));
  });
});
