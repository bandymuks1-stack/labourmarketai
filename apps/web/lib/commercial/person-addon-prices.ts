/**
 * PERSON ADD-ON DISPLAY PRICES (OI-197, owner approval 2026-12-09).
 *
 * The owner-approved CONSUMER prices of the person add-ons, as DISPLAY data:
 * EUR cents, VAT INCLUDED (a B2C price is always shown gross). Kept out of
 * plan-catalogue.ts, which stays figure-free by guard; the catalogue entry
 * marks its price `decided` with `source: "person_addon_display_prices"`.
 *
 * NEVER A CHARGE INSTRUCTION. Checkout charges the Stripe price whose id is
 * env-configured (lib/billing/prices.ts); this table never feeds a provider,
 * is never compared against one to infer an id, and holds no Stripe id.
 *
 * Pure data. No IO, no env.
 */

export interface PersonAddOnDisplayPrice {
  readonly currency: "EUR";
  readonly vat: "included";
  /** Monthly price, EUR cents, VAT included. */
  readonly monthlyCents: number;
  /** Yearly price, EUR cents, VAT included; null = no yearly option approved. */
  readonly yearlyCents: number | null;
}

export const PERSON_ADDON_DISPLAY_PRICES: Readonly<Record<string, PersonAddOnDisplayPrice>> = {
  // AI Plus: 2.99 per month, or 24.99 per year.
  person_ai_plus: { currency: "EUR", vat: "included", monthlyCents: 299, yearlyCents: 2499 },
  // CV in more languages: 2.49 per month.
  person_cv_languages: { currency: "EUR", vat: "included", monthlyCents: 249, yearlyCents: null },
  // Both together: 3.99 per month.
  person_ai_cv_bundle: { currency: "EUR", vat: "included", monthlyCents: 399, yearlyCents: null },
};

/** The approved display price of an add-on, or null when none is approved. */
export function personAddOnDisplayPrice(slug: string): PersonAddOnDisplayPrice | null {
  return Object.prototype.hasOwnProperty.call(PERSON_ADDON_DISPLAY_PRICES, slug)
    ? PERSON_ADDON_DISPLAY_PRICES[slug]!
    : null;
}
