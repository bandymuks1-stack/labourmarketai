/**
 * OI-197 — person add-ons foundation (pure parts): catalogue, the add-on layer,
 * the person switch and the person checkout gate. A TEST-ONLY fixture add-on is
 * passed in explicitly; the real catalogue holds only DEFERRED entries (the
 * recommended first set of the catalogue report 2026-12-09), so nothing is sold.
 */
import { personAddOnDisplayPrice } from "@/lib/commercial/person-addon-prices";
import { describe, expect, it } from "vitest";
import {
  PERSON_ADDON_CATALOGUE,
  PLAN_CATALOGUE,
  getPersonAddOn,
  productKindOf,
  type PersonAddOnProduct,
} from "@/lib/commercial/plan-catalogue";
import {
  isPersonAddOnKey,
  personHasAddOn,
  resolvePersonAddOns,
} from "@/lib/billing/person-addons-core";
import {
  billingConfigForPerson,
  billingConfigForSubject,
  parsePersonBillingEnabled,
  parsePilotOrganizations,
  resolveBillingConfig,
  type BillingConfig,
} from "@/lib/billing/config-core";
import { evaluateCheckoutRequest, evaluatePersonAddOnCheckout } from "@/lib/billing/checkout-core";
import { resolveCheckoutBuyerType, evaluatePaidTermsAcceptance, PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";

const FIXTURE: readonly PersonAddOnProduct[] = [
  {
    slug: "test_fixture_addon",
    audience: "person",
    kind: "addon",
    launch: "sellable",
    labelKey: "test_fixture_addon",
    grants: ["person_addon.test_fixture"],
    priceDisplay: "vat_inclusive",
    billing: "subscription",
    price: { status: "open", decision: "test fixture" },
    blockedBy: [],
  },
  {
    slug: "test_fixture_deferred",
    audience: "person",
    kind: "addon",
    launch: "deferred",
    labelKey: "test_fixture_deferred",
    grants: ["person_addon.test_deferred"],
    priceDisplay: "vat_inclusive",
    billing: "subscription",
    price: { status: "open", decision: "test fixture" },
    blockedBy: ["owner_approval"],
  },
];

const OFF_INPUT = {
  paymentsEnabled: undefined,
  provider: undefined,
  mode: undefined,
  secretKey: undefined,
  webhookSecret: undefined,
  publishableKey: undefined,
};

const ACTIVE: BillingConfig = {
  state: "stripe_test",
  paymentsEnabled: true,
  testMode: true,
  mode: "test",
  hasTestSecret: true,
  hasWebhookSecret: true,
  hasPublishableKey: true,
  reason: "ok",
};

describe("catalogue (step 3): person audience + add-on kind, nothing sold", () => {
  it("the real catalogue is the approved first set, every entry DEFERRED, owner-approved VAT-inclusive display prices", () => {
    expect(PERSON_ADDON_CATALOGUE.map((a) => a.slug)).toEqual([
      "person_ai_plus",
      "person_cv_languages",
      "person_ai_cv_bundle",
    ]);
    for (const a of PERSON_ADDON_CATALOGUE) {
      expect(a.launch).toBe("deferred");
      expect(a.billing).toBe("subscription");
      // Owner approval 2026-12-09: decided, VAT included; the figure lives in the display table.
      expect(a.price).toMatchObject({ status: "decided", source: "person_addon_display_prices", vat: "included" });
      expect(personAddOnDisplayPrice(a.slug)).toMatchObject({ currency: "EUR", vat: "included" });
      // Never a Stripe id: the charged price stays env-configured.
      expect(JSON.stringify([a, personAddOnDisplayPrice(a.slug)])).not.toMatch(/price_[A-Za-z0-9]{8,}|STRIPE_/);
      // Owner approval is done; a consumer add-on still waits on its B2C terms.
      expect(a.blockedBy).not.toContain("owner_approval");
      expect(a.blockedBy).toEqual(
        expect.arrayContaining(["b2c_terms", "consumer_order_ui", "consumer_withdrawal_function", "addon_card_and_invoices_access"]),
      );
      // Settled by the owner 2026-12-09 (SELLER_AND_VAT): VAT registration and
      // OSS are never a sales blocker.
      expect(a.blockedBy.filter((b) => /vat|oss/i.test(b))).toEqual([]);
    }
    const price = (slug: string) => personAddOnDisplayPrice(slug);
    // AI Plus EUR 2.99 / month or EUR 24.99 / year; CV languages EUR 2.49; bundle EUR 3.99.
    expect(price("person_ai_plus")).toMatchObject({ monthlyCents: 299, yearlyCents: 2499 });
    expect(price("person_cv_languages")).toMatchObject({ monthlyCents: 249, yearlyCents: null });
    expect(price("person_ai_cv_bundle")).toMatchObject({ monthlyCents: 399, yearlyCents: null });
    expect(getPersonAddOn("test_fixture_addon")).toBeNull();
    expect(isPersonAddOnKey("test_fixture_addon")).toBe(false);
  });

  it("the first set grants only its own capacities (AI allowance, CV translations)", () => {
    expect(getPersonAddOn("person_ai_plus")?.grants).toEqual(["person_addon.ai_allowance_plus"]);
    expect(getPersonAddOn("person_cv_languages")?.grants).toEqual(["person_addon.cv_translations"]);
    expect(getPersonAddOn("person_ai_cv_bundle")?.grants).toEqual([
      "person_addon.ai_allowance_plus",
      "person_addon.cv_translations",
    ]);
    // Both are AI-backed: neither can launch before AI is live and metered per person.
    for (const a of PERSON_ADDON_CATALOGUE) {
      expect(a.blockedBy).toEqual(expect.arrayContaining(["ai_runtime_live", "per_person_ai_meter"]));
    }
    expect(getPersonAddOn("person_cv_languages")?.blockedBy).toEqual(
      expect.arrayContaining(["cv_translation_egress_grant", "cv_translation_rendering"]),
    );
  });

  it("every add-on is a subscription: the withdrawal path refunds and ends subscriptions only (FN-7.31)", () => {
    expect(PERSON_ADDON_CATALOGUE.map((a) => a.billing)).toEqual(PERSON_ADDON_CATALOGUE.map(() => "subscription"));
  });

  it("INVARIANT: an add-on is sellable only with nothing left in blockedBy (real + fixtures)", () => {
    for (const a of [...PERSON_ADDON_CATALOGUE, ...FIXTURE]) {
      if (a.launch === "sellable") expect(a.blockedBy).toEqual([]);
      if (a.blockedBy.length > 0) expect(a.launch).toBe("deferred");
    }
  });

  it("real add-on slugs are known add-on keys, so their rows never read as a base plan", () => {
    for (const a of PERSON_ADDON_CATALOGUE) {
      expect(isPersonAddOnKey(a.slug)).toBe(true);
      expect(productKindOf(a.slug)).toBe("addon");
    }
  });

  it("the real deferred set grants NOTHING, even with the switch on and an active row of the person", () => {
    const out = resolvePersonAddOns({
      personBillingActive: true,
      rows: PERSON_ADDON_CATALOGUE.map((a) => ({
        plan_key: a.slug,
        status: "active",
        provider_subscription_id: `sub_${a.slug}`,
        origin_organization_id: null,
      })),
    });
    expect(out.addOns.size).toBe(0);
    expect(out.grants.size).toBe(0);
    expect(personHasAddOn(out, "person_addon.ai_allowance_plus")).toBe(false);
    expect(personHasAddOn(out, "person_addon.cv_translations")).toBe(false);
  });

  it("the real deferred set never reaches checkout (addon_deferred), even with a price configured", () => {
    for (const a of PERSON_ADDON_CATALOGUE) {
      const v = evaluatePersonAddOnCheckout({ config: ACTIVE, authenticated: true, addOn: a, priceConfigured: true });
      expect(v).toEqual({ ok: false, status: 400, reason: "addon_deferred" });
    }
  });

  it("product kind: plans stay plans, add-ons are add-ons, unknown is null", () => {
    expect(productKindOf("company_pilot")).toBe("plan");
    expect(productKindOf("free_worker")).toBe("plan");
    expect(productKindOf("test_fixture_addon", FIXTURE)).toBe("addon");
    expect(productKindOf("nope")).toBeNull();
  });

  it("an add-on slug never collides with a plan slug, and every add-on is person audience + VAT-inclusive", () => {
    const planSlugs = new Set(PLAN_CATALOGUE.map((p) => p.slug));
    for (const a of [...PERSON_ADDON_CATALOGUE, ...FIXTURE]) {
      expect(planSlugs.has(a.slug)).toBe(false);
      expect(a.audience).toBe("person");
      expect(a.kind).toBe("addon");
      expect(a.priceDisplay).toBe("vat_inclusive");
      for (const g of a.grants) expect(g.startsWith("person_addon.")).toBe(true);
    }
  });

  it("no plan's audience became `person` (organization plans unchanged)", () => {
    for (const p of PLAN_CATALOGUE) expect(p.audience).not.toBe("person");
  });
});

describe("add-on layer (step 2): identity-bound, stacked, never extends", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    plan_key: "test_fixture_addon",
    status: "active",
    provider_subscription_id: "sub_1",
    origin_organization_id: null,
    ...over,
  });

  it("an active sellable add-on of the person's own grants its own namespace only", () => {
    const r = resolvePersonAddOns({ personBillingActive: true, rows: [row()], catalogue: FIXTURE });
    expect([...r.addOns]).toEqual(["test_fixture_addon"]);
    expect(personHasAddOn(r, "person_addon.test_fixture")).toBe(true);
    expect(r.reason).toBe("ok");
  });

  it("the switch off (default) grants nothing, whatever rows exist", () => {
    const r = resolvePersonAddOns({ personBillingActive: false, rows: [row()], catalogue: FIXTURE });
    expect(r.addOns.size).toBe(0);
    expect(r.reason).toBe("person_billing_disabled");
  });

  it("chargeback hold applies to persons", () => {
    const r = resolvePersonAddOns({ personBillingActive: true, rows: [row()], disputeHold: true, catalogue: FIXTURE });
    expect(r.addOns.size).toBe(0);
    expect(r.reason).toBe("dispute_hold");
  });

  it("a full refund / cancel / expiry ends the add-on (non-granting status)", () => {
    for (const status of ["cancelled", "expired", "unpaid", "incomplete", "none", "refunded", null]) {
      const r = resolvePersonAddOns({ personBillingActive: true, rows: [row({ status })], catalogue: FIXTURE });
      expect(r.addOns.size, String(status)).toBe(0);
    }
  });

  it("a row tied to an organization, a manual override, a deferred add-on or an unknown key never grants", () => {
    for (const over of [
      { origin_organization_id: "org-1" },
      { organization_id: "org-1" },
      { provider_subscription_id: "manual_x" },
      { plan_key: "test_fixture_deferred" },
      { plan_key: "company_pilot" },
    ]) {
      const r = resolvePersonAddOns({ personBillingActive: true, rows: [row(over)], catalogue: FIXTURE });
      expect(r.addOns.size, JSON.stringify(over)).toBe(0);
    }
  });

  it("the resolver takes NO role, workspace or organization input (identity only)", () => {
    // The input type has exactly these keys; a role / workspace / organization
    // would have to be added to the signature, which this pin catches.
    const src = resolvePersonAddOns.toString();
    for (const forbidden of ["roles", "audience", "workspace", "subject", "organizationId", "activeRole"]) {
      expect(src).not.toContain(forbidden);
    }
  });

  it("an add-on grant is never a FeatureKey, so entitlementAllows can never be extended by one", () => {
    for (const p of PLAN_CATALOGUE) {
      for (const k of Object.keys(p.entitlements)) expect(k.startsWith("person_addon.")).toBe(false);
    }
  });
});

