import { ClipboardList, FilePlus2, IdCard, NotebookPen } from "lucide-react";
import { countryOptionsForLocale } from "@/lib/location/country-options";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { LocalizedDocumentLink } from "@/components/navigation/localized-document-link";
import { BUYER_MENU_HREF } from "@/lib/navigation/work-areas";
import { PageBack } from "@/components/app/premium/page-back";
import { Link } from "@/lib/i18n/navigation";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { OrgTier1Warning } from "@/components/app/org-tier1-warning";
import { DemandDraftForm } from "@/components/app/demand-draft-form";
import { BuyerRequestsSection } from "@/components/app/buyer-requests-section";
import { CompanyActionNextActions } from "@/components/app/company-action-next-actions";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { getDemandDraft } from "@/lib/demand/demand-drafts";
import { getOwnCustomer } from "@/lib/buyer/customers";
import { listOwnCustomerRequests } from "@/lib/buyer/customer-requests";
import { OPEN_DEMAND_STATUSES } from "@/lib/reports/reports-hub";
import { listOwnAttachments } from "@/lib/buyer/customer-request-attachments";
import { PremiumActionDeck } from "@/components/ui/premium-action-card";
import { PageTitle } from "@/components/app/premium/page-title";
import { ListingPurchasesSection } from "@/components/app/listing-purchases-section";
import { listMyListingPurchases } from "@/lib/marketplace/listing-purchases";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/buyer", "roleDashboards.buyer.title");

const BUYER_FIELDS = [
  { key: "serviceType" as const, labelKey: "field.serviceType.label", placeholderKey: "field.serviceType.placeholder", variant: "text" as const },
  { key: "location" as const, labelKey: "field.location.label", placeholderKey: "field.location.placeholder", variant: "text" as const },
  { key: "timing" as const, labelKey: "field.timing.label", placeholderKey: "field.timing.placeholder", variant: "text" as const },
  { key: "budget" as const, labelKey: "field.budget.label", placeholderKey: "field.budget.placeholder", variant: "text" as const },
  { key: "notes" as const, labelKey: "field.notes.label", placeholderKey: "field.notes.placeholder", variant: "textarea" as const },
];

/**
 * ONE SCREEN PER BLOCK (owner decision 0034, 2026-11-24). The page was one
 * 4.4-screen scroll at 390 px: profile, requests, the request form and the
 * private notes, one under another. Each is now a block with its own address
 * (`?tab=`), reached from the buyer directory.
 */
const BUYER_TABS = ["requests", "new", "profile", "notes"] as const;
type BuyerTab = (typeof BUYER_TABS)[number];

