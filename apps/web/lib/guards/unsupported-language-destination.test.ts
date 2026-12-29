import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as config from "@/lib/i18n/config";
import { middleware } from "@/middleware";

import { NON_UI_TAXONOMY_LOCALES } from "@/lib/i18n/launch-language-scope";
import {
  ACQUISITION_ONLY_LANGUAGES,
  CATALOGS_AWAITING_OWNER_VERIFICATION,
  UNROUTED_LANGUAGE_CODES,
  UNSUPPORTED_LANGUAGE_FALLBACK,
  unsupportedLanguageRedirectPath,
} from "@/lib/i18n/unsupported-language";

// These URLs must redirect before locale negotiation or any session read.
vi.mock("next-intl/middleware", () => ({
  default: () => () => { throw new Error("Regional link reached next-intl"); },
}));
vi.mock("@/lib/env", () => ({ env: {} }));
const { activeLocales, locales } = config;

/**
 * THE DEFECT THIS GUARDS, STATED AS A FACT ABOUT PRODUCTION.
 *
 * Measured 2026-09-09, redirects not followed: `/sv` → 307 → `/lt/sv`. The
 * route did not fail. It resolved, into Lithuanian, for a reader who had just
 * clicked Swedish copy. No 404, no broken link, no failing test — which is why
 * it survived until a system outside this repo went looking.
 *
 * These tests are therefore about two things that are easy to get wrong later:
 * that a language code never again becomes a path segment, and that this file
 * never quietly becomes a way to CLAIM a language we cannot render.
 */

describe("a language code we do not route is not a page name", () => {
  it("sends the unrouted acquisition languages to the English product", () => {
    expect(unsupportedLanguageRedirectPath("/no")).toBe("/en");
    expect(unsupportedLanguageRedirectPath("/uk")).toBe("/en");
    expect(unsupportedLanguageRedirectPath("/ka")).toBe("/en");
    // PL is ROUTED since 2026-09-20 (owner approval): no redirect, the list is
    // derived from the active set and dropped it by itself.
    expect(unsupportedLanguageRedirectPath("/pl")).toBeNull();
    // DA is ROUTED since 2026-12-24 (owner decision 21, complete catalogue).
    expect(unsupportedLanguageRedirectPath("/da")).toBeNull();
  });

  it("never sends any of them into Lithuanian", () => {
    // The exact production behaviour being replaced.
    for (const code of UNROUTED_LANGUAGE_CODES) {
      const target = unsupportedLanguageRedirectPath(`/${code}`);
      expect(target).not.toBeNull();
      expect(target).not.toContain("/lt");
      expect(target).not.toBe(`/lt/${code}`);
    }
  });

  it("keeps the rest of the path so a deep link survives", () => {
    expect(unsupportedLanguageRedirectPath("/no/dashboard")).toBe(
      "/en/dashboard",
    );
    expect(unsupportedLanguageRedirectPath("/no/for-workers/carpenter")).toBe(
      "/en/for-workers/carpenter",
    );
  });

  it("is case-insensitive on the language segment", () => {
    expect(unsupportedLanguageRedirectPath("/NO")).toBe("/en");
  });
});

