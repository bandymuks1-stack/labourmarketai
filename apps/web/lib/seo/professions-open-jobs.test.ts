import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import catalogue from "../../messages/en/professions.json";
import { SEO_ACTORS, SEO_PROFESSIONS } from "./profession-problem-content";

const root = join(__dirname, "../..");
const PAGE = readFileSync(join(root, "app/[locale]/(marketing)/professions/page.tsx"), "utf8");

/** A named profession or market actor opens what it names (owner order 2026-12-22). */
describe("public professions page", () => {
  it("links a profession only to a filter the job board really has", () => {
    const linked = SEO_PROFESSIONS.filter((p) => p.jobsSlug);
    expect(linked.length).toBeGreaterThanOrEqual(19);
    for (const p of linked) expect(Object.keys(catalogue), p.key).toContain(p.jobsSlug);
    expect(PAGE).toContain("href={`/jobs?profession=${p.jobsSlug}`}");
  });

  it("links an actor only to a page that exists", () => {
    const linked = SEO_ACTORS.filter((a) => a.href);
    expect(linked.map((a) => a.key)).toEqual(["agencies", "employers"]);
    for (const a of linked) expect(existsSync(join(root, "app/[locale]/(marketing)", a.href!, "page.tsx"))).toBe(true);
  });

  it("a public business listing opens its whole text instead of cutting it", () => {
    const page = readFileSync(join(root, "app/[locale]/business/[slug]/page.tsx"), "utf8");
    expect(page).toMatch(/<details[\s\S]*?line-clamp-2[^"]*group-open:line-clamp-none/);
  });
});
