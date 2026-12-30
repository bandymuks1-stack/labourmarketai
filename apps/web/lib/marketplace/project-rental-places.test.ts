import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ComponentProps, type FunctionComponent } from "react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import { locales } from "@/lib/i18n/config";
import { ProjectRentalAssignment, ProjectRentalPlaces } from "@/components/app/projects/project-rental-places";

const mocks = vi.hoisted(() => ({ governed: vi.fn(), places: vi.fn(), focused: vi.fn(), roster: vi.fn() }));
vi.mock("@/lib/company/active-organization", () => ({
  getActiveOrganizationContext: async () => ({}), governedActiveOrganizationId: mocks.governed,
}));
vi.mock("./listing-purchases-read", () => ({ listProjectRentalPlaces: mocks.places, readProjectRentalPurchase: mocks.focused }));
vi.mock("@/lib/planning/work-plan", () => ({ listRentalWorkerOptions: mocks.roster }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/marketplace/listing-purchases", () => ({ setListingRentalPersonAction: vi.fn() }));
vi.mock("@/lib/marketplace/listing-purchase-conversation", () => ({ openListingPurchaseConversationAction: vi.fn() }));
vi.mock("@/lib/i18n/navigation", () => ({ Link: (p: ComponentProps<"a">) => createElement("a", p) }));
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace: string) => createTranslator({
  locale, messages, namespace,
}) }));
let locale = "lt";
const catalog = (language: string) => JSON.parse(readFileSync(resolve(__dirname, "../../messages", language + ".json"), "utf8"));
let messages = catalog(locale);
const project = "12340000-0000-4000-8000-000000000001";
const org = "12340000-0000-4000-8000-000000000002";
const purchase = "12340000-0000-4000-8000-000000000003";
const request = { tab: "purchases", project, org, purchase, locale };
const row = { id: purchase, quantity: 2, unit: "rooms", listingTitle: "Beržų namas", side: "buyer", mayAct: true, viaOrganization: true,
  status: "accepted", fulfilmentMethod: null, rental: { startsOn: "2090-02-01", endsOn: "2090-03-01", running: true,
    people: [{ workerId: "w", name: "Test", startsOn: "2090-02-03", endsOn: "2090-02-08" }] } };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.governed.mockReturnValue(org);
  mocks.places.mockResolvedValue([{ id: purchase, title: row.listingTitle, quantity: row.quantity, unit: row.unit, startsOn: row.rental.startsOn, endsOn: row.rental.endsOn }]);
  mocks.focused.mockResolvedValue(row);
  mocks.roster.mockResolvedValue({ people: [{ workerId: "w", name: "Test" }], incomplete: false });
});

it("links to the specific project rental and renders the existing occupants and actions in every language", async () => {
  for (const language of locales) {
    locale = language;
    messages = catalog(locale);
    const opts = { ...request, locale };
    const board = renderToStaticMarkup(await ProjectRentalPlaces({ projectId: project, organizationId: org, locale }));
    expect(board).toContain(`/dashboard/listings?tab=purchases&amp;project=${project}&amp;purchase=${purchase}&amp;org=${org}`);
    expect(board).toContain(messages.listingPurchases.rental.managePeople);
    expect(board).toContain(messages.listingPurchases.quantityLabel);
    expect(board).toContain("2 rooms");
    expect(board).not.toContain('data-worker=');
    const element = await ProjectRentalAssignment(opts);
    const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children">>;
    const html = renderToStaticMarkup(createElement(Provider, { locale, messages, timeZone: "UTC" }, element));
    expect(html).toContain(messages.listingPurchases.quantityLabel);
    expect(html).toContain("2 rooms");
    expect(html).toContain('data-testid="listing-rental-person-save"');
    expect(html).toContain('data-worker="w"');
    expect(html).toContain(messages.listingPurchases.rental.backToProject);
    expect(mocks.roster).toHaveBeenLastCalledWith(org, "project");
  }
});
it("keeps only the scoped options plus this place's known residents on incomplete reads", async () => {
  mocks.roster.mockResolvedValue({ people: [{ workerId: "shared-ab", name: "Shared" }], incomplete: true, legacyAgency: true });
  const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children">>;
  const html = renderToStaticMarkup(createElement(Provider, { locale, messages, timeZone: "UTC" }, await ProjectRentalAssignment(request)));
  expect(html).toContain('data-testid="rental-roster-incomplete"');
  expect(html).toContain(messages.listingPurchases.rental.openPurchase);
  for (const id of ["w", "shared-ab"]) expect(html).toContain(`<option value="${id}"`);
  expect(html).not.toContain('value="only-b"');
});
it("opens the original marketplace picker for the exact authorized rental without using a capped list", async () => {
  await ProjectRentalAssignment({ ...request, surface: "purchases" });
  expect(mocks.focused).toHaveBeenLastCalledWith({ projectId: project, organizationId: org }, purchase);
  expect(mocks.roster).toHaveBeenLastCalledWith(org, "purchases");
  mocks.roster.mockClear();
  mocks.governed.mockReturnValue("another-workspace");
  expect(renderToStaticMarkup(await ProjectRentalAssignment({ ...request, surface: "purchases" }))).toContain("project-rental-unavailable");
  expect(mocks.roster).not.toHaveBeenCalled();
});
it("never loads a roster for an unavailable stay or for a malformed, repeated or unscoped link", async () => {
  for (const bad of [{ org: undefined }, { org: [org, org] }, { purchase: [purchase] }, { project: "" }, { tab: "mine" }]) {
    expect(renderToStaticMarkup(await ProjectRentalAssignment({ ...request, ...bad }))).toContain("project-rental-unavailable");
  }
  expect(mocks.focused).not.toHaveBeenCalled();
  mocks.focused.mockResolvedValue(null);
  expect(renderToStaticMarkup(await ProjectRentalAssignment(request))).toContain("project-rental-unavailable");
  expect(mocks.roster).not.toHaveBeenCalled();
});
it("shows no housing claim when no place is booked and distinguishes a failed read", async () => {
  const scope = { projectId: project, organizationId: org, locale };
  mocks.places.mockResolvedValue([]);
  expect(await ProjectRentalPlaces(scope)).toBeNull();
  mocks.places.mockResolvedValue("unavailable");
  expect(renderToStaticMarkup(await ProjectRentalPlaces(scope))).toContain(messages.listingPurchases.unavailable);
});
