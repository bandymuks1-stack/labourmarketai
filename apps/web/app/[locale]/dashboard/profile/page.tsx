import { STATED_PAY_COLUMNS, statedPayOf } from "@/lib/worker/stated-pay";
import { liveJournalEntriesOnly } from "@/lib/journal/journal-list-core";
import { readTimer } from "@/lib/ops/read-timing";
import { OrganizationsLeadership } from "@/components/app/organization/organizations-leadership";
import { readOwnExperienceRelationships } from "@/lib/journal/professional-experience-read";
import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { TelemetryView } from "@/components/app/telemetry-view";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { WorkerTradeProfile } from "@/components/app/worker-trade-profile";
import { ProfileTextFirstFlow } from "@/components/app/profile-text-first-flow";
import { ProfileHubOverview, startProfileHubReads } from "@/components/app/profile-hub-overview";
import { NonWorkerIdentityNotice } from "@/components/app/non-worker-identity-notice";
import { deriveNonWorkerIdentityNotice } from "@/lib/profile/non-worker-identity";
import { ProfileAvatar } from "@/components/app/profile-avatar";
import { getOwnAvatar } from "@/lib/profile/avatar";
import {
  deriveSkillEvidence,
  skillEvidenceOfPresentation,
  type SkillEvidenceInput,
} from "@/lib/profile/skill-evidence";
import {
  supportedSkillIds,
  type EntrySkillLinkRow,
} from "@/lib/journal/journal-entry-skills";
import { RecognisedByBlock } from "@/components/app/recognised-by-block";
import { CapabilityProfileSection } from "@/components/app/capability-profile-section";
import { DetailsHashOpener } from "@/components/app/details-hash-opener";
import { HashTabRedirect } from "@/components/app/hash-tab-redirect";
import { IntakeDraftOpensEditor } from "@/components/app/intake-draft-opens-editor";
import { SkillClarifySection } from "@/components/app/skill-clarify-section";
import { localizeCapabilityLabel } from "@/lib/structuring/capability-labels";
import { listProfileSkillClaims } from "@/lib/profile/profile-skill-claims";
import { type CvSkill } from "@/components/app/cv-preview";
import type {
  EngagementCard,
  SkillDot,
} from "@/components/app/cv-engagement-cards";
import { type Role } from "@/lib/auth/actions";
import { readActiveProfileRoles } from "@/lib/auth/profile-roles";
import { DOCUMENTS_READINESS_ENABLED } from "@/lib/config/documents";
import { createClient } from "@/lib/supabase/server";
import { TrustBlock } from "@/components/app/trust-block";
import { getOwnTrustSignals } from "@/lib/profile/trust-signals";
import {
  WorkerAvailabilityPrefsForm,
  type WorkerAvailabilityPrefsLabels,
} from "@/components/app/worker-availability-prefs-form";
import {
  getOwnAvailabilityPrefs,
  type AvailabilityPrefsRead,
} from "@/lib/worker/availability-prefs";
import { EMPTY_PREFS, EMPTY_PREFS_V2 } from "@/lib/worker/availability-prefs-model";
import {
  WorkerLanguagesSection,
  type WorkerLanguagesLabels,
} from "@/components/app/worker-languages-section";
import {
  getOwnWorkerLanguages,
  type WorkerLanguagesRead,
} from "@/lib/worker/worker-languages";
import {
  ExternalProfilesSection,
  type ExternalProfilesLabels,
} from "@/components/app/external-profiles-section";
import {
  getOwnExternalProfiles,
  type ExternalProfilesRead,
} from "@/lib/worker/external-profiles";
import { Link } from "@/lib/i18n/navigation";
import { type CvSectionCard } from "@/components/app/cv-completeness-grid";
import { WorkerEducationSection } from "@/components/app/worker-education-section";
import { LearningCompassSection } from "@/components/app/learning-compass-section";
import { FutureCommandSection } from "@/components/app/career/future-command-section";
import { CareerUniverseSection } from "@/components/app/career/career-universe-section";
import { readCareerUniverse, type CareerRead } from "@/lib/career/career-read";
import { buildFutureCommand } from "@/lib/career/future-command-model";
import { LearnerCohortJoinSection } from "@/components/app/learner-cohort-join-section";
import { readJoinableCohorts, type CohortJoinRead } from "@/lib/education/cohort-join";
import { readLearningCompass, type LearningCompassRead } from "@/lib/learning/learning-compass";
import { WorkerAchievementsSection } from "@/components/app/worker-achievements-section";
import { WorkMilestones } from "@/components/app/work-milestones";
import { workMilestonesOf, type FinishedProjectsRead } from "@/lib/journal/work-milestones";
import {
  buildWorkMilestonesView,
  milestoneDayFormatter,
  ownWorkMilestoneHref,
  workMilestonesHaveContent,
  type WorkMilestonesView,
} from "@/lib/journal/work-milestone-rows";
import { readOwnFinishedProjects } from "@/lib/journal/work-milestones-read";
import {
  getOwnWorkerEducation,
  type WorkerEducationRead,
} from "@/lib/worker/worker-education";
import {
  getOwnWorkerAchievements,
  type WorkerAchievementsRead,
} from "@/lib/worker/worker-achievements";
import { PROFESSIONAL_HISTORY_RELATIONSHIPS } from "@/lib/player-card/work-history-model";
import {
  loadPlayerCardResult,
  type PlayerCardResult,
} from "@/lib/player-card/player-card-result";
import { WorkCardEditor } from "@/components/app/work-card-editor";
import { RequirementLedgerRows } from "@/components/app/instruction-project-asks";
import { spokenLanguageOptionsForLocale } from "@/lib/worker/spoken-language-names";
import { OWN_ROLE_LEDGERS_LIMIT, loadOwnRoleLedgers } from "@/lib/player-card/requirement-ledger-server";
import { buildRequirementLedgerLabels } from "@/lib/player-card/requirement-ledger-labels";
import { countryDisplayName } from "@/lib/location/country-model";
import { WorkerPublicSummaryEditor } from "@/components/app/worker-public-summary-editor";
import { listMyOrganizationEvidence } from "@/lib/organization-evidence/import-core";
import { parseSubjectHistoryPosition, subjectHistoryHref } from "@/lib/organization-evidence/subject-history-page";
import { OrganizationHistoryPage } from "./organization-history-page";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { RosterHistoryNotice } from "./roster-history-notice";
import { OrganizationHistorySkillSuggestionsSection } from "@/components/app/organization-history-skill-suggestions-section";
import { listMyTeamLinks } from "@/lib/company/team-links";
import { TeamLinkWithdrawals } from "@/components/app/roster-link-end";
import {
  HistoryClaimAnswer,
  historyClaimTokenFrom,
} from "@/components/app/organization/history-claim-answer";
import { loadOwnWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import type { ContextWorkTime, WorkPeriodTotals } from "@/lib/journal/work-intelligence";
import {
  presentSkills,
  skillMagnitude,
  skillPracticeFromIntelligence,
  type SkillPresentation,
} from "@/lib/cv-export/skill-presentation";
import { groupCvSkillTiers } from "@/lib/cv-export/skill-tiers";
import { mapClaimLabelsToCatalogSlugs } from "@/lib/profile/claim-catalog-promotion";
import {
  OrganizationEvidenceSection,
  OrganizationEvidenceSummary,
  RosterLinkOffers,
  RosterLinkWithdrawals,
} from "@/components/app/organization-evidence-section";
import { PageTitle } from "@/components/app/premium/page-title";
import {
  cvProjectsFilled,
  experienceFiguresOf,
  experienceProjectsOf,
  type ExperienceProjects,
} from "@/lib/journal/experience-figures";
import { withHistoricalOrgNames } from "@/lib/company/historical-org-names";
import { orgDisplayName } from "@/lib/company/org-display";
import { endedUnnamedOrganizationContexts } from "@/lib/journal/engagement-label";
import { anyRecordedConfirmation, withStandingConfirmation } from "@/lib/evidence/skill-confirmation-standing";
import { readOwnStandingConfirmedSkillIds } from "@/lib/evidence/skill-confirmation-standing-read";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { ReferralReviews } from "@/components/app/referral-reviews";
import type { ReferralReviewLabels } from "@/components/app/referral-context-review";
import { readMyReferralContext, type MyReferralContext } from "@/lib/invitations/my-referral-context";
import { loadReferralReviewLabels } from "@/lib/invitations/referral-review-labels";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/profile", "skills.pageTitle");


type WorkerDirection = { id: string; slug: string; name: string; isPrimary: boolean };

/**
 * WHICH RELATIONSHIPS THE PROFILE'S HISTORY SHOWS.
 *
 * This used to be a LOCAL copy of `WORKER_RELATIONSHIPS`, which is the PAID /
 * CONTRACTED list — so a study placement or volunteering was filtered out of
 * the person's own profile. `save_self_declared_work_history_v1` has accepted
 * `student` and `volunteer` in production since 2026-08-27, and the CV, the
 * read model and the onboarding student step already render them; only this
 * page dropped them, because it kept its own list.
 *
 * The canonical list is `PROFESSIONAL_HISTORY_RELATIONSHIPS` (employment +
 * practice, `manager` deliberately excluded — an administrative relationship
 * to an organisation is not the person's own work). Every history surface
 * filters by that one, and each renders practice under its own heading:
 * "this happened, and it was a placement" — never "this was a job".
 */
const HISTORY_RELATIONSHIPS = [...PROFESSIONAL_HISTORY_RELATIONSHIPS];

const ROLES = new Set<Role>(["worker", "company", "agency", "customer"]);

/** Worker "Profession & skills" page — profession + skills + CV preview.
 *  The CV preview is a read model of SAVED data fetched here, so its counts
 *  always equal what is persisted (refreshed after each save). */
/**
 * ONE FUNCTIONAL BLOCK PER SCREEN (decision 0034, owner 2026-11-24). The page
 * is five blocks, each with its own address (`?tab=`); nothing was removed —
 * every mount below still renders, on its own tab. Links written before the
 * split (`#capabilities`, `#cv-availability`, …) reach the right tab through
 * `HashTabRedirect`, and the tab's own `DetailsHashOpener` still opens and
 * scrolls to the section.
 */
const PROFILE_TABS = ["overview", "direction", "edit", "details", "background", "skills", "about"] as const;
type ProfileTab = (typeof PROFILE_TABS)[number];
const PROFILE_TAB_BY_ANCHOR: Readonly<Record<string, ProfileTab>> = {
  "profile-edit": "edit",
  "cv-details": "details",
  "profile-identity": "details",
  "profile-public-summary": "details",
  "cv-availability": "details",
  "work-card-editor-section": "details",
  "cv-background": "background",
  "cv-languages": "background",
  "cv-education": "background",
  "cv-achievements": "background",
  capabilities: "skills",
  "work-experience": "skills",
  "candidate-skills": "skills",
  "profile-about": "about",
  "future-command": "direction",
  "career-universe": "direction",
};

export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ tab?: string | string[]; historyOffer?: string | string[]; historyAfter?: string | string[]; history_claim?: string | string[]; joinCohort?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  // A former employer's one-time history link lands here (`?history_claim=`):
  // this page is where roster links are decided, so it is answered here too.
  const historyClaimToken = historyClaimTokenFrom(query?.history_claim);
  const rawTab = query?.tab;
  const requestedTab: ProfileTab = (PROFILE_TABS as readonly string[]).includes(
    typeof rawTab === "string" ? rawTab : "",
  )
    ? (rawTab as ProfileTab)
    : "overview";
  setRequestLocale(locale);

  /**
   * ── W7-S3 STAGE 1 — every namespace, ONE stage ──────────────────────────
   *
   * These were sixteen consecutive `await`s. They read the same already-loaded
   * message bundle, so nothing about them was ever sequential except the
   * syntax: each one parked the render for a microtask before the next could
   * start, and none of them can fail in a way the next one depends on.
   * `setRequestLocale` above is the only ordering requirement, and it stays.
   */
  const [
    t,
    tSpaces,
    tGallery,
    tProf,
    tSkill,
    tRole,
    tTrust,
    tCv,
    tDocs,
    tOpp,
    tQuick,
    tNetwork,
    tPrefs,
    tLangs,
    tExt,
    tIdentityNotice,
    tPrivacySections,
    tEvidenceMine,
    tPublicSummary,
    tRoleLedger,
    tJournal,
    tCapability,
    tRetry,
    tMilestones,
    tPages,
  ] = await Promise.all([
    getTranslations("skills"),
    getTranslations("spaces"),
    getTranslations("personalGallery"),
    getTranslations("professions"),
    getTranslations("skillNames"),
    getTranslations("auth.signup.role"),
    getTranslations("trust"),
    getTranslations("cvExport"),
    getTranslations("documents"),
    getTranslations("opportunities"),
    getTranslations("quickNav"),
    // W7-S4: `marketplaceHub` left with the managed-companies block; the only
    // namespace this page still needs from that move is the network label for
    // the handoff link.
    getTranslations("network"),
    getTranslations("workerPrefs"),
    getTranslations("workerLanguages"),
    getTranslations("externalProfiles"),
    // W7-S5b: the non-worker identity notice joins the ONE batch — never a
    // standalone await (W7-S3 ratchet).
    getTranslations("profileIdentityNotice"),
    // Beta foundation audit: the employer-visibility consent lives on
    // /dashboard/privacy, which had no entry point in the worker journey —
    // supply stayed structurally invisible to scouting. Reuses the existing
    // privacyConsent.sections.visibility label in every locale.
    getTranslations("privacyConsent.sections"),
    // Summary first: the organization-history bar names its section with the
    // card's own title. Same ONE batch — never a standalone await (W7-S3).
    getTranslations("evidenceImport.mine"),
    getTranslations("workerPublicSummary"),
    getTranslations("roleLedger"),
    // The ONE "no name" phrase set (`journal.unnamedOrganization.*`, #3356).
    getTranslations("journal"),
    // the one existing "Saving…" of this page's editors (`capabilityProfile.expSaving`)
    getTranslations("capabilityProfile"),
    // The ONE "read again" pair (`homeRegions.retry*`): an unread trust count
    // offers it instead of a sentence explaining the dash.
    getTranslations("homeRegions"),
    // Work milestones inside the achievements block (FN-2.8) — the ONE batch.
    getTranslations("cvSections.workMilestones"),
    getTranslations("publicServices"),
  ]);

  /**
   * ── W7-S3 STAGE 2+3 — the AUTHORIZATION GATE, deliberately still serial ──
   *
   * `createClient()` must resolve before `auth.getUser()` can be called, and
   * `getUser()` must resolve before ANY read runs — a redirect on a missing
   * user is the fail-closed check every read below depends on. These two
   * stages are ordered on purpose and this slice does not touch them.
   */
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const historyOffer = query?.historyOffer;
  const offerId = isUuid(historyOffer) ? historyOffer : "";
  const loginNext = historyOffer === undefined
    ? ""
    : `?next=${encodeURIComponent(`/${locale}/dashboard/profile?historyOffer=${offerId || "unavailable"}`)}`;
  if (!user) redirect(`/${locale}/auth/login${loginNext}`);
  if (historyOffer !== undefined) {
    return <RosterHistoryNotice caller={{ supabase, userId: user.id, locale }} offerId={offerId}
      offersTitle={tEvidenceMine("offersTitle")} linksTitle={tEvidenceMine("linksTitle")} />;
  }

  const historyAfter = parseSubjectHistoryPosition(query?.historyAfter);
  if (requestedTab === "overview" && historyAfter && !historyClaimToken && !query?.joinCohort) {
    return <OrganizationHistoryPage caller={{ supabase, userId: user.id, locale }} after={historyAfter} />;
  }
  // Direction falls back to overview when there is no worker row.
  const needsHistory = requestedTab === "overview" || requestedTab === "direction" || requestedTab === "background";

  /**
   * ── W7-S3 STAGE 4 — everything that needs only `user`, ONE stage ────────
   *
   * `getOwnAvatar()` was a further serial await after this batch, although it
   * reads nothing the batch produces — it resolves the signed-in user itself.
   * It joins the batch.
   *
   * W7-S4: `getOwnedOrganizations()` was in this batch too, for the
   * `#managed-companies` block. That block now lives on `/dashboard/network`,
   * which was already calling the same reader — so the call moved rather than
   * multiplied, and this page dropped a read it no longer renders anything
   * from.
   *
   * ACCEPTED, NOT OVERLOOKED: `getOwnAvatar()` reads the `profiles` row a
   * second time (for `avatar_url`). Folding that column into the select above
   * would remove the duplicate — but that select is a `.single()` the whole
   * page depends on, and the avatar reader carries its own try/catch precisely
   * because `avatar_url` may not be provisioned. Trading a CONCURRENT read for
   * a fail-closed risk on the page's critical row is the wrong direction for a
   * behaviour-identical slice. The read costs no stage; it is recorded as
   * remaining debt instead.
   */
  const [
    profileRes,
    savedSkillClaims,
    roleRows,
    workerRes,
    profRowsRes,
    avatar,
    myOrgEvidence,
    myTeamLinks,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name, email, active_role, profile_text")
      .eq("id", user.id)
      .single(),
    listProfileSkillClaims(),
    // Feeds `deriveNonWorkerIdentityNotice` below, which tells the user which
    // identity they are missing. A swallowed read error made that notice fire
    // on a database hiccup (#1314) — the shared reader retries once and then
    // throws instead of deriving a notice from an answer it never got.
    readActiveProfileRoles(() =>
      supabase
        .from("profile_roles")
        .select("role")
        .eq("profile_id", user.id)
        .eq("is_active", true),
    ),
    supabase
      .from("workers")
      .select(
        `id, availability_status, available_from, current_location_country, preferred_countries, ${STATED_PAY_COLUMNS}, headline, bio`,
      )
      .eq("profile_id", user.id)
      .maybeSingle(),
    supabase.from("professions").select("id, slug").eq("is_active", true),
    getOwnAvatar(),
    /**
     * The SUBJECT'S side of the organization evidence import (2026-09-07).
     *
     * Keyed on `user.id` alone, so it belongs in THIS batch and not after it —
     * a standalone await would add a serial stage to the render for a read
     * that depends on nothing the batch produces (W7-S3 ratchet).
     *
     * It is outside the worker branch on purpose: a pending offer is about a
     * PERSON, and someone still deciding whether to accept it must be able to
     * see it. RLS shows only rows already naming this caller, and only a link
     * they confirmed produces records — the core does that filtering, not this
     * page. The migration ships owner-gated, so `needs-migration` renders the
     * card's honest note rather than a silently empty list.
     */
    needsHistory
      ? listMyOrganizationEvidence({ supabase, userId: user.id, locale }, { page: { after: null } })
      : Promise.resolve({ kind: "not-requested" as const }),
    // R-9: the person's own active roster links (the relationship they
    // accepted), so the withdrawal can stand beside the history withdrawal.
    // Same parallel stage — no new serial stage.
    listMyTeamLinks(supabase, user.id),
  ]);
  const profile = profileRes.data;
  const worker = workerRes.data;
  const profRows = profRowsRes.data;

  const personName =
    profile?.full_name ?? (profile?.email ? profile.email.split("@")[0] : "");
  const activeRole = ROLES.has(profile?.active_role as Role)
    ? (profile!.active_role as Role)
    : null;
  // Owner-only narrative from migration 0014. Deliberately NOT sourced from
  // workers.bio (employer-readable via is_employer() RLS); see profile-text-actions.ts.
  const savedProfileText =
    (profile as { profile_text?: string | null } | null)?.profile_text ?? "";

  const roles = (roleRows ?? [])
    .map((r) => r.role)
    .filter((r): r is Role => ROLES.has(r as Role));

  const workerId = worker?.id ?? null;
  // The direction tab is a reading of a person's own work records (FN-11.3):
  // an account without a worker row has nothing on it, so it has no such tab
  // and its address opens the overview (decision 0032).
  const tab: ProfileTab = requestedTab === "direction" && workerId === null ? "overview" : requestedTab;
  const profileTabs = PROFILE_TABS.filter((id) => id !== "direction" || workerId !== null);
  // The overview's own reads need only the worker: started here, beside every
  // later stage, instead of after them (see `startProfileHubReads`).
  const hubReads = tab === "overview" ? startProfileHubReads({ workerId, hasWorker: workerId !== null }) : undefined;
  hubReads?.catch(() => {}); // awaited (and so thrown) by the overview

  // W7-S5b: derived from data already read above — no new request stage.
  const identityNotice = deriveNonWorkerIdentityNotice({ workerId, roles });

  // Names live in JSON keyed by slug (PLATFORM_DOCTRINE §2); fetch id+slug,
  // translate + sort by the localized name here.
  const professions = (profRows ?? [])
    .map((p) => ({ id: p.id, slug: p.slug, name: tProf(p.slug) }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ id, slug }) => ({ id, slug }));

  let currentProfessionId: string | null = null;
  let workerDirections: WorkerDirection[] = [];
  // PER-13 role context: what is missing for my primary profession in the
  // countries I aim at (filled in the second stage below; empty = not shown).
  let roleLedgers: Awaited<ReturnType<typeof loadOwnRoleLedgers>> = [];
  let roleLedgerLabels: Awaited<ReturnType<typeof buildRequirementLedgerLabels>> | null = null;
  /** The professions this person named in their OWN WORDS — shown exactly as
   *  typed. Separate from `workerDirections`, which are registry professions
   *  the skills editor is keyed to. */
  let ownProfessions: { id: string; label: string }[] = [];
  let initialSkillIds: string[] = [];
  let savedSkills: CvSkill[] = [];
  let skillDots: SkillDot[] = [];
  // ONE skill presentation for the profile (owner defects C + D): the same
  // fold/magnitude rules the Living CV uses (lib/cv-export/skill-presentation).
  let skillPresentation: SkillPresentation | null = null;
  let engagementCards: EngagementCard[] = [];
  // FAILED ≠ EMPTY (SEP-7): true when the saved-skills or work-history read
  // failed. The rows stay empty (nothing is invented), the CV section cards are
  // withheld (they would read "not filled"), and one notice names the state.
  let recordReadUnavailable = false;
  let professionIconSlug: string | null = null;
  // Per-skill evidence-support inputs (provenance + DURABLE journal links).
  let skillEvidenceInputs: SkillEvidenceInput[] = [];
  // Skills the worker is allowed to pick from across all their directions.
  // The text-first flow needs this catalogue (id + slug + localized name) so
  // confirmed parser matches can be mapped back to a real skill_id.
  const allowedSkills: { id: string; slug: string; name: string }[] = [];
  // Structured work preferences (PR 3) — the 8 applied-but-orphaned
  // availability-pref columns from migration 20260613100000. Read owner-scoped
  // here (server component) so the form gets real saved values, null = "not
  // stated" (never rendered as a fabricated "no").
  let availabilityPrefs: AvailabilityPrefsRead | null = null;
  // The work card — availability status, available-from, country, pay — is
  // what the match engine actually reads. Its ONE editor lived only behind
  // the conversation's player-card result (found 2026-09-19); the profile,
  // where a person expects to say when and where they are available, could
  // not reach it. Same loader, same editor, same save RPCs.
  let playerCardResult: PlayerCardResult | null = null;
  // The journal's per-engagement figures (the ONE hour ledger), handed to
  // the hub so each history row can say "recorded h / confirmed h". Stays
  // null when the journal was not read → no hours line, never "0 h".
  let workContexts: readonly ContextWorkTime[] | null = null;
  // The identity stage's fact strip: the SAME model's all-time row.
  let workAllTime: { totals: WorkPeriodTotals; truncated: boolean } | null = null;
  let organizationHistoryHours: number | null = null;
  // The ONE continuous professional history's total (decision 0025): every
  // work hour once over the journal and the organization history.
  let professionalExperienceHours: number | null = null;
  let professionalExperienceMinHours: number | null = null;
  // The projects of that SAME history (journal and organization-supplied
  // records alike): what the CV's "projects" section is judged by.
  let experienceProjects: ExperienceProjects | null = null;
  let unrecordedHours: { entries: number; earliestDay: string } | null = null;
  // Self-stated languages (P2-PR3) — `worker_languages`, APPLIED in production
  // 2026-07-11 (ledger `20260711203623`; 11 real rows). The needs-migration
  // branch is kept for fresh/local databases, not because production lacks it.
  let workerLanguages: WorkerLanguagesRead | null = null;
  // External profile links (Labour Market OS P6) — `worker_external_profiles`
  // from migration 20260713210000, which is genuinely **NOT applied** (checked
  // against production 2026-09-07: the table does not exist). This section
  // therefore renders its honest "not enabled yet" state to every real user,
  // and has since it shipped. Owner decision 2 in
  // docs/CAPABILITY_INVENTORY.md §6.3: apply it, or retire the section.
  // No automatic import exists — links are worker-added only.
  let externalProfiles: ExternalProfilesRead | null = null;
  // Full CV System v1: education + achievements (DRAFT migration
  // 20260714160000 — needs-migration until the owner applies it) and the
  // count of project-linked journal entries powering the completeness grid.
  let workerEducation: WorkerEducationRead | null = null;
  let learningCompass: LearningCompassRead | null = null;
  // Career Universe (FN-11.3): read only on the direction tab.
  let careerRead: CareerRead | null = null;
  let cohortJoin: CohortJoinRead | null = null;
  let workerAchievements: WorkerAchievementsRead | null = null;
  // Work milestones (FN-2.8): what the recorded work itself states, beside the
  // self-declared rows. Built on the background tab only; null = the work
  // history could not be read (UNKNOWN), said as such, never an empty list.
  let workMilestonesView: WorkMilestonesView | null = null;
  // null = the count read failed (SEP-7): that card is left out, never "empty".
  let projectLinkedEntryCount: number | null = 0;
  let certificateDocCount: number | null = 0;
  // Trust signals were awaited inside the JSX; resolved in stage 5 now.
  let trustSignals: Awaited<ReturnType<typeof getOwnTrustSignals>> | null = null;
  let referralReviews: { read: readonly MyReferralContext[]; labels: ReferralReviewLabels } | null = null;
  if (workerId) {
    /**
     * ── STAGE 6, CHAINED ON ITS OWN INPUT (phone LCP 2026-12-02) ───────────
     *
     * The stage-6 reads need only `worker_professions` (and the worker row
     * and the catalogue already in hand), but they waited for the WHOLE
     * stage-5 batch, whose slowest member (the player-card result) returns
     * long after `worker_professions`. They now start the moment that one read
     * lands. Same reads, same inputs; awaited where stage 6 was awaited.
     */
    const workerProfessionsRead = Promise.resolve(
      supabase
        .from("worker_professions")
        .select("id, profession_id, is_primary, label")
        .eq("worker_id", workerId)
        .order("is_primary", { ascending: false }),
    );
    const readProfessionStage = (wpAll: Awaited<typeof workerProfessionsRead>["data"]) => {
      const primaryProfessionId =
        (wpAll ?? []).find((r) => r.is_primary)?.profession_id ?? null;
      const workerProfIds = (wpAll ?? [])
        .map((r) => r.profession_id)
        .filter((id): id is string => !!id);
      const primaryProfessionSlug =
        professions.find((p) => p.id === primaryProfessionId)?.slug ?? null;
      const workerRow = worker as { preferred_countries?: string[] | null; current_location_country?: string | null } | null;
      const roleCountries: (string | null)[] = (workerRow?.preferred_countries ?? []).length > 0
        ? (workerRow?.preferred_countries ?? []).slice(0, OWN_ROLE_LEDGERS_LIMIT)
        : [workerRow?.current_location_country ?? null];
      return Promise.all([
        // is_core per skill for the current profession (the [PAGRINDINIS] tag).
        primaryProfessionId
          ? supabase
              .from("profession_skills")
              .select("skill_id, is_core")
              .eq("profession_id", primaryProfessionId)
          : Promise.resolve(null),
        // Catalogue of skills allowed for this worker (all directions). Used by
        // the text-first flow to resolve confirmed parser matches to skill_ids.
        workerProfIds.length > 0
          ? supabase
              .from("profession_skills")
              .select("skills(id, slug)")
              .in("profession_id", workerProfIds)
          : Promise.resolve(null),
        // Profession-level icon — stored in
        // profession_templates.template->>'icon_slug' (the spec referenced a flat
        // icon_slug column; the actual schema nests it in the template jsonb).
        // Platform default for the worker's primary profession.
        primaryProfessionId
          ? supabase
              .from("profession_templates")
              .select("template")
              .eq("profession_id", primaryProfessionId)
              .eq("is_platform_default", true)
              .is("organization_id", null)
              .maybeSingle()
          : Promise.resolve(null),
        // Same stage: the role ledgers need the primary profession too.
        primaryProfessionSlug
          ? loadOwnRoleLedgers(
              roleCountries.map((country) => ({ professionSlug: primaryProfessionSlug, country })),
            ).catch(() => [])
          : Promise.resolve([]),
        primaryProfessionSlug ? buildRequirementLedgerLabels() : Promise.resolve(null),
      ]);
    };
    const professionStageRead = workerProfessionsRead.then(({ data }) => readProfessionStage(data));
    professionStageRead.catch(() => {}); // awaited (and so thrown) below
    /**
     * ── W7-S3 STAGE 5 — everything that needs only `workerId` / `user.id` ──
     *
     * These reads were EIGHT serial stages: one batch of five, followed by six
     * standalone awaits and a last one (`getOwnTrustSignals`) that was awaited
     * inside the JSX. Not one of them consumes another's result — every single
     * one is keyed by `workerId` or `user.id`, both already known. The
     * waterfall was accidental, not structural.
     *
     * W7-S1 already removed the page's own `journal_entries` count (a second
     * read of rows the canonical player card counts); what remains here is the
     * project-linked subset, which is a different question.
     *
     * W7-S4 removed `getEmployerOwnerProfileId()` — it existed only to decide
     * whether the "Rašyti įmonei" button could render, and that button now
     * lives on `/dashboard/communication`, which resolves it there.
     */
    // Which of these reads holds the page (counts and ms only, slow batches
    // only): lib/ops/read-timing.ts.
    const reads = readTimer("profile.worker");
    const educationRead = getOwnWorkerEducation();
    const [
      prefsRes,
      compassRes,
      langsRes,
      extRes,
      eduRes,
      achRes,
      projCountRes,
      certDocsRes,
      wpAllRes,
      wsRes,
      linkRes,
      ecRes,
      trust,
      workIntelligence,
      playerCardRes,
      experienceRelationships,
      standingSkills,
      cohortJoinRes,
      referralRead,
      referralLabels,
      careerRes,
      finishedProjectsRes,
    ] = await Promise.all([
      reads.time("prefs", getOwnAvailabilityPrefs()),
      // Learning Compass (Track C): own records + the board's match results;
      // any failure is `null` → the section simply does not render.
      reads.time("compass", tab === "overview" || tab === "direction"
        ? readLearningCompass({ studentsOnly: tab === "overview", education: educationRead }).catch((): LearningCompassRead | null => null)
        : Promise.resolve(null)),
      reads.time("languages", getOwnWorkerLanguages()),
      reads.time("externalProfiles", tab === "background" ? getOwnExternalProfiles() : Promise.resolve(null)),
      reads.time("education", educationRead),
      reads.time("achievements", getOwnWorkerAchievements()),
      reads.time("projectEntryCount", liveJournalEntriesOnly(
        supabase
          .from("journal_entries")
          .select("*", { count: "exact", head: true })
          .eq("worker_id", workerId),
      ).not("project_id", "is", null)),
      // Certificate/licence documents count (worker_documents is applied prod
      // schema; cert-type slugs mirror lib/cv-export/cv-sections.ts).
      reads.time("certificateDocCount", supabase
        .from("worker_documents")
        .select("*", { count: "exact", head: true })
        .eq("worker_id", workerId)
        .in("document_type_slug", [
          "professional_certificate",
          "a1_certificate",
        ])),
      reads.time("professions", workerProfessionsRead),
      // ALL of the worker's saved skills (read model — never filtered down).
      reads.time("skills", supabase
        .from("worker_skills")
        .select("skill_id, confidence_bin, verified, verified_by, verified_at, source, skills(slug)")
        .eq("worker_id", workerId)
        .order("created_at", { ascending: true })),
      // DURABLE journal→skill links (v1) — graceful no-op if the migration is
      // not applied yet.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      reads.time("journalSkillLinks", (supabase as any)
        .from("journal_entry_skills")
        .select("journal_entry_id, skill_id")
        .eq("worker_id", workerId)),
      // Engagement-context cards (current first): primary first, then
      // most-recent.
      reads.time("history", supabase
        .from("engagement_contexts")
        .select(
          "id, organization_id, relationship_slug, title, is_primary, started_at, ended_at, organizations(display_name, legal_name, organization_type)",
        )
        .eq("profile_id", user.id)
        .in("relationship_slug", HISTORY_RELATIONSHIPS)
        .order("is_primary", { ascending: false })
        .order("started_at", { ascending: false, nullsFirst: false })
        // An ENDED relationship's organization is outside the organizations
        // RLS (active relationships only), so its embed is empty: the shared
        // historical-name reader fills it inside this same parallel stage
        // (system audit 2026-10-20: former employers showed "—").
        .then(
          (res): Promise<typeof res> =>
            res.data
              ? withHistoricalOrgNames(supabase, res.data).then((data) => ({ ...res, data }) as typeof res)
              : Promise.resolve(res),
        )),
      // Was awaited INSIDE the JSX (`signals={await getOwnTrustSignals(…)}`),
      // so it could not overlap anything at all.
      reads.time("trust", tab === "about" ? getOwnTrustSignals(workerId) : Promise.resolve(null)),
      // The journal's per-skill figures (attributed / confirmed hours, share,
      // entries) through the ONE reader the journal section and the Living
      // CV use — so the profile's skills carry their magnitude. Best-effort:
      // an unreadable journal yields null (UNKNOWN), never zeros.
      reads.time("workIntelligence", tab === "overview" || tab === "skills" || tab === "background"
        ? loadOwnWorkIntelligence().catch(() => null) : Promise.resolve(null)),
      // The work-card editor's reads, in the SAME parallel stage (the render
      // path is stage-budgeted by profile-render-stages guards).
      // Only the details tab renders the work-card editor, so only that tab
      // pays for the player card (a deep chain of its own: card, thermometer,
      // avatar, editor) — FN-2.26. Every other tab renders exactly as before.
      reads.time("playerCard", tab === "details"
        ? loadPlayerCardResult().catch((): PlayerCardResult | null => null)
        : Promise.resolve<PlayerCardResult | null>(null)),
      // Every relationship to an organization (jobs, ownership, management)
      // for the one professional-experience reading (decision 0025).
      reads.time("experienceRelationships", tab === "overview" || tab === "background"
        ? readOwnExperienceRelationships(supabase, user.id).catch(() => null) : Promise.resolve(null)),
      // Whether each recorded skill confirmation still STANDS
      // (lib/evidence/skill-confirmation-standing.ts) — request-cached, the
      // player card above shares the same read.
      reads.time("standingSkills", readOwnStandingConfirmedSkillIds(workerId)),
      // J-12: learning groups open for a learner's own join request, and the
      // learner's requests (migration 20261102160000; absent → renders nothing).
      reads.time("cohortJoin", readJoinableCohorts().catch((): CohortJoinRead | null => null)),
      // Nonstop referral P2: what a partner declared, still to answer — in
      // this SAME parallel stage (no Suspense on this page, #1011).
      reads.time("referral", readMyReferralContext()),
      reads.time("referralLabels", loadReferralReviewLabels()),
      // Career Universe (FN-11.3): built on the SAME request-cached work
      // intelligence as the line above (one reading), the declared professions
      // and the public-demand count — only the direction tab pays for it.
      reads.time("career", tab === "direction"
        ? readCareerUniverse().catch((): CareerRead | null => null)
        : Promise.resolve<CareerRead | null>(null)),
      // Work milestones (FN-2.8): which projects of the SAME request-cached
      // work model are finished — only the background tab pays for it.
      reads.time("finishedProjects", tab === "background"
        ? readOwnFinishedProjects().catch((): FinishedProjectsRead | null => null)
        : Promise.resolve<FinishedProjectsRead | null>(null)),
      // `finally`: the line is written when a read rejects too — the slow
      // failure is the case most worth reading.
    ]).finally(() => reads.flush());
    referralReviews = referralRead.status === "ok" ? { read: referralRead.items, labels: referralLabels } : null;

    availabilityPrefs = prefsRes;
    playerCardResult = playerCardRes;
    workContexts = workIntelligence?.contexts ?? null;
    // Entries whose written hours never became recorded time (pre-2026-08-20
    // composer) — counted from the SAME entries the totals read, so the
    // profile does not present an incomplete total as the whole story.
    unrecordedHours = workIntelligence?.unrecordedHours ?? null;
    {
      const all = workIntelligence?.periods.find((p) => p.key === "all");
      // Imported organization history counts as experience (#2169): the ONE
      // all-time rule, day + period records, no invoice consulted.
      ({ organizationHistoryHours, professionalExperienceHours, professionalExperienceMinHours } = experienceFiguresOf(
        workIntelligence,
        experienceRelationships,
      ));
      experienceProjects = experienceProjectsOf(workIntelligence, experienceRelationships);
      workAllTime = all
        ? { totals: all, truncated: workIntelligence?.coverage.truncated ?? false }
        : null;
    }
    workerLanguages = langsRes;
    externalProfiles = extRes;
    workerEducation = eduRes;
    learningCompass = compassRes;
    careerRead = careerRes;
    cohortJoin = cohortJoinRes;
    workerAchievements = achRes;
    if (tab === "background") {
      // The same work model and relationships as the experience total above.
      const milestones = workMilestonesOf(workIntelligence, experienceRelationships, finishedProjectsRes);
      workMilestonesView = milestones
        ? buildWorkMilestonesView(milestones, {
            view: "own",
            t: (key, values) => tMilestones(key, values),
            skillName: (slug) => (tSkill.has(slug) ? tSkill(slug) : slug.replace(/[-_]+/g, " ")),
            formatDay: milestoneDayFormatter(locale),
            formatHours: (h) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(h),
            hrefFor: ownWorkMilestoneHref,
            // This tab shows no list of organizations with their dates.
            organizations: true,
          })
        : null;
    }
    projectLinkedEntryCount = projCountRes.error ? null : (projCountRes.count ?? 0);
    certificateDocCount = certDocsRes.error ? null : (certDocsRes.count ?? 0);
    trustSignals = trust;

    const wpAll = wpAllRes.data;
    const wp = (wpAll ?? []).find((r) => r.is_primary) ?? null;
    currentProfessionId = wp?.profession_id ?? null;

    // All of the worker's directions (primary + additional) — non-locking (§1).
    workerDirections = (wpAll ?? [])
      .map((r) => {
        const p = professions.find((x) => x.id === r.profession_id);
        return p
          ? { id: p.id, slug: p.slug, name: tProf(p.slug), isPrimary: r.is_primary }
          : null;
      })
      .filter((d): d is WorkerDirection => d !== null)
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));

    // A profession the registry does not carry is still this person's answer
    // (ledger 20260927060325). It has no catalogue row, so it cannot join the
    // directions above — those drive the per-profession skills editor — but it
    // must be visible, and it is shown verbatim.
    ownProfessions = (wpAll ?? [])
      .map((r) => {
        const row = r as { id?: string; label?: string | null };
        const label = (row.label ?? "").trim();
        return row.id && label ? { id: row.id, label } : null;
      })
      .filter((v): v is { id: string; label: string } => v !== null);

    /**
     * ── W7-S3 STAGE 6 — the only reads that GENUINELY depend on stage 5 ────
     *
     * Three reads, and all three need `currentProfessionId` / `workerProfIds`,
     * which only exist once `worker_professions` has resolved. This is a real
     * dependency, so it stays a second stage — but the three run together
     * instead of one after another, and the two conditionals resolve to
     * `null` rather than skipping into their own awaits.
     */
    const [coreRes, allowedRes, tmplRes, roleLedgersRes, roleLedgerLabelsRes] = await professionStageRead;
    roleLedgers = roleLedgersRes;
    roleLedgerLabels = roleLedgerLabelsRes;

    const coreMap = new Map<string, boolean>();
    for (const r of coreRes?.data ?? []) coreMap.set(r.skill_id, r.is_core);

    recordReadUnavailable = Boolean(wsRes.error) || Boolean(ecRes.error);
    // A recorded confirmation reads as confirmed only while it STANDS
    // (lib/evidence/skill-confirmation-standing.ts).
    const storedRows = wsRes.data ?? [];
    const rows = withStandingConfirmation(storedRows, anyRecordedConfirmation(storedRows) ? standingSkills : null);
    initialSkillIds = rows
      .map((r) => r.skill_id)
      .filter((id): id is string => id !== null);

    // DURABLE journal→skill links (v1) — graceful no-op if the migration is not
    // applied yet. Replaces the loose provenance-only "supported" assumption:
    // a skill counts as supported when a real journal entry links it.
    let durableSupported = new Set<string>();
    if (!linkRes.error) {
      durableSupported = supportedSkillIds(
        (linkRes.data ?? []) as EntrySkillLinkRow[],
      );
    }
    skillEvidenceInputs = rows.map((r) => ({
      source: (r.source as string | null) ?? "self_declared",
      verified: r.verified === true,
      journalSupported: r.skill_id ? durableSupported.has(r.skill_id) : false,
    }));
    savedSkills = rows
      .map((r) => {
        const slug = (r.skills as { slug: string | null } | null)?.slug ?? null;
        return slug
          ? { slug, isCore: coreMap.get(r.skill_id as string) ?? false }
          : null;
      })
      .filter((x): x is CvSkill => x !== null)
      // core first; stable sort preserves the created_at ascending order within.
      .sort((a, b) => Number(b.isCore) - Number(a.isCore));

    // The journal's per-skill figures, keyed by slug; null = journal unread.
    const practice = workIntelligence
      ? skillPracticeFromIntelligence(workIntelligence)
      : null;
    const MAG_RANK = { major: 4, supported: 3, trace: 2, none: 1, unknown: 0 } as const;

    // CV engagement-card skill dots (confidence bin + core flag) — ordered by
    // MAGNITUDE first (a skill with 25 h before one with 0.5 h), core as the
    // tiebreak; each dot carries its own figures so the list is never an
    // unweighted tag cloud again.
    skillDots = rows
      .map((r) => {
        const slug = (r.skills as { slug: string | null } | null)?.slug ?? null;
        if (!slug) return null;
        const facts = practice ? (practice[slug] ?? null) : null;
        return {
          slug,
          name: tSkill(slug),
          bin: (r.confidence_bin as string) ?? "red",
          isCore: coreMap.get(r.skill_id as string) ?? false,
          verified: r.verified === true,
          source: (r.source as string | null) ?? "self_declared",
          practice: facts,
          magnitude: skillMagnitude(facts, practice !== null),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort(
        (a, b) =>
          MAG_RANK[b.magnitude] - MAG_RANK[a.magnitude] ||
          (b.practice?.attributedHours ?? 0) - (a.practice?.attributedHours ?? 0) ||
          Number(b.isCore) - Number(a.isCore),
      );

    // The free-label claims folded by the same rules as the Living CV: a claim
    // that is a held catalogue skill is shown as that skill; case/diacritic
    // variants are one item. Nothing is written.
    const tiers = groupCvSkillTiers(
      rows
        .map((r) => {
          const slug = (r.skills as { slug: string | null } | null)?.slug ?? null;
          return slug
            ? {
                slug,
                verified: r.verified === true,
                source: (r.source as string | null) ?? "self_declared",
                journalSupported: r.skill_id ? durableSupported.has(r.skill_id) : false,
              }
            : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null),
    );
    const mappedByLabel = mapClaimLabelsToCatalogSlugs(savedSkillClaims.map((c) => c.label));
    skillPresentation = presentSkills({
      tiers,
      claims: savedSkillClaims.map((c) => ({
        id: c.id,
        label: c.label,
        origin: "profile" as const,
        mappedSlugs: mappedByLabel.get(c.label.trim()) ?? [],
      })),
      practice,
      nameOf: (slug) => tSkill(slug),
      claimNameOf: (label) => localizeCapabilityLabel(label, locale),
    });

    // An organization without a name the person no longer works with is
    // called so (owner 2026-11-15, #3356): renamed, never hidden. Judged per
    // organization over every card, from the rows this page already read.
    const endedUnnamedCards = endedUnnamedOrganizationContexts(
      (ecRes.data ?? []).map((e) => {
        const org = e.organizations as { display_name: string | null; legal_name: string | null } | null;
        return {
          engagementContextId: e.id,
          organizationId: e.organization_id,
          organizationName: orgDisplayName(org?.display_name, org?.legal_name),
          endedAt: e.ended_at,
        };
      }),
    );
    // Engagement-context cards (current first): primary first, then most-recent.
    engagementCards = (ecRes.data ?? []).map((e) => {
      const org = e.organizations as
        | {
            display_name: string | null;
            legal_name: string | null;
            organization_type: string | null;
          }
        | null;
      // Disambiguate same-relationship engagements (own a company AND an agency
      // both show "Owner") via the org TYPE label when no name exists — never a
      // bare "—". Reuses existing role labels, so no new i18n keys.
      const typeLabel =
        org?.organization_type === "company"
          ? tRole("company")
          : org?.organization_type === "agency"
            ? tRole("agency")
            : null;
      return {
        id: e.id,
        orgName:
          org?.display_name ??
          org?.legal_name ??
          (endedUnnamedCards.has(e.id) ? tJournal("unnamedOrganization.ended") : null) ??
          typeLabel ??
          e.title ??
          "—",
        relationship: e.relationship_slug,
        startedAt: e.started_at,
        endedAt: e.ended_at,
        title: e.title,
        isPrimary: e.is_primary,
        // Exactly the RPC's preconditions, computed from rows already read.
        // The RPC's own precondition is `organization_id is null` — an ENDED
        // organization relationship whose name RLS hides is NOT self-declared
        // (it showed a Remove button the RPC then refused).
        selfDeclared: e.organization_id === null && e.is_primary !== true,
      };
    });

    // Catalogue of skills allowed for this worker (all directions). Resolved
    // in stage 6; the shaping below is pure.
    const seen = new Set<string>();
    for (const row of allowedRes?.data ?? []) {
      const s = row.skills as { id: string | null; slug: string | null } | null;
      if (s?.id && s.slug && !seen.has(s.id)) {
        seen.add(s.id);
        allowedSkills.push({ id: s.id, slug: s.slug, name: tSkill(s.slug) });
      }
    }
    allowedSkills.sort((a, b) => a.name.localeCompare(b.name));

    const tpl = tmplRes?.data?.template as { icon_slug?: string } | null;
    professionIconSlug = tpl?.icon_slug ?? null;
  }

  /**
   * W7-S1 — derived ONCE, then shared.
   *
   * `deriveSkillEvidence` used to run three times per render (the hub's props,
   * the review banner's IIFE, and the hub's own internal recomputation) from
   * identical inputs. The CV section states were assembled inside a JSX IIFE
   * that only the standalone grid could see; the hub now owns the grid, so the
   * list is computed here and passed in. Same inputs, same outputs, no new
   * reads — this is the duplicate-work removal the slice measured.
   */
  const skillEvidenceSummary = workerId
    ? skillPresentation
      ? skillEvidenceOfPresentation(skillPresentation)
      : deriveSkillEvidence(skillEvidenceInputs, savedSkillClaims.length)
    : undefined;
  // ONE declared-skills number for the whole page (audit CV-16): the items
  // the skills list shows. Without a worker row there are only claims.
  const declaredSkillCount =
    skillPresentation?.visible ?? savedSkillClaims.length + savedSkills.length;

  const cvSectionCards: CvSectionCard[] | undefined = (() => {
    if (!workerId || recordReadUnavailable) return undefined;
    const eduCount =
      workerEducation?.kind === "ok" ? workerEducation.entries.length : 0;
    const achEntries =
      workerAchievements?.kind === "ok" ? workerAchievements.entries : [];
    const declaredCerts = achEntries.filter(
      (a) => a.achievementTypeSlug === "declared_certificate",
    ).length;
    const cards: (Omit<CvSectionCard, "filled"> & { filled: boolean | null })[] = [
      {
        key: "summary",
        filled: savedProfileText.trim().length > 0,
        href: "#profile-edit",
      },
      {
        key: "workHistory",
        filled: engagementCards.length > 0,
        href: "#capabilities",
      },
      { key: "education", filled: eduCount > 0, href: "#cv-education" },
      {
        key: "languages",
        filled:
          workerLanguages?.kind === "ok" && workerLanguages.languages.length > 0,
        href: "#cv-languages",
      },
      {
        key: "certificates",
        filled:
          declaredCerts > 0 ? true : certificateDocCount === null ? null : certificateDocCount > 0,
        href: DOCUMENTS_READINESS_ENABLED
          ? `/${locale}/dashboard/documents`
          : "#cv-achievements",
      },
      {
        key: "skills",
        filled: savedSkillClaims.length + savedSkills.length > 0,
        href: "#profile-edit",
      },
      {
        key: "projects",
        // The one history's projects (decision 0025): a project that came
        // through an organization's records is project work too. The journal
        // count stays as the exact figure past the model's read ceiling.
        filled: cvProjectsFilled(experienceProjects, projectLinkedEntryCount),
        href: `/${locale}/dashboard/journal`,
      },
      {
        key: "achievements",
        filled: achEntries.length > 0,
        href: "#cv-achievements",
      },
      {
        key: "salary",
        filled: statedPayOf(worker) !== null,
        href: `/${locale}/dashboard`,
      },
      {
        key: "availability",
        filled:
          worker?.availability_status === "available" ||
          Boolean(worker?.available_from),
        href: "#cv-availability",
      },
    ];
    // A card whose read failed is not shown at all — never as "○ empty".
    return cards.filter((c): c is CvSectionCard => c.filled !== null);
  })();

  /**
   * SUMMARY FIRST (owner P0/P1 §17, 2026-09-23). Organization history used to
   * stand here as EVERY record card, open, above the person's own overview —
   * each one with its provenance internals and a per-month list (28 cards for
   * the first real offer, once accepted). It is now ONE summary line heading
   * a disclosure, and the cards, the skill suggestions they named and the
   * consent withdrawals that govern the same relationships live inside it.
   *
   * The disclosure exists whenever there is anything of that relationship to
   * show — records, a confirmed roster link, or an active team link (or a
   * team-link read that failed and says so) — so a withdrawal is never left
   * without a home when there are no records. Derived from reads already
   * made; no new request.
   */
  const orgHistoryVisible =
    (myOrgEvidence.kind === "ok" &&
      (myOrgEvidence.nextPage != null || myOrgEvidence.records.length > 0 ||
        myOrgEvidence.links.some((l) => l.linkState === "linked"))) ||
    myTeamLinks.kind === "error" ||
    (myTeamLinks.kind === "ok" && myTeamLinks.rows.length > 0);
  // WHICH organization recorded each row, keyed by the roster record. The
  // record view carries no organization name of its own; the subject read
  // resolves it on the roster link (the ONE org-name rule). Built once, handed
  // to both the summary line and the cards so they cannot name a record's
  // origin differently.
  const orgNamesByPerson = myOrgEvidence.kind === "ok" ? myOrgEvidence.organizationNames : {};
  // The work behind each record (project, client, capacity, source, proof
  // facts) is composed INSIDE the evidence read already in the page's one
  // batch (`listMyOrganizationEvidence`), so it adds no serial stage here.
  const historyContexts = myOrgEvidence.kind === "ok" ? myOrgEvidence.contexts : {};

  return (
    <div className="flex flex-col gap-6">
      <TelemetryView
        event={FUNNEL_EVENTS.profileViewed}
        metadata={{ surface: "profile" }}
      />
      <header id="profile-top" className="scroll-mt-20">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <PageTitle>{t("pageTitle")}</PageTitle>
          {/* systemic-ux-mobile-v1: action cluster never clips on 360px — it
              stacks to a 2-column grid on mobile (max 2 actions across) and
              flows inline only from sm+. */}
          {/* W7-S4: every link in this row is `min-h-11` (44 px). They were
              26 px — the largest single cluster of W7-S2's remaining sub-44
              debt (A-2), and the row had to be consistent to take the network
              handoff below without one odd-sized chip. Visual size is
              unchanged; only the tap area grew. */}
          {/* `sm:shrink-0` is REMOVED, and its absence is load-bearing. The
              row already declared `sm:flex-wrap`, but `shrink-0` meant the
              row was never given a width narrower than its max-content, so
              the wrap could not engage: at 768px it measured 903px wide and
              pushed 183px past the viewport, leaving the last chip
              (`room-my-spaces-link`) entirely off-screen. `scrollWidth` read
              exactly 768, so the page could not even be scrolled to it.
              Measured at 768: shrink-0 -> 903px wide, +183px, one line;
              without it -> 672px, +0px, wraps to two lines. `min-w-0` alone
              changes nothing, which is why the shrink flag is the fix. */}
          {/* WHERE TO GO FROM HERE (owner direction 2026-09-13: "per daug
              kortelių/mygtukų/teksto"). Seven equal chips opened this page
              on a phone as a two-column wall of decisions before the person
              had seen their own profile. The two a worker actually leaves
              this page for stay visible; the other five — all still real,
              all still one tap — moved behind ONE disclosure. Same links,
              same targets, same affordance class: only how many shout at
              once changed. */}
          <div className="flex w-full flex-col gap-2 sm:w-auto" data-testid="profile-destinations">
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center [&>a]:justify-center sm:[&>a]:justify-start">
            {workerId ? (
              <Link
                href={"/dashboard/opportunities" as "/dashboard"}
                className="rounded-md border border-brand-blue/40 bg-brand-blue/10 px-2.5 py-1 text-xs font-semibold text-brand-blue transition-colors hover:bg-brand-blue/20"
                data-testid="profile-opportunities-link"
              >
                {tOpp("title")} →
              </Link>
            ) : null}
            {workerId ? (
              <Link
                href="/cv"
                className="rounded-md px-2.5 py-1 text-xs font-medium text-text-secondary underline-offset-4 transition-colors hover:text-text-primary hover:underline"
                data-testid="profile-cv-export-link"
              >
                {tCv("exportButton")}
              </Link>
            ) : null}
          </div>
          <details className="group" data-testid="profile-more-destinations">
            <summary className="inline-flex min-h-11 cursor-pointer select-none list-none items-center text-sm font-medium text-text-secondary transition-colors hover:text-text-primary [&::-webkit-details-marker]:hidden">
              {tQuick("moreDestinations")}
              <span aria-hidden className="ml-1 transition-transform group-open:rotate-90">
                ›
              </span>
            </summary>
            <div className="mt-2 grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center [&>a]:justify-center sm:[&>a]:justify-start">
            {/* Documents & readiness entry point (flag-flip slice) — the
                page is not in the primary nav yet (separate IA slice). */}
            {workerId && DOCUMENTS_READINESS_ENABLED ? (
              <Link
                href={"/dashboard/documents" as "/dashboard"}
                className="rounded-md border border-border-subtle px-2.5 py-1 text-xs font-medium text-text-secondary transition-colors hover:border-ink-500 hover:text-text-primary"
                data-testid="profile-documents-link"
              >
                {tDocs("title")}
              </Link>
            ) : null}
            {/* Beta audit F1: the discoverability consent gate is the supply
                switch for the whole employer marketplace, and /dashboard/privacy
                was reachable only via Account. Give the worker a first-class
                entry next to the other profile actions. */}
            {workerId ? (
              <Link
                href={"/dashboard/privacy" as "/dashboard"}
                className="rounded-md border border-border-subtle px-2.5 py-1 text-xs font-medium text-text-secondary transition-colors hover:border-ink-500 hover:text-text-primary"
                data-testid="profile-visibility-link"
              >
                {tPrivacySections("visibility")}
              </Link>
            ) : null}
            {/* F13: the personal gallery gets a clear person-context entry. */}
            {workerId ? (
              <Link
                href={"/dashboard/gallery" as "/dashboard"}
                className="rounded-md border border-border-subtle px-2.5 py-1 text-xs font-medium text-text-secondary transition-colors hover:border-ink-500 hover:text-text-primary"
                data-testid="profile-gallery-link"
              >
                {tGallery("title")}
              </Link>
            ) : null}
            {/* W7-S4 handoff: `#managed-companies` left this page for
                `/dashboard/network`. That route is a primary nav tab, so this
                is a courtesy pointer for the habit the move breaks — one link
                in an existing row, not a replacement card. */}
            <Link
              href={"/dashboard/network" as "/dashboard"}
              className="rounded-md border border-border-subtle px-2.5 py-1 text-xs font-medium text-text-secondary transition-colors hover:border-ink-500 hover:text-text-primary"
              data-testid="profile-network-link"
            >
              {tNetwork("title")} →
            </Link>
            <Link
              href="/dashboard"
              className="rounded-md border border-border-subtle px-2.5 py-1 text-xs font-medium text-text-secondary transition-colors hover:border-ink-500 hover:text-text-primary"
              data-testid="room-my-spaces-link"
            >
              {tSpaces("mySpaces")} →
            </Link>
            </div>
          </details>
          </div>
        </div>
      </header>

      {/* What a partner declared about me — every line still to decide,
          reachable at every sign-in (Nonstop referral P2). A confirmed line
          is written to the profile below; nothing shows when nothing waits. */}
      {referralReviews ? (
        <ReferralReviews items={referralReviews.read} labels={referralReviews.labels} />
      ) : null}

      <nav aria-label={t("pageTitle")} data-testid="profile-tabs" className="flex flex-wrap gap-2">
        {profileTabs.map((id) => {
          const label = {
            overview: tQuick("identity"),
            direction: tQuick("direction"),
            edit: t("editDisclosure"),
            details: tQuick("details"),
            background: tQuick("background"),
            skills: tQuick("capabilities"),
            about: tTrust("title"),
          }[id];
          const active = id === tab;
          return (
            <Link
              key={id}
              href={(id === "overview" ? "/dashboard/profile" : `/dashboard/profile?tab=${id}`) as "/dashboard"}
              aria-current={active ? "page" : undefined}
              data-testid={`profile-tab-${id}`}
              className={
                active
                  ? "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border border-brand-blue bg-ink-800 px-4 text-sm font-semibold text-text-primary"
                  : "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border border-ink-600 bg-ink-800/50 px-4 text-sm font-medium text-text-secondary hover:border-ink-500 hover:text-text-primary"
              }
            >
              {label}
            </Link>
          );
        })}
      </nav>
      <HashTabRedirect tabByAnchor={PROFILE_TAB_BY_ANCHOR} current={tab} />
      {tab === "overview" && savedProfileText.trim().length === 0 ? (
        <IntakeDraftOpensEditor viewerEmail={user.email ?? null} />
      ) : null}

      {/* NO QUICK-NAV STRIP HERE ANY MORE (worker mobile IA 2026-09-13 §4:
          PageQuickNav "REMOVE (worker)"; owner P0/P1 §17). The strip existed
          because the page was a long sheet of open sections a reader could
          get lost in. It is now summary → current state → action → closed
          disclosures, each a one-tap bar in reading order, so the strip was
          a second table of contents for a page that no longer needs one.
          Every anchor it carried still resolves: `#profile-edit`,
          `#cv-details` and `#profile-identity` (now inside `#cv-details`)
          open their disclosures through `DetailsHashOpener`, and
          `#learning-compass` stands open above the fold. `/cv` keeps its own
          strip. */}

      {tab === "overview" ? (
        <>
      {/* W7-S5b: when the account holds NO person identity (identity truth =
          `profile_roles`, the same set the RoleSwitcher offers "add person"
          from), this page is worker-framed copy around person sections that
          are either empty (normal: the 0009 trigger gives every profile a
          workers row) or genuinely hidden (legacy/degraded: no workers row)
          — and it says nothing about either. THE one honest notice
          (EmployerContextNotice precedent): which identity the person is
          viewing with, what state the person sections are actually in, where
          the organisation's information lives, and how a person identity can
          be added. It explains — it never fabricates person data. */}
      {identityNotice.kind === "visible" ? (
        <NonWorkerIdentityNotice
          reason={identityNotice.reason}
          presentation={identityNotice.presentation}
          labels={{
            title: tIdentityNotice("title"),
            // Empty sections render empty (owner rule 2026-12-20: no
            // lecture); only the failed read says what went wrong.
            body:
              identityNotice.presentation === "sections-empty"
                ? null
                : tIdentityNotice("bodySectionsHidden"),
            companyProfileLink: tIdentityNotice("companyProfileLink"),
            turnOnPersonProfile: tIdentityNotice("turnOnPersonProfile"),
            turnOnPersonProfileFailed: tIdentityNotice("turnOnPersonProfileFailed"),
          }}
        />
      ) : null}

      {/* A DECISION WAITING FOR THIS PERSON (2026-09-17). An organization's
          offer to link one of its roster records to this account is rendered
          HERE, above every overview and disclosure, because it is the one
          thing on this page that somebody else is waiting on. It used to sit
          inside `OrganizationEvidenceSection`, i.e. inside the closed
          `#cv-details` bar below — on the first real production offer the
          target opened this page and saw nothing to accept or refuse. Same
          read, same offer, same action; only where it stands changed. Empty
          when nothing is pending. */}
      {historyClaimToken ? <HistoryClaimAnswer token={historyClaimToken} /> : null}
      <RosterLinkOffers
        offers={myOrgEvidence.kind === "ok" ? myOrgEvidence.pendingOffers : []}
      />

      {/* WHAT AN ORGANIZATION HAS RECORDED ABOUT THIS PERSON — SUMMARY FIRST.
          History (2026-09-18): the first real accepted roster link rendered
          inside the closed `#cv-details` bar; #1771 fixed that class-F
          defect (rendered ≠ reachable) by hoisting the WHOLE card list open
          above the overview. The lesson holds — linked history must be
          discoverable on arrival — but discoverable is a SUMMARY, not every
          card: the bar below says how many records, from whom, over which
          dates and in which standing, on arrival, in its own closed state.
          One tap (or any hash naming the bar or a section inside it, via
          `DetailsHashOpener`) opens the same cards, the skills they named
          and the withdrawals that govern the same relationships. When there
          are no records the empty card keeps its quiet place inside
          `#cv-details`. Same reads, same cards, same derivation. */}
      {orgHistoryVisible ? (
        <>
          <DetailsHashOpener targetId="organization-history" />
          <details
            id="organization-history"
            className="group scroll-mt-4 rounded-md border border-border-subtle bg-surface-1/40"
            data-testid="organization-history-disclosure"
          >
            <summary className="flex min-h-11 cursor-pointer list-none flex-col items-start justify-center gap-1 px-4 py-2 font-mono text-meta uppercase tracking-label text-text-secondary hover:text-text-primary [&::-webkit-details-marker]:hidden">
              <span className="inline-flex items-center gap-2">
                <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
                {tEvidenceMine("title")}
              </span>
              {myOrgEvidence.kind === "ok" && myOrgEvidence.nextPage ? <span>{tPages("page", { page: 1 })}</span> : null}
              {myOrgEvidence.kind === "ok" && myOrgEvidence.nextPage && !myOrgEvidence.records.length ? null : <OrganizationEvidenceSummary
                records={myOrgEvidence.kind === "ok" ? myOrgEvidence.records : []}
                organizationNames={orgNamesByPerson}
              />}
            </summary>
            <div className="flex flex-col gap-6 px-4 pb-4">
              {myOrgEvidence.kind === "ok" && myOrgEvidence.records.length > 0 ? (
                <OrganizationEvidenceSection
                  records={myOrgEvidence.records}
                  needsMigration={false}
                  organizationNames={orgNamesByPerson}
                  contexts={historyContexts}
                  showTitle={false}
                />
              ) : null}

              {myOrgEvidence.kind === "ok" && myOrgEvidence.nextPage ? (
                <Link href={subjectHistoryHref(myOrgEvidence.nextPage)} prefetch={false} className="ui-link min-h-11 self-start" data-testid="organization-history-next">
                  {tPages("next")} →
                </Link>
              ) : null}

              {/* SKILLS THOSE RECORDS NAMED (2026-09-20). The competency
                  signals the import derives were written and never read; this
                  is the one place they reach the person — as SUGGESTIONS with
                  their provenance (organization history), accepted only by
                  the person's own tap and then self-declared, never verified.
                  Worker only; nothing when there is nothing to suggest. */}
              {workerId && myOrgEvidence.kind === "ok" && myOrgEvidence.records.length > 0 ? (
                <OrganizationHistorySkillSuggestionsSection
                  records={myOrgEvidence.records}
                  declaredSlugs={skillDots.map((d) => d.slug)}
                />
              ) : null}

              {/* THE LINK CAN BE WITHDRAWN (2026-09-19). A confirmed roster
                  link was the one consent on this page with no way back: the
                  policy admitted "unlinked" from the subject all along, the
                  product offered only the two answers to an OFFER. Stands
                  beside the history it governs; empty when nothing is
                  confirmed. */}
              {myOrgEvidence.kind === "ok" ? (
                <RosterLinkWithdrawals links={myOrgEvidence.links} />
              ) : null}

              {/* "I NO LONGER WORK HERE" (R-9). The roster relationship the
                  person accepted (company_workers / agency_workers) had no
                  withdrawal at all — the one relationship on this page that
                  consent created and consent could not end. Empty when there
                  is no active link; its presence alone keeps this bar on the
                  page (`orgHistoryVisible`). */}
              <TeamLinkWithdrawals result={myTeamLinks} />
            </div>
          </details>
        </>
      ) : null}

      {/* THE STUDENT'S IDENTITY, ABOVE THE FOLD (2026-09-18). The Learning
          Compass — what this person is becoming, in which cohort, and the
          real demand for it — is a learner's primary identity, so it stands
          here, not inside the closed `#cv-details` bar where it lived until
          the two-sided institution walk found a learner who had accepted a
          cohort could reach its context only by expanding "Details" (the
          same class-F reachability defect #1770/#1771 fixed for offers and
          imported history). Student path only; nothing generated. */}
      {learningCompass?.status === "ok" && learningCompass.student ? (
        <LearningCompassSection compass={learningCompass.compass} />
      ) : null}

      {/* J-12: ask to join a learning group; the learner's own record stays
          their declaration until the institution confirms it. */}
      {cohortJoin ? (
        <LearnerCohortJoinSection
          read={cohortJoin}
          student={learningCompass?.status === "ok" && learningCompass.student}
          focusCohortId={typeof query?.joinCohort === "string" ? query.joinCohort : null}
        />
      ) : null}

      {/* W7-S1: the readiness/summary surfaces that used to stand here —
          `ProfileStateStrip`, `LiveProfileSection`, `WorkerSetupJourney`, the
          standalone `CvCompletenessGrid` and `SkillsReviewBanner` — are
          ABSORBED into the ONE `ProfileHubOverview` below. They rendered the
          same `deriveWorkerReadiness` output four times and the same journal
          counts three times, ≈1350 px before the first editable field. Nothing
          was dropped: the old→new map is in
          `docs/audits/W7_S1_PROFILE_HUB_OVERVIEW.md` §5, and the hub inherits
          the `#setup-journey` deep-link anchor (the chat's profile chip and
          older links reach it; since 2026-09-06 `completeOnboarding` lands a
          fresh worker in the conversation instead). */}

      {/* THE ONE OVERVIEW (W7-S1). Identity, status, what is missing and the
          single next action — with completed steps, work history, evidence
          counts, today's activity, the opportunity signal and the optional CV
          section grid behind one disclosure. Absorbs the four surfaces that
          used to precede it plus the review banner that used to follow it. */}
      <ProfileHubOverview
        reads={hubReads}
        personName={personName}
        avatarUrl={avatar.signedUrl}
        workerId={workerId}
        cvProvided={savedProfileText.trim().length > 0}
        selfDeclaredCount={declaredSkillCount}
        hasWorker={workerId !== null}
        // Derived ONCE and shared (it was computed three times per render).
        skillEvidence={skillEvidenceSummary}
        cvSections={cvSectionCards}
        // The journal's per-engagement hours, joined on engagement id in the
        // hub's history list (the same ledger the skills above read).
        workContexts={workContexts}
        workAllTime={workAllTime}
        organizationHistoryHours={organizationHistoryHours}
        professionalExperienceHours={professionalExperienceHours}
        professionalExperienceMinHours={professionalExperienceMinHours}
        unrecordedHours={unrecordedHours}
        // Identity-essential presence sourced from the ONE minimum card contract
        // (launch audit §7.3) — only data already fetched above, no new reads.
        cardSource={{
          fullName: profile?.full_name ?? null,
          email: profile?.email ?? null,
          avatarUrl: avatar.signedUrl,
          about: savedProfileText,
          skillsDeclared: declaredSkillCount,
          // Real saved country signal (worker-owned) — lets the ONE minimum
          // contract count "location" honestly instead of always-missing.
          location: worker?.current_location_country ?? null,
        }}
        /* W7-S1 — two props deliberately NOT passed any more.
           `availability` and `journalCount` existed to render the availability
           and journal PILLARS from this page's own `workers` / `journal_entries`
           reads. The hub now takes both from the ONE canonical player card
           (`pillarMet("availability")`, `playerCard.evidenceEntries`), so
           passing a second computation of the same facts would reintroduce
           exactly the disagreement this slice removed. The page's own
           journal-entry count query went with them — it had no other consumer,
           so the slice removes one DB round trip as well as one number. */
      />
      {/* Organizations the person owns or manages + their business history
          (owner request 2026-10-09) - a relationship, never personal hours. */}
      <OrganizationsLeadership locale={locale} variant="profile" />
        </>
      ) : null}

      {/* The avatar EDITOR moved into `#cv-details` (summary first,
          2026-09-23): the hub above already shows the avatar, so a second
          open avatar block was the same face twice on one screen. The
          upload is one tap away, under its old `#profile-identity` anchor. */}

      {/* W7-S4 — `#managed-companies` MOVED to `/dashboard/network`
          (`network-organizations`), which already rendered this exact
          `getOwnedOrganizations()` list against the same `/dashboard/company`
          destination. This page is the PERSON identity; "which organizations
          does my account own" is an organization-relationship fact, and it now
          has one home instead of two that could disagree. The add-company
          action, the zero-company state and the individual-activity note went
          with it — see `docs/audits/W7_S4_PROFILE_INFORMATION_ARCHITECTURE.md`
          §3 for the row-by-row map. The page's own `getOwnedOrganizations()`
          read went with the block; it had no other consumer here, so the
          profile does one fewer DB round trip. */}

      {/* The trust counts and the profile note moved to the END of the page,
          into one disclosure (`#profile-about`, summary first 2026-09-23):
          the hub above already states the same evidence counts, so the
          open block repeated figures the reader had just read. */}
      {/* Consolidated (P0 profile rescue): the ProfileHubOverview above is the
          SINGLE output summary — CV + skills + journal-evidence pillars (which
          also show what's missing), the compact "Supported by work entries: N",
          the not-verified disclaimer, and ONE next action. The former duplicate
          panels (ProfileCvClarityCard checklist, WorkerEvidenceCard, and the
          standalone ProfileProcessAssistant) were removed so the profile no
          longer splits into competing summary/evidence/helper panels. */}

      {/* W7-S4 — the worker→employer "Rašyti įmonei" entry MOVED to
          `/dashboard/communication`. It opened a conversation and navigated
          away from this page, and its one failure state
          (`?notice=cannot_open`) already renders THERE — so the control lived
          on the person-identity surface while both its success and its failure
          belonged to the communication surface. Same button, same
          `getEmployerOwnerProfileId()` resolution, same no-dead-button rule;
          only the page changed. */}

      {/* Text-first composer — universal. Available to every authenticated
          user regardless of role. The catalogued worker_skills picker
          (manualSlot) only renders for users with a worker row; pure
          company/agency/customer accounts see only the self-declared
          composer + chips, which is the right canonical surface for
          their narrative-derived skills. The wrapper id is the anchor target
          for the hub overview's single "Complete profile" primary action. */}
      {/* EDITING IS SECONDARY (summary first, 2026-09-23). The composer and
          its CV input stood open on arrival, so the page opened as a form.
          It is one closed bar now — and every one of the SIX hub links that
          point here (the primary "add what is missing" action among them),
          the chat's "set profession" chip and the CV grid's summary/skills
          cards name `#profile-edit`, which `DetailsHashOpener` opens on
          arrival and on every later in-page hash change. A worker with no
          primary profession lands straight in the profession picker (the
          flow's `manual` stage), which is what that chip promised. */}
      {tab === "edit" ? (
        <>
      <DetailsHashOpener targetId="profile-edit" />
      <details
        id="profile-edit"
        open
        className="group scroll-mt-4 rounded-md border border-border-subtle bg-surface-1/40"
        data-testid="profile-edit-disclosure"
      >
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 text-sm font-medium text-text-secondary hover:text-text-primary [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
            {t("editDisclosure")}
          </span>
        </summary>
        <div className="px-4 pb-4">
        <ProfileTextFirstFlow
        viewerEmail={user.email ?? null}
        hasPrimaryProfession={currentProfessionId !== null}
        initialText={savedProfileText}
        savedClaimNormalizedLabels={savedSkillClaims.map(
          (c) => c.normalized_label,
        )}
        manualSlot={
          workerId ? (
            <WorkerTradeProfile
              workerId={workerId}
              professions={professions}
              currentProfessionId={currentProfessionId}
              directions={workerDirections}
              ownProfessions={ownProfessions}
              initialSkillIds={initialSkillIds}
              personName={personName}
              roles={roles}
              activeRole={activeRole}
              savedSkills={savedSkills}
            />
          ) : undefined
        }
        />
        </div>
      </details>

        </>
      ) : null}
      {tab === "overview" ? (
        <>
      {/* PER-13 role context: "what do I have and what is missing to work as
          my profession in the countries I aim at" — the SAME ledger rows and
          copy as the project and opportunity surfaces. */}
      {roleLedgerLabels && roleLedgers.some((r) => r.ledger.rows.length > 0) ? (
        <section className="flex flex-col gap-3" data-testid="profile-role-ledgers">
          {roleLedgers
            .filter((r) => r.ledger.rows.length > 0)
            .map((r) => (
              <div
                key={`${r.professionSlug}-${r.country ?? "any"}`}
                className="flex flex-col gap-2 rounded-md border border-brand-blue/30 bg-brand-blue/5 p-3"
                data-testid="profile-role-ledger"
              >
                <p className="text-sm font-medium text-text-primary">
                  {tRoleLedger("title", {
                    profession: tProf(r.professionSlug),
                    country: r.country ? countryDisplayName(r.country, locale) : tRoleLedger("anyCountry"),
                  })}
                </p>
                <RequirementLedgerRows ledger={r.ledger} labels={roleLedgerLabels!} />
              </div>
            ))}
        </section>
      ) : null}
        </>
      ) : null}

      {/* IA (profile hierarchy): these five CV detail editors — work
          preferences, languages, education, achievements and external
          profiles — stood BETWEEN the identity summary and the one surface
          this page exists to edit, and measured 2 195 px on a 1280×900
          viewport. Every one of them is filled in once and revisited rarely.
          Same editors, same order, same anchors, same reads — one disclosure,
          so they are opened when they are being written and scrolled past
          never. The summary reuses `quickNav.details`, which already exists
          in every ACTIVE locale, so no new product string is introduced.
          `DetailsHashOpener` opens this wrapper for `#cv-details` AND for a
          hash targeting a section INSIDE it (`#cv-availability` is a hub
          readiness step's deep link), so no deep link lands on a closed bar. */}
      {tab === "details" ? (
        <>
      <DetailsHashOpener targetId="cv-details" />
      <details
        id="cv-details"
        open
        className="group scroll-mt-4 rounded-md border border-border-subtle bg-surface-1/40"
      >
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 text-sm font-medium text-text-secondary hover:text-text-primary">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
            {tQuick("details")}
          </span>
        </summary>
        <div className="flex flex-col gap-6 px-4 pb-4">
      {/* PER-2: the employer-facing summary the person writes themselves
          (save_worker_public_summary_v1). Worker-only: it lives on the
          workers row. */}
      {workerId ? (
        <WorkerPublicSummaryEditor
          initialHeadline={(worker as { headline?: string | null } | null)?.headline ?? ""}
          initialBio={(worker as { bio?: string | null } | null)?.bio ?? ""}
          draftOwner={user.id}
          labels={{
            title: tPublicSummary("title"),
            audience: tPublicSummary("audience"),
            headline: tPublicSummary("headline"),
            headlinePlaceholder: tPublicSummary("headlinePlaceholder"),
            bio: tPublicSummary("bio"),
            bioPlaceholder: tPublicSummary("bioPlaceholder"),
            save: tPublicSummary("save"),
            saving: tCapability("expSaving"),
            saved: tPublicSummary("saved"),
            tooLong: tPublicSummary("tooLong"),
            error: tPublicSummary("error"),
          }}
        />
      ) : null}
      {/* The avatar EDITOR (upload / replace). The hub shows the avatar on
          arrival; changing it is a personal detail like the ones below, so
          it opens with them. `#profile-identity` still lands here: the
          opener above resolves a hash naming any section inside this
          disclosure. */}
      <section
        id="profile-identity"
        className="flex flex-col gap-3 scroll-mt-20"
        data-testid="profile-avatar-section"
      >
        <ProfileAvatar signedUrl={avatar.signedUrl} displayName={personName} />
      </section>

      {/* Structured work preferences (PR 3) — after the trust/availability
          area, worker-only (needs a workers row: the RPC targets it). Saves go
          through the owner-scoped save_worker_availability_prefs RPC; every
          boolean pref is tri-state so "not stated" stays an honest null. */}
      {workerId && availabilityPrefs ? (
        <div id="cv-availability" className="scroll-mt-20">
        {playerCardResult?.kind === "card" &&
        playerCardResult.workEditor &&
        playerCardResult.workEditorLabels ? (
          <div className="mb-6 flex flex-col gap-2" data-testid="profile-work-card-editor">
            <WorkCardEditor
              state={playerCardResult.workEditor.state}
              nextHref={playerCardResult.workEditor.next.href}
              values={playerCardResult.workEditor.values}
              labels={playerCardResult.workEditorLabels}
              checks={playerCardResult.workEditor.checks}
            />
          </div>
        ) : null}
        <WorkerAvailabilityPrefsForm
          initial={
            availabilityPrefs.kind === "ok" ? availabilityPrefs.values : EMPTY_PREFS
          }
          needsMigration={availabilityPrefs.kind === "needs-migration"}
          // v2 pack (draft PR #721): editable only when the read path saw the
          // 7 draft columns; otherwise the fieldset explains itself honestly.
          v2Enabled={
            availabilityPrefs.kind === "ok" && availabilityPrefs.v2.kind === "ok"
          }
          initialV2={
            availabilityPrefs.kind === "ok" && availabilityPrefs.v2.kind === "ok"
              ? availabilityPrefs.v2.values
              : EMPTY_PREFS_V2
          }
          labels={
            {
              title: tPrefs("title"),
              hint: tPrefs("hint"),
              willingToRelocate: tPrefs("willingToRelocate"),
              needsAccommodation: tPrefs("needsAccommodation"),
              hasTransport: tPrefs("hasTransport"),
              teamAvailable: tPrefs("teamAvailable"),
              soloAvailable: tPrefs("soloAvailable"),
              maxTripDays: tPrefs("maxTripDays"),
              contractType: tPrefs("contractType"),
              note: tPrefs("note"),
              triState: {
                not_stated: tPrefs("triState.notStated"),
                yes: tPrefs("triState.yes"),
                no: tPrefs("triState.no"),
              },
              contract: {
                employment: tPrefs("contract.employment"),
                subcontract: tPrefs("contract.subcontract"),
                temporary: tPrefs("contract.temporary"),
                any: tPrefs("contract.any"),
              },
              notePlaceholder: tPrefs("notePlaceholder"),
              save: tPrefs("save"),
              saving: tPrefs("saving"),
              saved: tPrefs("saved"),
              error: tPrefs("error"),
              needsMigration: tPrefs("needsMigration"),
              v2: {
                title: tPrefs("v2.title"),
                nightShifts: tPrefs("v2.nightShifts"),
                weekendShifts: tPrefs("v2.weekendShifts"),
                overtime: tPrefs("v2.overtime"),
                licenceCategories: tPrefs("v2.licenceCategories"),
                ownVehicle: tPrefs("v2.ownVehicle"),
                ownTools: tPrefs("v2.ownTools"),
                notEnabled: tPrefs("v2.notEnabled"),
                notSaved: tPrefs("v2.notSaved"),
              },
            } satisfies WorkerAvailabilityPrefsLabels
          }
        />
        </div>
      ) : null}

        </div>
      </details>
        </>
      ) : null}
      {/* LANGUAGES, EDUCATION, CERTIFICATES, LINKS — their own block
          (decision 0034): the work card above is one screen's job; these
          four editors are another. Same editors, same anchors, same reads. */}
      {tab === "background" ? (
        <>
      <DetailsHashOpener targetId="cv-background" />
      <details
        id="cv-background"
        open
        className="group scroll-mt-4 rounded-md border border-border-subtle bg-surface-1/40"
      >
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 text-sm font-medium text-text-secondary hover:text-text-primary">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
            {tQuick("background")}
          </span>
        </summary>
        <div className="flex flex-col gap-6 px-4 pb-4">
      {/* Self-stated languages (P2-PR3) — worker_languages (draft PR #720),
          right next to the preferences card on the same identity surface.
          Renders its honest not-enabled state until the owner applies the
          draft migration; writes only via the two owner-scoped RPCs. */}
      {workerId && workerLanguages && workerLanguages.kind !== "no-worker" ? (
        <div id="cv-languages" className="scroll-mt-20">
        <WorkerLanguagesSection
          initial={workerLanguages.kind === "ok" ? workerLanguages.languages : []}
          options={spokenLanguageOptionsForLocale(locale)}
          needsMigration={workerLanguages.kind === "needs-migration"}
          labels={
            {
              title: tLangs("title"),
              selfStated: tLangs("selfStated"),
              language: tLangs("language"),
              level: tLangs("level"),
              levelNative: tLangs("levelNative"),
              add: tLangs("add"),
              adding: tLangs("adding"),
              added: tLangs("added"),
              remove: tLangs("remove"),
              empty: tLangs("empty"),
              notEnabled: tLangs("notEnabled"),
              error: tLangs("error"),
              invalid: tLangs("invalid"),
            } satisfies WorkerLanguagesLabels
          }
        />
        </div>
      ) : null}

      {/* Education + achievements editors (Full CV System v1) — the two NEW
          canonical CV sections (worker_education / worker_achievements, DRAFT
          migration 20260714160000). Honest not-enabled state until the owner
          applies the draft; entries are self-declared, never verified. */}
      {workerId && workerEducation ? (
        <WorkerEducationSection
          initial={workerEducation.kind === "ok" ? workerEducation.entries : []}
          needsMigration={workerEducation.kind === "needs-migration"}
        />
      ) : null}

      {/* What organizations have recorded about me (2026-09-07) — the subject
          side of the evidence import. It sits beside education because it is
          the same question from the other direction: what is on record, who
          put it there, and in what capacity. Never shown as verified. */}
      {myOrgEvidence.kind === "ok" && (myOrgEvidence.records.length > 0 || myOrgEvidence.nextPage) ? null : (
        <OrganizationEvidenceSection
          records={[]}
          needsMigration={myOrgEvidence.kind === "needs-migration"}
        />
      )}

      {workerId && workerAchievements ? (
        <WorkerAchievementsSection
          initial={
            workerAchievements.kind === "ok" ? workerAchievements.entries : []
          }
          needsMigration={workerAchievements.kind === "needs-migration"}
          workMilestones={
            workMilestonesHaveContent(workMilestonesView) ? (
              <WorkMilestones
                view={workMilestonesView}
                unreadable={{ title: tMilestones("title"), text: tMilestones("unreadable") }}
              />
            ) : null
          }
        />
      ) : null}

      {/* External profile links (Labour Market OS P6) — worker_external_profiles
          (draft migration 20260713210000), next to the languages card on the
          same identity surface. Consent-first: private by default, no employer
          read path in v1 (the card says so), soft disconnect only, NO
          automatic import (honest note points at the CV-file upload flow). */}
      {workerId && externalProfiles && externalProfiles.kind !== "no-worker" ? (
        <ExternalProfilesSection
          initial={
            externalProfiles.kind === "ok" ? externalProfiles.profiles : []
          }
          needsMigration={externalProfiles.kind === "needs-migration"}
          labels={
            {
              title: tExt("title"),
              hint: tExt("hint"),
              selfManaged: tExt("selfManaged"),
              platform: tExt("platform"),
              url: tExt("url"),
              urlPlaceholder: tExt("urlPlaceholder"),
              add: tExt("add"),
              adding: tExt("adding"),
              disconnect: tExt("disconnect"),
              confirmDisconnect: tExt("confirmDisconnect"),
              cancel: tExt("cancel"),
              visibility: tExt("visibility"),
              visibilityPrivate: tExt("visibilityPrivate"),
              visibilityEmployers: tExt("visibilityEmployers"),
              visibilityNote: tExt("visibilityNote"),
              importNote: tExt("importNote"),
              importLink: tExt("importLink"),
              empty: tExt("empty"),
              notEnabled: tExt("notEnabled"),
              error: tExt("error"),
              invalid: tExt("invalid"),
              platformNames: {
                linkedin: tExt("platformNames.linkedin"),
                github: tExt("platformNames.github"),
                behance: tExt("platformNames.behance"),
                portfolio: tExt("platformNames.portfolio"),
                certification_registry: tExt("platformNames.certificationRegistry"),
                other: tExt("platformNames.other"),
              },
            } satisfies ExternalProfilesLabels
          }
        />
      ) : null}
        </div>
      </details>
        </>
      ) : null}


      {/* Unified CAPABILITY surface — the canonical home for self-declared
          skills (`profile_skill_claims`) and worker work history. Always
          renders when the user has any saved chips OR any worker
          engagements. The chip list carries one plain-language honesty line
          so the chips cannot be mistaken for externally verified claims, and
          they remain visible regardless of the user's currently-selected
          work category (PLATFORM_DOCTRINE §1: a person is not locked into
          one category). */}
      {/* IA cleanup v2 (#4): the profile leads with person identity (avatar,
          managed companies, skills text). The detailed capability + work-history
          surface is collapsed into a disclosure so the profile is no longer a
          work-history warehouse; the FULL work records live in Mano CV (linked
          here), not duplicated open on the profile. The canonical
          CapabilityProfileSection mount + order is preserved. */}
      {/* Deep links (#capabilities) must land on an OPEN disclosure — six
          senders across work-card, journal composer, player card and readiness
          steps link this anchor (audit PR4). */}
      {tab === "skills" ? (
        <>
      {recordReadUnavailable ? (
        <p
          role="status"
          data-testid="profile-record-read-unavailable"
          className="rounded-md border border-border-subtle bg-surface-1/40 px-4 py-3 text-sm leading-relaxed text-text-secondary"
        >
          {t("profileReadUnavailable")}
        </p>
      ) : null}
      <DetailsHashOpener targetId="capabilities" />
      <details id="capabilities" open className="group scroll-mt-4 rounded-md border border-border-subtle bg-surface-1/40">
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 text-sm font-medium text-text-secondary hover:text-text-primary">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
            {tQuick("capabilities")}
          </span>
        </summary>
        <div className="flex flex-col gap-3 px-4 pb-4">
          <Link
            href="/dashboard/journal"
            className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-text-secondary underline-offset-4 hover:text-text-primary hover:underline"
            data-testid="profile-mano-cv-records-link"
          >
            {tQuick("fullRecordsInCv")} →
          </Link>
          <CapabilityProfileSection
            claims={savedSkillClaims}
            engagements={workerId ? engagementCards : []}
            workerSkillDots={workerId ? skillDots : []}
            skillPresentation={workerId ? skillPresentation : null}
            professionIconSlug={workerId ? professionIconSlug : null}
          />
          <RecognisedByBlock profileId={user.id} variant="profile" locale={locale} />
          {/* Candidate skill clarify-capture (slice skill-clarify-capture-v1)
              — on the canonical capability surface, NOT a new route.
              Worker-only. It stood OPEN after this disclosure as a four-field
              form (summary first, 2026-09-23); it is part of the capability
              surface, so it lives inside it. `#candidate-skills` keeps
              landing on it: the opener above resolves a hash naming a
              section INSIDE `#capabilities`. */}
          {workerId ? (
            <div id="candidate-skills" className="scroll-mt-4">
              <SkillClarifySection />
            </div>
          ) : null}
        </div>
      </details>
        </>
      ) : null}

      {/* DIRECTION (vision §1.15 XVIII, FN-11.3): the person's forward view —
          the goal and the next actions (Future Command) above the professions
          next to what they do (Career Universe). Both are derived from the
          person's own rows; every action opens the place where it is done.
          The overview shows the Learning Compass to a person on the student
          path, so for them its steps are linked from here, not repeated. */}
      {tab === "direction" ? (
        <>
          {careerRead?.status === "ok" || learningCompass?.status === "ok" ? (
            <FutureCommandSection
              command={buildFutureCommand({
                compass: learningCompass?.status === "ok" ? learningCompass.compass : null,
                universe: careerRead?.status === "ok" ? careerRead.universe : null,
                onStudentPath: learningCompass?.status === "ok" && learningCompass.student,
              })}
              compassOnOverview={learningCompass?.status === "ok" && learningCompass.student}
            />
          ) : null}
          <CareerUniverseSection read={careerRead} />
        </>
      ) : null}

      {/* HOW TO READ THIS PROFILE — one closed bar at the end (summary first,
          2026-09-23). The trust counts (Workstream C: verified skills,
          manager confirmations, journal entries — honest zeros with a growth
          hint, an unread count never shown as zero) and the profile note used
          to stand open between the overview and the editors. The overview
          already states the evidence counts, so the open block repeated
          figures; both are still here, one tap away.
          W7-S5b rule kept: the note is keyed on identity (roles), not
          `workerId` — a non-worker identity gets the two-identities model
          note. */}
      {tab === "about" ? (
        <>
      <DetailsHashOpener targetId="profile-about" />
      <details
        id="profile-about"
        open
        className="group scroll-mt-4 rounded-md border border-border-subtle bg-surface-1/40"
        data-testid="profile-about-disclosure"
      >
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 text-sm font-medium text-text-secondary hover:text-text-primary [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
            {tTrust("title")}
          </span>
        </summary>
        <div className="flex flex-col gap-4 px-4 pb-4">
          {workerId && trustSignals ? (
            <TrustBlock
              signals={trustSignals}
              labels={{
                verifiedSkills: tTrust("verifiedSkills"),
                managerConfirmations: tTrust("managerConfirmations"),
                journalEntries: tTrust("journalEntries"),
                logWork: tJournal("dayNav.recordOnDay"),
                retry: tRetry("retry"),
                retrying: tRetry("retrying"),
              }}
            />
          ) : null}
        </div>
      </details>
        </>
      ) : null}
    </div>
  );
}
