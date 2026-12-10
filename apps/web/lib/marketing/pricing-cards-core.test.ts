import { describe, expect, it } from "vitest";

import { pricingCardOpen } from "./pricing-cards-core";
import { PLAN_SLUGS } from "./plans";

const ALL = ["free", "business", "org_business", "org_premium"];

it("/pricing shows the four plans", () => expect([...PLAN_SLUGS]).toEqual(ALL));

describe("the order link is deny by default", () => {
  const open = (slug: string, over = {}) =>
    pricingCardOpen({ slug: slug as "free", billingOn: true, confirmed: true, orderableSlugs: new Set(["business"]), ...over });
  it("a paid card opens only when that plan is orderable", () => {
    expect(open("business")).toBe(true);
    expect(open("org_business")).toBe(false);
    expect(open("org_premium")).toBe(false);
    expect(open("free")).toBe(true);
  });
  it("nothing opens while billing is off or prices are not confirmed", () => {
    for (const slug of ALL) {
      expect(open(slug, { billingOn: false }), slug).toBe(false);
      expect(open(slug, { confirmed: false }), slug).toBe(false);
    }
  });
});
