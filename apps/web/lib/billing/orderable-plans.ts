import "server-only";

import { getPlans, type PlanRow } from "@/lib/marketing/plans";
import { PAID_ORGANIZATION_PLAN_KEYS } from "@/lib/billing/plans";
import { testPriceIdFor } from "@/lib/billing/prices";
import { isPlanOrderable, planRowActive } from "@/lib/billing/plan-change-core";

/**
 * Which paid organization plans can be ordered (or changed to) right now
 * (OI-189). Server-only wrapper around the PURE rule in plan-change-core:
 * catalogue `sellable` AND the env price slot set AND the `public.plans` row
 * active and priced (read through the anon-safe `public_plans_v1`, active rows
 * only). An unreadable plans read makes every plan NOT orderable: deny by
 * default. One plans read per call; reads nothing else and writes nothing.
 */
export async function readOrderablePaidPlanKeys(): Promise<readonly string[]> {
  return orderablePaidPlanKeys(await getPlans());
}

/** The same rule over rows the caller already read (it shows their prices too). */
export function orderablePaidPlanKeys(rows: readonly PlanRow[] | null): readonly string[] {
  return PAID_ORGANIZATION_PLAN_KEYS.filter((planKey) =>
    isPlanOrderable({
      planKey,
      priceConfigured: Boolean(testPriceIdFor(planKey)),
      rowActive: planRowActive(planKey, rows),
    }),
  );
}

/** One plan's orderability (the checkout and plan-change routes). */
export async function isPaidPlanOrderableNow(planKey: string): Promise<boolean> {
  return (await readOrderablePaidPlanKeys()).includes(planKey);
}

/** Whether ONE paid organization plan's `public.plans` row is active and priced. */
export async function readPaidPlanRowActive(planKey: string): Promise<boolean> {
  return planRowActive(planKey, await getPlans());
}
