/**
 * Account billing section — RENDER proof for payments production calm v1
 * (2026-09-22). The real async server component, rendered to static markup
 * with the REAL message catalogs and every server collaborator mocked.
 *
 * MEASURED defect: after a paid return (`?billing=success|test_success`)
 * with no `billing_subscriptions` row yet (the webhook still in flight) the
 * section said "No subscription" and offered the Order button AGAIN. Now it
 * withholds the button and says the state is syncing — in every active
 * locale — and returns to the normal offer once the flag is gone or a row
 * exists. Also pinned: the success notice follows the ADAPTER MODE (a live
 * purchase never reads "test-mode … no real money moved").
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { activeLocales, locales } from "@/lib/i18n/config";

const state = vi.hoisted(() => ({
  locale: "en",
  trialEnabled: true,
  config: { state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" },
  portalConfig: { state: "stripe_live", testMode: false },
  ent: {
    effectivePlanKey: "free_organization",
    source: "free",
    subscriptionStatus: null as string | null,
    active: false,
    grace: false,
    enforced: true,
    profileId: "member-2",
    cancelAtPeriodEnd: false,
    currentPeriodEnd: null as string | null,
  },
  subject: {
    subject: { type: "organization", id: "org-1" },
    payerProfileId: "member-2",
    billingAuthority: true,
    role: "owner",
  },
}));

const WEB = join(__dirname, "..", "..");
const catalogs: Record<string, Record<string, unknown>> = {};
const catalog = (loc: string) =>
  (catalogs[loc] ??= JSON.parse(readFileSync(join(WEB, "messages", `${loc}.json`), "utf8")));

/** A `getTranslations`-shaped translator over the REAL catalog subtree; a
 *  missing key renders a VISIBLE marker so the assertions catch it. */
function scoped(loc: string, ns: string) {
  // A dotted namespace ("planBoundary.plans") resolves like next-intl does.
  const root = ns
    .split(".")
    .reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], catalog(loc)) as Record<string, unknown>;
  const lookup = (key: string) =>
    key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], root);
  const t = (key: string, values?: Record<string, string>) => {
    const v = lookup(key);
    if (typeof v !== "string") return `MISSING:${ns}.${key}`;
    return v.replace(/\{(\w+)\}/g, (m, name: string) => values?.[name] ?? m);
  };
  return Object.assign(t, { has: (key: string) => typeof lookup(key) === "string" });
}

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async (ns: string) => scoped(state.locale, ns)),
  getLocale: vi.fn(async () => state.locale),
}));
// The owner's live switch (its own states: lib/commercial/live-payments-flag.test.ts).
const liveSwitch = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/commercial/live-payments-flag", () => ({
  readLiveOrdersOpen: async (s: string) => s !== "stripe_live" || liveSwitch.on,
}));
// The terms are published in these scenarios; the draft case sets it to false.
const termsPublished = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/legal/paid-terms", () => ({
  isPaidTermsPublished: () => termsPublished.on,
  paidOrdersOpen: (c: { testMode: boolean }) => c.testMode || termsPublished.on,
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => state.config,
  getBillingConfigFor: () => state.config,
  getPortalBillingConfig: () => state.portalConfig,
  getPersonBillingConfig: () => profile.config,
  billingTrialEnabled: () => state.trialEnabled,
  // Stripe Tax switch OFF (the default): the section reads no tax evidence.
  billingStripeTaxEnabled: () => false,
}));
vi.mock("@/lib/billing/effective-entitlements", () => ({
  getEffectiveEntitlements: vi.fn(async () => state.ent),
}));
const profile = vi.hoisted(() => ({
  config: { state: "disabled", testMode: false },
  lookup: vi.fn(),
  access: vi.fn(),
}));
const portal = vi.hoisted(() => ({ found: false, payer: false, access: "allowed" }));
vi.mock("@/lib/billing/portal-customer", () => ({
  findOrganizationPortalCustomer: vi.fn(async () =>
    portal.found ? { status: "found", customerId: "cus_payer" } : { status: "absent" },
  ),
  portalCustomerAccess: vi.fn(async (input: { profileOnly?: boolean }) =>
    input.profileOnly ? profile.access(input) : portal.access,
  ),
}));
vi.mock("@/lib/billing/customer-store", () => ({
  findSubjectBillingCustomer: profile.lookup,
  findBillingCustomer: vi.fn(async () =>
    portal.payer ? { status: "found", customerId: "cus_payer" } : { status: "absent" },
  ),
}));
const cancelOnly = vi.hoisted(() => ({ list: [] as { id: string; planKey: string; providerSubscriptionId: string }[] }));
vi.mock("@/lib/billing/own-subscription-cancel", () => ({
  listCancelOnlySubscriptions: vi.fn(async () => ({ status: "ok", subscriptions: cancelOnly.list })),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
const query = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(query.search),
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => state.subject),
}));
// Registry 7.20: the organization's invoices (live Stripe read) are mocked
// here; their own states and authorization are pinned in org-invoices*.test.ts.
const invoiceRead = vi.hoisted(() => ({ result: { state: "not_authorized" } as Record<string, unknown> }));
vi.mock("@/lib/billing/org-invoices", () => ({
  readOrganizationInvoices: vi.fn(async () => invoiceRead.result),
  readPersonInvoices: personal.invoices,
}));
// FN-7.31: the person's add-ons (states and gates: person-addon-account.test.ts).
const personal = vi.hoisted(() => ({ invoices: vi.fn(), account: vi.fn() }));
vi.mock("@/lib/billing/person-addon-account", () => ({ readPersonAddOnAccount: personal.account }));

