/**
 * Listing purchases: the PURE model of the goods purchase (registry 6.13) with
 * its delivery fields (6.14).
 *
 * The product word is a PURCHASE REQUEST on a goods listing (service request
 * for services, purchase request for goods; the other word stays out of in-app
 * copy, lib/guards/concept-naming-drift.test.ts).
 *
 * A row with a period is a RENTAL request (registry 6.25: housing, premises,
 * equipment; migration 20261225080000_listing_rentals_v1): the same record, the
 * same steps, plus the days and an optional project.
 *
 * It mirrors migration 20261223173000_listing_purchases_v1: statuses, who may
 * do what, which listings are purchasable, the input bounds. The database stays
 * the authority: request_listing_purchase_v1 and transition_listing_purchase_v1
 * check every rule again. No money moves through the platform.
 *
 * Pure: no IO, importable by client and server.
 */

import { domainOfSubject } from "@/lib/marketplace/market-model";
import { isValidIsoDate } from "@/lib/journal/work-date";
import { LAST_DATE } from "@/lib/time/last-date";

export const PURCHASE_STATUSES = [
  "requested",
  "accepted",
  "fulfilled",
  "declined",
  "cancelled",
] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];
export const OPEN_PURCHASE_STATUSES: readonly PurchaseStatus[] = ["requested", "accepted"];

export const PURCHASE_ACTIONS = ["accept", "decline", "handed_over", "cancel", "end_rental"] as const;
export type PurchaseAction = (typeof PURCHASE_ACTIONS)[number];

export type PurchaseSide = "buyer" | "seller";

export const FULFILMENT_METHODS = ["pickup", "delivery"] as const;
export type FulfilmentMethod = (typeof FULFILMENT_METHODS)[number];

export function isPurchaseStatus(v: unknown): v is PurchaseStatus {
  return typeof v === "string" && (PURCHASE_STATUSES as readonly string[]).includes(v);
}

export function isPurchaseAction(v: unknown): v is PurchaseAction {
  return typeof v === "string" && (PURCHASE_ACTIONS as readonly string[]).includes(v);
}

export function isFulfilmentMethod(v: unknown): v is FulfilmentMethod {
  return typeof v === "string" && (FULFILMENT_METHODS as readonly string[]).includes(v);
}

/**
 * The buttons one side has now, mirroring transition_listing_purchase_v1:
 *   requested: the seller accepts or declines, the buyer cancels;
 *   accepted:  each side marks the handover once (the second mark closes the
 *              purchase) or cancels, until it has marked it.
 *   fulfilled: a rental that still runs may be ended before its last day.
 * A closed purchase has none, and neither has a buyer who left the
 * organization they asked for.
 */
export function availablePurchaseActions(row: {
  status: PurchaseStatus;
  side: PurchaseSide;
  handedOverByMe: boolean;
  mayAct: boolean;
  rental?: ListingRental | null;
}): PurchaseAction[] {
  if (!row.mayAct) return [];
  if (row.status === "requested") return row.side === "seller" ? ["accept", "decline"] : ["cancel"];
  if (row.status === "accepted" && !row.handedOverByMe) return ["handed_over", "cancel"];
  if (row.status === "fulfilled" && row.rental?.running) return ["end_rental"];
  return [];
}

/** Notes a seller may send with this specific transition. Used for both the
 * visible inputs and the payload, so a draft cannot travel with another step. */
export function sellerNoteFields(
  row: Pick<ListingPurchaseRow, "side" | "fulfilmentMethod" | "carrierNote">,
  action: PurchaseAction,
) {
  const answer = row.side === "seller" && (action === "accept" || action === "decline");
  const carrier = row.side === "seller" && row.fulfilmentMethod === "delivery" && row.carrierNote === null
    && (answer || action === "handed_over");
  return { answer, carrier };
}

/** One of the renting organization's people in the rented place. */
export interface RentalPerson {
  readonly workerId: string;
  /** Null when the caller may not read the name. */
  readonly name: string | null;
  readonly startsOn: string;
  readonly endsOn: string;
}

/** A lost reply says nothing about the write. Only compare with a freshly
 *  loaded list, regardless of the visible day. At the PostgREST max_rows
 *  boundary a missing worker may be outside the returned part. */
export function rentalResidentAfterRead(
  people: readonly RentalPerson[],
  check: { workerId: string; before: readonly RentalPerson[] | null },
): RentalPerson | null | undefined {
  if (!check.before || check.before === people) return undefined;
  const person = people.find(p => p.workerId === check.workerId);
  return person ?? (people.length < 1_000 ? null : undefined);
}

