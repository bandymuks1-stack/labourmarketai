import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getPersonBillingConfig } from "@/lib/billing/config";
import { readDisputeHold } from "@/lib/billing/dispute-state";
import { PERSON_ADDON_CATALOGUE, type PersonAddOnProduct } from "@/lib/commercial/plan-catalogue";
import {
  NO_PERSON_ADDONS,
  resolvePersonAddOns,
  type PersonAddOnRow,
  type PersonAddOns,
} from "@/lib/billing/person-addons-core";

/**
 * PERSON ADD-ONS — the server read (OI-197). Reads the person's OWN ledger
 * rows by IDENTITY ONLY: `owner_id = profileId AND origin_organization_id IS
 * NULL`, in the person adapter's mode. The signature takes no role, no active
 * workspace and no organization — the resolution cannot depend on them.
 *
 * Same ledger (`billing_subscriptions`), same RLS (owner_id = auth.uid()), same
 * dispute records as the organizations: no parallel system.
 *
 * Cheap while nothing is sold: with no SELLABLE add-on in the catalogue
 * (every entry deferred, as today) or the person switch off, no query runs at
 * all, and only sellable slugs are ever read. Any read failure degrades to "no add-ons" —
 * never an error into a page, and never a restriction of the free base.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export async function readPersonAddOns(
  reader: SupabaseClient,
  profileId: string,
  opts: {
    /** The caller's service-role reader for the admin-only dispute records (lazy). */
    readonly disputeReader?: () => SupabaseClient;
    readonly catalogue?: readonly PersonAddOnProduct[];
  } = {},
): Promise<PersonAddOns> {
  const catalogue = opts.catalogue ?? PERSON_ADDON_CATALOGUE;
  // A deferred add-on is never granted (person-addons-core), so it is never read.
  const sellableSlugs = catalogue.filter((a) => a.launch === "sellable").map((a) => a.slug);
  if (sellableSlugs.length === 0) return NO_PERSON_ADDONS;
  const config = getPersonBillingConfig();
  const personBillingActive = config.state === "stripe_test" || config.state === "stripe_live";
  if (!personBillingActive) return resolvePersonAddOns({ personBillingActive, rows: [], catalogue });
  try {
    const { data, error } = await asAny(reader)
      .from("billing_subscriptions")
      .select("plan_key, status, provider_subscription_id, provider_customer_id, origin_organization_id, current_period_end")
      .eq("owner_id", profileId)
      .eq("test_mode", config.testMode)
      .is("origin_organization_id", null)
      .in("plan_key", sellableSlugs);
    if (error || !Array.isArray(data)) return NO_PERSON_ADDONS;
    const rows = data as Array<PersonAddOnRow & { provider_customer_id?: string | null }>;
    // Chargeback hold applies to persons (coordinator decision 2026-12-09):
    // the dispute records are admin-read only, scoped to the person's OWN
    // provider customers taken from the person's OWN rows.
    let disputeHold = false;
    const customerIds = rows
      .map((r) => (typeof r.provider_customer_id === "string" ? r.provider_customer_id : ""))
      .filter((v) => v.length > 0);
    const subscriptionIds = rows
      .map((r) => (typeof r.provider_subscription_id === "string" ? r.provider_subscription_id : ""))
      .filter((v) => v.length > 0);
    if (customerIds.length > 0 && opts.disputeReader) {
      try {
        const admin = opts.disputeReader();
        const hold = await readDisputeHold(admin, { subscriptionIds, customerIds }, config.testMode);
        disputeHold = hold.kind !== "none";
      } catch {
        disputeHold = false;
      }
    }
    return resolvePersonAddOns({ personBillingActive, rows, disputeHold, catalogue });
  } catch {
    return NO_PERSON_ADDONS;
  }
}
