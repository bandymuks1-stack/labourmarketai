import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { findBillingCustomer } from "@/lib/billing/customer-store";
import { portalCustomerAccess } from "@/lib/billing/portal-customer";

/**
 * CANCEL-ONLY: the subscriptions a person started themself on a Stripe
 * customer whose portal is not theirs to open (they left the organization or
 * lost its billing role). They may end such a subscription at the end of the
 * paid period and nothing else: no portal, no invoices, no cards.
 *
 * Reads the person's own rows under their own session (RLS).
 */
export interface OwnCancellableSubscription {
  /** billing_subscriptions.id: the only value a browser ever sees or sends. */
  readonly id: string;
  readonly planKey: string;
  readonly providerSubscriptionId: string;
}

export type OwnCancellableResult =
  | { status: "ok"; subscriptions: readonly OwnCancellableSubscription[] }
  | { status: "error" };

const CANCELLABLE = ["active", "trialing", "past_due", "unpaid"];

export async function listCancelOnlySubscriptions(input: {
  supabase: SupabaseClient;
  userId: string;
  testMode: boolean;
}): Promise<OwnCancellableResult> {
  try {
    const { data, error } = await input.supabase
      .from("billing_subscriptions")
      .select("id, plan_key, provider_customer_id, provider_subscription_id, organization_id, origin_organization_id")
      .eq("provider", "stripe")
      .eq("owner_id", input.userId)
      .eq("test_mode", input.testMode)
      .eq("cancel_at_period_end", false)
      .in("status", CANCELLABLE)
      .limit(50);
    if (error) return { status: "error" };
    const rows = (data ?? []).filter((r) => String(r.provider_subscription_id ?? "").startsWith("sub_"));
    if (rows.length === 0) return { status: "ok", subscriptions: [] };

    const own = await findBillingCustomer(input.userId);
    const ownCustomer = own.status === "found" ? own.customerId : null;
    const access = new Map<string, "allowed" | "refused" | "error">();
    const subscriptions: OwnCancellableSubscription[] = [];
    for (const r of rows) {
      const customerId = typeof r.provider_customer_id === "string" ? r.provider_customer_id : null;
      const organization = r.organization_id ?? r.origin_organization_id;
      let reachable = false;
      // The portal button opens the person's own customer, or the customer of
      // an organization they manage; anything else is reached only from here.
      if (customerId && (organization || customerId === ownCustomer)) {
        let a = access.get(customerId);
        if (!a) {
          a = await portalCustomerAccess({
            caller: { supabase: input.supabase, userId: input.userId },
            customerId,
            testMode: input.testMode,
          });
          access.set(customerId, a);
        }
        if (a === "error") return { status: "error" };
        reachable = a === "allowed";
      }
      if (!reachable) {
        subscriptions.push({
          id: String(r.id),
          planKey: String(r.plan_key),
          providerSubscriptionId: String(r.provider_subscription_id),
        });
      }
    }
    return { status: "ok", subscriptions };
  } catch {
    return { status: "error" };
  }
}
