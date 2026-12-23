import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { BadgeCheck, BookOpen, ClipboardCheck, TrendingUp, Users } from "lucide-react";

import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { pageWorkspaceOf, repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import {
  getActiveOrganizationContext,
  getWorkspaceContext,
  governedActiveOrganizationId,
} from "@/lib/company/active-organization";
import { educationWorkspaceGate } from "@/lib/education/programs";
import { workspaceGovernsOrganization } from "@/lib/company/organization-authority";
import { OpenWorkspaceButton } from "@/components/app/organization/open-workspace-button";
import { Notice } from "@/components/ui/Notice";
import { readOrganizationCapabilities } from "@/lib/organizations/capability-read";
import { InstitutionLearnersSection } from "@/components/app/institution-learners-section";
import { InstitutionProgramsSection } from "@/components/app/institution-programs-section";
import { InstitutionRecognitionSection } from "@/components/app/institution-recognition-section";
import { PublicDemandSection } from "@/components/app/public-demand-section";
import { PageTitle } from "@/components/app/premium/page-title";
import { PageBack } from "@/components/app/premium/page-back";
import { HashTabRedirect } from "@/components/app/hash-tab-redirect";
import { PremiumActionDeck } from "@/components/ui/premium-action-card";
import { learnerInviteHref } from "@/lib/navigation/work-areas";
import { Link } from "@/lib/i18n/navigation";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/education");

const educationPath = "/dashboard/company/education" as const;
const sections = [
  { id: "learners", label: "roleDashboards.company.learners.title", icon: Users },
  { id: "programs", label: "roleDashboards.company.programs.title", icon: BookOpen },
  { id: "recognition", label: "roleDashboards.company.programs.recognition.title", icon: BadgeCheck },
  { id: "demand", label: "publicDemand.title", icon: TrendingUp },
] as const;
const sectionByAnchor = {
  "institution-learners-title": "learners",
  "institution-programs-title": "programs",
  "public-demand-title": "demand",
};

/**
 * MOKYMAI — the education door (owner IA correction 2026-09-16,
 * design/final/03 §2). Exists only for an organization that declared the
 * `training_provider` capability — the SAME axis the hub used to decide
 * whether to render these sections. Learners (least-privilege: never a
 * learner's journal or profile), programmes → cohorts → learners with the
 * live public demand for each direction, and the public demand pool itself.
 */
export default async function CompanyEducationPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ view?: string | string[]; pending?: string | string[]; org?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { view, pending, org } = await searchParams;
  // A plain education URL (no `?org=`) meets the unchanged role gate FIRST,
  // before any read or render (the shell refuses it earlier still, see the
  // dashboard layout's DASHBOARD_ORG_LINK_HEADER).
  if (org === undefined) await requireRoleOrRedirect(locale, "company");
  // A `?org=` link naming an institution the person governs reaches the
  // workspace gate below even while another workspace is active and no
  // `profile_roles.company` is held (an invited manager): the gate renders
  // nothing of the other workspace and offers the switch. Anyone else meets
  // the unchanged role gate.
  // This page answers `org` itself (WORKSPACE_PARAM_SELF_HANDLED): a repeated
  // one names no workspace, so it is "unavailable" before any read (round 15).
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams);
  if (repeatedOrg) return repeatedOrg;
  const requestedOrg = Array.isArray(org) ? org[0] : org;
  const t = await getTranslations("organizationDoors.pages.education");
  const tLearners = await getTranslations("roleDashboards.company.learners");
  const workspaceUnavailable = async () => {
    const review = await getTranslations("companyModel.today");
    const tRoot = await getTranslations();
    // The lawful next step: home, where the workspace switcher lists the
    // workspaces this account still has.
    return (
      <Notice
        title={<PageTitle>{t("title")}</PageTitle>}
        testId="education-workspace-unavailable"
        destination={{ href: "/dashboard", label: tRoot("common.backHome"), testId: "education-workspace-home" }}
      >
        {review("workspaceUnavailable")}
      </Notice>
    );
  };
  const workspace = await getWorkspaceContext();
  if (org !== undefined && !workspaceGovernsOrganization(workspace, requestedOrg)) {
    // The workspace gate runs FIRST for a `?org=` link: an institution that is
    // not (or no longer) the person's to govern (their only membership revoked,
    // or only an employee engagement left) is the existing unavailable message,
    // never the role redirect and never a switch into a workspace without
    // this door.
    if (educationWorkspaceGate(org, null, workspace.workspaces).kind === "unavailable") {
      return workspaceUnavailable();
    }
    await requireRoleOrRedirect(locale, "company");
  }
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);

  const employerCtx = await resolveEmployerCompanyContext();
  // READ access (any governance role the resolver accepted).
  const companyProfile =
    employerCtx.kind === "ok" ? await getAccessibleCompanyById(employerCtx.companyId) : null;
  const companyRow =
    companyProfile && companyProfile.kind === "ok" ? companyProfile.row : null;
  const orgContext = await getActiveOrganizationContext();
  const capabilityOrgId =
    (companyRow
      ? orgContext.organizations.find((o) => o.legacyCompanyId === companyRow.id)?.id
      : undefined) ??
    // Only a GOVERNED active organization — never an employee-only one.
    governedActiveOrganizationId(orgContext);
  // A link meant for one institution (`?org=`, the brief's doors) never shows
  // another one's programmes: the existing workspace-changed notice with its
  // switch button, or the existing unavailable message (people, inbox).
  if (org !== undefined) {
    const gate = educationWorkspaceGate(org, capabilityOrgId, workspace.workspaces, workspace.activeWorkspaceId);
    if (gate.kind !== "render") {
      if (gate.kind === "unavailable") return workspaceUnavailable();
      const review = await getTranslations("companyModel.today");
      const open = await getTranslations("companyWorkHistory.business.workspace");
      return (
        <Notice
          title={<PageTitle>{t("title")}</PageTitle>}
          testId="education-workspace-changed"
          action={
            <OpenWorkspaceButton
              organizationId={gate.organizationId}
              label={review("openWorkspace")}
              pendingLabel={open("opening")}
              errorLabel={open("error")}
              keepAnchor
            />
          }
        >
          {review("workspaceChanged")}
        </Notice>
      );
    }
  }
  const declaredCapabilities = capabilityOrgId
    ? await readOrganizationCapabilities(capabilityOrgId)
    : [];
  // Not an education institution: the door does not exist for this
  // organization, so the address leads back to Dabar rather than to an
  // empty room.
  if (!capabilityOrgId || !declaredCapabilities.includes("training_provider")) {
    redirect(`/${locale}${keepWorkspaceParam("/dashboard/company", currentOrg)}`);
  }

  const section = sections.find(item => item.id === view);
  const labels = await getTranslations();
  return (
    <div className="flex flex-col gap-6" data-testid="company-education">
      <HashTabRedirect tabByAnchor={sectionByAnchor} current={section?.id ?? "menu"} param="view" />
      {section ? (
        <>
          <PageBack href={keepWorkspaceParam(educationPath, currentOrg)} data-testid="education-back">{t("title")}</PageBack>
          {section.id === "learners" && <InstitutionLearnersSection organizationId={capabilityOrgId} />}
          {section.id === "programs" && <InstitutionProgramsSection organizationId={capabilityOrgId} pendingOnly={pending === "1"} />}
          {section.id === "recognition" && <InstitutionRecognitionSection organizationId={capabilityOrgId} />}
          {section.id === "demand" && <PublicDemandSection audience="institution" heading="h1" />}
        </>
      ) : (
        <>
          <header className="flex flex-col gap-1">
            <PageBack href="/dashboard">{labels("companyActionRooms.backToActions")}</PageBack>
            <PageTitle>{t("title")}</PageTitle>
            {/* The page's one primary action, under its title: a deep link into
                the ONE invitation panel with type, organisation and relationship
                pre-selected (`join_organization` + `student`). Here, not inside the
                learners card, so it is on a phone's first screen under the door
                chips (UX_GAPS I-3). */}
            <Link
              href={learnerInviteHref(capabilityOrgId) as "/dashboard/network"}
              className="mt-2 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md bg-gradient-cta px-3 py-1.5 text-xs font-semibold text-text-on-brand transition-opacity hover:opacity-90"
              data-testid="institution-learners-invite"
            >
              {tLearners("invite")} →
            </Link>
          </header>
          <PremiumActionDeck ariaLabel={t("title")} layout="list" items={[
            ...sections.map(item => ({
              key: item.id, label: labels(item.label), icon: item.icon,
              href: keepWorkspaceParam(`${educationPath}?view=${item.id}`, currentOrg), prefetch: false,
            })),
            // Following learners' practice: the ONE review inbox. An active
            // `student` engagement is journal-reviewable (migration
            // 20260919210000) and its review-enabled entries carry the
            // employer basis the inbox lists (journal_entry_review_authority_v1).
            {
              key: "review", label: t("reviewDoor"), hint: t("reviewHint"), icon: ClipboardCheck,
              href: keepWorkspaceParam("/dashboard/inbox", currentOrg), prefetch: false,
              testId: "education-review-door",
            },
          ]} />
        </>
      )}
    </div>
  );
}
