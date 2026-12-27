import { statedPayText } from "@/lib/worker/stated-pay";
import { Suspense, type ReactNode } from "react";
import { countryDisplayName } from "@/lib/location/country-model";
import { setRequestLocale, getTranslations } from "next-intl/server";
import Link from "next/link";

import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { resolveNeedsAudience } from "@/lib/company/agency-capability";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import { type EmployerCompanyContext, resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { linkedWorkspaceNotice } from "@/lib/navigation/linked-workspace-notice";
import { pageWorkspaceOf, repeatedWorkspaceParamNotice, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { linkedOrganizationAdmissible } from "@/lib/auth/org-link-recovery";
import { readOrganizationCapabilitiesState } from "@/lib/organizations/capability-read";
import { EmployerContextNotice } from "@/components/app/employer-context-notice";
import { NeedDoorLink } from "@/components/app/need-door-link";
import {
  listCompanyDemands,
  readCompanyDemandsResult,
  runScouting,
  type ScoutSafeCandidate,
  type ShortlistStatus,
} from "@/lib/scouting/scouting";
import { listPendingInterestCountsForCompany, readEmployerInterestNotice } from "@/lib/opportunities/interest";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { resolveDemandTitle } from "@/lib/demand/sanitize-demand-title";
import { anonymizedToken } from "@/lib/scouting/scout-safe-view";
import { anonymizedWorkerLabel } from "@/lib/visibility/worker-profile-visibility";
// Real two-subject bridge (issue #859): candidates a connected agency proposed
// for THIS demand (which the client owns) — reviewed with the SAME canonical
// controls below, keyed on (requestId, workerId).
import {
  countOpenCandidateOffersByRequest,
  listOfferedCandidatesForRequest,
  readOfferBookingStatuses,
} from "@/lib/agency/bridge-read";
import { mostOfferedOpenRequest } from "@/lib/agency/bridge-model";
import { TeamOffersReceived } from "@/components/app/team-offers-received";
import { loadTeamOffersForDemand, countOpenTeamOffersByDemand } from "@/lib/company/team-offer";
import { listManagedProjects } from "@/lib/projects/projects";
import {
  hasActiveScoutFilters,
  parseScoutFilterParams,
  type ScoutFilters,
} from "@/lib/scouting/scout-filters";
import {
  getScoutingContactRequestStates,
  type ScoutingContactRequestStates,
} from "@/lib/privacy/contact-disclosure-actions";
import { RequestContactDetailsButton } from "@/components/app/request-contact-details-button";
import {
  IdentityDisclosure,
  PersonIdentityCard,
  type IdentityMeta,
} from "@/components/app/identity/person-identity-card";
import { getApplicantIdentity, type ApplicantIdentity } from "@/lib/scouting/applicant-identity";
import { personMonogram } from "@/lib/visual/avatar-monogram";
import { ScoutingShortlistButtons } from "@/components/app/scouting-shortlist-buttons";
import { PreparedShortlistPanel, type PreparedShortlistRow } from "@/components/app/prepared-shortlist-panel";
import { prepareShortlist } from "@/lib/scouting/prepared-shortlist";
import { CompanyInterestAck } from "@/components/app/company-interest-ack";
import { DemandLifecycleControls } from "@/components/app/demand-lifecycle-controls";
import { JourneyStrip } from "@/components/app/journey-strip";
import { buildDemandJourney } from "@/lib/demand/demand-journey-model";
import { AutoMatchReceiptNote } from "@/components/app/auto-match-receipt-note";
import { readLastAutoMatchReceipt } from "@/lib/scouting/auto-match";
import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import { AvailableSupplySection } from "@/components/app/available-supply-section";
import { listAvailableSupplyForEmployer } from "@/lib/supply/employer-supply-discovery";
import { isShortlistedForContact } from "@/lib/communication/communication-eligibility";
import { RequestCommunicationButton } from "@/components/app/request-communication-button";
import { ProposeBookingButton } from "@/components/app/propose-booking-button";
import { OfferDecisionButtons } from "@/components/app/offer-decision-buttons";
import { loadOfferTermViews } from "@/lib/agency/placement-term-view";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { TelemetryView } from "@/components/app/telemetry-view";
import type { CompanyCandidateLabel } from "@/lib/scouting/candidate-readiness";
import {
  deriveCandidatePipelineStage,
  nextActionForStage,
  type CandidatePipelineStage,
} from "@/lib/pipeline/candidate-pipeline";
import { loadDemandPipelineFacts } from "@/lib/pipeline/candidate-pipeline-facts";
import { loadDemandHistory } from "@/lib/demand/demand-history-facts";
import { DemandHistoryList } from "@/components/app/demand-history-list";
import { PageTitle } from "@/components/app/premium/page-title";
import { Card } from "@/components/ui/Card";
import { StatusChip, type StatusChipVariant } from "@/components/app/status-chip";
import { chipLinkClassName } from "@/components/ui/Chip";
import { buttonLinkClassName } from "@/components/ui/Button";
import { Check } from "lucide-react";
import { CollaborationChecksNote } from "@/components/app/collaboration-checks-note";
import { started } from "@/lib/perf/started";
import { SkeletonBlock, SkeletonScreen } from "@/components/app/skeleton";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { PendingReceivedOffers, offerDecisionLabels } from "./pending-received-offers";
import { OfferNoticePanel } from "../offer-notice-panel";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/scouting", "scouting.title");


/** A worker's own standing interest in this need — the signal the interest
 *  card's in-app contact action is server-gated on. */
function hasStandingInterest(status: string | null | undefined): boolean {
  return status === "interested" || status === "reviewed" || status === "contacted";
}

/** Readiness label -> the shared status pill's tone (phone pass 2026-11-19:
 *  was a hand-written pill with the same three colour families). */
const READINESS_TONE: Record<CompanyCandidateLabel, StatusChipVariant> = {
  can_be_considered: "success",
  limited_information: "attention",
  not_enough_information: "neutral",
};

/** Visual tone per canonical pipeline stage (derived, never stored — P4). */
const PIPELINE_TONE: Record<CandidatePipelineStage, string> = {
  new: "border-ink-500 bg-ink-800 text-text-secondary",
  reviewing: "border-brand-blue/40 bg-brand-blue/10 text-brand-blue",
  contacted: "border-brand-cyan/40 bg-brand-cyan/10 text-brand-cyan",
  interview: "border-state-amber/40 bg-state-amber/10 text-state-amber",
  offer: "border-state-warning/40 bg-state-warning/10 text-state-warning",
  accepted: "border-state-success/40 bg-state-success/10 text-state-success",
  rejected: "border-ink-500 bg-ink-800/40 text-text-muted",
};

/** Honest freshness badge tone (Wagon 1) — same buckets as the visual
 *  worker-card activity dot. Dormant is demoted in ranking, never hidden. */
const FRESHNESS_TONE: Record<"active" | "recent" | "dormant", string> = {
  active: "border-state-success/40 bg-state-success/10 text-state-success",
  recent: "border-state-amber/40 bg-state-amber/10 text-state-amber",
  dormant: "border-ink-500 bg-ink-800/40 text-text-muted",
};

/**
 * Company scouting (Step 3B). The company picks one of its OWN structured
 * demands; the deterministic match-v1 engine runs over the employer-discoverable
 * worker supply; ranked candidates show status + the §19 skill-fit basis +
 * why/gaps; the company shortlists.
 *
 * VISIBILITY (Step 3A): every candidate is an anonymized, profile-safe preview
 * (toShortlistSafePreview) — no name, no contact, no bio/profile_text. Contacts
 * stay hidden (no paid unlock). Communication/booking is NOT built here: a
 * transparent status (driven by canStartCommunicationOrBooking) only explains
 * when it could open. Honest empty/needs-structuring states — no fake
 * candidates, no fake scores, no fake verification.
 */

function interestAcknowledgementLabels(t: Awaited<ReturnType<typeof getTranslations>>) {
  return {
    statusLabels: Object.fromEntries(
      ["interested", "reviewed", "contacted"]
        .filter((status) => t.has(`ack.status.${status}`))
        .map((status) => [status, t(`ack.status.${status}` as never)]),
    ),
    markReviewed: t("ack.markReviewed"),
    markContacted: t("ack.markContacted"),
    internalNote: t("ack.internalNote"),
    error: t("ack.error"),
    notAvailable: t("ack.notAvailable"),
  };
}

export default async function CompanyScoutingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    request?: string;
    interestNotice?: string | string[];
    needs?: string;
    pendingOffers?: string;
    offerNotice?: string | string[];
    offer?: string | string[];
    /** The organization a notice was sent for (lib/navigation/workspace-href.ts). */
    org?: string | string[];
    skill?: string;
    country?: string;
    available?: string;
  }>;
}) {
  const { locale } = await params;
  const { request, interestNotice, needs, pendingOffers, offerNotice, offer, org, ...rawFilterParams } = await searchParams;
  // Bounded facet filters (Wagon 1): syntax-validated here, allowlisted
  // against the visible supply inside runScouting — never widening.
  const requestedFilters = parseScoutFilterParams(rawFilterParams);
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams);
  if (repeatedOrg) return repeatedOrg;
  // A `?org=` link naming another workspace, outside the offer and interest
  // notices: the switch (or "unavailable") INSTEAD of the page, decided in
  // this request before any read (lib/navigation/workspace-link-gate.tsx).
  const linkGate = await workspaceLinkGate("/dashboard/company/scouting", searchParams, {
    roleGate: () => requireRoleOrRedirect(locale, "company"),
  });
  if (linkGate) return linkGate;
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);
  const t = await getTranslations("scouting");
  // NOTICE RECOVERY BEFORE THE ROLE GATE (PR #4014): a `?org=` link
  // naming an organization the person governs while another workspace is
  // active answers "open <org>" here — a manager whose access is that
  // membership (no `profile_roles.company`) is never redirected by the role
  // gate first, and nothing of the active workspace renders. A membership list
  // that could not be read in full answers "try again" here the same way
  // (`linkedOrganizationAdmissible`, round 6). Anyone else, and
  // any link without `?org=`, meets the unchanged role gate.
  const requestedOrg = Array.isArray(org) ? org[0] : org;
  const recoveryWorkspace = requestedOrg ? await getWorkspaceContext() : null;
  if (
    recoveryWorkspace && requestedOrg
    && linkedOrganizationAdmissible(recoveryWorkspace, requestedOrg)
    && requestedOrg.toLowerCase() !== recoveryWorkspace.activeWorkspaceId.toLowerCase()
  ) {
    const elsewhere = await linkedWorkspaceNotice(requestedOrg);
    if (elsewhere) {
      return (
        <section className="mx-auto flex w-full max-w-content flex-col gap-4" data-testid="scouting-workspace-recovery">
          <PageTitle>{t("title")}</PageTitle>
          {elsewhere}
        </section>
      );
    }
  }
  const viewerId = await requireRoleOrRedirect(locale, "company");

  // W8 slice 1 — ACTING CONTEXT FIRST. Holding the company role gets you onto
  // this route; it does not say which company you are acting for. Without an
  // active company context the page renders its honest state and reads
  // NOTHING, so a personal workspace (or an organization with no company
  // binding) can never be shown another context's demands and candidates.
  const employerContext = await resolveEmployerCompanyContext();
  if (interestNotice === undefined && offerNotice !== undefined) {
    return <OfferNoticePanel employer={employerContext} surface="scouting" rawKind={offerNotice}
      rawOfferId={offer} rawRequestId={request} rawOrganizationId={org} backLabel={t("title")} />;
  }
  // An interest notice sent for ANOTHER of the person's organizations: the
  // signal lives there. Say so and offer it, before any "no company" or
  // "not available" answer (audit 2026-12-04 P2).
  const interestElsewhere = interestNotice !== undefined ? await linkedWorkspaceNotice(org) : null;
  if (employerContext.kind !== "ok") {
    if (interestElsewhere) {
      return (
        <section id="scouting-interest-notice" className="mx-auto flex w-full max-w-content scroll-mt-20 flex-col gap-4" data-testid="scouting-interest-notice">
          <PageTitle>{t("title")}</PageTitle>
          {interestElsewhere}
        </section>
      );
    }
    return (
      <div className="mx-auto flex w-full max-w-content flex-col gap-6">
        <header className="flex flex-col gap-1">
          <PageTitle>{t("title")}</PageTitle>
          <p className="text-sm leading-relaxed text-text-secondary">{t("intro")}</p>
        </header>
        <EmployerContextNotice
          reason={employerContext.reason}
          activeWorkspaceName={employerContext.activeWorkspaceName}
        />
      </div>
    );
  }
  if (interestNotice !== undefined) {
    const tNotice = await getTranslations("auth.notifications.types");
    const signal = isUuid(interestNotice) && (request === undefined || isUuid(request))
      ? await readEmployerInterestNotice(
          await createSupabaseServerClient(),
          viewerId,
          interestNotice.toLowerCase(),
          request?.toLowerCase(),
        )
      : { kind: "not-owner" as const };
    const identity = signal.kind === "ok" ? await getApplicantIdentity(signal.requestId, signal.workerId) : null;
    const tDemand = await getTranslations("demandReadback.syntheticTitle");
    const tPersonal = await getTranslations("opportunities.myInterest");
    const tCommunication = await getTranslations("communication");
    return (
      <section id="scouting-interest-notice" className="mx-auto flex w-full max-w-content scroll-mt-20 flex-col gap-4" data-testid="scouting-interest-notice">
        <PageTitle>{tNotice("event_demand_interest_expressed")}</PageTitle>
        {signal.kind === "ok" ? (
          <Card compact className="flex flex-col gap-3">
            {signal.demandTitle && <h2 className="text-sm font-semibold text-text-primary">
              {resolveDemandTitle(signal.demandTitle, {
                hiringWorkers: tDemand("hiringWorkers"),
                agencyPartnership: tDemand("agencyPartnership"),
              })}
            </h2>}
            <p className="text-sm text-text-secondary">{identity?.name ?? t("identity.nameHidden")}</p>
            {/* A hand the worker lowered never reaches this card: the notice
                reads as "not available" (readEmployerInterestNotice; owner
                decision 2026-12-07 — the other side is never told). */}
            {signal.demandOpen ? (
              <CompanyInterestAck
                locale={locale}
                requestId={signal.requestId}
                workerId={signal.workerId}
                initialStatus={signal.status}
                labels={interestAcknowledgementLabels(t)}
              />
            ) : (
              <>
                <p className="text-sm text-text-secondary">{t(`ack.status.${signal.status}`)}</p>
                <Link href={keepWorkspaceParam(`/${locale}/dashboard/company/scouting?request=${signal.requestId}`, currentOrg)} className="inline-flex min-h-11 items-center text-sm text-brand-blue hover:underline" data-testid="scouting-interest-open-need">
                  {tPersonal("viewDemand")} →
                </Link>
              </>
            )}
          </Card>
        ) : interestElsewhere ?? (
          <div className="flex flex-col items-start gap-2">
            <p role="status" className="text-sm text-text-secondary">{t("ack.notAvailable")}</p>
            <Link href={`/${locale}/dashboard/communication`} className="inline-flex min-h-11 items-center text-sm text-brand-blue hover:underline" data-testid="scouting-interest-recovery">
              {tCommunication("title")} →
            </Link>
          </div>
        )}
      </section>
    );
  }

  if (pendingOffers === "teams" || pendingOffers === "candidates") {
    return <PendingReceivedOffers kind={pendingOffers} />;
  }
  // STARTED NOW, AWAITED WHERE NEEDED (perf 2026-12-15). The need picker's
  // reads choose the need only when the link named none; with `?request=` the
  // candidate search does not wait for them. The supply half of discovery
  // depends on nothing here, so nothing waits for it before it is rendered.
  const availableSupplyRead = started(listAvailableSupplyForEmployer({ limit: 50 }));
  const pickerRead = Promise.all([
    // A brigade / team that OFFERED ITSELF is counted on the listed needs.
    listCompanyDemands().then(async (rows) => ({
      demands: rows,
      teamOffersWaiting: await countOpenTeamOffersByDemand(rows.map((d) => d.id)),
    })),
    listPendingInterestCountsForCompany(),
    // Only ever chooses the need, so it is not read when the link named one.
    request === undefined ? countOpenCandidateOffersByRequest(employerContext.companyId) : null,
  ]);
  started(pickerRead);

  // THE HEADER FIRST (2026-12-21): the need picker streams in behind it, and
  // the chosen need with its candidates behind the picker.
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("title")}</PageTitle>
      </header>
      <Suspense
        fallback={
          <SkeletonScreen testId="scouting-pending">
            <SkeletonBlock size="control" />
            <SkeletonBlock height="min-h-[32rem]" variant="surface" />
          </SkeletonScreen>
        }
      >
        <ScoutingNeeds
          locale={locale}
          request={request}
          showAllNeeds={needs === "all"}
          requestedFilters={requestedFilters}
          currentOrg={currentOrg}
          employerContext={employerContext}
          pickerRead={pickerRead}
          availableSupplyRead={availableSupplyRead}
        />
      </Suspense>
    </div>
  );
}

