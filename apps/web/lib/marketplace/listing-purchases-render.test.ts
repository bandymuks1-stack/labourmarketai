import { createElement, type FunctionComponent, type ReactElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/lib/marketplace/listing-purchases", () => ({ transitionListingPurchaseAction: async () => ({ kind: "ok" }) }));
vi.mock("@/lib/marketplace/listing-purchase-conversation", () => ({
  openListingPurchaseConversationAction: async () => undefined,
}));

import { ListingPurchasesSection } from "@/components/app/listing-purchases-section";
import { ListingPurchaseForm } from "@/components/app/listing-purchase-form";
import { locales } from "@/lib/i18n/config";
import { rentalChangeDays, rentalPeopleOnDay, type ListingPurchaseRow } from "@/lib/marketplace/listing-purchase-model";

/** A rental and a purchase in the one list (registry 6.25, 6.13): each reads in
 *  its own words, in every language, and never in the other's. */

const purchase: ListingPurchaseRow = {
  id: "p1",
  listingId: "l1",
  side: "seller",
  viaOrganization: false,
  organizationName: null,
  actingOrganizationId: null,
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
  people: [],
} as const;
const rental: ListingPurchaseRow = { ...purchase, id: "r1", listingTitle: "Room", fulfilmentMethod: null, rental: period };

type Words = Record<string, string> & { rental: Record<string, string> };
const catalog = (l: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "..", "messages", `${l}.json`), "utf8")) as AbstractIntlMessages;
const wordsOf = (l: string) => catalog(l).listingPurchases as unknown as Words;

function renderWithCatalog(locale: string, child: ReactElement): string {
  const missing: string[] = [];
  const html = renderToStaticMarkup(
    createElement(
      // `children` is a required prop of the provider's type; here it is the third argument.
      NextIntlClientProvider as unknown as FunctionComponent<{
        locale: string;
        timeZone: string;
        messages: AbstractIntlMessages;
        onError: (e: Error) => void;
      }>,
      { locale, timeZone: "UTC", messages: catalog(locale), onError: (e) => void missing.push(e.message) },
      child,
    ),
  );
  expect(missing, locale).toEqual([]);
  return html;
}

function render(
  locale: string,
  row: ListingPurchaseRow,
  people: readonly { workerId: string; name: string | null }[] = [],
  rosterIncomplete = false,
): string {
  return renderWithCatalog(locale, createElement(ListingPurchasesSection, {
    result: { kind: "ok", buying: row.side === "buyer" ? [row] : [], selling: row.side === "seller" ? [row] : [] },
    people, rosterIncomplete, locale,
  }));
}

// Open through the form's own button during the static render.
function OpenRentalForm({ unit }: { unit: string | null }) {
  const view = ListingPurchaseForm({
    listingId: "r1", stock: 5, buyerOrganization: null, rental: { property: true, unit },
  });
  if (view.props["data-testid"] === "listing-purchase-open-r1") view.props.onClick();
  return view;
}

