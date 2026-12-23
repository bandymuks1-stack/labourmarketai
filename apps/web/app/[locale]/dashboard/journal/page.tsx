import { redirect } from "next/navigation";
import { Suspense } from "react";
import { CalendarDays, Images, NotebookPen } from "lucide-react";
import { withHistoricalOrgNames } from "@/lib/company/historical-org-names";
import { WORK_EXPERIENCE_HREF } from "@/lib/worker/editor-anchor";
import { orgDisplayName } from "@/lib/company/org-display";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { TelemetryView } from "@/components/app/telemetry-view";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { JOURNAL_REVIEW_DECISIONS } from "@/lib/notifications/events";
import { findHistoricalJournalReviewEntry } from "@/lib/notifications/message-coalescing";
import {
  JournalEntryComposer,
  type JournalEngagement,
} from "@/components/app/journal-entry-composer";
import { readActiveProjectsByOrg } from "@/lib/journal/project-attribution-read";
import { projectsForContext } from "@/lib/journal/project-attribution";
import { JournalEntryRow } from "@/components/app/journal-entry-row";
import { EvidenceChain } from "@/components/app/work-world/evidence-chain";
import { deriveEvidenceChain } from "@/lib/evidence/evidence-chain";
import { buildEvidenceChainLabels } from "@/lib/evidence/evidence-chain-labels";
import {
  EvidenceState,
  PlaceTimeStamp,
  WorkSpine,
} from "@/components/app/work-world/primitives";
import {
  evidenceStandingOfVerification,
  spineNodeSolid,
} from "@/lib/journal/work-verification-standing";
import {
  WORKSPACE_ACCENT_DOT,
  WORKSPACE_PERSONAL_DOT,
} from "@/components/app/conversation/chat/workspace-chip";
import { workspaceAccentIndex } from "@/lib/company/organization-switch";
import {
  activeOrganizationOf,
  orderContextsForChoice,
  resolveEngagementContext,
} from "@/lib/journal/engagement-context-selection";
import {
  composeDistinctEngagementLabels,
  unnamedOrganizationKind,
} from "@/lib/journal/engagement-label";
import { detectUnrecordedHours } from "@/lib/journal/unrecorded-hours";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { JournalEntryEditLauncher } from "@/components/app/journal-entry-edit-launcher";
import {
  EvidenceStatusStrip,
  type EvidenceStatus,
} from "@/components/app/evidence-status-strip";
import { durationLocale, formatDuration } from "@/lib/journal/format-duration";
import { groupLinkedSkillIdsByEntry } from "@/lib/journal/journal-entry-skills";
import { buildEntrySkillSources } from "@/lib/journal/entry-skill-source";
import { readWorkerEntrySkillLinks } from "@/lib/journal/entry-skill-link-read";
import {
  deriveWorkVerificationState,
  type VerifierContextFacts,
} from "@/lib/journal/work-verification-state";
import {
  listJournalEntries,
  listOwnJournalEntriesByIds,
  type JournalEntryListRow,
} from "@/lib/journal/journal-list-core";
import { buildEntryDetectedSignals } from "@/lib/journal/entry-detected-signals";
import { pendingEntryCandidates } from "@/lib/journal/entry-pending-candidates";
import { listActiveJournalTemplates } from "@/lib/journal/journal-templates";
import { SKILL_HINTS_LT } from "@/lib/structuring/keywords";
import { buildEditingEntry } from "@/lib/journal/edit-entry";
import { readModuleFieldValues } from "@/lib/journal/journal-module-fields";
import { readOwnOccupationPath } from "@/lib/journal/journal-occupation-path";
import { PROFESSIONAL_HISTORY_RELATIONSHIPS } from "@/lib/player-card/work-history-model";
import {
  deriveIndependentReviewResult,
  deriveReviewResult,
  deriveReviewTimeline,
  isSelfConfirmedOnly,
} from "@/lib/journal/review-status";
import {
  CorrectionProvenanceLine,
  EvidenceDecisionTimeline,
} from "@/components/app/evidence-decision-timeline";
import { EntryReviewPanel } from "@/components/app/entry-review-panel";
import { readEntryReviewStates } from "@/lib/journal/counterparty-review";
import { readOwnUnconfirmedEntryIds } from "@/lib/journal/organization-approvals";
import { REVIEW_ACCESS_HELP } from "@/lib/journal/review-scope";
import {
  entryReviewPhase,
  isResubmission,
  isUuid,
} from "@/lib/journal/counterparty-review-model";
import { EmptyState } from "@/components/app/empty-state";
import { Notice } from "@/components/ui/Notice";
import { JournalJobContext } from "@/components/app/journal-job-context";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/auth/session-profile";
import { getWorkerCoreRow, readWorkerCoreRow } from "@/lib/data/worker-core";
import { processJournalEntrySkills } from "@/lib/journal/skill-pipeline";
import { JOURNAL_PIPELINE_VERSION } from "@/lib/journal/journal-recognition";
import { listMyPendingWorkerInvitations } from "@/lib/worker/invitations";
import type { ActiveLocale } from "@/lib/i18n/config";
import { Link } from "@/lib/i18n/navigation";
// Mano CV identity lead — the player-card/avatar identity is the visual layer
// at the TOP of the Mano CV surface (this work-records surface), with the work
// records below (owner IA: Mano CV = marketplace identity + work records).
import { DetailsHashOpener } from "@/components/app/details-hash-opener";
import { WorkerPlayerCard } from "@/components/app/worker-player-card";
import { isPlayerCardMode } from "@/lib/player-card/card-modes";
import { WorkerReadinessPanel } from "@/components/app/worker-readiness-panel";
import { CardDivisions } from "@/components/app/leagues/card-divisions";
import { derivePersonDivisions } from "@/lib/leagues/divisions";
import { getWorkerPlayerCard } from "@/lib/player-card/player-card";
import { buildPlayerCardLabels } from "@/lib/player-card/labels";
import {
  getOwnThermometer,
  toThermometerView,
} from "@/lib/market/thermometer-data";
import { getOwnAvatar } from "@/lib/profile/avatar";
import { createUtcFormatter, formatUtcDate } from "@/lib/time/display";
import { viewerWorkToday } from "@/lib/time/viewer-day";
// ONE day-resolution rule for the Work Journal — the canonical work-time
// rule's own (`resolveWorkDayDetail`), the same one the work-in-numbers
// model groups by, so a record cannot sit on one day in the diary and
// another day in the period tile above it.
import { deriveEntryWorkTime, resolveWorkDayDetail, statesDuration } from "@/lib/journal/work-time";
import {
  WORK_PERIOD_KEYS,
  hasUnlabelledWorkHours,
  workPeriodBounds,
  type WorkPeriodKey,
} from "@/lib/journal/work-intelligence";
import {
  assembleWorkIntelligence,
  readOrganizationRecords,
  readPhotoCountsByEntry,
  type WorkerSkillSourceRow,
} from "@/lib/journal/work-intelligence-read";
// MANO DARBAS · MANO VEIKLA SKAIČIAIS (target worker IA 2026-09-13): this
// page records and lists; the figures have their own station
// (`/dashboard/work-in-numbers`). What stays here is ONE compact summary —
// the dominant-skill sentence and this period's hours — composed by the same
// presentation model and the same lead component the station renders.
import { Card } from "@/components/ui/Card";
import { buttonLinkClassName } from "@/components/ui/Button";
import { chipLinkClassName } from "@/components/ui/Chip";
import { PremiumActionDeck } from "@/components/ui/premium-action-card";
import { DominantLead } from "@/components/app/work-in-numbers/dominant-lead";
import { scopeText } from "@/components/app/work-in-numbers/period-nav";
import {
  dominantAnswer,
  focusPeriod,
  skillRows,
  splitChecks,
  WORK_IN_NUMBERS_HREF,
} from "@/lib/journal/work-in-numbers-view";
import { resolveWorkLogLabels } from "@/components/app/conversation/chat/labels";
import { JournalQuickRecord } from "./quick-record";
import { JournalDayChoice } from "./day-choice";
import { quickRecordDraftOwner } from "@/lib/journal/quick-record-draft";
import { JournalCalendar } from "@/components/app/journal/journal-calendar";
import { JournalDayObject } from "@/components/app/journal/journal-day-object";
import { buildDayObject } from "@/lib/journal/day-object";
import {
  JOURNAL_FOCUSED_RECORDS_ID,
  historicalJournalReviewHref,
  isAwaitingEvidenceReview,
  journalAwaitingRecordsHref,
  isReviewedRecord,
  isJournalPeriodReview,
  JOURNAL_PERIOD_DAY_LIMIT,
  journalRecordReviewHref,
  requestedJournalRecordIds,
  requestedJournalRecordReview,
  selectJournalRecordGroup,
} from "@/lib/journal/journal-record-selection";
import {
  readDayPhotoPreviews,
  type DayPhotoPreviews,
} from "@/lib/journal/day-photo-previews";
import {
  buildJournalCalendar,
  isIsoDay,
  resolveAnchor,
  resolveScale,
} from "@/lib/journal/journal-calendar";
import { RevealOnMount } from "@/components/app/hash-scroll-on-load";
import { PageTitle } from "@/components/app/premium/page-title";
import { experienceFiguresOf } from "@/lib/journal/experience-figures";
import { readOwnExperienceRelationships } from "@/lib/journal/professional-experience-read";
import { anyRecordedConfirmation, withStandingConfirmation } from "@/lib/evidence/skill-confirmation-standing";
import { readOwnStandingConfirmedSkillIds } from "@/lib/evidence/skill-confirmation-standing-read";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { VoiceDoor } from "@/components/app/voice/voice-door";
import { isVoiceTranscriptionConfigured } from "@/lib/voice/transcribe-action";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/journal", "journal.navTitle");


// Worker-side relationships that grant access to the Work Journal (§13.1).
// A worker without an active engagement here has nothing to log against.
//
// The CANONICAL list, imported rather than re-declared: this page kept its own
// copy of the paid/contracted five, so a placement context (`student`,
// `volunteer`) that the chat work-log flow happily writes into was invisible
// here — the person's own entries rendered without their context and the
// editors could not name it (production 2026-09-11: one active student
// placement). A second list is exactly how the CV, the profile card and the
// chat selector drifted apart before (reconciliation 2026-09-07).
const HISTORY_RELATIONSHIPS = [...PROFESSIONAL_HISTORY_RELATIONSHIPS];

/**
 * How many recorded days the diary renders when no single day is selected.
 * Bounded output with an honest "+n" (the same rule the calendar panel uses,
 * `lib/planning/calendar-result.ts`) — the phone opens on a readable page,
 * and the calendar above reaches every other day in one tap.
 *
 * ONE day (owner launch order 2026-10-10 §7): the main view is a day and its
 * work, never a stack of collapsible past dates. History is the calendar —
 * pick a date, see that date. Nothing is hidden: the count below names the
 * other recorded days and every one of them is one tap away on the grid.
 */
const DIARY_DAY_LIMIT = 1;

/** Worker "Mano dienoraštis" — the closed self-declare loop (M1). Logs work
 *  against an engagement context; entries stay private (visibility 'closed')
 *  until a manager confirms them (§13). */
/**
 * The link to the recorder. It KEEPS the day the person picked on the
 * calendar (`?date=`), so "record on this day" records on that day and the
 * readback never falls back to today (owner walk 2026-09-28: 27 → 28).
 */
function journalComposerHref(selectedDate: string | null, full: boolean): string {
  const q = new URLSearchParams();
  if (full) q.set("compose", "full");
  if (selectedDate) q.set("date", selectedDate);
  const qs = q.toString();
  return `/dashboard/journal${qs ? `?${qs}` : ""}#journal-composer`;
}

