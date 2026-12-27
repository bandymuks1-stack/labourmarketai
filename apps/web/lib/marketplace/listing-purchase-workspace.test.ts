import { beforeEach, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const context = vi.hoisted(() => vi.fn());
const readRental = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("stale workspace"); } }));
vi.mock("next-intl/server", () => ({ getLocale: () => "en" }));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: context }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    rpc,
    auth: { getUser: () => ({ data: { user: { id: "buyer" } } }) },
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const query = {
        select: () => query,
        eq: (field: string, value: unknown) => { filters[field] = value; return query; },
        maybeSingle: () => readRental(table, filters),
      };
      return query;
    },
  }),
}));

import { requestListingPurchaseAction, requestListingRentalAction, setListingRentalPersonAction, transitionListingPurchaseAction } from "./listing-purchases";

const listingId = "11111111-2222-3333-4444-555555555555";
const orgA = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const input = { listingId, quantity: 1, fulfilmentMethod: "pickup", buyerOrganizationId: orgA } as const;
const rent = { ...input, startsOn: "2090-02-28", endsOn: "2090-03-01" };
beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: "ok", error: null });
  context.mockReset().mockResolvedValue({ activeWorkspaceId: "other-org" });
  readRental.mockReset().mockImplementation((table, filters) => {
    const matches = table === "listing_purchases" && filters.id === listingId && filters.buyer_organization_id === orgA;
    return { data: matches ? { starts_on: "2090-02-28", fulfilment_method: null } : null, error: null };
  });
});

it("an org switch refuses a displayed company's order, rental and seller decision before RPC", async () => {
  await expect(requestListingPurchaseAction(input)).rejects.toThrow("stale workspace");
  await expect(requestListingRentalAction(rent)).rejects.toThrow("stale workspace");
  await expect(transitionListingPurchaseAction(listingId, "accept", { note: "Answer" }, orgA)).rejects.toThrow("stale workspace");
  expect(rpc).not.toHaveBeenCalled();
});

const orgB = "77777777-7777-4888-8999-bbbbbbbbbbbb";
const workerId = "88888888-7777-4888-8999-cccccccccccc";
const days = { startsOn: rent.startsOn, endsOn: rent.endsOn };

it.each([days, null])("refuses a stale or missing workspace before changing a resident (%j)", async (change) => {
  for (const activeWorkspaceId of [orgB, "personal"]) {
    context.mockResolvedValue({ activeWorkspaceId });
    await expect(setListingRentalPersonAction(listingId, workerId, change, { organizationId: orgA })).rejects.toThrow("stale workspace");
  }
  for (const scope of [undefined, { organizationId: null }, { organizationId: "" }]) {
    expect(await setListingRentalPersonAction(listingId, workerId, change, scope)).toBe("not_found");
  }
  expect(readRental).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it.each([days, null])("requires the exact caller-visible housing rental of the active buyer before writing (%j)", async (change) => {
  const update = (id: string, organizationId: string) => setListingRentalPersonAction(id, workerId, change, { organizationId });
  context.mockResolvedValue({ activeWorkspaceId: orgB });
  expect(await update(listingId, orgB)).toBe("not_found");
  context.mockResolvedValue({ activeWorkspaceId: orgA });
  expect(await update(workerId, orgA)).toBe("not_found");
  for (const record of [
    { starts_on: null, fulfilment_method: "pickup" },
    { starts_on: rent.startsOn, fulfilment_method: "delivery" },
  ]) {
    readRental.mockResolvedValueOnce({ data: record, error: null });
    expect(await update(listingId, orgA)).toBe("not_found");
  }
  readRental.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  expect(await update(listingId, orgA)).toBe("error");
  readRental.mockRejectedValueOnce(new Error("offline"));
  expect(await update(listingId, orgA)).toBe("error");
  expect(rpc).not.toHaveBeenCalled();

  expect(await update(listingId, orgA)).toBe("ok");
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("set_listing_rental_person_v1", {
    p_rental_id: listingId, p_worker_id: workerId,
    p_starts_on: change?.startsOn ?? null, p_ends_on: change?.endsOn ?? null,
  });
});

it("the displayed organization can act, and an explicit personal pickup remains personal", async () => {
  context.mockResolvedValue({ activeWorkspaceId: orgA });
  expect(await requestListingRentalAction(rent)).toEqual({ kind: "ok" });
  expect(await transitionListingPurchaseAction(listingId, "handed_over", {}, orgA)).toEqual({ kind: "ok" });
  context.mockResolvedValue({ activeWorkspaceId: "other-org" });
  expect(await requestListingPurchaseAction({ ...input, buyerOrganizationId: null, deliveryLocationLabel: "Unused" }))
    .toEqual({ kind: "ok" });
  expect(rpc).toHaveBeenLastCalledWith("request_listing_purchase_v1", expect.objectContaining({
    p_buyer_organization_id: null, p_delivery_location_label: null, p_delivery_country: null,
  }));
});