describe("requests on listings, rendered", () => {
  it("counts assigned nights and departures separately at the same place", () => {
    const stay = { ...period, startsOn: "2028-02-28", endsOn: "2028-03-03", people: [
      { workerId: "a", name: null, startsOn: "2028-02-28", endsOn: "2028-02-29" },
      { workerId: "b", name: null, startsOn: "2028-02-29", endsOn: "2028-03-01" },
    ] };
    const [a, b] = stay.people;
    // Reverse the input order. A shared arrival and departure day is listed once.
    expect(rentalChangeDays({ ...stay, people: [b, a] })).toEqual([
      { date: "2028-02-28", arrivals: 1, departures: 0 },
      { date: "2028-02-29", arrivals: 1, departures: 1 },
      { date: "2028-03-01", arrivals: 0, departures: 1 },
    ]);
    expect(rentalChangeDays({ ...stay, people: [] })).toEqual([]);
    expect(rentalChangeDays({ ...stay, endedOn: "2028-02-29" }).map(d => d.date))
      .toEqual(["2028-02-28", "2028-02-29"]);
    expect(rentalPeopleOnDay(stay, "2028-02-28")).toEqual({ overnight: [a], departures: [] });
    expect(rentalPeopleOnDay(stay, "2028-02-29")).toEqual({ overnight: [b], departures: [a] });
    expect(rentalPeopleOnDay(stay, "2028-03-01")).toEqual({ overnight: [], departures: [b] });
    expect(rentalPeopleOnDay(stay, "2028-03-02")).toEqual({ overnight: [], departures: [] });
    for (const day of ["", "2028-02-27", "2028-02-30", "2028-03-04"]) {
      expect(rentalPeopleOnDay(stay, day)).toBeNull();
    }
    expect(rentalPeopleOnDay({ ...stay, endedOn: "2028-03-01" }, "2028-03-02")).toBeNull();
  });

  it.each(["lovos", "kambariai", "m² / pamaina", "A & B <2>", null, " "])("puts the stated unit %j in the rental quantity field's label", (unit) => {
    const html = renderWithCatalog("lt", createElement(OpenRentalForm, { unit }));
    const field = html.match(/<label\b[^>]*>[\s\S]*?<\/label>/g)?.find((label) => label.includes('data-testid="listing-purchase-quantity"'));
    expect(field).toContain('value="1"');
    const caption = field?.match(/<span\b[^>]*>([\s\S]*?)<\/span>/)?.[1];
    const suffix = unit?.trim() ? " (" + renderToStaticMarkup(createElement("bdi", null, unit)) + ")" : "";
    expect(caption).toBe(wordsOf("lt").quantityLabel + suffix);
  });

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

  it("the renting organization names who stays there; the owner of the place gets no such block", () => {
    const people = [{ workerId: "w1", name: "Ona" }, { workerId: "w2", name: null }];
    const stay = { ...period, people: [{ workerId: "w1", name: "Ona", startsOn: "2026-12-06", endsOn: "2026-12-20" }] };
    const mine: ListingPurchaseRow = { ...rental, side: "buyer", viaOrganization: true,
      actingOrganizationId: "66666666-7777-4888-8999-aaaaaaaaaaaa", status: "accepted", rental: stay };
    for (const l of locales) {
      const words = wordsOf(l).rental;
      const html = render(l, mine, people);
      for (const w of [words.peopleTitle, words.stayDate, words.changes, words.arriving, words.leaving, words.personLabel, words.personSave, words.personEditDates, words.personRemove]) {
        expect(html, l).toContain(w);
      }
      expect(html, l).toContain('data-worker="w1"');
    }
    const roster = Array.from({ length: 7 }, (_, i) => ({ workerId: `w${i + 1}`, name: `QA ${i + 1}` }));
    for (const l of locales) {
      const longList = render(l, mine, roster);
      expect(longList).toContain(wordsOf(l).rental.findByName);
      expect(longList).toContain('data-testid="rental-person-search"');
      expect(longList).toContain("QA 7");
      expect(render(l, mine, people)).not.toContain('data-testid="rental-person-search"');
    }
    // A handover does not end the stay. The renting organization still manages it.
    expect(render("en", { ...mine, status: "fulfilled" }, roster)).toContain('data-testid="rental-person-search"');
    for (const row of [{ ...mine, actingOrganizationId: null }, { ...mine, rental: { ...stay, running: false } },
      { ...mine, side: "seller" as const }]) {
      expect(render("en", row, roster)).not.toContain('data-testid="rental-person-search"');
    }
    const overnight = render("en", { ...mine, rental: { ...period, startsOn: "2028-02-29", endsOn: "2028-03-01" } }, people);
    expect(overnight).toMatch(/<input [^>]*min="2028-02-29" max="2028-02-29"[^>]*data-testid="listing-rental-person-from"/);
    expect(overnight).toMatch(/<input [^>]*min="2028-03-01" max="2028-03-01"[^>]*data-testid="listing-rental-person-to"/);
    const missingOrg = render("en", { ...mine, actingOrganizationId: null }, people);
    expect(missingOrg).toContain('data-worker="w1"');
    expect(missingOrg).not.toContain("listing-rental-person-save");
    expect(missingOrg).not.toContain("listing-rental-person-edit");
    expect(missingOrg).not.toContain("listing-rental-person-remove");
    const closed = render("en", { ...mine, status: "fulfilled", rental: { ...stay, running: false } }, people);
    expect(closed).toContain('data-worker="w1"');
    expect(closed).not.toContain("listing-rental-person-save");
    expect(closed).not.toContain("listing-rental-person-edit");
    for (const row of [{ ...mine, side: "seller" as const, rental: period }, { ...mine, viaOrganization: false, rental: period }]) {
      expect(render("en", row, people)).not.toContain("listing-rental-people");
    }
  });

  it("keeps a current resident editable on the purchases tab when the roster is partial", () => {
    const active: ListingPurchaseRow = { ...rental, side: "buyer", viaOrganization: true, status: "accepted",
      actingOrganizationId: "66666666-7777-4888-8999-aaaaaaaaaaaa",
      rental: { ...period, people: [{ workerId: "assigned", name: "Current", startsOn: period.startsOn, endsOn: period.endsOn }] } };
    const html = render("lt", active, [{ workerId: "shared-ab", name: "Shared" }], true);
    expect(html).toContain('data-testid="rental-roster-incomplete"');
    for (const id of ["assigned", "shared-ab"]) expect(html).toContain(`<option value="${id}"`);
    expect(html).not.toContain('value="only-b"');
    expect(html).toContain('data-testid="listing-rental-person-edit"');
    expect(html).toContain('data-testid="listing-rental-person-remove"');
  });
  it("a purchase keeps the words of a purchase", () => {
    const html = render("en", purchase);
    expect(html).toContain("Note to the buyer (optional)");
    expect(html).toContain("Pickup");
    expect(html).not.toContain("Period");
  });
});
