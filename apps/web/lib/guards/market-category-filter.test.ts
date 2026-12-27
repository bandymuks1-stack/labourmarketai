import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

/**
 * THE MARKET SEARCH OPENED ON ONE SUBJECT (register row 6.22). The chat's
 * housing answer and the production walk open `?category=accommodation`; the
 * page reads the index with that category, and this renders the real section
 * to prove the visitor sees which subject is open and the way back to all.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ children, ...props }: { children: unknown }) => createElement("a", props, children as never),
}));
vi.mock("@/lib/marketplace/listings", () => ({}));

import { MarketplaceListingsSection } from "@/components/app/marketplace-listings-section";

const messages = JSON.parse(readFileSync(join(__dirname, "..", "..", "messages", "en.json"), "utf8"));

function render(category: string | null): string {
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: "en", messages, timeZone: "UTC" } as never,
      createElement(MarketplaceListingsSection, {
        myRows: [],
        discoveryRows: [],
        extended: true,
        locale: "en",
        view: "browse",
        category,
      } as never),
    ),
  );
}

describe("the market search narrowed to a subject by its address", () => {
  it("names the subject and links back to the whole search, in place of the group tabs", () => {
    const html = render("accommodation");
    expect(html).toContain('data-testid="market-category-accommodation"');
    expect(html).toContain(messages.marketplaceListings.categories.accommodation.replaceAll("&", "&amp;"));
    expect(html).toMatch(/<a href="\/dashboard\/listings" data-testid="market-category-clear"/);
    expect(html).not.toContain("market-group-tabs");
  });

  it("without a subject the page is what it was", () => {
    const html = render(null);
    expect(html).toContain("market-group-tabs");
    expect(html).not.toContain("market-category-filter");
  });
});
