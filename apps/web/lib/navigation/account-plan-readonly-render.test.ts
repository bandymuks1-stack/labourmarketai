/**
 * The organization-scoped plan view (`/dashboard/account?org=…#account-plan`,
 * where a plan-limit refusal leads) — RENDER proof with the REAL catalogs.
 *
 * The read-only view names the plan the gate applies (subscription, manual
 * override or the free plan), always by its localized name, never by its raw
 * key. The free fallback is also what a failed subscription read yields
 * (OI-140, owner); like the gate, this view shows Free then. It offers no order,
 * refresh or portal control. The plain account view is unchanged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { activeLocales } from "@/lib/i18n/config";
import type { OpenNeedsUsageView } from "@/lib/billing/open-needs-usage";

const state = vi.hoisted(() => ({
  locale: "en",
  ordersOpen: true,
  billingAuthority: true,
  orderable: ["company_pilot"] as string[],
  ent: {
    effectivePlanKey: "free_organization",
    source: "free",
    subscriptionStatus: null as string | null,
    active: false,
    grace: false,
    enforced: true,
    profileId: "member-2",
    cancelAtPeriodEnd: false,
    currentPeriodEnd: null as string | null, disputeHold: null as "open" | "lost_unpaid" | null,
  },
}));

const WEB = join(__dirname, "..", "..");
const catalogs: Record<string, Record<string, unknown>> = {};
const catalog = (loc: string) =>
  (catalogs[loc] ??= JSON.parse(readFileSync(join(WEB, "messages", `${loc}.json`), "utf8")));
const at = (o: unknown, path: string) =>
  path.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);

/** A `getTranslations`-shaped translator (with `has`) over the REAL catalog;
 *  a missing key renders a VISIBLE marker. */
function scoped(loc: string, ns: string) {
  const root = at(catalog(loc), ns);
  const t = (key: string, values?: Record<string, string | number>) => {
    const v = at(root, key);
    if (typeof v !== "string") return `MISSING:${ns}.${key}`;
    return v.replace(/\{(\w+)\}/g, (m, name: string) => (values?.[name] ?? m).toString());
  };
  t.has = (key: string) => typeof at(root, key) === "string";
  return t;
}

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async (ns: string) => scoped(state.locale, ns)),
  getLocale: vi.fn(async () => state.locale),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" }),
  getBillingConfigFor: () => ({ state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" }),
  getPortalBillingConfig: () => ({ state: "stripe_live", testMode: false }),
  billingTrialEnabled: () => true,
  billingStripeTaxEnabled: () => false,
}));
vi.mock("@/lib/commercial/live-payments-flag", () => ({ readLiveOrdersOpen: async () => true }));
vi.mock("@/lib/legal/paid-terms", async (original) => ({
  ...(await original<typeof import("@/lib/legal/paid-terms")>()),
  paidOrdersOpen: () => state.ordersOpen,
}));
vi.mock("@/lib/billing/effective-entitlements", () => ({
  getEffectiveEntitlements: vi.fn(async () => state.ent),
}));
vi.mock("@/lib/billing/portal-customer", () => ({
  findOrganizationPortalCustomer: vi.fn(async () => ({ status: "absent" })),
  portalCustomerAccess: vi.fn(async () => "allowed"),
}));
vi.mock("@/lib/billing/customer-store", () => ({
  findBillingCustomer: vi.fn(async () => ({ status: "absent" })),
}));
vi.mock("@/lib/billing/own-subscription-cancel", () => ({
  listCancelOnlySubscriptions: vi.fn(async () => ({ status: "ok", subscriptions: [] })),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => ({
    subject: { type: "organization", id: "org-1" },
    payerProfileId: "member-2",
    billingAuthority: state.billingAuthority,
    role: "owner",
  })),
}));
vi.mock("@/lib/billing/orderable-plans", () => ({ orderablePaidPlanKeys: () => state.orderable }));
vi.mock("@/lib/marketing/plans", () => ({
  getPlans: vi.fn(async () => [{ slug: "business", name_lt: null, name_en: null, price_eur_monthly: 77 }]),
}));
vi.mock("@/lib/i18n/navigation", async () => {
  const { createElement } = await import("react");
  return { Link: (p: Record<string, unknown>) => createElement("a", p) };
});

import { AccountBillingSection } from "@/components/app/account-billing-section";