/** The rental part of a row; null for a purchase. */
export interface ListingRental {
  readonly startsOn: string;
  /** The day of leaving, or of giving the thing back. */
  readonly endsOn: string;
  readonly endedOn: string | null;
  readonly endedBy: PurchaseSide | null;
  /** The renter's own project, when this side may read it. */
  readonly projectTitle: string | null;
  /** The agreed last day is still ahead and nobody recorded an earlier end. */
  readonly running: boolean;
  /** Who stays in the place: read by the renting organization only, empty for the owner. */
  readonly people: readonly RentalPerson[];
}

/** Only change dates from assignments the renter already sees. A long booking
 * costs at most two entries per person, regardless of its duration. */
export function rentalChangeDays(rental: ListingRental) {
  const end = rental.endedOn ?? rental.endsOn;
  const dates = new Map<string, { arrivals: number; departures: number }>();
  function count(date: string, kind: "arrivals" | "departures") {
    if (!isValidIsoDate(date) || date < rental.startsOn || date > end) return;
    const totals = dates.get(date) ?? { arrivals: 0, departures: 0 };
    totals[kind]++;
    dates.set(date, totals);
  }
  for (const person of rental.people) {
    count(person.startsOn, "arrivals");
    count(person.endsOn, "departures");
  }
  return Array.from(dates, ([date, totals]) => ({ date, ...totals })).sort((a, b) => a.date.localeCompare(b.date));
}

/** A checkout is visible on the roster that day but never occupies another
 * night. These are only the assigned people this viewer already sees. */
export function rentalPeopleOnDay(rental: ListingRental, day: string) {
  const end = rental.endedOn ?? rental.endsOn;
  if (!isValidIsoDate(day) || day < rental.startsOn || day > end || !rental.people.length) return null;
  const overnight: RentalPerson[] = [];
  const departures: RentalPerson[] = [];
  for (const person of rental.people) {
    if (person.startsOn > day) continue;
    if (person.endsOn === day) departures.push(person);
    else if (person.endsOn > day) overnight.push(person);
  }
  return { overnight, departures };
}

/** Mirrors set_listing_rental_person_v1: the renting ORGANIZATION names its
 *  people for a place it has, until the last day. */
export type RentalAssignmentRow = Pick<ListingPurchaseRow,
  "id" | "listingTitle" | "quantity" | "unit" | "side" | "viaOrganization" | "mayAct" | "fulfilmentMethod" | "rental" | "status">;

export function canNameRentalPeople(row: RentalAssignmentRow): boolean {
  return (
    row.side === "buyer" &&
    row.mayAct &&
    row.viaOrganization &&
    row.fulfilmentMethod === null &&
    row.rental?.running === true &&
    (row.status === "accepted" || row.status === "fulfilled")
  );
}

/** The words set_listing_rental_person_v1 answers with (never raised). */
export const RENTAL_PERSON_RESULTS = [
  "ok",
  "not_found",
  "invalid_transition",
  "invalid_days",
  "person_not_in_organization",
] as const;
export type RentalPersonResult = (typeof RENTAL_PERSON_RESULTS)[number];

/** The words of a refusal under `listingPurchases`. */
export function rentalPersonMessageKey(answer: Exclude<RentalPersonResult, "ok"> | "error"): string {
  if (answer === "error") return "errorGeneric";
  if (answer === "not_found" || answer === "invalid_transition") return `transitionRefused.${answer}`;
  return `rental.${answer === "invalid_days" ? "invalidDays" : "personNotInOrganization"}`;
}

/** Work-resource subjects that are movable goods (property is not a goods purchase). */
const PURCHASABLE_WORK_RESOURCES = [
  "vehicle",
  "tools",
  "equipment",
  "machinery",
  "safety_equipment",
] as const;

/**
 * Mirrors the request RPC: a SALE of goods, or of a movable work resource.
 * Rentals and wanted listings, property (accommodation / premises), personal
 * and project-work listings are not goods purchases.
 */
export function isPurchasableListing(input: {
  listingKind: string | null | undefined;
  subject: string | null | undefined;
}): boolean {
  if (input.listingKind !== "sale") return false;
  const domain = domainOfSubject(input.subject);
  if (domain === "goods") return true;
  if (domain === "work_resource") {
    return (PURCHASABLE_WORK_RESOURCES as readonly string[]).includes(input.subject ?? "");
  }
  return false;
}

/** Property is rented by the night and is where it is: no pickup or delivery. */
export function isPropertySubject(subject: string | null | undefined): boolean {
  return subject === "accommodation" || subject === "premises";
}

/** Mirrors request_listing_rental_v1: a RENTAL of a work resource (housing and
 *  premises included) or of goods. */
