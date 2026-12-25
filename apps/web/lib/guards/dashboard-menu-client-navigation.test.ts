import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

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

/**
 * The ONE exception (production walk M-6, runs 47941337318 and 47944883782):
 * the signed-in home goal rail. Home → category changes only the search params
 * of /dashboard AND switches the dashboard chrome from the conversation home to
 * the panel; as a client navigation the section loading state stayed and the
 * function rail never rendered. It is a document load again; the menu's
 * category entries (panel to panel) stay client navigations.
 */
describe("the home goal rail is a document load, and only it", () => {
  const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\/[^\n]*/g, "");
  const native = strip(read("components/navigation/native-document-link.tsx"));
  const rail = strip(read("components/navigation/card-rail.tsx"));
  const choices = strip(read("components/navigation/dashboard-goal-choices.tsx"));

  it("NativeDocumentLink is a plain localized anchor, never the router Link", () => {
    expect(native).toMatch(/import \{ getPathname \} from "@\/lib\/i18n\/navigation"/);
    expect(native).toMatch(/<a \{\.\.\.rest\} href=\{getPathname\(\{ href, locale \}\)\} \/>/);
    expect(native).not.toMatch(/\bLink\b/);
    expect(native).not.toMatch(/prefetch/);
  });

  it("CardRail renders it only for documentLinks=\"native\"", () => {
    expect(rail).toMatch(/documentLinks\?: boolean \| "native";/);
    expect(rail).toMatch(/if \(documentLink === "native"\) \{\s*return <NativeDocumentLink\b/);
    expect(rail.match(/<NativeDocumentLink\b/g)).toHaveLength(1);
    // documentLinks={true} keeps the client navigation.
    expect(rail).toMatch(/if \(documentLink\) \{\s*return \(\s*<LocalizedDocumentLink\b/);
  });

  it("the home goal rail is the only native rail; the menu's categories stay client navigations", () => {
    expect(choices.match(/documentLinks="native"/g)).toHaveLength(1);
    expect(choices).toMatch(/<CardRail layout="grid" label=\{menu\.heading\} cards=\{menu\.cards\} documentLinks="native" rememberGoalEntry[^>]*testId="goal-rail" \/>/);
    expect(choices).toMatch(/<MenuCardList cards=\{menu\.cards\} documentLinks groups=\{groups\} \/>/);
    expect(choices).toMatch(/const CardLink = documentLinks \|\| areaDirectory \? LocalizedDocumentLink : Link;/);
    expect(choices).not.toMatch(/NativeDocumentLink/);
  });

  it("no other component uses the native mode or the native link", () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
    });
    const allowed = new Set(["card-rail.tsx", "dashboard-goal-choices.tsx", "native-document-link.tsx"]);
    const offenders = ["components", "app"].flatMap((root) => walk(join(APP, root)))
      .filter((file) => /NativeDocumentLink|documentLinks="native"/.test(readFileSync(file, "utf8")))
      .map((file) => basename(file))
      .filter((name) => !allowed.has(name));
    expect(offenders).toEqual([]);
  });
});