type PickerRead = Promise<
  [
    { demands: Awaited<ReturnType<typeof listCompanyDemands>>; teamOffersWaiting: Map<string, number> },
    Awaited<ReturnType<typeof listPendingInterestCountsForCompany>>,
    Awaited<ReturnType<typeof countOpenCandidateOffersByRequest>> | null,
  ]
>;

type NeedRead = Promise<
  [
    Awaited<ReturnType<typeof runScouting>> | null,
    Awaited<ReturnType<typeof listOfferedCandidatesForRequest>> | null,
    ScoutingContactRequestStates,
  ]
>;

async function AvailableSupply({ read }: { readonly read: ReturnType<typeof listAvailableSupplyForEmployer> }) {
  return <AvailableSupplySection state={await read} />;
}

/** WHICH NEED: the picker, and what stands around the chosen need. */
async function ScoutingNeeds({
  locale,
  request,
  showAllNeeds,
  requestedFilters,
  currentOrg,
  employerContext,
  pickerRead,
  availableSupplyRead,
}: {
  readonly locale: string;
  readonly request: string | undefined;
  readonly showAllNeeds: boolean;
  readonly requestedFilters: ScoutFilters;
  readonly currentOrg: string | null;
  readonly employerContext: Extract<EmployerCompanyContext, { kind: "ok" }>;
  readonly pickerRead: PickerRead;
  readonly availableSupplyRead: ReturnType<typeof listAvailableSupplyForEmployer>;
}) {
  // On a phone the need picker shows the first few needs and the chosen one;
  // "Show all" opens the rest (design audit 2026-11-22: 14 needs took ~750 px).
  const PICKER_VISIBLE = 5;
  const t = await getTranslations("scouting");
  const tDisclosure = await getTranslations("common.disclosure");
  /**
   * SOMEBODY WAITING OUTRANKS EVERY OTHER DEFAULT.
   *
   * The interest notification's href is per entity TYPE, so it arrives here
   * with no `?request=`. The old rule then picked the first structured demand
   * — an arbitrary one — and the employer who had just been told "a worker
   * expressed interest in your demand" was shown a different demand entirely,
   * with no route to the one that was actually waiting (owner audit defect C:
   * four production signals, none ever reviewed).
   *
   * An EXPLICIT `?request=` still wins: this changes only the case where the
   * page had no instruction and was guessing. Ties break on the highest
   * pending count, then on the existing structured-first rule, so the default
   * stays deterministic. When nothing is waiting — or the owner-gated table is
   * absent, which returns an empty map — the previous rule applies unchanged.
   */
  // A brigade / team that OFFERED ITSELF waits for this company's own answer
  // first — an organization's offer outranks a worker's interest signal.
  // An agency's offered candidate waits the same way. The bell's link carries
  // no `?request=` (its href is per signal type), so without this the page
  // opened whichever need the rules below picked and the offer the bell
  // announced was nowhere on it.
  const unasked = request === undefined ? await pickerRead : null;
  const choices = unasked?.[0].demands ?? [];
  const mostAgencyOffered = mostOfferedOpenRequest(
    unasked?.[2] ?? new Map<string, number>(),
    choices.filter((d) => d.status !== "closed").map((d) => d.id),
  );
  const mostTeamOffered = [...(unasked?.[0].teamOffersWaiting ?? [])]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const mostAwaited = [...(unasked?.[1] ?? [])]
    .filter(([id]) => choices.some((d) => d.id === id))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const selected =
    request ??
    mostTeamOffered ??
    mostAgencyOffered ??
    mostAwaited ??
    choices.find((d) => d.structured)?.id ??
    choices[0]?.id ??
    null;
  // READ STAGES, NOT ONE AWAIT PER READ. Every read of the chosen need depends
  // either on the need alone or on the scouting result, so each group runs as
  // one batch: the page waits for the slowest read of each of two stages
  // (three when an accepted team offer needs the project list), not for their
  // sum. Guarded by lib/guards/scouting-read-stages.test.ts.
  //
  // Stage 1 — needs only the selected need; started beside the picker and
  // awaited by the need's own section, so the picker never waits for it.
  const needRead: NeedRead = started(Promise.all([
    selected ? runScouting(selected, requestedFilters) : null,
    // Agency-proposed candidates for THIS demand (the caller owns it; the RPC
    // returns rows only to the request owner). A read that does not answer is
    // "unavailable" and is shown as such, never as "no agency offered".
    selected ? listOfferedCandidatesForRequest(selected) : null,
    // Contact-detail ask states for THIS demand (Wagon 1) — owner-scoped read;
    // applied:false while the draft-gated model is not applied (honest note,
    // no dead button).
    selected
      ? getScoutingContactRequestStates(selected)
      : Promise.resolve<ScoutingContactRequestStates>({ applied: false, byWorker: {} }),
  ]));
  // The picker, running since before stage 1.
  const [{ demands, teamOffersWaiting }, pendingInterest] = await pickerRead;
  // The needs read that did not answer is not "you have no needs" (same
  // request-cached read, no second query).
  const demandsUnread = demands.length === 0 && (await readCompanyDemandsResult()) === null;
  // ONE source of truth for the synthetic-title labels — the same catalogue
  // node the company hub and the buyer surface already read.
  const tDemandReadback = await getTranslations("demandReadback");
  const demandTitleLabels = {
    hiringWorkers: tDemandReadback("syntheticTitle.hiringWorkers"),
    agencyPartnership: tDemandReadback("syntheticTitle.agencyPartnership"),
  };
  const guidance = (
    <>
      {/* Contacts hidden, profile-safe only (Step 3A policy) — said once. */}
      <p className="text-sm text-text-secondary" data-testid="scouting-privacy-note">
        {t("privacy.contactsHidden")}
      </p>

      {/* Trust: how matching works — deterministic, honest, no fake score. */}
      <details className="group rounded-lg border border-ink-600 bg-ink-800/40" data-testid="scouting-how">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-text-primary marker:text-text-muted">
          {t("how.title")}
        </summary>
        <div className="flex flex-col gap-3 px-4 pb-4 text-xs leading-relaxed text-text-secondary">
          {/* Honest matching status (audit P1): what works today vs what an
              active candidate stream still depends on. Behind the "how
              matching works" disclosure since decision 0034 (one block per
              screen, 2026-11-24): kept whole, no longer an always-open card
              above the candidates. */}
          <div className="flex flex-col gap-1.5" data-testid="scouting-status-note">
            <p className="font-semibold text-text-primary">{t("statusNote.title")}</p>
            <p>{t("statusNote.signals")}</p>
            <p>{t("statusNote.stream")}</p>
            <p>{t("statusNote.fill")}</p>
            <p className="text-text-muted">{t("statusNote.disclaimer")}</p>
          </div>
          {/* Honest visibility: based on readiness/trust/permissions — NOT
              payment. Paid wider access is inert while billing is disabled; no
              fake unlock. In the same disclosure since decision 0034. */}
          <p data-testid="scouting-visibility-note">{t("visibilityNote")}</p>
          <p>{t("how.intro")}</p>
          <ul className="flex flex-col gap-1.5">
            {(["strong", "possible", "weak", "insufficient_data"] as const).map((k) => (
              <li key={k} className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
                <span className="shrink-0 font-mono text-meta uppercase tracking-label text-text-muted">
                  {t(`status.${k}`)}
                </span>
                <span>{t(`how.legend.${k}`)}</span>
              </li>
            ))}
          </ul>
          <p>{t("how.evidence")}</p>
          <p>{t("privacy.profileSafe")}</p>
          <p>{t("how.contacts")}</p>
          <p>{t("how.next")}</p>
        </div>
      </details>

    </>
  );
  const supply = (
    <Suspense
      fallback={
        <SkeletonScreen testId="scouting-supply-pending">
          <SkeletonBlock height="min-h-[16rem]" variant="surface" />
        </SkeletonScreen>
      }
    >
      {/* AVAILABLE WORKFORCE (2026-09-07) — the supply half of discovery, beside
          the candidate half rather than in a separate product. Until this
          landed, an agency's declared capacity was readable only by that agency
          and an admin: the supply side of the market was written and
          undiscoverable. */}
      <AvailableSupply read={availableSupplyRead} />
    </Suspense>
  );

  const [emptyDemandCompany, emptyDemandCapabilities] = demands.length === 0
    ? await Promise.all([
        getAccessibleCompanyById(employerContext.companyId),
        readOrganizationCapabilitiesState(employerContext.organizationId),
      ])
    : [null, null] as const;
  // Only staffing-type companies default to the offer intake. A dual-role
  // company can choose the hiring form; an agency-only workspace works from
  // the needs its clients share in Clients and partners.
  const emptyDemandAudience =
    emptyDemandCompany?.kind === "ok" && emptyDemandCompany.row && emptyDemandCapabilities?.kind === "ok"
      ? resolveNeedsAudience({
          companyType: emptyDemandCompany.row.companyType,
          capabilities: emptyDemandCapabilities.capabilities,
        })
      : null;
  const tPartners = emptyDemandAudience?.audience === "offer" && !emptyDemandAudience.canChoose
    ? await getTranslations("organizationDoors.pages.partners")
    : null;
  const tOrganization = demands.length === 0 && !emptyDemandAudience
    ? await getTranslations("organizationDoors")
    : null;

  return (
    <>
      {demands.length > 0 ? (
        <p className="text-sm leading-relaxed text-text-secondary">{t("intro")}</p>
      ) : null}

      {/* THE ACTION COMES FIRST (UX gaps 2026-11-18, E-1; design audit
          2026-12-21). With a need chosen its state, its people and its actions
          follow the picker directly; with no need yet the one action is to
          describe one. The available workforce and the general explanation
          follow at the end of the page in both cases. */}
      {/* Demand picker */}
      {demandsUnread ? (
        <p
          className="rounded-md border border-ink-500 px-4 py-6 text-sm text-text-secondary"
          data-testid="scouting-demands-unread"
        >
          {t("needsSetup")}
        </p>
      ) : demands.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-md border border-dashed border-ink-500 px-4 py-6">
          {tPartners ? (
            <>
              <p className="text-sm text-text-secondary">{tPartners("subtitle")}</p>
              <Link
                href={keepWorkspaceParam(`/${locale}/dashboard/company/partners`, currentOrg)}
                className={buttonLinkClassName("primary", "sm")}
                data-testid="scouting-no-demands-partners"
              >
                {tPartners("title")}
              </Link>
            </>
          ) : tOrganization ? (
            <Link
              href={keepWorkspaceParam(`/${locale}/dashboard/company/needs`, currentOrg)}
              className={buttonLinkClassName("primary", "sm")}
              data-testid="scouting-no-demands-needs"
            >
              {tOrganization("needs")}
            </Link>
          ) : (
            <>
              <p className="text-sm text-text-secondary">{t("noDemands")}</p>
              <NeedDoorLink
                surface="company_scouting_empty"
                testId="scouting-no-demands-cta"
                forceNeedAudience={emptyDemandAudience?.audience === "offer"}
                className={buttonLinkClassName("primary", "sm")}
              />
            </>
          )}
        </div>
      ) : (
        <nav className="flex flex-wrap gap-2" aria-label={t("pickDemand")}>
          {demands.map((d, i) => (
            <Link
              key={d.id}
              href={keepWorkspaceParam(`/${locale}/dashboard/company/scouting?request=${d.id}`, currentOrg)}
              aria-current={selected === d.id ? "page" : undefined}
              className={`${chipLinkClassName(selected === d.id)} max-w-full${
                !showAllNeeds && i >= PICKER_VISIBLE && selected !== d.id ? " max-sm:hidden" : ""
              }`}
            >
              {selected === d.id ? (
                <Check aria-hidden className="h-4 w-4 shrink-0 text-brand-blue" />
              ) : null}
              {resolveDemandTitle(d.title, demandTitleLabels) ||
                tDemandReadback("untitledInquiry")}
              {/* HOW MANY PEOPLE ARE WAITING ON THIS ONE. Without it the
                  employer had to open each demand in turn to discover where
                  the hands were — the count is a real row count from
                  demand_interest_signals (status `interested` only), never an
                  estimate, and the chip simply does not render at zero. */}
              {(teamOffersWaiting.get(d.id) ?? 0) > 0 ? (
                <span
                  className="ml-1.5 rounded-full bg-brand-blue/15 px-1.5 font-mono text-meta text-brand-blue"
                  data-testid={`scouting-demand-team-offers-${d.id}`}
                  title={t("teamOffersWaiting", { count: teamOffersWaiting.get(d.id) ?? 0 })}
                >
                  {teamOffersWaiting.get(d.id)}
                </span>
              ) : null}
              {(pendingInterest.get(d.id) ?? 0) > 0 ? (
                <span
                  className="ml-1.5 rounded-full bg-state-success/15 px-1.5 font-mono text-meta text-state-success"
                  data-testid={`scouting-demand-interest-${d.id}`}
                >
                  {pendingInterest.get(d.id)}
                </span>
              ) : null}
              {!d.structured ? (
                <span className="ml-1.5 font-mono text-meta uppercase tracking-label text-text-muted">
                  {t("unstructuredTag")}
                </span>
              ) : null}
            </Link>
          ))}
          {!showAllNeeds && demands.length > PICKER_VISIBLE ? (
            <Link
              href={keepWorkspaceParam(`/${locale}/dashboard/company/scouting?${selected ? `request=${selected}&` : ""}needs=all`, currentOrg)}
              className={`${chipLinkClassName(false)} sm:hidden`}
              data-testid="scouting-needs-show-all"
            >
              {tDisclosure("showAll", { count: demands.length })}
            </Link>
          ) : null}
        </nav>
      )}

      {selected ? null : (
        <>
          {supply}
          {guidance}
        </>
      )}

      {selected ? (
        <Suspense
          key={selected}
          fallback={
            <SkeletonScreen testId="scouting-need-pending">
              <SkeletonBlock height="min-h-[32rem]" variant="surface" />
            </SkeletonScreen>
          }
        >
          <ScoutingNeed
            locale={locale}
            selected={selected}
            needRead={needRead}
            requestedFilters={requestedFilters}
            currentOrg={currentOrg}
            supply={supply}
          />
          {guidance}
        </Suspense>
      ) : null}

      <p className="text-meta leading-relaxed text-text-muted">{t("footnote")}</p>
    </>
  );
}

