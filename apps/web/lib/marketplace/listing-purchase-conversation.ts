"use server";

import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { toActiveLocale } from "@/lib/i18n/config";
import { getOrCreateDirectConversation } from "@/lib/communication/direct-conversation";
import { getActiveOrganizationContext, governedActiveOrganizationId } from "@/lib/company/active-organization";
import {
  canOpenPurchaseConversation,
  isPurchaseStatus,
  sideOf,
} from "@/lib/marketplace/listing-purchase-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

/**
 * Open (or reopen) the buyer and seller conversation of a goods PURCHASE
 * (registry 6.13), through the ONE conversation system.
 *
 * §8.1, as openServiceRequestConversationAction: the granting fact is verified
 * SERVER-SIDE here. The purchase is read under the caller's own RLS, the side
 * is resolved from it, and the status must be live or done. Only then is
 * `allowed_listing_purchase` passed. The counterpart is the other side's
 * person; no profile id ever reaches the client.
 *
 * No source stamp: the closed conversation-source set mirrors a DB CHECK and
 * has no purchase member.
 *
 * A failure lands on the messages list with `?notice=cannot_open`.
 */
export async function openListingPurchaseConversationAction(
  formData: FormData,
): Promise<void> {
  const purchaseId = String(formData.get("purchaseId") ?? "");
  // Clamped to the active set: a form-supplied "/evil.com" must never
  // become the protocol-relative redirect "//evil.com/…".
  const locale = toActiveLocale(String(formData.get("locale") ?? ""));
  const cannotOpen = `/${locale}/dashboard/communication?notice=cannot_open`;
  if (!purchaseId) redirect(cannotOpen);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(cannotOpen);

  const { data: row } = await asAny(supabase)
    .from("listing_purchases")
    .select("buyer_id, seller_id, buyer_organization_id, seller_organization_id, status, listing_title")
    .eq("id", purchaseId)
    .maybeSingle();

  const purchase = row as {
    buyer_id: string;
    seller_id: string;
    buyer_organization_id: string | null;
    seller_organization_id: string | null;
    status: string;
    listing_title: string | null;
  } | null;
  const status = purchase?.status;
  if (!purchase || !isPurchaseStatus(status) || !canOpenPurchaseConversation(status)) {
    redirect(cannotOpen);
  }

  const orgId = governedActiveOrganizationId(await getActiveOrganizationContext());
  const counterpart = sideOf(purchase!, user!.id, orgId)?.counterpartId;
  if (!counterpart || counterpart === user!.id) redirect(cannotOpen);

  const subject = purchase!.listing_title?.slice(0, 120) ?? null;
  // Passed only AFTER the gate above held.
  const result = await getOrCreateDirectConversation(
    counterpart!,
    locale,
    subject,
    "allowed_listing_purchase",
    null,
  );
  if (!result.ok) redirect(cannotOpen);
  redirect(`/${locale}/dashboard/communication/${result.data.id}`);
}
