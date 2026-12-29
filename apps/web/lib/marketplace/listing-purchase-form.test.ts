import { isValidElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { ListingPurchaseForm } from "@/components/app/listing-purchase-form";

const hooks = vi.hoisted(() => ({ cells: [] as unknown[], index: 0 }));
vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = hooks.index++;
    if (!(i in hooks.cells)) hooks.cells[i] = initial;
    return [hooks.cells[i], (value: unknown) => { hooks.cells[i] = value; }];
  },
  useTransition: () => [false, (run: () => void) => run()],
}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
vi.mock("@/lib/time/person-calendar-day", () => ({ personCalendarDay: () => "2028-02-29" }));
const calls = vi.hoisted(() => ({ buy: vi.fn(), rent: vi.fn() }));
vi.mock("@/lib/marketplace/listing-purchases", () => ({
  requestListingPurchaseAction: calls.buy, requestListingRentalAction: calls.rent,
}));

type Control = {
  min?: string; max?: string;
  children?: unknown; "data-testid"?: string; testId?: string; value?: string; disabled?: boolean;
  onClick?: () => void; onChange?: (arg: unknown) => void;
};
function control(node: unknown, id: string): Control | undefined {
  if (Array.isArray(node)) return node.map((item) => control(item, id)).find(Boolean);
  if (!isValidElement<Control>(node)) return undefined;
  const props = node.props;
  return (props["data-testid"] ?? props.testId) === id ? props : control(props.children, id);
}
const listingId = "11111111-2222-3333-4444-555555555555";
function form(property?: boolean, projects: { id: string; title: string }[] = []) {
  hooks.index = 0;
  return ListingPurchaseForm({
    listingId, stock: 5, buyerOrganization: { id: "org-a", name: "A" },
    rental: property === undefined ? null : { property }, projects,
  });
}
beforeEach(() => {
  hooks.cells = [];
  calls.buy.mockReset().mockResolvedValue({ kind: "error" });
  calls.rent.mockReset().mockResolvedValue({ kind: "error" });
});

it.each([
  [true, "2028-02-29", "2028-03-01", "9999-12-30"],
  [true, "2028-12-31", "2029-01-01", "9999-12-30"],
  [true, "9999-12-30", "9999-12-31", "9999-12-30"],
  [false, "2028-02-29", "2028-02-29", "9999-12-31"],
] as const)("limits the date picker to valid rental days (property=%s, start=%s)", (property, from, until, max) => {
  const view = () => form(property);
  control(view(), `listing-purchase-open-${listingId}`)!.onClick!();
  const arrival = control(view(), "listing-purchase-date")!;
  expect(arrival.min).toBe("2028-02-29");
  expect(arrival.max).toBe(max);
  arrival.onChange!({ target: { value: from } });
  expect(control(view(), "listing-rental-until")!.min).toBe(until);
  arrival.onChange!({ target: { value: "" } });
  expect(control(view(), "listing-rental-until")!.min).toBe(property ? "2028-03-01" : "2028-02-29");
});

it.each([undefined, false])("keeps the unsubmitted delivery draft locally and sends only the selected handover (rental=%s)", (property) => {
  const view = () => form(property);
  const change = (id: string, value: string) => control(view(), id)!.onChange!({ target: { value } });
  const click = (id: string) => control(view(), id)!.onClick!();
  click(`listing-purchase-open-${listingId}`);
  change("listing-purchase-method", "delivery");
  change("listing-purchase-place", "Entered delivery address");
  control(view(), "listing-purchase-country")!.onChange!("LT");
  change("listing-purchase-date", "2028-02-29");
  if (property === false) change("listing-rental-until", "2028-02-29");
  change("listing-purchase-method", "pickup");
  expect(control(view(), "listing-purchase-place")).toBeUndefined();
  click(`listing-purchase-submit-${listingId}`);
  const action = property === false ? calls.rent : calls.buy;
  expect(action.mock.calls[0]![0]).not.toHaveProperty("deliveryLocationLabel");
  expect(action.mock.calls[0]![0]).not.toHaveProperty("deliveryCountry");
  change("listing-purchase-method", "delivery");
  expect(control(view(), "listing-purchase-place")!.value).toBe("Entered delivery address");
  expect(control(view(), "listing-purchase-country")!.value).toBe("LT");
  click(`listing-purchase-submit-${listingId}`);
  expect(action).toHaveBeenLastCalledWith(expect.objectContaining({
    fulfilmentMethod: "delivery", deliveryLocationLabel: "Entered delivery address", deliveryCountry: "LT",
  }));
});

it("a property request excludes the hidden delivery method, address, country and a project no longer offered", () => {
  control(form(false), `listing-purchase-open-${listingId}`)!.onClick!();
  const projects = [{ id: "previous", title: "Previous project" }];
  const change = (id: string, value: string) =>
    control(form(false, projects), id)!.onChange!({ target: { value } });
  change("listing-purchase-method", "delivery");
  change("listing-purchase-place", "Equipment delivery address");
  control(form(false), "listing-purchase-country")!.onChange!("DE");
  change("listing-purchase-date", "2028-02-29");
  change("listing-rental-until", "2028-03-01");
  change("listing-rental-project", "previous");
  expect(control(form(true), "listing-purchase-place")).toBeUndefined();
  control(form(true), `listing-purchase-submit-${listingId}`)!.onClick!();
  const payload = calls.rent.mock.calls[0]![0];
  expect(payload).toMatchObject({ fulfilmentMethod: null, projectId: null });
  expect(payload).not.toHaveProperty("deliveryLocationLabel");
  expect(payload).not.toHaveProperty("deliveryCountry");
});

it.each([true, false])("never silently drops the selected project after a list refresh (property=%s)", (property) => {
  const prior = { id: "33333333-4444-4555-8666-777777777777", title: "Prior" };
  const next = { id: "66666666-7777-4888-8999-aaaaaaaaaaaa", title: "Next" };
  const submit = `listing-purchase-submit-${listingId}`;
  control(form(property, [prior]), `listing-purchase-open-${listingId}`)!.onClick!();
  const enter = (id: string, value: string) =>
    control(form(property, [prior]), id)!.onChange!({ target: { value } });
  if (!property) enter("listing-purchase-method", "pickup");
  enter("listing-purchase-date", "2028-02-29");
  enter("listing-rental-until", "2028-03-01");
  enter("listing-rental-project", prior.id);
  for (const list of [[], [next]]) {
    const refreshed = form(property, list);
    control(refreshed, submit)!.onClick!();
    expect(calls.rent).not.toHaveBeenCalled();
    expect(control(refreshed, submit)!.disabled).toBe(true);
    expect(control(refreshed, "listing-rental-project")!.value).toBe(prior.id);
  }
  expect(control(form(property, [prior]), "listing-rental-project")!.value).toBe(prior.id);
  const projects = property ? [] : [next];
  const selection = property ? "" : next.id;
  control(form(property, projects), "listing-rental-project")!.onChange!({ target: { value: selection } });
  const corrected = form(property, projects);
  expect(control(corrected, submit)!.disabled).toBe(false);
  control(corrected, submit)!.onClick!();
  expect(calls.rent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    projectId: selection || null, buyerOrganizationId: "org-a",
    startsOn: "2028-02-29", endsOn: "2028-03-01",
  }));
});
