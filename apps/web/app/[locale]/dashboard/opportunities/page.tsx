import { StatusChip } from "@/components/app/status-chip";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { isAssessedFit } from "@/lib/opportunities/fit-band";
import { TelemetryView } from "@/components/app/telemetry-view";
import { PersonalOpportunities } from "@/components/app/opportunities/personal-opportunities";
import {
  FIRST_VIEW_COUNT,
  FREE_DISCOVERY_SET,
  selectPersonalOpportunities,
} from "@/lib/opportunities/personal-recommendations";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import Link from "next/link";

import { DetailsHashOpener } from "@/components/app/details-hash-opener";
import { HomeRetry } from "@/components/app/home/home-retry";
import { MatchSignals } from "@/components/app/match-signals";
import { MatchTierExplanation } from "@/components/app/match-tier-explanation";
import {
  ExternalOpportunityRow,
  ExternalVacanciesSection,
  selectExternalFirstView,
} from "@/components/app/external-vacancies-section";
import { ProfessionRecoveryPrompt } from "@/components/app/profession-recovery-prompt";
import {
  OpportunityDetailsDisclosure,
  OpportunityDetailsScope,
  OpportunityDetailsTitle,
} from "@/components/app/opportunity-details-disclosure";
import { RequirementLedgerRows } from "@/components/app/instruction-project-asks";
import { loadOwnOpportunityLedgers } from "@/lib/player-card/requirement-ledger-server";
import { buildRequirementLedgerLabels } from "@/lib/player-card/requirement-ledger-labels";
import { FitBandChip } from "@/components/app/opportunities/fit-band-chip";
import { HashScrollOnLoad } from "@/components/app/hash-scroll-on-load";
import { OpportunityBandSection } from "@/components/app/opportunities/opportunity-band-section";
import {
  OpportunityStructuredChips,
  OpportunityStructuredSections,
  payText,
} from "@/components/app/opportunity-structured-detail";
import { PROFILE_SKILLS_HREF } from "@/lib/home/opportunity-focus";
import { OpportunitiesShownMarker } from "@/components/app/marketplace/opportunities-shown-marker";
import { RecentlyViewedStrip } from "@/components/app/recently-viewed-strip";
import { WorkerSaveOpportunityButton } from "@/components/app/worker-save-opportunity-button";
import {
  CompareBar,
  CompareToggleChip,
  OpportunityCompareProvider,
} from "@/components/app/opportunity-compare";
import { Card } from "@/components/ui/Card";
import { buttonLinkClassName } from "@/components/ui/Button";
import {
  COMPARE_FACT_KEYS,
  completeCompareFacts,
  type CompareEntry,
  type CompareFactKey,
} from "@/lib/opportunities/compare-facts";
import {
  formatPublicIsoDate,
  publicLanguageName,
  type StructuredDemandPublic,
} from "@/lib/opportunities/structured-public";
import {
  buildMatchCardView,
  type MatchSignal,
  type MatchSignalState,
} from "@/lib/opportunities/match-card-view";
import { TrustInsightCard } from "@/components/intelligence/trust-insight-card";
import { buildOpportunityInsightRow } from "@/lib/intelligence/trust-card-model";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { getWorkerSalaryIntelligence } from "@/lib/intelligence/intelligence-read";
import { loadUnseenMarketplaceMatches, loadWorkerInterestNotice, loadWorkerOpportunityBoard } from "@/lib/marketplace/worker-opportunities";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import type { MyInterestViewRow } from "@/lib/opportunities/my-interest-view";
import { getWeeklyPersonalIntelligence } from "@/lib/worker/weekly-intelligence";
import { WeeklyDigestNotice } from "./weekly-digest-notice";
import { getMyPartnerSupplyState } from "@/lib/privacy/partner-supply-actions";
import { getMyDiscoverabilityState } from "@/lib/privacy/discoverability-actions";
import { employerVisibilityOf } from "@/lib/privacy/employer-visibility";
import {
  EmployerVisibilityItem,
  employerVisibilityItemLabels,
} from "@/components/app/employer-visibility-item";
import {
  WORKER_INTENT_STATES,
  type WorkerIntentState,
} from "@/lib/supply-bridge/first-party-signal-contract";
import { WeeklyIntelligenceSection } from "@/components/app/weekly-intelligence-section";
import { MarketExplanationPanel } from "@/components/app/market-explanation-panel";
/* `WorldDiscovery`, `loadWorldView`, `DEFAULT_WORLD_BOUNDS` and
   `DEFAULT_WORLD_ZOOM` are deliberately NO LONGER IMPORTED here — this page's
   map viewport is withheld (owner decision 2026-09-27; the reasoning is at the
   render site). Every one of those modules still exists and still serves
   /dashboard/market-map unchanged. */
import { SavedSearchesStrip } from "@/components/app/saved-searches-strip";
import { createClient as createSessionClient } from "@/lib/supabase/server";
import { buildOwnWorkerContext } from "@/lib/opportunities/worker-subject";
import { missingJobAlertCriteria } from "@/lib/opportunities/job-alert-model";
import { resolveVacancyInterestLabels } from "@/lib/opportunities/vacancy-interest-labels";
import { getMySavedSearches, notifySavedSearchMatches, readMySavedSearchNotice } from "@/lib/opportunities/saved-searches";
import { hasAnyCriteria, readSavedSearchMatches, readSavedSearches } from "@/lib/opportunities/saved-search-model";
import {
  activeFilterEntries,
  applyDiscoveryFilters,
  buildDiscoveryQuery,
  collectDiscoveryFacets,
  INITIAL_VIEW_MAX_COUNT,
  parseDiscoveryParams,
  selectInitialBoardView,
  sortDiscoveryCards,
  type DiscoveryFilterState,
  type DiscoverySort,
} from "@/lib/opportunities/discovery-filters";
import type { ExternalOpportunityCardV1 } from "@/lib/opportunities/external-vacancies";
import { deriveFitBand, type FitBand } from "@/lib/opportunities/fit-band";
import { loadWorkerPlatformDemand, type OpportunityCard } from "@/lib/opportunities/load-worker-opportunities";
import {
  deriveWorldReading,
  retrievalCounts,
  whyCodesFor,
} from "@/lib/opportunities/opportunities-view";
import { MATCH_CALC_VERSION } from "@/lib/market/match-v1";
import { WorkerInterestButton } from "@/components/app/worker-interest-button";
import {
  WorkerMyInterestSection,
  type MyInterestDisplayRow,
} from "@/components/app/worker-my-interest-section";
import { buildWorkTypeLabelMap } from "@/lib/taxonomy/work-categories";
import type {
  OpportunityGap,
  OpportunityNeed,
  OpportunityStatus,
} from "@/lib/opportunities/opportunity-fit";
import { createUtcFormatter } from "@/lib/time/display";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/opportunities", "opportunities.world.title");


/**
 * PASAULIS — the worker's discovery-and-matching destination
 * (`/dashboard/opportunities`, target IA 2026-09-13; #1689 defect H).
 *
 * Discovery ≠ matching. The page states in ONE line what the fit was
 * assessed against (the subject reader's own facts, in words) and how many
 * rows were retrieved versus shown, then lists every row — platform need or
 * public advertisement alike — inside the band the ONE engine's verdict
 * implies: STRONG → POSSIBLE → MISSING REQUIREMENT → CONFLICT →
 * DISCOVERED-NOT-ASSESSED. Each row carries its WHY in words (the engine's
 * own gap / missing-data codes through the existing `fitWhy.*` / `gap.*`
 * copy), never a score. A `not_assessed` row is UNKNOWN, never a verdict;
 * an empty STRONG band says what would change it and names only what the
 * engine reported missing on the person's side.
 *
 * What stayed (§1.5 — reachable and working): the profession-recovery
 * prompt, the no-skills state, saved opportunities (platform + public),
 * express interest, compare, the URL-param filters and sort (server-side
 * narrowing, on request), the compressed first view and its show-all door,
 * "my interest", the external supply/freshness line, market situation,
 * readiness, how matching works, recently viewed, the next-step bridge and
 * the telemetry / shown markers. The legacy card body (facts grid,
 * structured conditions, match breakdown, tiers) lives inside each row's
 * details disclosure — the same components, one tap deeper.
 *
 * READERS ONLY. Every row comes through `loadWorkerOpportunityBoard`; the
 * band through `deriveFitBand`; nothing here runs a second query or a
 * second matching fork.
 */

const STATUS_TONE: Record<OpportunityStatus, string> = {
  possible_match: "border-state-success/40 bg-state-success/10 text-state-success",
  check_conditions: "border-state-amber/40 bg-state-amber/10 text-state-amber",
  missing_profile_info: "border-ink-500 bg-ink-800/40 text-text-muted",
};

/** Band → the words the destination uses for its section titles and chips.
 *  Section titles reuse the ONE external band vocabulary the chat readback
 *  already speaks; the chip word is the band, short. */
const BAND_TITLE_KEY: Record<FitBand, string> = {
  strong: "external.bandBest",
  possible: "external.bandPossible",
  missing_requirement: "external.bandMissingRequirement",
  conflict: "external.bandConflict",
  not_assessed: "external.bandNotAssessed",
};
const BAND_CHIP_KEY: Record<FitBand, string> = {
  strong: "world.chip.strong",
  possible: "world.chip.possible",
  missing_requirement: "world.chip.missing_requirement",
  conflict: "world.chip.conflict",
  not_assessed: "world.chip.not_assessed",
};

/** One row of the destination — a platform need or a public advertisement,
 *  already banded. `rankIndex` is the platform row's position in the shared
 *  comparator's order (a position, never a score). */
type WorldRow =
  | {
      readonly kind: "platform";
      readonly key: string;
      readonly band: FitBand;
      readonly card: OpportunityCard;
      readonly rankIndex: number;
      readonly gapCodes: readonly string[];
      readonly missingDataCodes: OpportunityCard["match"]["missingData"];
      readonly profileGapCodes: readonly OpportunityGap[];
    }
  | {
      readonly kind: "external";
      readonly key: string;
      readonly band: FitBand;
      readonly card: ExternalOpportunityCardV1;
      readonly gapCodes: readonly string[];
      readonly missingDataCodes: ExternalOpportunityCardV1["match"]["missingData"];
    };

/**
 * JOB ALERT READINESS (stream N) — one honest block on the existing board:
 * either "new real jobs that fit you reach your notifications" or exactly which
 * of the two required facts (profession, preferred countries) is not yet
 * stated, with the door to the EXISTING work-card editor on the profile.
 * Salary is optional and never listed as missing. Reads the person's OWN
 * context (the subject the board matches with), so the block and the alerts
 * can never disagree. Lives in this page (an already-declared surface), not a
 * new component.
 */
async function JobAlertReadiness({ locale }: { locale: string }) {
  const supabase = await createSessionClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const ctx = await buildOwnWorkerContext(supabase, user.id);
  if (!ctx) return null;
  const professions = ctx.subject.professionSlugs?.length
    ? [...ctx.subject.professionSlugs]
    : ctx.subject.professionSlug
      ? [ctx.subject.professionSlug]
      : [];
  const missing = missingJobAlertCriteria({
    professionSlugs: professions,
    preferredCountries: [...(ctx.subject.preferredCountries ?? [])],
    salaryMinEur: ctx.subject.salaryMinEur ?? null,
  });
  const t = await getTranslations("opportunities.jobAlerts");
  return (
    <Card data-testid="job-alert-readiness">
      <div className="flex flex-col gap-2 p-4">
        <h2 className="font-display text-base font-semibold text-text-primary">
          {t("title")}
        </h2>
        {missing.length === 0 ? (
          <p className="text-sm text-text-secondary" data-testid="job-alert-ready">
            {t("ready")}
          </p>
        ) : (
          <>
            <p className="text-sm text-text-secondary">{t("missing")}</p>
            <ul className="list-disc pl-5 text-sm text-text-primary" data-testid="job-alert-missing">
              {missing.map((m) => (
                <li key={m}>{t(m)}</li>
              ))}
            </ul>
            <Link
              href={`/${locale}/dashboard/profile#work-card-editor-section`}
              data-testid="job-alert-fill-cta"
              className={`mt-1 self-start ${buttonLinkClassName("secondary", "sm")}`}
            >
              {t("cta")} →
            </Link>
          </>
        )}
      </div>
    </Card>
  );
}