describe("person switch (step 5): BILLING_PERSON_ENABLED, default OFF, independent of the pilot", () => {
  it("only the exact string 'true' turns it on", () => {
    for (const v of [undefined, "", "false", "TRUE", "1", "yes", " true"]) expect(parsePersonBillingEnabled(v)).toBe(false);
    expect(parsePersonBillingEnabled("true")).toBe(true);
  });

  it("off → an active adapter reads disabled with the explicit reason", () => {
    const off = billingConfigForPerson(ACTIVE, false);
    expect(off.state).toBe("disabled");
    expect(off.reason).toBe("person_billing_disabled");
    expect(billingConfigForPerson(ACTIVE, true)).toBe(ACTIVE);
  });

  it("an adapter that is itself off stays as it is", () => {
    const disabled = resolveBillingConfig(OFF_INPUT);
    expect(billingConfigForPerson(disabled, true)).toBe(disabled);
    expect(billingConfigForPerson(disabled, false)).toBe(disabled);
  });

  it("independent of the organization pilot list in both directions", () => {
    const allOrgs = parsePilotOrganizations("ALL_ORGANIZATIONS");
    // the org pilot fully open does not open person purchases
    expect(billingConfigForSubject(ACTIVE, allOrgs, "11111111-1111-1111-1111-111111111111").state).toBe("stripe_test");
    expect(billingConfigForPerson(ACTIVE, false).state).toBe("disabled");
    // the person switch on does not open an unlisted organization
    expect(billingConfigForPerson(ACTIVE, true).state).toBe("stripe_test");
    expect(billingConfigForSubject(ACTIVE, parsePilotOrganizations(""), "11111111-1111-1111-1111-111111111111").reason).toBe("not_in_pilot");
  });
});

