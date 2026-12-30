import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import {
  canNameRentalPeople,
  OPEN_PURCHASE_STATUSES,
  PURCHASE_STATUSES,
  isFulfilmentMethod,
  isPurchasableListing,
  isPurchaseStatus,
  isRentableListing,
  orderPurchases,
  purchaseWaitsFor,
  sideOf,
  type ListingPurchaseListResult,
  type ListingPurchaseRow,
  type ListingRental,
  type PurchaseParties,
  type PurchaseSide,
  type PurchaseStatus,
  type PurchaseViewer,
  type RentalPerson,
  type RentalAssignmentRow,
} from "@/lib/marketplace/listing-purchase-model";
import type { MarketplaceDiscoveryRow } from "@/lib/marketplace/listings-model";
import { callerManagesProject } from "@/lib/projects/project-manage-authority";
import { utcTodayKey } from "@/lib/time/display";

/**
 * Listing purchases, the reads (registry 6.13), through the caller's own RLS.
 * The writes are the two actions in listing-purchases.ts.
 */

const PURCHASE_COLS =
  "id, listing_id, seller_id, seller_organization_id, buyer_id, buyer_organization_id, listing_title, unit, price_amount, currency, price_text, quantity, buyer_note, fulfilment_method, delivery_location_label, delivery_country, requested_date, carrier_note, status, seller_note, seller_handed_over_at, buyer_handed_over_at, cancelled_by, created_at, starts_on, ends_on, ended_on, ended_by";
const PEOPLE_COLS = "people:listing_rental_people(worker_id, starts_on, ends_on, workers(display_name, profiles(full_name)))";
const COLS = `${PURCHASE_COLS}, project:projects(title), ${PEOPLE_COLS}`;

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

const sideValue = (v: unknown): PurchaseSide | null => (v === "buyer" || v === "seller" ? v : null);

/** Who stays in the place. The policy of the table answers the renting
 *  organization only; anybody else reads none. */
function peopleOf(v: unknown): RentalPerson[] {
  type Row = {
    worker_id: string;
    starts_on: string;
    ends_on: string;
    workers: { display_name: string | null; profiles: { full_name: string | null } | null } | null;
  };
  return ((v ?? []) as Row[])
    .map((p) => ({
      workerId: p.worker_id,
      name: p.workers?.profiles?.full_name?.trim() || p.workers?.display_name?.trim() || null,
      startsOn: p.starts_on,
      endsOn: p.ends_on,
    }))
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || (a.name ?? "").localeCompare(b.name ?? ""));
}

/** The period of a rental; null for a purchase. The day is the database's (UTC),
 *  so the button is offered exactly while the function accepts it. */
function rentalOf(r: Record<string, unknown>): ListingRental | null {
  const startsOn = text(r.starts_on);
  const endsOn = text(r.ends_on);
  if (!startsOn || !endsOn) return null;
  const endedOn = text(r.ended_on);
  return {
    startsOn,
    endsOn,
    endedOn,
    endedBy: sideValue(r.ended_by),
    projectTitle: text((r.project as { title?: unknown } | null)?.title),
    running: endedOn === null && utcTodayKey() < endsOn,
    people: peopleOf(r.people),
  };
}

/** Who marked the handover, as this side reads it. */
function handoverMarks(r: Record<string, unknown>, side: PurchaseSide) {
  const seller = r.seller_handed_over_at != null;
  const buyer = r.buyer_handed_over_at != null;
  return side === "seller"
    ? { handedOverByMe: seller, handedOverByOther: buyer }
    : { handedOverByMe: buyer, handedOverByOther: seller };
}

export interface ProjectRentalScope {
  projectId: string;
  organizationId: string;
}

type RentalViewer = NonNullable<Awaited<ReturnType<typeof purchaseViewer>>>;

// The project relation must still belong to the renter, even if a project has moved since booking.
function projectPlaceQuery(viewer: RentalViewer, scope: ProjectRentalScope, columns: string) {
  return asAny(viewer.supabase).from("listing_purchases").select(columns)
    .eq("project_id", scope.projectId).eq("project.organization_id", scope.organizationId)
    .eq("buyer_organization_id", scope.organizationId)
    .in("status", ["accepted", "fulfilled"]).is("fulfilment_method", null)
    .is("ended_on", null).gt("ends_on", utcTodayKey());
}

const PLACE_COLS = "id, listing_title, quantity, unit, starts_on, ends_on, buyer_id, seller_id, buyer_organization_id, seller_organization_id, project:projects!inner(organization_id)";

export type ProjectPlace = { id: string; title: string; startsOn: string; endsOn: string; quantity: number | null; unit: string | null };

/** No prices, notes or resident records are read on the project board. */
export async function listProjectRentalPlaces(scope: ProjectRentalScope): Promise<ProjectPlace[] | "unavailable"> {
  const viewer = await purchaseViewer();
  if (!viewer) return [];
  if (!viewer.complete) return "unavailable";
  if (viewer.activeOrganizationId !== scope.organizationId) return [];
  if (!(await callerManagesProject(scope.projectId))) return [];
  const places: ProjectPlace[] = [];
  let after: string | null = null;
  do {
    let query = projectPlaceQuery(viewer, scope, PLACE_COLS).order("id").limit(100);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return "unavailable";
    for (const row of data) {
      const who = sideOf(parties(row), viewer);
      if (who?.side === "buyer" && who.viaOrganization && who.mayAct && row.starts_on && row.ends_on) {
        places.push({
            id: row.id, title: row.listing_title, startsOn: row.starts_on, endsOn: row.ends_on,
            quantity: num(row.quantity), unit: text(row.unit),
          });
      }
    }
    after = data.length === 100 ? data[data.length - 1].id : null;
  } while (after);
  return places.sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.id.localeCompare(b.id));
}

