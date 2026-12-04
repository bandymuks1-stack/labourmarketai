/**
 * The organization-scoped plan view (`/dashboard/account?org=…#account-plan`,
 * where a plan-limit refusal leads) — RENDER proof with the REAL catalogs.
 *
 * Defect (PR #3922 review): a FREE organization that hit its active-position
 * limit followed "Your plan" and read only "No subscription". The read-only
 * view now names the EFFECTIVE plan (Organization Free) and the
 * active-position use the submit gate enforces, in every active locale, and
 * still offers no order, refresh or portal control. The plain account view is
 * unchanged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { activeLocales } from "@/lib/i18n/config";
import type { OpenNeedsUsageView } from "@/lib/billing/open-needs-usage";

const state = vi.hoisted(() => ({
  locale: "en",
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
  billingTrialEnabled: () => true,
  billingPilotPassEnabled: () => false,
  billingStripeTaxEnabled: () => false,
}));
vi.mock("@/lib/billing/effective-entitlements", () => ({
  getEffectiveEntitlements: vi.fn(async () => state.ent),
}));
vi.mock("@/lib/billing/customer-store", () => ({
  findBillingCustomer: vi.fn(async () => ({ status: "absent" })),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => ({
    subject: { type: "organization", id: "org-1" },
    payerProfileId: "member-2",
    billingAuthority: true,
    role: "owner",
  })),
}));

import { AccountBillingSection } from "@/components/app/account-billing-section";

const AT_LIMIT: OpenNeedsUsageView = { visible: true, used: 1, limit: 1, remaining: 0, atLimit: true, next: "upgrade" };

async function render(readOnly: boolean, openNeedsUsage: OpenNeedsUsageView | null = null): Promise<string> {
  return renderToStaticMarkup(await AccountBillingSection({ billingReturn: null, readOnly, openNeedsUsage }));
}

beforeEach(() => {
  state.locale = "en";
  state.ent = { ...state.ent, source: "free", effectivePlanKey: "free_organization", subscriptionStatus: null, active: false };
});

describe("the org-scoped plan view of a free organization", () => {
  it("names the effective plan and the active-position use — not 'No subscription' — in every active locale", async () => {
    for (const loc of activeLocales) {
      state.locale = loc;
      const html = await render(true, AT_LIMIT);
      const plan = at(catalog(loc), "planBoundary.plans.free_organization") as string;
      expect(html, loc).toContain('data-testid="account-billing-effective-plan"');
      expect(html, loc).toContain('data-plan-key="free_organization"');
      expect(html, loc).toContain(plan);
      expect(html, loc).toContain('data-testid="account-billing-open-needs-usage"');
      expect(html, loc).not.toContain(at(catalog(loc), "accountBilling.none") as string);
      expect(html, loc).not.toContain("MISSING:");
      // Still read-only: no order control.
      expect(html, loc).not.toContain('data-testid="account-billing-order"');
    }
    state.locale = "en";
    expect(await render(true, AT_LIMIT)).toContain("Active positions: 1 of 1 used · 0 remaining");
  });

  it("without a usage reading (pilot / read failed) the plan is still named and no number is invented", async () => {
    const html = await render(true, { visible: false });
    expect(html).toContain("Plan: Organization Free");
    expect(html).not.toContain('data-testid="account-billing-open-needs-usage"');
  });

  it("a count the gate could not read (fail-closed: 0 of 1, at limit) shows no usage line, never '0 of 1 used'", async () => {
    const html = await render(true, { visible: true, used: 0, limit: 1, remaining: 0, atLimit: true, next: "upgrade" });
    expect(html).toContain("Plan: Organization Free");
    expect(html).not.toContain('data-testid="account-billing-open-needs-usage"');
    expect(html).not.toContain("0 of 1 used");
  });

  it("the plain account view is unchanged: 'No subscription' and the order control", async () => {
    const html = await render(false, AT_LIMIT);
    expect(html).not.toContain('data-testid="account-billing-effective-plan"');
    expect(html).not.toContain('data-testid="account-billing-open-needs-usage"');
    expect(html).toContain(at(catalog("en"), "accountBilling.none") as string);
    expect(html).toContain('data-testid="account-billing-order"');
  });

  it("a subscribed organization keeps the subscription view", async () => {
    state.ent = { ...state.ent, source: "subscription", subscriptionStatus: "active", effectivePlanKey: "company_pilot", active: true };
    const html = await render(true, AT_LIMIT);
    expect(html).toContain('data-testid="account-billing-plan"');
    expect(html).not.toContain('data-testid="account-billing-effective-plan"');
  });
});
