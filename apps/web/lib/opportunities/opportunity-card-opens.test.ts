import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  OpportunityDetailsDisclosure,
  OpportunityDetailsScope,
  OpportunityDetailsTitle,
} from "@/components/app/opportunity-details-disclosure";
import { ExternalOpportunityRow } from "@/components/app/external-vacancies-section";

vi.mock("next/link", () => ({
  default: ({ children, ...rest }: { children: ReactNode }) => createElement("a", rest, children),
}));
vi.mock("@/components/app/vacancy-interest-button", () => ({ VacancyInterestButton: () => null }));
vi.mock("@/components/app/external-vacancy-confirm", () => ({ ExternalApplyConfirm: () => null }));
vi.mock("@/components/app/match-tier-explanation", () => ({ MatchTierExplanation: () => null }));

/** `children` is a required prop of these components; here it is passed as an argument. */
const el = <P extends { children: ReactNode }>(type: ComponentType<P>, props: Omit<P, "children">, ...children: ReactNode[]) =>
  createElement(type as ComponentType<object>, props, ...children);

const PAGE = readFileSync(join(__dirname, "../../app/[locale]/dashboard/opportunities/page.tsx"), "utf8");

describe("a platform need's title opens its details", () => {
  it("the title and the details button control the same region", () => {
    const html = renderToStaticMarkup(
      el(
        OpportunityDetailsScope,
        { anchorId: "opp-1" },
        el(OpportunityDetailsTitle, { recentlyViewedId: "1" }, "Tiler"),
        el(OpportunityDetailsDisclosure, { showLabel: "show", hideLabel: "hide" }, "facts"),
      ),
    );
    const controlled = [...html.matchAll(/<button[^>]*aria-controls="([^"]+)"/g)].map((m) => m[1]);
    expect(controlled).toHaveLength(2);
    expect(new Set(controlled).size).toBe(1);
    expect(html).toContain(`id="${controlled[0]}"`);
    // A display class beats the `hidden` attribute: closed details carry none.
    expect(new RegExp(`<div id="${controlled[0]}"([^>]*)>`).exec(html)?.[1]).toBe(' hidden=""');
  });

  it("the card is the one its #opp- links name", () => {
    expect(PAGE).toMatch(/id=\{`opp-\$\{need\.id\}`\}[\s\S]*?<OpportunityDetailsScope anchorId=\{`opp-\$\{need\.id\}`\}>/);
    expect(PAGE).toMatch(/<OpportunityDetailsTitle recentlyViewedId=\{need\.id\}>\s*\{roleLabel\(need\.roleText\)\}/);
  });
});

describe("a public ad's title opens its own page", () => {
  const text = () => "x";
  const labels = new Proxy({}, { get: (_t, key) => (String(key) === "tierLabels" ? {} : text) });
  const row = (vacancyId: string | null, view: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      createElement(ExternalOpportunityRow, {
        card: {
          key: "k",
          vacancyId,
          view: {
            title: "Welder",
            payCurrency: null,
            payMin: null,
            payMax: null,
            employerName: null,
            city: null,
            country: "NL",
            positions: null,
            publishedAt: "2026-12-01T00:00:00Z",
            skillSlugs: [],
            presentedLanguage: "en",
            sourceLanguage: null,
            provenance: {},
            ...view,
          },
          capabilities: { canApplyInternally: true },
          match: {},
          matchingGaps: [],
        },
        locale: "en",
        band: "strong",
        whyCodes: [],
        labels,
      } as unknown as Parameters<typeof ExternalOpportunityRow>[0]),
    );

  it("when the ad has one, and stays text when it has none", () => {
    expect(row("v-1")).toMatch(/<a href="\/en\/jobs\/v-1"[^>]*>Welder<\/a>/);
    expect(row(null)).not.toContain("<a ");
  });

  it("a closed card still names its source and says the translation is automatic", () => {
    const html = row("v-1", { sourceLanguage: "sv", titleOriginal: "Svetsare" });
    const closed = html.indexOf(' hidden=""');
    expect(closed).toBeGreaterThan(-1);
    for (const id of ["attribution", "translated", "machine-note"]) {
      const at = html.indexOf(`data-testid="external-vacancy-${id}"`);
      expect(at, id).toBeGreaterThan(-1);
      expect(at, id).toBeLessThan(closed);
    }
    // The note stands beside the original's own disclosure, never inside it.
    expect(html).toMatch(/<\/details><p [^>]*data-testid="external-vacancy-machine-note"/);
  });
});

describe("the readiness facts and the held-back count open", () => {
  it("every fact is a door, stated or missing", () => {
    expect(PAGE).toMatch(/\["skills", result\.readiness\.hasSkills, `\/\$\{locale\}\$\{PROFILE_SKILLS_HREF\}`\]/);
    expect(PAGE).toMatch(/<Link href=\{href\}[^>]*>\s*\{t\(`ready\.\$\{key\}`\)\}/);
    expect(PAGE).toMatch(/href=\{resetHref\}\s*className="[^"]*"\s*data-testid="opportunities-counts-filtered"/);
  });
});