const offer = vi.hoisted(() => ({
  orderable: ["company_pilot"] as string[],
  rows: [] as { slug: string; name_lt: null; name_en: null; price_eur_monthly: number | null }[] | null,
}));
vi.mock("@/lib/billing/orderable-plans", () => ({ orderablePaidPlanKeys: () => offer.orderable }));
vi.mock("@/lib/marketing/plans", () => ({ getPlans: vi.fn(async () => offer.rows) }));
vi.mock("@/lib/i18n/navigation", async () => {
  const { createElement } = await import("react");
  return { Link: (p: Record<string, unknown>) => createElement("a", p) };
});

import { readOrganizationInvoices } from "@/lib/billing/org-invoices";
import { AccountBillingSection } from "@/components/app/account-billing-section";
import { PLATFORM_OPERATOR } from "@/lib/legal/entity-identity";
import { checkoutRefusalSentence } from "@/components/marketing/test-checkout-button";
import { paidTermsConsentLabels } from "@/lib/billing/paid-terms-labels";

async function render(billingReturn: string | null): Promise<string> {
  const el = await AccountBillingSection({ billingReturn });
  return renderToStaticMarkup(el);
}

beforeEach(() => {
  query.search = "";
  state.locale = "en";
  profile.config = { state: "disabled", testMode: false };
  profile.lookup.mockReset().mockResolvedValue({ status: "found", customerId: "cus_profile" });
  profile.access.mockReset().mockResolvedValue("allowed");
  personal.invoices.mockReset().mockResolvedValue({ state: "list", invoices: [], incomplete: false });
  personal.account.mockReset().mockResolvedValue({ offers: [], withdrawable: [], email: "" });
  state.trialEnabled = true;
  // Figures no plan has: the page must read them, never carry them.
  offer.orderable = ["company_pilot"];
  offer.rows = [
    { slug: "business", name_lt: null, name_en: null, price_eur_monthly: 77 },
    { slug: "org_business", name_lt: null, name_en: null, price_eur_monthly: 177.5 },
  ];
  state.config = { state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" };
  state.ent = {
    ...state.ent,
    source: "free",
    subscriptionStatus: null,
    effectivePlanKey: "free_organization",
    active: false,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: null,
  };
  state.subject = { ...state.subject, billingAuthority: true };
});

describe("personal purchase portal", () => {
  const personalButton = 'data-testid="billing-profile-portal-open"';
  const payerButton = 'data-testid="billing-portal-open"';

  beforeEach(() => {
    const previous = state.subject;
    state.subject = { ...previous, subject: { type: "profile", id: "member-2" }, billingAuthority: true };
    profile.config = { state: "stripe_live", testMode: false };
    return () => {
      state.subject = previous;
      state.portalConfig = { state: "stripe_live", testMode: false };
      portal.payer = false;
    };
  });

  it.each(locales)("%s: has a personal purchase label distinct from the payer action", (locale) => {
    const t = scoped(locale, "accountBilling");
    expect(t.has("manage.personalOpen")).toBe(true);
    expect(t("manage.personalOpen")).not.toBe(t("manage.open"));
  });

  it.each(activeLocales)("%s: both actions remain distinct even outside the organization pilot", async (locale) => {
    state.locale = locale;
    state.config = { ...state.config, state: "disabled" };
    portal.payer = true;
    const html = await render(null);
    const t = scoped(locale, "accountBilling");
    expect(html).toContain(personalButton);
    expect(html).toContain(payerButton);
    expect(html).toContain(t("manage.personalOpen"));
    expect(html).not.toContain(t("disabled"));
    expect(html).not.toContain("cus_");
    expect(html).not.toContain("account-billing-order");
    expect(profile.lookup).toHaveBeenCalledWith({ subject: { type: "profile", id: "member-2" }, testMode: false });
    expect(profile.access).toHaveBeenCalledWith(expect.objectContaining({
      caller: expect.objectContaining({ userId: "member-2" }), customerId: "cus_profile", testMode: false, profileOnly: true,
    }));
  });

  it("only opens a profile in its own mode and shows the test badge", async () => {
    state.config = { ...state.config, state: "disabled" };
    profile.config = { state: "stripe_test", testMode: true };
    expect(await render(null)).not.toContain(personalButton);
    expect(profile.lookup).not.toHaveBeenCalled();
    state.portalConfig = { state: "stripe_test", testMode: true };
    const html = await render(null);
    expect(html).toContain(personalButton);
    expect(html).not.toContain(payerButton);
    expect(html).toContain(scoped("en", "accountBilling")("testBadge"));
    expect(profile.lookup).toHaveBeenCalledWith({ subject: { type: "profile", id: "member-2" }, testMode: true });
  });

  it("does not look up a profile when disabled, read-only, mismatched or in an organization", async () => {
    profile.config.state = "disabled";
    expect(await render(null)).not.toContain(personalButton);
    profile.config.state = "stripe_live";
    expect(renderToStaticMarkup(await AccountBillingSection({ readOnly: true }))).not.toContain(personalButton);
    const own = state.subject;
    for (const context of [
      { ...own, billingAuthority: false }, { ...own, payerProfileId: "other" },
      { ...own, subject: { type: "profile", id: "other" } },
      { ...own, subject: { type: "organization", id: "org-1" } },
    ]) {
      state.subject = context;
      expect(await render(null)).not.toContain(personalButton);
    }
    expect(profile.lookup).not.toHaveBeenCalled();
    expect(profile.access).not.toHaveBeenCalled();
  });

  describe("own add-ons (FN-7.31)", () => {
    const contract = (interval: "month" | "year", grossCents: number) => ({
      seller: PLATFORM_OPERATOR, slug: "person_ai_plus", currency: "EUR" as const, grossCents, vat: "included" as const,
      interval, renewsAutomatically: true as const, withdrawalDays: 14 as const,
    });
    const forSale = {
      offers: [{
        addOn: { slug: "person_ai_plus", labelKey: "person_ai_plus" },
        terms: { slug: "consumer-terms", version: "v1", documentSha256: "a".repeat(64), path: "/legal/consumer" },
        text: {
          termsVersion: "v1", acceptTerms: "FIXTURE-ACCEPT", withdrawalRight: "FIXTURE-RIGHT", immediateStart: "FIXTURE-START",
          products: { person_ai_plus: "FIXTURE-PRODUCT" },
        },
        options: [contract("month", 299), contract("year", 2499)],
      }],
      withdrawable: [],
      email: "",
    };
    const bought = {
      offers: [],
      withdrawable: [{
        id: "row-1", planKey: "person_cv_languages", providerSubscriptionId: "sub_secret", providerCustomerId: "cus_secret",
        until: new Date("2027-01-04T23:59:59Z"), waiting: null as "money" | "receipt" | null,
      }],
      email: "p@example.com",
    };

    it("today: nothing for sale and nothing bought adds NOTHING to the page", async () => {
      profile.config = { state: "disabled", testMode: false };
      const html = await render(null);
      expect(html).not.toContain("person-addon");
      expect(html).not.toContain("account-billing-invoices");
      // The same page when the read itself fails: no trace either.
      personal.account.mockRejectedValueOnce(new Error("down"));
      expect(await render(null)).toBe(html);
    });

    it.each(activeLocales)("%s: the box says product, price with VAT, period, renewal, seller, withdrawal; the button only the order", async (locale) => {
      state.locale = locale;
      personal.account.mockResolvedValue(forSale);
      const html = await render(null);
      const t = scoped(locale, "personAddOns");
      expect(html).not.toContain("MISSING:");
      expect(html).not.toMatch(/\{(price|code|date|addOn|email)\}/);
      const box = html.slice(html.indexOf('data-testid="person-addon-order-person_ai_plus"'));
      for (const words of ["FIXTURE-PRODUCT", "FIXTURE-RIGHT", "FIXTURE-ACCEPT", "FIXTURE-START", t("renews"), PLATFORM_OPERATOR.companyCode, PLATFORM_OPERATOR.vatCode, PLATFORM_OPERATOR.address.street, PLATFORM_OPERATOR.businessEmail]) {
        expect(box).toContain(words);
      }
      expect(box).toMatch(/2[.,]99/);
      expect(box).toMatch(/24[.,]99/);
      expect(box).toContain(`href="/${locale}/legal/consumer"`);
      const button = /<button[^>]*type="submit"[^>]*>([\s\S]*?)<\/button>/.exec(box)!;
      expect(button[1]).toBe(t("order").replace(/'/g, "&#x27;"));
      // Nothing is ticked for the buyer, and nothing can be ordered yet.
      expect(button[0]).toMatch(/\sdisabled=""/);
      expect(box).not.toMatch(/type="checkbox"[^>]*checked/);
      expect(html).not.toContain(scoped(locale, "accountBilling")("disabled"));
    });

    it.each(activeLocales)("%s: what was bought can be withdrawn from until its date, without an id leaving the server", async (locale) => {
      state.locale = locale;
      personal.account.mockResolvedValue(bought);
      const html = await render(null);
      const t = scoped(locale, "personAddOns");
      expect(html).not.toContain("MISSING:");
      expect(html).toContain('data-testid="person-addon-withdraw"');
      expect(html).toContain(t("withdraw.open").replace(/'/g, "&#x27;"));
      expect(html).toContain("2027");
      expect(html).not.toMatch(/sub_secret|cus_secret/);
    });

    it.each(activeLocales)("%s: a withdrawal already stated says what it waits for and can only be finished", async (locale) => {
      state.locale = locale;
      const t = scoped(locale, "personAddOns");
      const own = (key: string) => t(key).replace(/'/g, "&#x27;");
      for (const [waiting, said, other] of [
        ["money", "withdraw.pending", "withdraw.receiptMissing"], ["receipt", "withdraw.receiptMissing", "withdraw.pending"],
      ] as const) {
        personal.account.mockResolvedValue({ ...bought, withdrawable: [{ ...bought.withdrawable[0], until: null, waiting }] });
        const html = await render(null);
        expect(html).not.toContain("MISSING:");
        expect(html).toContain(own(said));
        expect(html).not.toContain(own(other));
        expect(html).toContain('data-testid="person-addon-withdraw-retry"');
        expect(html).toContain(own("withdraw.retry"));
        expect(html).not.toContain('data-testid="person-addon-withdraw-open"');
        expect(html).not.toContain("2027");
      }
    });

    it("withdrawal does not follow the sales switch; read-only and organization views read nothing", async () => {
      profile.config = { state: "disabled", testMode: false };
      personal.account.mockResolvedValue(bought);
      expect(await render(null)).toContain('data-testid="person-addon-withdraw"');
      personal.account.mockClear();
      renderToStaticMarkup(await AccountBillingSection({ readOnly: true }));
      state.subject = { ...state.subject, subject: { type: "organization", id: "org-1" } };
      await render(null);
      state.subject = { ...state.subject, subject: { type: "profile", id: "other" } };
      await render(null);
      expect(personal.account).not.toHaveBeenCalled();
    });

    it("a paid return tells the read that an order was just made", async () => {
      await render("success");
      expect(personal.account).toHaveBeenLastCalledWith(expect.objectContaining({ userId: "member-2", justOrdered: true, testMode: false }));
    });

    it("the person's invoices come from the customer their portal opens; none = no block", async () => {
      expect(await render(null)).not.toContain('data-testid="account-billing-invoices"');
      expect(personal.invoices).toHaveBeenCalledWith({ customerId: "cus_profile", testMode: false });
      personal.invoices.mockResolvedValue({
        state: "list", incomplete: false,
        invoices: [{
          id: "in_1", number: "LM-9", status: "paid", created: 1_766_000_000, currency: "eur", total: 299, tax: 52, amountExcludingTax: 247,
          periodStart: null, periodEnd: null, oneTime: false, hostedInvoiceUrl: "https://invoice.stripe.com/i/x", invoicePdfUrl: null,
        }],
      });
      const html = await render(null);
      expect(html).toContain("LM-9");
      expect(html).not.toContain(scoped("en", "accountBilling")("invoices.coverage"));
      personal.invoices.mockRejectedValueOnce(new Error("down"));
      expect(await render(null)).toContain('data-invoices-state="unknown"');
      profile.config = { state: "disabled", testMode: false };
      personal.invoices.mockClear();
      await render(null);
      expect(personal.invoices).not.toHaveBeenCalled();
    });
  });

  it("missing or unreadable personal evidence leaves the payer's own control intact", async () => {
    portal.payer = true;
    profile.lookup.mockResolvedValueOnce({ status: "absent" }).mockResolvedValueOnce({ status: "needs-migration" })
      .mockRejectedValueOnce(new Error("unavailable"));
    profile.access.mockResolvedValueOnce("refused").mockResolvedValueOnce("error");
    for (let i = 0; i < 5; i++) {
      const html = await render(null);
      expect(html).not.toContain(personalButton);
      expect(html).toContain(payerButton);
    }
    expect(profile.access).toHaveBeenCalledTimes(2);
  });
});

describe("M6: the portal control follows billing authority, not who paid", () => {
  const button = (html: string) => html.includes(JSON.parse(readFileSync(join(WEB, "messages", "en.json"), "utf8")).accountBilling.manage.open);
  it("a billing manager who did not pay sees it; a refused or customer-less one does not", async () => {
    portal.found = true;
    portal.access = "allowed";
    const html = await render(null);
    expect(button(html)).toBe(true);
    expect(html).toContain('data-testid="billing-organization-portal-open"');
    expect(html).not.toContain('data-testid="billing-portal-open"');
    expect(html).not.toContain('data-testid="billing-profile-portal-open"');
    portal.access = "refused";
    expect(button(await render(null))).toBe(false);
    portal.access = "allowed";
    state.subject = { ...state.subject, billingAuthority: false };
    expect(button(await render(null))).toBe(false);
    portal.found = false;
  });
});

describe("whoever still pays reaches the portal, outside the pilot list too", () => {
  const button = (html: string) => html.includes(JSON.parse(readFileSync(join(WEB, "messages", "en.json"), "utf8")).accountBilling.manage.open);
  it("personal workspace during the pilot: the button is there for a payer only, and only while payments run", async () => {
    const before = state.subject;
    state.subject = { ...before, subject: { type: "profile", id: "member-2" }, billingAuthority: true };
    state.config = { ...state.config, state: "disabled" };
    try {
      portal.payer = true;
      portal.access = "allowed";
      expect(button(await render(null))).toBe(true);
      portal.access = "refused";
      expect(button(await render(null))).toBe(false);
      portal.access = "allowed";
      state.portalConfig.state = "disabled";
      expect(button(await render(null))).toBe(false);
      state.portalConfig.state = "stripe_live";
      portal.payer = false;
      expect(button(await render(null))).toBe(false);
    } finally {
      portal.payer = false;
      state.portalConfig.state = "stripe_live";
      state.subject = before;
    }
  });
});

describe("M2: armed billing without published terms says why nothing can be ordered", () => {
  it.each(activeLocales)("%s: a plain sentence for the billing manager, no order button", async (locale) => {
    state.locale = locale;
    termsPublished.on = false;
    try {
      const html = await render(null);
      expect(html).toContain('data-testid="account-billing-orders-closed"');
      expect(html).not.toContain("MISSING:");
      expect(html).not.toContain('data-testid="account-billing-order"');
      state.subject = { ...state.subject, billingAuthority: false };
      expect(await render(null)).not.toContain("account-billing-orders-closed");
    } finally {
      termsPublished.on = true;
    }
    state.subject = { ...state.subject, billingAuthority: true };
    expect(await render(null)).not.toContain("account-billing-orders-closed");
  });
});

describe("the order buttons follow the owner's live switch", () => {
  it.each(activeLocales)("%s: switch off, no order button and a plain sentence; on again, the offer", async (locale) => {
    state.locale = locale;
    liveSwitch.on = false;
    try {
      const html = await render(null);
      expect(html).not.toContain('data-testid="account-billing-order"');
      expect(html).toContain('data-testid="account-billing-payment-closed"');
      expect(html, "the order by request is named").toContain(scoped(locale, "accountPlan")("prepared"));
      // Not the sentence about unpublished terms: they are published here.
      expect(html).not.toContain("account-billing-orders-closed");
      expect(html).not.toContain("MISSING:");
      state.ent = { ...state.ent, source: "subscription", subscriptionStatus: "active", effectivePlanKey: "company_pilot", active: true };
      offer.orderable = ["company_pilot", "company_business"];
      state.ent = { ...state.ent, source: "unknown", subscriptionStatus: null, active: false };
      expect(await render(null), "an unread subscription may be a payer's").not.toContain("account-billing-payment-closed");
      // A payer is never told that no payment method is needed, least of all with a card to fix.
      for (const [subscriptionStatus, active] of [["unpaid", false], ["past_due", true], ["active", true]] as const) {
        state.ent = { ...state.ent, source: active ? "subscription" : "free", subscriptionStatus, grace: subscriptionStatus === "past_due", active };
        const paying = await render(null);
        expect(paying, subscriptionStatus).not.toContain("account-billing-change-plan");
        expect(paying, subscriptionStatus).not.toContain("account-billing-payment-closed");
      }
    } finally {
      liveSwitch.on = true;
    }
    expect(await render(null)).toContain("account-billing-change-plan");
  });
});

describe("a member who may not order is told who does", () => {
  const line = 'data-testid="account-billing-owner-orders"';
  it.each(activeLocales)("%s: with billing on and off, and only while there is no plan", async (locale) => {
    state.locale = locale;
    state.subject = { ...state.subject, billingAuthority: false };
    const html = await render(null);
    expect(html).toContain(line);
    expect(html).not.toContain("MISSING:");
    state.config = { ...state.config, state: "disabled" };
    state.ent = { ...state.ent, source: "billing_disabled" };
    expect(await render(null)).toContain(line);
    state.ent = { ...state.ent, source: "manual_override", effectivePlanKey: "company_business", active: true };
    expect(await render(null)).not.toContain(line);
  });
  it("never to a person who can order, or in the personal workspace", async () => {
    expect(await render(null)).not.toContain(line);
    const before = state.subject;
    state.subject = { ...before, subject: { type: "profile", id: "member-2" }, billingAuthority: true };
    try {
      expect(await render(null)).not.toContain(line);
    } finally {
      state.subject = before;
    }
  });
});

describe("a plan paid by invoice while billing is off", () => {
  it("is named in both views, without the closed-payment sentence", async () => {
    state.config = { ...state.config, state: "disabled" };
    state.ent = { ...state.ent, source: "manual_override", effectivePlanKey: "company_business", active: true, currentPeriodEnd: "2027-12-31T23:59:59.000Z" };
    for (const readOnly of [false, true]) {
      const html = renderToStaticMarkup(await AccountBillingSection({ billingReturn: null, readOnly }));
      expect(html).toContain('data-testid="account-billing-invoice-plan"');
      expect(html).toContain("BUSINESS");
      expect(html).toContain("2027");
      expect(html).not.toContain(scoped("en", "accountBilling")("disabled"));
    }
  });

  it("no invoice block says that payments are off or that no payment account exists; card invoices stay", async () => {
    state.ent = { ...state.ent, source: "manual_override", effectivePlanKey: "company_pilot", active: true, currentPeriodEnd: "2027-12-31T23:59:59.000Z" };
    try {
      for (const result of [{ state: "billing_off" }, { state: "no_customer" }]) {
        invoiceRead.result = result;
        expect(await render(null), result.state).not.toContain('data-testid="account-billing-invoices"');
      }
      for (const result of [{ state: "list", invoices: [], incomplete: false }, { state: "unknown" }]) {
        invoiceRead.result = result;
        expect(await render(null), result.state).toContain('data-testid="account-billing-invoices"');
      }
    } finally {
      invoiceRead.result = { state: "not_authorized" };
    }
  });
});

describe("a refused order says why (checkoutRefusalSentence)", () => {
  it.each(activeLocales)("%s: four refusals and the unconfirmed VAT number each have their own sentence", async (locale) => {
    state.locale = locale;
    const labels = await paidTermsConsentLabels();
    const own = ["live_not_enabled", "subscription_exists", "terms_version_stale", "billing_tax_payment_open"]
      .map((reason) => checkoutRefusalSentence(reason, labels));
    const all = [...own, labels.vatUnconfirmed, labels.vatContinue, labels.checkoutError];
    expect(new Set(all).size).toBe(all.length);
    for (const s of all) {
      expect(s).toBeTruthy();
      expect(s).not.toMatch(/MISSING:|\{|^\[EN\]/);
    }
    expect(own[3]).toContain("45");
    // The same promise as the other open payment: it expires, and only THEN can one order.
    const open = scoped(locale, "billingTest")("openForOtherPlan", { minutes: "45" });
    const middle = open.slice(open.indexOf(".") + 1, open.indexOf(";") + 1).trim();
    expect(middle).toContain("45");
    expect(own[3]).toContain(middle);
    expect(checkoutRefusalSentence("billing_tax_changed", labels), "no payment is open then: a retry may work").toBeNull();
    expect(checkoutRefusalSentence("price_mismatch", labels)).toBeNull();
  });
});

describe("the organization's invoices sit inside the billing section (registry 7.20)", () => {
  const paid = {
    id: "in_1",
    number: "LM-0001",
    created: 1_761_200_000,
    periodStart: null,
    periodEnd: null,
    amountExcludingTax: 100,
    tax: 0,
    total: 100,
    currency: "eur",
    status: "paid",
    hostedInvoiceUrl: "https://invoice.stripe.com/i/x",
    invoicePdfUrl: "https://pay.stripe.com/invoice/x/pdf",
  };
  it("a billing manager sees the list in every active locale, from the real catalog", async () => {
    invoiceRead.result = { state: "list", invoices: [paid], incomplete: false };
    try {
      for (const loc of activeLocales) {
        state.locale = loc;
        const html = await render(null);
        expect(html, loc).toContain('data-testid="account-billing-invoices"');
        expect(html, loc).toContain('data-invoice-status="paid"');
        expect(html, loc).toContain("LM-0001");
        expect(html, loc).toContain("https://pay.stripe.com/invoice/x/pdf");
        expect(html, loc).not.toContain("MISSING:");
      }
    } finally {
      invoiceRead.result = { state: "not_authorized" };
    }
  });
  it("the scoped plan view never reads or renders invoice history, even for a manager", async () => {
    vi.mocked(readOrganizationInvoices).mockClear();
    const html = renderToStaticMarkup(await AccountBillingSection({ readOnly: true }));
    expect(readOrganizationInvoices).not.toHaveBeenCalled();
    expect(html).not.toContain('data-testid="account-billing-invoices"');
  });
  it("a member without billing authority sees no invoice block at all", async () => {
    invoiceRead.result = { state: "not_authorized" };
    expect(await render(null)).not.toContain('data-testid="account-billing-invoices"');
  });
  it("billing off still states why no invoices are shown (not 'none')", async () => {
    state.config = { state: "disabled", reason: "off", testMode: false, paymentsEnabled: false, mode: "off" } as never;
    invoiceRead.result = { state: "billing_off" };
    try {
      const html = await render(null);
      expect(html).toContain('data-invoices-state="billing_off"');
      expect(html).not.toContain("MISSING:");
    } finally {
      invoiceRead.result = { state: "not_authorized" };
    }
  });
});

describe("the paid return with no row yet", () => {
  it("withholds the Order button and shows the syncing notice — never 'No subscription' + a second Order", async () => {
    for (const flag of ["success", "test_success"]) {
      const html = await render(flag);
      expect(html, flag).toContain('data-testid="account-billing-syncing"');
      expect(html, flag).not.toContain('data-testid="account-billing-order"');
      expect(html, flag).not.toContain(catalog("en").accountBilling!["none" as never]);
      expect(html, flag).not.toContain("MISSING:");
    }
  });

  it("renders the syncing sentence from the REAL catalog in every active locale (no raw key, no [EN] shell)", async () => {
    for (const loc of activeLocales) {
      state.locale = loc;
      const html = await render("success");
      const expected = (catalog(loc).accountBilling as { returned: { syncing: string } }).returned.syncing;
      expect(expected, loc).toBeTruthy();
      expect(expected, loc).not.toMatch(/^\[EN\]/);
      expect(html, loc).toContain(expected.replace(/&/g, "&amp;").replace(/'/g, "&#x27;"));
      expect(html, loc).not.toContain("MISSING:");
    }
  });
});

describe("Paid Services Terms + business buyer before the order (OI-188)", () => {
  it("LIVE with the terms still a draft: no order button and no link to them (OI-192)", async () => {
    state.locale = "en";
    termsPublished.on = false;
    try {
      const html = await render(null);
      expect(html).not.toContain('data-testid="account-billing-order"');
      expect(html).not.toContain("/legal/terms#");
      expect(html).not.toContain("MISSING:");
    } finally {
      termsPublished.on = true;
    }
  });

  it("both checkboxes render from the REAL catalog in every active locale, the terms link carries the locale, and the Order button starts disabled", async () => {
    for (const loc of activeLocales) {
      state.locale = loc;
      const html = await render(null);
      const c = catalog(loc).paidTermsConsent as Record<string, string>;
      for (const key of ["terms", "termsLink", "business", "required", "addVat", "billingAddress", "country", "street", "city", "postCode", "vatNumber", "vatHint", "vatError", "replaceVat", "checkoutError", "changeError", "vatUnavailable", "vatCorrection", "pendingDowngrade", "scheduleUnknown"]) {
        expect(c[key], `${loc}.${key}`).toBeTruthy();
        expect(c[key], `${loc}.${key}`).not.toMatch(/^\[EN\]/);
      }
      expect(html, loc).toContain('data-testid="paid-terms-accept-company_pilot"');
      expect(html, loc).toContain('data-testid="paid-terms-business-company_pilot"');
      expect(html, loc).toContain('data-testid="checkout-vat-toggle-company_pilot"');
      expect(html, loc).toContain(c.addVat);
      expect(html, loc).not.toContain('name="vatNumber"');
      expect(html, loc).toContain(`href="/${loc}/legal/terms#paid-services-terms"`);
      expect(html, loc).toMatch(/<button[^>]*disabled=""[^>]*data-testid="test-checkout-company_pilot"/);
      expect(html, loc).not.toContain("MISSING:");
    }
  });
});

describe("paid from the first day (owner 2026-10-21)", () => {
  it("with the trial switched off the order area says the first month is charged today, in every active locale", async () => {
    state.trialEnabled = false;
    for (const locale of activeLocales) {
      state.locale = locale;
      const html = await render(null);
      expect(html, locale).toContain('data-testid="account-billing-order"');
      expect(html, locale).toContain('data-testid="billing-charged-today"');
      expect(html, locale).not.toContain("MISSING:");
    }
  });
  it("with the trial on, the notice is absent", async () => {
    const html = await render(null);
    expect(html).not.toContain('data-testid="billing-charged-today"');
  });
});

describe("the calm baseline stays", () => {
  it("no return flag → the normal offer: 'No subscription' + the Order button, no syncing notice", async () => {
    const html = await render(null);
    expect(html).toContain('data-testid="account-billing-order"');
    expect(html).not.toContain('data-testid="account-billing-syncing"');
  });

  it("the retired pilot pass withholds nothing: the order is gated only by subject, subscription and sync state (FN-7.6)", async () => {
    const html = await render(null);
    expect(html).toContain('data-testid="account-billing-order"');
    const src = readFileSync(join(__dirname, "..", "..", "components", "app", "account-billing-section.tsx"), "utf8");
    expect(src).not.toContain("billingPilotPassEnabled");
  });

  it("a cancelled return (live or test) keeps the Order button — nothing was bought", async () => {
    for (const flag of ["cancelled", "test_cancelled"]) {
      const html = await render(flag);
      expect(html, flag).toContain('data-testid="account-billing-order"');
      expect(html, flag).not.toContain('data-testid="account-billing-syncing"');
      expect(html, flag).toContain('data-return="' + flag + '"');
    }
  });

  it("once the row exists (subscription source) the plan renders and neither the Order button nor the syncing notice does", async () => {
    state.ent = { ...state.ent, source: "subscription", subscriptionStatus: "active", effectivePlanKey: "company_pilot", active: true };
    const html = await render("success");
    expect(html).toContain('data-testid="account-billing-plan"');
    expect(html).not.toContain('data-testid="account-billing-order"');
    expect(html).not.toContain('data-testid="account-billing-syncing"');
  });

  it("an incomplete row is the route's own refusal, not a sync wait: no Order button, no syncing notice", async () => {
    state.ent = { ...state.ent, source: "free", subscriptionStatus: "incomplete" };
    const html = await render("success");
    expect(html).not.toContain('data-testid="account-billing-order"');
    expect(html).not.toContain('data-testid="account-billing-syncing"');
  });
});

describe("the success notice follows the adapter mode", () => {
  it("live: the live sentence, never 'test-mode … no real money moved'", async () => {
    const html = await render("success");
    const en = catalog("en").accountBilling as { returned: { success: string; successLive: string } };
    expect(html).toContain(en.returned.successLive.replace(/'/g, "&#x27;"));
    expect(html).not.toContain("No real money moved");
  });

  it("test: the no-real-money sentence + the no-real-charges badge", async () => {
    state.config = { state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" };
    const html = await render("test_success");
    expect(html).toContain("No real money moved");
    expect(html).toContain("No real charges");
  });
});

describe("refresh billing status control", () => {
  const REFRESH = 'data-testid="billing-refresh-button"';

  it("shown while syncing (paid return, no row yet) for a person with billing authority", async () => {
    const html = await render("success");
    expect(html).toContain(REFRESH);
    expect(html).not.toContain("MISSING:");
    // the Order button stays withheld: the control never re-opens ordering
    expect(html).not.toContain('data-testid="account-billing-order"');
  });

  it("shown for a still-incomplete row", async () => {
    state.ent = { ...state.ent, source: "free", subscriptionStatus: "incomplete" };
    expect(await render(null)).toContain(REFRESH);
  });

  it("absent without billing authority, even while syncing", async () => {
    state.subject = { ...state.subject, billingAuthority: false };
    expect(await render("success")).not.toContain(REFRESH);
  });

  it("absent in the calm baseline (no flag, no row) and for an active subscription: the flag is only a redirect", async () => {
    expect(await render(null)).not.toContain(REFRESH);
    state.ent = { ...state.ent, source: "subscription", subscriptionStatus: "active", effectivePlanKey: "company_pilot", active: true };
    expect(await render("success")).not.toContain(REFRESH);
  });

  it("absent while billing is disabled", async () => {
    state.config = { state: "disabled", reason: "payments_disabled", testMode: false, paymentsEnabled: false, mode: "off" };
    expect(await render("success")).not.toContain(REFRESH);
  });

  it("renders real copy in every active locale (no raw key, no [EN] shell)", async () => {
    for (const loc of activeLocales) {
      state.locale = loc;
      const html = await render("success");
      const refresh = (catalog(loc).accountBilling as { refresh: Record<string, string> }).refresh;
      for (const k of ["cta", "working", "updated", "alreadyCurrent", "notFound", "tryLater", "hint"]) {
        expect(refresh[k], `${loc}.${k}`).toBeTruthy();
        expect(refresh[k], `${loc}.${k}`).not.toMatch(/^\[EN\]/);
      }
      expect(html, loc).toContain(refresh.cta.replace(/&/g, "&amp;"));
      expect(html, loc).not.toContain("MISSING:");
    }
  });
});

describe("cancelled at period end (registry 7.18, 2026-10-21)", () => {
  const paidUntil = (end: string | null) => {
    state.ent = {
      ...state.ent,
      source: "subscription",
      subscriptionStatus: "active",
      effectivePlanKey: "company_pilot",
      active: true,
      cancelAtPeriodEnd: true,
      currentPeriodEnd: end,
    };
  };

  it("says the plan stays active until the period end, with the date, in every active locale", async () => {
    for (const loc of activeLocales) {
      state.locale = loc;
      paidUntil("2026-11-21T10:00:00Z");
      const html = await render(null);
      expect(html, loc).toContain('data-testid="account-billing-ends-on"');
      expect(html, loc).toContain("2026");
      expect(html, loc).not.toContain("{date}");
      expect(html, loc).not.toContain("MISSING:");
    }
  });

  it("without a reported date it still says it will not renew", async () => {
    paidUntil(null);
    const html = await render(null);
    expect(html).toContain('data-testid="account-billing-ends-on"');
    expect(html).toContain(String((catalog("en").accountBilling as Record<string, unknown>).endsAtPeriodEnd));
  });

  it("is absent for a renewing subscription and once the plan no longer entitles", async () => {
    paidUntil("2026-11-21T10:00:00Z");
    state.ent = { ...state.ent, cancelAtPeriodEnd: false };
    expect(await render(null)).not.toContain('data-testid="account-billing-ends-on"');
    paidUntil("2026-11-21T10:00:00Z");
    state.ent = { ...state.ent, active: false, subscriptionStatus: "cancelled" };
    expect(await render(null)).not.toContain('data-testid="account-billing-ends-on"');
  });
});

describe("a payer who left the organization", () => {
  it("gets a cancel-only button for their own subscription: no portal, no provider id", async () => {
    cancelOnly.list = [{ id: "row-1", planKey: "company_pilot", providerSubscriptionId: "sub_secret" }];
    try {
      const html = await render(null);
      expect(html).toContain('data-testid="billing-cancel-own"');
      expect(html).not.toContain("sub_secret");
    } finally {
      cancelOnly.list = [];
    }
    expect(await render(null)).not.toContain('data-testid="billing-cancel-own"');
  });
});

describe("the order buttons say the monthly price and only orderable plans are offered", () => {
  it("every active locale: the plan row's figure, excluding VAT, on the button itself", async () => {
    offer.orderable = ["company_pilot", "company_business"];
    for (const loc of activeLocales) {
      state.locale = loc;
      const html = await render(null);
      const buttons = [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1]);
      expect(buttons.filter((b) => /\b77\b/.test(b)), loc).toHaveLength(1);
      expect(buttons.filter((b) => /177[.,]5/.test(b)), loc).toHaveLength(1);
      expect(html, loc).not.toContain("MISSING:");
      expect(html, loc).not.toContain("{price}");
    }
    state.locale = "en";
    expect(await render(null)).toContain("€77/month excl. VAT");
  });

  it("a plan that is not configured is not offered; with none there is no order box", async () => {
    offer.orderable = ["company_business"];
    const one = await render(null);
    expect(one).toContain('data-testid="account-billing-order"');
    expect(one).not.toContain("Activate the START plan");
    offer.orderable = [];
    const none = await render(null);
    expect(none).not.toContain('data-testid="account-billing-order"');
    expect(none).not.toContain('data-testid="account-billing-plans-unread"');
  });

  it("a plan list that could not be read says so instead of offering nothing", async () => {
    offer.orderable = [];
    offer.rows = null;
    const html = await render(null);
    expect(html).not.toContain('data-testid="account-billing-order"');
    expect(html).toContain('data-testid="account-billing-plans-unread"');
  });
});

describe("a public pricing link points only to an available organization action", () => {
  beforeEach(() => {
    offer.orderable = ["company_pilot", "company_business", "company_premium"];
    offer.rows?.push({ slug: "org_premium", name_lt: null, name_en: null, price_eur_monthly: 997 });
  });

  it.each([["START", "company_pilot"], ["BUSINESS", "company_business"], ["PREMIUM", "company_premium"]])(
    "%s highlights the intended offer without hiding alternatives or accepting terms",
    async (code, key) => {
      query.search = "plan=" + code;
      const html = await render(null);
      expect(html.match(/data-pricing-target=/g)).toHaveLength(1);
      const group = html.split(`data-pricing-target="${code}"`)[1]?.split("</form>")[0];
      expect(group).toContain(`data-testid="test-checkout-${key}"`);
      expect(group).toContain(`data-testid="paid-terms-accept-${key}"`);
      expect(group).toContain(`data-testid="paid-terms-business-${key}"`);
      expect(group).not.toContain("checked=");
      expect(group).toMatch(/<button[^>]*disabled/);
      for (const other of offer.orderable) expect(html.split(`data-testid="test-checkout-${other}"`)).toHaveLength(2);
    },
  );

  it.each(["", "plan=unknown", "plan=business", "plan=PREMIUM&plan=START", "plan=START&billing=portal_return", "plan=START&org=org-1"])(
    "ignores an absent or ambiguous selection (%s)",
    async (search) => {
      query.search = search;
      expect(await render(null)).not.toContain("data-pricing-target");
    },
  );

  it("cannot expose a hidden or read-only order or label the keep-current-plan action", async () => {
    query.search = "plan=PREMIUM";
    expect(renderToStaticMarkup(await AccountBillingSection({ readOnly: true }))).not.toContain("data-pricing-target");
    offer.orderable = ["company_pilot"];
    expect(await render(null)).not.toContain("data-pricing-target");
    offer.orderable.push("company_premium");
    state.ent = { ...state.ent, source: "subscription", subscriptionStatus: "active", active: true, effectivePlanKey: "company_premium" };
    expect(await render(null)).not.toContain("data-pricing-target");
    query.search = "plan=START";
    expect(await render(null)).toContain('data-pricing-target="START"');
    state.subject = { ...state.subject, billingAuthority: false };
    expect(await render(null)).not.toContain("data-pricing-target");
  });
});