const AT_LIMIT: OpenNeedsUsageView = { visible: true, used: 1, limit: 1, remaining: 0, atLimit: true, next: "upgrade" };

async function render(readOnly: boolean, openNeedsUsage: OpenNeedsUsageView | null = null): Promise<string> {
  return renderToStaticMarkup(await AccountBillingSection({ billingReturn: null, readOnly, openNeedsUsage }));
}

beforeEach(() => {
  state.locale = "en";
  state.ordersOpen = true;
  state.billingAuthority = true;
  state.orderable = ["company_pilot"];
  state.ent = { ...state.ent, source: "free", effectivePlanKey: "free_organization", subscriptionStatus: null, active: false };
});

describe("the org-scoped plan view names the plan the gate applies", () => {
  // PR #3922 coordinator decision: the resolver answers its free fallback both
  // when the organization really has no subscription AND when the subscription
  // read FAILED, and does not say which (OI-140, owner). The booking / need
  // gate that sent the person here already treats that case as free, so this
  // view is consistent with it: "Organization Free" and the measured use.
  it("the free plan is named by its localized name, with its use — in every active locale", async () => {
    for (const loc of activeLocales) {
      state.locale = loc;
      const html = await render(true, AT_LIMIT);
      expect(html, loc).toContain('data-testid="account-billing-effective-plan"');
      expect(html, loc).toContain('data-plan-key="free_organization"');
      expect(html, loc).toContain(at(catalog(loc), "planBoundary.plans.free_organization") as string);
      expect(html, loc).toContain('data-testid="account-billing-open-needs-usage"');
      expect(html, loc).not.toContain(">free_organization<");
      expect(html, loc).not.toContain("MISSING:");
      // Still read-only: no order control.
      expect(html, loc).not.toContain('data-testid="account-billing-order"');
    }
    state.locale = "en";
    expect(await render(true, AT_LIMIT)).toContain("Plan: Organization Free");
  });

  it("the free plan with a count the gate could not read shows no usage line", async () => {
    const html = await render(true, { visible: true, used: 0, limit: 1, remaining: 0, atLimit: true, next: "upgrade" });
    expect(html).toContain("Plan: Organization Free");
    expect(html).not.toContain('data-testid="account-billing-open-needs-usage"');
    expect(html).not.toContain("0 of 1 used");
  });

  it("a plan READ from a row (manual override) is named by its localized name, with its use, in every active locale", async () => {
    for (const loc of activeLocales) {
      state.locale = loc;
      state.ent = { ...state.ent, source: "manual_override", effectivePlanKey: "company_pilot", active: true };
      const html = await render(true, AT_LIMIT);
      const plan = at(catalog(loc), "planBoundary.plans.company_pilot") as string;
      expect(html, loc).toContain('data-testid="account-billing-effective-plan"');
      expect(html, loc).toContain('data-plan-key="company_pilot"');
      expect(html, loc).toContain(plan);
      expect(html, loc).toContain('data-testid="account-billing-open-needs-usage"');
      expect(html, loc).not.toContain(">company_pilot<");
      expect(html, loc).not.toContain("MISSING:");
      expect(html, loc).not.toContain('data-testid="account-billing-order"');
    }
    state.locale = "en";
    expect(await render(true, AT_LIMIT)).toContain("Active positions: 1 of 1 used · 0 remaining");
  });

  it("a count the gate could not read (fail-closed: 0 of 1, at limit) shows no usage line, never '0 of 1 used'", async () => {
    state.ent = { ...state.ent, source: "manual_override", effectivePlanKey: "company_pilot", active: true };
    const html = await render(true, { visible: true, used: 0, limit: 1, remaining: 0, atLimit: true, next: "upgrade" });
    expect(html).toContain("Plan: START");
    expect(html).not.toContain('data-testid="account-billing-open-needs-usage"');
    expect(html).not.toContain("0 of 1 used");
  });

  it("an unknown plan key names nothing — never the raw key", async () => {
    state.ent = { ...state.ent, source: "manual_override", effectivePlanKey: "mystery_plan", active: true };
    expect(await render(true, AT_LIMIT)).not.toContain("mystery_plan");
    state.ent = { ...state.ent, source: "subscription", subscriptionStatus: "active", effectivePlanKey: "mystery_plan", active: true };
    const html = await render(false, AT_LIMIT);
    expect(html).not.toContain("mystery_plan");
    expect(html).not.toContain('data-testid="account-billing-plan"');
  });

  it("the plain account view is unchanged: 'No subscription' and the order control", async () => {
    const html = await render(false, AT_LIMIT);
    expect(html).not.toContain('data-testid="account-billing-effective-plan"');
    expect(html).not.toContain('data-testid="account-billing-open-needs-usage"');
    expect(html).toContain(at(catalog("en"), "accountBilling.none") as string);
    expect(html).toContain('data-testid="account-billing-order"');
  });

  it("a plan paid by invoice: its name and last day, no card order beside it, in every active locale", async () => {
    state.ent = { ...state.ent, source: "manual_override", effectivePlanKey: "company_business", active: true, cancelAtPeriodEnd: true, currentPeriodEnd: "2027-12-31T23:59:59.000Z", disputeHold: "lost_unpaid" };
    for (const loc of activeLocales) {
      state.locale = loc;
      const html = await render(false);
      expect(html, loc).toContain('data-testid="account-billing-invoice-plan"');
      expect(html, loc).toContain(at(catalog(loc), "planBoundary.plans.company_business") as string);
      expect(html, loc).toContain("2027");
      expect(html, loc).not.toContain("MISSING:");
      expect(html, loc).not.toContain('data-testid="account-billing-order"');
      expect(html, loc).not.toContain(at(catalog(loc), "accountBilling.none") as string);
      expect(html, loc).not.toContain("account-billing-dispute-hold");
    }
  });

  it("a LIVE account shows no order control while the paid terms are a draft (OI-192)", async () => {
    state.ordersOpen = false;
    const html = await render(false, AT_LIMIT);
    expect(html).toContain(at(catalog("en"), "accountBilling.none") as string);
    expect(html).not.toContain('data-testid="account-billing-order"');
  });

  it("a subscribed organization keeps the subscription view, its plan by localized name in every active locale", async () => {
    state.ent = { ...state.ent, source: "subscription", subscriptionStatus: "active", effectivePlanKey: "company_pilot", active: true };
    for (const loc of activeLocales) {
      state.locale = loc;
      const html = await render(true, AT_LIMIT);
      expect(html, loc).toContain('data-testid="account-billing-plan"');
      expect(html, loc).toContain(at(catalog(loc), "planBoundary.plans.company_pilot") as string);
      expect(html, loc).not.toContain(">company_pilot<");
      expect(html, loc).not.toContain('data-testid="account-billing-effective-plan"');
    }
  });
});

