import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { getSessionProfile } from "@/lib/auth/session-profile";
import { createClient } from "@/lib/supabase/server";
import { getAssetsOverview, getMyAssignedAssets } from "@/lib/assets/assets";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { workToolsManagerSide } from "@/lib/company/organization-authority";
import { AssetsRegistry, MyAssignedAssetsPanel } from "@/components/app/assets-panel";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/assets");


export const dynamic = "force-dynamic";

/**
 * Assets & Logistics (Wagon 9). One role-aware surface: an organization manager
 * runs the asset registry (create, issue, return, transfer over the canonical
 * org/project/worker spine); a worker sees the assets assigned to them and
 * acknowledges receipt. Reachable via navigation + the command finder.
 */
export default async function AssetsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A project's asset link names the organization whose registry holds the row.
  const linkGate = await workspaceLinkGate("/dashboard/assets", searchParams);
  if (linkGate) return linkGate;
  const t = await getTranslations("assets");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  // The layout already read this row through the ONE request-cached reader;
  // re-reading it here was one more serial round trip per page view.
  const { profile } = await getSessionProfile();
  // The manager side follows the ACTIVE workspace, not the stored role
  // (`workToolsManagerSide`, the one predicate of the three work-tool pages):
  // a manager who joined by invitation holds no `company` role and used to get
  // the worker view of their own company here. Standing in an organization they
  // do not manage, a person sees the assets issued to them and no registry.
  const workspace = await getWorkspaceContext();
  const side = workToolsManagerSide(profile?.active_role, workspace);
  const isManager = side.isManager;

  // The registry is bound to the organization the manager stands in; the add
  // form then names that organization alone, so a new asset lands in it.
  const [overview, mine] = await Promise.all([
    isManager ? getAssetsOverview({ organizationId: side.organizationId }) : Promise.resolve(null),
    getMyAssignedAssets(),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("pageTitle")}</PageTitle>
        <p className="text-sm text-text-secondary">{t("pageIntro")}</p>
      </header>

      <MyAssignedAssetsPanel data={mine} />
      {isManager && overview ? <AssetsRegistry data={overview} activeOrganizationId={workspace.activeWorkspaceId} /> : null}
    </div>
  );
}
