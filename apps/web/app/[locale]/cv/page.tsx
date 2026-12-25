import { statedPayText } from "@/lib/worker/stated-pay";
import { cvProjectRecords } from "@/lib/cv-export/project-records";
import type { Metadata } from "next";
import { OrganizationsLeadership } from "@/components/app/organization/organizations-leadership";
import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { BadgeCheck, CalendarRange, Check, Clock, Layers } from "lucide-react";
import { Link } from "@/lib/i18n/navigation";
import { PrintButton } from "@/components/app/print-button";
import { chipLinkClassName } from "@/components/ui/Chip";
import { Notice } from "@/components/ui/Notice";
import { CvPrivateDetails } from "@/components/app/cv-private-details";
import { WorkCardPlausibilityNote } from "@/components/app/work-card-plausibility-note";
import { deriveWorkCardChecks } from "@/lib/worker/work-card-plausibility";
import { professionDisplayName } from "@/lib/worker/self-declared-profession";
import { percentOf, roundHours } from "@/lib/cv-export/professional-summary";
import { hoursRangeText } from "@/lib/journal/hours-range";
import { durationLocale, formatDuration } from "@/lib/journal/format-duration";
import { buildVerifiedCv } from "@/lib/cv-export/verified-cv";
import { deriveCareerJourney, type JourneyLevel } from "@/lib/cv-export/career-journey";
import { CareerJourneyMap, type CareerJourneyLabels } from "@/components/app/cv/career-journey-map";
import { HomeTrace } from "@/components/app/home/home-trace";
import { toActiveLocale } from "@/lib/i18n/config";
import type { CvSkillTier } from "@/lib/cv-export/skill-tiers";
import { derivePotentialSkills } from "@/lib/skills/potential-skills";
import { localizeCapabilityLabel } from "@/lib/structuring/capability-labels";
import { presentSkills, skillTimeReading, skillUseHours, type SkillMagnitude } from "@/lib/cv-export/skill-presentation";
import {
  cvSectionVisibility,
  orderSkillsForNeed,
} from "@/lib/cv-export/cv-sections";
import { CV_TEMPLATES, isCvProfileTemplate, parseCvTemplateId } from "@/lib/cv-export/templates";
import { AthleteProfilePage } from "@/components/app/cv/athlete-profile-page";
import {
  loadTailoredNeed,
  type TailoredNeedResult,
} from "@/lib/cv-export/tailored";
import { formatUtcDate } from "@/lib/time/display";
import { EuFormatCv } from "@/components/app/cv/eu-format-cv";
import { CvOrganizationHistory } from "@/components/app/cv/cv-organization-history";
import { organizationHistoryLines } from "@/components/app/cv/organization-history-lines";
import { FORMER_NAME_RELATIONS, periodFor } from "@/lib/journal/professional-experience";
import { experienceStopsOf, type ExperienceStop } from "@/lib/cv-export/experience-stops";
import { PremiumLivingCv, type PremiumCvFact } from "@/components/app/cv/premium-living-cv";
import { Suspense } from "react";
import { CvMarketReach } from "@/components/app/cv/cv-market-reach";
import { bestEvidencedProfession } from "@/lib/opportunities/adjacent-directions";
import { CvSkillOverview, CvEvidenceMix, CvProjectCards, CvTimeline, type CvSkillOverviewRow, type CvEvidenceSlice } from "@/components/app/cv/cv-overview-analytics";
import { hoursRowsInState } from "@/lib/cv/confirmed-hours";
import { durationPendingPage } from "@/lib/cv/duration-pending-page";
import { CV_EDITORS } from "@/components/app/cv/cv-editor-links";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { ScreenLink } from "@/components/app/cv/screen-link";
import { journalRecordHref, journalRecordReviewHref } from "@/lib/journal/journal-record-selection";
import { listWorkerProjects } from "@/lib/projects/worker-project-access";
import { CvBlockTabs, CvTabPanel, CV_BLOCKS, parseCvBlock, type CvBlock } from "@/components/app/cv/cv-block-tabs";
import { CvHashToBlock } from "@/components/app/cv/cv-hash-to-block";
import { PersonDivisionsBlock } from "@/components/app/leagues/person-divisions";
import { derivePersonDivisions, organizationHoursOf } from "@/lib/leagues/divisions";
import { loadOwnWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import { readAthleteProfileFacts } from "@/lib/cv/athlete-profile-read";
import { playerInitials } from "@/lib/identity/player-identity";
import { countryDisplayName } from "@/lib/location/country-model";
import { ownEngagementHeading } from "@/lib/cv-export/own-engagement-heading";
import { endedUnnamedOrganizationContexts } from "@/lib/journal/engagement-label";
import { recordedDateLabel, statedDateLabel, statedIntervalLabel } from "@/lib/cv/period-dates";
import {
  buildEuFormatCv,
  resolveEuFormatDocument,
} from "@/lib/cv-export/eu-format";
import { spokenLanguageName } from "@/lib/worker/spoken-language-names";
import { WORK_CARD_EDITOR_HREF } from "@/lib/worker/editor-anchor";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { workPeriodBounds } from "@/lib/journal/work-intelligence";
import { RecognisedByBlock } from "@/components/app/recognised-by-block";
import { WorkMilestones } from "@/components/app/work-milestones";
import {
  buildWorkMilestonesView,
  milestoneDayFormatter,
  ownWorkMilestoneHref,
  workMilestonesHaveFacts,
} from "@/lib/journal/work-milestone-rows";
import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Verified CV — PDF export (S3.5 + Full CV System v1). A print-clean sheet of
 * the worker's OWN data, rendered in the viewer's locale; "PDF" is the
 * browser's print-to-PDF (the platform's existing window.print pattern — no
 * PDF service, no new dependency). Lives OUTSIDE the dashboard shell so no
 * app chrome prints.
 *
 * Honesty contract:
 *  - tier labels come from skill-tiers.ts — nothing renders under the
 *    confirmed label without verified === true;
 *  - every section renders ONLY when real data exists (cv-sections.ts
 *    cvSectionVisibility — guard-pinned): honest empty = omitted on export;
 *  - confirmed proof rows show date / project / confirmer ROLE only — never
 *    a person's name (default-closed, no consent flow exists yet);
 *  - salary + availability print ONLY behind the per-export checkbox
 *    (default OFF, never persisted) — the worker chooses what goes out;
 *  - TAILORED mode (?need=<id>) only REORDERS + highlights skills matched to
 *    a demand the worker can already see via the gated worker RPC, and every
 *    highlight carries the §19 basis line ("matches N of M skills, K
 *    confirmed"). Need not visible / unstructured → standard CV + honest note.
 *
 * Templates (§10 registry, lib/cv-export/templates.ts): standard | compact —
 * two REAL print layouts; the registry slots future ones in.
 */

// Silent-trust rule: tiers stay visually distinct but carry NO certification
// styling — no green "verified" tone, no checkmark. The strongest tier reads
// as a neutral "with records" signal, not a public confirmation badge.
const TIER_STYLES: Record<CvSkillTier, string> = {
  confirmed: "border-slate-400 bg-slate-50 text-slate-800",
  evidence: "border-brand-cyan/60 bg-brand-cyan/10 text-brand-cyan",
  declared: "border-ink-500 bg-ink-700 text-text-muted",
};

// Magnitude for the eye (lib/cv-export/skill-presentation.ts): a skill with
// 0.5 h must not sit at the same size as one with 100 h. Sizes only — never
// a person score.
const MAGNITUDE_STYLES: Record<SkillMagnitude, string> = {
  major: "px-3 py-1 text-sm font-medium",
  supported: "px-2.5 py-0.5 text-xs",
  trace: "px-2 py-0.5 text-xs",
  none: "px-2 py-0.5 text-xs opacity-80",
  unknown: "px-2.5 py-0.5 text-xs",
};

/** A person's CV render: private surface, never indexable. robots.txt
 *  already disallows the cv path, but a disallow does not stop URL-only
 *  indexing from inbound links. */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

const CONTEXT_LABEL_CODEPOINT_LIMIT = 90;
function boundedContextLabel(value: string): string {
  const chars = Array.from(value.trim());
  return chars.length > CONTEXT_LABEL_CODEPOINT_LIMIT
    ? `${chars.slice(0, CONTEXT_LABEL_CODEPOINT_LIMIT - 1).join("")}…`
    : chars.join("");
}

export default async function VerifiedCvPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("cvExport");
  const tProf = await getTranslations("professions");
  const tCard = await getTranslations("auth.dashboard.workCard");
  const tSkill = await getTranslations("skillNames");
  const tUnits = await getTranslations("productivityUnits");
  const tMilestones = await getTranslations("cvSections.workMilestones");
  const tAchievements = await getTranslations("cvSections.achievements");
  const tRel = await getTranslations("relationshipTypes");
  const tTier = await getTranslations("evidenceTier");
  const tAck = await getTranslations("documentFiles.ackInbox");
  const tPremium = await getTranslations("cvExport.premium");
  const tMyZone = await getTranslations("auth.dashboard.myZone.actions");
  const tJourney = await getTranslations("careerJourney");
  const tHomeTrace = await getTranslations("homeTrace");
  const tIntel = await getTranslations("journal.intelligence");
  const tJournal = await getTranslations("journal");
  const fmtHours = (h: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(h);
  const tRole = await getTranslations("auth.signup.role");
  const tDocTypes = await getTranslations("documents.types");
  const tEduTypes = await getTranslations("cvSections.educationTypes");
  const tDates = await getTranslations("cvImport");
  const periodWords = {
    start: tDates("fieldStart"),
    end: tDates("fieldEnd"),
    present: tPremium("present"),
  };
  const tOrgHist = await getTranslations("cvOrganizationHistory");
  const tLead = await getTranslations("organizationsLeadership");
  const tHistCtx = await getTranslations("historyContext");
  const tEvRole = await getTranslations("evidenceImport.role");
  const tEvKind = await getTranslations("evidenceImport.sourceKind");
  const tEvRel = await getTranslations("evidenceImport.relationship");

  const template = parseCvTemplateId(sp.template);
  // ONE SCREEN PER BLOCK (decision 0034): the active block comes from the
  // address, so a link, a notification or the chat opens it directly.
  // Owner 2026-11-26: the existing professional journey is the temporary entry view.
  const activeBlock = parseCvBlock(sp.tab ?? "experience");
  const compact = template === "compact";
  const needParam =
    (Array.isArray(sp.need) ? sp.need[0] : sp.need)?.trim() ?? "";

  const result = await buildVerifiedCv({ includeSkillSamples: true }, "own-screen");
  if (!result.ok && result.code === "not_authenticated") {
    redirect(`/${locale}/auth/login`);
  }

  const generatedAt = formatUtcDate(new Date(), locale) ?? "";

  if (!result.ok) {
    // Never a role gate: every account has a personal record (0009 trigger),
    // so whoever is signed in has a CV. This is the unreadable/missing state.
    return (
      <main className="cv-doc min-h-screen bg-ink-900 px-6 py-10 text-text-primary">
        <div className="mx-auto flex max-w-2xl flex-col gap-4">
          {result.code === "unavailable" ? (
            // A CV that could not be read is not "not a worker" (decision 0022).
            <p className="text-sm text-text-secondary" data-testid="cv-unavailable">
              {t("unavailable")}
            </p>
          ) : (
            <p className="text-sm text-text-secondary" data-testid="cv-not-worker">
              {t("notWorker")}
            </p>
          )}
          <Link
            href="/dashboard/profile"
            className="w-fit text-sm font-medium text-brand-blue hover:underline"
          >
            {t("back")}
          </Link>
        </div>
      </main>
    );
  }

  const { cv } = result;
  const cvProfileId = (await (await createSupabaseServerClient()).auth.getUser()).data.user?.id ?? null;
  // The person's consented photo and country for the identity card — the
  // same read the athlete form uses; it degrades to the monogram on its own.
  const identityFacts = await readAthleteProfileFacts(cvProfileId);

  // The athlete-profile form (owner order 2026-11-07): a view over the SAME
  // `cv`, reachable only by this query value. Everything below is untouched.
  if (isCvProfileTemplate(sp.template)) {
    return <AthleteProfilePage cv={cv} locale={locale} profileId={cvProfileId} />;
  }

  // Tailored mode — read-only reuse of the gated worker demand RPC + the §19
  // fit engine. Anything not "ok" falls back to the standard CV honestly.
  let tailored: TailoredNeedResult | null = null;
  if (needParam !== "") {
    tailored = await loadTailoredNeed(needParam, cv.skillFacts);
  }
  const tailoredOk = tailored?.kind === "ok" ? tailored : null;
  const matchedSlugs: ReadonlySet<string> =
    tailoredOk?.matchedSlugs ?? new Set<string>();

  const tierSlugs: Record<CvSkillTier, string[]> = cv.tiers;
  // POTENTIAL capabilities (decision 0023): what the person's EVIDENCED skills
  // (recorded or confirmed work) point at, by the same cross-sector map the
  // growth surfaces use. Its own evidence state — never written, never a
  // qualification, gone once the person holds the skill in any state.
  // Evidenced = manager-confirmed skills + skills LIVE recorded work backs
  // (the work-intelligence practice set — a deleted or superseded entry is
  // not in it; `cv.tiers.evidence` reads the raw links). Unreadable practice
  // → confirmed only, never the raw links. Known = every state the person
  // already holds, declared claims' catalogue slugs included.
  const livePracticeSlugs = Object.keys(cv.skillPractice ?? {});
  const potentialCapabilities = derivePotentialSkills(
    [...cv.tiers.confirmed, ...livePracticeSlugs],
    [
      ...cv.tiers.confirmed,
      ...cv.tiers.evidence,
      ...cv.tiers.declared,
      ...livePracticeSlugs,
      ...cv.declaredClaims.flatMap((c) => c.mappedSlugs ?? []),
    ],
  );

  // LIVING CV -> MARKET (#4040): the same evidenced/known split, handed to the
  // "where your work is asked for" section. Its profession is the declared
  // primary one, else the one recorded work evidences (exactly how the market
  // map's jobs layer and the opportunities market panel resolve it).
  const marketProvenSkills = [...cv.tiers.confirmed, ...livePracticeSlugs];
  const marketHeldSkills = [
    ...cv.tiers.evidence,
    ...cv.tiers.declared,
    ...cv.declaredClaims.flatMap((c) => c.mappedSlugs ?? []),
  ];
  const marketDeclaredProfession =
    cv.professionSlugs.find((p) => p.isPrimary && p.slug)?.slug ??
    cv.professionSlugs.find((p) => p.slug)?.slug ??
    null;
  const marketProfession =
    marketDeclaredProfession ??
    bestEvidencedProfession({
      workerSkillSlugs: [...marketProvenSkills, ...marketHeldSkills],
      declaredProfessionSlug: null,
    });
  const marketReach =
    template !== "eu" ? (
      // Streams in after the CV itself: the market read never holds back the document.
      <Suspense fallback={null}>
        <CvMarketReach
          professionSlug={marketProfession}
          derived={!marketDeclaredProfession && !!marketProfession}
          provenSkillSlugs={marketProvenSkills}
          heldSkillSlugs={marketHeldSkills}
          locale={locale}
        />
      </Suspense>
    ) : null;

  // ONE presentation for every skill on this document: tiers from the
  // catalogue rows, free labels folded into the skill they already are or
  // into each other by case/diacritic variant, magnitude from the journal's
  // own figures (lib/cv-export/skill-presentation.ts).
  const presentation = presentSkills({
    tiers: tierSlugs,
    claims: cv.declaredClaims,
    practice: cv.skillPractice,
    nameOf: (slug) => tSkill(slug),
    claimNameOf: (label) => localizeCapabilityLabel(label, locale),
  });
  // A count we could not read is null (see lib/profile/trust-signals.ts). It
  // must never reach the page as a raw value: React renders null as an empty
  // box, and the compact path INTERPOLATES it, which printed the literal word
  // "null" onto a person's CV. An em dash in both places, and never a 0 -
  // this document is what they hand to an employer.
  const summary = [
    { key: "verifiedSkills", value: cv.signals.verifiedSkills, href: "#cv-skills" },
    { key: "managerConfirmations", value: cv.signals.managerConfirmations, href: "#cv-proof" },
    { key: "journalEntries", value: cv.signals.journalEntries, href: `/${locale}/dashboard/journal#journal-entries` },
  ].map((s) => ({ ...s, text: s.value === null ? "—" : String(s.value) }));
  // A brand-new CV has nothing to count. Three tiles reading "0" beside
  // "manager-confirmed" look like a result on a document handed to an
  // employer; the empty sentences further down already say what is missing
  // and where it will come from. An unread value (null) is NOT nothing: it
  // keeps the tiles, with its em dash.
  const summaryHasFigures = summary.some((s) => s.value !== 0);

  // ONE guard-pinned visibility decision — a section with no data does not
  // exist on the export (no empty headers on a printed CV).
  // Employment and placements print under separate headings. A student's real
  // placement belongs on the CV — it is simply not the same claim as a job.
  // A person's own fact opens where it is changed; on paper it is plain text
  // (ScreenLink), so no private address reaches whoever receives the PDF.
  const ownLink =
    "underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
  const pendingSpan = (p: { readonly from: string | null; readonly to: string | null }) =>
    p.from && p.to && p.from !== p.to
      ? `${formatUtcDate(p.from, locale)} – ${formatUtcDate(p.to, locale)}`
      : p.from
        ? (formatUtcDate(p.from, locale) ?? "")
        : t("durationPendingUndated");
  // Every record the all-time figures count, up to the same last day.
  const { todayIso, horizonIso } = await viewerWorkToday();
  const allTime = workPeriodBounds("all", todayIso, null, horizonIso);
  const allTimeRecordsHref = (review: "recorded" | "confirmed") =>
    journalRecordReviewHref(review, allTime);
  const ownRowLink = `${CARD_LINK_CLASS} hover:text-brand-blue`;
  // The journal files an undated entry under the day it was saved.
  const confirmedRecordHref = (c: { readonly entryDate: string | null; readonly entrySavedDay?: string | null }) => {
    const day = c.entryDate?.slice(0, 10) ?? c.entrySavedDay;
    return day
      ? `/${locale}/dashboard/journal?date=${day}#journal-entries`
      : `/${locale}/dashboard/journal#journal-entries`;
  };
  const employmentHistory = cv.workHistory.filter((e) => e.kind === "employment");
  const practiceHistory = cv.workHistory.filter((e) => e.kind === "practice");

  // WORK MILESTONES (FN-2.8): what the recorded work itself states, printed in
  // the achievements section beside the self-declared rows. The same reading
  // and wording as the profile's achievements block; an unread journal prints
  // no list here (the experience block already says what could not be read).
  const workMilestonesView = cv.workMilestones
    ? buildWorkMilestonesView(cv.workMilestones, {
        view: "own",
        t: (key, values) => tMilestones(key, values),
        skillName: (slug) => (tSkill.has(slug as never) ? tSkill(slug as never) : slug.replace(/[-_]+/g, " ")),
        formatDay: milestoneDayFormatter(locale),
        formatHours: fmtHours,
        hrefFor: ownWorkMilestoneHref,
        // The experience block of this document lists every organization
        // with its dates already.
        organizations: false,
      })
    : null;
  // A note about an unread part alone does not open the section.
  const hasWorkMilestones = workMilestonesHaveFacts(workMilestonesView);

  const visibility = cvSectionVisibility({
    professionalSummary: cv.professionalSummary,
    workHistoryCount: employmentHistory.length,
    practiceHistoryCount: practiceHistory.length,
    languagesCount: cv.languages.length,
    certificateDocsCount: cv.certificateDocs.length,
    drivingLicenceCategoriesCount: cv.drivingLicenceCategories.length,
    declaredCertificatesCount: cv.declaredCertificates.length,
    educationCount: cv.education.length,
    achievementsCount: cv.achievements.length,
    projectsCount: Math.max(cv.projects.length, cv.professionalExperience?.projects.length ?? 0),
    hasSalary:
      cv.privateDetails.pay !== null,
    hasAvailability:
      cv.privateDetails.availabilityStatus !== null ||
      cv.privateDetails.availableFrom !== null ||
      cv.privateDetails.willingToRelocate !== null ||
      cv.privateDetails.hasTransport !== null,
    // The actual on/off is the client-side checkbox (default OFF); the page
    // only prepares the rows when any private fact exists at all.
    includePrivateDetails: true,
  });

  // Professional FACTS under the person's own summary — deterministic
  // sentences from the canonical work-intelligence reading; nothing here is
  // written by a model and nothing appears for an unreadable journal.
  const fmtNum = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const facts = cv.professionalFacts;
  const factsSentences: string[] = [];
  if (facts) {
    const span =
      facts.firstMonth && facts.lastMonth
        ? facts.firstMonth === facts.lastMonth
          ? facts.firstMonth
          : `${facts.firstMonth} – ${facts.lastMonth}`
        : null;
    factsSentences.push(
      facts.hours <= 0
        ? // Entries that state no hours: said as entries, never "0 h".
          `${t("summary.journalEntries")}: ${facts.entries}${span ? ` (${span})` : ""}.`
      : span
        ? t("facts.recordedSpan", {
            hours: fmtNum.format(roundHours(facts.hours)),
            count: facts.entries,
            span,
          })
        : t("facts.recorded", {
            hours: fmtNum.format(roundHours(facts.hours)),
            count: facts.entries,
          }),
    );
    if (facts.confirmedHours > 0) {
      factsSentences.push(
        t("facts.confirmed", { hours: fmtNum.format(roundHours(facts.confirmedHours)) }),
      );
    }
    if (facts.contexts > 1) {
      factsSentences.push(t("facts.contexts", { count: facts.contexts }));
    }
    if (facts.topSkills.length > 0) {
      factsSentences.push(
        t("facts.topSkills", {
          list: facts.topSkills
            .map((s) => `${tSkill(s.slug)} (${percentOf(s.share)} %)`)
            .join(", "),
        }),
      );
    }
    if (facts.outputs.length > 0) {
      factsSentences.push(
        t("facts.outputs", {
          // The unit is named in the reader's language (the same catalogue
          // Work in numbers uses), falling back to the stored code.
          list: facts.outputs
            .map((o) => `${fmtNum.format(o.value)} ${tUnits.has(o.unit as never) ? tUnits(o.unit as never) : o.unit}`)
            .join(", "),
        }),
      );
    }
  }

  // What the saved private figures READ AS (owner #1689: "150–500 EUR/month"
  // printed as a fact). Screen-only sentences beside the section; the
  // printout carries the person's figures untouched.
  const priv = cv.privateDetails;
  const cardChecks = deriveWorkCardChecks(
    {
      pay: priv.pay,
      availabilityStatus: priv.availabilityStatus,
      availableFrom: priv.availableFrom,
    },
    (await viewerWorkToday()).todayIso,
  ).map((c) => ({
    fingerprint: c.fingerprint,
    text: t(`checks.${c.code}`, {
      min: c.salaryMin ?? "",
      max: c.salaryMax ?? "",
      date: c.availableFrom ?? "",
    }),
  }));

  // Pre-localised private-detail rows (only real saved facts become rows).
  const privateRows: { label: string; value: string }[] = [];
  if (priv.pay) {
    privateRows.push({ label: t("privateDetails.salary"), value: statedPayText(priv.pay, locale, tCard) });
  }
  if (priv.availabilityStatus) {
    const known = ["available", "busy", "unavailable"].includes(
      priv.availabilityStatus,
    );
    privateRows.push({
      label: t("privateDetails.availability"),
      value: known
        ? t(`privateDetails.status.${priv.availabilityStatus}`)
        : priv.availabilityStatus,
    });
  }
  if (priv.availableFrom) {
    privateRows.push({
      label: t("privateDetails.availableFrom"),
      value: formatUtcDate(priv.availableFrom, locale) ?? "",
    });
  }
  if (priv.willingToRelocate !== null) {
    privateRows.push({
      label: t("privateDetails.relocate"),
      value: priv.willingToRelocate
        ? t("privateDetails.yes")
        : t("privateDetails.no"),
    });
  }
  if (priv.hasTransport !== null) {
    privateRows.push({
      label: t("privateDetails.transport"),
      value: priv.hasTransport ? t("privateDetails.yes") : t("privateDetails.no"),
    });
  }

  // Template link helper — plain query links so the registry can grow.
  const templateHref = (id: string) =>
    `?template=${id}&tab=${activeBlock}${needParam ? `&need=${encodeURIComponent(needParam)}` : ""}`;

  // Block link helper (decision 0034): the same query links, plus `tab`.
  // Explicit tab addresses keep every block reachable when the entry view changes.
  const blockHref = (b: CvBlock) => {
    const q = new URLSearchParams();
    if (sp.template && !Array.isArray(sp.template)) q.set("template", sp.template);
    if (needParam) q.set("need", needParam);
    q.set("tab", b);
    const qs = q.toString();
    return qs ? `?${qs}` : "?";
  };
  // DIVISIONS (decision 0035): one per kind of work, from the person's whole
  // work model and the organization records in the one
  // history. Read only when the block is the one on screen; a failed read is
  // unknown, never "no divisions".
  const tDivisions = await getTranslations("leagues.person");
  const divisions =
    activeBlock === "divisions"
      ? derivePersonDivisions({
          wi: await loadOwnWorkIntelligence().catch(() => null),
          organizationHours: organizationHoursOf(cv.professionalExperience),
        })
      : null;
  // A block with nothing in it has no tab (no empty tabs).
  const blockHasContent: Record<CvBlock, boolean> = {
    overview: true,
    experience: true,
    // Any recorded work, or a history that could not be read (said there).
    divisions: cv.professionalExperience === null || cv.professionalExperience.lines.length > 0,
    projects: visibility.projects || visibility.achievements || hasWorkMilestones,
    photos: false,
    documents: visibility.education || visibility.languages || visibility.certificates || cardChecks.length > 0 || privateRows.length > 0,
    reviews: true,
  };
  const cvBlocks = CV_BLOCKS.filter((b) => blockHasContent[b]);

  const sectionTitle = compact
    ? "font-display text-base font-bold"
    : "font-display text-lg font-bold";
  const bodyText = compact ? "text-xs" : "text-sm";
  const pageGap = compact ? "gap-4" : "gap-6";

  // WORK → CONFIRMATION → HISTORY AS ONE CHAIN (premium Living CV,
  // 2026-09-29). Each confirmation row knows the engagement its entry was
  // recorded for, so it is printed UNDER that job as well as in the full
  // register below. Grouped here once; nothing is read or derived anew.
  const proofByEngagement = new Map<string, typeof cv.proof>();
  for (const row of cv.proof) {
    if (!row.engagementId) continue;
    const list = proofByEngagement.get(row.engagementId);
    if (list) list.push(row);
    else proofByEngagement.set(row.engagementId, [row]);
  }

  // AN ORGANIZATION WITHOUT A NAME THE PERSON NO LONGER WORKS WITH is called
  // so wherever its name would stand (owner 2026-11-15, #3356): renamed, never
  // hidden. Found through the one experience reading's roles (decision 0025);
  // the row's hours, dates and confirmations are untouched.
  const endedUnnamed = endedUnnamedOrganizationContexts(cv.professionalExperience?.roles);
  const orgSlotOf = (e: (typeof cv.workHistory)[number]): string | null =>
    e.orgName ?? (e.id && endedUnnamed.has(e.id) ? tJournal("unnamedOrganization.ended") : null);

  // One renderer for both history sections — employment and placements differ
  // in their HEADING, never in how a real engagement is described.
  const confirmationDateLabel = (c: (typeof cv.proof)[number]) =>
    tAck("confirmedAt", { date: formatUtcDate(c.confirmedAt, locale) ?? "—" });
  const confirmationDescription = (c: (typeof cv.proof)[number]) => {
    const role = tRel.has(c.confirmerRole) ? tRel(c.confirmerRole) : c.confirmerRole;
    const workDay = formatUtcDate(c.entryDate, locale);
    return workDay ? t("history.chain.confirmedBy", { role, date: workDay }) : [role, confirmationDateLabel(c)].join(" · ");
  };
  const historyItems = (rows: typeof cv.workHistory) =>
    rows.map((e, i) => {
      const confirmations = e.id ? (proofByEngagement.get(e.id) ?? []) : [];
      // THE NODE'S STANDING — said in words, never by colour alone:
      //   confirmed  = someone other than the person confirmed work here;
      //   recorded   = the person's own journal holds work here;
      //   stated     = the person states the job (a job needs no journal to
      //                be real — it is simply not yet backed by records).
      const standing: "confirmed" | "recorded" | "stated" = confirmations.some(
        (c) => !c.selfConfirmed,
      )
        ? "confirmed"
        : e.recorded && e.recorded.entries > 0
          ? "recorded"
          : "stated";
      const orgDisplay =
        orgSlotOf(e) ??
        (e.organizationType === "company"
          ? tRole("company")
          : e.organizationType === "agency"
            ? tRole("agency")
            : (e.title ??
              (tRel.has(e.relationship) ? tRel(e.relationship) : e.relationship)));
      const roleLabel = tRel.has(e.relationship)
        ? tRel(e.relationship)
        : e.relationship;
      // A job with no organization carries only what the person stated.
      const start = e.orgName ? formatUtcDate(e.startedAt, locale) : statedDateLabel(e.startedAt, "start", locale);
      const end = e.orgName ? formatUtcDate(e.endedAt, locale) : statedDateLabel(e.endedAt, "end", locale);
      const range =
        start && end
          ? `${start} – ${end}`
          : start && e.current
            ? `${start} – ${t("present")}`
            : (start ?? end ?? (e.current ? t("present") : ""));
      return (
        <li
          key={`${e.relationship}-${i}`}
          id={e.id ? `cv-history-${e.id}` : undefined}
          className="group/node relative flex scroll-mt-20 flex-col pb-4 pl-6 last:pb-0 print:pl-4"
          data-testid="cv-history-node"
          data-standing={standing}
        >
          {/* The spine: one continuous line through the person's history. */}
          <span
            aria-hidden
            className="absolute bottom-0 left-[5px] top-2 w-px bg-ink-600 group-last/node:hidden print:hidden"
          />
          <span
            aria-hidden
            className={`absolute left-0 top-1.5 size-[11px] rounded-full border-2 print:hidden ${
              standing === "confirmed"
                ? "border-trust-accent bg-trust-accent"
                : standing === "recorded"
                  ? "border-brand-cyan bg-brand-cyan/30"
                  : "border-dashed border-ink-500 bg-transparent"
            }`}
          />
          <span className={`font-display text-base font-semibold sm:text-lg ${bodyText}`}>
            <ScreenLink href={CV_EDITORS.history} className={`inline-flex min-h-11 items-center [overflow-wrap:anywhere] ${ownLink}`}>
              {orgDisplay}
            </ScreenLink>
          </span>
          <span className="text-xs text-text-secondary">
            {roleLabel}
            {range ? ` · ${range}` : ""}
          </span>
          <span
            className="mt-0.5 font-mono text-meta uppercase tracking-label text-text-muted"
            data-testid="cv-history-standing"
          >
            {t(`history.chain.${standing}`)}
          </span>
          {e.title && e.title !== orgDisplay ? (
            <span className="text-xs text-text-muted">{e.title}</span>
          ) : null}
          {e.operationsRole && e.operationsRole !== e.title ? (
            <span className="text-xs text-text-muted">{e.operationsRole}</span>
          ) : null}
          {e.projectName ? (
            <span className="text-xs text-text-muted" data-testid="cv-history-project">
              {t("history.project", { name: e.projectName })}
            </span>
          ) : null}
          {e.description ? (
            <p
              className={`mt-1 whitespace-pre-wrap leading-relaxed text-text-secondary ${bodyText}`}
              data-testid="cv-history-description"
            >
              {e.description}
            </p>
          ) : null}
          {/* The journal's own figures for THIS engagement — omitted when
              the journal was unreadable (unknown) and when it holds no entry
              for it (a job needs no journal to be real); the data attribute
              keeps the two apart for anyone reading the markup. */}
          {e.recorded && e.recorded.entries > 0 ? (
            <span
              className="mt-1 text-xs text-text-secondary"
              data-testid="cv-history-recorded"
            >
              {e.recorded.hours <= 0
                ? `${t("summary.journalEntries")}: ${e.recorded.entries}`
                : e.recorded.confirmedHours > 0
                ? t("history.recordedConfirmed", {
                    hours: fmtNum.format(roundHours(e.recorded.hours)),
                    confirmed: fmtNum.format(roundHours(e.recorded.confirmedHours)),
                    count: e.recorded.entries,
                  })
                : t("history.recorded", {
                    hours: fmtNum.format(roundHours(e.recorded.hours)),
                    count: e.recorded.entries,
                  })}
              {/* What the entries cover — the records' span, not the job's. */}
              {e.recorded.from && e.recorded.to ? (
                <span data-testid="cv-history-recorded-span">
                  {" · "}
                  {e.recorded.from === e.recorded.to
                    ? formatUtcDate(e.recorded.from, locale)
                    : `${formatUtcDate(e.recorded.from, locale)} – ${formatUtcDate(e.recorded.to, locale)}`}
                </span>
              ) : null}
            </span>
          ) : null}
          {/* The confirmations of THIS job's work — role and date only, the
              same honest qualifiers as the full register. */}
          {confirmations.length > 0 ? (
            <ul
              className="mt-1.5 flex flex-col gap-0.5 border-l border-ink-600 pl-2.5"
              data-testid="cv-history-confirmations"
            >
              {confirmations.slice(0, 3).map((c, ci) => (
                <li key={`${c.confirmedAt}-${ci}`} className="text-xs text-text-secondary">
                  {/* The journal files an undated entry under the day it was saved. */}
                  <ScreenLink
                    raw
                    href={confirmedRecordHref(c)}
                    className="inline-flex min-h-11 items-center underline-offset-2 hover:text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                    data-testid="cv-history-confirmation-day"
                  >
                    {confirmationDescription(c)}
                  </ScreenLink>
                  {c.automatic ? <span className="text-text-muted"> · {tTier("autoConfirmQualifier")}</span> : null}
                  {c.selfConfirmed ? <span className="text-text-muted"> · {tTier("selfConfirmQualifier")}</span> : null}
                </li>
              ))}
              {confirmations.length > 3 ? (
                <li className="text-xs text-text-muted">
                  <ScreenLink raw href="#cv-proof" className="inline-flex min-h-11 items-center underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue">
                    {t("history.chain.more", { count: confirmations.length - 3 })}
                  </ScreenLink>
                </li>
              ) : null}
            </ul>
          ) : null}
        </li>
      );
    });

  // LIVING CV STORY (screen-only overview): the SAME rows the register below
  // prints, re-read as a history that grows from work — relative work volume,
  // capability by what stands behind it, and where it goes next.
  const skillLabel = (slug: string) => (tSkill.has(slug as never) ? tSkill(slug as never) : slug);
  // THE PREMIUM LIVING CV (frozen design class 4e695e261, ported as grammar):
  // built ONLY from the fields this page already read; the register below
  // stays the printable document.
  const premiumHours = (h: number) =>
    formatDuration(roundHours(h), "hours", durationLocale(locale), { splitFractions: false });
  const professionNames = cv.professionSlugs
    .map((p) => professionDisplayName(p, (slug) => (tProf.has(slug) ? tProf(slug) : null)))
    .filter((v): v is string => !!v);
  const premiumFacts: PremiumCvFact[] = [];
  // ONE continuous professional history (decision 0025): the total first,
  // even when the person's journal is the only source —
  // every work hour once; the journal and organization figures stay beside
  // it as the two provenances it is made of.
  const experienceTotal = cv.professionalExperience?.hours ?? null;
  // ONE organization identity with a name history (decision 0025): the
  // business periods the person's own leadership lets them read. A record's
  // source label resolves to a stated PERIOD (never printed raw); a period the
  // owner states as the same legal entity is a FORMER NAME of the organization.
  const businessPeriods = (cv.professionalExperience?.roles ?? []).flatMap((r) => r.businessPeriods);
  const orgNameOfPeriod = new Map<string, string | null>();
  for (const r of cv.professionalExperience?.roles ?? []) {
    for (const p of r.businessPeriods) if (!orgNameOfPeriod.has(p.id)) orgNameOfPeriod.set(p.id, r.organizationName);
  }
  // SEPARATE LEGAL ENTITIES (owner 2026-10-17, final): a period that is a
  // former name bands as "Period: X"; any other relation is a separate legal
  // entity of the time — said so, with the organization that administers the
  // records today. The raw sheet label is never printed.
  const periodLabelOf = (sourceLabel: string): string | null =>
    periodBandOf(periodFor(sourceLabel, businessPeriods));
  const periodBandOf = (p: (typeof businessPeriods)[number] | null | undefined): string | null => {
    if (!p) return null;
    if (FORMER_NAME_RELATIONS.has(p.legalEntityRelation)) return tOrgHist("periodBand", { label: p.label });
    return tOrgHist("legalEntityBand", {
      label: p.legalEntityLabel ?? p.label,
      org: orgNameOfPeriod.get(p.id) ?? "—",
    });
  };
  // THE FACT STRIP (owner reference 2026-11-24): years, projects, hours —
  // all from the ONE experience reading (decision 0025). A fact that is not
  // known is not drawn: UNKNOWN is never 0, and nothing is estimated.
  const experience = cv.professionalExperience;
  const projectRecords = cvProjectRecords(experience?.projects ?? [], cv.proof);
  if (experience) {
    // The SPAN of the records, never "years of experience": `from`/`to` are
    // the first and latest recorded days, and the work between them may have
    // gaps (Codex P1 on #3782) — so the strip states the span as it is.
    const fromYear = experience.from?.slice(0, 4) ?? null;
    const toYear = (experience.to ?? experience.from)?.slice(0, 4) ?? null;
    if (fromYear && toYear && /^\d{4}$/.test(fromYear) && /^\d{4}$/.test(toYear))
      premiumFacts.push({
        value: fromYear === toYear ? fromYear : `${fromYear}–${toYear}`,
        label: tPremium("facts.span"),
        testid: "premium-cv-fact-span",
        href: blockHref("experience"),
        icon: CalendarRange,
      });
  }
  if (projectRecords.count > 0)
    premiumFacts.push({ value: String(projectRecords.count), label: tPremium("facts.projects"), testid: "premium-cv-fact-projects", href: blockHref("projects"), icon: Layers });
  // An unknown experience reading supplies no hours, even when a project has proof.
  if (experience && experience.hours !== null && experience.hours.total > 0) {
    premiumFacts.push({ value: hoursRangeText(experience.hours.range?.min, experience.hours.total, premiumHours, " – "), label: tPremium(experience.hours.organizationUnknown ? "facts.recorded" : "facts.experienceTotal"), testid: "premium-cv-fact-hours", href: blockHref("experience"), icon: Clock });
    if (experience.hours.journalConfirmed > 0)
      premiumFacts.push({ value: premiumHours(experience.hours.journalConfirmed), label: tPremium("facts.confirmed"), testid: "premium-cv-fact-confirmed-hours", href: blockHref("experience"), icon: BadgeCheck });
  }
  const confirmationLine = (c: (typeof cv.proof)[number]) =>
    [
      confirmationDescription(c),
      c.automatic ? tTier("autoConfirmQualifier") : null,
      c.selfConfirmed ? tTier("selfConfirmQualifier") : null,
    ].filter(Boolean).join(" · ");
  // THE HOURS IN ONE STATE, by the record that holds them: the person's journal
  // and the organizations' own records stay apart, each saying which it is.
  const hoursRowsOf = (state: CvEvidenceSlice["key"]) => hoursRowsInState(experience, state).map(({ line: l, hours }) => {
    const journal = l.source === "journal";
    const confirmations = journal && state === "confirmed"
      ? cv.proof.filter((c) => c.engagementId === l.engagementContextId && (c.projectId ?? null) === l.projectId)
      : [];
    const job = l.engagementContextId ? cv.workHistory.find((e) => e.id === l.engagementContextId) : undefined;
    const project = l.projectName ??
      (journal ? cv.proof.find((c) => c.projectTitle && (c.projectId ?? null) === l.projectId && (l.projectId || confirmations.includes(c))) : undefined)?.projectTitle ?? null;
    const title =
      l.organizationName ??
      job?.orgName ??
      (l.engagementContextId && endedUnnamed.has(l.engagementContextId) ? tJournal("unnamedOrganization.ended") : null) ??
      project ?? job?.title ?? l.place ?? l.label ??
      (journal && !l.engagementContextId ? tIntel("experience.personalRecords") : tPremium("untitled"));
    const span = [...new Set([formatUtcDate(l.from, locale), formatUtcDate(l.to, locale)])].filter(Boolean).join(" – ");
    // Entries that an organization's period already counts are not in these
    // hours, and the journal cannot leave them out: then the job is opened.
    const partlyCounted = journal && experience?.lines.some((o) =>
      o.source === "journal" && !o.counted && o.engagementContextId === l.engagementContextId && o.projectId === l.projectId);
    return {
      key: l.key,
      source: l.source,
      title,
      hours,
      shown: formatDuration(Math.round(hours * 100) / 100, "hours", durationLocale(locale), { splitFractions: false }),
      detail: [
        ...new Set([project, l.place]),
        l.periodLabel ? periodBandOf(businessPeriods.find((p) => p.label === l.periodLabel)) : null,
        span,
      ].filter((v) => v && v !== title).join(" · "),
      provenance: [
        tPremium(journal ? "facts.recorded" : "facts.organization"),
        confirmations.length > 0 && confirmations.every((c) => c.selfConfirmed) ? tTier("selfConfirmQualifier") : null,
        l.contested ? tOrgHist("contested") : null,
      ].filter(Boolean).join(" · "),
      href: !journal
        ? cv.organizationHistory?.length ? "/cv?tab=experience#cv-organization-history" : null
        : partlyCounted
          ? job ? `/cv?tab=experience#cv-history-${job.id}` : null
          : journalRecordReviewHref(state === "confirmed" ? "confirmed" : "actual", { ...allTime, work: l }),
    };
  });
  const confirmedHours = hoursRowsOf("confirmed");
  // Only a project page that already serves this person becomes a link.
  const openableProjects = new Set(
    projectRecords.count > 0 ? (await listWorkerProjects()).map((p) => p.projectId) : [],
  );
  const workedProjects = projectRecords.worked.map(({ project: p, title, confirmation, excludedHours }) => {
    const monthOf = (iso: string | null) => (iso ? formatUtcDate(iso, locale, { month: "short", year: "numeric" }) : null);
    const span = [...new Set([monthOf(p.from), monthOf(p.to)])].filter(Boolean).join(" – ");
    // Quarter hours stay exact, so the rows add up to the total above them.
    const exact = (h: number) => formatDuration(Math.round(h * 100) / 100, "hours", durationLocale(locale), { splitFractions: false });
    return {
      key: p.key,
      title: title ?? tIntel("experience.projectUnnamed"),
      href: openableProjects.has(p.projectId) ? `/${locale}/dashboard/projects/${p.projectId}` : null,
      detail: [p.organizationName, span].filter(Boolean).join(" · "),
      confirmation: confirmation ? confirmationLine(confirmation) : null,
      // With the total unknown, the same hour may stand in two records: no figure is given.
      hours: experience?.hours
        ? [
            p.totalHours > 0 ? exact(p.totalHours) : null,
            excludedHours > 0 ? `${exact(excludedHours)} (${tIntel("experience.notCountedTitle")})` : null,
          ].filter(Boolean).join(" · ") || tIntel("experience.rowNoHours")
        : null,
    };
  });
  const confirmedOnlyProjects = projectRecords.confirmedOnly.map(({ key, title, confirmation }) => ({
    key, title, confirmation: confirmationLine(confirmation),
    href: openableProjects.has(key) ? `/${locale}/dashboard/projects/${key}` : null,
  }));
  // Overview graphics are projections of the SAME skill presentation and
  // capacity-adjusted hours ledger. The full evidence register stays below.
  const overviewContexts = new Map(cv.workHistory.filter((context) => context.id).map((context) => [context.id, context]));
  const overviewSkills: CvSkillOverviewRow[] = presentation.groups
    .flatMap((group) => group.items)
    // The most used first, by whichever is larger: the time the journal gives
    // to the skill alone, or the time worked together with other work. Never their sum.
    // Skills without known time keep their order.
    .sort((a, b) => skillUseHours(b.practice) - skillUseHours(a.practice))
    .slice(0, 6)
    .map((item) => {
      const time = skillTimeReading(item.practice, cv.skillPractice !== null);
      const attributed = time.kind === "attributed";
      const involved = attributed || time.kind === "involvement_only" ? time.involvedHours : 0;
      const share = attributed && item.practice && Number.isFinite(item.practice.share)
        // The share is rounded to whole hundredths: 0 there means "too small to
        // draw", never "no time", so it has no bar and no percentage.
        && item.practice.share > 0 && item.practice.share <= 1 ? item.practice.share : null;
      // A sample belongs to this exact skill in the canonical journal reading.
      // Context descriptions and whole-project hours are never used as its proof.
      const sample = item.practice?.samples?.[0] ?? null;
      const contextIds = sample
        ? sample.engagementContextId ? [sample.engagementContextId] : []
        : item.practice?.contextIds?.slice(0, 3) ?? [];
      const contexts = contextIds.map((id) => overviewContexts.get(id)).filter((context) => context !== undefined);
      const contextNames = [...new Set(
        contexts
          .flatMap((context) => [context.projectName, context.orgName, context.title])
          .filter((value): value is string => !!value)
          .map(boundedContextLabel)
          .filter(Boolean),
      )].slice(0, 3);
      const context = contextNames.length > 0 ? tPremium("analytics.contextLabel") + ": " + contextNames.join(" · ") : null;
      const details = [
        item.practice && item.practice.entries > 0 ? t("skillEntries", { count: item.practice.entries }) : null,
        sample?.date ? formatUtcDate(sample.date, locale) : null,
        time.kind === "none" && item.kind === "catalog" && item.magnitude === "none" ? t("skillNoRecords") : null,
      ].filter((v): v is string => v !== null);
      return {
        key: item.key,
        name: item.name,
        level: item.tier === "confirmed" ? "confirmed" : item.tier === "evidence" ? "recorded" : "declared",
        connections: item.practice?.samples?.length
          ? item.practice.samples.map((work) => ({
              key: "entry:" + work.entryId,
              href: `/${locale}${journalRecordHref(work.entryId)}`,
              label: work.originalText,
              detail: work.originalText + (work.textTruncated ? "…" : ""),
              meta: work.date ? formatUtcDate(work.date, locale) ?? undefined : undefined,
            }))
          : contexts.map((work) => {
              const label = boundedContextLabel([work.projectName, work.title, work.orgName].filter(Boolean).join(" · "));
              return {
                key: "context:" + work.id,
                label: label || tPremium("analytics.contextLabel"),
                detail: tPremium("analytics.contextLabel"),
                href: `${blockHref("experience")}#cv-history-${work.id}`,
              };
            }),
        tier: item.tier === "self_stated" ? t("selfStatedTitle") : t(`tiers.${item.tier}`),
        activity: sample ? sample.originalText + (sample.textTruncated ? "…" : "") : null,
        // Without a sample the contexts themselves are the listed work.
        context: sample ? context : null,
        attributedHours: attributed ? premiumHours(time.attributedHours) : null,
        involvementHours: involved > 0 ? t("skillInvolvedHours", { hours: fmtHours(involved) }) : null,
        confirmation: attributed && time.confirmedHours > 0 ? tPremium("analytics.confirmedTime", { hours: premiumHours(time.confirmedHours) }) : null,
        detail: details.length > 0 ? details.join(" · ") : null,
        share,
        shareLabel: share === null ? null : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(share),
      };
    });
  const coverageNote = cv.journalCoverage?.truncated
    ? t("recordedHoursScopeTruncated", { count: cv.journalCoverage.entriesRead }) : null;
  const evidenceSlices: CvEvidenceSlice[] = experience?.hours !== null && experience?.ledger
    ? (["actual", "reported", "estimated", "confirmed"] as const).map((key) => ({
        key,
        label: tPremium(`analytics.states.${key}`),
        hours: experience.ledger.byState[key],
        value: premiumHours(experience.ledger.byState[key]),
        records: key === "confirmed" ? confirmedHours : hoursRowsOf(key),
      })) : [];
  const openPeriodNote = result.openRecordedPeriod ? t("organizationPeriodInProgress") : null;
  const evidenceScope = [
    experience?.hours?.organizationUnknown ? tIntel("experience.totalSubJournalOnly") : null,
    coverageNote,
    openPeriodNote,
  ].filter((v): v is string => v !== null);
  // SKILLS ARE LISTED ONCE (owner P0 2026-11-23): by the `cv-skills` section
  // below, through the ONE presentation (`presentSkills` above — claims folded
  // into the skill they already are, potential capabilities beside them). The
  // hero no longer carries a second list read straight from the raw tiers.
  const monthYear = (iso: string | null) =>
    iso ? (formatUtcDate(iso, locale, { month: "short", year: "numeric" }) ?? null) : null;
  // THE ENTRIES THE ENGAGEMENT LIST CANNOT SHOW (decision 0025, 2026-10-20):
  // an earlier legal entity of the continuing organization, and leadership held
  // without an employment engagement — from the ONE reading, never a second.
  const stops = experienceStopsOf(cv.professionalExperience);
  const roleLabel = (rel: string): string =>
    tLead.has(`role.${rel}` as never) ? tLead(`role.${rel}` as never) : tRel.has(rel) ? tRel(rel) : rel;
  const stopPeriod = (s: ExperienceStop): string => {
    const from = monthYear(s.from);
    const to = s.current ? tPremium("present") : monthYear(s.to);
    // Dates the statements do not give stay unknown — never invented.
    return from || to ? `${from ?? "…"} – ${to ?? "…"}` : tLead("notDocumented");
  };
  const stopSubtitle = (s: ExperienceStop): string | null =>
    [
      s.roles.length > 0 ? [...new Set(s.roles.map((r) => roleLabel(r.relationship)))].join(", ") : null,
      s.kind === "earlier_legal_entity"
        ? tOrgHist("legalEntityBand", { label: s.name ?? "—", org: s.administeredByName ?? "—" })
        : null,
    ]
      .filter((x): x is string => !!x)
      .join(" · ") || null;
  // ONE LINE OF THE "ORGANIZATIONS AND LEADERSHIP" LIST (decision 0025).
  type OrganizationRoleLine = {
    readonly key: string;
    readonly kind: ExperienceStop["kind"];
    readonly period: string;
    readonly title: string;
    readonly subtitle: string | null;
    readonly detail: string | null;
    readonly source: string;
    readonly level: "recorded" | "declared";
  };
  const stopEntry = (s: ExperienceStop): OrganizationRoleLine => ({
    key: s.key,
    kind: s.kind,
    period: stopPeriod(s),
    title: s.name ?? tPremium("untitled"),
    subtitle: stopSubtitle(s),
    detail: s.hours !== null ? tPremium("evidence.recorded", { hours: fmtNum.format(roundHours(s.hours)) }) : null,
    source: tPremium("source.organization"),
    level: "recorded",
  });
  // The leadership block lists CURRENT governing memberships only, so the
  // career journey adds the earlier legal entities AND every leadership stop
  // that block cannot show (an ended or engagement-only manager / owner role).
  // A current membership is the leadership block's and is not repeated there.
  const earlierEntityStops = stops.filter((s) => s.kind === "earlier_legal_entity");
  const uncoveredRoles = stops
    .filter((s) => s.kind === "organization")
    .flatMap((s) =>
      s.roles
        .filter((r) => !(r.source === "membership" && r.current))
        .map((r, i) => ({ stop: s, role: r, key: `${s.key}:${r.relationship}:${i}` })),
    );
  // The organizations-and-roles SECTION is the document's list (it prints;
  // the leadership block does not), so it carries every role. One entry PER
  // role, with that role's own dates and provenance — never an aggregate stop
  // that would date an ended 2020–2022 manager role and a current ownership
  // both "2020 – now": an engagement role is the person's own entry
  // (declared), a governing membership is the organization's record.
  const everyRole = stops
    .filter((s) => s.kind === "organization")
    .flatMap((s) => s.roles.map((r, i) => ({ stop: s, role: r, key: `${s.key}:${r.relationship}:${i}` })));
  const rolePeriod = (r: ExperienceStop["roles"][number]): string => {
    const from = monthYear(r.startedAt);
    const to = r.current ? tPremium("present") : monthYear(r.endedAt);
    return from || to ? `${from ?? "…"} – ${to ?? "…"}` : tLead("notDocumented");
  };
  const roleEntry = ({ stop, role, key }: (typeof everyRole)[number]): OrganizationRoleLine => ({
    key,
    kind: stop.kind,
    period: rolePeriod(role),
    title: stop.name ?? tPremium("untitled"),
    subtitle: roleLabel(role.relationship),
    detail: null,
    source: role.source === "membership" ? tPremium("source.organization") : tPremium("source.own"),
    level: role.source === "membership" ? "recorded" : "declared",
  });
  // EVERY JOB IS LISTED ONCE (owner P0 2026-11-23): the person's engagements
  // by the work-history sections, the organizations' records by their own
  // section, leadership and earlier legal entities here — never a second,
  // merged list of the same rows in the hero above them.
  const organizationRoleLines: OrganizationRoleLine[] = [
    ...earlierEntityStops.map(stopEntry),
    ...everyRole.map(roleEntry),
  ];

  // THE CAREER JOURNEY (Future Experience B, owner 2026-10-14): the SAME
  // rows the Living CV above lists, drawn as a route — engagements and
  // organization records as stops, skills as lines that stop only where the
  // journal links them. Screen-only; the lists stay the accessible equivalent.
  const yearOf = (iso: string | null) => (iso && /^\d{4}/.test(iso) ? iso.slice(0, 4) : null);
  const journeyMeta: Record<string, string> = {};
  const journey = deriveCareerJourney({
    todayIso,
    stations: [
      ...earlierEntityStops.map((s) => {
        journeyMeta[s.key] = [stopPeriod(s), s.hours ? premiumHours(s.hours) : null].filter(Boolean).join(" · ");
        return {
          key: s.key,
          title: s.name ?? tPremium("untitled"),
          subtitle: stopSubtitle(s),
          from: s.from,
          to: s.to,
          current: false,
          source: "organization" as const,
          level: "recorded" as JourneyLevel,
          contextId: null,
          hours: s.hours,
          confirmedHours: null,
        };
      }),
      ...uncoveredRoles.map(({ stop, role, key }) => {
        journeyMeta[key] = rolePeriod(role);
        return {
          key,
          title: stop.name ?? tPremium("untitled"),
          subtitle: roleLabel(role.relationship),
          from: role.startedAt,
          to: role.endedAt,
          current: role.current,
          source: (role.source === "membership" ? "organization" : "own") as "organization" | "own",
          level: (role.source === "membership" ? "recorded" : "declared") as JourneyLevel,
          // The engagement context ties journal-evidenced skills to this role.
          contextId: role.engagementContextId,
          hours: null,
          confirmedHours: null,
        };
      }),
      ...cv.workHistory.map((e, i) => {
        const heading = ownEngagementHeading({
          orgName: orgSlotOf(e),
          title: e.title,
          relationshipLabel: tRel.has(e.relationship) ? tRel(e.relationship) : e.relationship,
          practice: e.kind === "practice",
        });
        const rec = e.recorded && e.recorded.entries > 0 ? e.recorded : null;
        const key = `own:${e.id ?? i}`;
        const years = [yearOf(e.startedAt), e.current ? tJourney("now") : yearOf(e.endedAt)].filter(Boolean).join("–");
        journeyMeta[key] = [years, rec?.hours ? premiumHours(rec.hours) : null].filter(Boolean).join(" · ");
        return {
          key,
          ...heading,
          from: e.startedAt,
          to: e.endedAt,
          current: e.current,
          source: "own" as const,
          level: (rec && rec.confirmedHours > 0 ? "confirmed" : rec ? "recorded" : "declared") as JourneyLevel,
          contextId: e.id,
          hours: rec?.hours ?? null,
          confirmedHours: rec?.confirmedHours ?? null,
        };
      }),
      ...(cv.organizationHistory ?? []).map((h) => {
        const key = `org:${h.key}`;
        const hours = h.dayHours ?? h.periodHours;
        journeyMeta[key] = [[yearOf(h.from), yearOf(h.to)].filter(Boolean).join("–"), hours ? premiumHours(hours) : null]
          .filter(Boolean)
          .join(" · ");
        return {
          key,
          title: h.project ?? h.place ?? h.organizationName ?? tPremium("untitled"),
          subtitle: h.organizationName ?? null,
          from: h.from,
          to: h.to,
          current: false,
          source: "organization" as const,
          level: (h.proof.includes("INDEPENDENTLY_VERIFIED") || h.proof.includes("EMPLOYER_CONFIRMED")
            ? "confirmed"
            : "recorded") as JourneyLevel,
          contextId: null,
          hours,
          confirmedHours: null,
        };
      }),
    ],
    skills: (["confirmed", "evidence", "declared"] as const).flatMap((tier) =>
      cv.tiers[tier].map((slug) => ({
        slug,
        tier,
        attributedHours: cv.skillPractice?.[slug]?.attributedHours ?? 0,
        confirmedHours: cv.skillPractice?.[slug]?.confirmedHours ?? 0,
        firstWorkedDay: cv.skillPractice?.[slug]?.firstWorkedDay ?? null,
        lastWorkedDay: cv.skillPractice?.[slug]?.lastWorkedDay ?? null,
      })),
    ),
    practice: cv.skillPractice
      ? Object.fromEntries(Object.entries(cv.skillPractice).map(([slug, f]) => [slug, { contextIds: f.contextIds ?? [] }]))
      : null,
    horizon: cv.growthAdjacent ?? [],
  });
  // The overview's timeline: the same stops, running ones first, then the latest.
  // A stop opens its own row in the lists below.
  const journeyStopHash = (key: string) =>
    key.startsWith("own:")
      ? cv.workHistory.some((e) => key === `own:${e.id}`) ? `#cv-history-${key.slice(4)}` : "#cv-work-history"
      : key.startsWith("org:") ? "#cv-organization-history" : "#cv-organizations-roles";
  const overviewStops = [...journey.stations]
    .sort((a, b) => Number(b.current) - Number(a.current) || b.endDay - a.endDay || b.startDay - a.startDay)
    .slice(0, 5)
    .map((stop) => ({
      key: stop.key,
      title: stop.title,
      href: `${blockHref("experience")}${journeyStopHash(stop.key)}`,
      subtitle: stop.subtitle,
      meta: journeyMeta[stop.key] || null,
      level: stop.level,
      levelLabel: tJourney(`level.${stop.level}`),
    }));
  const overviewLink =
    "inline-flex min-h-11 items-center text-sm font-medium text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
  const journeyLabels: CareerJourneyLabels = {
    title: tJourney("title"),
    summary: tJourney("summary"),
    now: tJourney("now"),
    gap: tJourney("gap"),
    horizon: tJourney("horizon"),
    derived: tJourney("derived"),
    linksUnknown: tJourney("linksUnknown"),
    journalUnknown: tHomeTrace("journalUnknown"),
    level: { confirmed: tJourney("level.confirmed"), recorded: tJourney("level.recorded"), declared: tJourney("level.declared") },
    showAll: tJourney("showAll"),
    skill: Object.fromEntries(journey.lines.map((l) => [l.slug, skillLabel(l.slug)])),
    horizonItem: journey.horizon.map((h) => ({
      name: tProf.has(h.professionId) ? tProf(h.professionId) : h.professionId,
      detail: tJourney("horizonDetail", {
        shared: h.sharedSkills.length,
        total: h.sharedSkills.length + h.missingSkills.length,
        confirmed: h.confirmedShared,
      }),
    })),
    stationMeta: journeyMeta,
  };

  // The page's one <main> landmark (WCAG 2.4.1 bypass blocks): /cv renders
  // outside the dashboard chrome, which is what supplies <main> elsewhere.
  return (
    <main className="cv-doc min-h-screen bg-ink-900 px-4 py-6 text-text-primary sm:px-6 sm:py-8 print:p-0">
      {/* Wide on screen (the reference's 1440 layout); the printed document
          keeps its reading width. */}
      <div className={`mx-auto flex max-w-3xl flex-col lg:max-w-6xl print:max-w-3xl ${pageGap}`}>
        {/* Screen-only toolbar — never printed. */}
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <Link
            href="/dashboard/profile"
            className="-my-2 inline-flex min-h-11 items-center text-sm font-medium text-brand-blue hover:underline"
            data-testid="cv-back-link"
          >
            {t("back")}
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            {/* Template registry (§10): one link per registered template. */}
            <span className="text-xs text-text-muted">{t("templates.label")}:</span>
            {CV_TEMPLATES.map((tpl) => (
              <a
                key={tpl.id}
                href={templateHref(tpl.id)}
                className={chipLinkClassName(template === tpl.id)}
                aria-current={template === tpl.id ? "page" : undefined}
                data-testid={`cv-template-${tpl.id}`}
              >
                {template === tpl.id ? <Check aria-hidden className="h-4 w-4 shrink-0 text-brand-blue" /> : null}
                {t(`templates.${tpl.id}`)}
              </a>
            ))}
            {/* The Living CV's own header carries Download CV; the EU format
                has no hero, so its toolbar keeps it. */}
            {template === "eu" ? <PrintButton label={t("print")} tone="primary" className="min-h-11" /> : null}
          </div>
        </div>

        {/* Tailored-mode honest fallback notes — screen-only (the printed CV
            in fallback IS the standard CV; no note needed on paper). */}
        {tailored && tailored.kind === "not-visible" ? (
          <Notice tone="warning" className="print:hidden" testId="cv-tailored-not-visible">
            {t("tailored.notVisible")}
          </Notice>
        ) : null}
        {tailored && tailored.kind === "no-structure" ? (
          <Notice tone="warning" className="print:hidden" testId="cv-tailored-no-structure">
            {t("tailored.noStructure")}
          </Notice>
        ) : null}

        {/* The EU-format export is a VIEW over the SAME `cv` object — a
            different document for a different reader, never a second store of
            the person (§4B). Everything below this branch is the platform's
            own layout. */}
        {template === "eu" ? (
          <EuFormatCv
            doc={resolveEuFormatDocument(buildEuFormatCv(cv), {
              relationship: (slug) => (tRel.has(slug) ? tRel(slug) : slug),
              educationType: (slug) => tEduTypes(slug),
              skill: (slug) => tSkill(slug),
              profession: (slug) => tProf(slug),
              // The same name the standard template and the profile show, in the
              // reader's language.
              language: (code) => spokenLanguageName(code, locale),
              certificateType: (slug) =>
                tDocTypes.has(slug) ? tDocTypes(slug) : slug,
              // The on-screen CV labels a declared certificate; the EU CV
              // keeps the same label instead of printing it like a document.
              declaredCertificate: t("declaredCertHint"),
              date: (iso, precision) => recordedDateLabel(iso, locale, precision),
              statedDate: (iso, edge) => statedDateLabel(iso, edge, locale),
              present: t("present"),
              periodWords,
              earlierEntity: (s) => {
                const line = stopEntry(s);
                return { heading: line.title, subheading: line.subtitle, note: line.detail };
              },
              // Organization-provided history: the SAME composition the
              // on-screen CV uses, so the two documents never disagree.
              organizationHistory: (e) => {
                const l = organizationHistoryLines(e, {
                  t: (k, v) => tOrgHist(k as never, v as never),
                  h: (k, v) => tHistCtx(k as never, v as never),
                  role: (s) => (tEvRole.has(s as never) ? tEvRole(s as never) : null),
                  sourceKind: (s) => (tEvKind.has(s as never) ? tEvKind(s as never) : null),
                  relationship: (s) => (tEvRel.has(s as never) ? tEvRel(s as never) : null),
                  hours: (n) => fmtHours(n),
                  date: (iso) => formatUtcDate(iso, locale),
                });
                return {
                  heading: l.heading,
                  subheading: l.subheading,
                  period: l.period,
                  note:
                    [
                      ...l.details.map((d) => `${d.term}: ${d.value}`),
                      ...l.proof.map((p) => p.text),
                      ...(l.contested ? [tOrgHist("contested")] : []),
                    ].join(" · ") || null,
                };
              },
            })}
            labels={{
              documentTitle: t("templates.eu"),
              notAnOfficialEuropass: t("euFormat.notOfficial"),
              nameNotProvided: t("nameNotProvided"),
              personal: t("euFormat.personal"),
              workExperience: t("euFormat.workExperience"),
              organizationHistory: tOrgHist("title"),
              organizationHistoryNote: tOrgHist("note"),
              educationAndTraining: t("euFormat.educationAndTraining"),
              personalSkills: t("euFormat.personalSkills"),
              languages: t("languagesTitle"),
              languagesSelfStated: t("languagesSelfStated"),
              jobRelatedSkills: t("euFormat.jobRelatedSkills"),
              drivingLicences: t("drivingLicences"),
              additionalInformation: t("euFormat.additionalInformation"),
              summary: t("summaryTitle"),
              generatedAt: `${t("generatedAt")}: ${generatedAt}`,
              tiers: {
                confirmed: t("tiers.confirmed"),
                evidence: t("tiers.evidence"),
                declared: t("tiers.declared"),
              },
            }}
          />
        ) : (
          <>
        {/* Player-card style header — identity + honest counters. */}
        {template !== "eu" ? (
          <PremiumLivingCv
            name={cv.personName.trim() && cv.personName.trim() !== "—" ? cv.personName : t("nameNotProvided")}
            eyebrow={professionNames.length > 0 ? professionNames.join(" · ") : tPremium("eyebrowFallback")}
            /* Overview introduces the person; the Experience block retains
               the full printable summary without repeating it on screen. */
            summary={activeBlock === "overview" ? cv.professionalSummary : null}
            facts={premiumFacts}
            portraitUrl={identityFacts.portraitUrl}
            initials={playerInitials(cv.personName)}
            countryCode={identityFacts.countryCode}
            countryName={identityFacts.countryCode ? countryDisplayName(identityFacts.countryCode, locale) : null}
            languages={cv.languages.map((l) => l.lang.toUpperCase())}
            editors={{
              photo: `/${locale}${CV_EDITORS.photo}`,
              profession: `/${locale}${CV_EDITORS.profession}`,
              summary: `/${locale}${CV_EDITORS.summary}`,
              languages: `/${locale}${CV_EDITORS.languages}`,
              country: `/${locale}${CV_EDITORS.workFacts}`,
            }}
            /* Own CV: recording work is the person's next step, so the
               journal is one tap from the Overview (every worker surface
               shows the way to the journal, journal-reach R-1). */
            actions={
              <>
                <Link
                  href="/dashboard/journal"
                  className="inline-flex min-h-11 items-center justify-center rounded-full border border-ink-500 bg-ink-800 px-4 text-sm font-medium text-text-primary transition-colors hover:border-brand-blue hover:bg-ink-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
                  data-testid="cv-record-work"
                >
                  {tMyZone("recordWork.title")}
                </Link>
                <PrintButton label={t("print")} tone="primary" className="min-h-11" />
              </>
            }
          />
        ) : null}

        {template !== "eu" ? <CvHashToBlock active={activeBlock} /> : null}
        {template !== "eu" ? (
          <CvBlockTabs
            active={activeBlock}
            blocks={cvBlocks}
            hrefFor={blockHref}
            labelFor={(b) => t(`blocks.${b}`)}
            ariaLabel={tPremium("eyebrowFallback")}
          />
        ) : null}

        <CvTabPanel block="overview" active={activeBlock}>
          {activeBlock === "overview" ? (
            <div className="grid min-w-0 gap-5 print:hidden">
              <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] [&>*:only-child]:col-span-full">
                <CvSkillOverview
                  title={t("skills")}
                  attributedLabel={tPremium("analytics.attributedTime")}
                  activityLabel={tPremium("analytics.activityLabel")}
                  locale={locale}
                  basis={coverageNote}
                  rows={overviewSkills}
                  action={<a href={`${blockHref("experience")}#cv-skills`} className={overviewLink}>{t("blocks.experience")} →</a>}
                />
                <CvEvidenceMix
                  title={tPremium("analytics.evidenceTitle")}
                  locale={locale}
                  total={experience?.hours !== null ? experience?.ledger.total ?? 0 : 0}
                  totalValue={hoursRangeText(experience?.hours?.range?.min, experience?.ledger.total ?? 0, premiumHours, " – ")}
                  totalLabel={tPremium("facts.experienceTotal")}
                  slices={evidenceSlices}
                  scope={evidenceScope}
                  action={<a href={blockHref("experience")} className={overviewLink}>{t("blocks.experience")} →</a>}
                />
              </div>
              <div className="grid min-w-0 items-start gap-5 empty:hidden lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] [&>*:only-child]:col-span-full">
                {visibility.projects ? (
                  <CvProjectCards
                    title={t("projectsTitle")}
                    projects={workedProjects.map((p) => ({ ...p, href: p.href ?? `${blockHref("projects")}#cv-projects` }))}
                    action={<a href={blockHref("projects")} className={overviewLink}>{t("blocks.projects")} →</a>}
                  />
                ) : null}
                <CvTimeline
                  title={tJourney("title")}
                  stops={overviewStops}
                  action={<a href={blockHref("experience")} className={overviewLink}>{t("blocks.experience")} →</a>}
                />
              </div>
              {marketReach}
              <OrganizationsLeadership locale={locale} variant="cv" />
            </div>
          ) : null}
        </CvTabPanel>

        <CvTabPanel block="experience" active={activeBlock}>
        {/* Keep leadership facts and organization-history doors in Experience.
            Inactive panels still render children, so only the active block reads them. */}
        {activeBlock === "experience" ? <OrganizationsLeadership locale={locale} /> : null}
        {/* THE CAREER JOURNEY — screen-only route over the same rows. */}
        {template !== "eu" ? <CareerJourneyMap journey={journey} labels={journeyLabels} stopHref={Object.fromEntries(journey.stations.map((s) => [s.key, journeyStopHash(s.key)]))} /> : null}

        {/* WHERE YOUR WORK IS ASKED FOR (#4040): the CV's door to the market
            map and the filtered opportunities board. Screen-only; only the
            active block reads it. */}
        {activeBlock === "experience" ? marketReach : null}

        {/* THE SHARED CONSEQUENCE TRACE (owner 2026-10-14 §4): the same
            chains the home draws, here only the work that feeds this CV —
            recorded → confirmed → Living CV → matching. Screen-only. */}
        {template !== "eu" ? (
          <div className="print:hidden">
            <HomeTrace locale={toActiveLocale(locale)} surface="cv" />
          </div>
        ) : null}

        {/* On screen the name and professions live in the hero above (this
            header keeps them for PRINT); with no tailored basis and no
            figures, the screen was left an empty bordered box reading only
            "Mano CV" (design audit 2026-11-22). It is then print-only. */}
        <header
          className={`rounded-xl border-2 border-ink-500 ${compact ? "p-4" : "p-6"} ${
            template !== "eu" && !tailoredOk && !summaryHasFigures ? "hidden print:block" : ""
          }`}
          data-testid="cv-document-header"
        >
          <p className="font-mono text-meta uppercase tracking-widest text-text-muted">
            {t("pageTitle")}
          </p>
          {/* With the premium hero on screen the name and professions are
              already its h1 + eyebrow: here they stay for PRINT only (the
              hero is print:hidden), so the screen never shows them twice. */}
          <h1 className={`mt-1 font-display font-bold tracking-tight ${compact ? "text-2xl" : "text-3xl"} ${template !== "eu" ? "hidden print:block" : ""}`}>
            {cv.personName.trim() && cv.personName.trim() !== "—" ? (
              cv.personName
            ) : (
              <span className="italic text-text-muted" data-testid="cv-name-missing">
                {t("nameNotProvided")}
              </span>
            )}
          </h1>
          {cv.professionSlugs.length > 0 ? (
            <p className={`mt-1 text-sm text-text-secondary ${template !== "eu" ? "hidden print:block" : ""}`} data-testid="cv-professions">
              {cv.professionSlugs
                .map((p) => {
                  // Registry professions are named by the catalogue; the
                  // person's own words print exactly as they wrote them.
                  const name = professionDisplayName(p, (slug) =>
                    tProf.has(slug) ? tProf(slug) : null,
                  );
                  return name
                    ? `${name}${p.isPrimary ? ` · ${t("primary")}` : ""}`
                    : null;
                })
                .filter((v): v is string => !!v)
                .join(" · ")}
            </p>
          ) : null}
          {/* Tailored badge + §19 basis — prints WITH the highlight (a
              highlight may never appear without its basis). */}
          {tailoredOk ? (
            <div className="mt-2 flex flex-col gap-0.5" data-testid="cv-tailored-basis">
              <p className="font-mono text-meta uppercase tracking-widest text-text-muted">
                {t("tailored.badge")}
                {tailoredOk.roleText
                  ? ` — ${t("tailored.forNeed", { role: tailoredOk.roleText })}`
                  : ""}
              </p>
              <p className="text-xs text-text-secondary">
                {t("tailored.basis", {
                  matched: tailoredOk.fit.matchedTotal,
                  needTotal: tailoredOk.fit.needTotal,
                  confirmed: tailoredOk.fit.matchedConfirmed,
                })}
              </p>
            </div>
          ) : null}
          {!summaryHasFigures ? null : !compact ? (
            <dl className="mt-4 grid min-w-0 sm:grid-cols-3 sm:gap-3" data-testid="cv-summary">
              {summary.map((s) => (
                <div
                  key={s.key}
                  className="relative flex min-h-11 min-w-0 items-center justify-between gap-3 border-ink-600 py-2 max-sm:border-b max-sm:last:border-b-0 sm:block sm:rounded-lg sm:border sm:p-3 sm:text-center"
                >
                  <dt className="min-w-0 hyphens-auto break-words text-sm text-text-secondary sm:text-meta sm:uppercase sm:tracking-wide sm:text-text-muted">
                    {t(`summary.${s.key}`)}
                  </dt>
                  <dd className="shrink-0 font-display text-xl font-bold tabular-nums sm:mt-1 sm:text-2xl">
                    {s.value !== null && s.value > 0 ? (
                      <ScreenLink raw href={s.href} className={CARD_LINK_CLASS} aria-label={`${t(`summary.${s.key}`)}: ${s.text}`}>
                        {s.text}
                      </ScreenLink>
                    ) : (
                      s.text
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-3 text-xs text-text-secondary" data-testid="cv-summary">
              {summary
                .map((s) => `${t(`summary.${s.key}`)}: ${s.text}`)
                .join(" · ")}
            </p>
          )}
        </header>

        {/* SECTION JUMP replaced by the block tabs (decision 0034): every
            section is reached by its tab, each with its own address. */}

        {/* Built-from explainer — screen-only, standard template only (the
            compact template keeps the screen dense too). */}
        {!compact ? (
          <section
            className="rounded-lg border border-ink-600 bg-ink-800 px-4 py-3 print:hidden"
            data-testid="cv-built-from"
          >
            {/* Reference, not content: collapsed by default so the CV itself
                comes first; one tap opens how it is built. */}
            <details className="group">
              <summary className="-my-1.5 flex min-h-11 cursor-pointer list-none items-center text-sm text-text-secondary hover:text-text-primary [&::-webkit-details-marker]:hidden">
                <span aria-hidden className="mr-1.5 inline-block transition-transform group-open:rotate-90">›</span>
                {t("builtFrom.lead")}
              </summary>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-text-secondary">
                <li>{t("builtFrom.profile")}</li>
                <li>{t("builtFrom.skills")}</li>
                <li>{t("builtFrom.records")}</li>
              </ul>
              <p className="mt-2 text-xs text-text-muted" data-testid="cv-built-from-privacy">
                {t("builtFrom.privacy")}
              </p>
            </details>
          </section>
        ) : null}

        {/* Professional summary — self-written, omitted when empty (the
            cv.professionalSummary read model already nulls empty text; the
            guard pins this exact conditional). */}
        {cv.professionalSummary ? (
          <section id="cv-summary-section" className="flex flex-col gap-2 scroll-mt-20" data-testid="cv-summary-section">
            <h2 className={sectionTitle}>{t("summaryTitle")}</h2>
            <p className={`whitespace-pre-wrap leading-relaxed text-text-secondary ${bodyText}`}>
              <ScreenLink href={CV_EDITORS.summary} className={`inline-flex min-h-11 items-center ${ownLink}`}>
                {cv.professionalSummary}
              </ScreenLink>
            </p>
          </section>
        ) : null}

        {/* Professional FACTS — the deterministic paragraph under (never in
            place of) the person's own words: recorded hours, span, places,
            the skills that take most of the recorded work, outputs in their
            recorded units. Omitted when the journal was unreadable or empty. */}
        {factsSentences.length > 0 ? (
          <section
            /* The summary anchor belongs to whichever block actually renders.
               With no self-written summary this facts paragraph IS the
               summary section, so it carries the id; with one, the block
               above already does and this must not duplicate it. */
            id={!cv.professionalSummary ? "cv-summary-section" : undefined}
            className="flex flex-col gap-1 scroll-mt-20"
            data-testid="cv-professional-facts"
          >
            {!cv.professionalSummary ? (
              <h2 className={sectionTitle}>{t("summaryTitle")}</h2>
            ) : null}
            <p className={`leading-relaxed text-text-secondary ${bodyText}`}>
              {factsSentences.join(" ")}
            </p>
            <p className="text-xs text-text-muted">{t("facts.source")}</p>
          </section>
        ) : null}

        {/* Work history — engagement_contexts (self-stated history, never an
            external verification); omitted entirely when empty. */}
        {visibility.workHistory ? (
          <section
            id="cv-work-history"
            className="flex flex-col gap-3 scroll-mt-20"
            data-testid="cv-work-history"
          >
            <h2 className={sectionTitle}>{t("workHistoryTitle")}</h2>
            <ul className="flex flex-col">
              {historyItems(employmentHistory)}
            </ul>
          </section>
        ) : null}

        {/* Practice and volunteering — real engagements at real organizations
            that are NOT employment. A separate heading is the whole point: a
            student's placement counts as experience without being claimed as
            a job. Omitted entirely when the person has none. */}
        {visibility.practiceHistory ? (
          <section
            id="cv-practice-history"
            className="flex flex-col gap-3 scroll-mt-20"
            data-testid="cv-practice-history"
          >
            <h2 className={sectionTitle}>{t("practiceHistoryTitle")}</h2>
            <ul className="flex flex-col">
              {historyItems(practiceHistory)}
            </ul>
          </section>
        ) : null}

        {/* ORGANIZATIONS AND LEADERSHIP (decision 0025, 2026-10-20): earlier
            legal entities and leadership held without an employment
            engagement — their own entries, from the one reading: one line
            per earlier entity and one per role, each dated by its own role
            and naming its provenance. Omitted when there is none. */}
        {organizationRoleLines.length > 0 ? (
          <section
            id="cv-organizations-roles"
            className="flex flex-col gap-3 scroll-mt-20"
            data-testid="cv-organizations-roles"
          >
            <h2 className={sectionTitle}>{tLead("eyebrow")}</h2>
            <ul className="flex flex-col gap-2">
              {organizationRoleLines.map((l) => (
                <li key={l.key} className={bodyText} data-testid="cv-organization-role" data-kind={l.kind} data-level={l.level}>
                  <span className="font-semibold text-text-primary">{l.title}</span>
                  {l.subtitle ? <span className="text-text-secondary"> · {l.subtitle}</span> : null}
                  <span className="text-text-muted"> · {l.period}</span>
                  {l.detail ? <span className="text-text-muted"> · {l.detail}</span> : null}
                  <span className="text-text-muted"> · {l.source}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Work history SUPPLIED BY ORGANIZATIONS - imported records with the
            work behind the hours (project, client, capacity, source, proof
            facts). Its own group, apart from the person's own history: not
            self-declared, not independently verified. Omitted when the ledger
            holds none or could not be read (null = unknown, never "none"). */}
        {cv.organizationHistory && cv.organizationHistory.length > 0 ? (
          <CvOrganizationHistory
            entries={cv.organizationHistory}
            headingClassName={sectionTitle}
            bodyClassName={bodyText}
            periodLabelOf={periodLabelOf}
          />
        ) : null}

        </CvTabPanel>
        <CvTabPanel block="documents" active={activeBlock}>
        {/* Education — self-declared entries; slug labels from i18n. */}
        {visibility.education ? (
          <section id="cv-education" className="flex flex-col gap-2 scroll-mt-20" data-testid="cv-education">
            <h2 className={sectionTitle}>{t("educationTitle")}</h2>
            <ul className="flex flex-col gap-2">
              {cv.education.map((e, i) => {
                const range = statedIntervalLabel(
                  e.startYear == null ? null : String(e.startYear),
                  e.endYear == null ? null : String(e.endYear),
                  e.isCurrent,
                  periodWords,
                );
                return (
                  <li key={i} className="relative flex min-h-11 flex-col border-l-2 border-ink-600 pl-3" data-testid="cv-education-row">
                    <span className={`font-semibold ${bodyText}`}>
                      <ScreenLink href={CV_EDITORS.education} className={ownRowLink}>
                        {e.institutionName}
                      </ScreenLink>
                    </span>
                    <span className="text-xs text-text-secondary">
                      {tEduTypes(e.educationTypeSlug)}
                      {e.programOrField ? ` · ${e.programOrField}` : ""}
                      {range ? ` · ${range}` : ""}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="text-meta text-text-muted" data-testid="cv-education-self-stated">{t("educationSelfStated")}</p>
          </section>
        ) : null}

        {/* Languages — self-stated CEFR facts (worker_languages). */}
        {visibility.languages ? (
          <section id="cv-languages" className="flex flex-col gap-2 scroll-mt-20" data-testid="cv-languages">
            <h2 className={sectionTitle}>{t("languagesTitle")}</h2>
            <div className="flex flex-wrap gap-1.5">
              {cv.languages.map((l) => (
                <ScreenLink
                  key={l.lang}
                  href={CV_EDITORS.languages}
                  className="inline-flex min-h-11 items-center rounded-full border border-ink-500 bg-ink-700 px-3 py-0.5 text-xs text-text-secondary hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                  paperClassName="rounded-full border border-ink-500 px-3 py-0.5 text-xs print:inline-flex"
                >
                  {/* In the reader's language, as on the EU template and the
                      profile; the code only when no name is known. */}
                  {spokenLanguageName(l.lang, locale)}{" "}
                  · {l.level}
                </ScreenLink>
              ))}
            </div>
            <p className="text-meta text-text-muted">{t("languagesSelfStated")}</p>
          </section>
        ) : null}

        </CvTabPanel>
        <CvTabPanel block="reviews" active={activeBlock}>
        {/* RECOGNISED BY - an independent assessor's decision (evidence class
            assessor_recognition). Renders only when a current skill or
            profession recognition exists; never a score, never "verified". */}
        {cvProfileId ? <RecognisedByBlock profileId={cvProfileId} variant="cv" locale={locale} /> : null}

        </CvTabPanel>
        <CvTabPanel block="documents" active={activeBlock}>
        {/* Certificates & licences — document inventory rows (READY +
            unexpired), driving licence categories, and text-declared
            certificates (always labelled declared, never verified). */}
        {visibility.certificates ? (
          <section id="cv-certificates" className="flex flex-col gap-2 scroll-mt-20" data-testid="cv-certificates">
            <h2 className={sectionTitle}>{t("certificatesTitle")}</h2>
            <ul className="flex flex-col gap-1.5">
              {cv.certificateDocs.map((d, i) => (
                <li key={`doc-${i}`} className={`relative flex min-h-11 flex-wrap items-center gap-2 print:min-h-0 ${bodyText}`}>
                  <ScreenLink href={CV_EDITORS.documents} className={`font-medium ${ownRowLink}`} paperClassName="font-medium print:inline">
                    {tDocTypes(d.typeSlug)}
                  </ScreenLink>
                  {d.country ? (
                    <span className="text-xs text-text-secondary">{d.country}</span>
                  ) : null}
                  {d.validUntil ? (
                    <span className="text-xs text-text-muted">
                      {t("validUntil")}: {formatUtcDate(d.validUntil, locale)}
                    </span>
                  ) : null}
                  {/* A held document is not a reviewed one. Without this the
                      row sat unqualified directly above declared certificates
                      that ARE labelled unverified, and the contrast alone
                      claimed a review that may never have happened. */}
                  {d.reviewerVerified ? null : (
                    <span className="text-meta uppercase tracking-wide text-text-muted">
                      {t("documentSelfSuppliedHint")}
                    </span>
                  )}
                </li>
              ))}
              {cv.drivingLicenceCategories.length > 0 ? (
                <li className={`relative flex min-h-11 flex-wrap items-center gap-2 print:min-h-0 ${bodyText}`} data-testid="cv-driving-licences">
                  <ScreenLink href={CV_EDITORS.workFacts} className={`font-medium ${ownRowLink}`} paperClassName="font-medium print:inline">
                    {t("drivingLicences")}
                  </ScreenLink>
                  <span className="text-xs text-text-secondary">
                    {cv.drivingLicenceCategories.join(", ")}
                  </span>
                </li>
              ) : null}
              {cv.declaredCertificates.map((c, i) => (
                <li
                  key={`decl-${i}`}
                  className={`relative flex min-h-11 flex-wrap items-center gap-2 print:min-h-0 ${bodyText}`}
                  data-testid="cv-declared-certificate-row"
                >
                  <ScreenLink href={CV_EDITORS.achievements} className={`font-medium ${ownRowLink}`} paperClassName="font-medium print:inline">
                    {c.title}
                  </ScreenLink>
                  {c.achievedAt ? (
                    <span className="text-xs text-text-secondary">
                      {formatUtcDate(c.achievedAt, locale, { year: "numeric" })}
                    </span>
                  ) : null}
                  <span className="text-meta uppercase tracking-wide text-text-muted" data-testid="cv-declared-certificate-label">
                    {t("declaredCertHint")}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        </CvTabPanel>
        <CvTabPanel block="experience" active={activeBlock}>
        {/* Skills by honest tier — tailored mode only REORDERS (matched
            first) and highlights; nothing is added or hidden. */}
        <section id="cv-skills" className="flex flex-col gap-4 scroll-mt-20" data-testid="cv-skills">
          <h2 className={sectionTitle}>{t("skills")}</h2>
          {/* Recorded work behind the skills (issue #1689): the SAME figures
              the journal's "work in numbers" shows, through the one canonical
              work-time rule. Null (unreadable) renders nothing — never a zero
              that reads as "no work". */}
          {cv.recordedHoursTotal !== null && (
            <p className="text-meta text-text-muted" data-testid="cv-recorded-hours">
              {cv.recordedHoursTotal > 0
                ? <ScreenLink href={allTimeRecordsHref("recorded")} className={`inline-flex min-h-11 items-center ${ownLink}`}>{`${t("recordedHours", {
                    hours: fmtHours(cv.recordedHoursTotal),
                    // Unreadable is not zero: an em dash, as in the summary
                    // tiles above, never "0 h confirmed".
                    confirmed:
                      cv.recordedHoursConfirmed === null
                        ? "—"
                        : fmtHours(cv.recordedHoursConfirmed),
                  })} ${
                    cv.journalCoverage?.truncated
                      ? t("recordedHoursScopeTruncated", {
                          count: cv.journalCoverage.entriesRead,
                        })
                      : t("recordedHoursScope")
                  }`}</ScreenLink>
                : cv.journalCoverage && cv.journalCoverage.entriesRead > 0
                  ? <ScreenLink href={allTimeRecordsHref("recorded")} className={`inline-flex min-h-11 items-center ${ownLink}`} data-testid="cv-journal-without-hours">
                      {`${t("summary.journalEntries")}: ${cv.journalCoverage.entriesRead}`}
                      <span className="print:hidden">{` · ${tJournal("skillFilterClear")}`}</span>
                      {coverageNote ? ` · ${coverageNote}` : ""}
                    </ScreenLink>
                  : t("recordedHoursNone")}
            </p>
          )}
          {/* Real work a manager confirmed, as a FACT (entries over distinct
              work days). Shown only when it exists — never a "0", never a
              score, and not a skill certification. */}
          {cv.confirmedWorkTotals !== null && cv.confirmedWorkTotals.entries > 0 && (
            <p
              className="text-meta text-text-muted"
              data-testid="cv-confirmed-work"
              data-entries={cv.confirmedWorkTotals.entries}
              data-days={cv.confirmedWorkTotals.days}
            >
              <ScreenLink href={allTimeRecordsHref("confirmed")} className={`inline-flex min-h-11 items-center ${ownLink}`}>
                {t("confirmedWorkFact", {
                  entries: cv.confirmedWorkTotals.entries,
                  days: cv.confirmedWorkTotals.days,
                })}
              </ScreenLink>
            </p>
          )}
          {/* Work the CLIENT accepted - its own fact, beside (never inside) the
              employer-confirmed figure; not a skill certification and not a
              payment record. Shown only when it exists. */}
          {cv.clientAcceptedEntries !== null && cv.clientAcceptedEntries > 0 && (
            <p
              className="text-meta text-text-muted"
              data-testid="cv-client-accepted-work"
              data-entries={cv.clientAcceptedEntries}
            >
              {t("clientAcceptedWorkFact", { entries: cv.clientAcceptedEntries })}
            </p>
          )}
          {/* ONE continuous professional history (decision 0025): the
              all-time total — every work hour once over the journal and the
              organization history — with what was listed but not added.
              A personal journal needs neither a workplace nor approval. */}
          {experienceTotal !== null && experienceTotal.total > 0 && (
              <p
                className="text-meta text-text-muted"
                data-testid="cv-professional-experience-total"
                data-total-hours={experienceTotal.total}
                data-journal-hours={experienceTotal.journal}
                data-organization-hours={experienceTotal.organizationDays + experienceTotal.organizationPeriods}
                data-not-counted-hours={experienceTotal.notCounted}
                data-range-min={experienceTotal.range?.min ?? ""}
              >
                {/* Same-day records that may be the same work: the total is
                    said as a range, never one falsely precise figure and never
                    "counted once" (owner 2026-12-05). */}
                {experienceTotal.organizationDays + experienceTotal.organizationPeriods === 0
                  ? `${premiumHours(experienceTotal.total)} ${tPremium(experienceTotal.organizationUnknown ? "facts.recorded" : "facts.experienceTotal")}`
                  : experienceTotal.range
                  ? t("professionalExperienceTotalRange", {
                      min: fmtHours(experienceTotal.range.min),
                      max: fmtHours(experienceTotal.range.max),
                      hours: fmtHours(experienceTotal.mayOverlap),
                      journal: fmtHours(experienceTotal.journal),
                      organization: experienceTotal.organizationUnknown ? "—" : fmtHours(experienceTotal.organizationDays + experienceTotal.organizationPeriods),
                    })
                  : t("professionalExperienceTotal", {
                      total: fmtHours(experienceTotal.total),
                      journal: fmtHours(experienceTotal.journal),
                      organization: experienceTotal.organizationUnknown ? "—" : fmtHours(experienceTotal.organizationDays + experienceTotal.organizationPeriods),
                    })}
                {experienceTotal.organizationUnknown ? ` ${tIntel("experience.totalSubJournalOnly")}` : ""}
                {experienceTotal.notCounted > 0
                  ? ` ${t("professionalExperienceNotCounted", { hours: fmtHours(experienceTotal.notCounted) })}`
                  : ""}
              </p>
            )}
          {openPeriodNote && (
            <p className="text-sm text-text-secondary print:hidden" data-testid="cv-period-in-progress">
              {openPeriodNote}
            </p>
          )}
          {/* SEP-7: work an organization recorded with NO stated duration —
              the work is shown, its length "to be confirmed"; never 0 h and
              never in the total above. */}
          {(cv.professionalExperience?.durationPending ?? []).map((p, group) => {
            const listed = durationPendingPage(p.items ?? [], group, sp.pending);
            return (
            <details
              key={p.key}
              id={`cv-duration-pending-${group}`}
              open={listed.asked}
              className="text-meta text-text-muted"
              data-testid="cv-duration-pending"
              data-records={p.records}
            >
              <summary className="min-h-11 cursor-pointer content-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue print:min-h-0 print:list-none">
                {t("durationPending", {
                  organization: p.organizationName ?? t("durationPendingUnnamed"),
                  records: p.records,
                  span: pendingSpan(p),
                })}
                {p.periodLabel ? ` · ${p.periodLabel}` : ""}
              </summary>
              <ul className="flex flex-col gap-1 pb-2 pl-4 print:hidden">
                {listed.rows.map((r) => (
                  <li key={r.id} data-testid="cv-duration-pending-record">
                    {[pendingSpan(r), r.project, r.place].filter(Boolean).join(" · ")}
                  </li>
                ))}
                {listed.rest > 0 ? (
                  <li>
                    <a
                      href={`${blockHref("experience")}&pending=${listed.nextParam}#cv-duration-pending-${group}`}
                      className={`inline-flex min-h-11 items-center ${ownLink}`}
                      data-testid="cv-duration-pending-more"
                    >
                      {tMilestones("more", { count: listed.rest })}
                    </a>
                  </li>
                ) : null}
              </ul>
            </details>
            );
          })}
          {/* The organization's own hour records (owner §19) — the second
              ledger, named beside the journal figure and added to nothing:
              an hour record proves attendance, not a skill. Shown only when
              it holds hours; null (unreadable) renders nothing. */}
          {/* #2169 (owner 2026-10-09): a period record an imported document
              stated ("800 h, 2025-06 – 2025-11") counts in the all-time
              figure without an invoice or a confirmation, and is named as a
              period total — never split into days. */}
          {cv.organizationRecordedHours !== null && cv.organizationRecordedHours.totalHours > 0 && (
            <p
              className="text-meta text-text-muted"
              data-testid="cv-organization-recorded-hours"
              data-hours={cv.organizationRecordedHours.hours}
              data-period-hours={cv.organizationRecordedHours.periodHours}
              data-total-hours={cv.organizationRecordedHours.totalHours}
            >
              {cv.organizationRecordedHours.periodHours > 0
                ? t("organizationRecordedHoursWithPeriods", {
                    total: fmtHours(cv.organizationRecordedHours.totalHours),
                    hours: fmtHours(cv.organizationRecordedHours.hours),
                    days: cv.organizationRecordedHours.days,
                    periodHours: fmtHours(cv.organizationRecordedHours.periodHours),
                    from: formatUtcDate(cv.organizationRecordedHours.from, locale) ?? "",
                    to: formatUtcDate(cv.organizationRecordedHours.to, locale) ?? "",
                    approved: fmtHours(cv.organizationRecordedHours.approvedHours),
                  })
                : t("organizationRecordedHours", {
                    hours: fmtHours(cv.organizationRecordedHours.hours),
                    days: cv.organizationRecordedHours.days,
                    imported: fmtHours(cv.organizationRecordedHours.importedHours),
                    approved: fmtHours(cv.organizationRecordedHours.approvedHours),
                  })}
            </p>
          )}
          {/* Skills as ONE presentation (owner defects C + D, 2026-09-12):
              evidence tier first, then magnitude; a free-label claim that
              is a catalogued skill the person already holds is folded INTO
              that skill (once, with the skill's hours); case/diacritic
              variants of a label are one item that names its variants.
              Nothing is written — the rows stay as saved. Tailored mode
              only REORDERS within a tier (matched first). */}
          {presentation.groups.map((group) => {
            const tier = group.tier;
            const catalogSlugs = group.items
              .map((i) => i.slug)
              .filter((s): s is string => s !== null);
            const { ordered } =
              tier === "self_stated"
                ? { ordered: [] as string[] }
                : orderSkillsForNeed(catalogSlugs, (slug) => slug, matchedSlugs);
            const orderIndex = new Map(ordered.map((slug, i) => [slug, i]));
            const items =
              tier === "self_stated"
                ? group.items
                : [...group.items].sort(
                    (a, b) =>
                      (orderIndex.get(a.slug ?? "") ?? 0) - (orderIndex.get(b.slug ?? "") ?? 0),
                  );
            return (
              <div key={tier} className="flex flex-col gap-1.5" data-testid={`cv-tier-${tier === "self_stated" ? "declared" : tier}`}>
                <p className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                  {tier === "self_stated" ? t("selfStatedTitle") : t(`tiers.${tier}`)}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {items.map((item) => {
                    const slug = item.slug;
                    const matched = slug !== null && matchedSlugs.has(slug);
                    const facts = item.practice;
                    const hours = facts?.attributedHours ?? 0;
                    const confirmed = facts?.confirmedHours ?? 0;
                    // P0-B: the skill's own hours and the time it was involved
                    // in but the records cannot attribute to it are two
                    // readings, stated apart, never summed (skillTimeReading).
                    const time = skillTimeReading(facts, cv.skillPractice !== null);
                    const involvedHours =
                      time.kind === "attributed" || time.kind === "involvement_only" ? time.involvedHours : 0;
                    return (
                      <span
                        key={item.key}
                        className={`relative inline-flex min-h-11 flex-col justify-center rounded-md border hover:border-brand-blue print:min-h-0 ${
                          tier === "self_stated"
                            ? "border-dashed border-ink-500 bg-transparent text-text-muted"
                            : TIER_STYLES[tier]
                        } ${MAGNITUDE_STYLES[item.magnitude]} ${
                          matched ? "ring-2 ring-brand-blue" : ""
                        }`}
                        data-testid={matched ? "cv-skill-matched" : undefined}
                        data-skill-slug={slug ?? undefined}
                        data-entries={facts?.entries ?? 0}
                        data-hours={hours}
                        data-shared-hours={involvedHours}
                        data-magnitude={item.magnitude}
                        data-variants={item.variants.length}
                        title={matched ? t("tailored.matchedTag") : undefined}
                      >
                        <span className="flex items-baseline gap-1">
                          {/* A skill with records opens those records; one
                              without opens where it is added or removed. */}
                          <ScreenLink
                            href={
                              slug !== null && facts && facts.entries > 0
                                ? `/dashboard/journal?skill=${encodeURIComponent(slug)}#journal-entries`
                                : CV_EDITORS.skills
                            }
                            className={ownRowLink}
                          >
                            {item.name}
                          </ScreenLink>
                          {item.variants.length > 1 ? (
                            <span
                              className="text-meta text-text-muted"
                              data-testid="cv-skill-variants"
                              title={item.variants.join(" · ")}
                            >
                              · {t("variantsFolded", { count: item.variants.length })}
                            </span>
                          ) : null}
                          {item.kind === "claim" && item.claimOrigin === "journal" ? (
                            <span
                              className="text-meta text-text-muted"
                              data-testid="cv-claim-from-journal"
                            >
                              · {t("claimFromJournal")}
                            </span>
                          ) : null}
                        </span>
                        {hours > 0 && slug !== null ? (
                          // The chip names its base in words (re-audit F12):
                          // which of the hours a manager confirmed and which
                          // are the person's own record — never a bare number.
                          <span
                            className="tabular-nums text-meta text-text-muted"
                            title={t("skillHoursHint")}
                            data-testid={`cv-skill-hours-${slug}`}
                            data-confirmed-hours={confirmed}
                          >
                            {confirmed > 0
                              ? t("skillHoursConfirmed", {
                                  hours: fmtHours(hours),
                                  confirmed: fmtHours(confirmed),
                                })
                              : t("skillHoursOwn", {
                                  hours: fmtHours(hours),
                                })}
                            {facts?.recordedShare !== undefined && facts.recordedShare > 0
                              ? ` · ${t("skillShare", { share: Math.round(facts.recordedShare * 100) })}`
                              : ""}
                            {facts && facts.entries > 0
                              ? ` · ${t("skillEntries", { count: facts.entries })}`
                              : ""}
                            {involvedHours > 0 ? (
                              <span
                                className="block"
                                title={t("skillInvolvedHoursHint")}
                                data-testid={`cv-skill-involved-hours-${slug}`}
                                data-involved-hours={involvedHours}
                              >
                                {t("skillInvolvedHoursAlso", { hours: fmtHours(involvedHours) })}
                              </span>
                            ) : null}
                          </span>
                        ) : involvedHours > 0 && slug !== null ? (
                          <span
                            className="tabular-nums text-meta text-text-muted"
                            title={t("skillInvolvedHoursHint")}
                            data-testid={`cv-skill-involved-hours-${slug}`}
                            data-involved-hours={involvedHours}
                          >
                            {t("skillInvolvedHours", { hours: fmtHours(involvedHours) })}
                            {facts && facts.entries > 0
                              ? ` · ${t("skillEntries", { count: facts.entries })}`
                              : ""}
                          </span>
                        ) : tier !== "self_stated" && item.magnitude === "none" ? (
                          <span className="text-meta text-text-muted" data-testid="cv-skill-no-records">
                            {t("skillNoRecords")}
                          </span>
                        ) : null}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {presentation.visible === 0 ? (
            <p className={`text-text-muted ${bodyText}`}>
              {t("skillsEmpty")}{" "}
              {/* The next step, on screen only: an empty skills block is a
                  newcomer's first CV state and must not be a dead end. */}
              <Link
                href="/dashboard/profile?tab=skills"
                className="font-medium text-brand-blue hover:underline print:hidden"
                data-testid="cv-skills-empty-cta"
              >
                {t("skillsEmptyCta")}
              </Link>
            </p>
          ) : null}
          {/* Possible capabilities (decision 0023) — the person's own view
              only: a hypothesis is labelled as one and never printed onto
              the document an employer receives. */}
          {potentialCapabilities.length > 0 ? (
            <div
              className="flex flex-col gap-1.5 print:hidden"
              data-testid="cv-potential"
              data-evidence-state="potential"
            >
              <h3 className="text-meta font-medium text-text-secondary">{tIntel("potentialTitle")}</h3>
              <p className="text-meta leading-relaxed text-text-muted">{tIntel("potentialHint")}</p>
              <ul className="flex flex-col gap-1.5">
                {potentialCapabilities.map((p) => (
                  <li
                    key={p.slug}
                    className="relative flex min-h-11 flex-col gap-0.5 rounded-md border border-dashed border-border-subtle px-3 py-2"
                    data-testid={`cv-potential-${p.slug}`}
                  >
                    <span className="text-support font-medium text-text-primary">
                      <ScreenLink href={CV_EDITORS.skills} className={ownRowLink}>{skillLabel(p.slug)}</ScreenLink>
                    </span>
                    <span className="text-meta text-text-muted">
                      {tIntel("potentialFrom", { skills: p.fromSlugs.map(skillLabel).join(", ") })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        </CvTabPanel>
        <CvTabPanel block="projects" active={activeBlock}>
        {/* EVERY project the one experience reading knows, as many as the header
            counts, with its organization, dates and hours; a confirmed one says
            when. Confirmed titles with no project behind them keep their row. */}
        {visibility.projects ? (
          <section id="cv-projects" className="flex flex-col gap-2 scroll-mt-20" data-testid="cv-projects">
            <h2 className={sectionTitle}>{t("projectsTitle")}</h2>
            <p className="text-meta text-text-muted">{t("projectsHint")}</p>
            <ul className="flex flex-col gap-1">
              {workedProjects.map((p) => (
                <li key={p.key} className={`relative flex min-h-11 flex-wrap items-baseline justify-between gap-x-3 border-b border-ink-600 py-2 print:min-h-0 ${bodyText}`} data-testid="cv-project-row">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-medium">
                      {p.href ? (
                        <ScreenLink raw href={p.href} className={ownRowLink}>
                          {p.title}
                        </ScreenLink>
                      ) : (
                        p.title
                      )}
                    </span>
                    {p.detail ? <span className="block text-xs text-text-muted">{p.detail}</span> : null}
                    {p.confirmation ? <span className="block text-xs text-text-secondary">{p.confirmation}</span> : null}
                  </span>
                  {p.hours ? <span className="text-xs tabular-nums text-text-secondary">{p.hours}</span> : null}
                </li>
              ))}
              {confirmedOnlyProjects.map((p) => (
                <li key={p.key} className={`relative min-h-11 print:min-h-0 ${bodyText}`}>
                  <span className="font-medium">
                    {p.href ? <ScreenLink raw href={p.href} className={ownRowLink}>{p.title}</ScreenLink> : p.title}
                  </span>
                  <span className="block text-xs text-text-secondary">{p.confirmation}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Achievements — self-declared unless a REAL confirmation set the
            manager flag (which the app itself can never write). */}
        {visibility.achievements || hasWorkMilestones ? (
          <section id="cv-achievements" className="flex flex-col gap-2 scroll-mt-20" data-testid="cv-achievements">
            <h2 className={sectionTitle}>{t("achievementsTitle")}</h2>
            {/* Inside an open section a note about an unread part shows on
                screen; the block keeps it off paper. */}
            {workMilestonesView ? <WorkMilestones view={workMilestonesView} testId="cv-work-milestones" printAll /> : null}
            {visibility.achievements ? (
              <ul className="flex flex-col gap-1.5">
                {cv.achievements.map((a, i) => (
                  <li
                    key={i}
                    className="relative flex min-h-11 flex-col print:min-h-0"
                    data-testid="cv-achievement-row"
                    data-standing={a.confirmedByManager ? "confirmed" : "declared"}
                  >
                    <span className={`font-medium ${bodyText}`}>
                      <ScreenLink href={CV_EDITORS.achievements} className={ownRowLink}>
                        {a.title}
                      </ScreenLink>
                      <span className="ml-2 text-meta uppercase tracking-wide text-text-secondary">
                        {a.confirmedByManager ? t("confirmedByManager") : tAchievements("declaredBadge")}
                      </span>
                    </span>
                    {a.achievedAt || a.description ? (
                      <span className="text-xs text-text-secondary">
                        {[
                          formatUtcDate(a.achievedAt, locale),
                          a.description,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        </CvTabPanel>
        <CvTabPanel block="reviews" active={activeBlock}>
        {/* Confirmed Work Proof — real confirmations only; role, never name. */}
        <section id="cv-proof" className="flex flex-col gap-2 scroll-mt-20" data-testid="cv-proof">
          <h2 className={sectionTitle}>{t("proofTitle")}</h2>
          {confirmedHours.length > 0 ? (
            <ul className="flex flex-col" data-testid="cv-confirmed-hours">
              {confirmedHours.map((r) => (
                <li
                  key={r.key}
                  className={`relative flex min-h-11 items-baseline justify-between gap-3 border-b border-ink-600 py-2 print:min-h-0 ${bodyText}`}
                  data-testid="cv-confirmed-hours-row"
                  data-source={r.source}
                  data-hours={r.hours}
                >
                  <span className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
                    <span className="font-medium">
                      {r.href ? <ScreenLink href={r.href} className={ownRowLink}>{r.title}</ScreenLink> : r.title}
                    </span>
                    {r.detail ? <span className="text-xs text-text-secondary">{r.detail}</span> : null}
                    <span className="text-xs text-text-muted">{r.provenance}</span>
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">{r.shown}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {cv.proof.length === 0 ? (
            confirmedHours.length > 0 ? null : <p className={`text-text-muted ${bodyText}`}>{t("proofEmpty")}</p>
          ) : (
            <table className={`w-full border-collapse ${bodyText}`}>
              <thead>
                <tr className="border-b-2 border-ink-500 text-left">
                  <th className="py-1.5 pr-3 font-semibold">{t("proofDate")}</th>
                  <th className="py-1.5 pr-3 font-semibold">{t("proofProject")}</th>
                  <th className="py-1.5 font-semibold">{t("proofRole")}</th>
                </tr>
              </thead>
              <tbody>
                {cv.proof.map((row, i) => (
                  <tr key={`${row.confirmedAt}-${i}`} className="border-b border-ink-600">
                    <td className="py-1.5 pr-3">
                      <ScreenLink raw href={confirmedRecordHref(row)} className={`inline-flex min-h-11 items-center ${ownLink}`}>
                        {formatUtcDate(row.entryDate, locale) ?? confirmationDateLabel(row)}
                      </ScreenLink>
                    </td>
                    <td className="py-1.5 pr-3">{row.projectTitle ?? "—"}</td>
                    <td className="py-1.5">
                      {tRel.has(row.confirmerRole)
                        ? tRel(row.confirmerRole)
                        : row.confirmerRole}
                      {/* W6 slice 1: automatic never renders identically. */}
                      {row.automatic ? (
                        <span
                          className="text-text-muted"
                          data-testid="cv-proof-auto-confirm-qualifier"
                        >
                          {" "}· {tTier("autoConfirmQualifier")}
                        </span>
                      ) : null}
                      {/* EVID-2: a self-confirmation is real, and it is not an
                          employer's word. It is labelled here rather than
                          hidden, so this document cannot present the worker's
                          own attestation as somebody else's. */}
                      {row.selfConfirmed ? (
                        <span
                          className="text-text-muted"
                          data-testid="cv-proof-self-confirm-qualifier"
                        >
                          {" "}· {tTier("selfConfirmQualifier")}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        </CvTabPanel>
        <CvTabPanel block="documents" active={activeBlock}>
        {/* Salary + availability — per-export opt-in (default OFF, never
            persisted). The checkbox never prints; the section prints only
            when the worker ticked it for THIS export. */}
        {cardChecks.length > 0 ? (
          <WorkCardPlausibilityNote
            items={cardChecks}
            eyebrow={t("checks.eyebrow")}
            keepLabel={t("checks.keep")}
            correctLabel={t("checks.correct")}
            correctHref={WORK_CARD_EDITOR_HREF}
          />
        ) : null}

        <CvPrivateDetails
          toggleLabel={t("privateDetails.toggle")}
          title={t("privateDetails.title")}
          rows={privateRows}
          editHref={CV_EDITORS.workFacts}
        />

        </CvTabPanel>
        <CvTabPanel block="divisions" active={activeBlock}>
          {divisions !== null ? (
            <PersonDivisionsBlock
              reading={divisions}
              locale={locale}
              t={tDivisions}
              estimatedLabel={tPremium("analytics.states.estimated")}
              activityName={(key) => (tProf.has(key) ? tProf(key) : key)}
              historyHref={`${blockHref("experience")}#cv-work-history`}
            />
          ) : null}
        </CvTabPanel>
        {/* Footer — generation date only (quiet UI: no verification process note). */}
        <footer className="mt-2 border-t border-ink-600 pt-3 text-xs text-text-muted">
          <p>
            {t("generatedAt")}: {generatedAt}
          </p>
        </footer>
          </>
        )}
      </div>
    </main>
  );
}
