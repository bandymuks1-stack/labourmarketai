/**
 * Listing purchases: the PURE model of the goods purchase (registry 6.13) with
 * its delivery fields (6.14).
 *
 * The product word is a PURCHASE REQUEST on a goods listing (service request
 * for services, purchase request for goods; the other word stays out of in-app
 * copy, lib/guards/concept-naming-drift.test.ts).
 *
 * It mirrors migration 20261223173000_listing_purchases_v1: statuses, who may
 * do what, which listings are purchasable, the input bounds. The database stays
 * the authority: request_listing_purchase_v1 and transition_listing_purchase_v1
 * check every rule again. No money moves through the platform.
 *
 * Pure: no IO, importable by client and server.
 */

import { domainOfSubject } from "@/lib/marketplace/market-model";

export const PURCHASE_STATUSES = [
  "requested",
  "accepted",
  "fulfilled",
  "declined",
  "cancelled",
] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

export const PURCHASE_ACTIONS = ["accept", "decline", "handed_over", "cancel"] as const;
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
 * A closed purchase has none.
 */
export function availablePurchaseActions(row: {
  status: PurchaseStatus;
  side: PurchaseSide;
  handedOverByMe: boolean;
}): PurchaseAction[] {
  if (row.status === "requested") return row.side === "seller" ? ["accept", "decline"] : ["cancel"];
  if (row.status === "accepted" && !row.handedOverByMe) return ["handed_over", "cancel"];
  return [];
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

export type PurchaseInputField =
  | "listingId"
  | "quantity"
  | "fulfilmentMethod"
  | "deliveryLocationLabel"
  | "deliveryCountry"
  | "requestedDate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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
    if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) return { ok: false, field: "requestedDate" };
    if (date < opts.today) return { ok: false, field: "requestedDate" };
  }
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
  "requested_date_in_past",
  "already_requested",
] as const;
export type RequestRefusal = (typeof REQUEST_REFUSALS)[number];

/** Map a database error to a refusal token; unknown → null (generic error copy). */
export function requestRefusalFrom(error: { message?: string; code?: string } | null): RequestRefusal | null {
  if (!error) return null;
  if (error.code === "23505") return "already_requested";
  const m = (error.message ?? "").trim();
  return (REQUEST_REFUSALS as readonly string[]).includes(m) ? (m as RequestRefusal) : null;
}

/** The words of a refusal under `listingPurchases`: an input refusal reads as
 *  the field's own message; null = the generic one. */
const INPUT_REFUSAL_FIELD: Partial<Record<RequestRefusal, PurchaseInputField>> = {
  invalid_quantity: "quantity",
  quantity_exceeds_listing: "quantity",
  invalid_fulfilment_method: "fulfilmentMethod",
  delivery_place_required: "deliveryLocationLabel",
  requested_date_in_past: "requestedDate",
};
const NAMED_FIELDS = new Set<PurchaseInputField>(["quantity", "fulfilmentMethod", "deliveryLocationLabel", "requestedDate"]);
const GENERIC_REFUSALS = new Set<string>(["invalid_country", "bad_action", "not_seller"]);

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
  /** The caller's side acts for an organization. */
  readonly viaOrganization: boolean;
  /** The other side's account is gone: no conversation can open. */
  readonly counterpartLeft: boolean;
  readonly listingTitle: string;
  readonly unit: string | null;
  readonly priceAmount: number | null;
  readonly currency: string | null;
  readonly priceText: string | null;
  readonly quantity: number;
  readonly buyerNote: string | null;
  readonly fulfilmentMethod: FulfilmentMethod;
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

/** Which side the caller is on: themselves first, then the organization they
 *  act for now. The other organizations they manage stay out of this workspace
 *  (decision 0024). */
export function sideOf(
  row: { buyer_id: string; seller_id: string; buyer_organization_id: string | null; seller_organization_id: string | null },
  userId: string,
  activeOrganizationId: string | null,
): { side: PurchaseSide; viaOrganization: boolean; counterpartId: string | null } | null {
  const org = activeOrganizationId;
  const side: PurchaseSide | null =
    row.seller_id === userId
      ? "seller"
      : row.buyer_id === userId
        ? "buyer"
        : org && row.seller_organization_id === org
          ? "seller"
          : org && row.buyer_organization_id === org
            ? "buyer"
            : null;
  if (!side) return null;
  const other = side === "seller" ? row.buyer_id : row.seller_id;
  return {
    side,
    viaOrganization: Boolean(side === "seller" ? row.seller_organization_id : row.buyer_organization_id),
    counterpartId: other === ERASED_PERSON_ID ? null : other,
  };
}
