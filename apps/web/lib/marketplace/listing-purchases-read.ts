import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import {
  OPEN_PURCHASE_STATUSES,
  PURCHASE_STATUSES,
  isFulfilmentMethod,
  isPurchasableListing,
  isPurchaseStatus,
  orderPurchases,
  purchaseWaitsFor,
  sideOf,
  type ListingPurchaseListResult,
  type ListingPurchaseRow,
  type PurchaseParties,
  type PurchaseSide,
  type PurchaseStatus,
  type PurchaseViewer,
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

/** The caller, their managed organizations and the one they work for now, off
 *  the one workspace resolution of the request. An organization somebody left
 *  is not in it. A plain member who manages it by an active engagement does
 *  manage it (`engagementManages`), as `manages_organization` answers. */
export async function purchaseViewer(): Promise<
  | (PurchaseViewer & {
      readonly supabase: SupabaseClient;
      readonly activeOrganizationName: string | null;
      /** False when a membership source failed: "not managed" is then unknown. */
      readonly complete: boolean;
    })
  | null
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { workspaces, activeWorkspaceId, membershipsComplete } = await getWorkspaceContext();
  const managed = workspaces.filter(
    (w) =>
      w.kind === "organization" &&
      (w.relationship === "owner" || w.relationship === "manager" || w.engagementManages === true),
  );
  const active = managed.find((w) => w.id === activeWorkspaceId) ?? null;
  return {
    supabase,
    userId: user.id,
    managedOrganizationIds: new Set(managed.map((w) => w.id)),
    activeOrganizationId: active?.id ?? null,
    activeOrganizationName: active?.name || null,
    complete: membershipsComplete !== false,
  };
}

/** The rows the caller may have a side on in this workspace; `sideOf` decides. */
function mine(viewer: PurchaseViewer): string {
  const parts = [`buyer_id.eq.${viewer.userId}`, `seller_id.eq.${viewer.userId}`];
  const org = viewer.activeOrganizationId;
  if (org) parts.push(`buyer_organization_id.eq.${org}`, `seller_organization_id.eq.${org}`);
  return parts.join(",");
}

const parties = (r: Record<string, unknown>): PurchaseParties => ({
  buyer_id: String(r.buyer_id),
  seller_id: String(r.seller_id),
  buyer_organization_id: text(r.buyer_organization_id),
  seller_organization_id: text(r.seller_organization_id),
});

/** Who marked the handover, as this side reads it. */
function handoverMarks(r: Record<string, unknown>, side: PurchaseSide) {
  const seller = r.seller_handed_over_at != null;
  const buyer = r.buyer_handed_over_at != null;
  return side === "seller"
    ? { handedOverByMe: seller, handedOverByOther: buyer }
    : { handedOverByMe: buyer, handedOverByOther: seller };
}

/** The caller's purchases, and those of the organization they work for now:
 *  what waits on them first. Open and closed ones are read apart, so closed
 *  ones never crowd out a waiting request. */
export async function listMyListingPurchases(): Promise<ListingPurchaseListResult> {
  const viewer = await purchaseViewer();
  if (!viewer) return { kind: "not-authed" };
  // Unknown memberships must not read as "you left this organization".
  if (!viewer.complete) return { kind: "unavailable" };

  const read = (statuses: readonly PurchaseStatus[], limit: number) =>
    asAny(viewer.supabase)
      .from("listing_purchases")
      .select(COLS)
      .or(mine(viewer))
      .in("status", statuses)
      .order("updated_at", { ascending: false })
      .limit(limit);
  const [open, closed] = await Promise.all([
    read(OPEN_PURCHASE_STATUSES, 500),
    read(PURCHASE_STATUSES.filter((s) => !OPEN_PURCHASE_STATUSES.includes(s)), 200),
  ]);
  const error = open.error ?? closed.error;
  if (error) {
    console.error("[listing-purchases] read failed:", error.code ?? "unknown");
    return { kind: "unavailable" };
  }

  const buying: ListingPurchaseRow[] = [];
  const selling: ListingPurchaseRow[] = [];
  for (const r of [...(open.data ?? []), ...(closed.data ?? [])] as Array<Record<string, unknown>>) {
    const who = sideOf(parties(r), viewer);
    if (!who || !isPurchaseStatus(r.status) || !isFulfilmentMethod(r.fulfilment_method)) continue;
    const row: ListingPurchaseRow = {
      id: String(r.id),
      listingId: text(r.listing_id),
      side: who.side,
      viaOrganization: who.viaOrganization,
      organizationName: who.viaOrganization && who.mayAct ? viewer.activeOrganizationName : null,
      mayAct: who.mayAct,
      counterpartLeft: who.counterpartLeft,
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
      ...handoverMarks(r, who.side),
      sellerNote: text(r.seller_note),
      cancelledBy: r.cancelled_by === "buyer" || r.cancelled_by === "seller" ? r.cancelled_by : null,
      createdAt: String(r.created_at),
    };
    (who.side === "buyer" ? buying : selling).push(row);
  }
  return { kind: "ok", buying: orderPurchases(buying), selling: orderPurchases(selling) };
}

/**
 * What waits on the caller in this workspace, for the bell: the purchases the
 * tab above lists first. Answering, or marking the handover, clears it. 0 while
 * the table cannot be read (the bell is defensive; the tab says so itself).
 */
export async function getListingPurchaseAttention(): Promise<{
  toAnswer: number;
  toMark: number;
  /** The active organization when some of them are its own: the link names it. */
  toAnswerOrganizationId: string | null;
  toMarkOrganizationId: string | null;
}> {
  const counts = {
    toAnswer: 0,
    toMark: 0,
    toAnswerOrganizationId: null as string | null,
    toMarkOrganizationId: null as string | null,
  };
  try {
    const viewer = await purchaseViewer();
    if (!viewer) return counts;
    const { data, error } = await asAny(viewer.supabase)
      .from("listing_purchases")
      .select(
        "buyer_id, seller_id, buyer_organization_id, seller_organization_id, status, seller_handed_over_at, buyer_handed_over_at",
      )
      .or(mine(viewer))
      .in("status", OPEN_PURCHASE_STATUSES)
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) return counts;
    for (const r of (data ?? []) as Array<Record<string, unknown>>) {
      const who = sideOf(parties(r), viewer);
      if (!who || !isPurchaseStatus(r.status)) continue;
      const waits = purchaseWaitsFor({
        status: r.status,
        side: who.side,
        mayAct: who.mayAct,
        ...handoverMarks(r, who.side),
      });
      if (waits === "answer") {
        counts.toAnswer += 1;
        if (who.viaOrganization) counts.toAnswerOrganizationId = viewer.activeOrganizationId;
      }
      if (waits === "handover") {
        counts.toMark += 1;
        if (who.viaOrganization) counts.toMarkOrganizationId = viewer.activeOrganizationId;
      }
    }
  } catch {
    // The bell never breaks a page.
  }
  return counts;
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
  const myOrganizationId = (await purchaseViewer())?.activeOrganizationId ?? null;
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
