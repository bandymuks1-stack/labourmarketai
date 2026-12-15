/**
 * Pre-charge price check (FN-7.15, owner directive 2026-12-08 payments queue
 * step 1). Before a Checkout Session is created, the configured provider price
 * must be active and agree with the plan catalogue on all four commercial facts:
 *
 *   - unit amount  = `plans.price_eur_monthly` x 100 (the ONE home of the
 *                    figure, referenced by the catalogue's `source: "db"`);
 *   - currency     = the catalogue's decided currency (EUR);
 *   - interval     = the catalogue's decided interval (month, count 1);
 *   - tax behaviour = the catalogue's decided tax basis (exclusive, VAT
 *                    decision 2026-09-05, re-confirmed 2026-10-23/2026-11-30).
 *                    `unspecified` is refused too: the checkout asks for
 *                    automatic tax, and Stripe then falls back to the account's
 *                    default tax behaviour, which can treat a EUR price as VAT
 *                    INCLUDED while the page says "excluding VAT".
 *
 * The same check runs before a plan change (app/api/billing/change-plan).
 *
 * Until this check existed the figure was compared only in reconciliation,
 * i.e. after the card was charged. Anything the catalogue has not decided, or
 * a figure that cannot be read, is a refusal: never a pass.
 *
 * Pure: no IO, no env, no server-only. No figure lives in this file.
 */
import { getCatalogueEntry } from "@/lib/commercial/plan-catalogue";
import type { ProviderPriceView } from "@/lib/billing/provider";

/** The subset of a `public_plans_v1` row this check reads. */
export interface PlanPriceRow {
  readonly slug: string;
  readonly price_eur_monthly: number | null;
}

export interface ExpectedCheckoutPrice {
  readonly unitAmountCents: number;
  /** Lower-case ISO currency, the provider's spelling. */
  readonly currency: string;
  readonly interval: "month";
  readonly taxBehavior: "exclusive";
}

export type ExpectedPriceResult =
  | { readonly ok: true; readonly expected: ExpectedCheckoutPrice }
  | {
      readonly ok: false;
      /**
       * `plan_not_catalogued`  the plan key has no catalogue entry;
       * `catalogue_undecided`  price source, currency, interval or tax basis is not decided;
       * `figure_unreadable`    the referenced `plans` row or its figure could not be read.
       */
      readonly reason: "plan_not_catalogued" | "catalogue_undecided" | "figure_unreadable";
    };

/** Derive what the configured price MUST be from the catalogue + the plans row. */
export function resolveExpectedCheckoutPrice(
  planKey: string,
  plans: readonly PlanPriceRow[] | null,
): ExpectedPriceResult {
  const entry = getCatalogueEntry(planKey);
  if (!entry) return { ok: false, reason: "plan_not_catalogued" };
  const c = entry.commercial;
  if (
    !("source" in c.price) ||
    c.price.source !== "db" ||
    c.currency.status !== "decided" ||
    c.interval.status !== "decided" ||
    c.taxBasis.status !== "decided"
  ) {
    return { ok: false, reason: "catalogue_undecided" };
  }
  const dbSlug = c.price.dbSlug;
  const row = plans?.find((p) => p.slug === dbSlug);
  const figure = row?.price_eur_monthly;
  if (typeof figure !== "number" || !Number.isFinite(figure) || figure <= 0) {
    return { ok: false, reason: "figure_unreadable" };
  }
  return {
    ok: true,
    expected: {
      unitAmountCents: Math.round(figure * 100),
      currency: c.currency.value.toLowerCase(),
      interval: c.interval.value,
      taxBehavior: c.taxBasis.value,
    },
  };
}

export type PriceMismatchKind = "inactive" | "unit_amount" | "currency" | "interval" | "tax_behavior";

export type PriceComparison =
  | { readonly ok: true }
  | { readonly ok: false; readonly mismatches: readonly PriceMismatchKind[] };

/**
 * Compare the provider's configured price with the expected one. Every field
 * must match exactly; an absent field (null) is a mismatch, never a wildcard.
 */
export function compareCheckoutPrice(
  expected: ExpectedCheckoutPrice,
  observed: ProviderPriceView,
): PriceComparison {
  const mismatches: PriceMismatchKind[] = [];
  if (observed.active !== true) mismatches.push("inactive");
  if (observed.unitAmountCents !== expected.unitAmountCents) mismatches.push("unit_amount");
  if ((observed.currency ?? "").toLowerCase() !== expected.currency) mismatches.push("currency");
  if (observed.interval !== expected.interval || observed.intervalCount !== 1) mismatches.push("interval");
  if (observed.taxBehavior !== expected.taxBehavior) mismatches.push("tax_behavior");
  return mismatches.length === 0 ? { ok: true } : { ok: false, mismatches };
}
