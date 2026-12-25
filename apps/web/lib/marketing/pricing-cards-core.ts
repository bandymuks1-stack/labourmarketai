import type { PlanSlug } from "@/lib/marketing/plans";

/**
 * Which /pricing cards can be ordered. Pure. All four cards are always shown
 * (owner, 2026-12-10); a price appears only when `public.plans` gives one.
 *
 * ORDERABLE (deny by default): billing armed AND prices confirmed AND, for a
 * paid plan, its Stripe price slot set (lib/billing/orderable-plans.ts). A
 * shown card that is not orderable says so and offers no order button.
 */
export function pricingCardOpen(input: {
  readonly slug: PlanSlug;
  readonly billingOn: boolean;
  readonly confirmed: boolean;
  readonly orderableSlugs: ReadonlySet<string | null>;
}): boolean {
  if (!input.billingOn || !input.confirmed) return false;
  return input.slug === "free" || input.orderableSlugs.has(input.slug);
}