export function isRentableListing(input: {
  listingKind: string | null | undefined;
  subject: string | null | undefined;
}): boolean {
  const domain = domainOfSubject(input.subject);
  return input.listingKind === "rental" && (domain === "goods" || domain === "work_resource");
}

/** The conversation opens while the purchase is live or done, never for a
 *  declined or cancelled one (grant `allowed_listing_purchase`). */
export function canOpenPurchaseConversation(status: PurchaseStatus): boolean {
  return status === "requested" || status === "accepted" || status === "fulfilled";
}

export const PURCHASE_LIMITS = {
  note: 2000,
  deliveryLabel: 200,
  carrierNote: 500,
  maxQuantity: 100_000_000_000,
} as const;

export interface ListingPurchaseInput {
  listingId: string;
  quantity: number;
  fulfilmentMethod: FulfilmentMethod;
  note?: string | null;
  deliveryLocationLabel?: string | null;
  deliveryCountry?: string | null;
  /** YYYY-MM-DD, optional. */
  requestedDate?: string | null;
  /** Buy as the governed active organization (the RPC re-checks manages_organization). */
  buyerOrganizationId?: string | null;
}

export interface ListingRentalInput extends Omit<ListingPurchaseInput, "fulfilmentMethod" | "requestedDate"> {
  /** YYYY-MM-DD: the first day, and the day of leaving or giving back. */
  startsOn: string;
  endsOn: string;
  /** Null for property. */
  fulfilmentMethod: FulfilmentMethod | null;
  /** A project of the organization the request is made for. */
  projectId?: string | null;
}

export type PurchaseInputField =
  | "listingId"
  | "quantity"
  | "fulfilmentMethod"
  | "deliveryLocationLabel"
  | "deliveryCountry"
  | "requestedDate"
  | "rentalPeriod";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Client + server pre-check, mirroring the RPC bounds. `today` is YYYY-MM-DD. */
export function validatePurchaseInput(
  input: ListingPurchaseInput,
  opts: { stock?: number | null; today: string },
): { ok: true } | { ok: false; field: PurchaseInputField } {
  if (!UUID_RE.test(input.listingId ?? "")) return { ok: false, field: "listingId" };
  const q = input.quantity;
  if (typeof q !== "number" || !Number.isFinite(q) || q <= 0 || q >= PURCHASE_LIMITS.maxQuantity) {
    return { ok: false, field: "quantity" };
  }
  if (opts.stock != null && q > opts.stock) return { ok: false, field: "quantity" };
  if (!isFulfilmentMethod(input.fulfilmentMethod)) return { ok: false, field: "fulfilmentMethod" };
  if (input.fulfilmentMethod === "delivery" && !(input.deliveryLocationLabel ?? "").trim()) {
    return { ok: false, field: "deliveryLocationLabel" };
  }
  const country = (input.deliveryCountry ?? "").trim();
  if (country && !/^[A-Za-z]{2}$/.test(country)) return { ok: false, field: "deliveryCountry" };
  const date = (input.requestedDate ?? "").trim();
  if (date) {
    if (!isValidIsoDate(date)) return { ok: false, field: "requestedDate" };
    if (date < opts.today || date > LAST_DATE) return { ok: false, field: "requestedDate" };
  }
  return { ok: true };
}

/** The rental request: its days, and the rules it shares with a purchase. The
 *  server does not know the subject, so `property` is null there and the
 *  database decides. */
export function validateRentalInput(
  input: ListingRentalInput,
  opts: { stock?: number | null; today: string; property: boolean | null },
): { ok: true } | { ok: false; field: PurchaseInputField } {
  const shared = validatePurchaseInput(
    {
      ...input,
      requestedDate: null,
      fulfilmentMethod: input.fulfilmentMethod ?? (opts.property === false ? ("" as FulfilmentMethod) : "pickup"),
    },
    opts,
  );
  if (!shared.ok) return shared;
  const { startsOn, endsOn } = input;
  if (!isValidIsoDate(startsOn) || !isValidIsoDate(endsOn) || startsOn < opts.today || endsOn > LAST_DATE) {
    return { ok: false, field: "rentalPeriod" };
  }
  if (endsOn < startsOn || (opts.property && endsOn === startsOn)) return { ok: false, field: "rentalPeriod" };
  return { ok: true };
}

