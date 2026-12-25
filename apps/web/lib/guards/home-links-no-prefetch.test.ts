import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE HOME'S LINKS ARE NEVER PREFETCHED (policy, 2026-12-02).
 *
 * Every signed-in dashboard link says `prefetch={false}`; the home's links,
 * the station switcher's cards and the dashboard's retry link did not. This
 * guard keeps the policy. It is NOT the cause of the home's DB load: that was
 * measured to be the fan-out of the home's mount-time server actions
 * (evidence in the private record), fixed separately.
 *
 * A click still answers at once (the dashboard skeleton and the link's own
 * pending state).
 */
const APP = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(APP, rel), "utf8");

const FILES = [
  "components/app/home/home-regions.tsx",
  "components/app/home/home-entity-row.tsx",
  "components/app/home/home-trace.tsx",
  "components/app/home/home-employer-visibility.tsx",
  "components/app/area-switcher.tsx",
  "app/[locale]/dashboard/page.tsx",
] as const;

/** The real JSX prop: whitespace before it, so `data-prefetch={false}` does not count. */
const PREFETCH_FALSE = /(?:^|\s)prefetch=\{\s*false\s*\}/;

/** Every `<Link …>` opening tag in a file, comments removed. */
function linkTags(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/[^\n]*$/gm, "");
  const tags: string[] = [];
  let at = code.indexOf("<Link");
  while (at >= 0) {
    if (/\s/.test(code[at + 5] ?? "")) {
      let depth = 0;
      let i = at + 5;
      for (; i < code.length; i++) {
        const ch = code[i];
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        else if (ch === ">" && depth === 0 && code[i - 1] !== "=") break;
      }
      tags.push(code.slice(at, i));
    }
    at = code.indexOf("<Link", at + 5);
  }
  return tags;
}

describe("home and station links are never prefetched", () => {
  it.each(FILES)("%s: every Link carries prefetch={false}", (rel) => {
    const tags = linkTags(read(rel));
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag, tag.slice(0, 120)).toMatch(PREFETCH_FALSE);
  });

  it("matches only the real prop, never a look-alike attribute", () => {
    expect('<Link href="/dashboard" prefetch={false}').toMatch(PREFETCH_FALSE);
    expect('<Link href="/dashboard"\n  prefetch={ false }').toMatch(PREFETCH_FALSE);
    expect('<Link href="/dashboard" data-prefetch={false}').not.toMatch(PREFETCH_FALSE);
    expect('<Link href="/dashboard" noprefetch={false}').not.toMatch(PREFETCH_FALSE);
    expect('<Link href="/dashboard" prefetch={true}').not.toMatch(PREFETCH_FALSE);
  });
});
