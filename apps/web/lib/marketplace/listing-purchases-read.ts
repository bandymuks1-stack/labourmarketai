import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getActiveOrganizationContext, governedActiveOrganizationId } from "@/lib/company/active-organization";
import {
  isFulfilmentMethod,
  isPurchasableListing,
  isPurchaseStatus,
  sideOf,
  type ListingPurchaseListResult,
  type ListingPurchaseRow,
} from "@/lib/marketplace/listing-purchase-model";
import type { MarketplaceDiscoveryRow } from "@/lib/marketplace/listings-model";

/**
 * Listing purchases, the reads (registry 6.13), through the caller's own RLS.
 * The writes are the two actions in listing-purchases.ts.
 */

const COLS =
  "id, listing_id, seller_id, seller_organization_id, buyer_id, buyer_organization_id, listing_title, unit, price_amount, currency, price_text, quantity, buyer_note, fulfilment_method, delivery_location_label, delivery_country, requested_date, carrier_note, status, seller_note, seller_handed_over_at, buyer_handed_over_at, cancelled_by, created_at";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** The caller's purchases, and those of the organization they act for now, newest change first. */
export async function listMyListingPurchases(): Promise<ListingPurchaseListResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  const orgId = governedActiveOrganizationId(await getActiveOrganizationContext());
  const mine = [`buyer_id.eq.${user.id}`, `seller_id.eq.${user.id}`];
  if (orgId) mine.push(`buyer_organization_id.eq.${orgId}`, `seller_organization_id.eq.${orgId}`);

  const { data, error } = await asAny(supabase)
    .from("listing_purchases")
    .select(COLS)
    .or(mine.join(","))
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("[listing-purchases] read failed:", error.code ?? "unknown");
    return { kind: "unavailable" };
  }

  const buying: ListingPurchaseRow[] = [];
  const selling: ListingPurchaseRow[] = [];
  for (const r of (data ?? []) as Array<Record<string, unknown>>) {
    const who = sideOf(
      {
        buyer_id: String(r.buyer_id),
        seller_id: String(r.seller_id),
        buyer_organization_id: text(r.buyer_organization_id),
        seller_organization_id: text(r.seller_organization_id),
      },
      user.id,
      orgId,
    );
    if (!who || !isPurchaseStatus(r.status) || !isFulfilmentMethod(r.fulfilment_method)) continue;
    const sellerMarked = r.seller_handed_over_at != null;
    const buyerMarked = r.buyer_handed_over_at != null;
    const row: ListingPurchaseRow = {
      id: String(r.id),
      listingId: text(r.listing_id),
      side: who.side,
      viaOrganization: who.viaOrganization,
      counterpartLeft: who.counterpartId === null,
      listingTitle: String(r.listing_title ?? ""),
      unit: text(r.unit),
      priceAmount: num(r.price_amount),
      currency: text(r.currency),
      priceText: text(r.price_text),
      quantity: num(r.quantity) ?? 0,
      buyerNote: text(r.buyer_note),
      fulfilmentMethod: r.fulfilment_method,
      deliveryLocationLabel: text(r.delivery_location_label),
      deliveryCountry: text(r.delivery_country),
      requestedDate: text(r.requested_date),
      carrierNote: text(r.carrier_note),
      status: r.status,
      handedOverByMe: who.side === "seller" ? sellerMarked : buyerMarked,
      handedOverByOther: who.side === "seller" ? buyerMarked : sellerMarked,
      sellerNote: text(r.seller_note),
      cancelledBy: r.cancelled_by === "buyer" || r.cancelled_by === "seller" ? r.cancelled_by : null,
      createdAt: String(r.created_at),
    };
    (who.side === "buyer" ? buying : selling).push(row);
  }
  return { kind: "ok", buying, selling };
}

/**
 * Mark the goods SALES the caller may ask to buy (registry 6.13): not their
 * own, nor one of the organization they act for. The index drops the listing
 * kind (sale and rental are both `offer`), so it is read back for the
 * candidate rows only. A failed read marks nothing purchasable; the enquiry
 * still works.
 */
export async function attachPurchasable(
  supabase: SupabaseClient,
  rows: MarketplaceDiscoveryRow[],
): Promise<void> {
  const myOrganizationId = governedActiveOrganizationId(await getActiveOrganizationContext());
  const candidates = rows.filter(
    (r) =>
      r.sourceTable === "marketplace_listings" &&
      r.direction === "offer" &&
      !r.isMine &&
      !(myOrganizationId && r.organizationId === myOrganizationId) &&
      isPurchasableListing({ listingKind: "sale", subject: r.subject }),
  );
  if (candidates.length === 0) return;
  const { data, error } = await asAny(supabase)
    .from("marketplace_listings")
    .select("id, listing_kind")
    .in(
      "id",
      candidates.map((r) => r.id),
    );
  if (error) return;
  const sale = new Set(
    ((data ?? []) as { id: string; listing_kind: string }[])
      .filter((r) => r.listing_kind === "sale")
      .map((r) => r.id),
  );
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].sourceTable === "marketplace_listings" && sale.has(rows[i].id)) {
      rows[i] = { ...rows[i], purchasable: true };
    }
  }
}
