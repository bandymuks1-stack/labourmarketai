import "server-only";

import { reconcileSubscription } from "@/lib/billing/reconcile-subscription";
import { readSubscriptionState } from "@/lib/billing/subscription-store";

/**
 * A PAYING CUSTOMER NEVER STAYS "INCOMPLETE" BECAUSE OF DELIVERY ORDER.
 *
 * Stripe does not promise event order and two deliveries can run at once, so a
 * webhook event may end with the local row still not activated although Stripe
 * already says `active`. After such an event the route calls this: if the row
 * is still `incomplete`, Stripe's own subscription object decides, through the
 * existing recovery adapter (one state machine, audited, read-only at Stripe).
 *
 * `retry` = the truth could not be taken now; the route answers non-2xx so
 * Stripe redelivers, instead of acknowledging an unpaid-looking row.
 */
export async function settleIncompleteSubscription(
  providerSubscriptionId: string | null,
  eventId: string,
): Promise<"ok" | "retry"> {
  if (!providerSubscriptionId) return "ok";
  const before = await readSubscriptionState(providerSubscriptionId);
  if (before.status === "error") return "retry";
  if (before.status !== "found" || !isUnsettled(before.row.status)) return "ok";

  // One audit key per event: two events inside one second must not collapse
  // into a single reconcile run.
  const tail = eventId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(-20);
  const r = await reconcileSubscription({
    stripeSubscriptionId: providerSubscriptionId,
    source: `webhook-${tail}`,
  });
  if (r.outcome === "provider_error" || r.outcome === "store_error") return "retry";
  // Stripe's clock ahead of ours: the observation was refused as older.
  if (r.outcome === "stale" && r.status && !isUnsettled(r.status)) {
    const after = await readSubscriptionState(providerSubscriptionId);
    if (after.status !== "found" || isUnsettled(after.row.status)) return "retry";
  }
  return "ok";
}

function isUnsettled(status: string): boolean {
  return status === "incomplete" || status === "none";
}