export default async function BuyerDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ tab?: string; status?: string }>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  const asked = sp?.tab;
  const tab = asked === "menu" ? "menu" : BUYER_TABS.includes(asked as BuyerTab) ? (asked as BuyerTab) : "requests";
  setRequestLocale(locale);
  await requireRoleOrRedirect(locale, "customer");

  const t = await getTranslations("roleDashboards.buyer");
  const tSpaces = await getTranslations("spaces");
  const tSetup = await getTranslations("roleDashboards.buyer.setup");
  const tRequests = await getTranslations("roleDashboards.buyer.requests");
  const menuTitle = (await getTranslations("activitySetupHub"))("buyer");
  const functions = {
    requests: { label: tRequests("listHeading"), icon: ClipboardList },
    new: { label: tRequests("newRequestHeading"), icon: FilePlus2 },
    profile: { label: tSetup("formTitle"), icon: IdCard },
    notes: { label: tRequests("fieldNotes"), icon: NotebookPen },
  };

  if (tab === "menu") {
    return (
      <div className="flex min-w-0 flex-col gap-6" data-testid="buyer-dashboard">
        <header className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <PageBack href="/dashboard" data-testid="back-to-action-center">{t("backToActions")}</PageBack>
            <Link
              href="/dashboard"
              className="shrink-0 rounded-md border border-brand-blue/40 px-2.5 py-1 text-xs font-medium text-brand-blue transition-colors hover:bg-brand-blue/10"
              data-testid="room-my-spaces-link"
            >
              {tSpaces("mySpaces")} →
            </Link>
          </div>
          {/* Breadcrumb: this is an ACTION under the company identity, not a
              separate top-level system. */}
          <p
            className="font-mono text-meta uppercase tracking-label text-text-muted"
            data-testid="company-context"
          >
            {t("companyContext")}
          </p>
          <PageTitle>{menuTitle}</PageTitle>
        </header>
        <PremiumActionDeck
          ariaLabel={menuTitle}
          testId="buyer-tabs"
          className="[&_a]:[overflow-wrap:anywhere] lg:[&>ul]:grid-cols-4"
          items={BUYER_TABS.map((id) => ({
            key: id,
            href: id === "requests" ? "/dashboard/buyer" : `/dashboard/buyer?tab=${id}`,
            ...functions[id],
            documentLink: true,
            testId: `buyer-tab-${id}`,
          }))}
        />
      </div>
    );
  }

  // The two synthetic placeholder titles are shared with the company
  // read-back, so both surfaces render them from ONE source of truth.
  const tDemandReadback = await getTranslations("demandReadback");
  const existingDraft = await getDemandDraft("buyer_request");
  const customerRead = await getOwnCustomer();
  const customer = customerRead.kind === "ok" ? customerRead.row : null;
  const migrationNeeded = customerRead.kind === "needs-migration";
  const requestsResult = await listOwnCustomerRequests();
  const purchasesResult = await listMyListingPurchases();
  // The "open" figure of the reports, by its own list of statuses.
  const openOnly = tab === "requests" && sp?.status === "open";
  const shownRequests: typeof requestsResult =
    openOnly && requestsResult.kind === "ok"
      ? {
          kind: "ok",
          rows: requestsResult.rows.filter((r) => (OPEN_DEMAND_STATUSES as readonly string[]).includes(r.status)),
        }
      : requestsResult;
  const attachmentsResultRaw = await listOwnAttachments();
  type AttachmentItemDto = {
    id: string;
    requestId: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    analysisStatus: string;
    createdAt: string;
  };
  type AttachmentsState =
    | { kind: "ok"; rows: readonly AttachmentItemDto[] }
    | { kind: "needs-migration"; rows: readonly AttachmentItemDto[] }
    | { kind: "error"; rows: readonly AttachmentItemDto[]; message: string };
  const attachmentsResult: AttachmentsState =
    attachmentsResultRaw.kind === "ok"
      ? {
          kind: "ok",
          rows: attachmentsResultRaw.rows.map((a) => ({
            id: a.id,
            requestId: a.requestId,
            fileName: a.fileName,
            mimeType: a.mimeType,
            fileSizeBytes: a.fileSizeBytes,
            analysisStatus: a.analysisStatus,
            createdAt: a.createdAt,
          })),
        }
      : attachmentsResultRaw.kind === "needs-migration"
        ? { kind: "needs-migration", rows: [] }
        : { kind: "error", rows: [], message: attachmentsResultRaw.message };
  const tAttachments = await getTranslations(
    "roleDashboards.buyer.requests.attachments",
  );
  const tUnderstanding = await getTranslations(
    "roleDashboards.buyer.requests.understanding",
  );

  const requestsLabels = {
    syntheticTitle: {
      hiringWorkers: tDemandReadback("syntheticTitle.hiringWorkers"),
      agencyPartnership: tDemandReadback("syntheticTitle.agencyPartnership"),
    },
    heading: tRequests("heading"),
    subheading: tRequests("subheading"),
    newRequestHeading: tRequests("newRequestHeading"),
    newRequestSubtitle: tRequests("newRequestSubtitle"),
    fieldTitle: tRequests("fieldTitle"),
    fieldTitlePlaceholder: tRequests("fieldTitlePlaceholder"),
    fieldTitleHelp: tRequests("fieldTitleHelp"),
    fieldNeedSummary: tRequests("fieldNeedSummary"),
    fieldNeedSummaryPlaceholder: tRequests("fieldNeedSummaryPlaceholder"),
    fieldCountry: tRequests("fieldCountry"),
    fieldCountryPlaceholder: tRequests("fieldCountryPlaceholder"),
    fieldLocation: tRequests("fieldLocation"),
    fieldLocationPlaceholder: tRequests("fieldLocationPlaceholder"),
    fieldRole: tRequests("fieldRole"),
    fieldRolePlaceholder: tRequests("fieldRolePlaceholder"),
    fieldTeamSize: tRequests("fieldTeamSize"),
    fieldTeamSizePlaceholder: tRequests("fieldTeamSizePlaceholder"),
    fieldStartPeriod: tRequests("fieldStartPeriod"),
    fieldStartPeriodPlaceholder: tRequests("fieldStartPeriodPlaceholder"),
    fieldDuration: tRequests("fieldDuration"),
    fieldDurationPlaceholder: tRequests("fieldDurationPlaceholder"),
    fieldLanguage: tRequests("fieldLanguage"),
    fieldLanguagePlaceholder: tRequests("fieldLanguagePlaceholder"),
    fieldNotes: tRequests("fieldNotes"),
    fieldNotesPlaceholder: tRequests("fieldNotesPlaceholder"),
    statusLabel: tRequests("statusLabel"),
    statusDraft: tRequests("statusDraft"),
    statusSubmitted: tRequests("statusSubmitted"),
    statusHelp: tRequests("statusHelp"),
    submit: tRequests("submit"),
    resultSaved: tRequests("resultSaved"),
    resultNeedsMigration: tRequests("resultNeedsMigration"),
    resultInvalid: tRequests("resultInvalid"),
    resultError: tRequests("resultError"),
    listHeading: tRequests("listHeading"),
    emptyStateHeading: tRequests("emptyStateHeading"),
    emptyStateBody: tRequests("emptyStateBody"),
    columnTitle: tRequests("columnTitle"),
    columnStatus: tRequests("columnStatus"),
    columnUpdated: tRequests("columnUpdated"),
    manualReviewBanner: tRequests("manualReviewBanner"),
    migrationBlockerHeading: tRequests("migrationBlockerHeading"),
    migrationBlockerBody: tRequests("migrationBlockerBody"),
    attachmentsHeading: tAttachments("heading"),
    attachmentsEmpty: tAttachments("empty"),
    attachmentsMigrationBlocker: tAttachments("migrationBlocker"),
    attachmentsAnalysisFallback: tAttachments("analysisFallback"),
    attachmentsUploader: {
      addButton: tAttachments("addButton"),
      uploadingLabel: tAttachments("uploadingLabel"),
      successLabel: tAttachments("successLabel"),
      errorTooLarge: tAttachments("errorTooLarge"),
      errorBadType: tAttachments("errorBadType"),
      errorNeedsMigration: tAttachments("errorNeedsMigration"),
      errorGeneric: tAttachments("errorGeneric"),
      removeLabel: tAttachments("removeLabel"),
      removingLabel: tAttachments("removingLabel"),
      sizeHelp: tAttachments("sizeHelp"),
      allowedHelp: tAttachments("allowedHelp"),
    },
    understanding: {
      panelHeading: tUnderstanding("panelHeading"),
      basicsHeading: tUnderstanding("basicsHeading"),
      labelStatus: tUnderstanding("labelStatus"),
      labelCreated: tUnderstanding("labelCreated"),
      labelDescription: tUnderstanding("labelDescription"),
      noDescription: tUnderstanding("noDescription"),
      readinessHeading: tUnderstanding("readinessHeading"),
      readinessStatus: {
        no_files: tUnderstanding("readinessStatus.no_files"),
        files_added: tUnderstanding("readinessStatus.files_added"),
        enough_for_manual_review: tUnderstanding(
          "readinessStatus.enough_for_manual_review",
        ),
        needs_more_info: tUnderstanding("readinessStatus.needs_more_info"),
      },
      honestMessage: tUnderstanding("honestMessage"),
      nextActionHeading: tUnderstanding("nextActionHeading"),
      nextAction: {
        add_first_file: tUnderstanding("nextAction.add_first_file"),
        add_more_project_details: tUnderstanding(
          "nextAction.add_more_project_details",
        ),
        administrator_will_review: tUnderstanding(
          "nextAction.administrator_will_review",
        ),
      },
      filesHeading: tUnderstanding("filesHeading"),
      analysisStatusLabel: tUnderstanding("analysisStatusLabel"),
      analysisNotStarted: tUnderstanding("analysisNotStarted"),
      fileReviewChip: tUnderstanding("fileReviewChip"),
      requestStatus: {
        draft: tUnderstanding("requestStatus.draft"),
        submitted: tUnderstanding("requestStatus.submitted"),
        in_review: tUnderstanding("requestStatus.in_review"),
        needs_followup: tUnderstanding("requestStatus.needs_followup"),
        approved: tUnderstanding("requestStatus.approved"),
        closed: tUnderstanding("requestStatus.closed"),
      },
      extractionReadiness: {
        future_readable_text_file: tUnderstanding(
          "extractionReadiness.future_readable_text_file",
        ),
        future_pdf_reader_needed: tUnderstanding(
          "extractionReadiness.future_pdf_reader_needed",
        ),
        future_ocr_needed: tUnderstanding(
          "extractionReadiness.future_ocr_needed",
        ),
        manual_review_only: tUnderstanding(
          "extractionReadiness.manual_review_only",
        ),
      },
      completion: {
        heading: tUnderstanding("completion.heading"),
        doneLabel: tUnderstanding("completion.doneLabel"),
        missingLabel: tUnderstanding("completion.missingLabel"),
        items: {
          description: tUnderstanding("completion.items.description"),
          files: tUnderstanding("completion.items.files"),
          location: tUnderstanding("completion.items.location"),
          timing: tUnderstanding("completion.items.timing"),
        },
      },
      timeline: {
        heading: tUnderstanding("timeline.heading"),
        events: {
          request_created: tUnderstanding("timeline.events.request_created"),
          file_attached: tUnderstanding("timeline.events.file_attached"),
          automatic_reading_not_enabled: tUnderstanding(
            "timeline.events.automatic_reading_not_enabled",
          ),
          manual_review_pending: tUnderstanding(
            "timeline.events.manual_review_pending",
          ),
        },
      },
      workflow: {
        heading: tUnderstanding("workflow.heading"),
        futureLabel: tUnderstanding("workflow.futureLabel"),
        steps: {
          request: tUnderstanding("workflow.steps.request"),
          files: tUnderstanding("workflow.steps.files"),
          readiness: tUnderstanding("workflow.steps.readiness"),
          adminReview: tUnderstanding("workflow.steps.adminReview"),
          futureHelper: tUnderstanding("workflow.steps.futureHelper"),
        },
      },
    },
  };

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="buyer-dashboard">
      <header className="flex flex-col gap-3">
        <PageBack href={BUYER_MENU_HREF} prefetch={false} data-testid="buyer-back-to-menu">
          {menuTitle}
        </PageBack>
        <PageTitle>{functions[tab].label}</PageTitle>
      </header>

      {tab === "profile" ? (
        <>
      <CompanyActionNextActions room="buyer" primaryHref="/dashboard/start/buyer" />

      <section
        className="card-border flex flex-col gap-2 p-4"
        data-testid="buyer-dashboard-pilot-disclaimer"
      >
        <p className="text-sm text-text-secondary">{t("pilotDisclaimer")}</p>
      </section>

      <OrgTier1Warning />

      {customer ? (
        <section
          className="card-border relative flex flex-col gap-3 p-5"
          data-testid="buyer-dashboard-customer-state"
        >
          <header className="flex items-center gap-2">
            <span className="rounded bg-state-success/20 px-2 py-0.5 text-xs text-state-success">
              ✓
            </span>
            <h2 className="font-display text-lg font-semibold text-text-primary">
              {tSetup("existingHeading")}
            </h2>
          </header>
          <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-text-muted">{tSetup("contactName")}</dt>
              <dd className="text-text-primary">{customer.contactName ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">{tSetup("customerType")}</dt>
              <dd className="text-text-primary">
                {tSetup(`customerTypeOptions.${customer.customerType}`)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">{tSetup("country")}</dt>
              <dd className="text-text-primary">{customer.country ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">{tSetup("market")}</dt>
              <dd className="text-text-primary">{customer.market ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">{tSetup("contactPreference")}</dt>
              <dd className="text-text-primary">
                {tSetup(`contactPreferenceOptions.${customer.contactPreference}`)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">{tSetup("reviewStatus")}</dt>
              <dd className="text-text-primary">
                {tSetup(`reviewStatusOptions.${customer.reviewStatus}`)}
              </dd>
            </div>
          </dl>
          <Link
            href={"/dashboard/start/buyer" as "/dashboard"}
            className={`self-start text-sm text-brand-blue hover:underline ${CARD_LINK_CLASS}`}
            data-testid="buyer-dashboard-edit-setup"
          >
            ← {tSetup("formTitle")}
          </Link>
        </section>
      ) : migrationNeeded ? (
        <section
          className="card-border flex flex-col gap-2 p-5"
          data-testid="buyer-dashboard-migration-blocker"
        >
          <header className="flex items-center gap-2">
            <span className="rounded bg-state-warning/20 px-2 py-0.5 text-xs text-state-warning">
              {tSetup("blockedBadge")}
            </span>
            <h2 className="font-display text-lg font-semibold text-text-primary">
              {tSetup("migrationBlockerHeading")}
            </h2>
          </header>
          <p className="text-sm text-text-secondary">
            {tSetup("migrationBlockerBody")}
          </p>
        </section>
      ) : (
        <section
          className="card-border flex flex-col gap-2 p-5"
          data-testid="buyer-dashboard-no-customer-yet"
        >
          <p className="text-sm text-text-secondary">
            {tSetup("formSubtitle")}
          </p>
          <Link
            href={"/dashboard/start/buyer" as "/dashboard"}
            className="self-start text-sm text-brand-blue hover:underline"
            data-testid="buyer-dashboard-goto-setup"
          >
            {tSetup("submit")} →
          </Link>
        </section>
      )}
        </>
      ) : null}

      {tab === "requests" || tab === "new" ? (
        <>
          {tab === "requests" ? (
            <>
      {/* The way from the buyer workspace to the providers (J-13): the ONE
          service-request loop, where active offerings are discovered and
          requested. Navigation only — no second intake. */}
      <div className="flex flex-wrap gap-2">
        {requestsResult.kind === "ok" && requestsResult.rows.length > 0 && (
          <LocalizedDocumentLink
            href="/dashboard/buyer?tab=new"
            className="inline-flex min-h-11 items-center rounded-md border border-brand-blue px-3 text-sm font-medium text-brand-blue hover:bg-brand-blue/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
            data-testid="buyer-requests-new-link"
          >
            {functions.new.label}
          </LocalizedDocumentLink>
        )}
        <Link
          href={"/dashboard/service-requests" as "/dashboard"}
          className="inline-flex min-h-11 items-center self-start rounded-md border border-brand-blue px-3 text-sm text-brand-blue hover:bg-brand-blue/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
          data-testid="buyer-dashboard-find-provider"
        >
          {t("findProviderLink")} →
        </Link>
      </div>
            </>
          ) : null}
      {openOnly ? (
        <p className="flex flex-wrap items-center gap-x-3 text-sm" data-testid="buyer-requests-open-filter">
          <span className="font-medium text-text-primary">{(await getTranslations("reports"))("org.demand.open")}</span>
          <Link
            href="/dashboard/buyer"
            className="inline-flex min-h-11 items-center text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
          >
            {(await getTranslations("marketplace"))("filterClear")}
          </Link>
        </p>
      ) : null}
      <BuyerRequestsSection
        listResult={shownRequests}
        attachmentsResult={attachmentsResult}
        labels={requestsLabels}
        countryOptions={countryOptionsForLocale(locale)}
        view={tab === "new" ? "form" : "list"}
      />
        </>
      ) : null}

      {/* Goods the buyer asked to buy from marketplace listings (6.13) — the
          same rows the listings page shows; renders nothing until the
          purchases migration is applied. */}
      <ListingPurchasesSection result={purchasesResult} sides={["buyer"]} locale={locale} />

      {tab === "notes" ? (
      <section
        className="card-border flex flex-col gap-4 p-5"
        data-testid="buyer-dashboard-first-action"
      >
        <header className="flex flex-col gap-1">
          <h2 className="font-display text-lg font-semibold text-text-primary">
            {t("firstAction.title")}
          </h2>
          <p className="text-sm text-text-secondary">
            {t("firstAction.body")}
          </p>
        </header>
        <DemandDraftForm
          draftType="buyer_request"
          fields={BUYER_FIELDS}
          i18nNamespace="roleDashboards.buyer.draftForm"
          initialDraft={existingDraft}
        />
      </section>
      ) : null}

      {tab === "profile" ? (
      <Link
        href="/dashboard/profile"
        className="self-start text-sm text-brand-blue hover:underline"
        data-testid="buyer-dashboard-profile-link"
      >
        {t("profileLink")} →
      </Link>
      ) : null}
    </div>
  );
}
