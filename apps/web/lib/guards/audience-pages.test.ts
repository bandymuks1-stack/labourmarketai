import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { locales } from "@/lib/i18n/config";
import { INSTITUTION_DOOR_NEXT, STARTING_CONTEXTS } from "@/lib/marketing/public-doors";

/**
 * THE TWO NEWER AUDIENCE PAGES STATE ONLY WHAT WORKS (owner P0 2026-11-13).
 *
 * `/for-education` and `/for-service-providers` follow the sibling audience
 * pages' structure (hero + benefit cards, no extra sections: decisions 0032
 * and 0034). Each card is tied to rows of the function register that are
 * LIVE_VERIFIED. When a row stops being verified this fails and the copy is
 * corrected in the same change, so the page can never drift from the register
 * in silence. Nothing that is not built is named on these pages.
 */

const WEB = join(__dirname, "..", "..");
const REGISTER = readFileSync(join(WEB, "..", "..", "docs", "program", "FUNCTION_REGISTER.md"), "utf8");

type Card = { title: string; body: string };
type AudiencePage = {
  eyebrow: string;
  title: string;
  titleAccent: string;
  subcopy: string;
  cta: string;
  benefits: Card[];
};

function catalog(locale: string): { pages: Record<string, AudiencePage> } {
  return JSON.parse(readFileSync(join(WEB, "messages", `${locale}.json`), "utf8"));
}

/** The register's own tables start at its first domain section. Earlier
 *  parts of the file are summaries and triage lists that repeat row ids; a
 *  stale summary must never answer for the row itself. */
const REGISTER_TABLES = REGISTER.slice(REGISTER.indexOf("\n## Identity, sign-up & organizations"));

function registerStatus(row: string): string | null {
  const m = REGISTER_TABLES.match(
    new RegExp(`^\\| ${row.replace(".", "\\.")} \\| [^|]+ \\| (\\w+) \\| [^|]* \\| [^|]* \\| [^|]* \\| [^|]* \\|$`, "m"),
  );
  return m ? m[1] : null;
}

const NEW_PAGES = [
  { key: "education", dir: "for-education" },
  { key: "serviceProviders", dir: "for-service-providers" },
] as const;

function pageSource(dir: string): string {
  return readFileSync(join(WEB, "app", "[locale]", "(marketing)", dir, "page.tsx"), "utf8");
}

/**
 * The claim map. Index = the card's position in `pages.<key>.benefits`.
 * Every row must be LIVE_VERIFIED.
 */
const CLAIMS: Record<(typeof NEW_PAGES)[number]["key"], readonly (readonly string[])[]> = {
  education: [
    ["11.1", "11.2"], // programmes, groups; learners invited or their join request accepted
    ["11.7"], // practice recorded by the learner and signed off by the institution
    ["11.7"], // recognition recorded against signed-off practice, read by the learner
    ["11.5", "11.6"], // outcomes, reporting and export
  ],
  serviceProviders: [
    ["6.1", "6.3"], // service offering, found in the one discovery index
    ["6.1"], // request loop
    ["6.6"], // proposals and contracts
    ["6.10"], // project-cost calculator
  ],
};

describe("the two pages match the sibling audience pages", () => {
  for (const a of NEW_PAGES) {
    it(`${a.dir} is hero + benefit cards from its own namespace, nothing more`, () => {
      const src = pageSource(a.dir);
      expect(src).toContain(`getTranslations("pages.${a.key}")`);
      expect(src).toMatch(/<PageHero\b/);
      expect(src).toMatch(/<BenefitCards items=\{benefits\} \/>/);
      expect(src).not.toMatch(/AudienceFacts|RoleEnrichment/);
    });
  }
});

describe("complete, translated copy in every catalog, with no price", () => {
  const MONEY = /(\d[\d.,]*\s*(€|eur\b|euro\b|usd\b|\$|zł|pln\b|kr\b|sek\b|руб))|((€|\$)\s*\d)/i;
  for (const a of NEW_PAGES) {
    for (const locale of locales) {
      it(`${a.key} / ${locale}`, () => {
        const page = catalog(locale).pages[a.key];
        expect(page, "page copy is missing").toBeTruthy();
        expect(page.benefits).toHaveLength(CLAIMS[a.key].length);
        const texts = [page.eyebrow, page.title, page.titleAccent, page.subcopy, page.cta];
        texts.push(...page.benefits.flatMap((b) => [b.title, b.body]));
        for (const text of texts) {
          expect(typeof text).toBe("string");
          expect(text.trim().length).toBeGreaterThan(0);
          expect(text, "a price belongs to the pricing page only").not.toMatch(MONEY);
          expect(text, "untranslated placeholder").not.toMatch(/^\[EN\]/);
        }
      });
    }
  }
});

