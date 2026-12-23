import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ children, ...rest }: { children: ReactNode }) => createElement("a", rest, children),
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/market-map/capture-actions", () => ({
  addPreferredLocationAction: vi.fn(),
  updatePreferredLocationAction: vi.fn(),
  setPreferredLocationActiveAction: vi.fn(),
  setLoginLocationConsentAction: vi.fn(),
  setDemandLocationActiveAction: vi.fn(),
  updateDemandLocationAction: vi.fn(),
}));

import { CV_EDITORS } from "@/components/app/cv/cv-editor-links";
import { MarketMapCapture } from "@/components/app/market-map-capture";
import { MarketMapOwnerReadiness } from "@/components/app/market-map-owner-readiness";

/** A person's own facts beside the map open where they are kept or changed. */

const el = createElement as unknown as (type: unknown, props: unknown) => Parameters<typeof renderToStaticMarkup>[0];

describe("own readiness beside the map", () => {
  const html = renderToStaticMarkup(
    el(MarketMapOwnerReadiness, {
      availability: {
        hasWorker: true,
        state: "available",
        availableFrom: null,
        currentCountry: "LT",
        preferredCountries: ["NL"],
      },
      capabilities: {
        hasWorker: true,
        signals: [
          { skillId: "1", slug: "tiling", category: null, status: "suggested" },
          { skillId: "2", slug: "welding", category: null, status: "self_declared" },
        ],
        counts: { confirmed: 0, suggested: 1, self_declared: 1 },
      },
    }),
  );
  /** The address of the link that holds a test id (or carries it). */
  const linkOf = (testId: string) =>
    html.split("<a ").slice(1).map((a) => a.split("</a>")[0]).find((a) => a.includes(`data-testid="${testId}"`))
      ?.match(/href="([^"]+)"/)?.[1];

  it("availability and countries open their editor", () => {
    expect(linkOf("readiness-state")).toBe(CV_EDITORS.workFacts);
    expect(linkOf("readiness-mobility")).toBe(CV_EDITORS.workFacts);
  });

  it("a skill from the journal opens its entries, a stated one its editor", () => {
    expect(linkOf("capability-chip-suggested")).toBe("/dashboard/journal?skill=tiling#journal-entries");
    expect(linkOf("capability-chip-self_declared")).toBe(CV_EDITORS.skills);
    expect(linkOf("capabilities-count-suggested")).toBe(CV_EDITORS.skills);
  });
});

describe("own places beside the map", () => {
  const html = renderToStaticMarkup(
    el(MarketMapCapture, {
      preferred: [
        { id: "p1", countryCode: "LT", city: null, intents: ["work"], priority: "primary", shortNote: null, visibilityLevel: "self_only", active: true },
      ],
      login: null,
      demand: [
        {
          id: "d1", needHref: "/dashboard/company/scouting?request=r1&org=a", countryCode: "LT", locationLabel: "Vilnius", granularity: "city", needType: null,
          peopleCountMin: null, peopleCountMax: null, startDate: null, endDate: null, urgency: null,
          mobilityRequired: false, accommodationNeeded: false, visibilityLevel: "company_only", active: true,
        },
      ],
    }),
  );

  it("the direction and intents of a saved place are changed on the row", () => {
    const summary = /<summary[\s\S]*?<\/summary>/.exec(html)?.[0] ?? "";
    expect(summary).toContain('data-testid="capture-preferred-priority"');
    expect(summary).toContain('data-testid="capture-preferred-intents"');
    expect(summary).not.toMatch(/<(a|button|select)\b/);
    expect(html).toContain('data-testid="capture-preferred-row-priority"');
    expect(/<button[^>]*data-testid="capture-preferred-row-intent-work"[^>]*>/.exec(html)?.[0]).toContain('aria-pressed="true"');
    expect(/<button[^>]*data-testid="capture-preferred-row-intent-relocate"[^>]*>/.exec(html)?.[0]).toContain('aria-pressed="false"');
  });

  it("the place of a need opens that need", () => {
    expect(/<a[^>]*data-testid="capture-demand-open"[^>]*>/.exec(html)?.[0]).toContain('href="/dashboard/company/scouting?request=r1&amp;org=a"');
  });
});

describe("what a sentence is still missing", () => {
  it("is a button that leads to the text field, not a dead chip", () => {
    const src = readFileSync(join(__dirname, "../../components/app/market/offer-demand-recognizer.tsx"), "utf8");
    expect(src).toMatch(/<Button[\s\S]{0,220}inputRef\.current\?\.focus\(\)[\s\S]{0,80}recognizer-missing-/);
    expect(src).toMatch(/id="recognizer-input"\s+ref=\{inputRef\}/);
  });
});
