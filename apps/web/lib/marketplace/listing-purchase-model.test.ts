import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  PURCHASE_STATUSES,
  RENTAL_PERSON_RESULTS,
  canNameRentalPeople,
  rentalPersonMessageKey,
  rentalResidentAfterRead,
  availablePurchaseActions,
  sellerNoteFields,
  orderPurchases,
  purchaseWaitsFor,
  canOpenPurchaseConversation,
  isPurchasableListing,
  isRentableListing,
  purchaseMessageKey,
  requestRefusalFrom,
  sideOf,
  validatePurchaseInput,
  validateRentalInput,
  type ListingRental,
  type ListingPurchaseRow,
  type PurchaseSide,
  type PurchaseStatus,
} from "@/lib/marketplace/listing-purchase-model";

const ID = "11111111-2222-3333-4444-555555555555";
const TODAY = "2026-10-23";

describe("the seller’s notes follow the action being taken", () => {
  const seller = { side: "seller", fulfilmentMethod: "delivery", carrierNote: null } as const;
  const neither = { answer: false, carrier: false };
  it("allows an answer and delivery note on accept or decline, and just the carrier at handover", () => {
    for (const action of ["accept", "decline"] as const) {
      expect(sellerNoteFields(seller, action)).toEqual({ answer: true, carrier: true });
      expect(sellerNoteFields({ ...seller, fulfilmentMethod: null }, action)).toEqual({ answer: true, carrier: false });
    }
    expect(sellerNoteFields(seller, "handed_over")).toEqual({ answer: false, carrier: true });
    expect(sellerNoteFields({ ...seller, carrierNote: "recorded" }, "handed_over")).toEqual(neither);
    expect(sellerNoteFields({ ...seller, fulfilmentMethod: "pickup" }, "handed_over")).toEqual(neither);
  });
  it("sends no draft when cancelling, ending, or handing over as the buyer", () => {
    expect(sellerNoteFields(seller, "cancel")).toEqual(neither);
    expect(sellerNoteFields(seller, "end_rental")).toEqual(neither);
    expect(sellerNoteFields({ ...seller, side: "buyer" }, "handed_over")).toEqual(neither);
  });
});

