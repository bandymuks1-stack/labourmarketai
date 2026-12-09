import type { BillingProvider } from "@/lib/billing/provider";

/**
 * OI-190: a dispute event names its CHARGE, never the customer. Before the
 * event is recorded, one read-only provider call adds the charge's customer
 * to the dispute summary, so the record itself links the dispute to the
 * organization's billing customer (dispute-state reads it by that id).
 *
 *   linked     → the summary carries `providerCustomerId`;
 *   unlinked   → no charge id, no such charge, no customer, or a provider
 *                without the read (noop): recorded as before, holds nothing;
 *   retry      → a transient provider failure: the route answers non-2xx
 *                BEFORE recording, so Stripe redelivers the event.
 */
export type DisputeLinkResult =
  | { readonly kind: "linked" | "unlinked"; readonly summary: Record<string, unknown> }
  | { readonly kind: "retry"; readonly reason: string };

export function isDisputeEventType(type: string): boolean {
  return type === "charge.dispute.created" || type === "charge.dispute.closed";
}

export async function linkDisputeCustomer(
  provider: Pick<BillingProvider, "retrieveChargeCustomer">,
  summary: Record<string, unknown>,
): Promise<DisputeLinkResult> {
  const chargeId = typeof summary.chargeId === "string" && summary.chargeId.length > 0 ? summary.chargeId : null;
  if (!chargeId || typeof provider.retrieveChargeCustomer !== "function") return { kind: "unlinked", summary };
  try {
    const r = await provider.retrieveChargeCustomer(chargeId);
    if (!r.ok) {
      return r.retryable ? { kind: "retry", reason: r.reason } : { kind: "unlinked", summary };
    }
    if (!r.customerId) return { kind: "unlinked", summary };
    return { kind: "linked", summary: { ...summary, providerCustomerId: r.customerId } };
  } catch {
    return { kind: "retry", reason: "thrown" };
  }
}