/** Reason tokens the request RPC raises, mapped to copy keys (closed set). */
export const REQUEST_REFUSALS = [
  "listing_not_active",
  "listing_not_purchasable",
  "cannot_purchase_own_listing",
  "not_authorized_for_organization",
  "invalid_quantity",
  "quantity_exceeds_listing",
  "invalid_fulfilment_method",
  "delivery_place_required",
  "invalid_country",
  "invalid_requested_date",
  "too_many_requests",
  "already_requested",
] as const;
/** The ones request_listing_rental_v1 raises beyond the shared ones. */
export const RENTAL_REFUSALS = [
  "listing_not_rentable",
  "cannot_rent_own_listing",
  "project_not_of_organization",
  "invalid_rental_period",
  "period_not_available",
] as const;
export type RequestRefusal = (typeof REQUEST_REFUSALS)[number] | (typeof RENTAL_REFUSALS)[number];

/** Map a database error to a refusal token; unknown → null (generic error copy). */
export function requestRefusalFrom(error: { message?: string; code?: string } | null): RequestRefusal | null {
  if (!error) return null;
  if (error.code === "23505") return "already_requested";
  const m = (error.message ?? "").trim();
  return ([...REQUEST_REFUSALS, ...RENTAL_REFUSALS] as readonly string[]).includes(m) ? (m as RequestRefusal) : null;
}

/** The words of a refusal under `listingPurchases`: an input refusal reads as
 *  the field's own message; null = the generic one. */
const INPUT_REFUSAL_FIELD: Partial<Record<RequestRefusal, PurchaseInputField>> = {
  invalid_quantity: "quantity",
  quantity_exceeds_listing: "quantity",
  invalid_fulfilment_method: "fulfilmentMethod",
  delivery_place_required: "deliveryLocationLabel",
  invalid_requested_date: "requestedDate",
  invalid_rental_period: "rentalPeriod",
};
const NAMED_FIELDS = new Set<PurchaseInputField>([
  "quantity",
  "fulfilmentMethod",
  "deliveryLocationLabel",
  "requestedDate",
  "rentalPeriod",
]);
const GENERIC_REFUSALS = new Set<string>([
  "invalid_country",
  "project_not_of_organization",
  "bad_action",
  "not_seller",
]);

export function purchaseMessageKey(res: Exclude<ListingPurchaseMutateResult, { kind: "ok" }>): string {
  if (res.kind === "invalid") return NAMED_FIELDS.has(res.field) ? `errors.${res.field}` : "errorGeneric";
  if (res.kind !== "refused" || GENERIC_REFUSALS.has(res.reason)) return "errorGeneric";
  if (isTransitionResult(res.reason)) return `transitionRefused.${res.reason}`;
  const field = INPUT_REFUSAL_FIELD[res.reason as RequestRefusal];
  return field ? `errors.${field}` : `refusals.${res.reason}`;
}

/** Tokens the transition RPC returns (never raised). */
export const TRANSITION_RESULTS = [
  "ok",
  "not_found",
  "not_seller",
  "bad_action",
  "invalid_transition",
  "already_handed_over",
  "other_party_left",
  "period_not_available",
] as const;
export type TransitionResult = (typeof TRANSITION_RESULTS)[number];

export function isTransitionResult(v: unknown): v is TransitionResult {
  return typeof v === "string" && (TRANSITION_RESULTS as readonly string[]).includes(v);
}

/** One purchase as a party sees it. Never carries the counterpart's profile id. */
export interface ListingPurchaseRow {
  readonly id: string;
  /** Null when the listing was deleted afterwards (the purchase stays). */
  readonly listingId: string | null;
  readonly side: PurchaseSide;
  /** The caller's side is an organization. */
  readonly viaOrganization: boolean;
  /** Its name, when it is the organization the caller works for now. */
  readonly organizationName: string | null;
  /** Organization this actionable side was rendered for. */
  readonly actingOrganizationId: string | null;
  /** False for a buyer who left the organization they asked for: they read
   *  their own past purchase and act no more for it. */
  readonly mayAct: boolean;
  /** The other side is a person whose account is gone: no conversation can open. */
  readonly counterpartLeft: boolean;
  readonly listingTitle: string;
  readonly unit: string | null;
  readonly priceAmount: number | null;
  readonly currency: string | null;
  readonly priceText: string | null;
  readonly quantity: number;
  readonly buyerNote: string | null;
  /** Null for rented property only. */
  readonly fulfilmentMethod: FulfilmentMethod | null;
  readonly rental: ListingRental | null;
  readonly deliveryLocationLabel: string | null;
  readonly deliveryCountry: string | null;
  readonly requestedDate: string | null;
  readonly carrierNote: string | null;
  readonly status: PurchaseStatus;
  readonly handedOverByMe: boolean;
  readonly handedOverByOther: boolean;
  readonly sellerNote: string | null;
  readonly cancelledBy: PurchaseSide | null;
  readonly createdAt: string;
}

