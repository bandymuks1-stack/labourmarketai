import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { isOrganizationScopedDestination, workspaceLinkGateApplies } from "@/lib/navigation/workspace-href";

const mock = vi.hoisted(() => ({
  employer: vi.fn(), manages: vi.fn(), act: vi.fn(), rpc: vi.fn(), gate: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/company/employer-company-context", () => ({ resolveEmployerCompanyContext: mock.employer }));
vi.mock("@/lib/projects/project-manage-authority", () => ({ callerManagesProject: mock.manages }));
vi.mock("@/lib/work-hours/acceptance-act-read", () => ({ readAcceptanceAct: mock.act }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) }, rpc: mock.rpc }),
}));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { throw new Error(href); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key, setRequestLocale: vi.fn() }));
vi.mock("@/lib/navigation/workspace-link-gate", () => ({ workspaceLinkGate: mock.gate }));
vi.mock("@/lib/i18n/navigation", () => ({ Link: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/lib/projects/projects", () => ({ listManagedProjects: async () => [{ id: projectId, title: "Test site" }] }));
vi.mock("@/lib/finance/finance", () => ({ listMyFinanceRecords: async () => ({ status: "ok", records: [], error: null }) }));
vi.mock("@/app/[locale]/dashboard/finance/procurement-section", () => ({ ProcurementSection: () => null }));
vi.mock("@/app/[locale]/dashboard/finance/trips-section", () => ({ TripsSection: () => null }));

import FinancePage from "@/app/[locale]/dashboard/finance/page";
import { CrewHoursForm } from "@/components/app/reports/crew-hours-form";
import { readActDraftPreparation } from "@/lib/finance/act-draft-preparation";
import { createPreparedFinanceDraftAction } from "@/lib/finance/finance-actions";

const projectId = "abcdefab-1111-4111-8111-111111111111";
const org = "22222222-2222-4222-8222-222222222222";
const company = "33333333-3333-4333-8333-333333333333";
const other = "44444444-4444-4444-8444-444444444444";
const source = { projectId, organizationId: org, from: "2026-12-01", to: "2026-12-22" };
const reviewed = { ...source, reviewedTotal: { hours: 2.5, dayUnits: 1 } };
const search = { actProject: projectId, org, from: source.from, to: source.to };
const employer = { kind: "ok", companyId: company, organizationId: org, role: "admin" };

beforeEach(() => {
  vi.resetAllMocks();
  mock.employer.mockResolvedValue(employer);
  mock.manages.mockResolvedValue(true);
  mock.act.mockResolvedValue({
    status: "ok", contractor: "Test company", customer: "Unconfirmed billing recipient",
    act: { total: { hours: 2.5, dayUnits: 1 } },
  });
  mock.rpc.mockResolvedValue({ data: "created", error: null });
});

describe("manual draft preparation", () => {
  it("uses the chosen period, accepts reversed dates like the act and verifies its project and organization", async () => {
    const read = await readActDraftPreparation({ ...source, projectId: projectId.toUpperCase(), from: source.to, to: source.from });
    expect(read).toEqual({ status: "ok", context: reviewed, companyId: company, contractor: "Test company" });
    expect(mock.manages).toHaveBeenCalledWith(projectId);
    expect(mock.act).toHaveBeenCalledWith(projectId, { start: source.from, end: source.to }, org);
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it.each([
    { from: "2026-02-31" }, { to: undefined }, { projectId: [projectId] }, { organizationId: [org, other] }, { organizationId: other },
  ])("rejects malformed or wrong-workspace context before reading journal evidence", async (changes) => {
    expect((await readActDraftPreparation({ ...source, ...changes })).status).toBe("unavailable");
    expect(mock.act).not.toHaveBeenCalled();
  });

  it("requires both project management and company finance authority", async () => {
    mock.manages.mockResolvedValueOnce(false);
    expect((await readActDraftPreparation(source)).status).toBe("unavailable");
    mock.employer.mockResolvedValue({ ...employer, role: "manager" });
    expect((await readActDraftPreparation(source)).status).toBe("unavailable");
    expect(mock.act).not.toHaveBeenCalled();
  });

  it.each(["empty", "error", "other-workspace"])("does not offer an ordinary create form if the act is %s", async (status) => {
    mock.act.mockResolvedValue({ status });
    const page = await FinancePage({ params: Promise.resolve({ locale: "lt" }), searchParams: Promise.resolve(search) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain("finance-preparation-unavailable");
    expect(html).not.toContain("finance-create-submit");
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it("the act's GET opens the existing form with the source facts and no proposed price, recipient or number", async () => {
    const props = { locale: "en", organizationId: org, projectId, from: source.from, to: source.to, failed: false };
    const sourceForm = renderToStaticMarkup(await CrewHoursForm({ ...props, canPrepareInvoice: true }));
    expect(sourceForm).toContain('method="get"');
    expect(sourceForm).toContain('formAction="/en/dashboard/finance#finance-create"');
    const prepareButton = sourceForm.match(/<button[^>]*name="actProject"[^>]*>/)?.[0];
    expect(prepareButton).toContain(`value="${projectId}"`);
    expect(renderToStaticMarkup(await CrewHoursForm(props))).not.toContain("crew-hours-prepare-invoice");
    const page = await FinancePage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve(search) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain("Test site");
    expect(html).toContain("Test company");
    expect(html).toContain("2.5");
    expect(html).toContain("finance-create-submit");
    for (const field of ["amount", "vatAmount", "invoiceNumber", "counterparty"]) {
      const fieldTag = html.match(new RegExp(`<input[^>]*name="${field}"[^>]*>`))?.[0];
      expect(fieldTag).toBeDefined();
      expect(fieldTag).not.toContain("value=");
    }
    expect(html).not.toContain("Unconfirmed billing recipient");
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  function form() {
    const data = new FormData();
    for (const [k,v] of Object.entries({ locale: "en", title: "Manual entry", counterparty: "Entered name", amount: "12.34",
      projectId: other, companyId: other, initialStatus: "paid", recordType: "expense" })) data.set(k, v);
    return data;
  }

  it("writes only on explicit submit, rechecks the act and binds the real company, project and draft status", async () => {
    await expect(createPreparedFinanceDraftAction(reviewed, company, form())).rejects.toThrow("notice=created");
    expect(mock.act).toHaveBeenCalledOnce();
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("create_finance_record_v2", expect.objectContaining({
      p_project_id: projectId, p_company_id: company, p_status: "draft", p_record_type: "invoice_issued",
      p_amount_cents: "1234", p_counterparty: "Entered name", p_invoice_number: "", p_vat_amount_cents: "",
    }));
  });

  it.each([{ hours: 8, dayUnits: 1 }, { hours: 2.5, dayUnits: 2 }])(
    "requires a new review if the confirmed totals change to %o while the form is open",
    async (total) => {
      const shown = await readActDraftPreparation(source);
      if (shown.status !== "ok") throw new Error("Missing prepared act");
      mock.act.mockResolvedValue({
        status: "ok", contractor: "Test company", act: { total },
      });
      const failure = await createPreparedFinanceDraftAction(shown.context, shown.companyId, form())
        .catch((error: Error) => error);
      if (!(failure instanceof Error)) throw new Error("Expected redirect to review");
      const url = new URL(failure.message, "https://example.test");
      expect(mock.rpc).not.toHaveBeenCalled();
      expect(url.searchParams.get("notice")).toBe("act_changed");
      expect(url.searchParams.get("actProject")).toBe(projectId);
      expect(url.searchParams.get("org")).toBe(org);
      expect(url.searchParams.get("from")).toBe(source.from);
      expect(url.searchParams.get("to")).toBe(source.to);
      expect(url.hash).toBe("#finance-create");
      expect(url.href).not.toContain("12.34");
      expect(url.href).not.toContain("Entered");
      const page = await FinancePage({ params: Promise.resolve({ locale: "lt" }),
        searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) });
      const html = renderToStaticMarkup(page);
      expect(html).toContain("notice.act_changed");
      expect(html.indexOf('id="finance-create"')).toBeLessThan(html.indexOf("notice.act_changed"));
      expect(html).toContain("finance-preparation");
      expect(mock.rpc).not.toHaveBeenCalled();
      const updated = await readActDraftPreparation(source);
      if (updated.status !== "ok") throw new Error("Expected the updated act");
      await expect(createPreparedFinanceDraftAction(updated.context, updated.companyId, form()))
        .rejects.toThrow("notice=created");
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("create_finance_record_v2",
        expect.objectContaining({ p_amount_cents: "1234", p_project_id: projectId, p_company_id: company }));
    },
  );

  it("stops an old form without reviewed totals and handles lost access first", async () => {
    const stale = source as Parameters<typeof createPreparedFinanceDraftAction>[0];
    await expect(createPreparedFinanceDraftAction(stale, company, form())).rejects.toThrow("notice=act_changed");
    mock.employer.mockResolvedValueOnce({ ...employer, organizationId: other });
    await expect(createPreparedFinanceDraftAction(stale, company, form())).rejects.toThrow("notice=not_authorized");
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it("cannot save a blank amount, a re-bound company, a switched workspace, or an act that has lost confirmation", async () => {
    const data = form();
    data.delete("amount");
    await expect(createPreparedFinanceDraftAction(reviewed, company, data)).rejects.toThrow("notice=invalid");
    await expect(createPreparedFinanceDraftAction(reviewed, other, form())).rejects.toThrow("notice=not_authorized");
    mock.employer.mockResolvedValueOnce({ ...employer, organizationId: other });
    await expect(createPreparedFinanceDraftAction(reviewed, company, form())).rejects.toThrow("notice=not_authorized");
    mock.act.mockResolvedValueOnce({ status: "empty" });
    await expect(createPreparedFinanceDraftAction(reviewed, company, form())).rejects.toThrow("notice=not_authorized");
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it("binds the act and its return to the originating workspace while preserving the general register", () => {
    expect(isOrganizationScopedDestination(`/dashboard/finance?actProject=${projectId}&org=${org}`)).toBe(true);
    expect(isOrganizationScopedDestination(`/dashboard/finance?project=${projectId}&org=${org}`)).toBe(true);
    expect(isOrganizationScopedDestination("/dashboard/finance")).toBe(false);
    expect(workspaceLinkGateApplies("/dashboard/finance", new URLSearchParams(search))).toBe(true);
    expect(workspaceLinkGateApplies("/dashboard/finance", new URLSearchParams({ project: projectId, org }))).toBe(true);
    expect(workspaceLinkGateApplies("/dashboard/finance", new URLSearchParams({ org }))).toBe(false);
  });
});