describe("each card is a verified function", () => {
  it("the register tables were found (the anchor heading still exists)", () => {
    expect(REGISTER_TABLES.length).toBeGreaterThan(1000);
    expect(REGISTER_TABLES.length).toBeLessThan(REGISTER.length);
  });

  for (const [key, cards] of Object.entries(CLAIMS)) {
    cards.forEach((rows, index) => {
      for (const row of rows) {
        it(`${key} card ${index + 1} → register ${row} is LIVE_VERIFIED`, () => {
          expect(registerStatus(row)).toBe("LIVE_VERIFIED");
        });
      }
    });
  }
});

/**
 * THE THREE OLDER AUDIENCE PAGES REST ON THE REGISTER TOO (owner order
 * 2026-12-09). Index = the card's position in `pages.<key>.benefits`.
 */
const OLDER_CLAIMS: Record<"workers" | "companies" | "agencies", readonly (readonly string[])[]> = {
  workers: [
    ["2.1", "2.2", "2.35"], // one profile with skills and availability; found only with the person's consent
    ["4.4", "4.16"], // open work needs; interest raised and seen by the company
    ["4.5"], // fit signals per need, with reasons
    ["2.4", "2.13"], // journal entries grow the Living CV
  ],
  companies: [
    ["4.1"], // demand intake per project
    ["4.5", "4.10"], // fit per need; workers and declared agency supply
    ["4.15"], // agency ↔ client bridge: shared need, offered candidates, client decision
  ],
  agencies: [
    ["3.21", "3.22"], // roster; people import
    ["4.15"], // client connections, shared needs, offered candidates
    ["4.28", "4.10"], // declared supply, discovered by companies for their need
  ],
};

/** Promises withdrawn on 2026-12-09 because no verified function stands behind them. */
const WITHDRAWN = [
  /on behalf of clients/i,
  /double-booked/i,
  /agencies-only/i,
  /in hours, not weeks/i,
  /in days/i,
  /willingness to relocate/i,
  /accommodation/i,
  /every market/i,
];

describe("the older audience pages state only verified functions", () => {
  for (const [key, cards] of Object.entries(OLDER_CLAIMS)) {
    it(`${key}: one register mapping per card`, () => {
      expect(catalog("en").pages[key].benefits).toHaveLength(cards.length);
    });
    cards.forEach((rows, index) => {
      for (const row of rows) {
        it(`${key} card ${index + 1} → register ${row} is LIVE_VERIFIED`, () => {
          expect(registerStatus(row)).toBe("LIVE_VERIFIED");
        });
      }
    });
  }

  it("no withdrawn promise is back in the English copy of these pages", () => {
    const en = JSON.parse(readFileSync(join(WEB, "messages", "en.json"), "utf8"));
    const text = JSON.stringify([
      en.pages.workers,
      en.pages.companies.title,
      en.pages.companies.titleAccent,
      en.pages.companies.subcopy,
      en.pages.companies.benefits,
      en.pages.agencies,
      en.workers,
      en.companies,
      en.agencies,
    ]);
    for (const rx of WITHDRAWN) expect(text, String(rx)).not.toMatch(rx);
  });
});

describe("the institution door explains itself", () => {
  it("its 'learn more' is the education page, and that page exists", () => {
    const door = STARTING_CONTEXTS.find((c) => c.key === "institution");
    expect(door?.learnMore).toBe("/for-education");
    expect(pageSource("for-education")).toContain("ForEducationPage");
  });

  it("the page's call to action is the SAME destination as the door", () => {
    const door = STARTING_CONTEXTS.find((c) => c.key === "institution");
    expect(door?.href).toBe(`/auth/signup?next=${encodeURIComponent(INSTITUTION_DOOR_NEXT)}`);
    expect(pageSource("for-education")).toMatch(/ctaNext=\{INSTITUTION_DOOR_NEXT\}/);
  });

  it("the service-provider page lands on the person's own service offerings", () => {
    const src = pageSource("for-service-providers");
    expect(src).toContain('const SERVICES_AFTER_SIGNUP = "/dashboard/services";');
    expect(src).toMatch(/ctaNext=\{SERVICES_AFTER_SIGNUP\}/);
    // The destination is a real route, not a promise.
    expect(() =>
      readFileSync(join(WEB, "app", "[locale]", "dashboard", "services", "page.tsx"), "utf8"),
    ).not.toThrow();
  });

  it("no context is left without an audience page", () => {
    for (const c of STARTING_CONTEXTS) expect(c.learnMore, c.key).toBeTruthy();
  });
});