/** `unavailable` = the purchases could not be read, whatever the reason: the
 *  page offers no purchase door, and never says there are none (SEP-7). */
export type ListingPurchaseListResult =
  | { kind: "ok"; buying: ListingPurchaseRow[]; selling: ListingPurchaseRow[] }
  | { kind: "unavailable" }
  | { kind: "not-authed" };

export type ListingPurchaseMutateResult =
  | { kind: "ok" }
  | { kind: "invalid"; field: PurchaseInputField }
  | { kind: "refused"; reason: RequestRefusal | Exclude<TransitionResult, "ok"> }
  | { kind: "not-authed" }
  | { kind: "error" };

/** The one person an erased account is replaced by (privacy_erasure_sentinel_profile_id). */
const ERASED_PERSON_ID = "00000000-0000-4000-a000-00000000e5a0";

/** The caller, and the organizations they manage NOW (never one they left). */
export interface PurchaseViewer {
  readonly userId: string;
  /** The organization they work for now, when they manage it. */
  readonly activeOrganizationId: string | null;
  readonly managedOrganizationIds: ReadonlySet<string>;
}

/** The people and organizations of one purchase, as stored. */
export interface PurchaseParties {
  readonly buyer_id: string;
  readonly seller_id: string;
  readonly buyer_organization_id: string | null;
  readonly seller_organization_id: string | null;
}

/**
 * Which side the caller is on, by the rule of transition_listing_purchase_v1:
 * themselves first, then an organization they manage; a side that is an
 * organization belongs only to who manages it now. A purchase of an
 * organization shows in that organization's workspace alone (decision 0024),
 * so nobody answers in the wrong company's name. A buyer who left it keeps
 * reading what they asked for (`mayAct: false`); a seller does not, the
 * address and the note are the buyer's.
 */
export function sideOf(
  row: PurchaseParties,
  viewer: PurchaseViewer,
): { side: PurchaseSide; viaOrganization: boolean; mayAct: boolean; counterpartLeft: boolean } | null {
  const manages = (org: string | null) => org !== null && viewer.managedOrganizationIds.has(org);
  const sells = manages(row.seller_organization_id);
  const buys = manages(row.buyer_organization_id);
  const side: PurchaseSide | null =
    row.seller_id === viewer.userId && (row.seller_organization_id === null || sells)
      ? "seller"
      : row.buyer_id === viewer.userId && (row.buyer_organization_id === null || buys)
        ? "buyer"
        : sells
          ? "seller"
          : buys
            ? "buyer"
            : null;
  if (side === null) {
    return row.buyer_id === viewer.userId
      ? { side: "buyer", viaOrganization: true, mayAct: false, counterpartLeft: false }
      : null;
  }
  const organizationId = side === "seller" ? row.seller_organization_id : row.buyer_organization_id;
  if (organizationId !== null && organizationId !== viewer.activeOrganizationId) return null;
  // An organization stays after the person on its side is gone.
  const [other, otherOrganization] =
    side === "seller"
      ? [row.buyer_id, row.buyer_organization_id]
      : [row.seller_id, row.seller_organization_id];
  return {
    side,
    viaOrganization: organizationId !== null,
    mayAct: true,
    counterpartLeft: otherOrganization === null && other === ERASED_PERSON_ID,
  };
}

/** What waits on this person: a request to answer, or a handover to mark. A
 *  declined or cancelled purchase waits on nobody: nothing records that it was
 *  seen, so counting it would leave a number in the bell that no step clears. */
export function purchaseWaitsFor(row: {
  status: PurchaseStatus;
  side: PurchaseSide;
  handedOverByMe: boolean;
  handedOverByOther: boolean;
  mayAct: boolean;
}): "answer" | "handover" | null {
  if (!row.mayAct) return null;
  if (row.status === "requested") return row.side === "seller" ? "answer" : null;
  if (row.status !== "accepted" || row.handedOverByMe) return null;
  // The seller has just accepted: they are asked once the buyer marked it.
  return row.side === "buyer" || row.handedOverByOther ? "handover" : null;
}

/** The order of a list that shows its first rows and folds the rest: a request
 *  to answer, a handover to mark, the other open ones (a running rental is one),
 *  the closed ones. The
 *  rows arrive newest change first and keep that order within a group. */
export function orderPurchases(rows: readonly ListingPurchaseRow[]): ListingPurchaseRow[] {
  const rank = (r: ListingPurchaseRow) => {
    const waits = purchaseWaitsFor(r);
    if (waits) return waits === "answer" ? 0 : 1;
    return r.status === "requested" || r.status === "accepted" || r.rental?.running ? 2 : 3;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b));
}
