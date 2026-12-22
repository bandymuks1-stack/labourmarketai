import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import catalogue from "../../messages/en/professions.json";
import { readEmployerIntent } from "@/lib/marketing/employer-markets";
import {
  __SOURCE_TERM_OCCUPATIONS,
  publisherTermsForTypedWord,
} from "@/lib/vacancy-store/public-vacancy-source-terms";

import { SEO_ACTORS, SEO_PROFESSIONS } from "./profession-problem-content";

const root = join(__dirname, "../..");
const PAGE = readFileSync(join(root, "app/[locale]/(marketing)/professions/page.tsx"), "utf8");

/** A named profession or market actor opens what it names (owner order 2026-12-22). */
describe("public professions page", () => {
  it("links a profession only to a filter the job board really has", () => {
    const linked = SEO_PROFESSIONS.filter((p) => p.jobsSlug);
    expect(linked.length).toBeGreaterThanOrEqual(19);
    for (const p of linked) expect(Object.keys(catalogue), p.key).toContain(p.jobsSlug);
    expect(PAGE).toContain("? `/jobs?profession=${p.jobsSlug}`");
  });

  it("links an actor only to a page that exists", () => {
    const linked = SEO_ACTORS.filter((a) => a.href);
    expect(linked.map((a) => a.key)).toEqual(["teams", "subcontractors", "agencies", "employers"]);
    for (const a of linked) {
      const [path, query] = a.href!.split("?");
      expect(existsSync(join(root, "app/[locale]/(marketing)", path!, "page.tsx"))).toBe(true);
      if (query) expect(readEmployerIntent(new URLSearchParams(query).get("need"))).toBe("subcontracting");
    }
  });

  it("searches by a word only where the board answers it in the publishers' words", () => {
    const searched = SEO_PROFESSIONS.filter((p) => p.jobsQuery);
    expect(searched.map((p) => p.key)).toEqual(["accountants"]);
    const publisher = Object.values(__SOURCE_TERM_OCCUPATIONS).flatMap((o) => Object.values(o.publisher).flat());
    for (const p of searched) {
      expect(p.jobsSlug).toBeUndefined();
      for (const word of Object.values(p.jobsQuery!)) {
        expect(publisherTermsForTypedWord(word).length > 0 || publisher.includes(word), word).toBe(true);
      }
    }
  });

  it("a name with nothing behind it does not wear the pill of a link", () => {
    expect(PAGE).toMatch(/const chip = "[^"]*"/);
    expect(PAGE.match(/const chip = "([^"]*)"/)![1]).not.toMatch(/border|bg-|rounded/);
  });

  it("a public business listing opens its whole text instead of cutting it", () => {
    const page = readFileSync(join(root, "app/[locale]/business/[slug]/page.tsx"), "utf8");
    expect(page).toMatch(/<details[\s\S]*?line-clamp-2[^"]*group-open:line-clamp-none/);
  });
});
