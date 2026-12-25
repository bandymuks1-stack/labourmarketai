import { createElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/lib/marketplace/listing-purchases", () => ({ transitionListingPurchaseAction: async () => ({ kind: "ok" }) }));
vi.mock("@/lib/marketplace/listing-purchase-conversation", () => ({
  openListingPurchaseConversationAction: async () => undefined,
}));

import { ListingPurchasesSection } from "@/components/app/listing-purchases-section";
import { locales } from "@/lib/i18n/config";
import type { ListingPurchaseRow } from "@/lib/marketplace/listing-purchase-model";

/** A rental and a purchase in the one list (registry 6.25, 6.13): each reads in
 *  its own words, in every language, and never in the other's. */

const purchase: ListingPurchaseRow = {
  id: "p1",
  listingId: "l1",
  side: "seller",
  viaOrganization: false,
  organizationName: null,
  mayAct: true,
  counterpartLeft: false,
  listingTitle: "Chair",
  unit: null,
  priceAmount: 20,
  currency: "EUR",
  priceText: null,
  quantity: 1,
  buyerNote: null,
  fulfilmentMethod: "pickup",
  rental: null,
  deliveryLocationLabel: null,
  deliveryCountry: null,
  requestedDate: null,
  carrierNote: null,
  status: "requested",
  handedOverByMe: false,
  handedOverByOther: false,
  sellerNote: null,
  cancelledBy: null,
  createdAt: "2026-12-01T00:00:00Z",
};
const period = {
  startsOn: "2026-12-05",
  endsOn: "2027-01-05",
  endedOn: null,
  endedBy: null,
  projectTitle: "Site A",
  running: true,
} as const;
const rental: ListingPurchaseRow = { ...purchase, id: "r1", listingTitle: "Room", fulfilmentMethod: null, rental: period };

type Words = Record<string, string> & { rental: Record<string, string> };
const catalog = (l: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "..", "messages", `${l}.json`), "utf8")) as AbstractIntlMessages;
const wordsOf = (l: string) => catalog(l).listingPurchases as unknown as Words;

function render(locale: string, row: ListingPurchaseRow): string {
  const missing: string[] = [];
  const html = renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale, timeZone: "UTC", messages: catalog(locale), onError: (e) => void missing.push(e.message) },
      createElement(ListingPurchasesSection, { result: { kind: "ok", buying: [], selling: [row] }, locale }),
    ),
  );
  expect(missing, locale).toEqual([]);
  return html;
}

describe("requests on listings, rendered", () => {
  it("a waiting rental shows its days and project, and speaks of an owner and a renter", () => {
    for (const l of locales) {
      const words = wordsOf(l);
      const html = render(l, rental);
      expect(html, l).toContain("Site A");
      expect(html, l).toContain(words.rental.factPeriod);
      expect(html, l).toContain(words.rental.ownerNoteLabel);
      expect(html, l).not.toContain(words.sellerNoteLabel);
      // Property has no pickup or delivery to show.
      expect(html, l).not.toContain(`${words.methodLabel}: `);
    }
  });

  it("a running rental can be ended; one that ended says when and by whom", () => {
    const running: ListingPurchaseRow = { ...rental, status: "fulfilled", handedOverByMe: true, handedOverByOther: true };
    expect(render("en", running)).toContain('data-testid="listing-purchase-end_rental"');
    for (const l of locales) {
      const html = render(l, { ...running, rental: { ...period, running: false, endedOn: "2026-12-20", endedBy: "buyer" } });
      expect(html, l).toContain('data-testid="listing-rental-ended"');
      expect(html, l).not.toContain("end_rental");
    }
  });

  it("a purchase keeps the words of a purchase", () => {
    const html = render("en", purchase);
    expect(html).toContain("Note to the buyer (optional)");
    expect(html).toContain("Pickup");
    expect(html).not.toContain("Period");
  });
});
