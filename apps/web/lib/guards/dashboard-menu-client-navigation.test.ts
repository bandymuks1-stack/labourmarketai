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

describe("phone card-rail groups navigate in the app and restore focus on Back", () => {
  const src = read("components/navigation/card-rail.tsx");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

  it("a card click never forces a full page load", () => {
    expect(code).not.toMatch(/window\.location\.assign\(/);
  });

  it("the opener stays in the current history entry", () => {
    expect(code).toMatch(/replaceState\(\{ \.\.\.window\.history\.state, goalFunction: card\.id \}, ""\)/);
  });

  it("an in-app Back (popstate) counts as a traversal, mounted or remounted", () => {
    expect(code).toMatch(/window\.addEventListener\("popstate", \(\) => \{\s*traversal\.note\(currentHistoryEntry\(window\)\);/);
    expect(code).toMatch(/if \(groupCount < 2\) return;\s*const traversedInApp = traversal\.reached\(currentHistoryEntry\(window\)\);/);
    expect(code).toMatch(/navigation\?\.type === "back_forward" \|\| traversedInApp/);
    expect(code).toMatch(/window\.addEventListener\("popstate", onPopState\)/);
    expect(code).toMatch(/window\.removeEventListener\("popstate", onPopState\)/);
  });

  it("the mark belongs to one history entry and only a restored opener clears it", () => {
    // No module-wide boolean that outlives the entry it was set for.
    expect(code).not.toMatch(/traversalPending/);
    // An unmounting rail's popstate must not take the mark from the returning rail.
    const onPopState = code.match(/function onPopState\(\) \{([\s\S]*?)\n {4}\}/);
    expect(onPopState?.[1]).toBeDefined();
    expect(onPopState![1]).not.toMatch(/traversal\./);
    // Cleared only after focus is back on the opener.
    expect(code.match(/traversal\.clear\(\)/g)).toHaveLength(1);
    expect(code).toMatch(/if \(document\.activeElement !== opener\) return;\s*consume\(opener\.dataset\.cardId\);\s*traversal\.clear\(\);/);
  });
});
