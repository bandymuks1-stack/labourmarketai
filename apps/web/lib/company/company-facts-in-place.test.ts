import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * An organization's own fact opens its own field in the one setup form, for
 * the person who may change it. Anyone else reads the same fact as text: the
 * form would show them a blank "create".
 */
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, className }: { href: string; children?: ReactNode; className?: string }) =>
    createElement("a", { href, className }, children),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { has: () => true }),
  getLocale: async () => "en",
}));
vi.mock("@/components/app/premium/disclosure", () => ({ ExplainMore: () => null }));
vi.mock("@/components/app/need-door-link", () => ({ NeedDoorLink: () => null }));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: async () => ({ workspaces: [] }) }));
vi.mock("@/components/app/organization/open-workspace-button", () => ({ OpenWorkspaceButton: () => null }));

import { COMPANY_SETUP_FIELDS, companySetupHref } from "@/lib/company/company-setup-anchors";
import { ORGANIZATION_TODAY_HREF } from "@/lib/planning/organization-today-links";
import { OrganizationTodayPanel } from "@/components/app/organization-today-panel";
import { CompanyTypeChip } from "@/components/app/company-type-chip";
import { AbsentNowPanel } from "@/components/app/absent-now-panel";
import { JourneyStrip } from "@/components/app/journey-strip";
import { CompanyReadinessSummary } from "@/components/app/company-readiness-summary";

const html = (el: ReactElement | null) => renderToStaticMarkup(el!);
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("company facts are changed where they are shown", () => {
  const company = {
    legalName: "Org",
    country: null,
    registrationCode: null,
    contactEmail: null,
    companyType: "other",
    verificationStatus: "draft",
  };

  it("each missing fact opens its own field for whoever may edit it", async () => {
    const own = html(await CompanyReadinessSummary({ company, canEditIdentity: true }));
    for (const f of ["country", "registration_code", "contact_email"] as const) {
      expect(own).toContain(`href="${companySetupHref(f)}"`);
    }
    const other = html(await CompanyReadinessSummary({ company, canEditIdentity: false }));
    expect(other).toContain("fields.country");
    expect(other).not.toContain("<a");
  });

  it("the organization type is a door only for whoever may change it", () => {
    expect(html(CompanyTypeChip({ label: "Agency", canEditIdentity: true }))).toContain(`href="${companySetupHref("company_type")}"`);
    expect(html(CompanyTypeChip({ label: "Agency", canEditIdentity: false }))).not.toContain("<a");
  });

  it("the form carries an anchor for every field", () => {
    const form = read("components/app/company-setup-form.tsx");
    for (const f of COMPANY_SETUP_FIELDS) expect(form).toContain(`id={companySetupFieldId("${f}")}`);
  });
});

describe("today's figures open the records they count", () => {
  it("a counted figure is a link, a zero and an unread one are not; the absent open their page", async () => {
    const out = html(
      await OrganizationTodayPanel({
        state: {
          applied: true,
          todayIso: "2026-12-22",
          roster: 3,
          absentToday: [{ workerId: "w1", name: "Ana" }],
          absentNext7: [{ workerId: "w2", name: "Ben", startDate: "2026-12-23", endDate: "2026-12-24" }],
          pendingAbsenceDecisions: 0,
          journalEntriesToday: null,
          awaitingReview: 2,
          clientReviewToDecide: null,
        },
      }),
    );
    expect(out).toContain(`href="${ORGANIZATION_TODAY_HREF.roster}"`);
    expect(out).toContain(`href="${ORGANIZATION_TODAY_HREF.awaitingReview}"`);
    expect(out).not.toContain(ORGANIZATION_TODAY_HREF.pendingDecisions);
    expect(out).not.toContain("journalWindow=today");
    expect(out).toContain('href="/dashboard/people/w1"');
    expect(out).toContain('href="/dashboard/people/w2"');
  });

  it("an absent person with no readable name stays plain", async () => {
    const row = (workerId: string, workerName: string | null) =>
      ({ workerId, workerName, item: { id: workerId, startDate: "2026-12-22", endDate: null } }) as never;
    const el = await AbsentNowPanel({
      state: { kind: "ok", today: [row("w1", "Ana"), row("w2", null)], week: [], managedWorkerCount: 2 },
    });
    const out = html(el);
    expect(out).toContain('href="/dashboard/people/w1"');
    expect(out).not.toContain("/dashboard/people/w2");
  });
});

describe("a step of a journey strip", () => {
  it("opens its records when it has a destination", () => {
    const out = html(
      JourneyStrip({
        ariaLabel: "x",
        steps: [
          { key: "a", label: "A", state: "current", href: "#scouting-results" },
          { key: "b", label: "B", state: "upcoming" },
        ],
      } as never) as ReactElement,
    );
    expect(out.match(/<a /g)).toHaveLength(1);
    expect(out).toContain('href="#scouting-results"');
  });
});

describe("finance totals", () => {
  it("each total opens the records it adds up", () => {
    const page = read("app/[locale]/dashboard/finance/page.tsx");
    for (const [id, filter] of [
      ["issued", '{ type: "invoice_issued", status: "counted" }'],
      ["received", '{ type: "invoice_received", status: "counted" }'],
      ["expenses", '{ type: "expense", status: "counted" }'],
      ["paid", '{ status: "paid" }'],
      ["overdue", '{ status: "overdue" }'],
    ]) {
      const stat = page.slice(page.indexOf(`testid="finance-sum-${id}"`)).split("/>")[0];
      expect(stat).toContain(`href={financeHref(${filter})}`);
    }
    expect(page).toContain('id="finance-records"');
    expect(page).toContain("const open = cents > 0;");
  });
});