describe("person checkout gate (step 4): no role row, own switch", () => {
  const addOn = FIXTURE[0]!;

  it("switch off → person_billing_disabled first, whatever else holds", () => {
    const r = evaluatePersonAddOnCheckout({
      config: billingConfigForPerson(ACTIVE, false),
      authenticated: false,
      addOn: null,
      priceConfigured: false,
    });
    expect(r).toEqual({ ok: false, status: 403, reason: "person_billing_disabled" });
  });

  it("a person with NO role row is eligible (no roles input exists)", () => {
    const r = evaluatePersonAddOnCheckout({ config: ACTIVE, authenticated: true, addOn, priceConfigured: true });
    expect(r).toEqual({ ok: true, addOnKey: "test_fixture_addon", audience: "person" });
  });

  it("refusals: signed out, unknown, deferred, unpriced, adapter off", () => {
    expect(evaluatePersonAddOnCheckout({ config: ACTIVE, authenticated: false, addOn, priceConfigured: true }))
      .toMatchObject({ ok: false, reason: "not_authenticated" });
    expect(evaluatePersonAddOnCheckout({ config: ACTIVE, authenticated: true, addOn: null, priceConfigured: true }))
      .toMatchObject({ ok: false, reason: "unknown_addon" });
    expect(evaluatePersonAddOnCheckout({ config: ACTIVE, authenticated: true, addOn: FIXTURE[1]!, priceConfigured: true }))
      .toMatchObject({ ok: false, reason: "addon_deferred" });
    expect(evaluatePersonAddOnCheckout({ config: ACTIVE, authenticated: true, addOn, priceConfigured: false }))
      .toMatchObject({ ok: false, reason: "price_not_configured" });
    expect(evaluatePersonAddOnCheckout({ config: resolveBillingConfig(OFF_INPUT), authenticated: true, addOn, priceConfigured: true }))
      .toMatchObject({ ok: false, reason: "payments_disabled" });
  });

  it("the organization checkout gate is unchanged (still needs authority or a role)", () => {
    expect(evaluateCheckoutRequest({
      config: ACTIVE, authenticated: true, planKey: "company_pilot", userRoles: [], isAdmin: false,
      priceConfigured: true, orgBinding: "missing",
    })).toMatchObject({ ok: false, reason: "not_eligible" });
  });
});

describe("buyer type hook (#4046): a person add-on is a consumer purchase, still refused", () => {
  it("add-on + profile → consumer; plans keep business", () => {
    expect(resolveCheckoutBuyerType({ subjectType: "profile", productKind: "addon" })).toBe("consumer");
    expect(resolveCheckoutBuyerType({ subjectType: "profile", productKind: "plan" })).toBe("business");
    expect(resolveCheckoutBuyerType({ subjectType: "profile" })).toBe("business");
    expect(resolveCheckoutBuyerType({ subjectType: "organization", productKind: "addon" })).toBe("business");
    expect(resolveCheckoutBuyerType({ subjectType: "organization" })).toBe("business");
  });

  it("the consumer verdict stays consumer_checkout_not_offered until B2C terms exist", () => {
    expect(evaluatePaidTermsAcceptance({
      acceptedTermsVersion: PAID_SERVICES_TERMS.version,
      businessBuyerConfirmed: true,
      buyerType: resolveCheckoutBuyerType({ subjectType: "profile", productKind: "addon" }),
    })).toEqual({ ok: false, status: 403, reason: "consumer_checkout_not_offered" });
  });
});