describe("the org-scoped plan view leads to the order / manage view", () => {
  const door = (html: string) => {
    const all = [...html.matchAll(/<a [^>]*data-testid="account-billing-open-plan"[^>]*>([^<]*)<\/a>/g)];
    expect(all.length).toBeLessThanOrEqual(1);
    return all[0] ? { tag: all[0][0], label: all[0][1] } : null;
  };

  it("one button to choose a plan, in every active locale", async () => {
    for (const loc of activeLocales) {
      state.locale = loc;
      const link = door(await render(true, AT_LIMIT));
      expect(link?.label, loc).toBe(at(catalog(loc), "accountBilling.manage.choosePlan"));
      expect(link?.tag, loc).toContain('href="/dashboard/account#account-plan"');
    }
  });

  it("a subscribed organization's button manages the subscription", async () => {
    state.ent = { ...state.ent, source: "subscription", subscriptionStatus: "active", effectivePlanKey: "company_pilot", active: true };
    expect(door(await render(true))?.label).toBe("Manage subscription");
  });

  it("no button without billing authority, for a VIP organization, or when nothing can be ordered", async () => {
    state.billingAuthority = false;
    expect(door(await render(true))).toBeNull();
    state.billingAuthority = true;
    state.orderable = [];
    expect(door(await render(true))).toBeNull();
    state.orderable = ["company_pilot"];
    state.ent = { ...state.ent, source: "vip" };
    expect(door(await render(true))).toBeNull();
  });

  it("no button to order by card for an organization that pays its plan by invoice", async () => {
    state.ent = { ...state.ent, source: "manual_override", effectivePlanKey: "company_pilot", active: true };
    expect(door(await render(true))).toBeNull();
  });

  it("closed orders are said here too, and the order view itself has no such button", async () => {
    state.ordersOpen = false;
    const html = await render(true);
    expect(html).toContain('data-testid="account-billing-orders-closed"');
    expect(door(html)).toBeNull();
    state.ordersOpen = true;
    expect(door(await render(false))).toBeNull();
  });
});