describe("regional launch-market entry links", () => {
  it.each([
    ["lt-LT", "lt"], ["de-DE", "de"], ["nl-NL", "nl"],
    ["pl-PL", "pl"], ["sv-SE", "sv"], ["da-DK", "da"],
    ["en-GB", "en"], ["ru-RU", "ru"],
  ])("keeps the active language and signup destination for %s", async (tag, locale) => {
    const origin = "https://entry.example";
    const query = "?next=%2Fda%2Fdashboard%2Fjournal&ref=company&ref=partner";
    const request = new NextRequest(`${origin}/${tag}/auth/signup${query}`, {
      headers: { "accept-language": "da-DK,da;q=0.9" },
    });
    const response = await middleware(request);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${origin}/${locale}/auth/signup${query}`);
    expect(unsupportedLanguageRedirectPath(`/${tag.toUpperCase()}`)).toBe(`/${locale}`);
    expect(unsupportedLanguageRedirectPath(`/${locale}/auth/signup`)).toBeNull();
  });

  it.each([
    ["nb-NO", "jobs"], ["NB", "jobs"], ["no-NO", "jobs"], ["nn-NO", "for-workers"],
    ["nn", "for-workers"], ["et-EE", "auth/signup"], ["lv-LV", "jobs"],
  ])("redirects /%s/%s on the same origin with the search and return parameters intact", async (tag, path) => {
    const query = "?next=%2Fen%2Fjobs&ref=worker&ref=partner";
    const origin = "https://entry.example";
    const request = new NextRequest(`${origin}/${tag}/${path}${query}`);
    const response = await middleware(request);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${origin}/en/${path}${query}`);
  });

  it.each([
    ["/nb-NO/jobs", "no", "/no/jobs"], ["/nn/for-workers", "no", "/no/for-workers"],
    ["/et-EE/auth/signup", "et", "/et/auth/signup"], ["/lv-LV/jobs", "lv", "/lv/jobs"],
  ])("opens the canonical locale after activation for %s", (path, canonical, expected) => {
    const active = vi.spyOn(config, "isActiveLocale").mockReturnValueOnce(true);
    try {
      expect(unsupportedLanguageRedirectPath(path)).toBe(expected);
      expect(active).toHaveBeenCalledWith(canonical);
    } finally {
      active.mockRestore();
    }
  });

  it("only recognizes the exact entry segments and keeps missing pages missing", () => {
    for (const path of ["/de-XX/jobs", "/da-DK-extra/jobs", "/en/sv-SE/jobs", "/nb-news/jobs", "/et-XX/jobs", "/lv-LV-extra/jobs", "/en/nb-NO/jobs", "/constructor/jobs"]) {
      expect(unsupportedLanguageRedirectPath(path)).toBeNull();
    }
    expect(unsupportedLanguageRedirectPath("/et-EE/missing-page")).toBe("/en/missing-page");
  });
});

describe("it touches nothing else", () => {
  it("leaves every active locale alone", () => {
    for (const locale of activeLocales) {
      expect(unsupportedLanguageRedirectPath(`/${locale}`)).toBeNull();
      expect(
        unsupportedLanguageRedirectPath(`/${locale}/dashboard`),
      ).toBeNull();
    }
  });

  it("leaves the root alone, so `/` → `/lt` still happens in intl", () => {
    expect(unsupportedLanguageRedirectPath("/")).toBeNull();
    expect(unsupportedLanguageRedirectPath("")).toBeNull();
  });

  it("leaves an ordinary unknown path alone, so it still 404s", () => {
    // A page that does not exist must keep behaving like a page that does not
    // exist. Turning every unknown segment into an English redirect would hide
    // real 404s behind a 307.
    expect(unsupportedLanguageRedirectPath("/pricing")).toBeNull();
    expect(unsupportedLanguageRedirectPath("/nonsense/deep")).toBeNull();
  });

  it("only looks at the FIRST segment", () => {
    // `da` deeper in the path belongs to a page inside an active locale.
    expect(unsupportedLanguageRedirectPath("/en/da")).toBeNull();
    expect(unsupportedLanguageRedirectPath("/lt/pl-tools")).toBeNull();
  });
});

describe("the list is derived, so it cannot go stale", () => {
  it("contains every catalog locale that is not active", () => {
    const inactive = locales.filter(
      (l) => !(activeLocales as readonly string[]).includes(l),
    );
    expect(inactive.length).toBeGreaterThan(0);
    for (const l of inactive) expect(UNROUTED_LANGUAGE_CODES).toContain(l);
  });

  it("contains no active locale — promoting one removes it automatically", () => {
    for (const l of activeLocales) {
      expect(UNROUTED_LANGUAGE_CODES).not.toContain(l);
    }
  });

  it("covers the taxonomy-only and acquisition-only languages", () => {
    for (const l of NON_UI_TAXONOMY_LOCALES) {
      expect(UNROUTED_LANGUAGE_CODES).toContain(l);
    }
    for (const l of ACQUISITION_ONLY_LANGUAGES) {
      expect(UNROUTED_LANGUAGE_CODES).toContain(l);
    }
  });

  it("falls back to a locale that is actually active", () => {
    expect(activeLocales as readonly string[]).toContain(
      UNSUPPORTED_LANGUAGE_FALLBACK,
    );
  });
});