export async function readProjectRentalPurchase(scope: ProjectRentalScope, purchaseId: string): Promise<RentalAssignmentRow | null> {
  const viewer = await purchaseViewer();
  if (!viewer || !viewer.complete || viewer.activeOrganizationId !== scope.organizationId ||
      !(await callerManagesProject(scope.projectId))) return null;
  const { data, error } = await projectPlaceQuery(viewer, scope, `${PLACE_COLS}, status, ${PEOPLE_COLS}`)
    .eq("id", purchaseId).limit(1);
  if (error || !Array.isArray(data) || data.length !== 1) return null;
  const raw = data[0];
  const who = sideOf(parties(raw), viewer);
  if (!who || !isPurchaseStatus(raw.status)) return null;
  const row: RentalAssignmentRow = { id: raw.id, listingTitle: raw.listing_title, side: who.side,
    quantity: num(raw.quantity) ?? 0, unit: text(raw.unit),
    viaOrganization: who.viaOrganization, mayAct: who.mayAct, status: raw.status,
    fulfilmentMethod: null, rental: rentalOf(raw) };
  return canNameRentalPeople(row) ? row : null;
}

/** The caller's purchases, and those of the organization they work for now:
 *  what waits on them first. Open ones, rentals that still run and closed ones
 *  are read apart, so closed ones never crowd out what can still be acted on. */
export async function listMyListingPurchases(): Promise<ListingPurchaseListResult> {
  const viewer = await purchaseViewer();
  if (!viewer) return { kind: "not-authed" };
  // Unknown memberships must not read as "you left this organization".
  if (!viewer.complete) return { kind: "unavailable" };

  const read = (statuses: readonly PurchaseStatus[]) =>
    asAny(viewer.supabase)
      .from("listing_purchases")
      .select(COLS)
      .or(mine(viewer))
      .in("status", statuses)
      .order("updated_at", { ascending: false });
  const [open, running, closed] = await Promise.all([
    read(OPEN_PURCHASE_STATUSES).limit(500),
    // Handed over and not over yet: still ended early, and its people still named.
    read(["fulfilled"]).gt("ends_on", utcTodayKey()).is("ended_on", null).limit(500),
    read(PURCHASE_STATUSES.filter((s) => !OPEN_PURCHASE_STATUSES.includes(s))).limit(200),
  ]);
  const error = open.error ?? running.error ?? closed.error;
  if (error) {
    console.error("[listing-purchases] read failed:", error.code ?? "unknown");
    return { kind: "unavailable" };
  }

  const buying: ListingPurchaseRow[] = [];
  const selling: ListingPurchaseRow[] = [];
  const all = [...(open.data ?? []), ...(running.data ?? []), ...(closed.data ?? [])] as Array<Record<string, unknown>>;
  // A running rental is also among the closed ones when it was touched lately.
  for (const r of new Map(all.map((x) => [x.id, x])).values()) {
    const who = sideOf(parties(r), viewer);
    if (!who || !isPurchaseStatus(r.status)) continue;
    const rental = rentalOf(r);
    const method = isFulfilmentMethod(r.fulfilment_method) ? r.fulfilment_method : null;
    if (method === null && rental === null) continue;
    const row: ListingPurchaseRow = {
      id: String(r.id),
      listingId: text(r.listing_id),
      side: who.side,
      viaOrganization: who.viaOrganization,
      actingOrganizationId: who.viaOrganization && who.mayAct ? viewer.activeOrganizationId : null,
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
      fulfilmentMethod: method,
      rental,
      deliveryLocationLabel: text(r.delivery_location_label),
      deliveryCountry: text(r.delivery_country),
      requestedDate: text(r.requested_date),
      carrierNote: text(r.carrier_note),
      status: r.status,
      ...handoverMarks(r, who.side),
      sellerNote: text(r.seller_note),
      cancelledBy: sideValue(r.cancelled_by),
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
 * Mark the goods SALES the caller may ask to buy (registry 6.13) and the RENTALS
 * they may ask to rent (6.25): not their own or any organization they manage,
 * in any workspace (the same rule as both order RPCs). The index drops the listing
 * kind (sale and rental are both `offer`), so it is read back for the
 * candidate rows only. A failed read marks nothing; the enquiry
 * still works.
 */
export async function attachPurchasable(
  supabase: SupabaseClient,
  rows: MarketplaceDiscoveryRow[],
): Promise<void> {
  const viewer = await purchaseViewer();
  if (!viewer) return;
  const candidates = rows.filter(
    (r) =>
      r.sourceTable === "marketplace_listings" &&
      r.direction === "offer" &&
      !r.isMine &&
      (!r.organizationId || (viewer.complete && !viewer.managedOrganizationIds.has(r.organizationId))) &&
      (isPurchasableListing({ listingKind: "sale", subject: r.subject }) ||
        isRentableListing({ listingKind: "rental", subject: r.subject })),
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
  const kinds = new Map(((data ?? []) as { id: string; listing_kind: string }[]).map((r) => [r.id, r.listing_kind]));
  for (let i = 0; i < rows.length; i++) {
    const listingKind = rows[i].sourceTable === "marketplace_listings" ? kinds.get(rows[i].id) : undefined;
    if (!listingKind) continue;
    const of = { listingKind, subject: rows[i].subject };
    if (isPurchasableListing(of)) rows[i] = { ...rows[i], purchasable: true };
    else if (isRentableListing(of)) rows[i] = { ...rows[i], rentable: true };
  }
}
