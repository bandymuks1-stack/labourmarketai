"use server";

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";

import { refuseStaleWorkspace } from "@/lib/company/stale-workspace";
import { isUuid } from "@/lib/organization-evidence/evidence-media-model";
import { createClient } from "@/lib/supabase/server";
import { readProjectRentalPurchase, type ProjectRentalScope } from "@/lib/marketplace/listing-purchases-read";
import { utcTodayKey } from "@/lib/time/display";
import { addCalendarDays } from "@/lib/time/local-day";
import {
  PURCHASE_LIMITS,
  RENTAL_PERSON_RESULTS,
  isPurchaseAction,
  isTransitionResult,
  requestRefusalFrom,
  validatePurchaseInput,
  validateRentalInput,
  type ListingPurchaseInput,
  type ListingPurchaseMutateResult,
  type ListingRentalInput,
  type PurchaseAction,
  type RentalPersonResult,
} from "@/lib/marketplace/listing-purchase-model";

/**
 * Listing purchases, the writes: a buyer asks to buy a listed good, the seller
 * answers, both mark the handover (registry 6.13, delivery fields 6.14). ONLY
 * through request_listing_purchase_v1, request_listing_rental_v1 (registry 6.25)
 * and transition_listing_purchase_v1; the
 * organization a buyer asks for comes from the screen, and the function checks
 * it. The reads are in listing-purchases-read.ts.
 */

const LISTINGS_PATH = "/[locale]/dashboard/listings";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

function clean(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

/** The buyer's door: ask to buy from an active goods listing. */
export async function requestListingPurchaseAction(
  input: ListingPurchaseInput,
): Promise<ListingPurchaseMutateResult> {
  await refuseStaleWorkspace(input.buyerOrganizationId);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  // The buyer's day may still be the server's yesterday; the function allows the same one day.
  const valid = validatePurchaseInput(input, { today: addCalendarDays(utcTodayKey(), -1) });
  if (!valid.ok) return { kind: "invalid", field: valid.field };

  const delivery = input.fulfilmentMethod === "delivery";
  const { error } = await asAny(supabase).rpc("request_listing_purchase_v1", {
    p_listing_id: input.listingId,
    p_quantity: input.quantity,
    p_fulfilment_method: input.fulfilmentMethod,
    p_note: clean(input.note, PURCHASE_LIMITS.note),
    p_delivery_location_label: delivery ? clean(input.deliveryLocationLabel, PURCHASE_LIMITS.deliveryLabel) : null,
    p_delivery_country: delivery ? clean(input.deliveryCountry, 2) : null,
    p_requested_date: clean(input.requestedDate, 10),
    p_buyer_organization_id: input.buyerOrganizationId || null,
  });
  if (error) {
    const reason = requestRefusalFrom(error);
    if (reason) return { kind: "refused", reason };
    console.error("[listing-purchases] request failed:", error.code ?? "unknown");
    return { kind: "error" };
  }
  revalidatePath(LISTINGS_PATH, "page");
  return { kind: "ok" };
}

/** The renter's door: ask for places, premises or a machine from a day to a day. */
export async function requestListingRentalAction(input: ListingRentalInput): Promise<ListingPurchaseMutateResult> {
  await refuseStaleWorkspace(input.buyerOrganizationId);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  const valid = validateRentalInput(input, { today: addCalendarDays(utcTodayKey(), -1), property: null });
  if (!valid.ok) return { kind: "invalid", field: valid.field };

  const delivery = input.fulfilmentMethod === "delivery";
  const { error } = await asAny(supabase).rpc("request_listing_rental_v1", {
    p_listing_id: input.listingId,
    p_quantity: input.quantity,
    p_starts_on: input.startsOn,
    p_ends_on: input.endsOn,
    p_fulfilment_method: input.fulfilmentMethod,
    p_note: clean(input.note, PURCHASE_LIMITS.note),
    p_delivery_location_label: delivery ? clean(input.deliveryLocationLabel, PURCHASE_LIMITS.deliveryLabel) : null,
    p_delivery_country: delivery ? clean(input.deliveryCountry, 2) : null,
    p_buyer_organization_id: input.buyerOrganizationId || null,
    p_project_id: input.projectId || null,
  });
  if (error) {
    const reason = requestRefusalFrom(error);
    if (reason) return { kind: "refused", reason };
    console.error("[listing-purchases] rental request failed:", error.code ?? "unknown");
    return { kind: "error" };
  }
  revalidatePath(LISTINGS_PATH, "page");
  return { kind: "ok" };
}

/** The renting organization names one of its people for the place, changes their
 *  days, or takes them off (`days: null`). The function checks everything. */
export async function setListingRentalPersonAction(
  rentalId: string,
  workerId: string,
  days: { startsOn: string; endsOn: string } | null,
  scope?: ProjectRentalScope | { organizationId: string | null },
): Promise<RentalPersonResult | "error"> {
  const organizationId = scope?.organizationId;
  if (!scope || !isUuid(organizationId)) return "not_found";
  if ("projectId" in scope) {
    if (!isUuid(scope.projectId) || !(await readProjectRentalPurchase(scope, rentalId))) return "not_found";
  } else {
    await refuseStaleWorkspace(organizationId);
  }

  const supabase = await createClient();
  if (!("projectId" in scope)) {
    // A person may govern both sides of a workspace switch. Bind the actual
    // housing rental to its displayed buyer before changing any resident.
    try {
      const { data: target, error } = await asAny(supabase).from("listing_purchases")
        .select("starts_on, fulfilment_method")
        .eq("id", rentalId)
        .eq("buyer_organization_id", organizationId)
        .maybeSingle();
      if (error) return "error";
      if (!target?.starts_on || target.fulfilment_method !== null) return "not_found";
    } catch {
      return "error";
    }
  }

  const { data, error } = await asAny(supabase).rpc("set_listing_rental_person_v1", {
    p_rental_id: rentalId,
    p_worker_id: workerId,
    p_starts_on: days ? days.startsOn : null,
    p_ends_on: days ? days.endsOn : null,
  });
  const answer = RENTAL_PERSON_RESULTS.find((r) => r === data);
  if (error || !answer) {
    console.error("[listing-purchases] naming a person failed:", error?.code ?? "unknown answer");
    return "error";
  }
  revalidatePath(LISTINGS_PATH, "page");
  return answer;
}

/** Accept or decline (seller), mark the handover, cancel, or end a rental early. */
export async function transitionListingPurchaseAction(
  id: string,
  action: PurchaseAction,
  notes?: { note?: string | null; carrierNote?: string | null },
  expectedWorkspaceId?: string | null,
): Promise<ListingPurchaseMutateResult> {
  await refuseStaleWorkspace(expectedWorkspaceId);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };
  if (!isPurchaseAction(action)) return { kind: "refused", reason: "bad_action" };

  const { data, error } = await asAny(supabase).rpc("transition_listing_purchase_v1", {
    p_id: id,
    p_action: action,
    p_note: clean(notes?.note, PURCHASE_LIMITS.note),
    p_carrier_note: clean(notes?.carrierNote, PURCHASE_LIMITS.carrierNote),
  });
  if (error || !isTransitionResult(data)) {
    console.error("[listing-purchases] transition failed:", error?.code ?? "unknown answer");
    return { kind: "error" };
  }
  revalidatePath(LISTINGS_PATH, "page");
  return data === "ok" ? { kind: "ok" } : { kind: "refused", reason: data };
}