/** THE CHOSEN NEED: its state, its people and its actions. */
async function ScoutingNeed({
  locale,
  selected,
  needRead,
  requestedFilters,
  currentOrg,
  supply,
}: {
  readonly locale: string;
  readonly selected: string;
  readonly needRead: NeedRead;
  readonly requestedFilters: ScoutFilters;
  readonly currentOrg: string | null;
  readonly supply: ReactNode;
}) {
  const t = await getTranslations("scouting");
  const tCard = await getTranslations("auth.dashboard.workCard");
  // Contract-v2 criterion vocabulary is localized ONCE, in the shared
  // opportunities.discovery namespace (same tier explanation both sides see).
  const tCrit = await getTranslations("opportunities.discovery.criterion");
  const criterionLabel = (c: string) => (tCrit.has(c) ? tCrit(c as never) : c);
  // Canonical pipeline labels (P4) — derived stage chips + one next action.
  const tPipe = await getTranslations("candidatePipeline");
  // Localized skill names for the bounded facet chips (Wagon 1).
  const tSkill = await getTranslations("skillNames");
  const [result, offeredRead, contactRequests] = await needRead;
  const offeredCandidates = offeredRead?.status === "ok" ? offeredRead.rows : [];
  const offeredUnreadable = offeredRead !== null && offeredRead.status !== "ok";
  // An AGENCY working on a need its client SHARED (owner decision 2026-09-28
  // B): it may read the need and see who fits, and it presents candidates from
  // its OWN roster (partners page). The client-owner actions — contact,
  // booking, contact-detail ask, shortlist, interest acknowledgement — are
  // refused server-side for it, so they are not offered here either.
  // An exact link can resolve an employer's own need beyond the picker window.
  const need = result?.kind === "ok" || result?.kind === "not-structured" ? result : null;
  const actsForClient = need !== null && !need.inEmployerWorkspace;
  const lifecycleDemand = need?.inEmployerWorkspace ? need.demand : null;
  // HAND-RAISERS ON A NEED THAT NAMES NO TRADE (owner decision 2026-10-22):
  // shown now, never matched. The scouting core already applied the SAME
  // visibility, fixture and actionability gates as for scouted candidates.
  const handRaisers = result?.kind === "not-structured" ? result.closedHandRaisers ?? result.handRaisers : [];
  // A need that is not closed takes decisions; a closed one shows history.
  const needOpen = need?.demand.status !== "closed";
  // WHO APPLIED (owner order 2026-10-01): for a worker whose application is
  // on THIS employer's own need, the database (applicant_identity_v1, owner of
  // the demand + application not withdrawn) may release the name and photo.
  // Absent function / no standing / agency acting for a client -> null and the
  // anonymized handle stays. Nothing is guessed.
  const applied =
    result?.kind === "ok" && !actsForClient
      ? result.candidates.filter((c) => {
          const st = result.interestByWorker[c.workerId];
          return st === "interested" || st === "reviewed" || st === "contacted";
        })
      : !actsForClient
        ? handRaisers.filter(
            (h) =>
              h.interestStatus === "interested" ||
              h.interestStatus === "reviewed" ||
              h.interestStatus === "contacted",
          )
        : [];
  // Stage 2 — needs the scouting result (or the stage-1 offers).
  const [autoMatchReceipt, teamOffers, appliedIdentities, offerBookingStatus, pipelineFacts, offerTerms, demandHistory] =
    await Promise.all([
      selected && result?.kind === "ok"
        ? createSupabaseServerClient().then((client) => readLastAutoMatchReceipt(client, selected))
        : null,
      // E6 - brigades that offered THEMSELVES as one unit against this need. Team-level
      // aggregates only (the database never returns a member), matched against the SAME
      // need the candidates were judged against. An agency acting for a client does not
      // answer for it, so the section is the owner's.
      selected && !actsForClient
        ? loadTeamOffersForDemand(selected, result?.kind === "ok" ? (result.need ?? null) : null)
        : null,
      result?.kind === "ok" || result?.kind === "not-structured"
        ? Promise.all(
            applied.map(async (c) => [c.workerId, await getApplicantIdentity(result.demand.id, c.workerId)] as const),
          )
        : [],
      // The worker's own answer to each booking an accepted offer proposed.
      readOfferBookingStatuses(
        offeredCandidates.map((oc) => oc.bookingId).filter((id): id is string => Boolean(id)),
      ),
      // The two pipeline facts the scouting result does not already carry:
      // booking status per pair + direct-conversation existence (both real,
      // RLS-scoped reads; absent tables degrade to empty facts — see the
      // candidate-pipeline-facts limitation note).
      result?.kind === "ok" && result.candidates.length > 0
        ? loadDemandPipelineFacts(
            result.demand.id,
            result.candidates.map((c) => c.workerId),
          )
        : result?.kind === "not-structured" && handRaisers.length > 0
          ? loadDemandPipelineFacts(
              result.demand.id,
              handRaisers.map((h) => h.workerId),
            )
          : null,
      // The offering agency's placement term on each still-open offer: the
      // employer sees it before deciding, and accepts it only by accepting
      // the candidate (migration 20261210120000; absent -> no term shown).
      loadOfferTermViews(
        offeredCandidates
          .filter((oc) => oc.offerStatus === "offered")
          .map((oc) => ({ offerId: oc.offerId, agencyName: oc.agencyName })),
        locale,
      ),
      // The need's history (4.30): its creation, the owner's proposals and their
      // answers with actor and time, and how it ended. Owner only.
      lifecycleDemand ? loadDemandHistory(lifecycleDemand.id) : null,
    ]);
  const applicantIdentity = new Map<string, ApplicantIdentity>();
  for (const [id, who] of appliedIdentities) if (who) applicantIdentity.set(id, who);
  // Stage 3 — projects load only when a team offer is accepted and waiting for
  // its assignment.
  const teamOfferProjects =
    teamOffers && teamOffers.offers.some((o) => o.offer.status === "accepted")
      ? (await listManagedProjects())
          .filter((p) => p.status !== "completed")
          .map((p) => ({ id: p.id, title: p.title }))
      : [];
  const tOffered = await getTranslations("scoutingAgencyOffers");

  // Shareable filter links: preserve the selected demand, toggle one facet.
  const filterHref = (next: Partial<ScoutFilters>): string => {
    if (!selected) return keepWorkspaceParam(`/${locale}/dashboard/company/scouting`, currentOrg);
    const active = result?.kind === "ok" ? result.filters : requestedFilters;
    const merged = { ...active, ...next };
    const params = new URLSearchParams({ request: selected });
    if (merged.skill) params.set("skill", merged.skill);
    if (merged.country) params.set("country", merged.country);
    if (merged.availableNow) params.set("available", "1");
    return keepWorkspaceParam(`/${locale}/dashboard/company/scouting?${params.toString()}`, currentOrg);
  };

  // W10 slice 3: "we did not compare everyone" is true when the pool budget
  // bound OR when a Stage-1 id read was truncated. Either way the employer is
  // told, so an empty/short list is never read as a statement about the supply.
  const poolIncomplete =
    result?.kind === "ok" &&
    (result.retrieval.capped || result.retrieval.truncatedStages.length > 0);
  // A DIFFERENT statement from poolIncomplete, and it must not be folded into
  // it: there the pool was short, here the pool was whole and the facts under
  // the ranking could not be read. A worker with skills can then be ranked as
  // a worker with none, so the ranking itself is what is untrustworthy.
  const factsUnreadable =
    result?.kind === "ok" && result.retrieval.unreadableFacts.length > 0;
  // Raised hands, shortlist, bookings or conversations that could not be
  // read: a missing marker below is then unknown, never "did not happen".
  // Contact is withheld from everyone while raised hands are unknown (anyone
  // may have withdrawn): the reason shown is that, never "no availability".
  const interestUnread =
    result?.kind === "ok" && (result.statesUnreadable ?? []).includes("interest");
  const statesUnreadable =
    ((result?.kind === "ok" || result?.kind === "not-structured") &&
      (result.statesUnreadable?.length ?? 0) > 0) ||
    pipelineFacts?.unreadable === true;

  const statusLabels = {
    strong: t("status.strong"),
    possible: t("status.possible"),
    weak: t("status.weak"),
    insufficient_data: t("status.insufficient_data"),
  } as const;
  const shortlistLabels: Record<ShortlistStatus, string> = {
    saved: t("shortlist.saved"),
    interested: t("shortlist.interested"),
    not_fit: t("shortlist.not_fit"),
    reviewed: t("shortlist.reviewed"),
  };
  const tProfession = await getTranslations("professions");
  const professionName = (slug: string): string =>
    tProfession.has(slug as never) ? tProfession(slug as never) : slug;
  /** Layer-1 facts of the identity: place, mobility, availability. */
  const identityMeta = (c: Pick<ScoutSafeCandidate, "preview">): IdentityMeta[] => {
    const p = c.preview;
    const meta: IdentityMeta[] = [];
    if (p.location) meta.push({ key: "loc", kind: "location", label: p.location });
    const openTo = p.preferredCountries.filter((cc) => cc !== p.location);
    if (openTo.length > 0) {
      meta.push({
        key: "mob",
        kind: "mobility",
        label: t("identity.openTo", { countries: openTo.join(", ") }),
      });
    }
    meta.push({
      key: "avail",
      kind: "availability",
      label: p.availableFrom
        ? `${availabilityLabel(p.availability)} \u00b7 ${p.availableFrom}`
        : availabilityLabel(p.availability),
      live: p.availability === "available",
    });
    return meta;
  };
  const reason = (code: string): string =>
    t.has(`reason.${code}`) ? t(`reason.${code}`) : code;
  const gap = (code: string): string => (t.has(`gap.${code}`) ? t(`gap.${code}`) : code);
  const availabilityLabel = (value: string | null): string => {
    const key = `availabilityValue.${value ?? "unknown"}`;
    return t.has(key) ? t(key) : t("availabilityValue.unknown");
  };

  // PREPARED SHORTLIST (owner direction 2026-12-14): the best-fitting people
  // the company has not decided on yet, saved in one click. The selection is
  // the pure model over THIS page's own ranked candidates; the confirm selects
  // again on the server. Owner-side only, open needs only.
  const preparedPicks =
    result?.kind === "ok" && !actsForClient && needOpen
      ? prepareShortlist(result.candidates, {
          shortlistUnreadable: (result.statesUnreadable ?? []).includes("shortlist"),
        })
      : [];
  const preparedRows: PreparedShortlistRow[] =
    result?.kind === "ok"
      ? preparedPicks.flatMap((pick) => {
          const c = result.candidates.find((x) => x.workerId === pick.workerId);
          if (!c) return [];
          return [
            {
              workerId: c.workerId,
              name:
                applicantIdentity.get(c.workerId)?.name ??
                `${t("candidate")} ${anonymizedToken(c.preview.anonymizedLabel)}`,
              profession: c.professionSlug ? professionName(c.professionSlug) : null,
              fit: statusLabels[pick.status],
              reasons: c.match.reasons
                .filter((r) => r.code !== "skill_fit")
                .slice(0, 2)
                .map((r) => reason(r.code)),
            },
          ];
        })
      : [];

  // E-1: a structured-less need with nobody's hand up yet offers the available
  // workforce as the action, right under its status card.
  // Not while the raised hands could not be read: "nobody's hand up" would
  // then be a guess (decision 0022).
  const supplyIsTheAction =
    result?.kind === "not-structured" &&
    handRaisers.length === 0 &&
    needOpen &&
    !(result.statesUnreadable ?? []).includes("interest");
  return (
    <>
      {/* W10 slice 3 — RETRIEVAL DISCLOSURE (audit P0-3). The candidate pool
          used to be the 200 newest registrations, applied silently: an
          employer read "no candidates" when the truth was "we did not look
          that far". Retrieval is now planned from this demand, and how far it
          reached is stated either way — how many workers were compared, and
          whether the pool bound was hit. */}
      {/* A need a CLIENT shared with this agency (owner decision 2026-09-28
          B) is not in the agency's own list above — name it here. */}
      {result?.kind === "ok" && actsForClient ? (
        <p className="text-sm font-semibold text-text-primary" data-testid="scouting-shared-need">
          {t("sharedNeed", { title: result.demand.title })}
        </p>
      ) : null}
      {result?.kind === "ok" ? (
        <p
          className={
            poolIncomplete
              ? "rounded-md border border-state-amber/40 bg-state-amber/10 px-4 py-3 text-xs leading-relaxed text-text-secondary"
              : "text-xs leading-relaxed text-text-muted"
          }
          data-testid="scouting-pool-note"
        >
          {poolIncomplete
            ? t("pool.capped", { count: result.retrieval.poolSize })
            : t("pool.complete", { count: result.retrieval.poolSize })}
        </p>
      ) : null}

      {result?.kind === "ok" ? (
        <AutoMatchReceiptNote receipt={autoMatchReceipt} locale={locale} />
      ) : null}

      {/* The prepared shortlist: draft here, confirm with one click. Rendered
          whenever the need is the owner's and open, so its result line
          survives the refresh that follows a confirm. */}
      {result?.kind === "ok" && !actsForClient && needOpen ? (
        <PreparedShortlistPanel
          locale={locale}
          requestId={result.demand.id}
          rows={preparedRows}
          labels={{
            title: t("prepared.title"),
            body: t("prepared.body", { count: preparedRows.length }),
            confirm: t("prepared.confirm", { count: preparedRows.length }),
            editable: t("prepared.editable"),
            done: t("prepared.done", { count: preparedRows.length }),
            partial: t("prepared.partial"),
            closed: t("prepared.closed"),
            error: t("shortlistError"),
          }}
        />
      ) : null}

      {/* Before any offer or booking for this need: the mutual, neutral
          pre-agreement recommendation (decision 0021 extension, 2026-10-24) —
          advice to both sides, never a filter on the candidates below. */}
      {result?.kind === "ok" ? (
        <CollaborationChecksNote context={{ dealKind: "work_engagement" }} testId="scouting-collaboration-checks" />
      ) : null}

      {result?.kind === "ok" && result.retrieval.historySignalsUnavailable ? (
        <p
          className="rounded-md border border-border-subtle bg-surface-1/50 px-4 py-3 text-xs leading-relaxed text-text-secondary"
          data-testid="scouting-history-unavailable"
        >
          {t("pool.historyUnavailable")}
        </p>
      ) : null}

      {factsUnreadable ? (
        <p
          className="rounded-md border border-state-warning/40 bg-state-warning/10 px-4 py-3 text-xs leading-relaxed text-text-secondary"
          data-testid="scouting-facts-unreadable"
        >
          {t("pool.factsUnreadable")}
        </p>
      ) : null}

      {statesUnreadable ? (
        <p
          className="rounded-md border border-state-warning/40 bg-state-warning/10 px-4 py-3 text-xs leading-relaxed text-text-secondary"
          data-testid="scouting-states-unreadable"
        >
          {t("pool.statesUnreadable")}
        </p>
      ) : null}

      {/* Bounded facet filters (Wagon 1): chips from the VISIBLE supply only
          (server-validated allowlist), URL-param driven (shareable), strictly
          narrowing — never widening beyond can_view_worker. */}
      {result?.kind === "ok" &&
      (result.facets.skills.length > 0 ||
        result.facets.countries.length > 0 ||
        hasActiveScoutFilters(result.filters)) ? (
        <section
          className="flex flex-col gap-2"
          data-testid="scouting-filters"
          aria-label={t("filters.title")}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <p className="font-mono text-meta uppercase tracking-label text-text-muted">
              {t("filters.title")}
            </p>
            {/* The way back out of a narrowed list sits beside the title, so
                it stays in reach when the chips below scroll sideways. */}
            {hasActiveScoutFilters(result.filters) ? (
              <Link
                href={filterHref({ skill: null, country: null, availableNow: false })}
                data-testid="scout-filter-clear"
                className="inline-flex min-h-11 items-center text-sm font-medium text-brand-blue hover:text-brand-champagne"
              >
                {t("filters.clear")}
              </Link>
            ) : null}
          </div>
          {/* The chips wrap at every width, and a long label wraps inside its
              chip (max-w-full), so no filter is ever cut off on a phone. */}
          <div className="flex flex-wrap gap-2">
            <Link
              href={filterHref({ availableNow: !result.filters.availableNow })}
              data-testid="scout-filter-available"
              aria-current={result.filters.availableNow ? "true" : undefined}
              className={`${chipLinkClassName(result.filters.availableNow)} max-w-full`}
            >
              {result.filters.availableNow ? (
                <Check aria-hidden className="h-4 w-4 shrink-0 text-brand-blue" />
              ) : null}
              {t("filters.availableNow")}
            </Link>
            {result.facets.countries.map((cc) => (
              <Link
                key={`country-${cc}`}
                href={filterHref({
                  country: result.filters.country === cc ? null : cc,
                })}
                data-testid={`scout-filter-country-${cc}`}
                aria-current={result.filters.country === cc ? "true" : undefined}
                className={`${chipLinkClassName(result.filters.country === cc)} max-w-full`}
              >
                {result.filters.country === cc ? (
                  <Check aria-hidden className="h-4 w-4 shrink-0 text-brand-blue" />
                ) : null}
                {countryDisplayName(cc, locale)}
              </Link>
            ))}
            {result.facets.skills.map((s) => (
              <Link
                key={`skill-${s}`}
                href={filterHref({
                  skill: result.filters.skill === s ? null : s,
                })}
                data-testid={`scout-filter-skill-${s}`}
                aria-current={result.filters.skill === s ? "true" : undefined}
                className={`${chipLinkClassName(result.filters.skill === s)} max-w-full`}
              >
                {result.filters.skill === s ? (
                  <Check aria-hidden className="h-4 w-4 shrink-0 text-brand-blue" />
                ) : null}
                {tSkill.has(s as never) ? tSkill(s as never) : s.replace(/-/g, " ")}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* Recognized-need honesty banner (PR4): the requirement set below was
          derived from the demand's own text by the offline recognizer — a
          labeled SUGGESTION, not a human-confirmed structure. Matches remain
          previews until a human confirms the requirements (§19/§7). PR10
          adds that human act right here: CONFIRM writes
          payload.structured_need.skill_slugs on the company's own row. */}
      {result?.kind === "ok" &&
      (result.demand.needSource === "recognized_from_text" ||
        result.demand.needSource === "profession_expanded") ? (
        <p
          className="rounded-md border border-state-amber/40 bg-state-amber/10 px-4 py-3 text-xs leading-relaxed text-text-secondary"
          data-testid="scouting-recognized-note"
        >
          {t("recognizedNote")}
        </p>
      ) : null}

      {/* THE NEED'S JOURNEY (premium company view, 2026-09-29): how many of
          the compared people reached each step, from the SAME canonical
          stage each card below derives. Owner only — an agency acting for a
          client never sees the client's shortlist or contacts. */}
      {result?.kind === "ok" && !actsForClient ? (
        <section
          className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-1/50 p-4"
          data-testid="demand-journey"
        >
          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("journey.title")}
          </span>
          <JourneyStrip
            ariaLabel={t("journey.title")}
            testid="demand-journey-strip"
            steps={buildDemandJourney({
              demandStatus: result.demand.status,
              stages: result.candidates.map((c) => ({
                workerId: c.workerId,
                stage: deriveCandidatePipelineStage({
                  shortlistStatus: c.shortlistStatus,
                  interestStatus: result.interestByWorker[c.workerId] ?? null,
                  bookingStatus: pipelineFacts?.bookingByWorker.get(c.workerId) ?? null,
                  conversationExists: pipelineFacts?.conversationByWorker.has(c.workerId) ?? false,
                }),
              })),
              agencyOffers: offeredCandidates.map((oc) => ({
                // Until the worker accepts, the offer stands for the person.
                workerId: oc.workerId ?? oc.offerId,
                // A booking exists even when its answer could not be read: it stays at the offer step.
                bookingStatus: oc.bookingId ? (offerBookingStatus.get(oc.bookingId) ?? "unknown") : null,
              })),
            }).map((s) => ({
              key: s.key,
              label: t(`journey.step.${s.key}`),
              detail: s.count === null ? null : String(s.count),
              ...(s.count && result.candidates.length > 0 ? { href: "#scouting-results" } : {}),
              state: s.state,
              testid: `demand-journey-step-${s.key}`,
            }))}
          />
        </section>
      ) : null}

      {/* Demand lifecycle (PR10): confirm recognized skills (§19 human act)
          + close/reopen. Closing hides the demand from the worker board
          instantly (its RPC serves submitted only) — honest visibility,
          never a delete. Internal state only. */}
      {lifecycleDemand ? (
        <DemandLifecycleControls
          locale={locale}
          requestId={lifecycleDemand.id}
          status={lifecycleDemand.status}
          closedOutcome={demandHistory?.closedOutcome}
          showConfirm={
            lifecycleDemand.ownedByCaller &&
            (lifecycleDemand.needSource === "recognized_from_text" ||
              lifecycleDemand.needSource === "profession_expanded")
          }
          labels={{
            confirm: t("lifecycle.confirm"),
            confirmed: t("lifecycle.confirmed"),
            close: t("lifecycle.close"),
            reopen: t("lifecycle.reopen"),
            closedNote: t("lifecycle.closedNote"),
            error: t("lifecycle.error"),
            limitUpgrade: t("lifecycle.limitUpgrade"),
            limitIndividual: t("lifecycle.limitIndividual"),
          }}
        />
      ) : null}

      {/* THE NEED'S HISTORY (4.30): what was proposed, who answered and when,
          and how the need ended. Owner only, from facts the owner can read. */}
      {demandHistory ? (
        <DemandHistoryList
          history={demandHistory}
          nameFor={(workerId) => workerId === null ? t("candidate") :
            applicantIdentity.get(workerId)?.name ??
            `${t("candidate")} ${anonymizedToken(anonymizedWorkerLabel(workerId))}`
          }
        />
      ) : null}

      {/* LIFECYCLE (owner P0 2026-09-22 §12): on a CLOSED need the candidate
          list is HISTORY — who was compared and what was decided — never an
          actionable shortlist. The controls below are gated on `needOpen`
          and the write itself refuses (`setShortlist` → `closed`). */}
      {!needOpen ? (
        <p
          className="rounded-md border border-ink-500 bg-ink-800/60 px-4 py-3 text-sm text-text-secondary"
          data-testid="scouting-closed-history"
        >
          {t("lifecycle.closedCandidatesHistory")}
        </p>
      ) : null}

      {/* Results */}
      {result?.kind === "not-structured" ? (
        <p
          className="rounded-md border border-state-warning/30 bg-state-warning/5 px-4 py-6 text-sm leading-relaxed text-text-secondary"
          data-testid="scouting-not-structured"
        >
          {t("notStructured")}
        </p>
      ) : null}
      {supplyIsTheAction ? supply : null}
      {/* PEOPLE WHO RAISED A HAND on a need that names no trade (owner
          decision 2026-10-22). Shown NOW, beside the explanation above, and
          labelled: the trade match was NOT assessed, so there is no status,
          no skill count, no verdict, no readiness and no order of merit here
          - only what the person stated about themselves. The employer's own
          actions (shortlist, conversation, dates, contact-detail ask,
          acknowledgement) are the same canonical controls, re-checked
          server-side; none of them depends on a match. */}
      {result?.kind === "not-structured" && handRaisers.length > 0 ? (
        <section
          className="flex flex-col gap-3"
          data-testid="scouting-hand-raisers-unassessed"
          data-match-assessed="false"
        >
          <header className="flex flex-col gap-1.5">
            <h2 className="font-display text-base font-semibold text-text-primary">
              {t("handRaisers.title")}
            </h2>
            <p
              className="rounded-md border border-state-amber/40 bg-state-amber/10 px-3 py-2 text-xs leading-relaxed text-text-secondary"
              data-testid="scouting-hand-raisers-not-assessed-note"
            >
              {t("handRaisers.notAssessed")}
            </p>
          </header>
          <ul className="flex flex-col gap-3">
            {handRaisers.map((h) => {
              const p = h.preview;
              const who = applicantIdentity.get(h.workerId);
              const stage = deriveCandidatePipelineStage({
                shortlistStatus: h.shortlistStatus,
                interestStatus: h.interestStatus,
                bookingStatus: pipelineFacts?.bookingByWorker.get(h.workerId) ?? null,
                conversationExists: pipelineFacts?.conversationByWorker.has(h.workerId) ?? false,
              });
              const inConversation = pipelineFacts?.conversationByWorker.has(h.workerId) ?? false;
              // The worker raised their hand: the interest card below opens the
              // in-app thread NOW (contactInterestedWorkerAction), so this box
              // must not say messaging comes later or demand a shortlist first
              // (UX review 2026-10-24, 4.16).
              const interestDoor = hasStandingInterest(h.interestStatus);
              return (
                <li
                  key={h.workerId}
                  data-testid={`scout-candidate-${h.workerId}`}
                  data-match-assessed="false"
                >
                  <Card compact>
                  <PersonIdentityCard
                    variant="candidate-review"
                    testid={`scout-identity-${h.workerId}`}
                    // The name opens the person page. That page decides by itself
                    // what this viewer may see: no name and no private text for
                    // someone found through the visibility consent.
                    nameHref={`/dashboard/people/${h.workerId}` as "/dashboard"}
                    name={who?.name ?? `${t("candidate")} ${anonymizedToken(p.anonymizedLabel)}`}
                    initials={
                      who?.name ? personMonogram(who.name) : anonymizedToken(p.anonymizedLabel).slice(0, 2)
                    }
                    avatarUrl={who?.avatarUrl ?? null}
                    professions={h.professionSlug ? [professionName(h.professionSlug)] : []}
                    meta={identityMeta(h)}
                    status={
                      <>
                        <span
                          className="rounded-full border border-state-success/40 bg-state-success/10 px-2.5 py-1 font-mono text-meta uppercase tracking-label text-state-success"
                          data-testid={`scout-interest-${h.workerId}`}
                        >
                          {t("interestBadge")}
                        </span>
                        <span
                          className="rounded-full border border-state-amber/40 bg-state-amber/10 px-2.5 py-1 font-mono text-meta uppercase tracking-label text-state-amber"
                          data-testid={`scout-match-not-assessed-${h.workerId}`}
                        >
                          {t("handRaisers.badge")}
                        </span>
                        <span
                          data-testid={`scout-pipeline-${h.workerId}`}
                          data-stage={stage}
                          className={`rounded-full border px-2.5 py-1 font-mono text-meta uppercase tracking-label ${PIPELINE_TONE[stage]}`}
                        >
                          {tPipe(`stage.${stage}` as never)}
                        </span>
                      </>
                    }
                    chips={
                      <>
                        {h.actionability.kind === "actionable_later" ? (
                          <StatusChip variant="neutral" testid="candidate-available-later">
                            {t("actionability.availableFromChip", { date: h.actionability.availableFrom })}
                          </StatusChip>
                        ) : null}
                        {p.rate.minEur != null ? (
                          <StatusChip variant="neutral">{statedPayText({ unit: p.rate.unit, min: p.rate.minEur, max: null, basis: p.rate.basis }, locale, tCard)}</StatusChip>
                        ) : null}
                        {p.experienceYears != null && p.experienceYears > 0 ? (
                          <StatusChip variant="neutral" testid={`scout-experience-${h.workerId}`}>
                            {t("experienceYearsValue", { years: p.experienceYears })}
                          </StatusChip>
                        ) : null}
                        <p className="basis-full text-meta leading-relaxed text-text-muted">
                          {t("handRaisers.ownWords")}
                        </p>
                        <p
                          className="basis-full text-meta leading-relaxed text-text-muted"
                          data-testid={who?.name ? "identity-applied-note" : "identity-name-hidden-note"}
                        >
                          {who?.name ? t("identity.appliedToYou") : t("identity.nameHidden")}
                        </p>
                      </>
                    }
                    actions={
                      <div className="flex flex-col gap-3">
                      {!needOpen ? (
                        h.shortlistStatus ? (
                          <p className="text-meta text-text-muted" data-testid={`scout-shortlist-history-${h.workerId}`}>
                            {shortlistLabels[h.shortlistStatus]}
                          </p>
                        ) : null
                      ) : actsForClient ? (
                        <p className="text-meta text-text-muted" data-testid={`scout-agency-present-${h.workerId}`}>
                          {t("agencyPresent.note")}{" "}
                          <Link href={keepWorkspaceParam(`/${locale}/dashboard/company/partners`, currentOrg)} className="text-brand-blue hover:underline">
                            {t("agencyPresent.link")} →
                          </Link>
                        </p>
                      ) : (
                        <>
                          <div
                            className="flex flex-col gap-2 rounded-md border border-ink-500/70 bg-ink-800/60 px-2.5 py-2"
                            data-testid={`scout-comms-${h.workerId}`}
                            data-can-contact={h.canContact ? "true" : "false"}
                          >
                            <p className="flex items-center gap-1.5 text-meta text-text-muted">
                              <span aria-hidden>{h.canContact ? "💬" : "⏳"}</span>
                              {inConversation
                                ? t("comms.inConversation")
                                : interestDoor
                                  ? t("comms.interestDoor")
                                  : h.canContact
                                    ? t("comms.eligible")
                                    : t("comms.blocked")}
                            </p>
                            {h.canContact ? (
                              <div className="flex flex-col gap-2">
                                {isShortlistedForContact(h.shortlistStatus) ? (
                                  result.demand.ownedByCaller ? (
                                    <RequestCommunicationButton
                                      locale={locale}
                                      requestId={result.demand.id}
                                      workerId={h.workerId}
                                      labels={{
                                        button: t("request.button"), opening: t("request.opening"),
                                        opened: t("request.opened"), view: t("request.view"),
                                        error: t("request.error"), limitReached: t("request.limitReached"),
                                      }}
                                    />
                                  ) : (
                                    // The server starts a conversation only for the need's author
                                    // (request-worker-conversation.ts). A colleague who may shortlist
                                    // is told so instead of being given a button that always refuses.
                                    <p className="text-meta text-text-muted" data-testid="scout-contact-author-only">
                                      {t("request.authorOnly")}
                                    </p>
                                  )
                                ) : inConversation || interestDoor ? null : (
                                  <p className="text-meta text-text-muted" data-testid={`scout-shortlist-first-${h.workerId}`}>
                                    {t("request.shortlistFirst")}
                                  </p>
                                )}
                                {/* Proposing dates is the need author's act: the database function
                                    refuses anyone else ("Not your demand"). A colleague is not
                                    given a button that always fails; the line above says who can. */}
                                {result.demand.ownedByCaller ? (
                                  <ProposeBookingButton
                                    locale={locale}
                                    requestId={result.demand.id}
                                    workerId={h.workerId}
                                    countryCode={null}
                                    labels={{
                                      open: t("booking.open"), startDate: t("booking.startDate"),
                                      note: t("booking.note"), send: t("booking.send"),
                                      sending: t("booking.sending"), sent: t("booking.sent"),
                                      unavailable: t("booking.unavailable"), notEntitled: t("booking.notEntitled"),
                                      error: t("booking.error"), cancel: t("booking.cancel"),
                                    }}
                                  />
                                ) : null}
                                <RequestContactDetailsButton
                                  locale={locale}
                                  requestId={result.demand.id}
                                  workerId={h.workerId}
                                  requestRowId={contactRequests.byWorker[h.workerId]?.requestRowId ?? null}
                                  currentStatus={contactRequests.byWorker[h.workerId]?.status ?? null}
                                  disclosureGranted={contactRequests.byWorker[h.workerId]?.disclosureGranted ?? false}
                                  modelApplied={contactRequests.applied}
                                  labels={{
                                    button: t("contactRequest.button"), sending: t("contactRequest.sending"),
                                    pending: t("contactRequest.pending"), accepted: t("contactRequest.accepted"),
                                    granted: t("contactRequest.granted"), declined: t("contactRequest.declined"),
                                    expired: t("contactRequest.expired"), unavailable: t("contactRequest.unavailable"),
                                    rateLimited: t("contactRequest.rateLimited"), noOrganization: t("contactRequest.noOrganization"),
                                    withdraw: t("contactRequest.withdraw"), withdrawing: t("contactRequest.withdrawing"),
                                    withdrawn: t("contactRequest.withdrawn"), withdrawNotOpen: t("contactRequest.withdrawNotOpen"),
                                    withdrawError: t("contactRequest.withdrawError"), fieldsNote: t("contactRequest.fieldsNote"),
                                    error: t("contactRequest.error"),
                                  }}
                                />
                              </div>
                            ) : null}
                          </div>
                          <CompanyInterestAck
                            locale={locale}
                            requestId={result.demand.id}
                            workerId={h.workerId}
                            initialStatus={h.interestStatus}
                            labels={interestAcknowledgementLabels(t)}
                          />
                          <ScoutingShortlistButtons
                            key={`${h.workerId}:${h.shortlistStatus ?? "none"}`}
                            locale={locale}
                            requestId={result.demand.id}
                            workerId={h.workerId}
                            current={h.shortlistStatus}
                            currentNote={h.shortlistNote}
                            labels={{
                              statuses: shortlistLabels,
                              error: t("shortlistError"),
                              note: {
                                label: t("shortlistNote.label"), internalHint: t("shortlistNote.internalHint"),
                                add: t("shortlistNote.add"), edit: t("shortlistNote.edit"),
                                placeholder: t("shortlistNote.placeholder"), reasonTitle: t("shortlistNote.reasonTitle"),
                                reasonPlaceholder: t("shortlistNote.reasonPlaceholder"), reasonRequired: t("shortlistNote.reasonRequired"),
                                save: t("shortlistNote.save"), cancel: t("shortlistNote.cancel"),
                              },
                            }}
                          />
                        </>
                      )}
                      </div>
                    }
                  />
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {result?.kind === "not-found" ? (
        <p
          className="rounded-md border border-ink-500 px-4 py-6 text-sm text-text-secondary"
          data-testid="scouting-need-not-available"
        >
          {t("needNotAvailable")}
        </p>
      ) : null}
      {result?.kind === "needs-migration" || result?.kind === "error" ? (
        <p className="rounded-md border border-ink-500 px-4 py-6 text-sm text-text-secondary">
          {t("needsSetup")}
        </p>
      ) : null}
      {result?.kind === "ok" && result.candidates.length === 0 ? (
        <div
          className="flex flex-col items-start gap-2 rounded-md border border-dashed border-ink-500 px-4 py-6"
          data-testid="scouting-empty"
        >
          <p className="text-sm text-text-secondary">
            {result.filters.country && !result.filters.skill && !result.filters.availableNow
              ? t("filters.noMatchesCountry", { country: countryDisplayName(result.filters.country, locale) })
              : hasActiveScoutFilters(result.filters)
                ? t("filters.noMatches")
                : t("noCandidates")}
          </p>
          {hasActiveScoutFilters(result.filters) ? (
            <Link
              href={filterHref({ skill: null, country: null, availableNow: false })}
              className="inline-flex min-h-11 items-center text-sm font-medium text-brand-blue hover:text-brand-champagne"
            >
              {t("filters.clear")} →
            </Link>
          ) : null}
          {/* The copy says "broaden the need" — this is the door to do it.
              Rendered in every empty case, so the page never ends without a
              next action. */}
          <Link
            href={keepWorkspaceParam(`/${locale}/dashboard/company/needs#demand-intake`, currentOrg)}
            className="inline-flex min-h-11 items-center text-sm font-medium text-brand-blue hover:text-brand-champagne"
            data-testid="scouting-empty-edit-need"
          >
            {t("editNeedCta")} →
          </Link>
        </div>
      ) : null}

      {selected && offeredUnreadable ? (
        <p
          className="rounded-md border border-border-subtle bg-surface-1/50 px-4 py-3 text-xs leading-relaxed text-text-secondary"
          data-testid="scouting-agency-offers-unavailable"
        >
          {tOffered("unavailable")}
        </p>
      ) : null}

      {selected && offeredCandidates.length > 0 ? (
        <section data-testid="scouting-agency-offers">
          <Card compact className="flex flex-col gap-3">
          {/* TIME_TO_EXTERNAL_HUMAN_RESPONSE for the client company: a real
              agency proposed a real candidate for this need, and the client
              is looking at it. Once per tab session; no ids. */}
          <TelemetryView
            event={FUNNEL_EVENTS.firstRealResult}
            metadata={{ surface: "agency_offers", step: "human", role_context: "company" }}
          />
          <header className="flex flex-col gap-1">
            <h2 className="font-display text-base font-semibold text-text-primary">
              {tOffered("title")}
            </h2>
            <p className="text-xs leading-relaxed text-text-secondary">{tOffered("subtitle")}</p>
          </header>
          <ul className="flex flex-col gap-3">
            {offeredCandidates.map((oc) => (
              <li key={oc.offerId} data-testid={`scout-offered-${oc.offerId}`} data-offer-id={oc.offerId}>
                <Card compact className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {oc.workerId && result?.kind === "ok" && result.candidates.some((c) => c.workerId === oc.workerId) ? (
                    <Link
                      href={`/${locale}/dashboard/people/${oc.workerId}`}
                      className="inline-flex min-h-11 items-center rounded-full border border-brand-blue/40 bg-brand-blue/10 px-3 font-mono text-meta uppercase tracking-label text-brand-blue hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                    >
                      {anonymizedToken(anonymizedWorkerLabel(oc.workerId))}
                    </Link>
                  ) : (
                    <span className="rounded-full border border-brand-blue/40 bg-brand-blue/10 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-brand-blue">
                      {anonymizedToken(anonymizedWorkerLabel(oc.workerId ?? oc.offerId))}
                    </span>
                  )}
                  <span className="text-xs text-text-muted">{tOffered("via")}: {oc.agencyName}</span>
                  <span
                    className="rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted"
                    data-testid={`scout-offer-status-${oc.offerStatus}`}
                  >
                    {tOffered(`status.${oc.offerStatus}`)}
                  </span>
                  {oc.bookingId && offerBookingStatus.get(oc.bookingId) &&
                  tOffered.has(`worker.${offerBookingStatus.get(oc.bookingId)}` as never) ? (
                    <span
                      className="rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-secondary"
                      data-testid={`scout-offer-worker-${offerBookingStatus.get(oc.bookingId)}`}
                    >
                      {tOffered(`worker.${offerBookingStatus.get(oc.bookingId)}` as never)}
                    </span>
                  ) : null}
                  {oc.note ? <span className="min-w-0 flex-1 truncate text-xs text-text-secondary">{oc.note}</span> : null}
                </div>
                {/* The client's decision on THIS candidate (agency first value):
                    accept proposes the canonical booking to the worker, decline
                    closes the offer. Renders only while the offer is open. */}
                {oc.offerStatus === "offered" && !needOpen ? (
                  /* A closed need takes no decision: the database refuses it.
                     The offer is still open on the agency's side, so the card
                     says why there is no control instead of offering one
                     that fails. */
                  <p className="text-meta text-text-muted" data-testid={`scout-offered-need-closed-${oc.offerId}`}>
                    {tOffered("decision.closed")}
                  </p>
                ) : null}
                {oc.offerStatus === "offered" && needOpen ? (
                  <OfferDecisionButtons
                    offerId={oc.offerId}
                    labels={offerDecisionLabels(tOffered)}
                    placementTerm={offerTerms.get(oc.offerId)?.term ?? null}
                    termLabels={offerTerms.get(oc.offerId)?.labels}
                  />
                ) : null}
                {/* Contact, dates and shortlist are for an OPEN need only, and
                    only once the client may know WHICH worker this is (their
                    accepted booking, 20261210121000). Before that the choice
                    above is made by the offer itself. */}
                {needOpen && oc.workerId ? (
                <div className="flex flex-col gap-2">
                  {/* SAME rule as the candidate card: the server gate needs the
                      worker on THIS company's shortlist. An offered person who
                      is shortlisted gets the button; one who appears among the
                      matches below is told to shortlist first; one who is not
                      on the list at all has no contact step here (the offer
                      decision above is this card's own action). */}
                  {isShortlistedForContact(
                    result?.kind === "ok"
                      ? (result.candidates.find((c) => c.workerId === oc.workerId)?.shortlistStatus ?? null)
                      : null,
                  ) ? (
                    result?.kind === "ok" && result.demand.ownedByCaller ? (
                      <RequestCommunicationButton
                        locale={locale}
                        requestId={selected}
                        workerId={oc.workerId}
                        labels={{
                          button: t("request.button"), opening: t("request.opening"),
                          opened: t("request.opened"), view: t("request.view"),
                          error: t("request.error"), limitReached: t("request.limitReached"),
                        }}
                      />
                    ) : (
                      // The server starts a conversation only for the need's author
                      // (request-worker-conversation.ts). A colleague who may shortlist
                      // is told so instead of being given a button that always refuses.
                      <p className="text-meta text-text-muted" data-testid="scout-contact-author-only">
                        {t("request.authorOnly")}
                      </p>
                    )
                  ) : result?.kind === "ok" && result.candidates.some((c) => c.workerId === oc.workerId) ? (
                    <p
                      className="text-meta text-text-muted"
                      data-testid={`scout-offered-shortlist-first-${oc.workerId}`}
                    >
                      {t("request.shortlistFirst")}
                    </p>
                  ) : null}
                  {/* Proposing dates is the need author's act: the database function
                      refuses anyone else ("Not your demand"). A colleague is not
                      given a button that always fails; the line above says who can.
                      An accepted candidate already has the booking. */}
                  {result?.kind === "ok" && result.demand.ownedByCaller && oc.offerStatus !== "accepted" ? (
                    <ProposeBookingButton
                      locale={locale}
                      requestId={selected}
                      workerId={oc.workerId}
                      countryCode={null}
                      labels={{
                        open: t("booking.open"), startDate: t("booking.startDate"),
                        note: t("booking.note"), send: t("booking.send"),
                        sending: t("booking.sending"), sent: t("booking.sent"),
                        unavailable: t("booking.unavailable"), notEntitled: t("booking.notEntitled"),
                        error: t("booking.error"), cancel: t("booking.cancel"),
                      }}
                    />
                  ) : null}
                  <ScoutingShortlistButtons
                    locale={locale}
                    requestId={selected}
                    workerId={oc.workerId}
                    current={null}
                    currentNote={null}
                    labels={{
                      statuses: shortlistLabels,
                      error: t("shortlistError"),
                      note: {
                        label: t("shortlistNote.label"), internalHint: t("shortlistNote.internalHint"),
                        add: t("shortlistNote.add"), edit: t("shortlistNote.edit"),
                        placeholder: t("shortlistNote.placeholder"), reasonTitle: t("shortlistNote.reasonTitle"),
                        reasonPlaceholder: t("shortlistNote.reasonPlaceholder"), reasonRequired: t("shortlistNote.reasonRequired"),
                        save: t("shortlistNote.save"), cancel: t("shortlistNote.cancel"),
                      },
                    }}
                  />
                </div>
                ) : null}
                </Card>
              </li>
            ))}
          </ul>
          </Card>
        </section>
      ) : null}

      {teamOffers && teamOffers.offers.length > 0 ? (
        <TeamOffersReceived
          requestId={selected!}
          offers={teamOffers.offers}
          projects={teamOfferProjects}
          needOpen={needOpen}
          needTitle={result?.kind === "ok" ? result.demand.title : null}
          workCountry={result?.kind === "ok" || result?.kind === "not-structured" ? result.demand.country : null}
        />
      ) : null}

      {result?.kind === "ok" && result.candidates.length > 0 ? (
        <ul id="scouting-results" className="flex scroll-mt-20 flex-col gap-3" data-testid="scouting-results">
          {result.candidates.map((c) => {
            const p = c.preview;
            const fit = c.match.skillFit;
            // ONE canonical pipeline stage (P4) — DERIVED at read time from
            // the existing facts (shortlist + interest + booking +
            // conversation), never stored. One next action per stage.
            const stage = deriveCandidatePipelineStage({
              shortlistStatus: c.shortlistStatus,
              interestStatus: result.interestByWorker[c.workerId] ?? null,
              bookingStatus: pipelineFacts?.bookingByWorker.get(c.workerId) ?? null,
              conversationExists:
                pipelineFacts?.conversationByWorker.has(c.workerId) ?? false,
            });
            const inConversation = pipelineFacts?.conversationByWorker.has(c.workerId) ?? false;
            // A candidate who raised their hand is reachable now through the
            // interest card (UX review 2026-10-24, 4.16) — see the hand-raiser list.
            const interestDoor = !actsForClient && hasStandingInterest(result.interestByWorker[c.workerId]);
            const nextAction = nextActionForStage(stage, {
              locale,
              requestId: result.demand.id,
            });
            return (
              <li
                key={c.workerId}
                data-testid={`scout-candidate-${c.workerId}`}
              >
                <Card compact className="flex flex-col gap-3">
                <PersonIdentityCard
                  variant="candidate-review"
                  testid={`scout-identity-${c.workerId}`}
                  // The name opens the person page; what it shows is that
                  // page's own, database-decided view of this person.
                  nameHref={`/dashboard/people/${c.workerId}` as "/dashboard"}
                  name={
                    applicantIdentity.get(c.workerId)?.name ??
                    `${t("candidate")} ${anonymizedToken(p.anonymizedLabel)}`
                  }
                  initials={
                    applicantIdentity.get(c.workerId)?.name
                      ? personMonogram(applicantIdentity.get(c.workerId)?.name)
                      : anonymizedToken(p.anonymizedLabel).slice(0, 2)
                  }
                  avatarUrl={applicantIdentity.get(c.workerId)?.avatarUrl ?? null}
                  professions={c.professionSlug ? [professionName(c.professionSlug)] : []}
                  meta={identityMeta(c)}
                  status={
                    <>
                      {/* Worker-initiated interest — a REAL internal signal
                          (demand_interest_signals row), never fabricated. */}
                      {result.interestByWorker[c.workerId] ? (
                        <span
                          className="rounded-full border border-state-success/40 bg-state-success/10 px-2.5 py-1 font-mono text-meta uppercase tracking-label text-state-success"
                          data-testid={`scout-interest-${c.workerId}`}
                        >
                          {t("interestBadge")}
                        </span>
                      ) : null}
                      {/* Canonical pipeline (P4): the ONE derived stage of this
                          (demand, worker) pair — derived at read time from
                          real facts, never a stored 7th enum. */}
                      <span
                        data-testid={`scout-pipeline-${c.workerId}`}
                        data-stage={stage}
                        className={`rounded-full border px-2.5 py-1 font-mono text-meta uppercase tracking-label ${PIPELINE_TONE[stage]}`}
                      >
                        {tPipe(`stage.${stage}` as never)}
                      </span>
                    </>
                  }
                  chips={
                    <>
                      {fit ? (
                        <StatusChip
                          variant="neutral"
                          testid={`scout-skill-count-${c.workerId}`}
                        >
                          {/* "0 of 2" asserts a measured miss. When the person
                              has stated no skills at all the engine says
                              `insufficient_data` — an UNKNOWN, not a zero. */}
                          {c.match.status === "insufficient_data"
                            ? t("identity.skillUnknown", { total: fit.needTotal })
                            : t("identity.skillCount", {
                                matched: fit.matchedTotal,
                                total: fit.needTotal,
                              })}
                        </StatusChip>
                      ) : null}
                {/* P4-B (2026-08-09): the verdict the employer could never
                    see. The engine has always computed `eligible` and the
                    hard-failed criteria behind it, and this surface rendered
                    neither — a candidate could be silently disqualified by a
                    licence or shift check with nothing on screen saying so.
                    Rendered FIRST: a hard failure is the headline, not a
                    footnote under the strengths. Evidence confidence renders
                    BESIDE the verdict, separate from match quality by design
                    — "high match, unverified evidence" is two facts, not a
                    blended number. */}
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  data-testid={`scout-verdict-${c.workerId}`}
                  data-eligible={c.match.eligible}
                >
                  {/* THREE STATES, from fields the engine already returns.
                      `eligible` is a hard-criteria verdict only (skills never
                      feed it) and is TRUE when no hard criterion failed —
                      including when none was stated or the facts are unknown.
                      Rendering that as a green "meets requirements" next to
                      "0 of 2 skills" / "not enough data" was a false claim.
                        confirmed met   → matchedHard non-empty, nothing blocking
                        confirmed not   → blocked
                        unknown         → nothing checked, or insufficient data */}
                  {c.match.eligible && c.match.status !== "insufficient_data" && c.match.matchedHard.length > 0 ? (
                    <StatusChip variant="success">{t("verdict.eligible")}</StatusChip>
                  ) : c.match.eligible ? (
                    <StatusChip variant="neutral" testid={`scout-verdict-unchecked-${c.workerId}`}>
                      {c.match.status === "insufficient_data"
                        ? t("verdict.insufficient")
                        : t("verdict.noCriteria")}
                    </StatusChip>
                  ) : (
                    <StatusChip variant="danger">{t("verdict.blocked")}</StatusChip>
                  )}
                  {c.match.evidenceConfidence ? (
                    <StatusChip variant="neutral" testid={`scout-evidence-confidence-${c.workerId}`}>
                      {t(`verdict.evidence.${c.match.evidenceConfidence}` as never)}
                    </StatusChip>
                  ) : null}
                </div>
                      {applicantIdentity.get(c.workerId)?.name ? (
                        <p className="basis-full text-meta leading-relaxed text-text-muted" data-testid="identity-applied-note">
                          {t("identity.appliedToYou")}
                        </p>
                      ) : (
                        <p className="basis-full text-meta leading-relaxed text-text-muted" data-testid="identity-name-hidden-note">
                          {t("identity.nameHidden")}
                        </p>
                      )}
                    </>
                  }
                  actions={
                    <div className="flex flex-col gap-3">
                  {actsForClient ? null : (
                  <Link
                    href={nextAction.href}
                    className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue hover:text-brand-champagne"
                    data-testid={`scout-pipeline-next-${c.workerId}`}
                  >
                    {tPipe(nextAction.key.replace("candidatePipeline.", "") as never)} →
                  </Link>
                  )}
                {/* The one clear next step for this result (PR4). */}
                <p
                  className="font-mono text-meta uppercase tracking-label text-text-muted"
                  data-testid={`scout-next-${c.workerId}`}
                >
                  {t.has(`nextAction.${c.match.nextAction}`)
                    ? t(`nextAction.${c.match.nextAction}` as never)
                    : null}
                </p>

                {/* Communication — IN-APP only, contacts stay hidden. The
                    request action is gated by canStartCommunicationOrBooking
                    (Step 3A rule 6) + ownership + shortlist, re-checked
                    server-side. When not contactable, only a transparent status
                    shows (no dead/broken button). No booking persistence yet. */}
                {actsForClient ? (
                  <p className="text-meta text-text-muted" data-testid={`scout-agency-present-${c.workerId}`}>
                    {t("agencyPresent.note")}{" "}
                    <Link href={keepWorkspaceParam(`/${locale}/dashboard/company/partners`, currentOrg)} className="text-brand-blue hover:underline">
                      {t("agencyPresent.link")} →
                    </Link>
                  </p>
                ) : (
                <div
                  className="flex flex-col gap-2 rounded-md border border-ink-500/70 bg-ink-800/60 px-2.5 py-2"
                  data-testid={`scout-comms-${c.workerId}`}
                  data-can-contact={c.canContact && needOpen ? "true" : "false"}
                >
                  <p className="flex items-center gap-1.5 text-meta text-text-muted">
                    <span aria-hidden>{c.canContact && needOpen ? "💬" : "⏳"}</span>
                    {!needOpen
                      ? t("lifecycle.closedNote")
                      : inConversation
                        ? t("comms.inConversation")
                        : interestDoor
                          ? t("comms.interestDoor")
                          : c.canContact
                            ? t("comms.eligible")
                            : interestUnread
                              ? t("comms.pausedUnread")
                              : t("comms.blocked")}
                  </p>
                  {c.canContact && needOpen ? (
                    <div className="flex flex-col gap-2">
                      {/* The server gate needs a deliberate shortlist (owner +
                          shortlisted + contactable). Offering the button before
                          that only produced a generic error, so it appears once
                          the worker is on the shortlist; until then the page
                          says what to do — the shortlist control is below. */}
                      {isShortlistedForContact(c.shortlistStatus) ? (
                        result.demand.ownedByCaller ? (
                          <RequestCommunicationButton
                            locale={locale}
                            requestId={result.demand.id}
                            workerId={c.workerId}
                            labels={{
                              button: t("request.button"),
                              opening: t("request.opening"),
                              opened: t("request.opened"),
                              view: t("request.view"),
                              error: t("request.error"),
                              limitReached: t("request.limitReached"),
                            }}
                          />
                        ) : (
                          // The server starts a conversation only for the need's author
                          // (request-worker-conversation.ts). A colleague who may shortlist
                          // is told so instead of being given a button that always refuses.
                          <p className="text-meta text-text-muted" data-testid="scout-contact-author-only">
                            {t("request.authorOnly")}
                          </p>
                        )
                      ) : inConversation || interestDoor ? null : (
                        // A conversation that already exists is the fact: no
                        // "shortlist first" under it (scouting walk 2026-10-09);
                        // nor under a raised hand, whose card opens the thread.
                        <p
                          className="text-meta text-text-muted"
                          data-testid={`scout-shortlist-first-${c.workerId}`}
                        >
                          {t("request.shortlistFirst")}
                        </p>
                      )}
                      {/* Proposing dates is the need author's act: the database function
                          refuses anyone else ("Not your demand"). A colleague is not
                          given a button that always fails; the line above says who can. */}
                      {result.demand.ownedByCaller ? (
                        <ProposeBookingButton
                          locale={locale}
                          requestId={result.demand.id}
                          workerId={c.workerId}
                          countryCode={c.readiness.countryFit === "match" ? p.location : null}
                          labels={{
                            open: t("booking.open"),
                            startDate: t("booking.startDate"),
                            note: t("booking.note"),
                            send: t("booking.send"),
                            sending: t("booking.sending"),
                            sent: t("booking.sent"),
                            unavailable: t("booking.unavailable"),
                            notEntitled: t("booking.notEntitled"),
                            error: t("booking.error"),
                            cancel: t("booking.cancel"),
                          }}
                        />
                      ) : null}
                      {/* Contact-detail ASK (Wagon 1): the worker alone
                          answers on their privacy screen; a grant never
                          shows contact data here — server-enforced. */}
                      <RequestContactDetailsButton
                        locale={locale}
                        requestId={result.demand.id}
                        workerId={c.workerId}
                        requestRowId={
                          contactRequests.byWorker[c.workerId]?.requestRowId ?? null
                        }
                        currentStatus={
                          contactRequests.byWorker[c.workerId]?.status ?? null
                        }
                        disclosureGranted={
                          contactRequests.byWorker[c.workerId]?.disclosureGranted ??
                          false
                        }
                        modelApplied={contactRequests.applied}
                        labels={{
                          button: t("contactRequest.button"),
                          sending: t("contactRequest.sending"),
                          pending: t("contactRequest.pending"),
                          accepted: t("contactRequest.accepted"),
                          granted: t("contactRequest.granted"),
                          declined: t("contactRequest.declined"),
                          expired: t("contactRequest.expired"),
                          unavailable: t("contactRequest.unavailable"),
                          rateLimited: t("contactRequest.rateLimited"),
                          noOrganization: t("contactRequest.noOrganization"),
                          withdraw: t("contactRequest.withdraw"),
                          withdrawing: t("contactRequest.withdrawing"),
                          withdrawn: t("contactRequest.withdrawn"),
                          withdrawNotOpen: t("contactRequest.withdrawNotOpen"),
                          withdrawError: t("contactRequest.withdrawError"),
                          fieldsNote: t("contactRequest.fieldsNote"),
                          error: t("contactRequest.error"),
                        }}
                      />
                    </div>
                  ) : null}
                </div>
                )}

                {/* Company acknowledgement of a REAL worker interest signal
                    (PR7) — internal record only; never rendered without an
                    actual signal, nothing is sent anywhere. */}
                {/* Not on a closed need: its people are history (the interest
                    badge above still says they raised a hand), and a control
                    that changes the record of a closed need is not offered. */}
                {needOpen && !actsForClient && result.interestByWorker[c.workerId] ? (
                  <CompanyInterestAck
                    locale={locale}
                    requestId={result.demand.id}
                    workerId={c.workerId}
                    initialStatus={result.interestByWorker[c.workerId]}
                    labels={interestAcknowledgementLabels(t)}
                  />
                ) : null}

                {actsForClient ? null : (
                <>
                {needOpen ? (
                <ScoutingShortlistButtons
                  key={`${c.workerId}:${c.shortlistStatus ?? "none"}`}
                  locale={locale}
                  requestId={result.demand.id}
                  workerId={c.workerId}
                  current={c.shortlistStatus}
                  currentNote={c.shortlistNote}
                  labels={{
                    statuses: shortlistLabels,
                    error: t("shortlistError"),
                    /* Extension B — the existing note column becomes usable:
                       optional internal note, REQUIRED reason on not_fit.
                       Internal to this company (worker never reads it). */
                    note: {
                      label: t("shortlistNote.label"),
                      internalHint: t("shortlistNote.internalHint"),
                      add: t("shortlistNote.add"),
                      edit: t("shortlistNote.edit"),
                      placeholder: t("shortlistNote.placeholder"),
                      reasonTitle: t("shortlistNote.reasonTitle"),
                      reasonPlaceholder: t("shortlistNote.reasonPlaceholder"),
                      reasonRequired: t("shortlistNote.reasonRequired"),
                      save: t("shortlistNote.save"),
                      cancel: t("shortlistNote.cancel"),
                    },
                  }}
                />
                ) : c.shortlistStatus ? (
                  /* History: the decision that was recorded while the need
                     was open, as a fact — no control. */
                  <p className="text-meta text-text-muted" data-testid={`scout-shortlist-history-${c.workerId}`}>
                    {shortlistLabels[c.shortlistStatus] ?? c.shortlistStatus}
                  </p>
                ) : null}
                </>
                )}
                    </div>
                  }
                >
                  <IdentityDisclosure
                    id="why"
                    title={t("identity.why")}
                    summary={statusLabels[c.match.status]}
                  >
                    <span
                      className="sr-only"
                      data-testid={`scout-status-${c.workerId}`}
                    >
                      {statusLabels[c.match.status]}
                    </span>
                {/* REQUIREMENT LEDGER for the employer (2026-09-19): the
                    same deterministic per-criterion results the engine
                    already returns, now ALL rendered — MET (hard criteria
                    checked and met + weighted strengths) beside FAILED
                    (blocking) and UNKNOWN (missing facts). Evidence
                    comparison, never a formal qualification and never a
                    ranking: an unknown stays unknown. */}
                {c.match.matchedHard.length + c.match.strengths.length > 0 ? (
                  <div
                    className="flex flex-col gap-1"
                    data-testid={`scout-met-${c.workerId}`}
                  >
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("tiers.met")}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {[...c.match.matchedHard, ...c.match.strengths].map((m) => (
                        <span
                          key={`${m.class}-${m.criterion}`}
                          className="rounded-md border border-state-success/30 bg-state-success/10 px-2 py-0.5 text-meta text-state-success"
                          data-criterion={m.criterion}
                          data-class={m.class}
                          title={m.source}
                        >
                          {criterionLabel(m.criterion)}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
                {c.match.matchedHard.length +
                  c.match.strengths.length +
                  c.match.blocking.length +
                  c.match.missingFacts.length >
                0 ? (
                  <p
                    className="text-meta leading-relaxed text-text-muted"
                    data-testid={`scout-ledger-note-${c.workerId}`}
                  >
                    {t("tiers.evidenceNote")}
                  </p>
                ) : null}
                {c.match.blocking.length > 0 ? (
                  <div
                    className="flex flex-col gap-1"
                    data-testid={`scout-blocking-${c.workerId}`}
                  >
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("tiers.blocking")}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {c.match.blocking.map((b) => (
                        <span
                          key={b.criterion}
                          className="rounded-md border border-state-danger/40 bg-state-danger/10 px-2 py-0.5 text-meta text-state-danger"
                          data-criterion={b.criterion}
                          title={b.source}
                        >
                          {criterionLabel(b.criterion)}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Why */}
                {c.match.reasons.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {c.match.reasons
                      .filter((r) => r.code !== "skill_fit")
                      .map((r, i) => (
                        <span
                          key={`${r.code}-${i}`}
                          className="rounded-md border border-state-success/30 bg-state-success/10 px-2 py-0.5 text-meta text-state-success"
                        >
                          {reason(r.code)}
                        </span>
                      ))}
                  </div>
                ) : null}
                {/* Gaps */}
                {c.match.gaps.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {c.match.gaps.map((g, i) => (
                      <span
                        key={`${g.code}-${i}`}
                        className="rounded-md border border-state-warning/30 bg-state-warning/5 px-2 py-0.5 text-meta text-state-warning"
                      >
                        {gap(g.code)}
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* Contract v2 (PR 4): discussion points — never a block,
                    never a silent boost. Same deterministic engine fields the
                    worker board renders. */}
                {c.match.negotiables.length > 0 ? (
                  <div
                    className="flex flex-col gap-1"
                    data-testid={`scout-negotiables-${c.workerId}`}
                  >
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("tiers.negotiables")}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {c.match.negotiables.map((n) => (
                        <span
                          key={n.criterion}
                          className="rounded-md border border-brand-blue/30 bg-brand-blue/5 px-2 py-0.5 text-meta text-brand-blue"
                          data-criterion={n.criterion}
                          title={n.source}
                        >
                          {criterionLabel(n.criterion)}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Contract v2 (PR 4): missing facts — which side has not
                    stated what. Honest absence, never an assumed outcome. */}
                {c.match.missingFacts.length > 0 ? (
                  <div
                    className="flex flex-col gap-1"
                    data-testid={`scout-missing-${c.workerId}`}
                  >
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("tiers.missing")}
                    </span>
                    <ul className="flex flex-col gap-0.5">
                      {c.match.missingFacts.map((m) => (
                        <li
                          key={`${m.criterion}-${m.side}`}
                          className="text-meta text-text-muted"
                          data-criterion={m.criterion}
                          data-side={m.side}
                          title={m.source}
                        >
                          {m.side === "worker"
                            ? t("missingSide.worker", {
                                criterion: criterionLabel(m.criterion),
                              })
                            : t("missingSide.demand", {
                                criterion: criterionLabel(m.criterion),
                              })}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                  </IdentityDisclosure>
                  <IdentityDisclosure id="skills" title={t("identity.skills")}>
                {/* §19 skill-fit basis line — always with its basis, confirmed split */}
                {fit ? (
                  <p className="text-xs text-text-secondary">
                    {t("skillFit", {
                      matched: fit.matchedTotal,
                      total: fit.needTotal,
                      confirmed: fit.matchedConfirmed,
                    })}
                  </p>
                ) : null}
                {/* Evidence ladder counts for the matched skills */}
                <p className="font-mono text-meta text-text-muted">
                  {t("evidence", {
                    confirmed: c.match.evidence.matchedManagerConfirmed,
                    journal: c.match.evidence.matchedJournalSupported,
                    self: c.match.evidence.matchedSelfDeclared,
                  })}
                </p>
                {/* CONFIRMED WORK - a manager confirmed real entries that show a
                    matched skill. A FACT, never a score: shown only when it
                    exists; absence is silence, not a "0". Not a skill
                    certification (that is the "confirmed" count above). */}
                {(c.match.evidence.matchedConfirmedWork ?? 0) > 0 && fit ? (
                  <p
                    className="font-mono text-meta text-text-muted"
                    data-testid={`scout-confirmed-work-${c.workerId}`}
                  >
                    {t("confirmedWork", {
                      work: c.match.evidence.matchedConfirmedWork ?? 0,
                      matched: fit.matchedTotal,
                      repeated: c.match.evidence.matchedRepeatedConfirmed ?? 0,
                    })}
                  </p>
                ) : null}
                {/* ORGANIZATION-PROVIDED HISTORY - a labelled signal: an
                    organization's own records of this person name the matched
                    skill. Evidence, not verification, and not an input to the
                    status or the order. Shown only when it exists; absence is
                    silence, never a "0". */}
                {(c.match.evidence.matchedHistorySignal ?? 0) > 0 && fit ? (
                  <p
                    className="font-mono text-meta text-text-muted"
                    data-testid={`scout-history-signal-${c.workerId}`}
                  >
                    {t("historySignal", {
                      history: c.match.evidence.matchedHistorySignal ?? 0,
                      matched: fit.matchedTotal,
                    })}
                  </p>
                ) : null}

                  </IdentityDisclosure>
                  <IdentityDisclosure id="readiness" title={t("identity.readiness")}>
                    {/* Honest profile freshness (Wagon 1) — real updated_at
                        bucket; dormant is ranked lower, never hidden. */}
                    <span
                      className={`w-fit rounded-full border px-2.5 py-1 font-mono text-meta uppercase tracking-label ${FRESHNESS_TONE[c.lastActiveBucket]}`}
                      data-testid={`scout-freshness-${c.workerId}`}
                      data-freshness={c.lastActiveBucket}
                    >
                      {t(`freshness.${c.lastActiveBucket}` as never)}
                    </span>
                {/* Profile-safe facts (owner-approved fields only). */}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                  <div className="min-w-0">
                    <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("fields.location")}
                    </dt>
                    <dd className="truncate text-xs text-text-primary">
                      {p.location ?? t("availabilityValue.unknown")}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("fields.availability")}
                    </dt>
                    <dd className="text-xs text-text-primary">
                      {availabilityLabel(p.availability)}
                      {p.availableFrom ? (
                        <span className="text-text-secondary"> · {p.availableFrom}</span>
                      ) : null}
                      {/* ACTIONABLE LATER (owner ruling 2026-09-22). Real
                          future supply: kept in the list, never presented as
                          available now. The date is the worker's OWN stated
                          one — the canonical verdict carries it, so nothing
                          here estimates anything. */}
                      {c.actionability.kind === "actionable_later" ? (
                        <span
                          className="mt-1 block text-text-secondary"
                          data-testid="candidate-available-later"
                        >
                          {t("actionability.availableFromChip", {
                            date: c.actionability.availableFrom,
                          })}
                        </span>
                      ) : null}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("fields.rate")}
                    </dt>
                    <dd className="truncate text-xs text-text-primary">
                      {p.rate.minEur != null ? statedPayText({ unit: p.rate.unit, min: p.rate.minEur, max: null, basis: p.rate.basis }, locale, tCard) : t("noRate")}
                    </dd>
                  </div>
                  {p.experienceYears != null && p.experienceYears > 0 ? (
                    <div className="min-w-0" data-testid={`scout-experience-${c.workerId}`}>
                      <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                        {t("fields.experience")}
                      </dt>
                      <dd className="truncate text-xs text-text-primary">
                        {t("experienceYearsValue", { years: p.experienceYears })}
                      </dd>
                    </div>
                  ) : null}
                  <div className="min-w-0">
                    <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("fields.evidence")}
                    </dt>
                    <dd className="truncate text-xs text-text-primary">
                      {p.evidenceCount > 0 ? p.evidenceCount : t("evidenceNone")}
                    </dd>
                  </div>
                </dl>

                {/* Stage 7 — safe readiness signal: country + availability fit
                    only. Document readiness stays consent-gated (a company can
                    never see a worker's private documents). No fake doc claim. */}
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  data-testid={`scout-readiness-${c.workerId}`}
                  data-readiness={c.readiness.label}
                >
                  <StatusChip variant={READINESS_TONE[c.readiness.label]}>
                    {t(`readiness.label.${c.readiness.label}` as never)}
                  </StatusChip>
                  <StatusChip variant="neutral">
                    {t(`readiness.country.${c.readiness.countryFit}` as never)}
                  </StatusChip>
                  <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                    {t("readiness.docsConsent")}
                  </span>
                </div>

                {/* READINESS beside FIT, never inside it (decision 0021): what
                    still has to be checked and by which stage. Not a filter -
                    the match above is unchanged - and no file is required. */}
                {c.match.readiness ? (
                  <p
                    className="text-meta text-text-secondary"
                    data-testid={`scout-readiness-checks-${c.workerId}`}
                    data-readiness-checks={c.match.readiness.status}
                  >
                    {c.match.readiness.status === "checks_outstanding" && c.match.readiness.nextStage
                      ? t("readinessChecks.outstanding", {
                          count: c.match.readiness.outstanding,
                          stage: t(`readinessChecks.stage.${c.match.readiness.nextStage}` as never),
                        })
                      : t(`readinessChecks.${c.match.readiness.status}` as never)}
                  </p>
                ) : null}

                  </IdentityDisclosure>
                </PersonIdentityCard>
                </Card>
              </li>
            );
          })}
        </ul>
      ) : null}

      {supplyIsTheAction ? null : supply}
    </>
  );
}
