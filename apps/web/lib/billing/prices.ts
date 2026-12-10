import "server-only";

import { env } from "@/lib/env";

/**
 * Plan → Stripe price id map (Stripe sprint PR3). Read from the validated env.
 * ONE slot per plan; the MODE is the environment's: the slot holds a TEST price
 * where STRIPE_MODE=test and a LIVE price where the owner armed live mode — the
 * same pattern START (`company_pilot`) has used since the live activation (D3).
 * A missing price means that plan is honestly "price_not_configured" and is NOT
 * orderable (deny by default, lib/billing/plan-change-core.ts isPlanOrderable).
 * BUSINESS / PREMIUM slots (OI-189) are empty until the owner creates the €495 /
 * €995 monthly prices in Stripe and sets them.
 */
export function testPriceIdFor(planKey: string): string | null {
  switch (planKey) {
    case "worker_plus":
      return env.STRIPE_PRICE_WORKER_PLUS ?? null;
    case "company_pilot":
      return env.STRIPE_PRICE_COMPANY_PILOT ?? null;
    case "company_business":
      return env.STRIPE_PRICE_COMPANY_BUSINESS ?? null;
    case "company_premium":
      return env.STRIPE_PRICE_COMPANY_PREMIUM ?? null;
    case "agency_pilot":
      return env.STRIPE_PRICE_AGENCY_PILOT ?? null;
    default:
      return null;
  }
}
