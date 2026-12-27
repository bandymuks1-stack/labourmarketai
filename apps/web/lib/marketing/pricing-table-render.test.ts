/**
 * /pricing cards — RENDER proof with the REAL catalogs: which door each paid
 * card has when online payment is closed, open, or armed with the owner's live
 * switch off.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { activeLocales } from "@/lib/i18n/config";

const WEB = join(__dirname, "..", "..");
const state = vi.hoisted(() => ({ locale: "en", billing: "stripe_live", switchOn: true }));

const at = (o: unknown, path: string) =>
  path.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);

vi.mock("next-intl/server", () => ({
  getLocale: async () => state.locale,
  getTranslations: async (ns: string) => {
    const root = at(JSON.parse(readFileSync(join(WEB, "messages", `${state.locale}.json`), "utf8")), ns);
    const t = (key: string, values?: Record<string, string | number>) => {
      const v = at(root, key);
      if (typeof v !== "string") return `MISSING:${ns}.${key}`;
      return v.replace(/\{(\w+)\}/g, (m, name: string) => String(values?.[name] ?? m));
    };
    return Object.assign(t, {
      has: (key: string) => at(root, key) !== undefined,
      raw: (key: string) => at(root, key),
      rich: (key: string) => t(key),
    });
  },
}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: (p: Record<string, unknown>) => createElement("a", p) }));
vi.mock("@/lib/staffing/request-door-actions", () => ({ submitRequestDoorAction: vi.fn() }));
vi.mock("@/lib/billing/config", () => ({
  billingTrialEnabled: () => false,
  getBillingConfigFor: () => ({ state: state.billing, testMode: false }),
}));
vi.mock("@/lib/commercial/live-payments-flag", () => ({
  readLiveOrdersOpen: async (s: string) => s !== "stripe_live" || state.switchOn,
}));
vi.mock("@/lib/legal/paid-terms", () => ({ paidOrdersOpen: () => true }));
vi.mock("@/lib/billing/orderable-plans", () => ({
  readOrderablePaidPlanKeys: async () => ["company_pilot", "company_business", "company_premium"],
}));
vi.mock("@/lib/marketing/plans", async (original) => ({
  ...(await original<typeof import("@/lib/marketing/plans")>()),
  getPlans: async () => null,
}));

import { PricingTable } from "@/components/marketing/pricing-table";

const PAID = ["business", "org_business", "org_premium"];
const render = async () => renderToStaticMarkup(await PricingTable());
const has = (html: string, id: string) => html.includes(`data-testid="${id}"`);

beforeEach(() => {
  Object.assign(state, { locale: "en", billing: "stripe_live", switchOn: true });
});

describe("the doors of a paid card", () => {
  it("uses the public plan names for the account link and preserves the FREE link", async () => {
    const html = await render();
    for (const [slug, code] of [["business", "START"], ["org_business", "BUSINESS"], ["org_premium", "PREMIUM"], ["free", null]]) {
      const link = html.match(new RegExp(`<a[^>]*data-testid="pricing-cta-${slug}"[^>]*>`))?.[0];
      expect(link).toContain(`href="/dashboard/account${code ? "?plan=" + code : ""}"`);
    }
  });

  it.each(activeLocales)("%s: open for card orders, it keeps the order request for paying by invoice", async (locale) => {
    state.locale = locale;
    const html = await render();
    const invoice = at(JSON.parse(readFileSync(join(WEB, "messages", `${locale}.json`), "utf8")), "pricing.ctaInvoice");
    for (const slug of PAID) {
      expect(has(html, `pricing-cta-${slug}`), slug).toBe(true);
      expect(html, slug).toMatch(new RegExp(`data-testid="plan-request-open-${slug}"[^>]*>${invoice}<`));
    }
    expect(has(html, "plan-request-open-free")).toBe(false);
    expect(html).not.toContain("MISSING:");
  });

  it.each([
    ["online payment closed", { billing: "disabled" }],
    ["armed, the owner's switch off", { switchOn: false }],
  ])("%s: the order request alone, no card order", async (_name, set) => {
    Object.assign(state, set);
    const html = await render();
    for (const slug of PAID) {
      expect(has(html, `pricing-cta-${slug}`), slug).toBe(false);
      expect(html.split(`data-testid="plan-request-open-${slug}"`), slug).toHaveLength(2);
    }
    expect(html).not.toContain("Pay by invoice");
  });
});

describe("a received plan order", () => {
  it("offers the card's own sign-up door", () => {
    const src = readFileSync(join(WEB, "components/marketing/plan-request.tsx"), "utf8");
    const received = src.slice(src.indexOf('if (result === "received")'), src.indexOf("return (\n    <form"));
    expect(received).toMatch(/href=\{signUpHref\}[\s\S]*data-testid="plan-request-signup"/);
    expect(received).toContain("{labels.signUp}");
    const table = readFileSync(join(WEB, "components/marketing/pricing-table.tsx"), "utf8");
    expect(table.match(/<PlanRequest\s/g)).toHaveLength(2);
    expect(table.match(/signUpHref=\{FREE_SIGNUP_HREF\}/g)).toHaveLength(2);
  });
});
