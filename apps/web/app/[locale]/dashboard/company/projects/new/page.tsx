import { setRequestLocale, getTranslations } from "next-intl/server";
import { PageBack } from "@/components/app/premium/page-back";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { pageWorkspaceOf, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { ProjectContextCreateForm } from "@/components/app/project-context-create-form";
import { countryOptionsForLocale } from "@/lib/location/country-options";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/projects/new", "companyOps.createProject.title");


/**
 * Company-side "create project context" route. Gated to the company role
 * (route-level), and the create action re-resolves the company server-side +
 * RLS enforces ownership (data-level). First real create step — journal
 * linking stays disabled.
 */
export default async function NewProjectContextPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A `?org=` link naming another workspace: the switch (or "unavailable")
  // INSTEAD of the page, decided in this request before any read
  // (lib/navigation/workspace-link-gate.tsx). The role gate runs first except
  // for an organization the person governs (lib/auth/org-link-recovery.ts).
  const linkGate = await workspaceLinkGate("/dashboard/company/projects/new", searchParams, {
    roleGate: () => requireRoleOrRedirect(locale, "company"),
  });
  if (linkGate) return linkGate;
  await requireRoleOrRedirect(locale, "company");
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);
  // The workspace THIS render resolved — the form's hidden field carries it
  // (never the shell's, which can be a cached render from before a switch in
  // another tab), so the create action refuses a submit after a switch.
  const renderedWorkspaceId = (await getWorkspaceContext()).activeWorkspaceId;

  const t = await getTranslations("companyOps.createProject");

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <PageBack href={keepWorkspaceParam("/dashboard/company", currentOrg)}>{t("backToDashboard")}</PageBack>
        <PageTitle>{t("title")}</PageTitle>
        <p className="text-sm text-text-secondary">{t("subtitle")}</p>
      </header>

      <ProjectContextCreateForm countryOptions={countryOptionsForLocale(locale)} workspaceId={renderedWorkspaceId} />
    </div>
  );
}
