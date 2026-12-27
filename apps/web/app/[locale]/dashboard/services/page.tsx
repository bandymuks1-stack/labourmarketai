import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { ArrowRight } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { createClient } from "@/lib/supabase/server";
import { listOwnServiceOfferings } from "@/lib/services/service-offerings";
import {
  ServiceOfferingsSection,
  type ServiceOfferingsLabels,
} from "@/components/app/service-offerings-section";
import { PageTitle } from "@/components/app/premium/page-title";
import { TeamDemandOfferForm } from "@/components/app/team-demand-offer-form";
import {
  getActiveOrganizationContext,
  governedActiveOrganizationId,
} from "@/lib/company/active-organization";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { projectOrganizationAuthority } from "@/lib/company/organization-authority";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/services", "serviceOfferings.pageTitle");


/**
 * Services — provider-owned service offerings (W8 Phase 1). Authenticated
 * dashboard surface: a provider manages the REAL services they offer (create /
 * edit / activate-pause / delete their own). RLS scopes every row to the caller.
 *
 * Honest degradation: until the owner applies the service_offerings migration,
 * `listOwnServiceOfferings` returns `needs-migration` and the section shows a
 * calm "not available yet" state — never an error, never a fake offering.
 */
export default async function ServicesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ need?: string | string[] }>;
}) {
  const { locale } = await params;
  // `?need=` — the company home's "Offer our company" door: the offer form
  // opens on that ONE need (a preselection only; the form re-checks it).
  const needParam = (await searchParams)?.need;
  const focusNeed = typeof needParam === "string" && UUID_RE.test(needParam) ? needParam : undefined;
  setRequestLocale(locale);
  // A link into the organization's offer board (`board=1` or `need=`) names
  // the organization it was made in (`org`, PR #4014's binding). The ONE
  // destination gate compares it with the active workspace in this same
  // request, before any read: after a switch to B in another tab, a door
  // made in A offers the switch back instead of a form that acts for B
  // (PR #4077). A bare link (the person's own offerings) is not gated.
  const linkGate = await workspaceLinkGate("/dashboard/services", searchParams);
  if (linkGate) return linkGate;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login?next=/${locale}/dashboard/services`);

  // The offerings and the employer context are independent reads: one round
  // trip instead of two in sequence (screen-to-screen speed, 2026-12-02).
  const [t, tListings, result, employerCtx, orgCtx] = await Promise.all([
    getTranslations("serviceOfferings"),
    getTranslations("marketplaceListings"),
    listOwnServiceOfferings(),
    resolveEmployerCompanyContext(),
    getActiveOrganizationContext(),
  ]);
  // A failed read degrades to the same calm "not available" state as an
  // unapplied migration — never to "you have no offerings" (audit 2026-10-16).
  const needsMigration = result.kind === "needs-migration" || result.kind === "unavailable";
  const rows = result.kind === "ok" ? result.rows : [];
  const closedSupported = result.kind === "ok" && result.closedSupported === true;
  // The same publisher choice as the listing form (`/dashboard/listings`): the
  // active workspace's organization, when the person governs it.
  const governedId = governedActiveOrganizationId(orgCtx);
  const publisher =
    result.kind === "ok" && result.organizationSupported === true && governedId && orgCtx.activeOrganization
      ? { id: governedId, name: orgCtx.activeOrganization.name }
      : null;
  // "What we offer" is where a provider (an agency, a subcontractor) looks
  // for work to offer on: the open needs it may offer ITSELF against are the
  // same form the People door carries, for the same authority (owner/admin;
  // the database re-checks). A person without an organization sees no form.
  // (`employerCtx` is read in the batch above.)
  const canOfferOrganization =
    employerCtx.kind === "ok" &&
    projectOrganizationAuthority({
      role: employerCtx.role,
      isCreator: employerCtx.isCreator,
      invitationDelegate: employerCtx.invitationDelegate,
    }).canManageInvitations;

  const labels: ServiceOfferingsLabels = {
    title: t("title"),
    intro: t("intro"),
    notAvailable: t("notAvailable"),
    empty: t("empty"),
    addButton: t("addButton"),
    addPartnership: t("addPartnership"),
    formTitleLabel: t("form.titleLabel"),
    formTitlePlaceholder: t("form.titlePlaceholder"),
    formDescriptionLabel: t("form.descriptionLabel"),
    formDescriptionPlaceholder: t("form.descriptionPlaceholder"),
    formCategoryLabel: t("form.categoryLabel"),
    formCategoryPlaceholder: t("form.categoryPlaceholder"),
    formCountryLabel: t("form.countryLabel"),
    formRemoteLabel: t("form.remoteLabel"),
    formPublicLabel: t("form.publicLabel"),
    formPublicHint: t("form.publicHint"),
    publicAudience: t("publicAudience"),
    memberAudience: t("memberAudience"),
    formRateLabel: t("form.rateLabel"),
    formRateHint: t("form.rateHint"),
    save: t("save"),
    saving: t("saving"),
    cancel: t("cancel"),
    edit: t("edit"),
    errorTitleRequired: t("errorTitleRequired"),
    errorCountry: t("errorCountry"),
    errorGeneric: t("errorGeneric"),
    errorHasRequests: t("errorHasRequests"),
    remoteBadge: t("remoteBadge"),
    publisherLabel: tListings("formPublisherLabel"),
    publisherSelf: tListings("publisherSelf"),
    publishedAs: tListings("publishedAs", { name: publisher?.name ?? "" }),
    publishedAsOrganization: tListings("publishedAsOrganization"),
  };

  return (
    <div className="flex flex-col gap-4" data-testid="services-page">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("pageTitle")}</PageTitle>
        <p className="text-sm leading-relaxed text-text-secondary">{t("pageLead")}</p>
      </header>
      <ServiceOfferingsSection
        initialRows={rows}
        needsMigration={needsMigration}
        closedSupported={closedSupported}
        publicSearchSupported={result.kind === "ok" && result.publicSearchSupported === true}
        publisher={publisher}
        labels={labels}
        locale={locale}
      />
      {canOfferOrganization && employerCtx.kind === "ok" ? (
        <div id="open-needs" className="scroll-mt-20">
          <TeamDemandOfferForm
            teamId={employerCtx.organizationId}
            memberCount={0}
            kind="organization"
            defaultOpen={focusNeed !== undefined}
            initialRequestId={focusNeed}
          />
        </div>
      ) : null}
      {/* Cross-link to the other half of the loop — where requests for these
          services arrive and are answered. Quiet, secondary affordance. */}
      <Link
        href={"/dashboard/service-requests" as "/dashboard"}
        data-testid="services-to-requests-link"
        className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-text-muted transition-colors hover:text-brand-blue"
      >
        {t("linkToRequests")}
        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
      </Link>
    </div>
  );
}