function InterestRecords({
  locale,
  rows,
  t,
  roleLabel,
  countryLabel,
  openInitially,
}: {
  locale: string;
  rows: readonly MyInterestViewRow[];
  t: Awaited<ReturnType<typeof getTranslations>>;
  roleLabel: (slug: string | null) => string;
  countryLabel: (country: string | null) => string;
  openInitially?: boolean;
}) {
  const dateFmt = createUtcFormatter(locale, { dateStyle: "medium" });
  const displayRows: MyInterestDisplayRow[] = rows.map((row) => {
    const country = countryLabel(row.country);
    const place = [row.locationLabel, country].filter(Boolean).join(" · ");
    const date = row.dateIso ? dateFmt(row.dateIso) : null;
    return {
      key: row.key,
      source: row.source,
      requestId: row.requestId,
      vacancyId: row.vacancyId,
      status: row.status,
      statusText: t(`myInterest.status.${row.status}`),
      stillOpen: row.stillOpen,
      title: row.source === "vacancy" ? (row.roleText ?? roleLabel(null)) : roleLabel(row.roleText),
      metaLine: [row.companyName, place, date].filter(Boolean).join(" · "),
      nextAction: row.nextAction,
      cvHref: row.cvTemplate && row.requestId
        ? `/${locale}/cv?need=${encodeURIComponent(row.requestId)}&template=${encodeURIComponent(row.cvTemplate)}`
        : null,
    };
  });
  return (
    <WorkerMyInterestSection
      locale={locale}
      rows={displayRows}
      openInitially={openInitially}
      labels={{
        title: t("myInterest.title"),
        summary: t("myInterest.summary", { count: displayRows.length }),
        intro: t("myInterest.intro"),
        closed: t("myInterest.closed"),
        withdrawnStatusText: t("myInterest.status.withdrawn"),
        withdraw: t("interest.withdraw"),
        contactEmployer: t("interest.contactEmployer"),
        openConversation: t("interest.contactedLink"),
        viewDemand: t("myInterest.viewDemand"),
        cvLink: t("myInterest.cvLink"),
        error: t("interest.error"),
        internalNote: t("interest.internalNote"),
      }}
    />
  );
}