export default async function JournalPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{
    editing?: string | string[];
    date?: string | string[];
    entry?: string | string[];
    evidence?: string | string[];
    ownUnconfirmed?: string | string[];
    reviewNotice?: string | string[];
    decision?: string | string[];
    review?: string | string[];
    from?: string | string[];
    to?: string | string[];
    skill?: string | string[];
    job?: string | string[];
    project?: string | string[];
    period?: string | string[];
    compose?: string | string[];
    card?: string | string[];
    /** Journal calendar: the scale (`month` default, `week`) and the
     *  anchored period. See `lib/journal/journal-calendar.ts`. */
    cal?: string | string[];
    month?: string | string[];
  }>;
}) {
  const { locale } = await params;
  const sp = (await searchParams) ?? {};
  // The Player Card mode a link or the chat asked for (?card=), else none.
  const cardMode = isPlayerCardMode(sp.card) ? sp.card : null;
  // The full composer for a NEW record only behind the explicit "detaliau"
  // door (`?compose=full`); the compact text-first recording is the default.
  const composeFull = sp.compose === "full";
  const editingId =
    typeof sp.editing === "string" && sp.editing.trim().length > 0
      ? sp.editing.trim()
      : null;
  // Calendar day navigation (owner direction 2026-09-13): ?date=YYYY-MM-DD
  // narrows the records to ONE day — the day the person tapped on the
  // calendar. Anything that is not a real ISO day is ignored.
  const selectedDate = isIsoDay(sp.date) ? sp.date : null;
  const explicitRecordIds = requestedJournalRecordIds(sp.entry);
  const recordReview = requestedJournalRecordReview(sp.review, sp.from, sp.to, sp.job, sp.project);
  const wantsOwnUnconfirmed = sp.ownUnconfirmed !== undefined;
  const wantsHistoricalReview = sp.reviewNotice !== undefined;
  const historicalReviewId = isUuid(sp.reviewNotice) ? sp.reviewNotice.toLowerCase() : null;
  const historicalDecision = JOURNAL_REVIEW_DECISIONS.find((decision) => decision === sp.decision);
  const hasBaseRecordFocus = explicitRecordIds !== null || sp.review !== undefined || wantsOwnUnconfirmed || wantsHistoricalReview;
  const awaitingEvidence = sp.evidence === "awaiting";
  const hasRecordFocus = hasBaseRecordFocus || awaitingEvidence;
  const selectedDateLabel = selectedDate ? formatUtcDate(selectedDate, locale) ?? selectedDate : "";
  const selectedDayGalleryHref = selectedDate
    ? `/dashboard/gallery?fromJournalDay=${selectedDate}`
    : "/dashboard/gallery";
  // The calendar's own two params: the scale (`month` default, `week`) and
  // the anchored period. Both are URL state — no client store, no second
  // source of "which day am I looking at".
  const calendarScale = resolveScale(sp.cal);
  // The person's own day (lib/time/local-day.ts): entries are stamped in it.
  const viewerToday = await viewerWorkToday();
  const todayIsoKey = viewerToday.todayIso;
  // Evidence drill-down (W5 slice 3): ?skill=<slug> filters the records to
  // those linked to ONE of the worker's own skills — the player-card evidence
  // bars land here. Same shape as ?date=; anything not a plain slug is ignored.
  const skillFilterSlug =
    typeof sp.skill === "string" && /^[a-z0-9_-]{1,80}$/.test(sp.skill)
      ? sp.skill
      : null;
  const evidenceScope = new URLSearchParams();
  if (selectedDate) evidenceScope.set("date", selectedDate);
  if (isIsoDay(sp.month)) evidenceScope.set("month", sp.month);
  if (calendarScale === "week") evidenceScope.set("cal", "week");
  if (skillFilterSlug) evidenceScope.set("skill", skillFilterSlug);
  for (const id of explicitRecordIds ?? []) evidenceScope.append("entry", id);
  if (isUuid(sp.ownUnconfirmed)) evidenceScope.set("ownUnconfirmed", sp.ownUnconfirmed);
  if (historicalReviewId) evidenceScope.set("reviewNotice", historicalReviewId);
  if (historicalDecision) evidenceScope.set("decision", historicalDecision);
  if (recordReview) {
    const reviewHref = journalRecordReviewHref(recordReview.review, recordReview);
    for (const [key, value] of new URL(reviewHref, "https://journal.invalid").searchParams) evidenceScope.set(key, value);
  }
  // "Work in numbers" period (issue #1689): ?period=week|month|all scopes the
  // intelligence section. Anything else → all time. Same shape as ?date=.
  const periodKey: WorkPeriodKey =
    typeof sp.period === "string" &&
    (WORK_PERIOD_KEYS as readonly string[]).includes(sp.period)
      ? (sp.period as WorkPeriodKey)
      : "all";
  setRequestLocale(locale);
  const [t, tGallery] = await Promise.all([
    getTranslations("journal"),
    getTranslations("personalGallery"),
  ]);
  const tSpaces = await getTranslations("spaces");
  const tRel = await getTranslations("relationshipTypes");
  const tUnit = await getTranslations("productivityUnits");
  const tProf = await getTranslations("professions");
  const tDivisions = await getTranslations("leagues.person");
  const tIntel = await getTranslations("journal.intelligence");
  const tOpen = await getTranslations("todayScreen.home.open");
  // The compact recorder rides the conversation's own readback + confirm
  // surface, so it speaks that surface's vocabulary — resolved here, on the
  // server, exactly as the dashboard resolves it for the chat.
  const workLogLabels = resolveWorkLogLabels(
    await getTranslations("conversation.worklog"),
  );
  // "Kam pateikti atliktą darbą?" — the verification-state vocabulary. One
  // key per canonical state and per next action; the page never spells the
  // words itself.
  const tVerify = await getTranslations("journal.verification");
  const chainLabels = await buildEvidenceChainLabels();
  // The COLLAPSED card row is now the only thing naming the card on this page,
  // so it names it the way every other entry point does. `quickNav.identity`
  // stays shared with the profile hub's own `#profile-identity` anchor — one
  // target, one label, and no second vocabulary for the same object.
  const tTabs = await getTranslations("auth.dashboard.tabs");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    const query = new URLSearchParams();
    if (selectedDate && explicitRecordIds?.size) query.set("date", selectedDate);
    for (const id of explicitRecordIds ?? []) query.append("entry", id);
    if (isUuid(sp.ownUnconfirmed)) query.set("ownUnconfirmed", sp.ownUnconfirmed);
    const href = awaitingEvidence
      ? journalAwaitingRecordsHref(evidenceScope)
      : wantsHistoricalReview
      ? historicalJournalReviewHref(historicalReviewId ?? undefined, historicalDecision)
      : query.size > 0
        ? `/dashboard/journal?${query}#${JOURNAL_FOCUSED_RECORDS_ID}`
        : recordReview ? journalRecordReviewHref(recordReview.review, recordReview, skillFilterSlug) : null;
    redirect(href
      ? `/${locale}/auth/login?next=${encodeURIComponent(`/${locale}${href}`)}`
      : `/${locale}/auth/login`);
  }

  // ENDED relationships (named further down) depend only on the user, so
  // their two reads travel beside the first batch instead of after it
  // (phone LCP 2026-12-02: they were two sequential waves of their own).
  // Same reads, same rows; a failure still surfaces where it is awaited.
  const endedEngagementsRead = (async () => {
    const { data: endedRows } = await supabase
      .from("engagement_contexts")
      .select("id, relationship_slug, organization_id, organizations(display_name, legal_name)")
      .eq("profile_id", user.id)
      .eq("status", "ended")
      .in("relationship_slug", HISTORY_RELATIONSHIPS);
    return withHistoricalOrgNames(
      supabase,
      (endedRows ?? []) as {
        id: string;
        relationship_slug: string;
        organization_id: string | null;
        organizations: { display_name: string | null; legal_name: string | null } | null;
      }[],
    );
  })();
  endedEngagementsRead.catch(() => {}); // awaited (and so thrown) below

  // Worker row, the submitter's own display name (owner UX recovery v1: every
  // journal entry names who submitted it), the active worker-side engagements
  // (the journal is only meaningful with one) and the active workspace.
  //
  // All four depend ONLY on `user.id` — none reads another's result — so they
  // travel as one round trip instead of four. `workspaceForDefault` in
  // particular is called with the literal "person" and is consumed further
  // down purely to ORDER `ecRows`; ordering after the batch is identical to
  // ordering after a serial await.
  //
  // The worker row and the own profile row are THE request-cached session
  // reads (perf 2026-10-23) — the shell, the player card and the bell read the
  // same two rows in this render, so the page no longer re-queries them. A
  // failed read is null in both, exactly as the page's own reads answered.
  const [
    workerRow,
    { profile: ownProfile },
    { data: ecRows },
    workspaceForDefault,
  ] = await Promise.all([
    getWorkerCoreRow(),
    getSessionProfile(),
    supabase
      .from("engagement_contexts")
      .select(
        "id, relationship_slug, title, is_primary, journal_review_enabled, organization_id, status, started_at, ended_at, organizations(display_name, legal_name, organization_type)",
      )
      .eq("profile_id", user.id)
      .eq("status", "active")
      .in("relationship_slug", HISTORY_RELATIONSHIPS)
      .order("is_primary", { ascending: false }),
    getWorkspaceContext(),
  ]);
  const worker = workerRow ? { id: workerRow.id } : null;
  // The voice door opens only onto a recorder that works (design audit
  // 2026-12-21): the speech server, or the browser's own dictation while no
  // server is configured. A direct link still answers with the page's own
  // message.
  const voiceServiceConfigured = await isVoiceTranscriptionConfigured();
  const submitterName =
    ownProfile?.full_name ??
    (ownProfile?.email ? ownProfile.email.split("@")[0] : null);
  // State 4 vs 5: the worker has a context but review may not be enabled by
  // the owner yet. Honest signal — they can log work, but it won't be
  // confirmable until review is enabled for them.
  const anyReviewEnabled = (ecRows ?? []).some(
    (r) =>
      (r as { journal_review_enabled?: boolean }).journal_review_enabled ===
      true,
  );
  // The "review is not switched on yet, the organization's owner switches it
  // on" note only means something to a worker who HAS an organization context.
  // A worker with only their own personal space has no owner to ask; showing
  // it to them was noise (worker path walk 2026-11-24, decision 0032).
  const anyOrganizationContext = (ecRows ?? []).some(
    (r) => ((r as { organization_id?: string | null }).organization_id ?? null) !== null,
  );

  // WHICH CONTEXT DOES THIS WORK BELONG TO? (audit v1 FIRST_BROKEN_LINK)
  //
  // This used to order by active-workspace match then `is_primary` and default
  // to the first row. When the workspace was *person* that ranked the worker's
  // own org-less context first, so a worker WITH an employer, browsing as
  // themselves, logged into their personal context by default — and
  // `timesheet_compute_lines_v1` scopes by organization, so those hours could
  // reach nobody. Measured: 15 of the 18 live entries in an org-less context
  // were written by people who also hold an active org-scoped one.
  //
  // The hierarchy now decides (see lib/journal/engagement-context-selection):
  //   A source-determined · B exactly one org context · C several → ASK ·
  //   D none → personal is correct.
  // Ordering is the ONE choice order (active workspace's organization first,
  // other organizations next, personal last — owner P0 2026-10-29), but the
  // DEFAULT is the resolution, and on ambiguity there is none. The active
  // workspace is also a resolution SIGNAL now (rule W): exactly one applicable
  // context at the organization the person acts for is preselected.
  const activeWorkspaceOrgId = workspaceForDefault.activeWorkspaceId;
  const activeOrganizationId = activeOrganizationOf(workspaceForDefault);
  const ownUnconfirmedOrganizationId =
    isUuid(sp.ownUnconfirmed) && sp.ownUnconfirmed === activeOrganizationId
      ? sp.ownUnconfirmed
      : null;
  const actingWorkspace =
    workspaceForDefault.workspaces.find(
      (w) => w.id === activeWorkspaceOrgId && w.kind === "organization",
    ) ?? null;
  const actingOrgName = actingWorkspace?.name || null;
  const ecOrdered = orderContextsForChoice(
    ecRows ?? [],
    activeOrganizationId,
    (e) => (e as { organization_id?: string | null }).organization_id ?? null,
  );

  const contextCandidates = (ecRows ?? []).map((e) => {
    const r = e as {
      id: string;
      relationship_slug: string;
      organization_id?: string | null;
      status?: string | null;
      started_at?: string | null;
      ended_at?: string | null;
      is_primary?: boolean | null;
    };
    return {
      id: r.id,
      relationshipSlug: r.relationship_slug,
      organizationId: r.organization_id ?? null,
      // The query already filters to status='active'; carry it explicitly so
      // the pure model needs no knowledge of how it was fetched.
      status: r.status ?? "active",
      startedAt: r.started_at ?? null,
      endedAt: r.ended_at ?? null,
      isPrimary: r.is_primary === true,
    };
  });
  // Bounded by the day the work happened (Codex P2 on #2884): the selected
  // calendar day when there is one. The composer re-resolves on its own date
  // with the same candidates, so a changed date never keeps a context whose
  // bounds exclude it.
  const contextResolution = resolveEngagementContext({
    candidates: contextCandidates,
    workDay: selectedDate,
    activeOrganizationId,
  });
  // Acting for an organization with NO recorded work relationship there (a
  // membership is access, not a work relationship): said plainly in the
  // composer instead of that organization silently missing from the choice.
  // Nothing is created — the person picks among their real contexts.
  // The sentence is prepared whenever the person acts for an organization;
  // the composer shows it only while the resolution for ITS work date says
  // there is no applicable relationship there.
  const activeWorkspaceNotice = actingWorkspace
    ? t("activeWorkspaceNoRelationship", {
        org:
          actingOrgName ??
          t(
            `unnamedOrganization.${unnamedOrganizationKind(actingWorkspace?.organizationType)}`,
          ),
      })
    : null;

  // ONE LABEL COMPOSER (issue #1689, defect J): the same facts the chat's
  // work-log selector hands to `composeDistinctEngagementLabels`, so a context
  // is named identically here and there. Rules live in
  // `lib/journal/engagement-label.ts`: an organization context reads "Org ·
  // Relationship" ("Agency without a name" when it has no display/legal name —
  // never a bare type that reads like a real name, owner P0 2026-10-29); a personal one
  // reads "Asmeninis įrašas [· title]" — the person's own title is what tells
  // two org-less contexts apart (production holds exactly that case: one
  // untitled personal context carrying entries, one titled "Darbų vadovas");
  // a collision is qualified by the title, else the start month, never by a
  // word already present; and the list comes back pairwise distinct.
  const engagementLabelInputs = ecOrdered.map((e) => {
    const org = e.organizations as {
      display_name: string | null;
      legal_name: string | null;
      organization_type: string | null;
    } | null;
    const typeLabel = org
      ? t(`unnamedOrganization.${unnamedOrganizationKind(org.organization_type)}`)
      : null;
    return {
      orgName: orgDisplayName(org?.display_name, org?.legal_name),
      orgTypeLabel: typeLabel,
      title: e.title ?? null,
      relationshipLabel: tRel(e.relationship_slug),
      personalEntryLabel: t("personalEntry"),
      isPersonal: !org,
      startedAt: (e as { started_at?: string | null }).started_at ?? null,
    };
  });
  const engagementLabels = composeDistinctEngagementLabels(engagementLabelInputs);
  const engagements: JournalEngagement[] = ecOrdered.map((e, i) => ({
    id: e.id,
    label: engagementLabels[i],
    isPrimary: e.is_primary,
    // Owner §12 — the editors compose archetype module fields from this.
    relationshipSlug: e.relationship_slug,
  }));

  /**
   * "KAM PATEIKTI ATLIKTĄ DARBĄ?" — the worker's own question, answered.
   * (Owner P0; the orphaned-work-records defect, connected 2026-09-07.)
   *
   * ── THE GAP THIS CLOSES ────────────────────────────────────────────────
   * `deriveWorkVerificationState` shipped on 2026-09-06 with the full state
   * model — and NOT ONE consumer. So the model existed and the worker was
   * still told nothing. Measured on production today: of 34 live journal
   * entries, **17 sit in an active `employee` engagement context that has no
   * organization at all**, and every one of them is unconfirmed. There are 56
   * such contexts. Half of all recorded work on this platform can reach no
   * verifier, and until now the product rendered that as an ordinary blank.
   *
   * This is the whole fix: the facts were already loaded (the contexts query
   * above already selects `organization_id`, `journal_review_enabled`,
   * `relationship_slug` and `status`), so connecting them costs one map and
   * no new read.
   *
   * It never invents a verifier and never marks anything verified — `verified`
   * is reachable only from a real recorded confirmation row.
   */
  const contextFacts = new Map<string, VerifierContextFacts>(
    (ecRows ?? []).map((r) => {
      const row = r as {
        id: string;
        organization_id?: string | null;
        journal_review_enabled?: boolean | null;
        relationship_slug?: string | null;
        status?: string | null;
      };
      return [
        row.id,
        {
          organizationId: row.organization_id ?? null,
          journalReviewEnabled: row.journal_review_enabled === true,
          relationshipSlug: row.relationship_slug ?? "employee",
          status: row.status ?? "active",
        },
      ];
    }),
  );

  /** Where the worker goes to name the employer this work was done for. The
   *  self-declared work-history editor writes the engagement context that a
   *  confirmation can then reach. */
  const IDENTIFY_VERIFIER_HREF = "/dashboard/profile#capabilities";

  // Workspace context chips (real-user workflow rebuild W1): a worker with
  // SEVERAL engagements reads their mixed stream with an explicit per-entry
  // context label + the SAME deterministic accent hue the workspace chip uses
  // for that organization. One engagement → no chip (no ambiguity to solve).
  const engagementChips = new Map<string, { label: string; dot: string }>(
    ecOrdered.map((e, i) => {
      const orgId = (e as { organization_id?: string | null }).organization_id;
      return [
        e.id,
        {
          label: engagements[i]?.label ?? "—",
          dot: orgId
            ? WORKSPACE_ACCENT_DOT[
                workspaceAccentIndex(orgId) % WORKSPACE_ACCENT_DOT.length
              ]
            : WORKSPACE_PERSONAL_DOT,
        },
      ];
    }),
  );
  // A record of an ended relationship is corrected in its own context, and
  // only there (the server holds the same rule), so that is what the editor
  // offers; a new entry is never offered one.
  const correctionEngagements = new Map<string, JournalEngagement[]>();
  const engagementsForEdit = (contextId: string | null | undefined) =>
    (contextId ? correctionEngagements.get(contextId) : undefined) ?? engagements;
  // ENDED relationships still name their entries (owner 2026-09-29): an entry
  // recorded for an organization the person no longer works with keeps
  // "Org · Relationship", marked as ended — never presented as current, never
  // anonymized. The org name comes through the historical read (names only).
  {
    const named = await endedEngagementsRead;
    for (const r of named) {
      if (engagementChips.has(r.id)) continue;
      const org = r.organizations?.display_name ?? r.organizations?.legal_name ?? null;
      const label = [org ?? t("personalEntry"), tRel(r.relationship_slug), t("contextEnded")].join(" · ");
      correctionEngagements.set(r.id, [{ id: r.id, label, isPrimary: false, relationshipSlug: r.relationship_slug }]);
      engagementChips.set(r.id, {
        label,
        dot: r.organization_id
          ? WORKSPACE_ACCENT_DOT[workspaceAccentIndex(r.organization_id) % WORKSPACE_ACCENT_DOT.length]
          : WORKSPACE_PERSONAL_DOT,
      });
    }
  }

  // Nothing can be RECORDED without an active context; what is already
  // recorded stays open (decision 0025: ended work is still this person's).
  const noContextCard = async (hasHistory: boolean) => {
    // Fix C — distinguish the REAL reason there is no writable context, so
    // the worker knows the exact next step instead of a flat "no context".
    const pending = await listMyPendingWorkerInvitations();
    let hasRosterLink = false;
    let rosterOrgName: string | null = null;
    if (worker) {
      // Legacy `agency_workers` is not API-exposed (no SELECT grant, Model A
      // retired) — see lib/guards/agency-workers-not-api-exposed.test.ts.
      const cw = await supabase
        .from("company_workers")
        .select("companies(display_name, legal_name)")
        .eq("worker_id", worker.id)
        .eq("status", "active")
        .limit(1);
      hasRosterLink = (cw.data?.length ?? 0) > 0;
      const cwOrg = (
        cw.data?.[0] as
          | {
              companies?: {
                display_name: string | null;
                legal_name: string | null;
              } | null;
            }
          | undefined
      )?.companies;
      rosterOrgName = cwOrg?.display_name ?? cwOrg?.legal_name ?? null;
    }
    const contextState =
      pending.length > 0 ? "pending" : hasRosterLink ? "roster" : "none";
    // Surface the REAL org the worker is waiting on (no fabrication) — which
    // makes the canonical "owner must provision you" path concrete.
    const noContextOrg =
      contextState === "pending"
        ? (pending[0]?.orgName ?? null)
        : contextState === "roster"
          ? rosterOrgName
          : null;
    return (
      <Card className="max-w-2xl" data-testid="journal-no-context">
        <p className="text-sm leading-relaxed text-text-secondary">
          {hasHistory && contextState === "none"
            ? workLogLabels.noContext
            : noContextOrg
              ? t(`noContext.${contextState}Named`, { org: noContextOrg })
              : t(`noContext.${contextState}`)}
        </p>
        {/* Every no-context state gets a real next step — a primary-tab
            page must never dead-end (audit finding F-W2). */}
        <div className="mt-3 flex flex-wrap gap-2">
          {contextState === "none" && (hasHistory ? (
            // With recorded work the door is the one that gives the person a
            // context of their own: a current job in their work history.
            <Link
              href={WORK_EXPERIENCE_HREF as "/dashboard/profile"}
              className={buttonLinkClassName("primary", "sm")}
              data-testid="journal-no-context-set-up"
            >
              {workLogLabels.noContextCta}
            </Link>
          ) : (
            <Link
              href="/dashboard/profile"
              className={buttonLinkClassName("primary", "sm")}
            >
              {t("noContextProfileCta")}
            </Link>
          ))}
          <Link
            href="/dashboard"
            className={buttonLinkClassName(contextState === "none" ? "secondary" : "primary", "sm")}
          >
            {t("noContextCta")}
          </Link>
        </div>
      </Card>
    );
  };
  const firstScreen = async () => (
    <div className="flex flex-col gap-6">
      <TelemetryView
        event={FUNNEL_EVENTS.journalViewed}
        metadata={{ surface: "journal", step: "no_context" }}
      />
      <header className="flex flex-col gap-1">
        <PageTitle>{t("navTitle")}</PageTitle>
        <p className="text-sm leading-relaxed text-text-secondary">
          {t("navSubtitle")}
        </p>
      </header>
      {await noContextCard(false)}
    </div>
  );
  if (!worker) {
    // The same request-cached read: a failed one is not "no context yet".
    if ((await readWorkerCoreRow({ supabase, userId: user.id })).ok) return firstScreen();
    return (
      <div className="flex flex-col gap-6">
        <PageTitle>{t("navTitle")}</PageTitle>
        <Notice tone="warning" title={t("listUnavailableTitle")} testId="journal-unavailable">
          {t("listUnavailable")}
        </Notice>
      </div>
    );
  }
  // A failed read is no answer: the recorder then says so itself.
  const noWritableContext = ecRows !== null && engagements.length === 0;

  // The worker's work directions (primary + additional) for the entry form —
  // so the journal is no longer locked to one tiler template — and the
  // worker's declared skills.
  //
  // ONE read of `worker_skills`, not two. This page used to issue the same
  // query twice against the same table with the same `worker_id` filter: once
  // selecting `skills(slug)` and once selecting `skill_id, verified,
  // skills(slug)`. The second is a strict superset of the first, so both the
  // composer's suggestion list and the entry↔skill link UI are derived from
  // it. Both reads depend only on `worker.id`, so they batch with the directions read.
  //
  // The entry-skill link read and the entries read below depend only on
  // `worker.id` too, so they ride in this same round trip. Both used to await
  // serially further down, which put four DB round trips on the critical path
  // where two suffice: this batch, then the templates read that genuinely
  // needs `directions`. Read ORDER is unchanged where it matters — the links
  // are still read before the lazy heal writes to `journal_entry_skills`.
  //
  // The directions read is the occupation path of the universal journal
  // (owner §12): each of the worker's professions with the ISCO-08 group its
  // ESCO occupation belongs to (`professions.esco_uri` →
  // `esco_occupations.isco_group`), so the editors compose exactly the module
  // fields that family logs. Two bounded reads inside one batch slot; an
  // unmapped profession carries null and composes nothing.
  //
  // THE FOLLOW-UP READS CHAIN ON THEIR OWN INPUT (phone LCP 2026-12-02).
  // Three reads that need one result of this batch used to wait for the
  // WHOLE batch and then for each other — four more sequential waves before
  // the page could render: the templates need only the directions, the
  // standing confirmations only the skill rows, the photo counts only the
  // entries. Each now starts the moment its own input lands, inside the
  // batch's window. Same reads, same inputs, same results; each is awaited
  // (and a failure thrown) exactly where it was awaited before.
  const ownPathRead = readOwnOccupationPath(supabase, worker.id);
  const journalTemplatesRead = ownPathRead.then((path) =>
    listActiveJournalTemplates(
      path.directions.map((d) => d.slug),
      locale,
    ),
  );
  journalTemplatesRead.catch(() => {}); // awaited (and so thrown) below
  // `Promise.resolve` runs the query builder ONCE; both consumers share it.
  const workerSkillsRead = Promise.resolve(
    supabase
      .from("worker_skills")
      .select("skill_id, verified, verified_by, verified_at, source, skills(slug)")
      .eq("worker_id", worker.id),
  );
  const standingConfirmedRead = workerSkillsRead.then(({ data }) =>
    anyRecordedConfirmation(data ?? []) ? readOwnStandingConfirmedSkillIds(worker.id) : null,
  );
  standingConfirmedRead.catch(() => {}); // awaited (and so thrown) below
  // G4 bridge: THE canonical journal-list core (v3 select + legacy fallback
  // + live filter) — the same read the `journal.list` capability serves
  // external clients.
  const entriesListRead = listJournalEntries(
    { supabase, userId: user.id },
    { workerId: worker.id },
  );
  // ONE bounded photo-count read over the live entries (used further down).
  // Only on the screens that reach it: the focused recorder and the
  // historical-review notice return before it and never read it.
  const entryPhotoCountsRead =
    !composeFull && !editingId && !wantsHistoricalReview
      ? entriesListRead.then((read) =>
          read.ok
            ? readPhotoCountsByEntry(
                supabase,
                read.entries.map((e) => e.id),
              )
            : null,
        )
      : null;
  entryPhotoCountsRead?.catch(() => {}); // awaited (and so thrown) below
  const [
    ownPath,
    { data: skillIdRows },
    linkRead,
    entriesRead,
    organizationLedger,
    projectsByOrg,
  ] = await Promise.all([
      ownPathRead,
      workerSkillsRead,
      readWorkerEntrySkillLinks(supabase, worker.id),
      entriesListRead,
      // The organization's own hour records about this person (owner §19:
      // timesheet lines, imported documents) — read beside the diary so
      // "work in numbers" can name the second ledger instead of hiding it.
      // RLS: the person's own rows. A failed read is null (UNKNOWN).
      readOrganizationRecords(supabase, worker.id),
      // The projects this worker is ACTIVELY assigned to (RLS: their own
      // rows). The composer needs them to ask "which project?" when there
      // are two or more — the DB never guesses between them.
      readActiveProjectsByOrg(supabase, worker.id),
    ]);
  // No context and nothing recorded, by the person or about them.
  if (
    noWritableContext &&
    entriesRead.ok &&
    entriesRead.entries.length === 0 &&
    organizationLedger !== null &&
    organizationLedger.records.length === 0 &&
    organizationLedger.periodRecords.length === 0
  ) {
    return firstScreen();
  }
  const composerEngagements: JournalEngagement[] = engagements.map((e, i) => {
    const orgId = ecOrdered[i]?.organization_id ?? null;
    return { ...e, projects: projectsByOrg === null ? [] : projectsForContext(projectsByOrg, orgId) };
  });
  // The DAY records (what the calendar places and the day checks add) and
  // the PERIOD records (beside, never on a day) — one reading, split here.
  // Both null when the ledger could not be read (UNKNOWN ≠ ZERO).
  const organizationRecords = organizationLedger?.records ?? null;
  const organizationPeriodRecords = organizationLedger?.periodRecords ?? null;
  const directions = ownPath.directions.map((d) => ({
    slug: d.slug,
    name: tProf(d.slug),
    iscoGroup: d.iscoGroup,
  }));

  // Journal Proof Engine v1 (§10): ACTIVE profession templates from the
  // journal_profession_templates registry (owner-gated draft migration
  // 20260714180000). Registry missing / no active rows → [] and the composer
  // shows no picker (honest absence).
  const journalTemplates = await journalTemplatesRead;

  // Worker's saved skills — used by the composer to surface
  // "this entry could strengthen X" suggestions for the rule-based parser.
  // Derived from the single `worker_skills` read above.
  const tSkillName = await getTranslations("skillNames");
  const workerSkills = (skillIdRows ?? [])
    .map((r) => (r.skills as { slug: string | null } | null)?.slug ?? null)
    .filter((slug): slug is string => !!slug)
    .map((slug) => ({ slug, name: tSkillName(slug) }));

  // Journal Entry ↔ Skill links v1 — the worker's declared skills (id + name)
  // they can mark an entry as supporting, plus their current durable links.
  // `verified` rides along so a manager/client-confirmed skill can read as
  // "confirmed" on the entry chip (stale-skill review state, PR B).
  //
  // `slug` rides along for the render-time detected-signal computation (it is
  // structurally invisible to the {id,name} link-UI props).
  const availableSkillsForLinks = (skillIdRows ?? [])
    .map((r) => {
      const slug = (r.skills as { slug: string | null } | null)?.slug ?? null;
      return slug && r.skill_id
        ? { id: r.skill_id as string, name: tSkillName(slug), slug }
        : null;
    })
    .filter((x): x is { id: string; name: string; slug: string } => x !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  // Localized taxonomy name for a recognized slug the worker has NOT declared
  // (render-time detected section). Missing name → null → the slug is skipped,
  // never leaked raw into the UI (same guard shape as the composer's
  // tSkillSafe).
  const skillNameOf = (slug: string): string | null => {
    try {
      const v = tSkillName(slug);
      return v && v !== slug && v !== `skillNames.${slug}` ? v : null;
    } catch {
      return null;
    }
  };

  // Real signals for the per-entry chip SOURCE (PR B): skill id → slug, and the
  // set of confirmed (verified) skill ids. The recognizable vocabulary is the
  // recognizer's full known-skill slug set — a linked skill INSIDE it that the
  // entry text does not support is the stale/suspicious case ("Reikia peržiūrėti").
  const idToSlug = new Map<string, string>();
  const declaredSlugSet = new Set(availableSkillsForLinks.map((s) => s.slug));
  const verifiedSkillIds = new Set<string>();
  // A recorded confirmation counts only while it STANDS
  // (lib/evidence/skill-confirmation-standing.ts).
  const standingSkillRows = withStandingConfirmation(
    skillIdRows ?? [],
    await standingConfirmedRead,
  );
  for (const r of standingSkillRows) {
    const slug = (r.skills as { slug: string | null } | null)?.slug ?? null;
    if (r.skill_id && slug) idToSlug.set(r.skill_id as string, slug);
    if (r.skill_id && (r as { verified?: boolean }).verified) {
      verifiedSkillIds.add(r.skill_id as string);
    }
  }
  const recognizableSlugs = new Set(SKILL_HINTS_LT.map((h) => h.slug));

  // Durable links read — gracefully no-ops if the migration is not applied yet
  // (mirrors the v3-column fallback below), so the page stays renderable.
  // PR-C: the read now also carries each link's stored write-time origin,
  // with an automatic pre-migration fallback (lib/journal/entry-skill-link-read).
  let linksByEntry = new Map<string, string[]>();
  let skillLinksReady = false;
  const provenanceByEntry = linkRead.provenanceByEntry;
  if (linkRead.ok) {
    skillLinksReady = true;
    linksByEntry = groupLinkedSkillIdsByEntry(linkRead.rows);
  }

  // Entries with their metrics + confirmation status — read through THE
  // canonical journal-list core (G4): v3 lifecycle select (deleted_at,
  // superseded_by hidden), legacy projection fallback while migration 0018
  // is unapplied, newest first. A failed read is `null` and renders as
  // "could not be read" — never as an empty journal (SEP-7: UNKNOWN ≠ ZERO).
  type JournalEntryRow = JournalEntryListRow;
  const entries: JournalEntryRow[] | null = entriesRead.ok
    ? entriesRead.entries
    : null;
  const historicalRecordId = historicalReviewId && entries
    ? findHistoricalJournalReviewEntry(
        historicalReviewId,
        entries,
        historicalDecision ? [historicalDecision] : JOURNAL_REVIEW_DECISIONS,
      )
    : null;
  if (wantsHistoricalReview && !historicalRecordId) {
    const [tNotice, tReview] = await Promise.all([
      getTranslations("auth.notifications.types"),
      getTranslations("companyModel.today"),
    ]);
    return (
      <section id={JOURNAL_FOCUSED_RECORDS_ID} className="flex scroll-mt-20 flex-col gap-2" data-testid="journal-historical-review">
        <PageTitle>{tNotice("event_journal_review_decided")}</PageTitle>
        <p role="status" className="text-sm text-text-secondary">
          {entries === null || (entriesRead.ok && entriesRead.coverage.truncated)
            ? t("listUnavailableTitle")
            : t("errors.entryNotFound")}
        </p>
        <Link href={REVIEW_ACCESS_HELP as "/dashboard"} className="inline-flex min-h-11 items-center self-start text-sm text-brand-blue hover:underline" data-testid="journal-historical-review-help">
          {tReview("reviewHelp")} →
        </Link>
      </section>
    );
  }
  // Up to 5 own live entries whose latest `pipeline_version` metric is below
  // the current pipeline version (or absent) — healed further down.
  const healStale = (entries ?? [])
    .filter((e) => {
      const latest = Math.max(
        0,
        ...(e.journal_entry_metrics ?? [])
          .filter((m) => m.metric_slug === "pipeline_version")
          .map((m) => m.value_numeric ?? 0),
      );
      return latest < JOURNAL_PIPELINE_VERSION;
    })
    .slice(0, 5);
  // THE MANO CV CARD READS START HERE when nothing will be healed (phone LCP
  // 2026-12-02). They depend on nothing this page computes — only the
  // session — but sat at the very end of the render: a chain of about six
  // waves (~0.7 s on production) that began only after the review states,
  // the heal and the photo counts. When the heal WILL write (it writes
  // `worker_skills` / `journal_entry_skills`, which the card reads), they
  // keep their old place after it, so the card never reads a pre-heal state.
  // The thermometer stays gated on a card exactly as before.
  const startManoReads = () => {
    const batch = Promise.all([
      getWorkerPlayerCard(),
      getOwnAvatar(),
      // For the decision-0025 total on the card's fact strip (same rule as the profile).
      readOwnExperienceRelationships(supabase, user.id).catch(() => null),
    ]);
    const thermometer = batch.then(([card]) =>
      card ? getOwnThermometer().then(toThermometerView) : null,
    );
    batch.catch(() => {}); // awaited (and so thrown) below
    thermometer.catch(() => {}); // awaited (and so thrown) below
    return { batch, thermometer };
  };
  // Not on the focused recorder (`?compose=full`, `?editing=`): that screen
  // returns before the card and never read it.
  const earlyManoReads =
    healStale.length === 0 && !composeFull && !editingId ? startManoReads() : null;
  const noticeRecordIds = historicalRecordId ? new Set([historicalRecordId]) : explicitRecordIds;
  const ownUnconfirmedIds = ownUnconfirmedOrganizationId
    ? await readOwnUnconfirmedEntryIds(ownUnconfirmedOrganizationId)
    : [];
  const requestedRecords = wantsOwnUnconfirmed
    ? new Set((ownUnconfirmedIds ?? []).filter((id) => !noticeRecordIds || noticeRecordIds.has(id)))
    : noticeRecordIds;
  const displayedRecords = requestedRecords && entries
    ? entries.filter((row) => requestedRecords.has(row.id))
    : entries;
  // Supplement just the selected cards when their entries predate the bounded diary.
  const fallbackEntries = await (async () => {
    if (!requestedRecords || !entriesRead.ok || !entriesRead.coverage.truncated) return [];
    const inDiary = new Set((displayedRecords ?? []).map((row) => row.id));
    const missing = [...requestedRecords].filter((id) => !inDiary.has(id));
    return listOwnJournalEntriesByIds({ supabase, userId: user.id }, worker.id, missing);
  })();
  const selectedRecordsUnavailable = ownUnconfirmedIds === null || fallbackEntries === null;
  const recordEntries = displayedRecords && [...displayedRecords, ...(fallbackEntries ?? [])];
  // What each listed correction ANSWERED (walk work-verification 2026-10-25):
  // the decided original is not a card (counted once), so its decision and
  // note reach the worker only through its correction's card. Provenance
  // from the same read — no second query, no second count.
  const correctionProvenance = entriesRead.ok
    ? entriesRead.correctionProvenance
    : {};

  // ── Client review state (EVID-2 slice 2) ─────────────────────────────────
  // Per entry: submitted? accepted / correction requested / disputed? and which
  // counterparties the worker may submit to (valid registered links only).
  // The ids of the entries a listed correction points at are included, so a
  // corrected version knows its original WAS submitted ("Resubmit"). A failed
  // read (null) shows no review panel - unknown is never rendered as "none".
  const reviewStateIds = [
    ...new Set(
      (recordEntries ?? []).flatMap((e) =>
        e.correction_of ? [e.id, e.correction_of] : [e.id],
      ),
    ),
  ];
  const reviewStates =
    recordEntries && recordEntries.length > 0
      ? await readEntryReviewStates(supabase, reviewStateIds)
      : null;
  // Originals that already have a live correction among the read entries:
  // their "changes requested" was answered, so no second correction is offered.
  const correctedOriginalIds = new Set(
    (entries ?? []).map((e) => e.correction_of).filter((id): id is string => !!id),
  );

  // ── Lazy historical heal (Universal Journal Recall v2) ──────────────────
  // Up to 5 own live entries whose latest `pipeline_version` metric is below
  // the current pipeline version (or absent) are re-processed on page load —
  // idempotent, bounded per request, and NEVER blocks rendering on failure.
  // This heals ALL live historical entries progressively with zero admin
  // machinery. Counts-only logging happens inside the pipeline itself.
  {
    const stale = healStale;
    // In PARALLEL, not one after another (2026-10-18 perf: a person with five
    // unhealable entries paid five sequential pipeline runs on every visit).
    // Entries are independent and the pipeline is idempotent per entry.
    await Promise.allSettled(
      stale.map((e) =>
        processJournalEntrySkills({
          entryId: e.id,
          text: e.original_text ?? "",
          locale,
          revalidate: false,
        }),
      ),
    );
    // Heal is best-effort — a rejection never blocks the page (allSettled).
  }

  // EDIT preload (v5): when the worker arrived via ?editing=<id>, reconstruct
  // the entry's FULL editable state (text + date + hours/quantity + direction +
  // linked skills) so a text-only edit re-sends them and never silently drops
  // structured data. Only UNCONFIRMED entries are eligible (a confirmed id is
  // ignored — confirmed entries need the explicit correction-request flow).
  const skillIdToSlug = new Map<string, string>();
  for (const r of skillIdRows ?? []) {
    const slug = (r.skills as { slug: string | null } | null)?.slug ?? null;
    if (r.skill_id && slug) skillIdToSlug.set(r.skill_id as string, slug);
  }
  const editingRow = editingId
    ? ((recordEntries ?? []).find(
        (e) =>
          e.id === editingId &&
          (e.journal_entry_confirmations ?? []).length === 0,
      ) ?? null)
    : null;
  const editingEntry = editingRow
    ? buildEditingEntry({
        id: editingRow.id,
        createdAt: editingRow.created_at ?? null,
        originalText: editingRow.original_text,
        metrics: editingRow.journal_entry_metrics,
        engagementContextId: editingRow.engagement_context_id ?? null,
        linkedSkillSlugs: (linksByEntry.get(editingRow.id) ?? [])
          .map((sid) => skillIdToSlug.get(sid))
          .filter((s): s is string => !!s),
      })
    : null;


  const focusedRecorder = (composeFull && !noWritableContext) || Boolean(editingEntry);
  const journalView = (
    <TelemetryView
      event={FUNNEL_EVENTS.journalViewed}
      metadata={{ surface: "journal" }}
    />
  );
  const privacyNotice = (
    <p className="order-6 text-meta leading-relaxed text-text-muted">
      {t("pilotBackboneNote")}
    </p>
  );
  const reviewNotice = anyOrganizationContext && !anyReviewEnabled && (
    <p className="order-5 text-meta leading-relaxed text-text-muted" data-testid="journal-review-not-enabled-note">
      {t("reviewNotEnabledNote")}
    </p>
  );
  const organizationNotice = actingOrgName ? (
    <p
      className="mt-1 rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2 text-xs leading-relaxed text-text-secondary"
      data-testid="journal-org-context-notice"
    >
      {t("orgContextNotice", { org: actingOrgName })}{" "}
      <Link href="/dashboard/projects" className="font-medium text-brand-blue underline-offset-2 hover:underline">
        {t("orgContextCta")}
      </Link>
    </p>
  ) : null;
  const noContextNotice = noWritableContext && !editingEntry ? await noContextCard(true) : null;
  const recorder = noContextNotice ? (
    <div id="journal-composer" className="order-1">
      {noContextNotice}
    </div>
  ) : (
    <div id="journal-composer" className="order-1">
      <div className="flex flex-col gap-3">
      {focusedRecorder && (
        <header className="flex flex-col items-start gap-2">
          <Link
            href={journalComposerHref(selectedDate ?? editingEntry?.workDate ?? null, false) as "/dashboard"}
            className="inline-flex min-h-11 items-center self-start text-support font-medium text-brand-blue underline-offset-4 hover:underline"
            data-testid="journal-compose-full-back"
          >
            ← {t("record.detailedBack")}
          </Link>
          <PageTitle>{t("navTitle")}</PageTitle>
          {organizationNotice}
        </header>
      )}
      {/* THE WORK DAY FIRST (owner P1 2026-11-21): today, yesterday, a week
          ago, the calendar, or the earlier entries — the same `?date=` the
          calendar sets. An edit keeps its own saved date, so no choice. */}
      {!editingEntry && (
        <JournalDayChoice
          today={todayIsoKey}
          selected={selectedDate}
          full={composeFull}
        />
      )}
      {editingEntry ? (
        <div className="flex flex-col gap-2">
          <JournalEntryComposer
            // Remount the composer whenever the edit target changes (see
            // git history: stale create-mode text on client-side ?editing
            // navigation).
            key={editingId ?? "new"}
            engagements={correctionEngagements.get(editingEntry.engagementContextId ?? "") ?? composerEngagements}
            contextResolution={contextResolution}
            activeWorkspaceNotice={activeWorkspaceNotice}
            contextCandidates={contextCandidates}
            activeOrganizationId={activeOrganizationId}
            directions={directions}
            workerSkills={workerSkills}
            editingEntry={editingEntry}
            templates={journalTemplates}
          />
        </div>
      ) : composeFull ? (
        <div className="flex flex-col gap-2" data-testid="journal-compose-full">
          <JournalEntryComposer
            key={selectedDate ?? "new"}
            defaultWorkDate={selectedDate}
            draftOwner={quickRecordDraftOwner(user.id, activeOrganizationId)}
            engagements={composerEngagements}
            contextResolution={contextResolution}
            activeWorkspaceNotice={activeWorkspaceNotice}
            contextCandidates={contextCandidates}
            activeOrganizationId={activeOrganizationId}
            directions={directions}
            workerSkills={workerSkills}
            templates={journalTemplates}
          />
        </div>
      ) : (
        <JournalQuickRecord
          key={selectedDate ?? "today"}
          locale={locale}
          labels={workLogLabels}
          selectedDay={selectedDate}
          draftOwner={quickRecordDraftOwner(user.id, activeOrganizationId)}
          selectedDayLabel={
            selectedDate && selectedDate !== todayIsoKey
              ? formatUtcDate(selectedDate, locale)
              : null
          }
          otherDoors={
            <p
              className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-text-muted"
              data-testid="journal-log-via-chat"
            >
              <span>{t("logViaChatBody")}</span>
              <Link
                // `?intent=log-work` — the chat opens the work-log flow on
                // arrival, never the generic greeting.
                href={"/dashboard?intent=log-work" as "/dashboard"}
                className="inline-flex min-h-11 items-center font-medium text-text-primary underline-offset-4 hover:underline"
                data-testid="journal-log-via-chat-cta"
              >
                {t("logViaChatCta")} →
              </Link>
              {/* W5 slice 2: the voice surface keeps its door. */}
              <VoiceDoor serviceConfigured={voiceServiceConfigured}>
                <Link
                  href="/dashboard/journal/voice"
                  className="inline-flex min-h-11 items-center font-medium text-text-primary underline-offset-4 hover:underline"
                  data-testid="journal-log-via-voice-cta"
                >
                  {t("logViaVoiceCta")} →
                </Link>
              </VoiceDoor>
              <Link
                href={journalComposerHref(selectedDate, true) as "/dashboard"}
                className="inline-flex min-h-11 items-center font-medium text-text-primary underline-offset-4 hover:underline"
                data-testid="journal-compose-full-link"
              >
                {t("record.detailed")} →
              </Link>
            </p>
          }
        />
      )}
      </div>
    </div>
  );

  // The existing detailed-entry and edit URLs open the recorder on its own.
  // Date selection, evidence, disclosure and save rules belong to that form.
  if (focusedRecorder) {
    return (
      <div className="flex flex-col gap-4" data-testid="journal-focused-recorder">
        {journalView}
        {recorder}
        {privacyNotice}
        {reviewNotice}
      </div>
    );
  }

  // Evidence Status Strip (v1) for the list status zone — a compact legend
  // showing which honest states the worker's entries are actually in. Derived
  // purely from the existing review result; "confirmed" lights up ONLY when a
  // real approved confirmation exists, never automatically. The signed-in
  // person IS the subject, so their own approval of their own entry never
  // counts here (decision 0028 J-2.2): the strip's "confirmed" chip and the
  // CV bridge's "confirmed" count mean another person confirmed it.
  const evidenceResultOf = (e: JournalEntryRow) =>
    deriveIndependentReviewResult(e.journal_entry_confirmations, user.id);
  const evidenceStatuses = (entries ?? []).map(evidenceResultOf);

  // Diary day-grouping (CV/records feed cleanup): the feed reads as a dated
  // diary — entries collapse under ONE day header instead of repeating the
  // date on every card. Key AND label are both the canonical UTC day (W12
  // timezone consistency): the key feeds `?date=`, which the planning
  // projection resolves in UTC, so deriving it in the ambient zone put the
  // group header and the agenda on different days for anyone off UTC.
  // Entries arrive created_at-desc, so consecutive same-day rows group in
  // order; no sort, no new data.
  type EntryDayGroup = {
    key: string;
    label: string;
    /** ISO day (YYYY-MM-DD) — the ?date= navigation key for this group. */
    isoKey: string;
    totalMinutes: number;
    entries: JournalEntryRow[];
  };
  /**
   * THE DAY AN ENTRY BELONGS TO — the day WORKED, resolved by THE canonical
   * work-time rule (`resolveWorkDayDetail`, work-time.ts).
   *
   * THE REGRESSION THIS CLOSES. The calendar started placing entries on their
   * own `work_date`; this page kept grouping by `created_at`. The same entry
   * then had two different days depending on which surface you asked, and the
   * diary's own "open in calendar" link — built from THIS key — sent the worker
   * to a day the calendar had just moved the entry off, landing them on an
   * empty day view. Yesterday's shift logged tonight is the ordinary case, so
   * this was not an edge: it was the normal path.
   *
   * DIARY DAY = MODEL DAY (issue #1689, lane B). The page then picked the
   * FIRST `work_date` row it found, while the model (`deriveEntryWorkTime`
   * → `resolveWorkDayDetail`) takes the LATEST stated one — an entry whose
   * work date was corrected sat under its old day in the diary and under
   * its corrected day in the period tile above it. One rule now decides the
   * day for the diary card, the calendar and every figure. `created_at`
   * remains the fallback for entries that never carried a work date.
   */
  const isoDayOf = (e: JournalEntryRow): string =>
    resolveWorkDayDetail(e.journal_entry_metrics ?? [], e.created_at).day;
  // Evidence drill-down (W5 slice 3): resolve ?skill= against the worker's
  // OWN skill set and narrow the diary to entries linked to it. Unknown slug
  // or links unavailable → no filter, never an invented empty diary. The
  // filter feeds ONLY the diary grouping — profile strips and CV-bridge
  // counts stay global truths (the ?date= precedent).
  const skillFilter =
    skillFilterSlug && skillLinksReady
      ? (availableSkillsForLinks.find((s) => s.slug === skillFilterSlug) ?? null)
      : null;
  const diaryEntries = skillFilter
    ? (entries ?? []).filter((e) =>
        (linksByEntry.get(e.id) ?? []).includes(skillFilter.id),
      )
    : (entries ?? []);
  // Calendar totals and focused records use the same work-time reading.
  const readEntryTime = (e: JournalEntryRow) => deriveEntryWorkTime({
    entryId: e.id,
    createdAt: e.created_at,
    originalText: e.original_text,
    metrics: e.journal_entry_metrics ?? [],
  });
  const entryMinutes = (e: JournalEntryRow) => Math.round(readEntryTime(e).totalHours * 60);
  const groupByWorkDay = (rows: readonly JournalEntryRow[]): EntryDayGroup[] => {
    // A record logged today for last week belongs with last week's records.
    const sorted = [...rows].sort((a, b) => {
      const cmp = isoDayOf(b).localeCompare(isoDayOf(a));
      return cmp !== 0 ? cmp : b.created_at.localeCompare(a.created_at);
    });
    const groups: EntryDayGroup[] = [];
    for (const e of sorted) {
      const isoKey = isoDayOf(e);
      const mins = entryMinutes(e);
      const last = groups[groups.length - 1];
      if (last && last.isoKey === isoKey) {
        last.entries.push(e);
        last.totalMinutes += mins;
      } else {
        groups.push({
          key: isoKey,
          label: formatUtcDate(isoKey, locale) ?? "",
          isoKey,
          totalMinutes: mins,
          entries: [e],
        });
      }
    }
    return groups;
  };
  const entryDayGroups = groupByWorkDay(diaryEntries);
  // The calendar reads the SAME day groups the diary renders — one grouping,
  // one set of figures, so a cell can never disagree with the day card.
  // THE ORGANIZATION'S LAYER on the same calendar (owner §11, PAST = ACTUAL):
  // the hour records the organization made about this person — the same rows
  // Work in Numbers names as the second ledger — placed on their dates as
  // minutes BESIDE the diary's own figures. Rejected rows and rows without a
  // positive figure are not actual work; a ledger that could not be read
  // (null) places nothing rather than pretending an empty past (SEP-7).
  const reportedByDay = new Map<string, number>();
  for (const r of organizationRecords ?? []) {
    if (r.status === "rejected" || !Number.isFinite(r.hours) || r.hours <= 0) continue;
    reportedByDay.set(r.workDate, (reportedByDay.get(r.workDate) ?? 0) + Math.round(r.hours * 60));
  }
  const calendarGrid = buildJournalCalendar({
    scale: calendarScale,
    anchor: resolveAnchor({
      requested: sp.month,
      selected: selectedDate ?? recordReview?.endIso ?? null,
      today: todayIsoKey,
      scale: calendarScale,
    }),
    today: todayIsoKey,
    selected: selectedDate,
    days: entryDayGroups.map((g) => ({
      iso: g.isoKey,
      entryCount: g.entries.length,
      totalMinutes: g.totalMinutes,
      /**
       * The SAME derivation the rest of the page uses for "confirmed"
       * (`deriveIndependentReviewResult` === "approved") — never a second
       * rule. The signed-in person is the subject, so a self-approval
       * (decision 0028 J-2.2) never counts as a confirmed day.
       */
      confirmedCount: g.entries.filter(
        (e) =>
          deriveIndependentReviewResult(e.journal_entry_confirmations, user.id) === "approved",
      ).length,
      reportedMinutes: reportedByDay.get(g.isoKey) ?? 0,
    })).concat(
      // days the organization recorded and the diary does not hold at all
      [...reportedByDay.entries()]
        .filter(([iso]) => !entryDayGroups.some((g) => g.isoKey === iso))
        .map(([iso, reportedMinutes]) => ({ iso, entryCount: 0, totalMinutes: 0, confirmedCount: 0, reportedMinutes })),
    ),
    // A ledger that could not be read placed nothing above; the grid says
    // so instead of wearing an empty past (SEP-7: UNKNOWN ≠ ZERO).
    reportedUnknown: organizationRecords === null,
  });
  /**
   * WHAT THE DIARY IS SHOWING (owner direction 2026-09-13). Three scopes,
   * and the calendar above always names the one in force:
   *
   *   · DAY    — `?date=` is set: exactly that day. A day with no records
   *              stays selected and shows its own empty line; it used to
   *              fall back to the whole diary, which read as "your tap did
   *              nothing" and put the endless list back on the screen.
   *   · PERIOD — `?month=` is set (the person browsed with ‹ ›): the days
   *              INSIDE the period the calendar is drawing. Without this the
   *              grid showed August while the list still showed September's
   *              last days — two answers to "which days am I looking at".
   *   · RECENT — neither: the most recent days overall, which is the right
   *              first view for someone who just opened the journal.
   *
   * Every scope is BOUNDED to `DIARY_DAY_LIMIT` with an honest count of the
   * days it is not stacking (the same rule `lib/planning/calendar-result.ts`
   * uses). Nothing is deleted and nothing is unreachable: every day is one
   * tap away on the grid.
   */
  const monthRequested = isIsoDay(sp.month);
  const dayFilterActive = selectedDate !== null;
  const diaryScope: "day" | "period" | "recent" = dayFilterActive
    ? "day"
    : monthRequested
      ? "period"
      : "recent";
  const scopedDayGroups =
    diaryScope === "day"
      ? entryDayGroups.filter((g) => g.isoKey === selectedDate)
      : diaryScope === "period"
        ? entryDayGroups.filter(
            (g) =>
              g.isoKey >= calendarGrid.rangeStart && g.isoKey <= calendarGrid.rangeEnd,
          )
        : entryDayGroups;
  const periodReview = recordReview && isJournalPeriodReview(recordReview.review) ? recordReview : null;
  const displayedDayGroups = requestedRecords
    ? groupByWorkDay(recordEntries ?? []).filter((group) => !selectedDate || group.isoKey === selectedDate)
    : hasBaseRecordFocus ? scopedDayGroups.flatMap((group) => {
        const matches = (e: JournalEntryRow) => {
          if (!recordReview) return false;
          const time = readEntryTime(e);
          return isReviewedRecord(recordReview, {
            day: group.isoKey,
            createdAt: e.created_at,
            engagementContextId: e.engagement_context_id ?? null,
            projectId: e.project_id ?? null,
            confirmed: evidenceResultOf(e) === "approved",
            hours: time.totalHours,
            hasDuration: statesDuration(time),
            hasUnlabelledHours: hasUnlabelledWorkHours(time, e.journal_entry_metrics ?? []),
          });
        };
        const selected = selectJournalRecordGroup(group, matches, entryMinutes);
        return selected ? [selected] : [];
      })
    : scopedDayGroups;
  const baseVisibleDayGroups =
    periodReview ? displayedDayGroups.slice(0, JOURNAL_PERIOD_DAY_LIMIT)
      : diaryScope === "day" || hasBaseRecordFocus ? displayedDayGroups : displayedDayGroups.slice(0, DIARY_DAY_LIMIT);
  const isAwaitingEntry = (entry: JournalEntryRow) => isAwaitingEvidenceReview(evidenceResultOf(entry));
  const hasVisibleAwaitingEvidence = baseVisibleDayGroups.some((group) => group.entries.some(isAwaitingEntry));
  const visibleDayGroups = awaitingEvidence
    ? baseVisibleDayGroups.flatMap((group) => {
        const selected = selectJournalRecordGroup(group, isAwaitingEntry, entryMinutes);
        return selected ? [selected] : [];
      })
    : baseVisibleDayGroups;
  const focusedRecordCount = hasRecordFocus
    ? visibleDayGroups.reduce((total, group) => total + group.entries.length, 0)
    : 0;
  const baseVisibleRecordCount = requestedRecords
    ? baseVisibleDayGroups.reduce((total, group) => total + group.entries.length, 0)
    : 0;
  // Every record the review found, the days one link further included.
  const reviewedRecordCount = displayedDayGroups.reduce((n, g) => n + g.entries.length, 0);
  const focusTruncated = Boolean(recordReview) && entriesRead.ok && entriesRead.coverage.truncated;
  const filedReview = recordReview?.review === "filed" ? recordReview : null;
  const tFiled = filedReview ? await getTranslations("historyContext") : null;
  const repairReview = recordReview?.review === "untimed" || recordReview?.review === "unlabelled" ? recordReview.review : null;
  const tEvidenceStatus = awaitingEvidence ? await getTranslations("evidenceStatus") : null;
  const hiddenDayCount = Math.max(0, displayedDayGroups.length - baseVisibleDayGroups.length);
  // The records behind the note: the same window (or the drawn period, or the
  // whole diary), continued from the first day this screen does not open.
  const hiddenDaysHref = hiddenDayCount > 0
    ? journalRecordReviewHref(
        periodReview?.review ?? "recorded",
        {
          startIso: periodReview ? periodReview.startIso : diaryScope === "period" ? calendarGrid.rangeStart : null,
          endIso: displayedDayGroups[baseVisibleDayGroups.length].isoKey,
          work: periodReview?.work,
        },
        skillFilterSlug,
      )
    : null;
  const periodStatus = periodReview?.review === "confirmed"
    ? (await getTranslations("evidenceStatus"))("confirmed.label")
    : periodReview?.review === "actual"
      ? (await getTranslations("cvExport.premium"))("analytics.states.actual")
      : null;
  const reviewedJob = recordReview?.work?.engagementContextId;
  // Query params the calendar must keep when it changes the day — a skill
  // drill-down or a chosen period is not undone by tapping a date.
  const calendarCarry: Record<string, string> = {};
  if (skillFilterSlug) calendarCarry.skill = skillFilterSlug;
  if (periodKey !== "all") calendarCarry.period = periodKey;
  if (calendarScale !== "month") calendarCarry.cal = calendarScale;
  // THE SELECTED DAY AS ONE OBJECT (Step 2). Built only from the rows already
  // loaded above — the same entries, metrics, confirmations and skill links
  // the cards below render — plus the day's own photo previews under the
  // viewer's session. A day with no entries draws no object.
  const selectedDayGroup =
    dayFilterActive && selectedDate && !hasRecordFocus
      ? (entryDayGroups.find((g) => g.isoKey === selectedDate) ?? null)
      : null;
  let dayObject: ReturnType<typeof buildDayObject> | null = null;
  let dayPhotos: DayPhotoPreviews = { status: "ok", photos: [], total: 0 };
  if (selectedDayGroup && selectedDayGroup.entries.length > 0) {
    const photoCounts = await readPhotoCountsByEntry(
      supabase,
      selectedDayGroup.entries.map((e) => e.id),
    );
    dayObject = buildDayObject(
      selectedDayGroup.entries.map((e) => {
        const metrics = e.journal_entry_metrics ?? [];
        const site = metrics.find((m) => m.metric_slug === "site_name");
        const dir = metrics.find((m) => m.metric_slug === "work_direction");
        const verification = deriveWorkVerificationState({
          reviewResult: deriveReviewResult(e.journal_entry_confirmations),
          context: e.engagement_context_id
            ? (contextFacts.get(e.engagement_context_id) ?? null)
            : null,
          // The signed-in person IS the subject: their own approval is
          // `self_confirmed`, never "manager confirmed" (review-status.ts).
          selfConfirmedOnly: isSelfConfirmedOnly(e.journal_entry_confirmations, user.id),
        });
        const org = e.engagement_context_id
          ? engagementChips.get(e.engagement_context_id)?.label
          : null;
        const time = readEntryTime(e);
        return {
          id: e.id,
          places: [org, site?.value_text?.trim() || null].filter(
            (v): v is string => Boolean(v) && v !== "—",
          ),
          activity: dir?.value_text ? tProf(dir.value_text) : null,
          minutes: Math.round(time.totalHours * 60),
          dayUnits: time.totalDayUnits,
          hasDuration: statesDuration(time),
          verification: verification.state,
          decisions: deriveReviewTimeline(e.journal_entry_confirmations),
          photoCount: photoCounts.get(e.id) ?? 0,
          skills: (linksByEntry.get(e.id) ?? []).flatMap((sid) => {
            const slug = idToSlug.get(sid);
            const name = slug ? skillNameOf(slug) : null;
            return name
              ? [{ id: sid, name, confirmed: verification.state === "verified" }]
              : [];
          }),
        };
      }),
    );
    dayPhotos = await readDayPhotoPreviews(selectedDayGroup.entries.map((e) => e.id));
  }
  const journalEvidenceActive: EvidenceStatus[] = ["self_declared"];
  if (hasVisibleAwaitingEvidence)
    journalEvidenceActive.push("awaiting_confirmation");
  if (visibleDayGroups.some((group) => group.entries.some((entry) => evidenceResultOf(entry) === "approved")))
    journalEvidenceActive.push("confirmed");

  // Journal → CV bridge (IA: one path between the work log and the CV it
  // feeds). Honest counts only — confirmed entries are what surface as proof
  // on the Verified CV; the link makes that relationship visible instead of
  // leaving the worker to wonder where a logged entry "went".
  const confirmedEntryCount = evidenceStatuses.filter(
    (s) => s === "approved",
  ).length;
  const totalEntryCount = (entries ?? []).length;

  // Proof-engine loop strip (Sprint v2 §3) — the journal is the PROOF ENGINE,
  // not a diary: one dense line showing the real loop state from data already
  // loaded on this page (no extra queries): entries in the model's 30-day
  // period (`entriesThisMonth`, derived below the model), distinct declared
  // skills with journal-entry evidence links, manager/client CONFIRMED
  // skills. Counts are honest zeros until real activity exists.
  const evidencedSkillIds = new Set<string>();
  for (const ids of linksByEntry.values()) {
    for (const id of ids) evidencedSkillIds.add(id);
  }

  // "Work in numbers" (issue #1689): derived from EXACTLY the entries, links
  // and declared skills loaded above — no second read, so the figures can
  // never disagree with the diary beneath them. Unreadable entries or links
  // → the section is withheld rather than rendered as zero hours (SEP-7).
  const todayIso = viewerToday.todayIso;
  // ONE bounded photo-count read over the live entries — shared by the work
  // intelligence (evidence strength) and each row's EvidenceChain below.
  const entryPhotoCounts = entryPhotoCountsRead
    ? await entryPhotoCountsRead
    : entries
      ? await readPhotoCountsByEntry(
          supabase,
          entries.map((e) => e.id),
        )
      : null;
  const assembleWork = (focus: WorkPeriodKey) =>
    entries && skillLinksReady
      ? assembleWorkIntelligence({
          entries,
          linksByEntry,
          provenanceByEntry,
          skillRows: (skillIdRows ?? []) as unknown as WorkerSkillSourceRow[],
          todayIso,
          horizonIso: viewerToday.horizonIso,
          focus,
          coverage: entriesRead.ok
            ? {
                entriesRead: entriesRead.coverage.entriesRead,
                truncated: entriesRead.coverage.truncated,
                linksTruncated: linkRead.truncated,
              }
            : undefined,
          // Evidence strength needs to know which entries carry photos —
          // one bounded read over the live ids already in hand.
          photoCountByEntry: entryPhotoCounts ?? new Map<string, number>(),
          // The signed-in person IS the subject: their own approval of their
          // own entry is not a confirmation (review-status.ts).
          subjectProfileId: user.id,
          organizationRecords,
          organizationPeriodRecords,
        })
      : null;
  const workIntelligence = assembleWork(periodKey);
  // The person has no journal entry at all (the model's own signal, the one
  // the numbers lead reads) — the screen then carries ONE empty state.
  const journalHasNoEntries = dominantAnswer(workIntelligence, []).kind === "no_entries";
  // THE STRIP'S MONTH IS THE MODEL'S (issue #1689, lane B). This counted
  // entries by the `created_at` CALENDAR month while the section's "30
  // days" tile counted by the work day over a rolling window — two numbers
  // for one word. The strip now reads the model's own `month` row (30 UTC
  // days ending today, by the day WORKED) and names it with the section's
  // period label. When the model is withheld (links unreadable) the same
  // rule is applied by hand over the loaded entries — the model's day and
  // the model's bounds, never a third definition.
  const monthBounds = workPeriodBounds("month", todayIso);
  const entriesThisMonth =
    workIntelligence?.periods.find((p) => p.key === "month")?.entries ??
    (entries ?? []).filter((e) => {
      const day = resolveWorkDayDetail(e.journal_entry_metrics ?? [], e.created_at).day;
      return day >= (monthBounds.startIso ?? day) && day <= monthBounds.endIso;
    }).length;
  // The profession / unit / context label helpers the full figures block
  // needed moved with it to the station (`numbers/page.tsx`); the summary
  // card here names skills only, through the one catalogue reader above.

  // Mano CV identity lead — the player-card/avatar identity that opens the Mano
  // CV surface, above the work records. Worker-scoped real data only (null for
  // non-worker accounts, which never reach this branch). The same premium card
  // used elsewhere; `/dashboard/player-card` redirects here.
  //
  // Four serial reads become two round trips, issuing exactly the same set of
  // reads as before: the avatar never depended on the card, and the labels and
  // the thermometer are both gated on the SAME `manoCard` non-null check — so
  // they resolve together, and neither is fetched when there is no card.
  const manoReads = earlyManoReads ?? startManoReads();
  const [manoCard, manoAvatar, manoRelationships] = await manoReads.batch;
  const [manoCardLabels, manoThermometer] = manoCard
    ? await Promise.all([
        // Hours per engagement on the card — the SAME journal model this
        // page already assembled above, joined on engagement id; no second
        // read, no second ledger.
        buildPlayerCardLabels(manoCard, {
          contexts: workIntelligence?.contexts ?? null,
          // The identity stage's fact strip: the SAME model's all-time row.
          allTime: workIntelligence?.periods.find((p) => p.key === "all") ?? null,
          allTimeTruncated: workIntelligence?.coverage.truncated ?? false,
          ...experienceFiguresOf(workIntelligence, manoRelationships),
        }),
        manoReads.thermometer,
      ])
    : [null, null];

  // Journal → CV bridge: make the one path between the work log and the CV it
  // feeds visible. Honest counts only when entries exist; with no entries yet
  // the line stays as a quiet zero-state so the direct CV link is ALWAYS
  // reachable from the journal (cv-workspace-ia). ONE element, rendered in ONE
  // of two places: once the person has entries it leads the records list, so
  // the CV — where a manager's confirmation shows as confirmed work — is one
  // tap from the journal on a phone instead of two (open the status
  // disclosure, then the link). With no entry yet it stays inside the
  // disclosure: the empty state already says the list is empty, and the
  // recorder's saved state carries its own CV link.
  const cvBridgeLeads = entries !== null && totalEntryCount > 0;
  const cvBridge = (
    <p
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta leading-relaxed text-text-muted"
      data-testid="journal-cv-bridge"
    >
      <span>
        {entries === null
          ? t("cvBridgeUnavailable")
          : totalEntryCount > 0
            ? t("cvBridge", {
                confirmed: confirmedEntryCount,
                total: totalEntryCount,
              })
            : t("cvBridgeEmpty")}
      </span>
      <Link
        href="/cv?tab=experience"
        className={chipLinkClassName(false)}
        data-testid="journal-cv-bridge-link"
      >
        {t("cvBridgeLink")} →
      </Link>
    </p>
  );

  return (
    <div className="flex flex-col gap-6">
      {journalView}
      <header id="mano-cv-top" className="flex flex-col gap-1 scroll-mt-20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <PageTitle>{t("navTitle")}</PageTitle>
          <Link
            href="/dashboard"
            data-testid="room-my-spaces-link"
            className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-border-subtle px-2.5 text-xs font-medium text-text-secondary transition-colors hover:border-ink-500 hover:text-text-primary"
          >
            {tSpaces("mySpaces")} →
          </Link>
        </div>
        <p
          className="text-sm leading-relaxed text-text-secondary"
          data-testid="journal-nav-subtitle"
        >
          {t("navSubtitle")}
        </p>
        {organizationNotice}
      </header>

{/* The page-local quick-nav strip is gone (target worker IA 2026-09-13
          §4: a second nav strip is card soup) — three first-level blocks
          lead on a phone: recording, today's records, one numbers card. */}

      {/* Mano CV identity lead: player-card/avatar identity at the top of the
          Mano CV surface; the work records follow below. IA cleanup v2 (#5):
          the readiness PANEL (detailed pillars + next steps) is collapsed into
          a disclosure so the readiness signal is shown ONCE prominently (the
          player card), not twice stacked — the actionable detail stays one tap
          away without lengthening the page. */}
      {/* Owner UX recovery v1: the journal leads with the WORK RECORDS, not
          the CV identity. The player card (and its readiness detail) stays
          one tap away in a single disclosure — the diary is no longer pushed
          below a full identity block on every visit. */}
      {/* OWNER RULING 2026-08-28 — SUPERSEDES the 2026-07-30 always-open rule.
          That rule existed for ONE reason: a closed disclosure made the avatar
          menu's "Mano kortelė" deep-link land on a 40px summary row. The link
          was the casualty, not the collapse. #1317 removed that limitation by
          generalising `DetailsHashOpener` — it opens the disclosure for its own
          id AND for any id nested inside it — so the deep link now arrives at an
          OPEN card whether or not the default is open.
          With the technical reason gone, the default reverts to what the page is
          for: the Journal's first viewport is the work RECORDS and the composer,
          not 2118px of identity block the visitor did not ask for on every
          visit. Nothing is hidden and nothing moves: the same card, the same
          readiness panel, the same anchor, the same quick-nav entry and the same
          avatar-menu link — one tap, or zero taps when you arrived by link. */}
      {manoCard && manoCardLabels ? (
        <details
          id="mano-cv-identity"
          // A requested card mode (?card=skills — a link, the chat) opens the
          // card on that mode; otherwise it stays one tap away as before.
          open={cardMode !== null || undefined}
          className="group order-4 rounded-md border border-border-subtle bg-surface-1/50 scroll-mt-20"
          data-testid="mano-cv-player-card-lead"
        >
          <summary className="flex min-h-11 cursor-pointer list-none items-center px-4 font-mono text-meta uppercase tracking-label text-text-secondary hover:text-text-primary">
            <span className="inline-flex items-center gap-2">
              <span
                aria-hidden
                className="transition-transform group-open:rotate-90"
              >
                ›
              </span>
              {tTabs("playerCard")}
            </span>
          </summary>
          {/* The deep link is what made this disclosure open-by-default; this
              is the mechanism that replaces it. Mounted INSIDE the disclosure
              so it can never be separated from the element it answers for. */}
          <DetailsHashOpener targetId="mano-cv-identity" />
          <div className="flex flex-col gap-4 px-4 pb-4">
            <WorkerPlayerCard
              card={manoCard}
              labels={manoCardLabels}
              thermometer={manoThermometer}
              avatarUrl={manoAvatar.signedUrl}
              initialMode={cardMode ?? "identity"}
              // This page is read for the person's worker row: their profile
              // has the direction block.
              directionDoor
              divisions={
                <CardDivisions
                  // A division is read from the whole history, never from the
                  // period chosen above: the same rows, assembled for all time.
                  reading={derivePersonDivisions({
                    wi: periodKey === "all" ? workIntelligence : assembleWork("all"),
                    organizationHours: null,
                  })}
                  locale={locale}
                  t={tDivisions}
                  activityName={(key) => (tProf.has(key) ? tProf(key) : key)}
                />
              }
            />
            <WorkerReadinessPanel card={manoCard} />
          </div>
        </details>
      ) : null}

      {/* P0 UX rescue: removed the read-only project-context note and the
          self-progress counter (noise, not actionable here). The pilot note is
          kept but demoted to ONE compact footnote — it is guard-required
          (journal-evidence-clarity + product-readiness) and stays honest
          (private + not yet externally confirmed). */}
      {privacyNotice}

      {/* v4 — when the worker arrived via ?editing=<id> from the entries
          list, prefill the composer with that entry's original_text and
          flip its save path to the supersede RPC. Only unconfirmed
          entries are eligible (the lookup filters by zero confirmations);
          a confirmed-id is silently ignored so the worker can't be tricked
          into "editing" a confirmed entry — they would need the explicit
          correction-request UI for that. */}
      {reviewNotice}
      {/* RECORDING FIRST (target worker IA 2026-09-13 §2, "Mano darbas"):
          the compact text-first flow is the default — one sentence (what ·
          where · how long · optional photo) → the readback of what was
          understood → one confirm — over the SAME deterministic reader and
          the SAME createJournalEntry path the conversation uses. The full
          composer renders for an EDIT (?editing=<id> — the supersede path
          stays canonical) and behind the explicit "detaliau" door
          (?compose=full); it is never the first thing a worker sees. The
          conversation and the voice door stay reachable as text links inside
          the recorder (§1.5: nothing removed). */}
      {recorder}

      {/* MANO VEIKLA SKAIČIAIS — one compact card (target IA §2): the
          dominant-skill sentence and this period's hours, from the SAME
          model the diary beneath was derived from, with the station as the
          figures' stable destination. UNKNOWN (unreadable entries or links)
          is said as such — never a zero that reads as "no work" (SEP-7). */}
      {(() => {
        const wi = workIntelligence;
        const rows = wi ? skillRows(wi, skillNameOf).filter((r) => r.name !== null) : [];
        const answer = dominantAnswer(wi, rows);
        const period = wi ? focusPeriod(wi) : null;
        const scope = wi ? scopeText(wi, locale, tIntel) : tIntel("numbers.scope.all");
        const openChecks = wi ? splitChecks(wi.checks).open.length : 0;
        // ONE EMPTY STATE (owner P0 2026-11-23). A journal with no entries
        // at all said so three times in a row: under the calendar, in the
        // list's empty state and here. The list's empty state is the one
        // that carries the action, so it speaks alone; this card returns
        // with the first entry.
        if (answer.kind === "no_entries") return null;
        return (
          <section
            id="work-intelligence"
            className="order-3 scroll-mt-20"
            data-testid="journal-numbers-summary"
            data-answer={answer.kind}
            data-period={wi?.scope ?? periodKey}
          >
            <Card compact className="flex flex-col gap-3">
              <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
                {tIntel("numbers.stationTitle")}
              </h2>
              <DominantLead
                answer={answer}
                period={period}
                scope={scope}
                locale={locale}
                t={tIntel}
                untimedWords={(n) => tOpen("untimed", { n })}
                compact
              />
              {openChecks > 0 ? (
                <Link
                  href={`${WORK_IN_NUMBERS_HREF}?period=${wi?.focus ?? periodKey}#wi-checks` as "/dashboard"}
                  className="inline-flex min-h-11 items-center self-start text-meta leading-relaxed text-state-warning underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                  data-testid="journal-numbers-open-checks"
                  data-open-checks={openChecks}
                >
                  {tIntel("numbers.checksOpen", { count: openChecks })}
                </Link>
              ) : null}
              <Link
                href={
                  `${WORK_IN_NUMBERS_HREF}?period=${wi?.focus ?? periodKey}` as "/dashboard"
                }
                className="inline-flex min-h-11 items-center self-start text-support font-medium text-brand-blue underline-offset-4 hover:underline"
                data-testid="journal-numbers-link"
              >
                {tIntel("numbers.openStation")} →
              </Link>
            </Card>
          </section>
        );
      })()}

      {/* Entry list — compact recent history AFTER the composer (Wagon 5
          first-view order). Newest day open, older days collapsed. Visual
          order is set with `order-*` on these flex-column children. */}
      <section
        id="journal-entries"
        className="order-2 flex flex-col gap-3 scroll-mt-4"
        data-testid="journal-entries"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-baseline gap-2 font-display text-lg font-semibold text-text-primary">
            {t("listTitle")}
            {(entries ?? []).length > 0 && (
              <span
                className="font-mono text-xs font-normal text-text-muted"
                data-testid="journal-entries-count"
              >
                {(entries ?? []).length}
              </span>
            )}
          </h2>
          {/* The ONE primary action lives in the log-via-chat block above
              (owner audit §6.1) — no duplicate gradient CTA here. */}
        </div>
        {cvBridgeLeads ? cvBridge : null}
        {/* Evidence drill-down (W5 slice 3): a player-card evidence bar lands
            here with ?skill=<slug>. The strip names the active filter and the
            REAL count, and offers the one way back — never a silent subset. */}
        {skillFilter && (
          <div
            className="flex flex-wrap items-center gap-2 rounded-md border border-brand-blue/40 bg-brand-blue/5 px-3 py-2"
            data-testid="journal-skill-filter"
          >
            <span className="text-sm leading-relaxed text-text-primary">
              {t("skillFilterActive", {
                name: skillFilter.name,
                count: diaryEntries.length,
              })}
            </span>
            <Link
              href={"/dashboard/journal#journal-entries" as "/dashboard"}
              data-testid="journal-skill-filter-clear"
              className={buttonLinkClassName("secondary", "sm")}
            >
              {t("skillFilterClear")}
            </Link>
          </div>
        )}
        {/* THE CALENDAR (owner direction 2026-09-13). The records live on a
            real calendar — month or week — and tapping a day shows exactly
            that day below, with that day's actions. The day chips this
            replaces could only ever show the days that already had records,
            in one flat strip, over an endless list of date headings: the
            person could not see the shape of their own month and could not
            reach a day that held nothing yet. Same days, same figures
            (`entryDayGroups`), a shape a person can read. */}
        <JournalCalendar
          grid={calendarGrid}
          locale={locale as ActiveLocale}
          selected={selectedDate}
          carry={calendarCarry}
          quietWhenEmpty={journalHasNoEntries}
          recordsUnknown={entries === null}
        />
        {/* The selected day links to its recorder, the calendar and the
            personal gallery, with the date carried through each link. */}
        {dayFilterActive && selectedDate && (
          <div
            id="journal-day-actions"
            className="flex scroll-mt-20 flex-col gap-2"
            data-testid="journal-day-actions"
            data-day={selectedDate}
          >
            <time dateTime={selectedDate} className="font-display text-sm font-semibold text-text-primary">
              {selectedDateLabel}
            </time>
            <PremiumActionDeck
              ariaLabel={selectedDateLabel}
              size="compact"
              items={[
                // Without a current job there is no recorder to open.
                ...(noWritableContext
                  ? []
                  : [
                      {
                        key: "record",
                        href: journalComposerHref(selectedDate, false),
                        icon: NotebookPen,
                        label: t("dayNav.recordOnDay"),
                        testId: "journal-day-record",
                      },
                    ]),
                {
                  key: "calendar",
                  href: `/dashboard/planning?view=day&date=${selectedDate}`,
                  icon: CalendarDays,
                  label: t("dayNav.openInCalendar"),
                  testId: "journal-day-open-calendar",
                },
                {
                  key: "gallery",
                  href: selectedDayGalleryHref,
                  icon: Images,
                  label: tGallery("title"),
                  testId: "journal-day-open-gallery",
                },
              ]}
            />
          </div>
        )}
        {dayObject && selectedDate ? (
          <JournalDayObject
            day={dayObject}
            iso={selectedDate}
            locale={locale}
            photos={dayPhotos}
            galleryHref={selectedDayGalleryHref}
            skillSlugById={new Map(availableSkillsForLinks.map((s) => [s.id, s.slug]))}
          />
        ) : null}
        {/* Wagon 5 first view: the status/legend/count lines are REAL and
            stay word-for-word — but behind ONE deliberate disclosure, so the
            default view is input + history, not a wall of technical status.
            (journal-evidence-clarity honesty copy unchanged inside.) */}
        <details
          className="group rounded-md border border-border-subtle bg-surface-1/40"
          data-testid="journal-status-details"
        >
          <summary className="flex min-h-11 cursor-pointer select-none items-center px-3 text-xs font-medium text-text-secondary hover:text-text-primary">
            {t("statusExplainer")}
          </summary>
          <div className="flex flex-col gap-2 px-3 pb-3">
        {/* Honest "who can confirm" line above the entry list: the status chips
            below show "confirmed / awaiting", so name plainly who can actually
            move an entry to confirmed today — only manager / owner / external
            (client) manager. Until then it stays self-declared. No broad
            confirmer is implied. */}
        <p
          className="text-meta leading-relaxed text-text-muted"
          data-testid="journal-who-can-confirm"
        >
          {t("whoCanConfirm")}
        </p>
        {/* Evidence Status Strip — one compact legend in the status zone (not
            per row, to avoid overloading the list) that visually separates a
            worker's own self-declared record from a real confirmation. */}
        {entries !== null && !selectedRecordsUnavailable && visibleDayGroups.length > 0 && (
          <EvidenceStatusStrip
            active={journalEvidenceActive}
            awaitingHref={hasVisibleAwaitingEvidence ? journalAwaitingRecordsHref(evidenceScope) : undefined}
            data-testid="journal-evidence-status-strip"
          />
        )}
        {/* The CV bridge sits here while there is no entry yet (or the list
            could not be read); once entries exist it leads the records
            above, outside this disclosure. */}
        {cvBridgeLeads ? null : cvBridge}
        {/* Proof-engine loop strip — ONE dense row, real counts only:
            įrašai → įgūdžių įrodymai → CV → pasiūlymai. A failed
            list read shows no counts at all (SEP-7). */}
        {entries !== null && (
          <p
            className="text-meta leading-relaxed text-text-muted"
            data-testid="journal-proof-loop"
          >
            {((strip) =>
              entriesThisMonth > 0 ? (
                <Link
                  href={journalRecordReviewHref("recorded", monthBounds) as "/dashboard"}
                  className="inline-flex min-h-11 items-center underline-offset-4 hover:text-text-primary hover:underline"
                  data-testid="journal-proof-loop-records"
                >
                  {strip}
                </Link>
              ) : (
                strip
              ))(
              t("proofLoop.stripPeriod", {
                entries: entriesThisMonth,
                period: t("intelligence.period.month"),
                evidenced: evidencedSkillIds.size,
                confirmed: verifiedSkillIds.size,
              }),
            )}{" "}
            <Link
              href="/cv"
              className="font-medium text-brand-blue hover:underline"
              data-testid="journal-proof-loop-cv-link"
            >
              {t("proofLoop.cvLink")} →
            </Link>
          </p>
        )}
          </div>
        </details>
        {hasRecordFocus ? (
          // The loading state takes the link's own scroll, so the page brings
          // the records it was opened for into view itself.
          <RevealOnMount key={JSON.stringify(sp)} targetId={JOURNAL_FOCUSED_RECORDS_ID} block="start" />
        ) : null}
        {entries === null || selectedRecordsUnavailable ? (
          /* The list read FAILED. Not an empty journal and not an empty day:
             no first-entry door, no "nothing on this day" (SEP-7). */
          <div
            id={hasRecordFocus ? JOURNAL_FOCUSED_RECORDS_ID : undefined}
            role="status"
            className="flex scroll-mt-20 flex-col gap-1 rounded-md border border-border-subtle bg-surface-1/40 px-4 py-4"
            data-testid="journal-list-unavailable"
          >
            <p className="text-sm font-medium text-text-primary">{t("listUnavailableTitle")}</p>
            <p className="text-sm leading-relaxed text-text-secondary">{t("listUnavailable")}</p>
          </div>
        ) : hasRecordFocus && focusedRecordCount === 0 ? (
          <p
            id={JOURNAL_FOCUSED_RECORDS_ID}
            className="scroll-mt-20 text-sm text-text-secondary"
            role="status"
            data-testid={awaitingEvidence ? "journal-awaiting-evidence-empty" : undefined}
          >
            {focusTruncated
              ? t("intelligence.coverageTruncated", { count: entries?.length ?? 0 })
              : tEvidenceStatus && (!hasBaseRecordFocus || baseVisibleDayGroups.length > 0)
                ? <>{tEvidenceStatus("awaiting_confirmation.label")} · 0</>
                : periodReview && !repairReview ? t("dayNav.periodEmpty") : t("errors.entryNotFound")}
          </p>
        ) : diaryScope !== "recent" && visibleDayGroups.length === 0 ? (
          /* A day — or a period — the person navigated to that holds no
             records. A real answer over a known window (SEP-7: a recorded
             zero, not an unknown), with the one action that changes it and
             the way back to every day. */
          <Card
            compact
            variant="empty"
            className="flex flex-col gap-2"
            data-testid="journal-day-empty"
            data-day={selectedDate ?? calendarGrid.rangeStart}
            data-scope={diaryScope}
          >
            <p className="text-sm leading-relaxed text-text-secondary">
              {diaryScope === "day" ? t("dayNav.dayEmpty") : t("dayNav.periodEmpty")}
            </p>
            {noWritableContext ? null : (
              <Link
                href={journalComposerHref(selectedDate, false) as "/dashboard"}
                className="inline-flex min-h-11 items-center self-start text-support font-medium text-brand-blue underline-offset-4 hover:underline"
                data-testid="journal-day-empty-record"
              >
                {t("dayNav.recordOnDay")} →
              </Link>
            )}
          </Card>
        ) : !hasRecordFocus && (entries ?? []).length === 0 ? (
          <EmptyState
            testId="journal-empty-state"
            title={t("listEmptyTitle")}
            why={t("listEmpty")}
            next={t("listEmptyNext")}
            // Same hand-off as the log-via-chat CTA: land IN the work-log
            // flow, not on the generic greeting. "Create your first entry"
            // that drops the worker on the home screen is the exact
            // interaction the tester read as being thrown out of the journal.
            // SECONDARY (activation audit fix #7): the ONE primary on an empty
            // journal is the recorder ABOVE this list; this door LEAVES the
            // page, so it is bordered, never a second gradient button.
            cta={{ label: t("listEmptyCta"), href: "/dashboard?intent=log-work", variant: "secondary" }}
          />
        ) : (
          <div
            id={hasRecordFocus ? JOURNAL_FOCUSED_RECORDS_ID : undefined}
            className="flex scroll-mt-20 flex-col gap-4"
          >
            {tEvidenceStatus && <p className="text-sm font-medium text-text-primary" data-testid="journal-awaiting-evidence">
              {tEvidenceStatus("awaiting_confirmation.label")} · {focusedRecordCount}
            </p>}
            {repairReview && (
              <p className="text-sm font-medium text-text-primary" data-testid="journal-repair-records" data-review={repairReview}>
                {tOpen(repairReview, { n: reviewedRecordCount })}
              </p>
            )}
            {filedReview && tFiled && (
              <p className="text-sm font-medium text-text-primary" data-testid="journal-filed-records">
                {[
                  tFiled("recordedAt"),
                  formatUtcDate(filedReview.endIso, locale),
                  t("dayObject.records", { count: focusedRecordCount }),
                ].join(" · ")}
              </p>
            )}
            {periodReview && !repairReview && (
              <p className="text-sm font-medium text-text-primary" data-testid="journal-period-records" data-review={periodReview.review}>
                {[
                  periodStatus,
                  reviewedJob ? engagementChips.get(reviewedJob)?.label : null,
                  periodReview.startIso === periodReview.endIso
                    ? formatUtcDate(periodReview.endIso, locale)
                    : `${formatUtcDate(periodReview.startIso ?? displayedDayGroups[displayedDayGroups.length - 1].isoKey, locale)} – ${formatUtcDate(periodReview.endIso, locale)}`,
                  t("dayObject.records", { count: reviewedRecordCount }),
                ].filter(Boolean).join(" · ")}
              </p>
            )}
            {focusTruncated ? (
              <p className="text-sm text-text-secondary" role="status">
                {t("intelligence.coverageTruncated", { count: entries?.length ?? 0 })}
              </p>
            ) : requestedRecords && baseVisibleRecordCount < requestedRecords.size ? (
              <p className="text-sm text-text-secondary" role="status">{t("errors.entryNotFound")}</p>
            ) : null}
            {(() => {
              // THE STREAM'S SCALE (premium journal, 2026-09-29): each day's
              // bar is drawn against the longest day on screen — the same
              // rhythm the calendar week draws, from the same figures.
              const maxDayMinutes = Math.max(
                60,
                ...visibleDayGroups.map((g) => g.totalMinutes),
              );
              const weekdayFmt = createUtcFormatter(locale, { weekday: "long" });
              const yesterdayIso = new Date(
                Date.parse(`${todayIsoKey}T00:00:00Z`) - 86_400_000,
              )
                .toISOString()
                .slice(0, 10);
              return visibleDayGroups.map((group, idx) => {
              // Compact day card: date + entry count + summed hours (only when
              // the day has time entries). Newest day open, older days collapse
              // so the records surface stays a tidy diary, not an endless raw
              // feed — every entry is still kept under its exact day.
              const totalLabel =
                group.totalMinutes > 0
                  ? formatDuration(
                      group.totalMinutes,
                      "minutes", durationLocale(locale),
                    )
                  : null;
              return (
                <details
                  key={group.key}
                  open={hasRecordFocus || idx === 0}
                  className="group card-border"
                  data-testid="journal-day-group"
                  data-day={group.key}
                >
                  <summary className="relative flex min-h-[3.5rem] cursor-pointer list-none items-center justify-between gap-3 overflow-hidden px-4 py-3 [&::-webkit-details-marker]:hidden">
                    {/* The day's length as a line along the header's foot. */}
                    {group.totalMinutes > 0 ? (
                      <span
                        aria-hidden
                        className="rhythm-grow-x absolute bottom-0 left-0 h-0.5 bg-gradient-to-r from-brand-cyan/70 to-brand-cyan/20"
                        style={{
                          width: `${Math.max(4, (group.totalMinutes / maxDayMinutes) * 100)}%`,
                        }}
                      />
                    ) : null}
                    <span className="flex min-w-0 items-center gap-3">
                      <span
                        aria-hidden
                        className="text-text-muted transition-transform group-open:rotate-90"
                      >
                        ▸
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                          {group.isoKey === todayIsoKey
                            ? t("stream.today")
                            : group.isoKey === yesterdayIso
                              ? t("stream.yesterday")
                              : (weekdayFmt(group.isoKey) ?? "")}
                        </span>
                        <span
                          className="font-display text-base font-semibold text-text-primary sm:text-lg"
                          data-testid="journal-day-header"
                        >
                          {group.label}
                        </span>
                      </span>
                    </span>
                    <span className="flex items-center gap-3 font-mono text-meta uppercase tracking-label text-text-muted">
                      {totalLabel && (
                        <span
                          className="font-display text-xl font-bold normal-case tracking-tightest text-text-primary tabular-nums sm:text-2xl"
                          data-testid="journal-day-hours"
                        >
                          {totalLabel}
                        </span>
                      )}
                      <span
                        className="rounded-full border border-ink-500 px-1.5 py-0.5"
                        data-testid="journal-day-count"
                      >
                        {group.entries.length}
                      </span>
                    </span>
                  </summary>
                  {/* The day's entries are ONE work spine (work-world
                      grammar): every entry a node whose diamond carries its
                      honest evidence standing. Same rows, same order, same
                      words — only the shape is shared with identity/history. */}
                  <div className="px-4 pb-4">
                  <WorkSpine>
                    {(() => {
                    // ONE explanation per state per day (owner 2026-10-10: the
                    // same sentence was repeated on every card). The first entry
                    // in a state carries the sentence + next step; later entries
                    // in the SAME state show the state chip only.
                    const explainedStates = new Set<string>();
                    return group.entries.map((e) => {
                      // Evidence Decision Timeline v1 — the real, ordered human-decision
                      // history (append-only rows). Empty while still submitted → the
                      // timeline shows "created → waiting", never a fabricated step.
                      // This is the SINGLE status display per entry; the old top-right
                      // status chip was removed (polish v1) — it repeated the timeline's
                      // terminal step and used different words for the same state.
                      const timeline = deriveReviewTimeline(
                        e.journal_entry_confirmations,
                      );
                      /**
                       * The answer to "who can confirm this?", per entry.
                       *
                       * The recorded decision always wins; the context only
                       * decides what the honest WAITING state is. A row with no
                       * organization behind it is `self_reported` — real,
                       * permanent, legitimate evidence that simply nobody has
                       * verified — never a blank pretending to be fine.
                       */
                      const verification = deriveWorkVerificationState({
                        reviewResult: deriveReviewResult(
                          e.journal_entry_confirmations,
                        ),
                        context: e.engagement_context_id
                          ? (contextFacts.get(e.engagement_context_id) ?? null)
                          : null,
                        // A SELF-approval (the signed-in subject approved their
                        // own entry) reads `self_confirmed` — never "Vadovo
                        // patvirtinta". The reader selects `confirmer_id`
                        // (JOURNAL_ENTRY_CONFIRMATIONS_EMBED), so this is
                        // answerable here.
                        selfConfirmedOnly: isSelfConfirmedOnly(
                          e.journal_entry_confirmations,
                          user.id,
                        ),
                      });
                      const explainVerification = !explainedStates.has(verification.state);
                      explainedStates.add(verification.state);
                      const metrics = e.journal_entry_metrics ?? [];
                      const area =
                        metrics.find((m) => m.metric_slug === "quantity") ??
                        metrics.find((m) => m.metric_slug === "area_done");
                      const site = metrics.find(
                        (m) => m.metric_slug === "site_name",
                      );
                      const dir = metrics.find(
                        (m) => m.metric_slug === "work_direction",
                      );
                      // Owner §12 — the entry's own module fields (a
                      // placement's supervision, a volunteer's field
                      // project), shown back in plain words. Read from the
                      // rows already loaded; nothing for an entry without.
                      const moduleValues = Object.entries(
                        readModuleFieldValues(metrics),
                      );
                      // v3 — Delete control is offered only when the entry has no
                      // external confirmations yet. The RPC re-enforces the same
                      // rule server-side, so a stale client can't escalate.
                      // An entry submitted to a client is no longer a private
                      // draft: it is changed only through the visible
                      // correction path below, never silently edited away.
                      const reviewState = reviewStates?.get(e.id) ?? null;
                      const reviewPhase = entryReviewPhase(reviewState);
                      const canDelete =
                        (e.journal_entry_confirmations ?? []).length === 0 &&
                        reviewState?.submission == null;
                      // Edit-in-place (journal compact UX v1): the same full
                      // editable state the `?editing=` flow reconstructs, built
                      // per unconfirmed entry so the row's drawer-based editor
                      // opens over the list — no navigation, the worker's
                      // scroll position / selected day stay exactly as-is.
                      // An EMPLOYER asked for changes (manager review in the
                      // inbox, decision `changes_requested`) - the worker must
                      // be able to answer it. Before, only the client-review
                      // phase offered the correction control, so this request
                      // was a dead end (walk 2026-10-09).
                      // A REJECTION is answerable the same way (walk-spec
                      // 2026-10-25): it was a dead end — no edit, no delete,
                      // no correction. The correction is a NEW entry
                      // (`correction_of`); the rejected one stays as history
                      // with its decision (journal_entry_supersede_v2 keeps a
                      // decided original untouched). The original is then no
                      // card of its own (counted once); its decision and note
                      // are read on the correction's card
                      // (`correctionProvenance` → CorrectionProvenanceLine and
                      // the timeline's "corrected-from" step).
                      const latestEmployerDecision = timeline.at(-1)?.result;
                      const employerAskedChanges =
                        (latestEmployerDecision === "changes_requested" ||
                          latestEmployerDecision === "rejected") &&
                        !correctedOriginalIds.has(e.id) &&
                        reviewPhase !== "correction_requested" &&
                        reviewPhase !== "disputed";
                      const rowEditingEntry = canDelete
                        ? buildEditingEntry({
                            id: e.id,
                            createdAt: e.created_at ?? null,
                            originalText: e.original_text,
                            metrics: e.journal_entry_metrics,
                            engagementContextId: e.engagement_context_id ?? null,
                            linkedSkillSlugs: (linksByEntry.get(e.id) ?? [])
                              .map((sid) => skillIdToSlug.get(sid))
                              .filter((s): s is string => !!s),
                          })
                        : null;
                      // Per-entry chip SOURCE (PR B). Recognize skills from THIS entry's
                      // real text, then classify each linked chip honestly. An unsupported
                      // old link (e.g. a construction chip on a dog-walking entry) becomes
                      // "stale_needs_review" instead of clean current evidence.
                      const linkedForEntry = linksByEntry.get(e.id) ?? [];
                      // ONE render-time recognition pass per entry (pure, no DB
                      // write): it yields the recognized slugs the stale-link
                      // classifier consumes AND the detected section content
                      // (owner smoke follow-up 2026-07-02 — old entries never
                      // showed detected skills because recognition output was
                      // compose-time only and discarded at render).
                      const detectedForEntry = buildEntryDetectedSignals({
                        text: e.original_text ?? "",
                        locale,
                        declaredSkills: availableSkillsForLinks,
                        skillNameOf,
                      });
                      const recognizedSlugs = detectedForEntry.recognizedSlugs;
                      // PENDING candidates of this saved entry — the ONE
                      // derivation over the saved text and the entry's own
                      // markers, decidable on the card (#1689, 2026-09-12);
                      // before, a candidate could be decided only right after
                      // the save. Pure, no write; the server re-derives and
                      // membership-checks every decision.
                      const candidatesForEntry = pendingEntryCandidates({
                        text: e.original_text ?? "",
                        metrics: e.journal_entry_metrics,
                        declaredSlugs: declaredSlugSet,
                        linkedSlugs: new Set(
                          linkedForEntry
                            .map((id) => idToSlug.get(id))
                            .filter((x): x is string => !!x),
                        ),
                        skillNameOf,
                      });
                      const skillSources = buildEntrySkillSources({
                        linkedSkillIds: linkedForEntry,
                        idToSlug,
                        verifiedSkillIds,
                        recognizedSlugs,
                        recognizableSlugs,
                        provenanceBySkillId: provenanceByEntry.get(e.id),
                      });
                      // "Sistema suprato" — the structured signals the current text
                      // produced (direction / quantity). The entry's LOCATION gets its
                      // own always-present line below the text (user-journey repair v1):
                      // the location is the entry's OWN saved snapshot (site_name metric)
                      // and an entry without one honestly says "Vieta nenurodyta" —
                      // it is never inherited from the worker's current/profile location.
                      const hasUnderstood =
                        !!dir?.value_text || area?.value_numeric != null;
                      return (
                        <JournalEntryRow
                          key={e.id}
                          entryId={e.id}
                          canDelete={canDelete}
                          standing={evidenceStandingOfVerification(
                            verification.state,
                          )}
                          standingSolid={spineNodeSolid(verification.state)}
                          provenanceSlot={
                            correctionProvenance[e.id] ? (
                              <CorrectionProvenanceLine
                                key="corrected-from"
                                entryId={e.id}
                                steps={correctionProvenance[e.id]}
                              />
                            ) : undefined
                          }
                          needsAttention={
                            employerAskedChanges ||
                            (!!reviewState && reviewPhase !== "none")
                          }
                          chainSlot={
                            <EvidenceChain
                              size="compact"
                              labels={chainLabels}
                              chain={deriveEvidenceChain({
                                verification: verification.state,
                                photoCount: entryPhotoCounts
                                  ? (entryPhotoCounts.get(e.id) ?? 0)
                                  : null,
                              })}
                              testId={`journal-entry-evidence-chain-${e.id}`}
                            />
                          }
                          correctionSlot={
                            employerAskedChanges ? (
                              <JournalEntryEditLauncher
                                key="employer-correct-launcher"
                                entry={buildEditingEntry({
                                  id: e.id,
                                  createdAt: e.created_at ?? null,
                                  originalText: e.original_text,
                                  metrics: e.journal_entry_metrics,
                                  engagementContextId: e.engagement_context_id ?? null,
                                  linkedSkillSlugs: (linksByEntry.get(e.id) ?? [])
                                    .map((sid) => skillIdToSlug.get(sid))
                                    .filter((s): s is string => !!s),
                                })}
                                engagements={engagementsForEdit(e.engagement_context_id)}
                                directions={directions}
                                workerSkills={workerSkills}
                              />
                            ) : undefined
                          }
                          editSlot={
                            rowEditingEntry ? (
                              <JournalEntryEditLauncher
                                // RSC-passed slot elements need an explicit key:
                                // the row renders this beside its delete control
                                // (an array position), and Flight-deserialized
                                // elements can't be marked as static children.
                                key="edit-launcher"
                                entry={rowEditingEntry}
                                engagements={engagementsForEdit(e.engagement_context_id)}
                                directions={directions}
                                workerSkills={workerSkills}
                              />
                            ) : undefined
                          }
                          skillLinks={
                            skillLinksReady
                              ? {
                                  availableSkills: availableSkillsForLinks,
                                  linkedSkillIds: linkedForEntry,
                                  skillSources,
                                  detected: {
                                    skills: detectedForEntry.skills,
                                    labels: detectedForEntry.labels,
                                  },
                                  candidates: candidatesForEntry,
                                }
                              : undefined
                          }
                          statusSlot={
                            <>
                              <EvidenceDecisionTimeline
                                createdAt={e.created_at}
                                events={timeline}
                                correctedFrom={correctionProvenance[e.id]}
                                awaiting={
                                  verification.state !== "verifier_available" &&
                                  verification.state !== "verifier_not_identified"
                                }
                              />
                              {reviewState && reviewPhase !== "none" ? (
                                <EntryReviewPanel
                                  entryId={e.id}
                                  phase={reviewPhase}
                                  state={reviewState}
                                  resubmission={isResubmission(
                                    reviewState,
                                    reviewStates ?? new Map(),
                                  )}
                                  correctSlot={
                                    reviewPhase === "correction_requested" ||
                                    reviewPhase === "disputed" ? (
                                      <JournalEntryEditLauncher
                                        key="correct-launcher"
                                        entry={buildEditingEntry({
                                          id: e.id,
                                          createdAt: e.created_at ?? null,
                                          originalText: e.original_text,
                                          metrics: e.journal_entry_metrics,
                                          engagementContextId:
                                            e.engagement_context_id ?? null,
                                          linkedSkillSlugs: (
                                            linksByEntry.get(e.id) ?? []
                                          )
                                            .map((sid) => skillIdToSlug.get(sid))
                                            .filter((s): s is string => !!s),
                                        })}
                                        engagements={engagementsForEdit(e.engagement_context_id)}
                                        directions={directions}
                                        workerSkills={workerSkills}
                                      />
                                    ) : undefined
                                  }
                                />
                              ) : null}
                            </>
                          }
                        >
                          {/* 0 · WHERE · HOW LONG (premium journal, 2026-09-29):
                              the organization the entry was recorded for and
                              the entry's OWN site snapshot, then its length
                              through THE canonical work-time rule. Nothing is
                              inherited: no site → the org alone; no org → the
                              site alone; neither → the line is not drawn. */}
                          {(() => {
                            const where = [
                              e.engagement_context_id
                                ? engagementChips.get(e.engagement_context_id)?.label
                                : null,
                              site?.value_text?.trim() || null,
                            ].filter((v): v is string => Boolean(v) && v !== "—");
                            const minutes = Math.round(
                              deriveEntryWorkTime({
                                entryId: e.id,
                                createdAt: e.created_at,
                                originalText: e.original_text,
                                metrics: e.journal_entry_metrics ?? [],
                              }).totalHours * 60,
                            );
                            if (where.length === 0 && minutes <= 0) return null;
                            return (
                              <div
                                className="flex items-start justify-between gap-3"
                                data-testid={`journal-entry-head-${e.id}`}
                              >
                                <span className="min-w-0 break-words pt-1 text-sm font-medium text-text-secondary">
                                  {where.join(" · ")}
                                </span>
                                {minutes > 0 ? (
                                  <span
                                    className="shrink-0 font-display text-2xl font-bold leading-none tracking-tightest text-text-primary tabular-nums"
                                    data-testid={`journal-entry-duration-${e.id}`}
                                  >
                                    {formatDuration(minutes, "minutes", durationLocale(locale))}
                                  </span>
                                ) : null}
                              </div>
                            );
                          })()}
                          {/* 1 · Entry text — first among the words, so the worker
                        immediately sees what they wrote. The label stays for
                        screen readers; the words speak for themselves. */}
                          <div className="flex flex-col gap-1">
                            <p className="sr-only">
                              {t("entry.textLabel")}
                            </p>
                            <p className="whitespace-pre-wrap break-words text-base leading-relaxed text-text-primary">
                              {e.original_text}
                            </p>
                            {/* RECOVERY HINT (audit v1). Until 2026-08-20 a
                                parsed duration the worker had not yet reviewed
                                was dropped silently while the entry saved: 14
                                live entries lost hours that way. The composer
                                can no longer do that, but those entries keep
                                their words and their missing time until their
                                OWN worker acts.

                                This TELLS, it does not repair. No value is
                                pre-filled and nothing is submitted — the
                                worker's own words are shown back as evidence
                                and they confirm their hours through the normal
                                edit flow, which supersedes rather than
                                overwrites. Reading only: this adds no query
                                and widens no visibility, because the journal
                                page already lists the worker's OWN entries
                                under their own RLS. */}
                            {(() => {
                              const unrecorded = detectUnrecordedHours(
                                e.original_text,
                                e.journal_entry_metrics,
                              );
                              if (!unrecorded.hasUnrecordedHours) return null;
                              return (
                                <p
                                  className="text-meta leading-relaxed text-state-warning"
                                  data-testid={`journal-unrecorded-hours-${e.id}`}
                                >
                                  {t("entry.unrecordedHours", {
                                    mentions: unrecorded.mentions.join(", "),
                                  })}
                                </p>
                              );
                            })()}
                            {/* Entry location — the entry's own saved snapshot only.
                                No snapshot → honest "Vieta nenurodyta" (never the
                                worker's current or profile location). */}
                            {moduleValues.length > 0 && (
                              <p
                                className="text-meta leading-relaxed text-text-muted"
                                data-testid={`journal-entry-module-fields-${e.id}`}
                              >
                                {moduleValues
                                  .map(
                                    ([slug, value]) =>
                                      `${t(`moduleFields.fields.${slug}`)}: ${value}`,
                                  )
                                  .join(" · ")}
                              </p>
                            )}
                            <p
                              className="text-meta text-text-muted"
                              data-testid={`journal-entry-location-${e.id}`}
                            >
                              <PlaceTimeStamp>
                              {t("entry.locationLabel")}:{" "}
                              {site?.value_text ?? t("entry.locationUnset")}
                              </PlaceTimeStamp>
                              {/* Who submitted (owner UX recovery v1) — this
                                  surface is the worker's own diary, so the
                                  submitter is the signed-in worker; named
                                  explicitly so an entry is never anonymous. */}
                              {submitterName ? (
                                <span
                                  data-testid={`journal-entry-submitter-${e.id}`}
                                >
                                  {" · "}
                                  {t("entry.submittedBy")}: {submitterName}
                                </span>
                              ) : null}
                            </p>
                            {/* Workspace context (rebuild W1): a MULTI-engagement
                                worker sees which company/relationship each entry
                                belongs to — same accent hue as the workspace chip.
                                One engagement → no chip (nothing ambiguous). */}
                            {engagements.length > 1 &&
                              e.engagement_context_id &&
                              engagementChips.has(e.engagement_context_id) && (
                                <p
                                  // The entry head above names the organization; this line stays
                                  // for screen readers (the dot is a visual cue only).
                                  className="sr-only"
                                  data-testid={`journal-entry-context-${e.id}`}
                                >
                                  <span
                                    className={`size-2 flex-none rounded-full ${engagementChips.get(e.engagement_context_id)!.dot}`}
                                    aria-hidden
                                  />
                                  {engagementChips.get(e.engagement_context_id)!.label}
                                </p>
                              )}
                            {/* WHO CAN CONFIRM THIS. Shown on every entry that
                                is not already decided, because "nobody yet" is
                                the answer a worker most needs and the one the
                                product used to withhold. The next action is a
                                real destination, never advice. */}
                            {/* EVIDENCE STANDING (work-world grammar): the
                                canonical chip names the standing in one
                                short label — cyan = the person's own record,
                                trust-accent green = the organization stands
                                behind it (design rule #4, 2026-09-22: a
                                confirmation is green, never gold), amber =
                                contested. The standing itself stays
                                ORGANIZATION_ATTESTED, not independent
                                verification. The sentence
                                beneath is the same explanation as before, and
                                the next action is still a real destination.
                                Now shown on EVERY entry (a confirmed record
                                used to carry no standing line at all). */}
                            <p
                                className="flex flex-wrap items-center gap-1.5 text-meta text-text-muted"
                                data-testid={`journal-entry-verification-${e.id}`}
                                data-verification-state={verification.state}
                                data-next-action={verification.nextAction}
                              >
                                <EvidenceState
                                  state={evidenceStandingOfVerification(
                                    verification.state,
                                  )}
                                  label={tVerify(
                                    `standing.${verification.state}`,
                                  )}
                                />
                                {explainVerification ? (
                                <span className="text-text-secondary">
                                  {tVerify(`state.${verification.state}`)}
                                </span>
                                ) : null}
                                {explainVerification && verification.nextAction !== "none" &&
                                (verification.nextAction ===
                                "identify_verifier" ? (
                                  <Link
                                    href={IDENTIFY_VERIFIER_HREF as "/dashboard"}
                                    className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-text-primary"
                                    data-testid={`journal-entry-identify-verifier-${e.id}`}
                                  >
                                    {tVerify("action.identify_verifier")}
                                  </Link>
                                ) : (
                                  <span>
                                    {tVerify(`action.${verification.nextAction}`)}
                                  </span>
                                ))}
                              </p>
                          </div>
                          {/* 2 · Sistema suprato — current signals from the current
                        text. Plain labelled values, never a badge wall. */}
                          {hasUnderstood && (
                            <div className="flex flex-col gap-1 border-t border-border/40 pt-2">
                              <p
                                className="text-meta font-medium text-text-secondary"
                                data-testid={`journal-entry-understood-${e.id}`}
                              >
                                {t("entry.understoodLabel")}
                              </p>
                              <div className="flex flex-wrap gap-x-4 gap-y-1 break-words text-meta text-text-muted">
                                {dir?.value_text && (
                                  <span className="min-w-0 break-words">
                                    {tProf(dir.value_text)}
                                  </span>
                                )}
                                {area?.value_numeric != null && (
                                  <span>
                                    {/* Time-class units (hours / minutes / days) get the
                                  human-readable formatter so a saved "195 min" row
                                  reads "3 val. 15 min." in the entries list. Other
                                  quantity units fall through to the unit label. */}
                                    {area.unit_slug === "hours" ||
                                    area.unit_slug === "minutes" ||
                                    area.unit_slug === "days"
                                      ? formatDuration(
                                          area.value_numeric,
                                          area.unit_slug, durationLocale(locale),
                                        )
                                      : `${area.value_numeric} ${
                                          area.unit_slug
                                            ? tUnit(area.unit_slug)
                                            : ""
                                        }`}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}
                        </JournalEntryRow>
                      );
                    });
                    })()}
                  </WorkSpine>
                  </div>
                </details>
              );
              });
            })()}
            {hiddenDayCount > 0 && (
              /* The diary is bounded, and says so. Every other day is one tap
                 away on the calendar above — nothing is hidden, only not
                 stacked onto one screen. */
              <Link
                href={hiddenDaysHref as "/dashboard"}
                className="inline-flex min-h-11 items-center self-start text-meta leading-relaxed text-text-muted underline-offset-4 hover:text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                data-testid="journal-days-bounded"
                data-hidden-days={hiddenDayCount}
              >
                {periodReview ? `← ${t("calendar.prev")}` : t("dayNav.moreDays", { count: hiddenDayCount })}
              </Link>
            )}
          </div>
        )}
      </section>

      {/* "Susiję su jūsų įrašais" — journal→jobs context (Job Recommendation
          Engine surfacing). Self-contained component, ONE insertion point;
          deterministic journal_entry_skills ∩ recommendation skill sets;
          honest empty → renders nothing. order-6 keeps it after the diary
          and composer in the visual order.

          STREAMED, NOT AWAITED (phone LCP 2026-12-02). Its opportunity read
          is the page's last and slowest chain (~1 s on production: the
          worker's matches, interest signals, vacancies, handoffs, seen
          marks), and without a boundary of its own the whole journal waited
          behind it — LCP landed with the end of the HTML stream. It is the
          last block on the page and renders nothing when it has nothing to
          say, so its empty fallback moves nothing above it. */}
      <Suspense fallback={null}>
        <JournalJobContext workerId={worker.id} locale={locale} />
      </Suspense>
    </div>
  );
}