describe("the buttons mirror transition_listing_purchase_v1", () => {
  const actions = (status: PurchaseStatus, side: PurchaseSide, handedOverByMe = false) =>
    availablePurchaseActions({ status, side, handedOverByMe, mayAct: true });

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
  it("a buyer who left the organization has no button at all", () => {
    for (const status of PURCHASE_STATUSES) {
      expect(availablePurchaseActions({ status, side: "buyer", handedOverByMe: false, mayAct: false })).toEqual([]);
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
    expect(validatePurchaseInput({ ...base, requestedDate: "infinity" }, { today: TODAY }).ok).toBe(false);
    expect(validatePurchaseInput({ ...base, requestedDate: TODAY }, { today: TODAY })).toEqual({ ok: true });
  });
  it.each(["2027-02-29", "2028-02-30", "2027-04-31"])("refuses the nonexistent requested day %s", (date) => {
    expect(validatePurchaseInput({ ...base, requestedDate: date }, { today: TODAY })).toEqual({ ok: false, field: "requestedDate" });
  });
  it("allows a real leap day at the viewer's date boundary", () => {
    const input = { ...base, requestedDate: "2028-02-29" };
    expect(validatePurchaseInput(input, { today: "2028-02-29" }).ok).toBe(true);
    expect(validatePurchaseInput(input, { today: "2028-03-01" }).ok).toBe(false);
  });
  it("refuses an unknown handover method", () => {
    expect(validatePurchaseInput({ ...base, fulfilmentMethod: "drone" as never }, { today: TODAY })).toEqual({
      ok: false,
      field: "fulfilmentMethod",
    });
  });
});

describe("rentals: housing, premises, equipment (mirrors request_listing_rental_v1)", () => {
  const rental: ListingRental = {
    startsOn: "2026-10-20",
    endsOn: "2026-11-20",
    endedOn: null,
    endedBy: null,
    projectTitle: null,
    running: true,
    people: [],
  };

  it("a rental listing of property, equipment or goods, and nothing else", () => {
    for (const subject of ["accommodation", "premises", "machinery", "goods_other"]) {
      expect(isRentableListing({ listingKind: "rental", subject }), subject).toBe(true);
      expect(isRentableListing({ listingKind: "sale", subject }), subject).toBe(false);
      expect(isRentableListing({ listingKind: "wanted", subject }), subject).toBe(false);
    }
    for (const subject of ["personal", "project_work", "service_trade", "unknown_subject", null]) {
      expect(isRentableListing({ listingKind: "rental", subject }), String(subject)).toBe(false);
    }
  });

  it("either side may end a running rental early once both marked the handover; a purchase has no such step", () => {
    const row = { status: "fulfilled" as const, side: "buyer" as const, handedOverByMe: true, mayAct: true };
    expect(availablePurchaseActions({ ...row, rental })).toEqual(["end_rental"]);
    expect(availablePurchaseActions({ ...row, side: "seller", rental })).toEqual(["end_rental"]);
    expect(availablePurchaseActions({ ...row, rental: { ...rental, running: false } })).toEqual([]);
    expect(availablePurchaseActions({ ...row, rental: null })).toEqual([]);
    expect(availablePurchaseActions({ ...row, mayAct: false, rental })).toEqual([]);
    expect(availablePurchaseActions({ ...row, status: "accepted", handedOverByMe: true, rental })).toEqual([]);
  });

  it("needs two real days in order, a night for property, a handover method for a machine", () => {
    const base = { listingId: ID, quantity: 2, fulfilmentMethod: null, startsOn: TODAY, endsOn: "2026-10-24" };
    const check = (over: Partial<typeof base>, property: boolean | null, stock: number | null = null) =>
      validateRentalInput({ ...base, ...over }, { today: TODAY, property, stock });
    const period = { ok: false, field: "rentalPeriod" };
    expect(check({}, true)).toEqual({ ok: true });
    expect(check({ endsOn: TODAY }, true)).toEqual(period);
    expect(check({ endsOn: "2026-10-22" }, false)).toEqual({ ok: false, field: "fulfilmentMethod" });
    for (const over of [{ startsOn: "" }, { endsOn: "" }, { startsOn: "2026-10-22" }, { endsOn: "2026-13-40" }, { startsOn: "2026-10-25" }]) {
      expect(check(over, true), JSON.stringify(over)).toEqual(period);
    }
    expect(check({}, true, 1)).toEqual({ ok: false, field: "quantity" });
    expect(
      validateRentalInput(
        { ...base, endsOn: TODAY, fulfilmentMethod: "pickup" },
        { today: TODAY, property: false, stock: null },
      ),
    ).toEqual({ ok: true });
  });

  it.each([true, false])("validates both ends of a rental as real days (property = %s)", (property) => {
    const check = (startsOn: string, endsOn: string) => validateRentalInput(
      { listingId: ID, quantity: 1, fulfilmentMethod: property ? null : "pickup", startsOn, endsOn },
      { today: "2028-02-29", property },
    );
    expect(check("2028-02-30", "2028-03-02")).toEqual({ ok: false, field: "rentalPeriod" });
    expect(check("2028-04-29", "2028-04-31")).toEqual({ ok: false, field: "rentalPeriod" });
    expect(check("2028-02-29", "2028-03-01").ok).toBe(true);
    expect(check("2028-02-29", "2028-02-29").ok).toBe(!property);
    expect(check("2028-02-28", "2028-03-01").ok).toBe(false);
  });

  it("its refusals have their own words", () => {
    expect(requestRefusalFrom({ message: "period_not_available" })).toBe("period_not_available");
    expect(purchaseMessageKey({ kind: "refused", reason: "period_not_available" })).toBe(
      "transitionRefused.period_not_available",
    );
    expect(purchaseMessageKey({ kind: "refused", reason: "invalid_rental_period" })).toBe("errors.rentalPeriod");
    expect(purchaseMessageKey({ kind: "refused", reason: "cannot_rent_own_listing" })).toBe(
      "refusals.cannot_rent_own_listing",
    );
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

describe("what waits on whom, and what the list shows first", () => {
  const row = (id: string, over: Partial<ListingPurchaseRow>) =>
    ({ id, side: "seller", status: "requested", handedOverByMe: false, handedOverByOther: false, mayAct: true, ...over }) as ListingPurchaseRow;
  it("a request waits on the seller, a handover on the buyer, and on the seller once the buyer marked it", () => {
    expect(purchaseWaitsFor(row("a", {}))).toBe("answer");
    expect(purchaseWaitsFor(row("a", { side: "buyer" }))).toBeNull();
    expect(purchaseWaitsFor(row("a", { side: "buyer", status: "accepted" }))).toBe("handover");
    expect(purchaseWaitsFor(row("a", { side: "buyer", status: "accepted", handedOverByMe: true }))).toBeNull();
    expect(purchaseWaitsFor(row("a", { status: "accepted" }))).toBeNull();
    expect(purchaseWaitsFor(row("a", { status: "accepted", handedOverByOther: true }))).toBe("handover");
    expect(purchaseWaitsFor(row("a", { side: "buyer", status: "accepted", mayAct: false }))).toBeNull();
    for (const status of ["fulfilled", "declined", "cancelled"] as const) {
      for (const side of ["buyer", "seller"] as const) expect(purchaseWaitsFor(row("a", { side, status }))).toBeNull();
    }
  });
  it("an old request stands before newer closed purchases; within a group the order stays", () => {
    const rows = [
      ...["c1", "c2", "c3", "c4", "c5", "c6"].map((id) => row(id, { status: "cancelled" })),
      row("open", { status: "accepted" }),
      row("mark", { status: "accepted", handedOverByOther: true }),
      row("ask1", {}),
      row("ask2", {}),
    ];
    expect(orderPurchases(rows).map((r) => r.id)).toEqual(["ask1", "ask2", "mark", "open", "c1", "c2", "c3", "c4", "c5", "c6"]);
  });
});

describe("side resolution and the conversation gate", () => {
  const row = { buyer_id: "b", seller_id: "s", buyer_organization_id: "ob", seller_organization_id: "os" };
  const personal = { ...row, buyer_organization_id: null, seller_organization_id: null };
  const viewer = (userId: string, activeOrganizationId: string | null, ...managed: string[]) => ({
    userId,
    activeOrganizationId,
    managedOrganizationIds: new Set(managed),
  });
  it("a personal purchase belongs to its two people, in any workspace", () => {
    expect(sideOf(personal, viewer("s", null))).toEqual({ side: "seller", viaOrganization: false, mayAct: true, counterpartLeft: false });
    expect(sideOf(personal, viewer("b", "other", "other"))).toEqual({
      side: "buyer",
      viaOrganization: false,
      mayAct: true,
      counterpartLeft: false,
    });
    expect(sideOf(personal, viewer("x", null))).toBeNull();
  });
  it("an organization's purchase belongs to who manages it, in its own workspace", () => {
    expect(sideOf(row, viewer("m", "os", "os"))).toEqual({ side: "seller", viaOrganization: true, mayAct: true, counterpartLeft: false });
    expect(sideOf(row, viewer("m", "ob", "ob"))?.side).toBe("buyer");
    // Another workspace, or the personal one: not shown there.
    expect(sideOf(row, viewer("m", "another", "another", "os"))).toBeNull();
    expect(sideOf(row, viewer("s", null, "os"))).toBeNull();
    expect(sideOf(row, viewer("b", "another", "another", "ob"))).toBeNull();
  });
  it("who left the company: the seller sees nothing, the buyer reads and does not act", () => {
    expect(sideOf(row, viewer("s", null))).toBeNull();
    expect(sideOf(row, viewer("b", null))).toEqual({ side: "buyer", viaOrganization: true, mayAct: false, counterpartLeft: false });
  });
  it("one side per person, the same as the database: who manages both is the seller", () => {
    expect(sideOf(row, viewer("m", "os", "os", "ob"))?.side).toBe("seller");
    expect(sideOf(row, viewer("m", "ob", "os", "ob"))).toBeNull();
    expect(sideOf(row, viewer("b", "ob", "os", "ob"))?.side).toBe("buyer");
  });
  it("an erased counterpart is nobody to talk to", () => {
    expect(sideOf({ ...personal, buyer_id: "00000000-0000-4000-a000-00000000e5a0" }, viewer("s", null))?.counterpartLeft).toBe(true);
    // An organization is still there: somebody else of it answers.
    expect(sideOf({ ...row, buyer_organization_id: null, buyer_id: "x", seller_id: "00000000-0000-4000-a000-00000000e5a0" }, viewer("x", null))?.counterpartLeft).toBe(false);
  });
  it("the thread opens for live or done purchases only", () => {
    expect(PURCHASE_STATUSES.filter(canOpenPurchaseConversation)).toEqual(["requested", "accepted", "fulfilled"]);
  });
});

describe("who stays in a rented place (mirrors set_listing_rental_person_v1)", () => {
  it("uses only a fresh list and never infers removal from a capped read", () => {
    const person = { workerId: "a", name: null, startsOn: TODAY, endsOn: "2026-10-24" };
    const before = [person];
    const check = { workerId: "a", before };
    expect(rentalResidentAfterRead([], { ...check, before: null })).toBeUndefined();
    expect(rentalResidentAfterRead(before, check)).toBeUndefined();
    expect(rentalResidentAfterRead([], check)).toBeNull();
    const others = Array.from({ length: 1_000 }, (_, i) => ({ ...person, workerId: String(i) }));
    expect(rentalResidentAfterRead(others, check)).toBeUndefined();
    const updated = { ...person, startsOn: "2026-10-22" };
    expect(rentalResidentAfterRead([...others.slice(1), updated], check)).toEqual(updated);
  });

  const en = JSON.parse(readFileSync(join(__dirname, "..", "..", "messages", "en.json"), "utf8")).listingPurchases;
  it("every answer has its words", () => {
    for (const r of [...RENTAL_PERSON_RESULTS.filter((x) => x !== "ok"), "error"] as const) {
      const key = rentalPersonMessageKey(r as Parameters<typeof rentalPersonMessageKey>[0]);
      const words = key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], en);
      expect(typeof words, key).toBe("string");
    }
  });
  it("only the renting organization, for a place, while the rental runs", () => {
    const row = {
      side: "buyer",
      mayAct: true,
      viaOrganization: true,
      fulfilmentMethod: null,
      status: "accepted",
      rental: { running: true },
    } as unknown as Parameters<typeof canNameRentalPeople>[0];
    expect(canNameRentalPeople(row)).toBe(true);
    const no: Partial<Record<keyof typeof row, unknown>>[] = [
      { side: "seller" },
      { mayAct: false },
      { viaOrganization: false },
      { fulfilmentMethod: "pickup" },
      { status: "requested" },
      { rental: null },
      { rental: { running: false } },
    ];
    for (const over of no) expect(canNameRentalPeople({ ...row, ...over } as typeof row), JSON.stringify(over)).toBe(false);
  });
});
