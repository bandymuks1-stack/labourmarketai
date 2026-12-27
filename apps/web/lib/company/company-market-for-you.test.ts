import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { OfferableDemand } from "@/lib/market/team-offer-model";
import type { DiscoverableOfferingRow } from "@/lib/marketplace/service-requests-shared";
import {
  MARKET_FOR_YOU_LIMIT,
  nearCountries,
  offerOnNeedHref,
  requestOfferingHref,
  selectOrdersToTake,
  selectPartnerOfferings,
} from "@/lib/company/company-market-for-you-model";
import { activeLocales } from "@/lib/i18n/config";

/**
 * THE MARKET FOR YOU (owner priority 2026-12-14) — the company home shows
 * what LabourMarket.ai brings in from outside, each row with ONE next step on
 * the canonical surface:
 *   - orders it could take = the SAME `listOfferableDemand` read (and readiness
 *     probe) the "What we offer" page's form makes, and "Offer our company" opens THAT page's
 *     offer form on the one need (a preselection; the click there is the offer);
 *   - partners who offer = the SAME `listDiscoverableOfferings` read, and
 *     "Request" opens the canonical request surface on that offering;
 *   - a failed read says so, never "nothing"; no client is named;
 *   - the copy exists in every active locale.
 */

const WEB = join(__dirname, "..", "..");
const read = (rel: string): string => readFileSync(join(WEB, rel), "utf8");

const need = (id: string, over: Partial<OfferableDemand> = {}): OfferableDemand => ({
  requestId: id,
  roleText: "welder",
  country: null,
  teamSize: 4,
  startPeriod: null,
  duration: null,
  languageRequirement: null,
  needSkillSlugs: [],
  requiredTools: [],
  opportunityType: null,
  targetSupply: null,
  engagementForm: null,
  openOfferId: null,
  openOfferStatus: null,
  ...over,
});

const offering = (id: string, over: Partial<DiscoverableOfferingRow> = {}): DiscoverableOfferingRow => ({
  id,
  title: `Service ${id}`,
  description: null,
  categorySlug: null,
  locationCountry: null,
  remote: false,
  rateText: null,
  createdAt: "2026-12-01T00:00:00Z",
  ...over,
});

describe("market for you — model", () => {
  it("near countries are the company's and its needs', normalised, blanks dropped", () => {
    expect([...nearCountries("lt", ["DE", null, " ", "lt"])].sort()).toEqual(["DE", "LT"]);
  });

  it("orders: only needs not offered yet are shown; the already-offered are counted apart", () => {
    const rows = [need("a", { openOfferId: "o1", openOfferStatus: "offered" }), need("b"), need("c")];
    const sel = selectOrdersToTake(rows, new Set());
    expect(sel.shown.map((r) => r.requestId)).toEqual(["b", "c"]);
    expect(sel.open).toBe(2);
    expect(sel.offered).toBe(1);
  });

  it("orders: near needs come first, otherwise the read's order is kept, and the list is bounded", () => {
    const rows = [need("a", { country: "FR" }), need("b", { country: "LT" }), need("c"), need("d", { country: "lt" }), need("e")];
    const sel = selectOrdersToTake(rows, new Set(["LT"]));
    expect(sel.shown.map((r) => r.requestId)).toEqual(["b", "d", "a"]);
    expect(sel.shown.length).toBe(MARKET_FOR_YOU_LIMIT);
    expect(sel.open).toBe(5);
  });

  it("partners: remote or near offerings first; total is the read's own count", () => {
    const rows = [offering("1", { locationCountry: "PL" }), offering("2", { remote: true }), offering("3", { locationCountry: "LT" }), offering("4")];
    const sel = selectPartnerOfferings(rows, new Set(["LT"]));
    expect(sel.shown.map((r) => r.id)).toEqual(["2", "3", "1"]);
    expect(sel.total).toBe(4);
  });

  it("empty reads give empty selections, never invented rows", () => {
    expect(selectOrdersToTake([], new Set())).toEqual({ shown: [], open: 0, offered: 0 });
    expect(selectPartnerOfferings([], new Set())).toEqual({ shown: [], total: 0 });
  });

  it("the doors lead to the canonical surfaces", () => {
    const org = "11111111-1111-4111-8111-111111111111";
    const req = "22222222-2222-4222-8222-222222222222";
    expect(offerOnNeedHref(req, org)).toBe(`/dashboard/services?need=${req}&org=${org}#team-demand-offer-section-${org}`);
    expect(requestOfferingHref("abc")).toBe("/dashboard/service-requests#offering-abc");
  });
});

describe("market for you — wiring", () => {
  const page = read("app/[locale]/dashboard/company/page.tsx");
  const section = read("components/app/company-market-for-you.tsx");
  const services = read("app/[locale]/dashboard/services/page.tsx");
  const form = read("components/app/team-demand-offer-form.tsx");

  it("the company home mounts the section with the active workspace and its own needs read", () => {
    // Started with the page's other reads (no new sequential wave) and awaited
    // inside the section's own boundary, so the first screen does not wait.
    expect(page).toMatch(/market: started\(loadCompanyMarket\(employerCtx\)\), \/\/ what is out there/);
    expect(page).toMatch(/needs: started\(readback\.then\(\(r\) => homeReadbackRows\(r, "demand"\)\)\)/);
    expect(page).toMatch(/<Suspense fallback=\{<SkeletonScreen testId="company-market-pending">[^\n]*\n\s*<CompanyMarketForYou market=\{home\.market\}[^>]*needs=\{home\.needs\}/);
  });

  it("reuses the existing reads and the 'What we offer' page's own authority rule", () => {
    expect(section).toMatch(/listOfferableDemand\(organizationId\)/);
    expect(section).toMatch(/offerNegotiationAvailable\(\)/);
    expect(section).toMatch(/listDiscoverableOfferings\(\)/);
    expect(section).toMatch(/projectOrganizationAuthority\(/);
    expect(section).toMatch(/canManageInvitations/);
    // Unknown is not zero.
    expect(section).toMatch(/company-market-orders-unreadable/);
    expect(section).toMatch(/company-market-partners-unreadable/);
    // Nothing is sent from the home: no offer / request mutation is called here.
    expect(section).not.toMatch(/offerTeamToDemandAction|requestServiceOffering/);
  });

  it("the offer door opens the existing form on that one need, validated and re-checked", () => {
    expect(services).toMatch(/UUID_RE\.test\(needParam\)/);
    expect(services).toMatch(/initialRequestId=\{focusNeed\}/);
    expect(form).toMatch(/useState\(initialRequestId \?\? ""\)/);
    // A preselected need the list does not offer is cleared, never kept hidden.
    expect(form).toMatch(/d\.openOfferId === null/);
  });

  it("every active locale carries the copy", () => {
    const keys = [
      "title",
      "lead",
      "orders.heading",
      "orders.unreadable",
      "orders.empty",
      "orders.summary",
      "orders.offered",
      "orders.people",
      "orders.anyRole",
      "orders.offer",
      "orders.all",
      "orders.publishOffer",
      "partners.heading",
      "partners.unreadable",
      "partners.empty",
      "partners.summary",
      "partners.remote",
      "partners.anyPlace",
      "partners.request",
      "partners.all",
    ];
    for (const locale of activeLocales) {
      const ns = JSON.parse(read(`messages/${locale}.json`)).companyMarketForYou as Record<string, unknown>;
      for (const key of keys) {
        const v = key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], ns);
        expect(typeof v === "string" && v.length > 0, `${locale}: companyMarketForYou.${key}`).toBe(true);
      }
    }
  });
});
