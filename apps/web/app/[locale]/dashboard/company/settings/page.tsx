import { setRequestLocale, getTranslations } from "next-intl/server";
import { BusinessHistoryOverview } from "@/components/app/organization/business-history-overview";

import { Link } from "@/lib/i18n/navigation";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { pageWorkspaceOf, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { accountPlanHref } from "@/lib/navigation/account-plan-href";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import {
  getActiveOrganizationContext,
  getWorkspaceContext,
  governedActiveOrganizationId,
} from "@/lib/company/active-organization";
import { activeOrganizationAuthority } from "@/lib/company/organization-authority";
import {
  listMyMembershipInvitations,
  listOrganizationMembers,
} from "@/lib/company/memberships";
import { getMembershipLabels } from "@/lib/company/membership-labels";
import { readOrganizationCapabilities } from "@/lib/organizations/capability-read";
import { getOrgMembersData } from "@/lib/operations/org-members";
import { getBusinessPublicSettings } from "@/lib/company/public-profile";
import {
  CompanyNextActions,
  CompanyNoProfileGuide,
} from "@/components/app/company-next-actions";
import { CompanyReadinessSummary } from "@/components/app/company-readiness-summary";
import { OrganizationCapabilitiesCard } from "@/components/app/organization-capabilities-card";
import {
  CompanyTeamProfile,
  OrganizationLivingEntry,
  type CompanyTeamTranslate,
} from "@/components/app/company-team-profile";
import {
  ORGANIZATION_LIVING_TABS,
  organizationLivingTab,
  type OrganizationLivingTab,
} from "@/lib/company/team-profile-model";
import { loadOrganizationLivingCv } from "@/lib/company/organization-living-cv";
import { BusinessPublicProfilePanel } from "@/components/app/business-public-profile-panel";
import { OrgTier1Warning } from "@/components/app/org-tier1-warning";
import { HelpRequestPanel } from "@/components/app/help-request-panel";
import { FeatureNote } from "@/components/app/feature-note";
import { MembershipInvitationsPanel } from "@/components/app/membership-invitations-panel";
import { OrganizationMembersSection } from "@/components/app/organization-members-section";
import { PageTitle } from "@/components/app/premium/page-title";
import { Fold } from "@/components/app/premium/grammar";
import { DetailsHashOpener } from "@/components/app/details-hash-opener";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { isSafeReturnPath } from "@/lib/auth/redirect";
import { PageBack } from "@/components/app/premium/page-back";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/settings");


/**
 * NUSTATYMAI — the organization's own record (owner IA correction
 * 2026-09-16, design/final/03 §2): identity and verification status, what
 * the organization DOES (capabilities), the public business profile, the
 * tier-1 expectations note, typed help requests to the operator, and the
 * person's own profile. Administration of the organization, kept out of the
 * operating screens — none of it is daily work.
 *
 * MEMBERS AND INVITATIONS LIVE HERE (capability matrix P1, 2026-09-23). The
 * governance member directory and the invitations addressed to me used to
 * exist only on the Activity Setup Hub (/dashboard/start), with inline LT/EN
 * labels. Governance of an organization is administration of that
 * organization, so it sits behind its Settings door. The directory is keyed
 * on the ACTIVE WORKSPACE's own membership (`activeOrganizationAuthority`:
 * any governance role, member included — a member may see the directory and
 * leave), NOT on the employer company context, which fails closed for a
 * member; the section must not vanish for exactly the person it exists for.
 * The hub keeps the invitee's panel (an invitee holds no membership yet and
 * cannot reach this door) and points here for members.
 */
export default async function CompanySettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  /** A started action that sent the person here to declare a capability
   *  first (`need`), and the action itself to return to (`next`). */
  searchParams?: Promise<{ need?: string; next?: string; cv?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A `?org=` link naming another workspace: the switch (or "unavailable")
  // INSTEAD of the page, decided in this request before any read
  // (lib/navigation/workspace-link-gate.tsx). The role gate runs first except
  // for an organization the person governs (lib/auth/org-link-recovery.ts).
  const linkGate = await workspaceLinkGate("/dashboard/company/settings", searchParams, {
    roleGate: () => requireRoleOrRedirect(locale, "company"),
  });
  if (linkGate) return linkGate;
  const userId = await requireRoleOrRedirect(locale, "company");
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);
  const t = await getTranslations("organizationDoors.pages.settings");
  // RETURN TO THE ACTION (owner 2026-11-22): the student invite needs the
  // `training_provider` capability first, so it sends the person here with
  // `need` and `next` (the invite itself). Under the capability card a link
  // takes them back to that invite. Both are validated: `need` is the one
  // known slug, `next` an internal path.
  const sp = (await searchParams) ?? {};
  const returnTo =
    sp.need === "training_provider" && typeof sp.next === "string" && isSafeReturnPath(sp.next)
      ? sp.next
      : null;
  const tDisclosure = await getTranslations("common.disclosure");
  const tCompany = await getTranslations("roleDashboards.company");
  const tNotes = await getTranslations("featureNotes");
  const tMembers = await getTranslations("organizationMembers");

  // The ONE session workspace resolution the chip renders (identity read
  // inside it) — the membership the directory is keyed on.
  const workspace = await getWorkspaceContext();
  const { organizationId: memberOrgId } = activeOrganizationAuthority(workspace);
  const [employerCtx, invitationsRes, membersRes, membershipLabels] = await Promise.all([
    resolveEmployerCompanyContext(),
    listMyMembershipInvitations(),
    memberOrgId ? listOrganizationMembers(memberOrgId) : Promise.resolve(null),
    getMembershipLabels(),
  ]);
  const invitations = invitationsRes.kind === "ok" ? invitationsRes.invitations : [];
  // Both governance surfaces, composed once and mounted in either branch.
  // A failed directory read says so (SEP-7); an absent schema renders
  // nothing, exactly as the hub did (feature-detected).
  const membershipSections = (
    <>
      <MembershipInvitationsPanel
        invitations={invitations}
        labels={membershipLabels.invitations}
      />
      {membersRes?.kind === "ok" ? (
        <div id="organization-members" className="scroll-mt-20">
          <OrganizationMembersSection
            members={membersRes.members}
            myRole={membersRes.myRole}
            myProfileId={userId}
            organizationId={memberOrgId ?? null}
            labels={membershipLabels.members}
          />
        </div>
      ) : membersRes?.kind === "error" ? (
        <p
          className="text-xs text-text-secondary"
          role="status"
          data-testid="org-members-unavailable"
        >
          {tMembers("members.unavailable")}
        </p>
      ) : null}
    </>
  );

  // The org context below needs the company row only to CONFIRM which
  // organization it mirrors, so it starts alongside the company read, as on
  // the company home (request-cached: the await below reuses this promise).
  // A failure still throws where it is awaited; until then it is not an
  // unhandled rejection.
  const earlyOrgContext = getActiveOrganizationContext();
  void earlyOrgContext.catch(() => undefined);
  // READ access: the manager the resolver accepted reads the organization's
  // record here; only the write surfaces keep the owner/admin read.
  const companyProfile =
    employerCtx.kind === "ok" ? await getAccessibleCompanyById(employerCtx.companyId) : null;
  const companyRow =
    companyProfile && companyProfile.kind === "ok" ? companyProfile.row : null;
  if (!companyRow) {
    return (
      <div className="flex flex-col gap-6" data-testid="company-settings">
        <CompanyNoProfileGuide
          reason={employerCtx.kind === "ok" ? null : employerCtx.reason}
          activeWorkspaceName={employerCtx.kind === "ok" ? null : employerCtx.activeWorkspaceName}
        />
        {membershipSections}
      </div>
    );
  }
  const orgContext = await earlyOrgContext;
  const capabilityOrgId =
    orgContext.organizations.find((o) => o.legacyCompanyId === companyRow.id)?.id ??
    // Only a GOVERNED active organization — never an employee-only one.
    governedActiveOrganizationId(orgContext);
  // THE ORGANIZATION'S LIVING CV (owner P0 2026-11-24): the business
  // profile's own view in its member form, from the organization's records.
  // It is its own block at its own address (`?cv=<tab>`, decision 0034);
  // Settings carries only the way in. Null when this person may not read
  // the history: the page is then plain Settings.
  const cvTab = organizationLivingTab(sp.cv);
  const tRoot = (await getTranslations()) as unknown as CompanyTeamTranslate;
  const livingCv =
    cvTab && capabilityOrgId
      ? await loadOrganizationLivingCv(locale, capabilityOrgId, companyRow.country)
      : null;
  if (cvTab && livingCv) {
    const tabHref = Object.fromEntries(
      ORGANIZATION_LIVING_TABS.map((k) => [k, keepWorkspaceParam(`/${locale}/dashboard/company/settings?cv=${k}`, currentOrg)]),
    ) as Record<OrganizationLivingTab, string>;
    return (
      <div className="flex min-w-0 flex-col gap-4" data-testid="company-settings-living-cv">
        <PageBack href={keepWorkspaceParam("/dashboard/company/settings", currentOrg)}>{t("title")}</PageBack>
        <CompanyTeamProfile
          view={livingCv}
          t={tRoot}
          member={{
            locale,
            tab: cvTab,
            tabHref,
            history: cvTab === "experience" && livingCv.living?.historyDetail ? (
              <BusinessHistoryOverview
                {...livingCv.living.historyDetail}
                locale={locale}
                compact
                placesHref={keepWorkspaceParam(`/${locale}/dashboard/company/history?org=${livingCv.living.historyDetail.organizationId}#company-work-history-places`, currentOrg)}
              />
            ) : undefined,
          }}
        />
      </div>
    );
  }
  const [declaredCapabilities, orgMembers] = await Promise.all([
    capabilityOrgId ? readOrganizationCapabilities(capabilityOrgId) : [],
    getOrgMembersData("company", companyRow.id),
  ]);
  const businessPublicSettings = orgMembers
    ? await getBusinessPublicSettings(orgMembers.orgId)
    : null;

  return (
    <div className="flex flex-col gap-6" data-testid="company-settings">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("title")}</PageTitle>
        <p className="text-sm text-text-secondary">{t("subtitle")}</p>
        {/* ONE canonical company profile — the workspace re-labels itself
            from companies.company_type after every save/refresh. */}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span
            className="rounded-sm border border-brand-cyan/40 bg-brand-cyan/5 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted"
            data-testid="company-dashboard-type-chip"
          >
            {tCompany(`setup.companyTypeOptions.${companyRow.companyType}`)}
          </span>
          {companyRow.companyType === "staffing_agency" ? (
            <span className="text-meta text-text-muted" data-testid="company-dashboard-type-note">
              {tCompany("typeNotes.staffing_agency")}
            </span>
          ) : companyRow.companyType === "client_customer" ? (
            <span className="text-meta text-text-muted" data-testid="company-dashboard-type-note">
              {tCompany("typeNotes.client_customer")}
            </span>
          ) : null}
        </div>
      </header>

      {capabilityOrgId ? (
        <OrganizationLivingEntry
          name={companyRow.legalName ?? companyRow.displayName ?? t("title")}
          href={keepWorkspaceParam(`/${locale}/dashboard/company/settings?cv=overview`, currentOrg)}
          t={tRoot}
        />
      ) : null}

      {/* Honest data-driven status (name, verification status, what to fix). */}
      <CompanyNextActions company={companyRow} />

      <CompanyReadinessSummary
        company={{
          legalName: companyRow.legalName,
          country: companyRow.country,
          registrationCode: companyRow.registrationCode,
          contactEmail: companyRow.contactEmail,
          companyType: companyRow.companyType,
          verificationStatus: companyRow.verificationStatus,
        }}
      />

      {/* The plan is the organization's (one plan covers every role it
          plays). A first-time owner looks for it here, in Settings; it was
          reachable only from the avatar menu. The ONE plan address. */}
      {capabilityOrgId ? (
        <Link
          href={accountPlanHref(capabilityOrgId) as "/dashboard"}
          className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
          data-testid="company-settings-plan-link"
        >
          {tRoot("accountPlan.title")} →
        </Link>
      ) : null}

      {/* WHO GOVERNS THIS ORGANIZATION — the member directory (role-distinct
          controls inside) and the invitations addressed to me. */}
      {membershipSections}

      {/* Identity, readiness and members stay open; the rest of the settings
          are one tap away (owner 2026-10-10). Deep links (#company-capabilities,
          #public-business-profile) open the fold. */}
      <DetailsHashOpener targetId="settings-more" />
      <Fold id="settings-more" title={tDisclosure("moreTools")} hint={t("moreToolsHint")} testId="settings-more">
        {/* One plain question, several honest answers: what this organization DOES. */}
        {capabilityOrgId ? (
          <div id="company-capabilities" className="scroll-mt-20">
            <OrganizationCapabilitiesCard
              organizationId={capabilityOrgId}
              declared={declaredCapabilities}
            />
            {returnTo ? (
              <PageBack href={returnTo} className="mt-4" data-testid="settings-return-to-action">
                {tCompany("learners.invite")}
              </PageBack>
            ) : null}
          </div>
        ) : null}

        {orgMembers && businessPublicSettings && (
          <div id="public-business-profile" className="scroll-mt-20">
            <BusinessPublicProfilePanel
              orgId={orgMembers.orgId}
              needsMigration={businessPublicSettings.kind === "needs-migration"}
              settings={
                businessPublicSettings.kind === "ok" ? businessPublicSettings.settings : null
              }
              locale={locale}
            />
          </div>
        )}

        <OrgTier1Warning />

        <section
          className="card-border flex flex-col gap-2 p-4"
          data-testid="company-dashboard-pilot-disclaimer"
        >
          <p className="text-sm text-text-secondary">{tCompany("pilotDisclaimer")}</p>
        </section>

        {/* WAGON 10 (areas 18+19) — typed INTERNAL help requests. Creates an
            operator-visible customer_requests record; sends nothing. */}
        <HelpRequestPanel demandOptions={[]} />

        <FeatureNote testId="feature-note-company">{tNotes("companySpace")}</FeatureNote>

      </Fold>

      <Link
        href="/dashboard/profile"
        className="self-start text-sm text-brand-blue hover:underline"
        data-testid="company-dashboard-profile-link"
      >
        {tCompany("profileLink")} →
      </Link>
    </div>
  );
}
