import { describe, expect, it } from "vitest";

import {
  PURCHASE_STATUSES,
  availablePurchaseActions,
  canOpenPurchaseConversation,
  isPurchasableListing,
  purchaseMessageKey,
  requestRefusalFrom,
  sideOf,
  validatePurchaseInput,
  type PurchaseSide,
  type PurchaseStatus,
} from "@/lib/marketplace/listing-purchase-model";

const ID = "11111111-2222-3333-4444-555555555555";
const TODAY = "2026-10-23";

describe("the buttons mirror transition_listing_purchase_v1", () => {
  const actions = (status: PurchaseStatus, side: PurchaseSide, handedOverByMe = false) =>
    availablePurchaseActions({ status, side, handedOverByMe });

  it("the seller answers a request; the buyer can only take it back", () => {
    expect(actions("requested", "seller")).toEqual(["accept", "decline"]);
    expect(actions("requested", "buyer")).toEqual(["cancel"]);
  });
  it("after acceptance each side marks the handover or cancels, once", () => {
    for (const side of ["buyer", "seller"] as const) {
      expect(actions("accepted", side)).toEqual(["handed_over", "cancel"]);
      expect(actions("accepted", side, true)).toEqual([]);
    }
  });
  it("a closed purchase has no button", () => {
    for (const status of ["fulfilled", "declined", "cancelled"] as const) {
      for (const side of ["buyer", "seller"] as const) expect(actions(status, side)).toEqual([]);
    }
  });
  it("the status set is the SQL CHECK set", () => {
    expect([...PURCHASE_STATUSES]).toEqual(["requested", "accepted", "fulfilled", "declined", "cancelled"]);
  });
});

describe("what is purchasable (mirrors the request RPC)", () => {
  it("a sale of goods or of a movable work resource", () => {
    expect(isPurchasableListing({ listingKind: "sale", subject: "goods_handmade" })).toBe(true);
    expect(isPurchasableListing({ listingKind: "sale", subject: "tools" })).toBe(true);
    expect(isPurchasableListing({ listingKind: "sale", subject: "safety_equipment" })).toBe(true);
  });
  it("never a rental, a wanted listing, property, personal or project work", () => {
    expect(isPurchasableListing({ listingKind: "rental", subject: "tools" })).toBe(false);
    expect(isPurchasableListing({ listingKind: "wanted", subject: "goods_other" })).toBe(false);
    expect(isPurchasableListing({ listingKind: "sale", subject: "premises" })).toBe(false);
    expect(isPurchasableListing({ listingKind: "sale", subject: "accommodation" })).toBe(false);
    expect(isPurchasableListing({ listingKind: "sale", subject: "personal" })).toBe(false);
    expect(isPurchasableListing({ listingKind: "sale", subject: "project_work" })).toBe(false);
    expect(isPurchasableListing({ listingKind: "sale", subject: "unknown_subject" })).toBe(false);
  });
});

describe("input validation mirrors the RPC bounds", () => {
  const base = { listingId: ID, quantity: 1, fulfilmentMethod: "pickup" as const };
  it("accepts a minimal pickup", () => {
    expect(validatePurchaseInput(base, { today: TODAY })).toEqual({ ok: true });
  });
  it("refuses a bad id, zero or NaN quantity, and more than the stated stock", () => {
    expect(validatePurchaseInput({ ...base, listingId: "x" }, { today: TODAY })).toEqual({ ok: false, field: "listingId" });
    expect(validatePurchaseInput({ ...base, quantity: 0 }, { today: TODAY })).toEqual({ ok: false, field: "quantity" });
    expect(validatePurchaseInput({ ...base, quantity: Number.NaN }, { today: TODAY })).toEqual({ ok: false, field: "quantity" });
    expect(validatePurchaseInput({ ...base, quantity: 4 }, { today: TODAY, stock: 3 })).toEqual({ ok: false, field: "quantity" });
  });
  it("delivery needs a place; a country must be two letters; the date not in the past", () => {
    expect(validatePurchaseInput({ ...base, fulfilmentMethod: "delivery" }, { today: TODAY })).toEqual({
      ok: false,
      field: "deliveryLocationLabel",
    });
    expect(
      validatePurchaseInput(
        { ...base, fulfilmentMethod: "delivery", deliveryLocationLabel: "Site B", deliveryCountry: "LTU" },
        { today: TODAY },
      ),
    ).toEqual({ ok: false, field: "deliveryCountry" });
    expect(validatePurchaseInput({ ...base, requestedDate: "2026-10-22" }, { today: TODAY })).toEqual({
      ok: false,
      field: "requestedDate",
    });
    expect(validatePurchaseInput({ ...base, requestedDate: TODAY }, { today: TODAY })).toEqual({ ok: true });
  });
  it("refuses an unknown handover method", () => {
    expect(validatePurchaseInput({ ...base, fulfilmentMethod: "drone" as never }, { today: TODAY })).toEqual({
      ok: false,
      field: "fulfilmentMethod",
    });
  });
});

describe("database refusals map to a closed set", () => {
  it("raised tokens map 1:1; the open-request index maps to already_requested", () => {
    expect(requestRefusalFrom({ message: "listing_not_purchasable" })).toBe("listing_not_purchasable");
    expect(requestRefusalFrom({ code: "23505", message: "duplicate key" })).toBe("already_requested");
    expect(requestRefusalFrom({ message: "something else" })).toBeNull();
    expect(requestRefusalFrom(null)).toBeNull();
  });
});

describe("the words of an answer", () => {
  it("an input refusal reads as the field's message, a state refusal as its own, the rest as the generic one", () => {
    expect(purchaseMessageKey({ kind: "invalid", field: "quantity" })).toBe("errors.quantity");
    expect(purchaseMessageKey({ kind: "invalid", field: "listingId" })).toBe("errorGeneric");
    expect(purchaseMessageKey({ kind: "refused", reason: "quantity_exceeds_listing" })).toBe("errors.quantity");
    expect(purchaseMessageKey({ kind: "refused", reason: "already_requested" })).toBe("refusals.already_requested");
    expect(purchaseMessageKey({ kind: "refused", reason: "invalid_transition" })).toBe(
      "transitionRefused.invalid_transition",
    );
    expect(purchaseMessageKey({ kind: "refused", reason: "bad_action" })).toBe("errorGeneric");
    expect(purchaseMessageKey({ kind: "error" })).toBe("errorGeneric");
  });
});

describe("side resolution and the conversation gate", () => {
  const row = { buyer_id: "b", seller_id: "s", buyer_organization_id: "ob", seller_organization_id: "os" };
  it("the person first, then the organization they act for now; otherwise none", () => {
    expect(sideOf(row, "s", null)).toEqual({ side: "seller", viaOrganization: true, counterpartId: "b" });
    expect(sideOf({ ...row, buyer_organization_id: null }, "b", null)).toEqual({
      side: "buyer",
      viaOrganization: false,
      counterpartId: "s",
    });
    expect(sideOf(row, "m", "os")?.side).toBe("seller");
    expect(sideOf(row, "m", "ob")?.side).toBe("buyer");
    expect(sideOf(row, "m", "another")).toBeNull();
    expect(sideOf(row, "m", null)).toBeNull();
  });
  it("an erased counterpart is nobody to talk to", () => {
    expect(sideOf({ ...row, buyer_id: "00000000-0000-4000-a000-00000000e5a0" }, "s", null)?.counterpartId).toBeNull();
  });
  it("the thread opens for live or done purchases only", () => {
    expect(PURCHASE_STATUSES.filter(canOpenPurchaseConversation)).toEqual(["requested", "accepted", "fulfilled"]);
  });
});
