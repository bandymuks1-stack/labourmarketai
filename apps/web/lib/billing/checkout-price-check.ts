import "server-only";

import { getPlans } from "@/lib/marketing/plans";
import type { BillingProvider } from "@/lib/billing/provider";
import {
  compareCheckoutPrice,
  resolveExpectedCheckoutPrice,
  type PriceMismatchKind,
} from "@/lib/billing/checkout-price-check-core";

/**
 * FN-7.15 pre-charge price check: reads the approved figure (`public_plans_v1`)
 * and the configured provider price (read-only), and compares them through the
 * pure core. Runs BEFORE admission, the checkout operation row and the
 * provider session (or, for a plan change, before the terms record and the
 * subscription update), so a refusal writes nothing and charges nothing.
 *
 *   `price_mismatch`        the configured price disagrees with the catalogue;
 *   `checkout_unavailable`  the figure or the provider price could not be read
 *                           (fail closed: no read, no session).
 *
 * The log line carries only the plan key and reason codes: no price id, no
 * customer, no key material.
 */
export type CheckoutPriceVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "price_mismatch"; readonly mismatches: readonly PriceMismatchKind[] }
  | { readonly ok: false; readonly reason: "checkout_unavailable"; readonly cause: string };

export async function verifyCheckoutPrice(input: {
  readonly planKey: string;
  readonly priceId: string;
  readonly provider: BillingProvider;
}): Promise<CheckoutPriceVerdict> {
  const expected = resolveExpectedCheckoutPrice(input.planKey, await getPlans());
  if (!expected.ok) return refuse(input.planKey, { ok: false, reason: "checkout_unavailable", cause: expected.reason });

  const read = await input.provider.retrievePrice(input.priceId);
  if (!read.ok && read.missingPermission) {
    // Operator error, not a customer one: every order fails until the key is fixed.
    console.error(
      '[billing] the Stripe key cannot read prices: give the restricted key the permission "Prices: Read" (Stripe Dashboard, API keys). No order can start until then.',
    );
    return refuse(input.planKey, { ok: false, reason: "checkout_unavailable", cause: "stripe_key_lacks_prices_read" });
  }
  if (!read.ok) return refuse(input.planKey, { ok: false, reason: "checkout_unavailable", cause: "provider_price_unreadable" });

  const cmp = compareCheckoutPrice(expected.expected, read.price);
  if (!cmp.ok) return refuse(input.planKey, { ok: false, reason: "price_mismatch", mismatches: cmp.mismatches });
  return { ok: true };
}

function refuse(planKey: string, verdict: Exclude<CheckoutPriceVerdict, { ok: true }>): CheckoutPriceVerdict {
  console.warn("[billing] order refused before charge", {
    planKey,
    reason: verdict.reason,
    detail: verdict.reason === "price_mismatch" ? verdict.mismatches.join(",") : verdict.cause,
  });
  return verdict;
}