async function SavedSearchNoticeResults({
  locale,
  viewerId,
  searchId,
  noticeId,
  t,
}: {
  locale: string;
  viewerId: string;
  searchId: unknown;
  noticeId: unknown;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  const searchRead = await readMySavedSearchNotice({ userId: viewerId, searchId, noticeId });
  const search = searchRead.kind === "ready" ? searchRead.search : null;
  const board = search ? await loadWorkerPlatformDemand().catch(() => null) : null;
  const reading = search && board?.kind === "ready" && !board.needsDataAccess
    ? readSavedSearchMatches(search, board.opportunities)
    : null;
  const workLabels = buildWorkTypeLabelMap(locale);
  const base = `/${locale}/dashboard/opportunities?view=all`;
  const retry = reading === null && searchRead.kind !== "missing" ? await getTranslations("homeRegions") : null;
  return (
    <section
      id="saved-search-results"
      className="mx-auto flex w-full max-w-content scroll-mt-20 flex-col gap-4"
      data-testid="saved-search-notice-results"
    >
      <PageTitle>{search?.label ?? t("savedSearches.title")}</PageTitle>
      {reading === null ? (
        <p role="status" className="text-sm text-text-secondary">
          {t(searchRead.kind === "missing" ? "savedSearches.noticeUnavailable" : "savedSearches.noticeReadFailed")}
        </p>
      ) : reading.newMatches === null ? (
        <p role="status" className="text-sm text-text-secondary">{t("savedSearches.noticeNewUnknown")}</p>
      ) : (
        <>
          <p className="text-sm text-text-secondary">{t("savedSearches.noticeNewMatches", { count: reading.newMatches.length })}</p>
          {reading.newMatches.length > 0 && (
            <ul className="flex flex-col gap-2" data-testid="saved-search-notice-list">
              {reading.newMatches.map(({ need }) => (
                <li key={need.id} data-testid={`saved-search-match-${need.id}`}>
                  <Link href={`${base}#opp-${need.id}`} className="card-border flex flex-col gap-1 p-3 hover:border-brand-blue">
                    <span className="text-sm font-semibold text-text-primary">
                      {(need.roleText && workLabels[need.roleText]) || t("fieldRoleUnknown")}
                    </span>
                    {(need.companyName || need.locationLabel) && <span className="text-sm text-text-secondary">
                      {[need.companyName, need.locationLabel].filter(Boolean).join(" · ")}
                    </span>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {retry && <HomeRetry label={retry("retry")} pendingLabel={retry("retrying")} testid="saved-search-notice-retry" />}
      <Link href={`${base}#${search ? "saved-searches" : "opportunities-controls"}`} className="inline-flex min-h-11 w-fit items-center text-sm text-brand-blue hover:underline">
        {t(search ? "savedSearches.title" : "discovery.filters.title")}
      </Link>
    </section>
  );
}

export default async function OpportunitiesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const viewerId = await requireRoleOrRedirect(locale, "worker");

  const t = await getTranslations("opportunities");
  if (sp.savedSearch !== undefined || sp.savedSearchNotice !== undefined) {
    return <SavedSearchNoticeResults locale={locale} viewerId={viewerId} searchId={sp.savedSearch} noticeId={sp.savedSearchNotice} t={t} />;
  }
  const tlm = await getTranslations("labourMarket");
  if (sp.interestNotice !== undefined) {
    const tNotice = await getTranslations("auth.notifications.types");
    const unavailable = await getTranslations("scouting.ack");
    const signal = isUuid(sp.interestNotice) && (sp.request === undefined || isUuid(sp.request))
      ? await loadWorkerInterestNotice(viewerId, sp.interestNotice.toLowerCase(), sp.request?.toLowerCase())
      : { kind: "missing" as const };
    const workLabels = buildWorkTypeLabelMap(locale);
    return (
      <section id="worker-interest-notice" className="mx-auto flex w-full max-w-content scroll-mt-20 flex-col gap-4" data-testid="worker-interest-notice">
        <PageTitle>{tNotice("event_demand_interest_reviewed")}</PageTitle>
        {signal.kind === "ok" ? (
          <InterestRecords
            locale={locale}
            rows={[signal.row]}
            t={t}
            roleLabel={(slug) => (slug && workLabels[slug]) || t("fieldRoleUnknown")}
            countryLabel={(country) => country && tlm.has(`countryNames.${country}`)
              ? tlm(`countryNames.${country}`)
              : (country ?? "")}
            openInitially
          />
        ) : (
          <div className="flex flex-col items-start gap-2">
            <p role="status" className="text-sm text-text-secondary">{unavailable("notAvailable")}</p>
            <Link href={`/${locale}/dashboard/opportunities?view=all#worker-my-interests`} className="inline-flex min-h-11 items-center text-sm text-brand-blue hover:underline" data-testid="worker-interest-recovery">
              {t("myInterest.title")} →
            </Link>
          </div>
        )}
      </section>
    );
  }
  if (sp.view === "new-matches") {
    const [result, tNotice, tRec, tHome] = await Promise.all([
      loadUnseenMarketplaceMatches(),
      getTranslations("auth.notifications.types"),
      getTranslations("opportunities.recommendations"),
      getTranslations("homeRegions"),
    ]);
    const workLabels = buildWorkTypeLabelMap(locale);
    return (
      <section id="unseen-job-matches" className="mx-auto flex w-full max-w-content scroll-mt-20 flex-col gap-4" data-testid="unseen-job-matches">
        <PageTitle>{tNotice("new_job_matches")}</PageTitle>
        {result.kind !== "ready" ? (
          <p role="status" className="text-sm text-text-secondary">{tHome("availability.totalTitle")}</p>
        ) : result.matches.length === 0 ? (
          <p role="status" className="font-mono text-sm tabular-nums text-text-secondary">0</p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {result.matches.map((match) => (
                <li key={match.requestId} data-testid={`unseen-job-${match.requestId}`}>
                  <Link
                    href={`/${locale}/dashboard/opportunities?view=all#opp-${match.requestId}`}
                    className="card-border flex flex-col gap-1 p-3 hover:border-brand-blue"
                  >
                    <span className="text-sm font-semibold text-text-primary">
                      {(match.roleSlug && workLabels[match.roleSlug]) || t("fieldRoleUnknown")}
                    </span>
                    {(match.companyName || match.locationLabel) && <span className="text-sm text-text-secondary">
                      {[match.companyName, match.locationLabel].filter(Boolean).join(" · ")}
                    </span>}
                    <span className="text-xs text-text-muted">
                      {tRec("basisCompact", {
                        matched: match.basis.matchedTotal,
                        total: match.basis.needTotal,
                        confirmed: match.basis.matchedConfirmed,
                      })}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <OpportunitiesShownMarker surface="opportunities_board" requestIds={result.matches.map((match) => match.requestId)} />
          </>
        )}
      </section>
    );
  }
  if (sp.weeklyJournal !== undefined || sp.view === "weekly") {
    return <WeeklyDigestNotice recipientProfileId={viewerId} locale={locale} journalEntityId={sp.weeklyJournal} />;
  }
  const tSkill = await getTranslations("skillNames");
  const tsd = await getTranslations("structuredDemand");
  // Discovery params parsed BEFORE the load so an active profession/country
  // chip narrows what the external-supply retrieval FETCHES (closed-set
  // values), not merely what the page hides afterwards.
  const { filters, sort, view } = parseDiscoveryParams(sp);
  // DEM-8 — the worker's own standing questions. Read alongside the board so
  // the matches are counted against the SAME cards the worker sees, under
  // their own authorization. Unavailable (owner-gated migration unapplied, or
  // a failed read) renders no controls at all.
  // THE PERSONAL FIRST VIEW (owner addendum 2026-10-09): the pristine page
  // and the free discovery set render "Your opportunities" only. The full
  // board (filters, sort, ?view=all) is unchanged - so the reads only it
  // uses are skipped here and taken lazily if the page falls back to it.
  const personalCandidate =
    view !== "all" &&
    activeFilterEntries(filters).length === 0 &&
    sort === "relevance";
  const savedSearches = await getMySavedSearches();
  // Board + salary benchmark + weekly digest + world view + the person's
  // own work-seeking intent are independent reads — one combined await so
  // TTFB pays the slowest of them, not their sum.
  const [result, salaryIntelEarly, weeklyEarly, partnerSupply, discoverability, tVisibility] = await Promise.all([
    loadWorkerOpportunityBoard("opportunities_board", {
      externalDiscovery: {
        professionSlug: filters.profession,
        country: filters.country,
      },
    }),
    personalCandidate ? Promise.resolve(null) : getWorkerSalaryIntelligence(),
    personalCandidate ? Promise.resolve(null) : getWeeklyPersonalIntelligence(),
    // The world read that fed this page's map viewport is GONE WITH THE
    // VIEWPORT (owner decision 2026-09-27, explained at the render site
    // below). `loadWorldView` itself is untouched and still serves
    // /dashboard/market-map; this page simply no longer pays for a read whose
    // only consumer was a map it must not draw yet.
    // The five-state work-seeking intent the person declared under
    // /dashboard/privacy (`first_party_supply_declarations`) — the SAME
    // reader that page uses, so the board shows what the person said about
    // themselves beside what the board says about their readiness. Any
    // non-ok state (not declared / withdrawn / unreadable) → no chip: the
    // board never says "not looking" on the person's behalf.
    getMyPartnerSupplyState().catch(() => null),
    // "Matomas darbdaviams" — the profile-discoverability consent, the SAME
    // reader the privacy screen uses. A throw is `null` → unknown (SEP-7),
    // never "off": the board does not tell a person they are hidden because
    // a read failed.
    getMyDiscoverabilityState().catch(() => null),
    getTranslations("privacyConsent.employerVisibility"),
  ]);
  const employerVisibility = employerVisibilityOf(discoverability);
  const declaredIntent: WorkerIntentState | null = (() => {
    if (!partnerSupply || partnerSupply.kind !== "ok") return null;
    const d = partnerSupply.declaration;
    if (!d || d.withdrawnAt || !d.intentState) return null;
    return (WORKER_INTENT_STATES as readonly string[]).includes(d.intentState)
      ? (d.intentState as WorkerIntentState)
      : null;
  })();

  // DEM-8 — each saved question read against the cards this worker's own
  // board read returned. `applyDiscoveryFilters` is the board's own matcher,
  // so what the strip counts and what the search opens cannot disagree.
  const savedSearchReadings =
    savedSearches.available && result.kind === "ready"
      ? readSavedSearches(savedSearches.searches, result.opportunities)
      : [];
  // Fire-and-forget: the board is the answer; the durable notification is a
  // convenience on top of it and must never delay or fail this render.
  if (savedSearchReadings.length > 0) {
    void notifySavedSearchMatches(
      savedSearchReadings,
      new Date().toISOString().slice(0, 10),
    );
  }

  // ── Compressed first view (owner rule 2026-08-29): 3 best by default,
  //    never more than 5 items before the person asks for more. Pure
  //    presentation compression over the ALREADY-ranked universe — the
  //    loader, the RPC limit, the filters and the external retrieval are
  //    untouched, and every withheld card is one ?view=all click away.
  const active = activeFilterEntries(filters);
  const filtered =
    result.kind === "ready" && result.capabilities.boardAvailable
      ? sortDiscoveryCards(
          applyDiscoveryFilters(result.opportunities, filters),
          sort,
        )
      : [];
  const initialView = selectInitialBoardView(filtered, {
    sort,
    activeFilterCount: active.length,
    view,
  });
  // External ads share the SAME 5-item first-view budget: whatever the
  // internal top slots leave over. In any refined view (filter, sort,
  // ?view=all) the bands hold everything that was loaded, as before.
  const boardRefined = view === "all" || active.length > 0 || sort !== "relevance";
  const externalInitialCount = boardRefined
    ? null
    : Math.max(INITIAL_VIEW_MAX_COUNT - initialView.visible.length, 2);
  const externalCards =
    result.kind === "ready" ? result.externalVacancies.cards : [];
  // The SAME rule the supply line states its count with — so the bands
  // render exactly the rows the line says are shown.
  const externalView = selectExternalFirstView(externalCards, externalInitialCount);
  const skillLabel = (slug: string) => (tSkill.has(slug) ? tSkill(slug) : slug);
  // A language code named in the reader's own locale ("sv" → "švedų"), the
  // same way the criteria summary names one; the code itself when the
  // runtime cannot (never a guess).
  const languageName = (code: string): string => {
    try {
      return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
    } catch {
      return code;
    }
  };

  // ── Market context (Contextual Intelligence UI v1): the worker's OWN
  //    deterministic salary-vs-benchmark trust card plus the four honest
  //    unavailable placeholders (demand / supply / skill gap / market
  //    trend). Every card degrades honestly — the unavailable ones say WHY,
  //    what is required, which sources are off and what activation changes.
  //    Nothing here fabricates a number (§18).
  if (personalCandidate && result.kind === "ready" && result.capabilities.boardAvailable) {
    const personalItems = selectPersonalOpportunities(
      result.opportunities,
      externalCards,
      view === "discover" ? FREE_DISCOVERY_SET : FIRST_VIEW_COUNT,
    );
    const discoverySize =
      view === "discover"
        ? personalItems.length
        : selectPersonalOpportunities(result.opportunities, externalCards, FREE_DISCOVERY_SET).length;
    const personalWorkLabels = buildWorkTypeLabelMap(locale);
    const tProfessionPersonal = await getTranslations("professions");
    return (
      <>
        <TelemetryView
          event={FUNNEL_EVENTS.marketplaceOrOpportunitiesViewed}
          metadata={{
            surface: "opportunities",
            role_context: "worker",
            candidate_count: result.opportunities.length,
          }}
        />
        {result.readiness.hasWorkType && result.readiness.hasSkills ? (
          <TelemetryView event={FUNNEL_EVENTS.profileMatchable} metadata={{ surface: "opportunities", role_context: "worker" }} />
        ) : null}
        {result.opportunities.length > 0 || result.externalVacancies.cards.length > 0 ? (
          <TelemetryView
            event={FUNNEL_EVENTS.realOpportunitiesLoaded}
            metadata={{ surface: "opportunities", role_context: "worker", success: true }}
          />
        ) : null}
        <PersonalOpportunities
          items={personalItems}
          mode={view === "discover" ? "discover" : "top"}
          locale={locale}
          roleLabel={(slug) => (slug && personalWorkLabels[slug]) || t("fieldRoleUnknown")}
          professionLabel={(slug) => (slug && tProfessionPersonal.has(slug as never) ? tProfessionPersonal(slug as never) : null)}
          countryLabel={(code) => (code && tlm.has(`countryNames.${code}`) ? tlm(`countryNames.${code}`) : (code ?? ""))}
          discoverySet={FREE_DISCOVERY_SET}
          canShowMore={discoverySize > personalItems.length}
        />
      </>
    );
  }
  // Fallback to the full board: the reads the personal view skipped.
  const salaryIntel = salaryIntelEarly ?? (await getWorkerSalaryIntelligence());
  const weekly = weeklyEarly ?? (await getWeeklyPersonalIntelligence());
  const tIntel = await getTranslations("intelligence");
  // Root translator — provenance/attribution codes are FULL key paths
  // (vacancySources.*), stored as codes on the record, resolved only here.
  const tRoot = await getTranslations();
  const marketContextCards = buildOpportunityInsightRow(
    salaryIntel.kind === "ok"
      ? {
          benchmark: salaryIntel.benchmark,
          comparison: salaryIntel.comparison,
        }
      : null,
    Date.now(),
  );

  const workLabels = buildWorkTypeLabelMap(locale);
  const profileHref = `/${locale}/dashboard/profile`;
  const workCardHref = `${profileHref}#work-card-editor-section`;
  const boardHref = `/${locale}/dashboard/opportunities`;
  const statusLabel = (s: OpportunityStatus) => t(`status.${s}`);
  const gapLabel = (g: OpportunityGap) => t(`gap.${g}`);
  // role_text is a work-type slug → localized label; country is ISO-2 → name;
  // start_period is the urgency enum → localized timing label. All from closed
  // sets the RPC exposes — never free text.
  const roleLabel = (slug: string | null) =>
    (slug && workLabels[slug]) || t("fieldRoleUnknown");
  const countryLabel = (code: string | null) =>
    code && tlm.has(`countryNames.${code}`) ? tlm(`countryNames.${code}`) : (code ?? "—");
  const startLabel = (val: string | null) =>
    val && t.has(`urgency.${val}`) ? t(`urgency.${val}`) : (val ?? "—");
  const accommodationLabel = (val: string | null) =>
    val ? (t.has(`accommodation.${val}`) ? t(`accommodation.${val}`) : val) : "—";
  const transportLabel = (val: string | null) =>
    val ? (t.has(`transport.${val}`) ? t(`transport.${val}`) : val) : "—";
  // Translator closures for the structured-detail components (P2-PR2): `ts`
  // covers opportunities.structured.*, `sd` the existing structuredDemand
  // option catalog — enum labels are reused, never duplicated.
  const ts = (key: string, values?: Record<string, string | number>) =>
    t(`structured.${key}` as never, values as never) as string;
  const sd = (key: string, values?: Record<string, string | number>) =>
    tsd(key as never, values as never) as string;
  // WHY a row sits in its band — the engine's own codes in words. An
  // existing sentence is reused where one exists (`fitWhy.*` for the
  // engine's gap / missing-data codes, `gap.*` for the profile layer); a
  // code with no copy is dropped rather than shown raw.
  const whyText = (code: string): string | null =>
    t.has(`fitWhy.${code}`)
      ? (t(`fitWhy.${code}` as never) as string)
      : t.has(`gap.${code}`)
        ? (t(`gap.${code}` as never) as string)
        : null;

  // ── Discovery filters + sort (PR 4) — URL params over authorized rows.
  //    (Parsed above, before the board load.) ────────────────────────────
  const criterionLabel = (c: string) =>
    t.has(`discovery.criterion.${c}`) ? t(`discovery.criterion.${c}` as never) : c;
  const tierLabels = {
    blockingTitle: t("discovery.tiers.blocking"),
    strengthsTitle: t("discovery.tiers.strengths"),
    negotiablesTitle: t("discovery.tiers.negotiables"),
    missingTitle: t("discovery.tiers.missing"),
    criterionLabel,
    missingLabel: (side: "worker" | "demand", label: string) =>
      side === "worker"
        ? t("discovery.missing.worker", { criterion: label })
        : t("discovery.missing.demand", { criterion: label }),
  };
  const href = (
    patch: Partial<Record<keyof DiscoveryFilterState, string | null>> & {
      sort?: DiscoverySort;
    },
  ) => `${boardHref}${buildDiscoveryQuery(filters, sort, patch, view)}`;
  // Clearing filters keeps the person on the board they chose: the whole
  // market stays the whole market, the default view stays the default view.
  const resetHref = view === "all" ? `${boardHref}?view=all` : boardHref;
  const chipClass = (isActive: boolean) =>
    `inline-flex min-h-11 items-center rounded-md border px-2.5 text-support transition-colors ${
      isActive
        ? "border-brand-blue bg-brand-blue/10 text-text-primary"
        : "border-ink-500 text-text-secondary hover:border-brand-blue hover:text-text-primary"
    }`;
  // The opportunity-type heading lives with its values in the need form's
  // catalogue (structuredDemand), present in every locale; the discovery
  // namespace never had that key, so reading it there printed a raw key.
  const filterDimLabel = (dim: keyof DiscoveryFilterState): string =>
    dim === "opportunityType"
      ? sd("opportunityTypeLabel")
      : t(`discovery.filters.${dim}` as never);
  const filterValueLabel = (dim: keyof DiscoveryFilterState, value: string): string => {
    switch (dim) {
      case "profession":
        return roleLabel(value);
      case "country":
        return countryLabel(value);
      case "start":
        return startLabel(value);
      case "accommodation":
        return accommodationLabel(value);
      case "transport":
        return transportLabel(value);
      case "tool":
        return skillLabel(value);
      case "opportunityType":
        // The same catalogue the row badge uses (structuredDemand.opportunityType).
        return sd(`opportunityType.${value}` as never);
    }
  };

  // ── P2-PR5: saved bookmarks (#723-compat) / recently viewed / compare ─────
  const scanLine = (need: OpportunityNeed) =>
    `${
      need.locationLabel
        ? `${need.locationLabel} · ${countryLabel(need.country)}`
        : countryLabel(need.country)
    } · ${startLabel(need.startPeriod)}`;
  // "I want this job" on a public ad (2026-09-17) — every sentence states
  // what the action does and does not do; the ineligibility reasons are
  // stable codes → words, never a raw code on screen. ONE bag for every
  // surface that mounts the control (board, public job page, Context Panel).
  const vacancyInterestLabels = await resolveVacancyInterestLabels();
  const savedLabels = {
    save: t("saved.save"),
    saved: t("saved.saved"),
    unsave: t("saved.unsave"),
    error: t("saved.error"),
  };
  const recentLabels = {
    title: t("recent.title"),
    deviceOnly: t("recent.deviceOnly"),
    clear: t("recent.clear"),
  };
  const compareLabels = {
    selectedLabel: t("compare.selectedLabel"),
    open: t("compare.open"),
    close: t("compare.close"),
    clear: t("compare.clear"),
    title: t("compare.title"),
  };
  const compareFactLabels = Object.fromEntries(
    COMPARE_FACT_KEYS.map((k) => [k, t(`compare.fact.${k}` as never) as string]),
  ) as Record<CompareFactKey, string>;
  const compareNotStated = t("compare.notStated");
  // One compare column per card — ONLY whitelisted facts, every value the
  // stated (already-localized) fact or the honest "not stated". Reuses the
  // card's own rendering rules (payText, enum catalogs) — never a second
  // formatting truth.
  const buildCompareEntry = (
    need: OpportunityNeed,
    structured: StructuredDemandPublic | null,
  ): CompareEntry => ({
    id: need.id,
    title: roleLabel(need.roleText),
    facts: completeCompareFacts(
      {
        pay: payText(structured?.compensation, ts, sd),
        hours:
          structured?.time?.hours_per_week != null
            ? ts("chipHours", { hours: structured.time.hours_per_week })
            : null,
        start:
          structured?.time?.start_earliest && structured?.time?.start_latest
            ? ts("chipStartWindow", {
                from: formatPublicIsoDate(structured.time.start_earliest, locale),
                to: formatPublicIsoDate(structured.time.start_latest, locale),
              })
            : structured?.time?.start_earliest
              ? ts("chipStartFrom", {
                  from: formatPublicIsoDate(structured.time.start_earliest, locale),
                })
              : need.startPeriod
                ? startLabel(need.startPeriod)
                : null,
        engagement: structured?.engagement_form
          ? sd(`engagementForm.${structured.engagement_form}`)
          : null,
        accommodation: structured?.accommodation?.state
          ? sd(`accommodationState.${structured.accommodation.state}`)
          : accommodationLabel(need.accommodation ?? null),
        transport: structured?.transport?.daily
          ? sd(`transportLevel.${structured.transport.daily}`)
          : transportLabel(need.transport ?? null),
        tools:
          need.requiredTools && need.requiredTools.length > 0
            ? need.requiredTools.map(skillLabel).join(", ")
            : null,
        languages:
          structured?.requirements?.languages &&
          structured.requirements.languages.length > 0
            ? structured.requirements.languages
                .map((l) => `${publicLanguageName(l.lang)} ${l.level}`)
                .join(", ")
            : null,
        location: need.locationLabel
          ? `${need.locationLabel} · ${countryLabel(need.country)}`
          : countryLabel(need.country),
        company: need.companyName,
      },
      compareNotStated,
    ),
  });

  // ── "Mano susidomėjimai" (extension A): the worker's own interest signals
  //    as precomputed display rows (RSC-serializable — no functions cross the
  //    client boundary). Live board facts win; a closed demand keeps its row
  //    with the honest "no longer active" label from the click-time snapshot.
  const dateFmt = createUtcFormatter(locale, { dateStyle: "medium" });

  // ── THE ROWS — platform needs (the compressed first view) and public ads
  //    (the same first-view budget), each banded by the ONE engine's verdict.
  //    Order inside a band: platform rows in comparator order, then public
  //    rows in comparator order — nothing is re-ranked here. ────────────────
  const rows: WorldRow[] = [
    ...initialView.visible.map((card, rankIndex): WorldRow => {
      const fit = deriveFitBand(card.match);
      return {
        kind: "platform",
        key: `p:${card.need.id}`,
        band: fit.band,
        card,
        rankIndex,
        gapCodes: fit.why.gapCodes,
        missingDataCodes: fit.why.missingDataCodes,
        profileGapCodes: card.fit.gaps,
      };
    }),
    ...externalView.shown.map((card): WorldRow => {
      const fit = deriveFitBand(card.match);
      return {
        kind: "external",
        key: `x:${card.key}`,
        band: fit.band,
        card,
        gapCodes: fit.why.gapCodes,
        missingDataCodes: fit.why.missingDataCodes,
      };
    }),
  ];

  // PER-13 ON THE OPPORTUNITY CONTEXT (Step B). The requirement ledger was
  // built for three contexts and mounted for one: a person could see what a
  // PROJECT still needed from them, but not what an OPPORTUNITY would — the
  // exact moment the answer matters most, because it is the moment they decide
  // whether to raise their hand. No new derivation: this is the loader's
  // `opportunity` branch, which has existed all along with no caller, bounded
  // to the first rows and request-cached. A ledger that does not answer is
  // absent, and the card renders as it did before — never an empty
  // requirement list, which would read as "nothing is required of you".
  const ledgerLabels = await buildRequirementLedgerLabels();
  const opportunityLedgers = await loadOwnOpportunityLedgers(
    rows.filter((r) => r.kind === "platform").map((r) => r.card.need.id),
  ).catch(() => new Map());
  const world = deriveWorldReading({
    subject: result.kind === "ready" ? "ready" : "unreadable",
    rows,
  });
  const platformCounts = retrievalCounts(
    result.kind === "ready" ? result.opportunities.length : 0,
    initialView.visible.length,
  );
  const externalCounts = retrievalCounts(externalCards.length, externalView.shown.length);
  const filteredOut =
    result.kind === "ready" && result.capabilities.boardAvailable
      ? result.opportunities.length - filtered.length
      : 0;

  /*
   * §7 — TWO DIFFERENT KINDS OF SENTENCE WERE JOINED INTO ONE STRIP, and that
   * strip was the second thing on the page:
   *
   *   "platformos užklausos: rodoma 0 iš 0 · vieši skelbimai: rodoma 3 iš
   *    111187 · 12 atidėta pagal jūsų filtrus"
   *
   * The first two are RETRIEVAL TELEMETRY. They name internal sources
   * ("platformos užklausos", "vieši skelbimai") and report how a pipeline
   * performed — the owner's "sistemos debug puslapis" in one line. They answer
   * none of the five questions this surface owes a person (what do you know
   * about me · what did you find · where is it · why am I seeing it · what can
   * I do now), so they move into the existing "Kaip veikia atitikimas"
   * disclosure, beside the calculation version and the trust note, where
   * somebody who wants provenance will look for it. NOTHING IS DELETED and no
   * new copy was written: the same strings, one tap away.
   *
   * The others are NOT telemetry, and burying them would be a lie by omission.
   * They are the honest answer to "why am I seeing so little", so they stay in
   * the first layer:
   *   · `countsPlatformUnavailable` — a capability is not switched on;
   *   · `countsExternalUnreadable`  — a READ FAILED. SEP-7: FAILED ≠ ZERO, and
   *     rendering a failed read as an empty result is a defect class this repo
   *     has already had to sweep;
   *   · `countsFiltered`            — THE PERSON'S OWN filters hid results.
   *     "Filtered out" is not "empty" (#1710); without this line the board
   *     looks bare and the reason is invisible.
   */
  /**
   * A source is degraded when a capability is off OR a read failed. The person
   * is told the CONSEQUENCE — "this list may be incomplete" — in one sentence,
   * not which internal source did what. `platformos užklausos: dar neįjungta`
   * named an implementation at somebody looking for work; it says nothing about
   * what that means for them. The precise per-source strings are not lost: they
   * are in the provenance disclosure, which is where "which source, and what
   * exactly happened" is a reasonable question.
   */
  const sourcesDegraded =
    result.kind === "ready" &&
    (!result.capabilities.boardAvailable || !result.externalVacancies.available);

  const statusParts: string[] =
    result.kind === "ready"
      ? [
          ...(sourcesDegraded ? [t("world.sourcesIncomplete")] : []),
          ...(filteredOut > 0 ? [t("world.countsFiltered", { count: filteredOut })] : []),
        ]
      : [];

  /**
   * PROVENANCE, NOT THE HEADLINE — and the reason it must not be the headline is
   * stronger than tidiness. `retrieved` here is the size of the BOUNDED
   * CANDIDATE POOL the engine fetched (`PROFILE_POOL_LIMIT` = 30 externally,
   * the board read internally), not a count of the market. So "rodoma 3 iš 20"
   * reads to a person as "there are 20 jobs" when the canonical active
   * population on 2026-09-27 is 53 392 (`MARKET_FACTS_PREDICATE`:
   * `is_active AND (expires_at IS NULL OR expires_at > now())`). It is a
   * pipeline measurement wearing the clothes of a market fact.
   *
   * Which is also why the per-source degradation strings live down here now:
   * they name implementations, and the header carries the consequence instead.
   */
  const retrievalParts: string[] =
    result.kind === "ready"
      ? [
          result.capabilities.boardAvailable
            ? t("world.countsPlatform", {
                shown: platformCounts.shown,
                retrieved: platformCounts.retrieved,
              })
            : t("world.countsPlatformUnavailable"),
          result.externalVacancies.available
            ? t("world.countsExternal", {
                shown: externalCounts.shown,
                retrieved: externalCounts.retrieved,
              })
            : t("world.countsExternalUnreadable"),
        ]
      : [];

  const bandTitle = (band: FitBand) => t(BAND_TITLE_KEY[band] as never) as string;
  const bandChip = (band: FitBand) => t(BAND_CHIP_KEY[band] as never) as string;

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      {/* `candidate_count` = how many fitting opportunities this view showed
          (0 when the board is not available or empty). A board with fits is
          the worker's first SYSTEM result; an empty one is not value — the
          admin TTFV section reads exactly this number. */}
      <TelemetryView
        event={FUNNEL_EVENTS.marketplaceOrOpportunitiesViewed}
        metadata={{
          surface: "opportunities",
          role_context: "worker",
          candidate_count:
            result.kind === "ready" && result.capabilities.boardAvailable ? result.opportunities.length : 0,
        }}
      />
      {/* Funnel truth (2026-09-17): the board's own gate read TRUE for this
          person on this render, and real rows (platform demand or public ad)
          were loaded. Bounded scalars only; no ids, no counts beyond the
          candidate_count above. */}
      {result.kind === "ready" && result.readiness.hasWorkType && result.readiness.hasSkills ? (
        <TelemetryView
          event={FUNNEL_EVENTS.profileMatchable}
          metadata={{ surface: "opportunities", role_context: "worker" }}
        />
      ) : null}
      {result.kind === "ready" &&
      (result.opportunities.length > 0 || result.externalVacancies.cards.length > 0) ? (
        <TelemetryView
          event={FUNNEL_EVENTS.realOpportunitiesLoaded}
          metadata={{ surface: "opportunities", role_context: "worker", success: true }}
        />
      ) : null}
      <header className="flex flex-col gap-2">
        <PageTitle>{t("world.title")}</PageTitle>
        {result.kind === "ready" ? (
          <>
            {/* WHY YOU MAY BE SEEING LESS — and nothing else (§7). A capability
                that is off, a read that FAILED, or the person's own filters
                holding rows back. Rendered only when there is something to say,
                so a healthy board carries no strip at all instead of a line of
                zeroes. The retrieval numbers moved into "Kaip veikia
                atitikimas"; see `statusParts` for the full reasoning. */}
            {statusParts.length > 0 ? (
              <p
                className="font-mono text-meta uppercase tracking-label text-text-muted"
                data-testid="opportunities-counts"
              >
                {statusParts.map((part, i) => (
                  <span key={part}>
                    {i > 0 ? " · " : ""}
                    {/* The rows a filter holds back open by taking it off. */}
                    {filteredOut > 0 && i === statusParts.length - 1 ? (
                      <Link
                        href={resetHref}
                        className="inline-flex min-h-11 items-center underline-offset-4 hover:text-brand-blue hover:underline"
                        data-testid="opportunities-counts-filtered"
                      >
                        {part}
                      </Link>
                    ) : (
                      part
                    )}
                  </span>
                ))}
              </p>
            ) : null}
          </>
        ) : null}
      </header>

      {/* THE MAP VIEWPORT IS WITHHELD HERE — owner decision 2026-09-27.
          NOTHING WAS DELETED: `WorldDiscovery`, `loadWorldView`, the world
          model and `/dashboard/market-map` are all untouched, and the door to
          the full map stays in this page's header. Only the viewport that was
          rendered ON THIS PAGE is gone.

          WHY, measured rather than argued. The map opened on
          `DEFAULT_WORLD_BOUNDS` / `DEFAULT_WORLD_ZOOM`, whose center is
          `EUROPE_CENTER = [52.2, 6.0]`. That coordinate lies INSIDE THE
          NETHERLANDS (the NL centroid is 52.13, 5.29; Germany's is 51.16,
          10.45). So a person who told us they are in Germany opened this page,
          read "vieta — Vokietija" in the list, and saw the map name the
          Netherlands — which they reasonably read as "my opportunities are in
          NL".

          NL was neither. It was not their location, and it was not where the
          opportunities are: on 2026-09-27 all 111 187 rows of
          `public_vacancies` are `country = 'SE'`, and ZERO of them carry
          lat/lng, so the demand layer had no mappable opportunity geography to
          draw at all. The map was showing a hardcoded default and nothing else,
          and a default that names a country is a claim about work geography
          (SEP-1: FACT ≠ DERIVED — a viewport constant is neither).

          Withheld rather than "fixed" to a different center, because centering
          honestly requires geography the imported data does not yet have. The
          §18 reality principle says a surface shows its true current state or
          does not ship; there is no honest map here yet.

          RESTORE IT when the demand layer can answer "where are these
          opportunities" from real coordinates — then this section comes back
          as it was, with a center derived from data or from the person's own
          `current_location_country`, never from a constant. */}

      <div id="opportunities-results" className="scroll-mt-4" />

      {world.kind === "could_not_read_subject" || result.kind !== "ready" ? (
        /* READER FAILURE — no worker row, nothing to compare against. Said
           as such, never rendered as an empty band. */
        <section
          className="rounded-lg border border-dashed border-ink-500 px-4 py-6"
          data-testid="opportunities-no-worker"
        >
          <p className="text-support text-text-secondary">{t("noWorkerBody")}</p>
          <Link
            href={profileHref}
            className="mt-3 inline-flex min-h-11 items-center rounded-md bg-brand-blue px-4 text-support font-semibold text-text-on-brand hover:bg-brand-blue/80"
          >
            {t("ctaProfile")} →
          </Link>
        </section>
      ) : (
        <>
          {/* WHAT BLOCKS MATCHING, if anything -- one reason, one action.
              These two are the only profile states that stop the engine from
              producing a match at all, so they stay above the bands. */}
          {/* No work type: `hasWorkType` is satisfied by a DECLARED profession
              or one their recorded work evidences, so this prompt appears only
              for someone we genuinely cannot read. Dismissible — it invites,
              it never blocks. */}
          {result.kind === "ready" && !result.readiness.hasWorkType ? (
            <ProfessionRecoveryPrompt
              labels={{
                title: t("noWorkType.title"),
                body: t("noWorkType.body"),
                cta: t("noWorkType.cta"),
                dismiss: t("noWorkType.dismiss"),
              }}
            />
          ) : null}

          {/* No-evidence improvement state (PR5): skill matching needs skill
              evidence. Honest guidance to the Work Journal — never a fake fit.
              Two different silences, opposite next steps: somebody who has
              never recorded work needs to start; somebody whose journal is
              already full needs to CONFIRM what it describes. */}
          {!result.readiness.hasSkills ? (
            <section
              className="flex flex-col items-start gap-2 rounded-md border border-state-amber/40 bg-state-amber/10 px-4 py-3"
              data-testid="opportunities-no-skills"
            >
              <p className="text-support font-semibold text-text-primary">
                {result.readiness.hasRecordedWork
                  ? t("noSkills.confirmTitle")
                  : t("noSkills.title")}
              </p>
              <p className="text-basis leading-relaxed text-text-secondary">
                {result.readiness.hasRecordedWork
                  ? t("noSkills.confirmBody")
                  : t("noSkills.body")}
              </p>
              <Link
                href={`/${locale}/dashboard/journal`}
                className="inline-flex min-h-11 items-center rounded-md bg-brand-blue px-3 text-support font-semibold text-text-on-brand hover:bg-brand-blue/80"
                data-testid="opportunities-no-skills-cta"
              >
                {result.readiness.hasRecordedWork
                  ? t("noSkills.confirmCta")
                  : t("noSkills.cta")}{" "}
                →
              </Link>
            </section>
          ) : null}

          {/* Platform demand not enabled yet — a stated fact, kept apart from
              "no rows". Public ads read from their own store and still render
              below, so this is a line, not the whole page. */}
          {!result.capabilities.boardAvailable ? (
            <section
              className="rounded-lg border border-dashed border-ink-500 px-4 py-4"
              data-testid="opportunities-pending"
            >
              <h2 className="font-display text-card-title font-semibold text-text-primary">
                {t("needsAccessTitle")}
              </h2>
              <p className="mt-1 text-basis leading-relaxed text-text-secondary">
                {t("needsAccessBody")}
              </p>
              <Link
                href={profileHref}
                data-testid="opportunities-pending-cta"
                className={`mt-3 ${buttonLinkClassName("secondary", "sm")}`}
              >
                {t("approvedEmptyCta")} →
              </Link>
            </section>
          ) : null}

          {/* The public-supply source could not be read — UNKNOWN, not zero. */}
          {!result.externalVacancies.available ? (
            <p
              className="rounded-md border border-ink-500 bg-ink-900/40 p-3 text-basis leading-relaxed text-text-secondary"
              data-testid="opportunities-external-unreadable"
              role="status"
            >
              {t("world.externalCouldNotRead")}
            </p>
          ) : null}

          {(() => {
            // Facets over the FULL authorized universe — the chips must
            // offer every present value even while the first view shows
            // only the top of the ranking.
            const facets = collectDiscoveryFacets(
              result.opportunities.map((o) => o.need),
            );
            const visibleIds = new Set(
              initialView.visible.map((o) => o.need.id),
            );
            const expandedHref = `${boardHref}?view=all`;
            // Public ads carry a profession and a country too — a worker whose
            // supply is public ads only must still be able to edit those two
            // criteria. An ACTIVE value is always offered so it can be
            // switched off, even when the narrowed read no longer shows it.
            const withValues = (
              base: readonly string[],
              extra: readonly (string | null | undefined)[],
              current: string | null,
            ): string[] =>
              [
                ...new Set([
                  ...base,
                  ...extra.filter((v): v is string => !!v && v.trim() !== ""),
                  ...(current ? [current] : []),
                ]),
              ].sort();
            const facetGroups: ReadonlyArray<{
              dim: keyof DiscoveryFilterState;
              values: readonly string[];
            }> = [
              {
                dim: "profession",
                values: withValues(
                  facets.professions,
                  externalCards.map((c) => c.view.professionSlug),
                  filters.profession,
                ),
              },
              {
                dim: "country",
                values: withValues(
                  facets.countries,
                  externalCards.map((c) => (c.view.country ?? "").toUpperCase() || null),
                  filters.country,
                ),
              },
              // Internship / apprenticeship / employment … — the type the
              // employer stated on the need. The filter was already parsed
              // and applied from the URL but had no control and no heading,
              // so a student could narrow the board to internships only by
              // typing the address. The active value stays listed so it can
              // always be switched off.
              {
                dim: "opportunityType",
                values: withValues(facets.opportunityTypes, [], filters.opportunityType),
              },
              { dim: "start", values: facets.starts },
              { dim: "accommodation", values: facets.accommodations },
              { dim: "transport", values: facets.transports },
              { dim: "tool", values: facets.tools },
              // opportunityType is listed ONCE, above (#3334 and #3338 each added it,
              // so the type chips rendered twice with duplicate keys and testids).
            ];
            const showFilterControls =
              active.length > 0 || facetGroups.some((g) => g.values.length > 0);
            // Saved bookmarks joined against the LIVE rows (facts are never
            // copied into a save — a saved id with no live row is honestly
            // reported as "no longer open", never rendered from stale data).
            const liveIds = new Set(result.opportunities.map((o) => o.need.id));
            const savedLive = result.opportunities.filter((o) => o.saved);
            const savedStaleCount = result.savedRequestIds.filter(
              (id) => !liveIds.has(id),
            ).length;
            const strongEmptyChanges =
              world.kind === "bands" && world.strong.kind === "empty"
                ? [
                    ...(!result.readiness.hasWorkType ? [t("world.change.profession_missing")] : []),
                    ...world.strong.subjectMissing.map(
                      (code) => t(`world.change.${code}` as never) as string,
                    ),
                  ]
                : [];
            return (
              <OpportunityCompareProvider>
                {/* ── CONTROLS: FILTERS · SORT · MAP (owner order 2026-10-01).
                    Compact, ABOVE the results. The facet chips are the
                    person's own search criteria and are editable in place:
                    every chip is a real link, so a tap recomputes the list on
                    the server immediately. Nothing is pre-selected from the
                    profile — profile facts are not search filters; a filter
                    exists only when the person set it. */}
                <div
                  id="opportunities-controls"
                  className="flex scroll-mt-20 flex-wrap items-center gap-2"
                  data-testid="opportunities-controls"
                >
                  {showFilterControls ? (
                    <details
                      open={active.length > 0}
                      className="group order-1 open:order-last open:w-full"
                      data-testid="opportunities-filters"
                    >
                      <summary
                        className="inline-flex min-h-11 cursor-pointer select-none items-center gap-1.5 rounded-md border border-ink-500 px-3 text-support font-medium text-text-primary marker:content-none hover:border-brand-blue [&::-webkit-details-marker]:hidden"
                        data-testid="opportunities-filters-toggle"
                      >
                        {t("discovery.filters.title")}
                        {active.length > 0 ? (
                          <span className="rounded-full bg-brand-blue/20 px-1.5 text-meta text-text-primary">
                            {active.length}
                          </span>
                        ) : null}
                      </summary>
                      <div className="mt-2 flex flex-col gap-3 rounded-lg border border-ink-600 bg-ink-800/30 p-3">
                        {active.length > 0 ? (
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <Link
                              href={resetHref}
                              data-testid="opportunities-filters-reset"
                              className="inline-flex min-h-11 items-center text-support font-medium text-brand-blue hover:text-brand-champagne"
                            >
                              {t("discovery.filters.reset")}
                            </Link>
                          </div>
                        ) : null}
                        {facetGroups
                          .filter((g) => g.values.length > 0)
                          .map((g) => (
                            <div key={g.dim} className="flex flex-wrap items-center gap-1.5">
                              <span className="min-w-[7rem] font-mono text-meta uppercase tracking-label text-text-muted">
                                {filterDimLabel(g.dim)}
                              </span>
                              {g.values.map((v) => {
                                const isActive = filters[g.dim] === v;
                                return (
                                  <Link
                                    key={v}
                                    href={href({ [g.dim]: isActive ? null : v })}
                                    aria-pressed={isActive}
                                    className={chipClass(isActive)}
                                    data-testid={`opportunities-filter-${g.dim}`}
                                    data-active={isActive ? "true" : "false"}
                                  >
                                    {filterValueLabel(g.dim, v)}
                                  </Link>
                                );
                              })}
                            </div>
                          ))}
                      </div>
                    </details>
                  ) : null}
                  {showFilterControls ? (
                    /* Sort — relevance (shared §19 comparator) | newest. */
                    <div
                      className="order-2 inline-flex items-center gap-1"
                      role="group"
                      aria-label={t("discovery.sort.label")}
                      data-testid="opportunities-sort"
                    >
                      {(["relevance", "newest"] as const).map((s) => (
                        <Link
                          key={s}
                          href={href({ sort: s })}
                          aria-pressed={sort === s}
                          className={chipClass(sort === s)}
                          data-testid={`opportunities-sort-${s}`}
                        >
                          {t(`discovery.sort.${s}`)}
                        </Link>
                      ))}
                    </div>
                  ) : null}
                  {/* The full geographic Map — the worker's canonical door to
                      `/dashboard/market-map` (the embedded viewport stays
                      withheld, owner decision 2026-09-27). */}
                  <Link
                    href={`/${locale}/dashboard/market-map`}
                    data-testid="opportunities-map-full-link"
                    className="order-3 inline-flex min-h-11 items-center rounded-md border border-ink-500 px-3 text-support font-medium text-text-primary hover:border-brand-blue"
                  >
                    {t("marketMapLink")}
                  </Link>
                </div>

                {rows.length === 0 && active.length > 0 ? (
                  /* Empty state names WHICH active filters produced zero. */
                  <section
                    className="rounded-lg border border-dashed border-ink-500 px-4 py-6"
                    data-testid="opportunities-filtered-empty"
                  >
                    <h2 className="font-display text-card-title font-semibold text-text-primary">
                      {t("discovery.emptyFiltered.title")}
                    </h2>
                    <p className="mt-1 text-basis leading-relaxed text-text-secondary">
                      {t("discovery.emptyFiltered.body", {
                        filters: active
                          .map(
                            ([dim, v]) =>
                              `${filterDimLabel(dim)}: ${filterValueLabel(dim, v)}`,
                          )
                          .join(" · "),
                      })}
                    </p>
                    <Link
                      href={resetHref}
                      className={`mt-3 ${buttonLinkClassName("secondary", "sm")}`}
                      data-testid="opportunities-filtered-empty-reset"
                    >
                      {t("discovery.emptyFiltered.reset")}
                    </Link>
                  </section>
                ) : rows.length === 0 && result.capabilities.boardAvailable ? (
                  /* Honest empty (§18): the read worked, nothing was retrieved —
                     neither a platform need nor a public ad — and the ONE concrete
                     next step is named rather than implied. */
                  <section
                    className="rounded-lg border border-dashed border-ink-500 px-4 py-6"
                    data-testid="opportunities-empty"
                  >
                    <h2 className="font-display text-card-title font-semibold text-text-primary">
                      {t("approvedEmptyTitle")}
                    </h2>
                    <p className="mt-1 text-basis leading-relaxed text-text-secondary">
                      {t("approvedEmptyBody")}
                    </p>
                    <Link
                      href={profileHref}
                      data-testid="opportunities-empty-cta"
                      className={`mt-3 ${buttonLinkClassName("secondary", "sm")}`}
                    >
                      {t("approvedEmptyCta")} →
                    </Link>
                  </section>
                ) : null}

                <JobAlertReadiness locale={locale} />

                {savedSearches.available ? (
                  <SavedSearchesStrip
                    readings={savedSearchReadings}
                    currentFilters={filters}
                    canSaveCurrent={hasAnyCriteria(filters)}
                    boardPath={boardHref}
                  />
                ) : null}

                {/* Public supply line: retrieved vs shown, source, how old
                    the supply is, the door to the rest. Rows are in the
                    bands below — this states the count they come from. */}
                <ExternalVacanciesSection
                  cards={externalCards}
                  freshness={result.externalVacancies.freshness}
                  initialCount={externalInitialCount}
                  expansion={{
                    href: expandedHref,
                    label: t("discovery.initialView.showAllExternal"),
                  }}
                  labels={{
                    shownOfTotal: (shown, total) =>
                      t("external.shownOfTotal", { shown, total }),
                    sectionTitle: t("external.sectionTitle"),
                    // How old this supply is, in the worker's own words. The
                    // date is locale-formatted through the page's UTC-pinned
                    // formatter (W12); no infrastructure state is surfaced.
                    freshnessNotice: (freshness) => {
                      const date = dateFmt(freshness.lastRefreshedAt);
                      if (freshness.state === "unavailable")
                        return t("external.freshnessUnavailable");
                      if (!date || freshness.state === "unknown")
                        return t("external.freshnessUnknown");
                      return freshness.state === "stale"
                        ? t("external.freshnessStale", { date })
                        : t("external.freshnessDelayed", { date });
                    },
                  }}
                />

                {/* ── THE BANDS. Strongest first, UNKNOWN last; a band renders
                    only when it has rows — except STRONG, which says honestly
                    when it is empty and what would change it. Rendering IS the
                    read event: the shown marker reports `initialView.visible`,
                    never everything the RPC returned. */}
                {world.kind === "bands" && rows.length > 0 ? (
                  <div
                    className="flex flex-col gap-6"
                    data-testid="opportunities-list"
                    data-discovery-only={world.discoveryOnly ? "true" : undefined}
                  >
                    <HashScrollOnLoad />
                    <OpportunitiesShownMarker
                      surface="opportunities_board"
                      requestIds={initialView.visible.map((o) => o.need.id)}
                    />
                    {world.strong.kind === "empty" ? (
                      <OpportunityBandSection
                        band="strong"
                        title={bandTitle("strong")}
                        count={0}
                        emptyReading={
                          <div className="flex flex-col gap-1">
                            <p className="text-support font-medium text-text-primary">
                              {t("world.strongEmpty")}
                            </p>
                            {strongEmptyChanges.length > 0 ? (
                              <p className="text-basis text-text-secondary" data-testid="opportunities-strong-empty-change">
                                {t("world.strongEmptyChange", {
                                  items: strongEmptyChanges.join(" · "),
                                })}
                              </p>
                            ) : null}
                          </div>
                        }
                      />
                    ) : null}
                    {world.sections.map((section) => (
                      <OpportunityBandSection
                        key={section.band}
                        band={section.band}
                        title={bandTitle(section.band)}
                        count={section.rows.length}
                      >
                        {/* ONE COLUMN WAS THE WHOLE DEFECT of the old board on
                            desktop; below xl a phone has no spare width to
                            give, from 1280px the rows use the width they have.
                            DOM order is the comparator's order. */}
                        <ul className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
                          {section.rows.map((row) =>
                            row.kind === "external" ? (
                              <ExternalOpportunityRow
                                locale={locale}
                                key={row.key}
                                card={row.card}
                                band={row.band}
                                whyCodes={whyCodesFor(row)}
                                interest={
                                  result.capabilities.vacancyInterestAvailable && row.card.vacancyId
                                    ? {
                                        locale,
                                        status:
                                          result.vacancyInterestById.get(row.card.vacancyId) ?? null,
                                        handoff:
                                          result.handoffByVacancy.get(row.card.vacancyId) ?? null,
                                        labels: vacancyInterestLabels,
                                      }
                                    : null
                                }
                                labels={{
                                  bandLabel: bandChip(row.band),
                                  whyLabel: t("world.why"),
                                  whyText,
                                  whyFallback:
                                    row.band === "not_assessed"
                                      ? t("world.whyUnknown")
                                      : t("world.whyNoGaps"),
                                  openOriginal: t("external.openOriginal"),
                                  confirmNotice: t("external.confirmNotice"),
                                  confirmContinue: t("external.confirmContinue"),
                                  confirmDismiss: t("external.confirmDismiss"),
                                  noApplicationRoute: t("external.noApplicationRoute"),
                                  publishedOn: (d) => t("external.publishedOn", { date: d }),
                                  positionsLabel: (n) => t("external.positions", { count: n }),
                                  payAsPublished: t("external.payAsPublished"),
                                  payUnitNotStated: t("world.payUnitNotStated"),
                                  payNotStated: t("world.payNotStated"),
                                  gapsTitle: t("external.gapsTitle"),
                                  gapLabel: (gap) =>
                                    t.has(`external.gap.${gap}`)
                                      ? t(`external.gap.${gap}` as never)
                                      : gap,
                                  tierLabels,
                                  attributionText: (code) => tRoot(code as never),
                                  originNoteText: (code) => tRoot(code as never),
                                  managementNoteText: (code) => tRoot(code as never),
                                  skillLabel,
                                  detailsShow: t("discovery.details.show"),
                                  detailsHide: t("discovery.details.hide"),
                                  languageName,
                                  translatedFrom: (language) =>
                                    tRoot("vacancySources.language.translatedFrom", { language }),
                                  originalIn: (language) =>
                                    tRoot("vacancySources.language.originalIn", { language }),
                                  showOriginal: tRoot("vacancySources.language.showOriginal"),
                                  hideOriginal: tRoot("vacancySources.language.hideOriginal"),
                                  machineNote: tRoot("vacancySources.language.machineNote"),
                                  originalTitle: tRoot("vacancySources.language.originalTitle"),
                                }}
                              />
                            ) : (
                              (() => {
                                const { need, fit, match, nextAction, interestStatus, structured, saved, formalRequirements } = row.card;
                                const rankIndex = row.rankIndex;
                                const whyLines = whyCodesFor(row)
                                  .map(whyText)
                                  .filter((s): s is string => s !== null);
                                return (
                                  <li
                                    key={row.key}
                                    id={`opp-${need.id}`}
                                    className="min-w-0 scroll-mt-24"
                                    data-status={fit.status}
                                    data-band={row.band}
                                  >
                                    <OpportunityDetailsScope anchorId={`opp-${need.id}`}>
                                    <Card compact variant="interactive" className="flex flex-col gap-2">
                                      <div className="relative flex flex-wrap items-start justify-between gap-2 rounded-sm">
                                        <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-1 font-display text-card-title font-bold text-text-primary">
                                          {/* POSITION, NOT A SCORE: the shared comparator's
                                              order, stated. Rendered ONLY under the relevance
                                              sort — on "newest" the position means recency. */}
                                          {sort === "relevance" ? (
                                            <span
                                              className="font-mono text-meta text-text-muted"
                                              data-testid={`opportunity-rank-${rankIndex + 1}`}
                                            >
                                              #{rankIndex + 1}
                                            </span>
                                          ) : null}
                                          <OpportunityDetailsTitle recentlyViewedId={need.id}>
                                            {roleLabel(need.roleText)}
                                          </OpportunityDetailsTitle>
                                          {/* Declared opportunity type (internship / apprenticeship /
                                              temporary …) — stated by the employer, never inferred.
                                              Plain employment is the default and gets no chip. */}
                                          {structured?.opportunity_type && structured.opportunity_type !== "employment" ? (
                                            <span
                                              className="shrink-0 rounded-full border border-brand-blue/40 bg-brand-blue/10 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-primary"
                                              data-testid="opportunity-type-chip"
                                            >
                                              {sd(`opportunityType.${structured.opportunity_type}`)}
                                            </span>
                                          ) : null}
                                        </p>
                                        <FitBandChip band={row.band} label={bandChip(row.band)} />
                                      </div>

                                      {/* Organization / source · place · start — ONE compact meta
                                          line (owner direction 2026-09-13: the list carries the
                                          essence, the detail opens on selection). The field label
                                          is dropped here and kept in the detail grid below, where
                                          it is what a person is actually reading for. */}
                                      <p className="truncate text-meta text-text-secondary" data-testid="opportunity-company">
                                        {need.companyName ? (
                                          <>
                                            {need.companyName}
                                            {/* Trust minimum (PR11): the approved-route badge is shown ONLY
                                                when the row carries the real signal — never copy-driven. */}
                                            {need.routeStatus === "approved_direct_partner" ? (
                                              <span
                                                className="ml-2 rounded-sm border border-state-success/40 bg-state-success/10 px-1.5 py-0.5 font-mono text-meta uppercase tracking-label text-state-success"
                                                data-testid="opportunity-company-verified"
                                              >
                                                {t("companyVerified")}
                                              </span>
                                            ) : null}
                                          </>
                                        ) : (
                                          <span className="text-text-muted">{t("world.sourcePlatform")}</span>
                                        )}
                                        {" · "}
                                        {need.locationLabel
                                          ? `${need.locationLabel} · ${countryLabel(need.country)}`
                                          : countryLabel(need.country)}
                                        {" · "}
                                        {startLabel(need.startPeriod)}
                                      </p>

                                      {/* Pay as the company stated it (currency + unit named) plus
                                          the other structured scan chips, including the MANDATORY
                                          talent-pool disclosure. No compensation stated = said so. */}
                                      <OpportunityStructuredChips
                                        structured={structured}
                                        locale={locale}
                                        ts={ts}
                                        sd={sd}
                                        essence
                                      />

                                      {/* WHY the row sits in its band — the engine's own codes in
                                          words; a strong / possible row with no gap says so through
                                          its §19 basis, never through a bare percentage. */}
                                      <p className="line-clamp-2 text-basis text-text-secondary" data-testid="opportunity-why">
                                        <span className="font-medium text-text-primary">{t("world.why")} </span>
                                        {whyLines.length > 0
                                          ? whyLines.join(" · ")
                                          : match.skillFit
                                            ? t("skillMatch.basis", {
                                                matched: match.skillFit.matchedTotal,
                                                total: match.skillFit.needTotal,
                                                confirmed: match.skillFit.matchedConfirmed,
                                              })
                                            : row.band === "not_assessed"
                                              ? t("world.whyUnknown")
                                              : t("world.whyNoGaps")}
                                      </p>

                                      {/* WHAT ALREADY FITS — the engine's own met criteria,
                                          brought up from the details disclosure; only
                                          on a strong / possible row, never a score. */}
                                      {isAssessedFit(row.band) && match.strengths.length > 0 ? (
                                        <ul className="flex flex-wrap gap-1.5" data-testid="opportunity-strengths">
                                          {match.strengths.slice(0, 3).map((s) => (
                                            <li
                                              key={s.criterion}
                                              className="inline-flex min-h-7 items-center rounded-full border border-brand-cyan/40 bg-brand-cyan/[0.06] px-2.5 text-meta text-brand-cyan"
                                            >
                                              {criterionLabel(s.criterion)}
                                            </li>
                                          ))}
                                        </ul>
                                      ) : null}

                                      {/* The one clear next step for this row. */}
                                      <p
                                        className="font-mono text-meta uppercase tracking-label text-text-muted"
                                        data-testid="opportunity-next-action"
                                        data-next-action={nextAction}
                                      >
                                        {t(`workerNext.${nextAction}` as never)}
                                      </p>

                                      {/* ACTIONS, IN ONE HIERARCHY (owner direction 2026-09-13:
                                          "veiksmai turi būti aiškios hierarchijos, ne chaotiška
                                          mygtukų krūva"). The SAME canonical controls the board
                                          always had, in the order a person uses them: the one
                                          forward action for this row first (express interest, the
                                          gated real write), then the two quiet keep-for-later
                                          controls, then the details door below. Nothing is
                                          removed and nothing is gated differently — only the
                                          reading order changed. */}
                                      <div
                                        className="flex flex-wrap items-center gap-x-3 gap-y-2"
                                        data-testid="opportunity-actions"
                                      >
                                        {result.capabilities.interestAvailable ? (
                                          <WorkerInterestButton
                                            locale={locale}
                                            requestId={need.id}
                                            initialStatus={interestStatus}
                                            labels={{
                                              express: t("interest.express"),
                                              sent: t("interest.sent"),
                                              reviewed: t("interest.reviewed"),
                                              contacted: t("interest.contacted"),
                                              withdraw: t("interest.withdraw"),
                                              internalNote: t("interest.internalNote"),
 identityConsent: t("interest.identityConsent"),
                                              error: t("interest.error"),
                                              contactedLink: t("interest.contactedLink"),
                                              contactEmployer: t("interest.contactEmployer"),
                                              contactError: t("interest.contactError"),
                                            }}
                                          />
                                        ) : null}
                                        <span
                                          className="ml-auto flex flex-wrap items-center gap-2"
                                          data-testid="opportunity-actions-secondary"
                                        >
                                          {result.capabilities.savedAvailable ? (
                                            <WorkerSaveOpportunityButton
                                              locale={locale}
                                              requestId={need.id}
                                              initialSaved={saved}
                                              labels={savedLabels}
                                            />
                                          ) : null}
                                          <CompareToggleChip
                                            entry={buildCompareEntry(need, structured)}
                                            label={t("compare.toggle")}
                                          />
                                        </span>
                                      </div>

                                      {/* Progressive disclosure: the legacy card body — every
                                          whitelisted fact, the structured conditions, the match
                                          breakdown, the skill match, the contract-v2 tiers — behind
                                          a REAL button (aria-expanded). Same components, one tap
                                          deeper. */}
                                      <OpportunityDetailsDisclosure
                                        showLabel={t("discovery.details.show")}
                                        hideLabel={t("discovery.details.hide")}
                                        testId="opportunity-details"
                                        recentlyViewedId={need.id}
                                      >
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span
                                            className={`rounded-full border px-2.5 py-1 font-mono text-meta uppercase tracking-label ${STATUS_TONE[fit.status]}`}
                                          >
                                            {statusLabel(fit.status)}
                                          </span>
                                          {fit.gaps.map((g) => (
                                            <span
                                              key={g}
                                              className="rounded-md border border-state-amber/30 bg-state-amber/5 px-2 py-0.5 text-meta text-state-amber"
                                            >
                                              {gapLabel(g)}
                                            </span>
                                          ))}
                                        </div>

                                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                                          <div className="min-w-0">
                                            <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                                              {t("fieldCountry")}
                                            </dt>
                                            <dd className="truncate text-basis text-text-primary">
                                              {need.locationLabel
                                                ? `${need.locationLabel} · ${countryLabel(need.country)}`
                                                : countryLabel(need.country)}
                                            </dd>
                                          </div>
                                          <div className="min-w-0">
                                            <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                                              {t("fieldStart")}
                                            </dt>
                                            <dd className="truncate text-basis text-text-primary">
                                              {startLabel(need.startPeriod)}
                                            </dd>
                                          </div>
                                          <div className="min-w-0">
                                            <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                                              {t("fieldTeam")}
                                            </dt>
                                            <dd className="truncate text-basis text-text-primary">
                                              {need.teamSize ?? "—"}
                                            </dd>
                                          </div>
                                          <div className="min-w-0">
                                            <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                                              {t("fieldAccommodation")}
                                            </dt>
                                            <dd className="truncate text-basis text-text-primary">
                                              {need.accommodation
                                                ? t.has(`accommodation.${need.accommodation}`)
                                                  ? t(`accommodation.${need.accommodation}`)
                                                  : need.accommodation
                                                : "—"}
                                            </dd>
                                          </div>
                                          {/* Transport condition (§8.5) — enum-only value: whitelisted
                                              value or "—", never free text. */}
                                          <div className="min-w-0">
                                            <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                                              {t("fieldTransport")}
                                            </dt>
                                            <dd
                                              className="truncate text-basis text-text-primary"
                                              data-testid="opportunity-transport"
                                            >
                                              {need.transport
                                                ? t.has(`transport.${need.transport}`)
                                                  ? t(`transport.${need.transport}`)
                                                  : need.transport
                                                : "—"}
                                            </dd>
                                          </div>
                                          {/* Required tools/equipment (§8.6) — closed taxonomy slug
                                              list only, localized through the EXISTING skillNames
                                              catalogue; honest "not stated" otherwise. */}
                                          <div className="col-span-2 min-w-0">
                                            <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                                              {t("fieldTools")}
                                            </dt>
                                            <dd
                                              className="text-basis text-text-primary"
                                              data-testid="opportunity-required-tools"
                                            >
                                              {need.requiredTools && need.requiredTools.length > 0
                                                ? need.requiredTools.map(skillLabel).join(", ")
                                                : t("toolsNotStated")}
                                            </dd>
                                          </div>
                                        </dl>

                                        {/* Structured demand detail (P2-PR2): organized sections
                                            with visible amber honesty gaps when the projection
                                            exists; ONE honest "not provided" line when it does not. */}
                                        <OpportunityStructuredSections
                                          structured={structured}
                                          locale={locale}
                                          ts={ts}
                                          sd={sd}
                                          countryLabel={countryLabel}
                                        />

                                        {/* Match breakdown — honest per-dimension fit (why it fits /
                                            what to check), reusing the deterministic fit engine. */}
                                        <div className="flex flex-col gap-1.5" data-testid="opportunity-match-breakdown">
                                          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                                            {t("matchTitle")}
                                          </span>
                                          <MatchSignals
                                            signals={buildMatchCardView(result.readiness, need).signals}
                                            dimensionLabel={(k: MatchSignal["key"]) => t(`matchDim.${k}`)}
                                            stateLabel={(s: MatchSignalState) => t(`matchState.${s}`)}
                                          />
                                        </div>

                                        {/* Canonical skill match (PR5) — YOUR skills vs this demand's
                                            derived requirements. §19: the coverage line always
                                            carries its basis; band ≠ rating. */}
                                        {match.skillFit ? (
                                          <div
                                            className="flex flex-col gap-1.5"
                                            data-testid="opportunity-skill-match"
                                            data-band={match.status}
                                          >
                                            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                                              {t("skillMatch.title")} ·{" "}
                                              {t.has(`skillMatch.band.${match.status}`)
                                                ? t(`skillMatch.band.${match.status}` as never)
                                                : match.status}
                                            </span>
                                            <p className="text-basis text-text-secondary">
                                              {t("skillMatch.basis", {
                                                matched: match.skillFit.matchedTotal,
                                                total: match.skillFit.needTotal,
                                                confirmed: match.skillFit.matchedConfirmed,
                                              })}
                                            </p>
                                            {/* Requirements read from the need's text, not confirmed
                                                by its publisher: a named state, not just an outline. */}
                                            {match.missingData.includes("need_recognized_not_confirmed") ? (
                                              <StatusChip variant="neutral" testid="opportunity-skill-match-unconfirmed">
                                                {t("skillMatch.unconfirmed")}
                                              </StatusChip>
                                            ) : null}
                                          </div>
                                        ) : null}

                                        {match.skillFit && match.skillFit.matchedUris.length > 0 ? (
                                          // Requirements recognised from the need's text, not confirmed by
                                          // its publisher: an outline-only (dashed, unfilled) chip that
                                          // also NAMES its state to a screen reader — the state is never
                                          // carried by the visual alone, and needs no legend.
                                          <div
                                            className="flex flex-wrap gap-1.5"
                                            data-testid="opportunity-matched-skills"
                                            data-recognized={match.missingData.includes("need_recognized_not_confirmed") ? "yes" : "no"}
                                          >
                                            {match.skillFit.matchedUris.map((slug) => (
                                              <span
                                                key={slug}
                                                className={`rounded-md border ${match.missingData.includes("need_recognized_not_confirmed") ? "border-dashed bg-transparent " : "bg-state-success/10 "}border-state-success/30 px-2 py-0.5 text-meta text-state-success`}
                                              >
                                                <span aria-hidden>✓ </span>
                                                {skillLabel(slug)}
                                                {match.missingData.includes("need_recognized_not_confirmed") ? (
                                                  <span className="sr-only">{` (${t("skillMatch.unconfirmed")})`}</span>
                                                ) : null}
                                              </span>
                                            ))}
                                          </div>
                                        ) : null}
                                        {match.skillFit && match.skillFit.missingUris.length > 0 ? (
                                          <div
                                            className="flex flex-wrap gap-1.5"
                                            data-testid="opportunity-missing-skills"
                                            data-recognized={match.missingData.includes("need_recognized_not_confirmed") ? "yes" : "no"}
                                          >
                                            {match.skillFit.missingUris.map((slug) => (
                                              <span
                                                key={slug}
                                                className={`rounded-md border ${match.missingData.includes("need_recognized_not_confirmed") ? "border-dashed bg-transparent " : "bg-state-amber/5 "}border-state-amber/30 px-2 py-0.5 text-meta text-state-amber`}
                                              >
                                                {t("skillMatch.missingPrefix")} {skillLabel(slug)}
                                                {match.missingData.includes("need_recognized_not_confirmed") ? (
                                                  <span className="sr-only">{` (${t("skillMatch.unconfirmed")})`}</span>
                                                ) : null}
                                              </span>
                                            ))}
                                          </div>
                                        ) : null}

                                        {/* Contract-v2 tiers: blocking / strengths / negotiables /
                                            missing facts — explanation first, never a standalone %. */}
                                        <MatchTierExplanation
                                          blocking={match.blocking}
                                          strengths={match.strengths}
                                          negotiables={match.negotiables}
                                          missingFacts={match.missingFacts}
                                          labels={tierLabels}
                                          testId="opportunity-match-tiers"
                                        />

                                        {/* FORMAL REQUIREMENTS — apart from skill fit (owner
                                            decision 2026-10-29, SEP-6): a licence or a regulated
                                            qualification is never satisfied by recorded work. */}
                                        {formalRequirements && formalRequirements.length > 0 ? (
                                          <div className="flex flex-col gap-1" data-testid="opportunity-formal-requirements">
                                            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                                              {t("skillMatch.formalTitle")}
                                            </span>
                                            <ul className="flex flex-col gap-1">
                                              {formalRequirements.map((f) => (
                                                <li
                                                  key={f.kind}
                                                  className={`text-basis ${f.standing === "missing_requirement" ? "text-state-amber" : "text-text-secondary"}`}
                                                  data-testid="opportunity-formal-requirement"
                                                  data-formal-kind={f.kind}
                                                  data-standing={f.standing}
                                                >
                                                  {f.kind === "driving_licence"
                                                    ? t(f.standing === "stated_held" ? "skillMatch.formalLicenceHeld" : "skillMatch.formalLicence", {
                                                        categories: f.categories.join(", "),
                                                      })
                                                    : t("skillMatch.formalQualification")}
                                                </li>
                                              ))}
                                            </ul>
                                          </div>
                                        ) : null}

                                        <div className="flex flex-wrap items-center gap-3">
                                          <Link
                                            href={profileHref}
                                            className={buttonLinkClassName("secondary", "sm")}
                                          >
                                            {t("ctaProfile")} →
                                          </Link>
                                        </div>

                                        {/* WHAT THIS OPPORTUNITY WOULD NEED FROM ME.
                                            The SAME ledger rows, with the SAME copy, the
                                            instructions surface renders for a project — one
                                            answer to "what is missing for me", not two. */}
                                        {(() => {
                                          const ledger = opportunityLedgers.get(need.id);
                                          return ledger && ledger.rows.length > 0 ? (
                                            <div
                                              className="flex flex-col gap-2 rounded-md border border-brand-blue/30 bg-brand-blue/5 p-3"
                                              data-testid="opportunity-requirement-ledger"
                                            >
                                              <RequirementLedgerRows
                                                ledger={ledger}
                                                labels={ledgerLabels}
                                              />
                                            </div>
                                          ) : null;
                                        })()}
                                      </OpportunityDetailsDisclosure>
                                    </Card>
                                    </OpportunityDetailsScope>
                                  </li>
                                );
                              })()
                            ),
                          )}
                        </ul>
                      </OpportunityBandSection>
                    ))}
                  </div>
                ) : null}

                {/* Compressed-view honesty line: the first view shows the
                    strongest platform matches, and says so — with the true
                    size of the ranked universe and one real link to all of it.
                    Nothing is deleted, nothing is hidden without a door. */}
                {initialView.capped ? (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-600 bg-ink-800/30 px-4 py-3"
                    data-testid="opportunities-show-more"
                  >
                    <p className="text-basis text-text-secondary">
                      {t("discovery.initialView.summary", {
                        shown: initialView.visible.length,
                        total: filtered.length,
                      })}
                    </p>
                    <Link
                      href={expandedHref}
                      data-testid="opportunities-show-all"
                      className={buttonLinkClassName("secondary", "sm")}
                    >
                      {t("discovery.initialView.showAll", {
                        count: initialView.hiddenCount,
                      })}
                    </Link>
                  </div>
                ) : null}

                {/* ── Saved opportunities (P2-PR5, #723-compat) — rendered
                    ONLY when the owner-gated store exists. Private bookmark:
                    the hint says the company never sees it. Below the bands
                    now — a person's own list, not the answer. */}
                {result.capabilities.savedAvailable &&
                (savedLive.length > 0 ||
                  savedStaleCount > 0 ||
                  result.savedVacancies.length > 0 ||
                  !result.savedVacanciesReadable) ? (
                  <section
                    className="flex flex-col gap-2 rounded-lg border border-ink-600 bg-ink-800/30 p-4"
                    id="opportunities-saved"
                    data-testid="opportunities-saved"
                    aria-label={t("saved.sectionTitle")}
                  >
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("saved.sectionTitle")}
                      {/* An unread ads list is an unknown count, never a number. */}
                      {result.savedVacanciesReadable
                        ? ` · ${savedLive.length + result.savedVacancies.length}`
                        : null}
                    </span>
                    {savedLive.length > 0 ? (
                      <ul className="flex flex-wrap gap-1.5">
                        {savedLive.map(({ need }) => (
                          <li key={need.id}>
                            {/* In-page anchor to the live row above. A row the
                                compressed first view holds back gets the
                                expanded URL instead — a bookmark must never
                                dead-link into a hidden row. */}
                            <a
                              href={
                                visibleIds.has(need.id)
                                  ? `#opp-${need.id}`
                                  : `${expandedHref}#opp-${need.id}`
                              }
                              className="inline-flex min-h-11 flex-col justify-center rounded-md border border-ink-500 px-3 py-1.5 transition-colors hover:border-brand-blue"
                              data-testid="opportunities-saved-item"
                            >
                              <span className="text-support font-semibold text-text-primary">
                                {roleLabel(need.roleText)}
                              </span>
                              <span className="text-meta text-text-muted">
                                {scanLine(need)}
                              </span>
                            </a>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {/* The SAME saved list, second source: public vacancies the
                        worker kept from the job board. One group, not a second
                        saved section — the store is one table and the concept
                        is one concept. Ids are joined against live ads by the
                        loader, so an expired bookmark is simply absent rather
                        than rendered from stale facts. */}
                    {result.savedVacancies.length > 0 ? (
                      <ul
                        className="flex flex-wrap gap-1.5"
                        data-testid="opportunities-saved-vacancies"
                      >
                        {result.savedVacancies.map((v) => (
                          <li key={v.id}>
                            <Link
                              href={`/${locale}/jobs/${v.id}`}
                              className="inline-flex min-h-11 flex-col justify-center rounded-md border border-ink-500 px-3 py-1.5 transition-colors hover:border-brand-blue"
                              data-testid="opportunities-saved-vacancy-item"
                            >
                              <span className="text-support font-semibold text-text-primary">
                                {v.title}
                              </span>
                              {v.occupation ? (
                                <span className="text-meta text-text-muted">
                                  {v.occupation}
                                </span>
                              ) : null}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {!result.savedVacanciesReadable ? (
                      /* The saved ads could not be read: say so, never let
                         the list read as "no saved ads" (decision 0022). */
                      <p
                        role="status"
                        className="text-basis text-text-muted"
                        data-testid="opportunities-saved-vacancies-unreadable"
                      >
                        {t("saved.unreadable")}
                      </p>
                    ) : null}
                    {savedStaleCount > 0 ? (
                      /* One honest line — the demand behind these saves is
                         no longer on the board (closed or unpublished). */
                      <p
                        className="text-basis text-text-muted"
                        data-testid="opportunities-saved-stale"
                      >
                        {t("saved.noLongerOpen", { count: savedStaleCount })}
                      </p>
                    ) : null}
                    <p className="text-meta leading-relaxed text-text-muted">
                      {t("saved.privateHint")}
                    </p>
                  </section>
                ) : null}

                {/* Compare (P2-PR5) — pure client state over the loaded rows;
                    the sticky bar + whitelisted-facts table render only once
                    something is selected. Nothing persists. */}
                <CompareBar labels={compareLabels} factLabels={compareFactLabels} />
              </OpportunityCompareProvider>
            );
          })()}

          {/* ── Mano susidomėjimai (extension A) — the worker's OWN interest
              signals, collapsible, INDEPENDENT of board visibility: a signal
              whose demand closed stays here with an honest label instead of
              silently vanishing. Renders only when at least one signal
              exists. Actions reuse EXISTING flows only. */}
          {result.kind === "ready" && result.myInterestRows.length > 0 ? (
            <>
              <InterestRecords
                locale={locale}
                rows={result.myInterestRows}
                t={t}
                roleLabel={roleLabel}
                countryLabel={countryLabel}
              />
              <DetailsHashOpener targetId="worker-my-interests" />
            </>
          ) : null}

          {/* MARKET SITUATION -- on request, not by default. The same
              salary/benchmark cards, the same reading of the public ad pool,
              the same weekly summary, the same map — below the bands. */}
          <details
            className="group rounded-lg border border-ink-600 bg-ink-800/40"
            data-testid="opportunities-market-situation"
          >
            <summary className="flex min-h-11 cursor-pointer select-none items-center px-4 text-support font-medium text-text-primary marker:text-text-muted">
              {tIntel("trustCard.rowTitle")}
            </summary>
            <div className="flex flex-col gap-4 px-4 pb-4">
              {salaryIntel.kind !== "no_viewer" ? (
                <section
                  className="flex flex-col gap-3"
                  data-testid="opportunities-market-context"
                  aria-label={tIntel("trustCard.rowTitle")}
                >
                  <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
                    {tIntel("trustCard.rowTitle")}
                  </h2>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {marketContextCards.map((card, index) => (
                      <TrustInsightCard
                        key={card.id}
                        card={card}
                        locale={locale}
                        linkToWorkspace={index === 0}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Market for the worker's own occupation — exact counts over the
                  imported public advertisement pool. Renders nothing when the
                  profile carries no work type. */}
              <MarketExplanationPanel
                professionSlug={result.readiness.professionSlug}
                evidencedProfessionSlug={result.readiness.evidencedProfessionSlug}
                locale={locale}
              />

              {/* Weekly personal intelligence (C-r1) — the summary the weekly
                  digest bell row points at. */}
              {weekly.kind === "ready" ? (
                <WeeklyIntelligenceSection intel={weekly.intelligence} locale={locale} />
              ) : null}

              <Link
                href={`/${locale}/dashboard/market-map`}
                data-testid="opportunities-market-map-link"
                className="inline-flex min-h-11 w-fit items-center gap-1.5 text-support font-medium text-brand-blue hover:text-brand-champagne"
              >
                {t("marketMapLink")} →
              </Link>
            </div>
          </details>

          {/* YOUR READINESS -- diagnostics, on request. The two states that
              genuinely BLOCK matching -- no work type, no skills -- are NOT in
              here; they render above the bands as one reason plus one action. */}
          <details
            className="group rounded-lg border border-ink-600 bg-ink-800/40"
            data-testid="opportunities-readiness-disclosure"
          >
            <summary className="flex min-h-11 cursor-pointer select-none items-center px-4 text-support font-medium text-text-primary marker:text-text-muted">
              {t("readinessTitle")}
            </summary>
            <div className="px-4 pb-4">
              <section
                className="flex flex-col gap-3 rounded-lg border border-ink-600 bg-ink-800/40 p-4"
                data-testid="opportunities-readiness"
              >
                <ul className="flex flex-wrap gap-2">
                  {(
                    [
                      ["workType", result.readiness.hasWorkType, workCardHref],
                      ["skills", result.readiness.hasSkills, `/${locale}${PROFILE_SKILLS_HREF}`],
                      ["country", result.readiness.countries.length > 0, workCardHref],
                      ["availability", result.readiness.availabilitySet, workCardHref],
                    ] as const
                  ).map(([key, ok, href]) => (
                    <li
                      key={key}
                      className={`rounded-md border text-basis ${
                        ok
                          ? "border-state-success/40 bg-state-success/10 text-state-success hover:border-brand-blue"
                          : "border-state-amber/40 bg-state-amber/5 text-state-amber hover:border-brand-blue"
                      }`}
                      data-ready={ok ? "yes" : "no"}
                    >
                      {/* Each fact opens the place where it is stated and changed. */}
                      <Link href={href} className="inline-flex min-h-11 items-center px-2.5">
                        {t(`ready.${key}`)} · {ok ? t("ready.set") : `${t("ready.missing")} →`}
                      </Link>
                    </li>
                  ))}
                </ul>
                {/* MATOMAS DARBDAVIAMS — whether employers can find this person
                    at all. Beside the list, not a chip in it: the five above
                    are facts the person fills in, this one is a consent the
                    person chooses, and OFF is never shown as "missing". The
                    same item the profile hub renders; one tap to the consent. */}
                <EmployerVisibilityItem
                  visibility={employerVisibility}
                  labels={employerVisibilityItemLabels(tVisibility)}
                  testId="opportunities-employer-visibility"
                />
                {/* WHAT THE PERSON SAID — the declared work-seeking intent,
                    beside what the board reads. Rendered ONLY for a live
                    declaration; a chip is a door to the ONE place it is
                    edited, never a second editor. */}
                {declaredIntent ? (
                  <Link
                    href={`/${locale}/dashboard/privacy#partner-supply`}
                    data-testid="opportunities-intent-chip"
                    data-intent={declaredIntent}
                    className="inline-flex min-h-11 w-fit flex-wrap items-center gap-x-2 rounded-md border border-ink-500 bg-ink-800 px-2.5 text-basis text-text-secondary transition-colors hover:border-brand-blue hover:text-brand-blue"
                  >
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("intent.label")}
                    </span>
                    <span className="text-text-primary">{t(`intent.states.${declaredIntent}`)}</span>
                  </Link>
                ) : partnerSupply && partnerSupply.kind === "ok" && partnerSupply.hasWorkerProfile ? (
                  /* MEASURED 2026-09-22: 59 workers, 0 declarations, /dashboard/privacy
                     visited 3 times ever. The chip above is the board's only door to
                     the declaration and it rendered ONLY for a person who had already
                     declared — the undeclared saw nothing. This is the same door for
                     them: same target, same editor, plain words, no default chosen. */
                  <Link
                    href={`/${locale}/dashboard/privacy#partner-supply`}
                    data-testid="opportunities-intent-door"
                    className="inline-flex min-h-11 w-fit flex-wrap items-center gap-x-2 rounded-md border border-state-amber/40 bg-state-amber/5 px-2.5 text-basis text-text-secondary transition-colors hover:border-brand-blue hover:text-brand-blue"
                  >
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("intent.label")}
                    </span>
                    <span className="text-text-primary">{t("intent.notDeclared")}</span>
                  </Link>
                ) : null}
                <Link
                  href={profileHref}
                  className="inline-flex min-h-11 w-fit items-center rounded-md bg-brand-blue px-4 text-support font-semibold text-text-on-brand hover:bg-brand-blue/80"
                >
                  {t("ctaProfile")} →
                </Link>
              </section>
            </div>
          </details>

          {/* Sources and calculation — retrieval counts + calc version, no AI
              claims, no global score (contract v2 presentation rule). */}
          <details
            className="group rounded-lg border border-ink-600 bg-ink-800/40"
            data-testid="opportunities-how-matching"
          >
            <summary className="flex min-h-11 cursor-pointer select-none items-center px-4 text-support font-medium text-text-primary marker:text-text-muted">
              {t("discovery.how.title")}
            </summary>
            <div className="flex flex-col gap-2 px-4 pb-4 text-basis leading-relaxed text-text-secondary">
              {/* WHERE THE RETRIEVAL NUMBERS LIVE NOW (§7). They were the second
                  line of the page; they are provenance, so they belong beside
                  the calculation version and the trust note. Same strings, no
                  new copy, one tap away — the capability to audit what was
                  retrieved is preserved, it just no longer greets the person. */}
              {retrievalParts.length > 0 ? (
                <p
                  className="font-mono text-meta uppercase tracking-label text-text-muted"
                  data-testid="opportunities-retrieval-counts"
                >
                  {retrievalParts.join(" · ")}
                </p>
              ) : null}
              <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                {t("discovery.how.version", { version: MATCH_CALC_VERSION })}
              </p>
            </div>
          </details>

          {/* Recently viewed (P2-PR5) — DEVICE-LOCAL list of detail
              disclosures opened on THIS device, re-joined against the live,
              already-authorized rows (ids + timestamps only in storage). */}
          {result.opportunities.length > 0 ? (
            <RecentlyViewedStrip
              liveRows={result.opportunities.map(({ need }) => ({
                id: need.id,
                title: roleLabel(need.roleText),
                scanLine: scanLine(need),
              }))}
              labels={recentLabels}
            />
          ) : null}

        </>
      )}

      {/* Next-step bridge (§8.10 / §6 system loop): a fit doesn't dead-end — it
          moves through the marketplace (request/offer) and the plan (a confirmed
          match becomes a booking). Existing routes only; navigation, no fake
          matching action. AFTER the bands: a next step is only a next step once
          there is something to step on from. */}
      <section
        className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/30 p-4"
        data-testid="opportunities-next-step"
      >
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("nextStep.title")}
        </span>
        <div className="grid gap-2 sm:grid-cols-2">
          {[
            {
              key: "marketplace",
              href: `/${locale}/dashboard/service-requests`,
              label: t("nextStep.marketplace"),
              note: t("nextStep.marketplaceNote"),
            },
            {
              key: "bookings",
              href: `/${locale}/dashboard/bookings`,
              label: t("nextStep.bookings"),
              note: t("nextStep.bookingsNote"),
            },
          ].map((l) => (
            <Link
              key={l.key}
              href={l.href}
              data-testid={`opportunities-next-step-${l.key}`}
              className="flex min-h-[3.25rem] flex-col rounded-md border border-ink-500 bg-ink-800/40 px-3 py-2 text-support text-text-primary transition-colors hover:border-brand-blue"
            >
              <span className="font-semibold">{l.label}</span>
              <span className="text-basis text-text-muted">{l.note}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
