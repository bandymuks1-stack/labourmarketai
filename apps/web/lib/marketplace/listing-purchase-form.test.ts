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
  children?: unknown; "data-testid"?: string; testId?: string; value?: string;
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
