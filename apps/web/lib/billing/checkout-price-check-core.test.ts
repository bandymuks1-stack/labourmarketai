/**
 * FN-7.15 pre-charge price check — the pure comparison.
 *
 *   - the expected price is DERIVED from the catalogue (db figure, EUR, month,
 *     exclusive); nothing undecided or unreadable ever passes;
 *   - every field of the provider price must match exactly; null is a
 *     mismatch, never a wildcard.
 */
import { describe, expect, it } from "vitest";

import {
  compareCheckoutPrice,
  resolveExpectedCheckoutPrice,
  type ExpectedCheckoutPrice,
} from "@/lib/billing/checkout-price-check-core";
import type { ProviderPriceView } from "@/lib/billing/provider";
import { CATALOGUE_ORGANIZATION_KEY, getCatalogueEntry } from "@/lib/commercial/plan-catalogue";

const ROWS = [
  { slug: "free", price_eur_monthly: 0 },
  { slug: "business", price_eur_monthly: 95 },
];

describe("resolveExpectedCheckoutPrice — from the ONE catalogue + plans row", () => {
  it("the organization plan: figure x 100, eur, month, exclusive", () => {
    expect(resolveExpectedCheckoutPrice(CATALOGUE_ORGANIZATION_KEY, ROWS)).toEqual({
      ok: true,
      expected: { unitAmountCents: 9500, currency: "eur", interval: "month", taxBehavior: "exclusive" },
    });
  });

  it("follows the row the catalogue references (no figure in code)", () => {
    const ref = getCatalogueEntry(CATALOGUE_ORGANIZATION_KEY)!.commercial.price;
    expect(ref).toMatchObject({ source: "db", column: "price_eur_monthly" });
    const r = resolveExpectedCheckoutPrice(CATALOGUE_ORGANIZATION_KEY, [{ slug: "business", price_eur_monthly: 99 }]);
    expect(r.ok && r.expected.unitAmountCents).toBe(9900);
  });

  it("rounds a decimal figure to whole cents", () => {
    const r = resolveExpectedCheckoutPrice(CATALOGUE_ORGANIZATION_KEY, [{ slug: "business", price_eur_monthly: 94.999 }]);
    expect(r.ok && r.expected.unitAmountCents).toBe(9500);
  });

  it("unreadable plans, a missing row, a null / zero / non-finite figure → figure_unreadable", () => {
    for (const rows of [null, [], [{ slug: "free", price_eur_monthly: 0 }], [{ slug: "business", price_eur_monthly: null }],
      [{ slug: "business", price_eur_monthly: 0 }], [{ slug: "business", price_eur_monthly: Number.NaN }]]) {
      expect(resolveExpectedCheckoutPrice(CATALOGUE_ORGANIZATION_KEY, rows), JSON.stringify(rows)).toEqual({ ok: false, reason: "figure_unreadable" });
    }
  });

  it("BUSINESS and PREMIUM follow their own plans rows", () => {
    const rows = [{ slug: "org_business", price_eur_monthly: 495 }, { slug: "org_premium", price_eur_monthly: 995 }];
    for (const [key, cents] of [["company_business", 49500], ["company_premium", 99500]] as const) {
      const r = resolveExpectedCheckoutPrice(key, rows);
      expect(r.ok && r.expected.unitAmountCents, key).toBe(cents);
    }
  });

  it("a deferred / free plan (undecided commercial facts) → catalogue_undecided", () => {
    for (const key of ["worker_plus", "agency_pilot", "free_worker"]) {
      expect(resolveExpectedCheckoutPrice(key, ROWS), key).toEqual({ ok: false, reason: "catalogue_undecided" });
    }
  });

  it("an unknown plan key → plan_not_catalogued", () => {
    expect(resolveExpectedCheckoutPrice("nope", ROWS)).toEqual({ ok: false, reason: "plan_not_catalogued" });
  });
});

const EXPECTED: ExpectedCheckoutPrice = { unitAmountCents: 9500, currency: "eur", interval: "month", taxBehavior: "exclusive" };
const price = (over: Partial<ProviderPriceView> = {}): ProviderPriceView => ({
  id: "price_x",
  unitAmountCents: 9500,
  currency: "eur",
  interval: "month",
  intervalCount: 1,
  taxBehavior: "exclusive",
  active: true,
  livemode: false,
  ...over,
});

describe("compareCheckoutPrice — exact match or a named mismatch", () => {
  it("an identical price passes (currency case-insensitive)", () => {
    expect(compareCheckoutPrice(EXPECTED, price())).toEqual({ ok: true });
    expect(compareCheckoutPrice(EXPECTED, price({ currency: "EUR" }))).toEqual({ ok: true });
  });

  it.each([
    ["archived in Stripe", { active: false }, ["inactive"]],
    ["old figure", { unitAmountCents: 9900 }, ["unit_amount"]],
    ["one cent off", { unitAmountCents: 9501 }, ["unit_amount"]],
    ["no figure (metered / tiered)", { unitAmountCents: null }, ["unit_amount"]],
    ["usd", { currency: "usd" }, ["currency"]],
    ["no currency", { currency: null }, ["currency"]],
    ["yearly", { interval: "year" }, ["interval"]],
    ["one-time (not recurring)", { interval: null, intervalCount: null }, ["interval"]],
    ["every 3 months", { intervalCount: 3 }, ["interval"]],
    ["tax inclusive", { taxBehavior: "inclusive" }, ["tax_behavior"]],
    ["tax unspecified", { taxBehavior: "unspecified" }, ["tax_behavior"]],
    ["tax unknown", { taxBehavior: null }, ["tax_behavior"]],
  ] as const)("%s → mismatch", (_name, over, kinds) => {
    expect(compareCheckoutPrice(EXPECTED, price(over))).toEqual({ ok: false, mismatches: kinds });
  });

  it("several disagreements are all named", () => {
    expect(compareCheckoutPrice(EXPECTED, price({ unitAmountCents: 9900, currency: "usd", interval: "year", taxBehavior: "inclusive" })))
      .toEqual({ ok: false, mismatches: ["unit_amount", "currency", "interval", "tax_behavior"] });
  });
});