describe("a complete catalog held back is held back on the owner's record", () => {
  it("every held-back catalog is a catalog locale, unrouted, complete, with the owner's condition", () => {
    const messagesDir = join(process.cwd(), "messages");
    const leaves = (v: unknown): string[] =>
      typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(leaves) : [];
    const enTotal = leaves(JSON.parse(readFileSync(join(messagesDir, "en.json"), "utf8"))).length;
    for (const [code, condition] of Object.entries(CATALOGS_AWAITING_OWNER_VERIFICATION)) {
      expect(locales as readonly string[]).toContain(code);
      expect(activeLocales as readonly string[]).not.toContain(code);
      expect(UNROUTED_LANGUAGE_CODES).toContain(code);
      expect(condition).toMatch(/Owner decision \d{4}-\d{2}-\d{2}/);
      // The exception exists only for a REAL catalog: an incomplete one is
      // already covered by the rule above and needs no exception.
      const own = leaves(JSON.parse(readFileSync(join(messagesDir, `${code}.json`), "utf8")));
      expect(own.length, `${code}.json leaves`).toBe(enTotal);
      expect(own.filter((v) => v.includes("[EN]")), `${code}.json [EN] markers`).toEqual([]);
    }
  });
});

describe("this file may never become a claim of language support", () => {
  it("does not send a Ukrainian reader to Russian", () => {
    // `ru` is active and lexically nearest, and it is the wrong answer: many
    // Ukrainian speakers reject being addressed in Russian, and a redirect is
    // a statement about the reader that the product cannot take back.
    expect(unsupportedLanguageRedirectPath("/uk")).toBe("/en");
    expect(unsupportedLanguageRedirectPath("/ka")).toBe("/en");
  });

  it("does not add any acquisition-only language to the catalog set", () => {
    // Listing `uk` here must never be a back door into the §2.4 canonical set.
    for (const l of ACQUISITION_ONLY_LANGUAGES) {
      expect(locales as readonly string[]).not.toContain(l);
    }
  });

  it("redirects exactly the languages whose catalog is not real", () => {
    // The justification for redirecting rather than routing is measured, not
    // asserted: a redirected language either has no catalog at all, or has one
    // that is still full of "[EN] " placeholders. If a catalog here ever
    // reaches parity, this test fails and the answer is to ACTIVATE it in
    // config.ts — not to loosen this test.
    const messagesDir = join(process.cwd(), "messages");
    const countLeaves = (value: unknown): [number, number] => {
      let total = 0;
      let placeholders = 0;
      const walk = (v: unknown): void => {
        if (typeof v === "string") {
          total += 1;
          if (v.includes("[EN]")) placeholders += 1;
          return;
        }
        if (v && typeof v === "object") {
          for (const inner of Object.values(v as Record<string, unknown>)) {
            walk(inner);
          }
        }
      };
      walk(value);
      return [total, placeholders];
    };

    const [enTotal] = countLeaves(
      JSON.parse(readFileSync(join(messagesDir, "en.json"), "utf8")),
    );
    expect(enTotal).toBeGreaterThan(1000);

    for (const code of UNROUTED_LANGUAGE_CODES) {
      // A complete catalog the owner has explicitly held back for review
      // (recorded with the owner's condition) is the one allowed exception.
      if (code in CATALOGS_AWAITING_OWNER_VERIFICATION) continue;
      let raw: string;
      try {
        raw = readFileSync(join(messagesDir, `${code}.json`), "utf8");
      } catch {
        continue; // no catalog at all — redirecting is unarguable
      }
      const [total, placeholders] = countLeaves(JSON.parse(raw));
      const parity = total / enTotal;
      const isReal = parity > 0.95 && placeholders === 0;
      expect(
        isReal,
        `messages/${code}.json now looks complete (${total}/${enTotal} leaves, ` +
          `${placeholders} placeholders) — promote it in config.ts instead of ` +
          `redirecting it`,
      ).toBe(false);
    }
  });
});
