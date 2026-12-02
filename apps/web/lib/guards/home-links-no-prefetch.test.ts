import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE HOME'S LINKS ARE NEVER PREFETCHED (DB load, 2026-12-02).
 *
 * Production edge logs of one worker's home load (walk role-routes
 * 46922652093) carried about 250 Supabase requests and 49 server-side
 * `/auth/v1/user` validations, against about 30 and 2 for an ordinary
 * dashboard page. The same second held 15 parallel validations followed by
 * the reads of whole pages (planning, journal, projects, numbers…). A
 * dashboard page has no loading boundary of its own below the shared
 * dashboard layout, so a viewport prefetch of one renders the WHOLE page on
 * the server: every home link in view cost a full page render nobody asked
 * for. Every other signed-in dashboard link already says `prefetch={false}`;
 * these did not.
 *
 * A click still answers at once (the dashboard skeleton and the link's own
 * pending state); only the speculative server render goes.
 */
const APP = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(APP, rel), "utf8");

const FILES = [
  "components/app/home/home-regions.tsx",
  "components/app/home/home-trace.tsx",
  "components/app/home/home-employer-visibility.tsx",
  "components/app/area-switcher.tsx",
] as const;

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
    for (const tag of tags) expect(tag, tag.slice(0, 120)).toMatch(/prefetch=\{false\}/);
  });
});
