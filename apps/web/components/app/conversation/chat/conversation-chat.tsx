"use client";

import { asksAboutAWeek } from "@/lib/planning/week-question";
import { projectTitleFromSentence } from "@/lib/conversation/project-title-from-sentence";
import { cardModeFromText } from "@/lib/player-card/card-mode-from-text";
import type { PlayerCardMode } from "@/lib/player-card/card-modes";
import {
  Suspense,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { SkeletonText } from "@/components/app/skeleton";
import { useAuthOptional } from "@/lib/auth/context";
import { ConversationHeader } from "./conversation-header";
import { MySpaceRow } from "./my-space-row";
import { pinAction, reorderPinsAction, unpinAction } from "@/lib/workspace/pins-actions";
import {
  PIN_CAP,
  isPinnableRef,
  recordPinUsage,
  shouldAskToPin,
  type PinUsage,
  type WorkspacePin,
} from "@/lib/workspace/pins-model";
import { pinRefForSentence } from "@/lib/workspace/pin-usage-from-intent";
import { ConversationThread, type ThreadItem } from "./conversation-thread";
import { Composer } from "./composer";
import type { ChatMessage, ChoiceChip } from "./types";
import { InlineActionForm } from "@/components/app/conversation/inline-action-form";
import { DocumentFileEmbed } from "./document-file-embed";
import { WorkerCvFlow } from "@/components/app/conversation/worker-cv-flow";
import {
  WorkerBookingAction,
  type BookingActionLabels,
  type BookingOffer,
} from "@/components/app/conversation/worker-booking-action";
import type { WorkLogLabels } from "@/components/app/conversation/worker-worklog-flow";
import { getWorkerForm, type WorkerFormSpec } from "@/lib/conversation/worker-forms";
import {
  agencyProposeCandidateForm,
  educationAssignLearnerForm,
  educationCreateCohortForm,
  getCompanyForm,
  supplyOfferFormSpec,
} from "@/lib/conversation/company-forms";
import { loadEducationWorkspaceForChat } from "@/lib/conversation/education-workspace";
import { loadEducationAnswerForChat } from "@/lib/conversation/education-answers";
import {
  educationModeFromText,
  isEducationQuestionKind,
  type EducationQuestionKind,
} from "@/lib/conversation/education-question";
import { readStatedProgress, type StatedProgress } from "@/lib/conversation/progress-status-phrase";
import { loadAgencyBridgeForChat } from "@/lib/conversation/agency-workspace";
import { isOpenNeedConnection } from "@/lib/agency/bridge-model";
import { loadClientOffersForChat } from "@/lib/conversation/client-offers";
import { loadOfferTermsAction } from "@/lib/company/team-offer-actions";
import { acceptStep } from "@/lib/market/team-offer-model";
import { openTeamOfferThreadForChat } from "@/lib/company/team-offer-conversation";
import { TeamDemandOfferForm } from "@/components/app/team-demand-offer-form";
import { listDiscoverableOfferings } from "@/lib/marketplace/service-requests";
import { discoverMarketplaceListings } from "@/lib/marketplace/listings";
import { rowsForSeeker } from "@/lib/marketplace/federation-model";
import { marketCategoryPath } from "@/lib/marketplace/market-model";
import { loadClientBridgeForChat } from "@/lib/conversation/client-bridge";
import { loadDocumentFormOptionsForChat } from "@/lib/conversation/documents-form";
import { guessDocumentType } from "@/lib/conversation/document-type-guess";
import { readMyCvState } from "@/lib/conversation/cv-state-server";
import { readCapabilityAnswer } from "@/lib/conversation/capability-answer-server";
import { aiStateMessageKey, understand } from "@/lib/conversation/utterance-understanding";
import { asksForPersonalWorkspace, matchWorkspacesByName } from "@/lib/conversation/workspace-reference";
import {
  crossSpaceRequest,
  ORGANIZATION_HISTORY_PATH,
  PERSONAL_TARGET_PATH,
  type CrossSpaceDecision,
  type PersonalTarget,
} from "@/lib/conversation/cross-space";
import { readRenameTarget } from "@/lib/conversation/organization-rename-phrase";
import { readRenameTargetForChat } from "@/lib/conversation/organization-rename-chat";
import {
  attachAnswersForFile,
  readFileIntent,
  routeFileIntent,
  type AttachAnswer,
  type FileIntent,
} from "@/lib/conversation/file-subject";
import { createAttachSinkStack } from "@/components/app/conversation/attach-sink";
import {
  introMessageKey,
  outcomeMessageKey,
} from "@/lib/conversation/capability-answer";
import { loadDocumentFileTargetForChat } from "@/lib/conversation/document-file-chat";
import { workerAddDocumentForm } from "@/lib/conversation/worker-forms";
import { companyCreateTaskForm } from "@/lib/conversation/company-forms";
import { loadWhoIsAvailableForChat } from "@/lib/conversation/capacity";
import { loadOpenTasksForChat } from "@/lib/conversation/company-tasks";
import { loadProjectRiskForChat } from "@/lib/conversation/project-risk";
import { loadProjectReadinessForChat } from "@/lib/conversation/project-readiness";
import { loadConfirmWorkForChat } from "@/lib/conversation/confirm-work";
import type { ConfirmWorkChatResult } from "@/lib/conversation/confirm-work-contract";
import { proposeUnderstandingAction } from "@/lib/conversation/llm-proposal";
import {
  advanceGoal,
  classifyTurn,
  EVIDENCE_BEARING_INTENTS,
  GOAL_BEARING_INTENTS,
  declineOutstandingOffers,
  goalSentence,
  noteOffered,
  statedConstraintCount,
  withoutDeclined,
  type ConversationGoal,
} from "@/lib/conversation/conversation-goal";
import { evidenceFromSuggestions } from "@/lib/conversation/evidence-goal";
import { worklogDraftFromEvidence } from "@/lib/conversation/evidence-to-worklog";
import { extractJournalSuggestions } from "@/lib/structuring/extract-journal-suggestions";
import type { ConversationIntent } from "@/lib/conversation/intent-router";
import { helpChipsFor, readHelpTopic } from "@/lib/conversation/product-help";
import { loadNewJobsForChat } from "@/lib/conversation/new-jobs";
import { readAvailabilityDay } from "@/lib/conversation/availability-day";
import { findConversationPeople, openConversationWith } from "@/lib/communication/chat-open-conversation";
import type { ProjectReadinessChatResult, ReadinessMissingCode } from "@/lib/conversation/project-readiness-contract";
import { PROJECT_RISK_CHIP_LIMIT, type ProjectRiskRow } from "@/lib/conversation/project-risk-contract";
import type { WorkTaskStatus } from "@/lib/tasks/task-model";
import { loadWorkerProjectsForChat } from "@/lib/conversation/worker-projects";
import type { WorkerProjectAsk } from "@/lib/projects/worker-project-asks";
import { loadCompanyStagesForChat } from "@/lib/conversation/company-stages";
import { loadProjectMoveOptionsForChat, loadProjectMoveWhatIfForChat } from "@/lib/conversation/project-move";
import type { StageStatus } from "@/lib/projects/stages-model";
import { OVERRIDE_REASON_CODES, type OverrideReasonCode } from "@/lib/projects/override-receipt-model";
import { stripEndDatePhrase, parseAvailabilityStart, parseEndDate, parseStartDate } from "@/lib/structuring/time-window";
import { statedPayText } from "@/lib/worker/stated-pay";
import { payPrefill, readPayStatement } from "@/lib/conversation/pay-statement";
import { readStatedLanguages } from "@/lib/conversation/language-statement";
import { readSkillStatement } from "@/lib/conversation/skill-statement";
import { projectNamedInSentence } from "@/lib/conversation/project-mention";
import { loadSavedOpportunitiesForChat } from "@/lib/conversation/saved-opportunities";
import {
  JOB_CHIP_PREFIX,
  VACANCY_CHIP_PREFIX,
  jobChip,
  jobChipTarget,
  vacancyChip,
  vacancyChipTarget,
} from "@/lib/conversation/vacancy-chip";
import { saveStatedSkillAction } from "@/lib/profile/stated-skill-actions";
import { spokenLanguageName } from "@/lib/worker/spoken-language-names";
import { pastWorkOwnWords, readPastWorkPeriod } from "@/lib/conversation/past-work-period";
import { correctionHref, readCorrectionAsk } from "@/lib/conversation/correct-work-model";
import { loadLatestOwnEntryForCorrection } from "@/lib/conversation/correct-work";
import { listWorkLogEngagements } from "@/lib/conversation/worklog-engagements";
import type { AgencyChatRosterWorker } from "@/lib/conversation/agency-workspace-contract";
import { STARTER_CAP, personStarters, type StarterChipSpec } from "@/lib/conversation/starters";
import { trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { NEED_DOOR_HREF } from "@/lib/company/need-door";
import { accountPlanHref } from "@/lib/navigation/account-plan-href";
import type { BaseIdentity } from "@/lib/config/roles";
import { useRouter } from "@/lib/i18n/navigation";
import {
  classifyIntent,
  fold,
  isAvailabilityChangeRequest,
  isExplicitJournalRequest,
  isBareContactRequest,
  prewarmIntentRouter,
} from "@/lib/conversation/intent-router";
import {
  dispatchIntent,
  type IntentHandlers,
  type RoutedIntent,
} from "@/lib/conversation/intent-registry";
import { answerEmployerContact, createPlanContinuation } from "./plan-continuation";
import { workspaceDisplayLabels, type WorkspaceInfo } from "@/lib/company/organization-switch";
import { extractWorkLog, journalDraftReadiness } from "@/lib/conversation/worklog-extract";
import { VOICE_TRANSCRIPT_DRAFT_KEY } from "@/lib/voice/constants";
import { decodeVoiceHandoff } from "@/lib/voice/capture-model";
import { isVoiceTranscriptionConfigured } from "@/lib/voice/transcribe-action";
import { useDictationSources } from "@/lib/voice/browser-dictation";
import { VoiceCapturePanel, type VoiceCaptureResult } from "@/components/app/voice/voice-capture-panel";
import {
  preRouteDisposition,
  singleMatchNeedsChip,
  type TurnOrigin,
} from "@/lib/conversation/voice-turn-policy";
import { findWorkForChat } from "@/lib/conversation/find-work";
import { loadContextBrief } from "@/lib/conversation/agenda-summary";
import { loadMessagesForChat, type ChatInboxThread } from "@/lib/conversation/messages-chat";
import { loadInvitationsForChat } from "@/lib/conversation/invitations-chat";
import type { ChatInvitation } from "@/lib/conversation/invitations-chat-contract";
import { resolveWriteEmployerTarget } from "@/lib/conversation/write-employer-chat";
import { contactEmployerAction } from "@/lib/opportunities/contact-employer";
import { loadEmployerDemandsForChat } from "@/lib/conversation/employer-workspace";
import { loadEngagementsForResult } from "@/lib/engagements/engagements-result";
import {
  loadAssignableWorkersForProject,
  loadProjectsForResult,
} from "@/lib/projects/project-workspace";
import {
  dispatchWorkerAction,
  prepareConfirmationAction,
} from "@/lib/conversation/dispatch";
import { ChatMessageReply } from "@/components/app/conversation/chat-message-reply";
import { ChatPhotoStrip } from "@/components/app/conversation/chat-photo-strip";
import { readRecentPhotosForChat } from "@/lib/conversation/evidence-photos";
import { readWhatChangedForChat } from "@/lib/conversation/what-changed";
import { ChatTraceStrip } from "@/components/app/conversation/chat-trace-strip";
import { DiscoverabilityConsent } from "@/components/app/discoverability-consent";
import { loadEmployerVisibilityForChat } from "@/lib/conversation/employer-visibility-chat";
import { EMPLOYER_VISIBILITY_HREF } from "@/lib/privacy/employer-visibility";
import { WorkerInvitationAction } from "@/components/app/conversation/worker-invitation-action";
import { LeaveRequestAction } from "@/components/app/conversation/leave-request-action";
import { isExistingLeaveChange, readLeaveStatement, readOwnLeaveRequest } from "@/lib/conversation/leave-statement";
import { loadLeaveChatContextAction } from "@/lib/conversation/leave-request-chat";
import { HoursReportScheduleAction } from "@/components/app/conversation/hours-report-schedule-action";
import { readHoursReportSchedule } from "@/lib/conversation/hours-report-statement";
import { loadHoursReportChatAction } from "@/lib/conversation/hours-report-chat";
import { confirmCapabilityDoorAction, prepareCapabilityDoorAction } from "@/lib/conversation/capability-door-actions";
import {
  readCapabilityDoor,
  type DoorId,
  type DoorPrepareRequest,
  type DoorRefusal,
  type DoorView,
} from "@/lib/conversation/capability-doors";
import { ABSENCE_STATUSES, isAbsenceType } from "@/lib/leave/absences-model";
import { isProjectStatus, type ProjectStatus } from "@/lib/projects/project-lifecycle-model";
import { showsStaffReviewNotice } from "@/lib/operations/auto-review-model";
import { loadCriteriaSummaryForChat, loadWorkCardPrefillForChat } from "@/lib/conversation/criteria-summary";
import { loadProfileSummaryForChat } from "@/lib/conversation/profile-summary";
import type { DisplayedConversationContext } from "@/lib/conversation/dispatch-core";
import { isCurrentConversationContext, loadAssistantThread } from "@/lib/assistant/transcript";
import { postTranscriptTurn } from "@/lib/assistant/transcript-client";
import { WorldStateProvider } from "@/components/app/world-state/world-state-provider";
import { ContextPanel } from "@/components/app/world-state/context-panel";
import { useResultParam } from "@/components/app/workspace/use-result-param";
import { loadExperienceInvitationsAction } from "@/lib/trust/experience-entry-actions";
import { canRenderInline, type ResultContext, type ResultKind } from "@/lib/conversation/result-registry";
import {
  AiWorkspaceBridge,
  type AiWorldStateHandle,
} from "@/components/app/world-state/ai-workspace-bridge";
import {
  runContextReadback,
  runFigures,
  runFindWork,
  runFindWorkers,
  runOpenProject,
  runRecentJournal,
  runOrganizationJournal,
  runWorkIntelligenceQuestion,
  runSkillGap,
  runDocumentsReadiness,
  runLearningCompass,
  runWhoVerifiesWork,
} from "@/lib/ai-workspace/workflows";
import type { WorkflowResult } from "@/lib/ai-workspace/workflow-contract";
import { HistoryBlock } from "./history-block";
import type { ProfileSummaryVariant } from "@/lib/conversation/profile-summary-contract";
import { CHIP_FOR_STEP } from "@/lib/conversation/worker-activity-chips";
import {
  structureValueStatement,
  type ValueStatement,
} from "@/lib/structuring/value-statement";
import { readProfessionStatement } from "@/lib/structuring/role-label";
import { readCompoundStatement } from "@/lib/conversation/compound-statement";
import { secondaryWorkStatement } from "@/lib/conversation/secondary-work-statement";
import { readStatedProfessions } from "@/lib/conversation/stated-professions";
import {
  readMyProfessions,
  saveStatedProfessionAction,
  type MyProfessionState,
} from "@/lib/worker/stated-profession-actions";
import { applyCorrection } from "@/lib/structuring/apply-correction";
import { discoverChannels } from "@/lib/value-channels/discovery";
import { buildWorkTypeLabelMap } from "@/lib/taxonomy/work-categories";
import {
  loadEmployerOpeningBrief,
  loadOpeningBrief,
} from "@/lib/conversation/opening-brief";
import { TODAY_COVERED_BRIEF_RUNGS } from "@/lib/today/today-route";
import { PersonalWorkspaceIntro } from "@/components/app/workspace/personal-workspace-intro";
import type { PersonalWorkspaceIntro as PersonalWorkspaceIntroModel } from "@/lib/workspace/personal-workspace-intro";
import type { PersonalWorkspaceLabels } from "@/lib/workspace/personal-workspace-labels";
import { personCalendarDay } from "@/lib/time/person-calendar-day";
import { dateLocale, formatUtcDate } from "@/lib/time/display";
import {
  isSpecificMapRequest,
  mapRequestHref,
  opensMapAtOnce,
  readMapRequest,
  type MapRequestSource,
} from "@/lib/conversation/map-request";
import { countryDisplayName } from "@/lib/location/country-model";
import { isWorldMonth } from "@/lib/market-map/world-time";
import { assistantJournalDay, GOAL_ACROSS_PAGES_KEY, GOAL_ACROSS_PAGES_TTL_MS } from "@/lib/journal/assistant-day";

/* The work-log card opens only after a log-work sentence. It is the one path
 * on Home into the browser Supabase client (photo upload) and its zod schemas
 * — ~270 KB of script the first screen never ran (production, 2026-09-28) —
 * so it loads when first rendered. Same component, same props. */
const WorkerWorkLogFlow = dynamic(
  () => import("@/components/app/conversation/worker-worklog-flow").then((m) => m.WorkerWorkLogFlow),
  { loading: () => <SkeletonText lines={3} /> },
);

/** The S2 payload the page streams to the chat without awaiting (#1011):
 *  the intro model plus its server-resolved label bag, as one promise. */
export type PersonalIntroPayload = {
  intro: PersonalWorkspaceIntroModel;
  labels: PersonalWorkspaceLabels | null;
};

/** Resolves the streamed S2 payload inside the intro slot's invisible
 *  Suspense boundary. A `hidden` model (or a missing label bag) renders
 *  nothing — the same honest outcomes the awaited props produced. */
function PersonalWorkspaceIntroStream({
  payload,
  onAction,
}: {
  payload: Promise<PersonalIntroPayload>;
  onAction: (id: string) => void;
}) {
  const { intro, labels } = use(payload);
  if (intro.kind === "hidden" || !labels) return null;
  return <PersonalWorkspaceIntro intro={intro} labels={labels} onAction={onAction} />;
}

/** The S2 block's place while its slow readiness read streams (home CLS P0,
 *  2026-10-26). It used to be `fallback={null}`: the block (a compact card,
 *  ~250–300 px) then appeared out of nothing above the greeting and pushed
 *  the greeting and the centred composer down. The page hands a payload ONLY
 *  when the block can render at all (`personalIntroMayShow`, decided from
 *  facts it already holds), so this reservation is drawn only where a block
 *  is genuinely coming — never a placeholder for something that cannot. */
function PersonalWorkspaceIntroPending() {
  return (
    <div
      aria-hidden
      data-testid="personal-workspace-intro-pending"
      className="min-h-64 rounded-card border border-ink-600/70 bg-ink-800/40 p-4"
    >
      <SkeletonText lines={4} />
    </div>
  );
}

/**
 * An e-mail address the person already typed in the sentence ("pakviesk
 * klientą jonas@imone.lt"). Chat-first rule: never ask for a fact the sentence
 * already carries — it pre-fills the ONE field and the person only confirms.
 * Shape gate only; the canonical validators stay authoritative server-side.
 */
function extractEmail(sentence: string): string | null {
  const m = sentence.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return m ? m[0].toLowerCase() : null;
}

/** Client-side current date as YYYY-MM-DD (the deterministic work-log extractor
 *  takes `today` as a param so it stays pure) — the PERSON's calendar day,
 *  the one rule every journal intake shares (re-audit F10). */
function todayIso(): string {
  return personCalendarDay();
}

export type ChatLabels = {
  headerTitle: string;
  assistantName: string;
  speakerYou: string;
  navChat: string;
  navJournal: string;
  navMessages: string;
  navCalendar: string;
  navProfile: string;
  composerPlaceholder: string;
  send: string;
  attach: string;
  greeting: string;
  chipCv: string;
  chipJobs: string;
  chipProfile: string;
  chipOffers: string;
  chipLogWork: string;
  userLogWork: string;
  chipAgenda: string;
  userAgenda: string;
  chipNeedWorkers: string;
  chipCandidates: string;
  chipCompanyHub: string;
  /** M10 — education-shaped starters for a training-provider workspace. Both
   *  chips lead to REAL existing surfaces (the network invite panel with the
   *  learner relationship; the company hub's capabilities card) — never a
   *  control that looks like a feature and is then refused. */
  chipEduInviteLearner: string;
  chipEduCapabilities: string;
  companyDemandNext: string;
  chipTasks: string;
  chipLang: string;
  chipExp: string;
  chipEdu: string;
  chipCard: string;
  chipPrefs: string;
  offersEmpty: string;
  invitationsIntro: string;
  invitationsEmpty: string;
  invitationsUnavailable: string;
  invitationSomeone: string;
  userInvitations: string;
  chipNetwork: string;
  invAccept: string;
  invLater: string;
  invConfirmTitle: string;
  invConfirmNote: string;
  invConfirm: string;
  invCancel: string;
  invWorking: string;
  invDone: string;
  invAlreadyAnswered: string;
  invErrorStale: string;
  invErrorGeneric: string;
  /** P0.5 (owner audit): the search dialog's opening line — what we know,
   *  before asking for what is missing. */
  searchAskCriteria: string;
  /** §5.1: the line above the card when it re-renders after a work log. */
  playerCardAfterLog: string;
  /** W3 row 1: what the chat SAYS when it opens the card in the panel. The
   *  thread reports the outcome; the panel shows the card. */
  playerCardOpened: string;
  fallback: string;
  userCv: string;
  userProfile: string;
  userOffers: string;
  userJobs: string;
  userFindWork: string;
  // Orchestrator intent responses (deterministic; honest where a real
  // mechanism does not yet exist).
  clarifyWorkLog: string;
  calendarHint: string;
  reminderBlocked: string;
  translateBlocked: string;
  /** Routing to the administration areas — see the router's
   *  `admin-approvals` / `admin-requests` rules. */
  /** §2 bridge: shown to somebody who HOLDS the company role while
   *  standing in their personal workspace. */
  employerBridgeHint: string;
  /** §33 service need: somebody to DO a job, not to fill one. */
  serviceNeedHint: string;
  chipServiceRequests: string;
  /** §2: the dual-role reading of "kas susidomėjo?" — asked, never guessed. */
  interestInboxAmbiguous: string;
  chipInterestOnMyNeeds: string;
  chipMyOwnInterest: string;
  createOrganizationHint: string;
  chipCreateOrganization: string;
  chipLmc: string;
  chipCommercial: string;
  chipBillingPlan: string;
  adminRouteHint: string;
  adminApprovalsChip: string;
  adminRequestsChip: string;
  timesheetsChip: string;
  /** §9 chat-first coverage — the chips for the domains that existed but had
   *  no sentence that could reach them. All six share `adminRouteHint`: the
   *  answer is the same shape ("here is where that is handled"), and one hint
   *  with six chips is one contract, not six near-identical strings. */
  timesheetImportChip: string;
  /** The organization's historical import door (IA 2026-09-16). */
  historyImportChip: string;
  historyImportHint: string;
  workHoursChip: string;
  absencesChip: string;
  documentsChip: string;
  /** The roster importer's own chip. It is not the documents centre. */
  chipPeopleImport: string;
  marketMapChip: string;
  activityChip: string;
  /** Launch completion 2026-09-20 — write to the employer by sentence. */
  writeEmployerMany: string;
  writeEmployerFailed: string;
  /** Accept by sentence: the one waiting card, or "which one?". */
  acceptOfferOne: string;
  acceptOfferWhich: string;
  /** W7 slice 2 — the paperclip's one-off "what is this file for?" turn, shown
   *  ONLY when no flow that owns files is open. */
  attachChoice: string;
  chipAttachPhoto: string;
  chipAttachCv: string;
  userAttachPhoto: string;
  // ── W6 slice 3D — the experience entry point ──────────────────────────────
  /** Eligible finished interactions exist; one chip follows per interaction. */
  experiencesEligible: string;
  /** Everything finished has already been described — an honest full stop. */
  experiencesAllSubmitted: string;
  /** Nothing finished yet. Said plainly, never dressed up as an invitation. */
  experiencesNothingYet: string;
  /** The domain is not available here (owner-gated migration) or the read
   *  failed — never rendered as "you have nothing to describe". */
  experiencesUnavailable: string;
  /** The chip verb. Always followed by the interaction it belongs to. */
  experienceLeave: string;

  // ── W8 — the employer's hiring stage, in the conversation ─────────────────
  /** The employer's own turn when they ask to see candidates. */
  userCandidates: string;
  /** The chat EXPLAINS, the panel SHOWS — one line above the demand chips. */
  candidatesOpened: string;
  /** No need described yet. Said plainly, followed by the ONE real next step. */
  candidatesNoDemands: string;
  /** Not acting for a company right now — a different fact from "no needs",
   *  fixed by a different act (switch workspace, not describe a need). */
  candidatesNoCompany: string;
  /** The read failed or the source is not available here. NEVER rendered as
   *  "you have no needs" — that would be a claim about the company's work. */
  candidatesUnavailable: string;

  // ── W11 — projects in the conversation ────────────────────────────────────
  /** The employer starter chip for their running work. */
  chipProjects: string;
  /** The employer's own turn when they ask about projects. */
  userProjects: string;
  /** The chat EXPLAINS, the panel SHOWS — one line above the project chips. */
  projectsOpened: string;
  /** No project yet. Said plainly; the panel offers the real screen. */
  projectsNone: string;
  /** Not acting for a company right now — a different fact from "no projects". */
  projectsNoCompany: string;
  /** The read failed. NEVER rendered as "you have no projects". */
  projectsUnavailable: string;
  /** Ask which person to put on the project. Followed by one chip per worker. */
  assignPickWorker: string;
  /** Nobody on the roster can be assigned — stated, with no fake control. */
  assignNoWorkers: string;
  /** The roster could not be read, or its source is not available here. */
  assignUnavailable: string;
  /** Chip suffix for a person assignable through an ACCEPTED BOOKING
   *  (agency placement) rather than the roster — the chat's equivalent of the
   *  page picker's "accepted-offer candidates" group (D5 walk, 2026-09-06). */
  assignEngagementCandidate: string;
  /** The assignment landed. Followed by the real project result. */
  assignDone: string;
  /** CAL-7 — appended to assignDone when the person was already committed
   *  across the project's dates. A note on a write that happened, never a
   *  refusal. */
  assignAlreadyCommitted: string;
  assignCommitmentUnknown: string;
  /** The assignment was refused by the server. The reason is the server's. */
  assignFailed: string;
  /** J-TIME-FREEDOM: after an assignment over a known clash the chat offers the
   *  SAME knowing-keep decision the project page offers. */
  keepPrompt: string;
  /** Said ONLY when the server answered ok = the receipt exists. */
  keepRecorded: string;
  /** The receipt could not be recorded: nothing was saved, the decision is NOT made. */
  keepFailed: string;
  keepReasonNone: string;
  /** Closed reason codes (the same five the page offers); no free text exists. */
  keepReason_agreed_with_worker: string;
  keepReason_agreed_with_client: string;
  keepReason_partial_overlap: string;
  keepReason_urgent_need: string;
  keepReason_other: string;

  // ── §7.1 — work relationships in the conversation ─────────────────────────
  /** The contextual chip. NOT a starter: the greeting is capped at three
   *  (owner ruling §D) and both identities have already spent theirs. */
  chipEngagements: string;
  /** The person's own turn when they ask who they work with. */
  userEngagements: string;
  /** The chat EXPLAINS, the panel SHOWS AND ACTS — one line above the list. */
  engagementsOpened: string;
  /** No engagement recorded. Said plainly; never conflated with the two below. */
  engagementsNone: string;
  /** Not acting for a company right now — a different fact from "none", fixed
   *  by a different act (switch workspace, not end anything). */
  engagementsNoCompany: string;
  /** The read failed, or the source is not available here. NEVER rendered as
   *  "you work with nobody" — that would be a claim about the person's work. */
  engagementsUnavailable: string;
  // Agency / student / institution vocabulary (real recruiter pilot, 2026-09-04).
  fallbackCompany: string;
  fallbackAgency: string;
  fallbackEducation: string;
  agencyInviteClientAsk: string;
  agencyInviteClientPrefilled: string;
  agencyInviteClientDone: string;
  agencyInviteCandidateAsk: string;
  agencyInviteCandidateDone: string;
  // My Space (owner contract 2026-09-04 §4C).
  mySpaceTitle: string;
  chipManagePins: string;
  pinAsk: string;
  chipPinYes: string;
  chipPinNo: string;
  pinDone: string;
  pinCap: string;
  pinUnavailable: string;
  pinsManageIntro: string;
  pinsNone: string;
  unpinPrefix: string;
  unpinDone: string;
  projectCreateIntro: string;
  projectCreatedNext: string;
  clientOffersIntro: string;
  clientBridgeInvitesIntro: string;
  clientBridgeShareIntro: string;
  clientBridgeNone: string;
  chipConnectionAccept: string;
  chipConnectionDecline: string;
  chipShareRequest: string;
  connectionAccepted: string;
  connectionDeclined: string;
  requestShared: string;
  bridgeActionFailed: string;
  clientOffersNone: string;
  chipOfferAccept: string;
  chipOfferDecline: string;
  offerAccepted: string;
  offerDeclined: string;
  offerDecisionFailed: string;
  teamOffersIntro: string;
  /** The team-offer read did not answer: never shown as "nobody offered". */
  teamOffersUnavailable: string;
  /** The agency-candidate read did not answer: never shown as "nobody offered". */
  clientOffersUnavailable: string;
  teamOfferStatusAgreed: string;
  chipTeamOfferAgree: string;
  chipTeamOfferThread: string;
  chipOfferOurs: string;
  teamOfferAgreed: string;
  teamOfferDeclined: string;
  teamOfferThreadFailed: string;
  documentAddIntro: string;
  documentAddDone: string;
  documentAddUnavailable: string;
  documentFileOffer: string;
  documentFileChoose: string;
  documentFileSubmit: string;
  documentFileUploading: string;
  documentFileSkip: string;
  documentFileUploaded: string;
  documentFileTooLarge: string;
  documentFileUnsupported: string;
  documentFileFailed: string;
  chipCvSheet: string;
  /** The CV named without saying which of the five actions is meant. */
  cvChooseAsk: string;
  taskCreateIntro: string;
  taskCreatedNext: string;
  capacityIntro: string;
  capacityFree: string;
  capacityBusyUntil: string;
  capacityCommittedUntil: string;
  capacityCommittedToUntil: string;
  capacityCommittedUndated: string;
  capacityAbsencesUnknown: string;
  capacityCommitmentsUnknown: string;
  capacityEmpty: string;
  capacityUnavailable: string;
  chipAddTask: string;
  workerProjectsIntro: string;
  workerProjectsEnded: string;
  chipOpenProjectPrefix: string;
  workerProjectAsks: string;
  askOwnReady: string;
  askOwnExpiring: string;
  askOwnNone: string;
  askReplyIntro: string;
  askReplyIntroUnnamed: string;
  chipRecordDocument: string;
  stageAsk: string;
  stageNotFound: string;
  stageNone: string;
  stageDone: string;
  stageStarted: string;
  stageBlocked: string;
  stageFailed: string;
  chipStagePrefix: string;
  taskAsk: string;
  taskNotFound: string;
  taskNone: string;
  taskUnavailable: string;
  taskDone: string;
  taskStarted: string;
  taskBlocked: string;
  taskFailed: string;
  chipTaskPrefix: string;
  riskIntro: string;
  riskLine: string;
  riskOkLine: string;
  riskUnknownLine: string;
  riskNobody: string;
  riskNone: string;
  riskUnavailable: string;
  chipCreateProject: string;
  readinessIntro: string;
  readinessRepliedSuffix: string;
  readinessReadyLine: string;
  readinessGapLine: string;
  readinessNoChecklist: string;
  readinessNoPeople: string;
  /** P2 FACT/DERIVED marking (frozen design §1.7, K): the readiness ratio is
   *  a computation over records, and the answer says so. */
  readinessDerivedNote: string;
  readinessAsk: string;
  readinessNotFound: string;
  readinessUnavailable: string;
  chipReadinessPrefix: string;
  chipOpenOperations: string;
  missingName: string;
  missingDeclaredSkills: string;
  missingEvidence: string;
  blockedSuffix: string;
  readinessSeedChip: string;
  readinessSeeded: string;
  readinessGotChip: string;
  readinessGotDone: string;
  readinessCheckedChip: string;
  readinessCheckedDone: string;
  readinessAskChip: string;
  readinessAskDone: string;
  readinessRequestBody: string;
  readinessWriteFailed: string;
  confirmIntro: string;
  confirmLine: string;
  confirmChip: string;
  confirmDone: string;
  confirmNone: string;
  confirmNotEnabled: string;
  confirmEnableChip: string;
  confirmEnabled: string;
  confirmFailed: string;
  confirmUnavailable: string;
  chipOpenInbox: string;
  moveNotFound: string;
  moveNoOptions: string;
  moveAskWorker: string;
  moveConfirmChip: string;
  moveCancelChip: string;
  moveFailed: string;
  chipMovePrefix: string;
  pinFirstPrefix: string;
  reorderDone: string;
  // Education by sentence (owner contract 2026-09-04 §15).
  eduInviteAsk: string;
  eduInviteDone: string;
  eduInviteCreatedNoEmail: string;
  eduProgrammesIntro: string;
  eduProgrammesNone: string;
  eduProgrammeLine: string;
  eduProgrammeCreated: string;
  eduCohortPick: string;
  eduCohortCreated: string;
  eduAssignNoCohort: string;
  eduAssignNoLearners: string;
  eduMembersNotForRole: string;
  eduAssignDone: string;
  eduNotInstitution: string;
  eduUnavailable: string;
  eduNext: string;
  chipCreateProgramme: string;
  chipCreateCohort: string;
  chipAssignLearner: string;
  agencyInviteCandidateExists: string;
  agencyNotAgencyWorkspace: string;
  agencySwitchHint: string;
  agencyClientDemandIntro: string;
  agencyClientsLine: string;
  agencyClientActive: string;
  agencyClientOpenNeed: string;
  agencyClientPending: string;
  agencyClientDemandNone: string;
  agencyProposalsIntro: string;
  agencyProposalsNone: string;
  agencyProposeAsk: string;
  agencyProposeDone: string;
  agencyRosterEmpty: string;
  agencyUnavailable: string;
  agencyNext: string;
  chipInviteClient: string;
  chipInviteCandidate: string;
  chipClientDemand: string;
  chipProposalStatus: string;
  chipProposeFor: string;
  userClientDemand: string;
  userProposalStatus: string;
  chipLearningCompass: string;
  chipJournalNumbers: string;
  inviteStudentHint: string;
  chipInviteStudent: string;
  programmesHint: string;
  chipProgrammes: string;
};


let uid = 0;
const nid = () => `m${uid++}`;

/** My Space usage counters — a per-viewer convenience in the browser (never a
 *  fact about the person; a cleared browser just resets the ask). */
const PIN_USAGE_KEY = "lm.myspace.usage.v1";
const PIN_ASKED_KEY = "lm.myspace.asked.v1";

/** A stated start day in the person's own language ("5 October"); UTC day. */
/**
 * CAL-7 in one sentence, for the chat.
 *
 * The projects page renders the collisions as a list; the chat has one line,
 * so it states the FACT and the COUNT and stops. Both surfaces get the same
 * verdict from the same action — what differs is how much room each has to
 * say it, which is the honest kind of difference.
 *
 * `unknown` is its own sentence, never silence: a read that did not answer is
 * not a person who is free (SEP-7). `clear` says nothing, because there is
 * nothing to say.
 */
function reservationNote(
  data: Record<string, unknown> | undefined,
  labels: Pick<ChatLabels, "assignAlreadyCommitted" | "assignCommitmentUnknown">,
): string {
  const verdict = data?.reservation as
    | { state?: string; collisions?: unknown[] }
    | undefined;
  if (!verdict) return "";
  if (verdict.state === "unknown") return labels.assignCommitmentUnknown;
  if (verdict.state !== "collides") return "";
  const count = Array.isArray(verdict.collisions) ? verdict.collisions.length : 0;
  if (count === 0) return "";
  return labels.assignAlreadyCommitted.replace("{count}", String(count));
}

/**
 * J-TIME-FREEDOM — the keep-knowingly chips, offered ONLY when the server's
 * verdict on the assignment just made collides. The chip carries ids and a
 * CLOSED reason code (or "none") and NOTHING else: the collisions are never
 * a chip payload — the server recomputes them at the decision.
 */
function keepClashChips(
  projectId: string,
  workerProfileId: string,
  data: Record<string, unknown> | undefined,
  labels: Pick<ChatLabels, "keepReasonNone" | `keepReason_${OverrideReasonCode}`>,
): { id: string; label: string }[] | null {
  const verdict = data?.reservation as { state?: string; collisions?: unknown[] } | undefined;
  if (!verdict || verdict.state !== "collides") return null;
  if (!Array.isArray(verdict.collisions) || verdict.collisions.length === 0) return null;
  return [
    ...OVERRIDE_REASON_CODES.map((code) => ({
      id: `keep:${projectId}:${workerProfileId}:${code}`,
      label: labels[`keepReason_${code}`],
    })),
    { id: `keep:${projectId}:${workerProfileId}:none`, label: labels.keepReasonNone },
  ];
}

function formatDay(iso: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(dateLocale(locale), { day: "numeric", month: "long", timeZone: "UTC" }).format(
      new Date(`${iso}T00:00:00.000Z`),
    );
  } catch {
    return iso;
  }
}

/** Whole UTC days from today until `iso` (negative when it passed). */
function daysUntil(iso: string): number {
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((new Date(`${iso}T00:00:00.000Z`).getTime() - today) / 86_400_000);
}

/**
 * QA Q-4 — did this page load come through OUR OWN door?
 *
 * The `?say=` hand-off is produced only by our auth surfaces
 * (`getSafeReturnPath` over the `next` the landing built), and the last hop
 * of the real journey is a navigation FROM this origin: the login form's
 * `window.location.assign(nextPath)`. Our Referrer-Policy is
 * `strict-origin-when-cross-origin` (next.config), which sends the FULL
 * referrer same-origin, so that arrival reports `document.referrer` =
 * our own `/auth/login?next=…` URL. A `/dashboard?say=<X>` link pasted
 * anywhere else arrives with a foreign referrer — or with an EMPTY one
 * (messaging apps, mail clients, `rel="noreferrer"`, the address bar).
 * Empty is exactly what a hostile link can arrange, so empty is NOT trusted.
 *
 * Verified consequences for the real journeys: password login → same-origin
 * → the sentence is sent as before. E-mail-confirmation signup (the link is
 * opened from a mail client; the callback 302-chains into onboarding, and
 * the onboarding action's redirect is a client-side navigation that keeps
 * the document's referrer) and the Google callback (arrives from Google's
 * origin) report a foreign or empty referrer and take the fallback: the
 * sentence is placed in the composer for the person to send — never
 * dropped, never sent for them. What this rule cannot tell apart is a
 * person who deliberately types their password after following a crafted
 * `/auth/login?next=/dashboard?say=…` link — that is the same shape as the
 * landing hand-off itself and needs the person's own credentials; recorded,
 * not closed here.
 */
/** Session-storage slot carrying the sentence that needed another workspace. */
const CONTINUE_AFTER_SWITCH_KEY = "lm.chat.continueAfterSwitch";
/** Where a goal waits while the chat is unmounted by a page switch, and for how long. */
// GOAL_ACROSS_PAGES_KEY / _TTL_MS live in lib/journal/assistant-day.ts: the
// header's journal button reads the same kept goal (one-tap journal).
/** Requests only an organisation can answer, carried across a workspace
 *  switch even when no goal is running (see `goalContinuation`). */
const CONTINUES_ACROSS_SWITCH: ReadonlySet<ConversationIntent> = new Set<ConversationIntent>([
  "candidates",
  "find-workers",
  "offer-team",
  "offer-capacity",
  "find-partners",
]);

function referrerIsOurOwnDoor(): boolean {
  try {
    const ref = document.referrer;
    if (!ref) return false;
    return new URL(ref).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * The real conversation window (Real Conversation UI). The WHOLE surface is one
 * chat: a message stream + a bottom composer. The empty state greets the user
 * and offers a few conversation starters; picking one becomes a user message
 * and the assistant continues the dialogue IN the stream — CV import, profile
 * forms, and booking offers all render as messages via the existing (real,
 * safe) flows. No dashboard cards, no module catalogue, no "open here" links as
 * the primary path. Advanced mode is the one escape hatch in the header.
 *
 * A `script` prop seeds a fixed sample thread for the dev-only design preview
 * (screenshots) without touching the live behaviour.
 */
export function ConversationChat({
  labels,
  workLogLabels,
  locale,
  bookingOffers = [],
  bookingLabels = null,
  script,
  mobile = false,
  personalIntroPayload = null,
  openingContext = null,
  openingNavigation,
  openingContextWide = false,
  accessNotice = null,
  countryLabels,
  agencyWorkspace = false,
  // Declared in the props type since the education slice but never read here
  // until slice C: a cohort file may only be taken by a workspace that
  // actually holds the education capability.
  educationWorkspace = false,
  learnerContextLine = null,
  starters = null,
  personHasProfileData = null,
  contextFallback = null,
  workspaceContextLine = null,
  pins = null,
  actingIdentity = "person",
}: {
  /**
   * WHO the person acts as in the ACTIVE workspace — resolved on the server
   * from the workspace and the person's relationship to it (owner program
   * 2026-09-23, d3), the same resolution the chip and this conversation's
   * `key` come from. It replaced `baseIdentityForRole(auth.activeRole)`: the
   * stored role could say "company" inside someone else's company where the
   * person is an employee, and the chat then spoke as its employer. Absent
   * (design preview) = the person.
   */
  actingIdentity?: BaseIdentity;
  labels: ChatLabels;
  workLogLabels: WorkLogLabels;
  locale: string;
  bookingOffers?: BookingOffer[];
  bookingLabels?: BookingActionLabels | null;
  script?: ChatMessage[];
  /** Force the phone layout — used by the mobile design preview frame. */
  mobile?: boolean;
  /** "Mano erdvė" (S2) — the server-resolved personal-space model plus its
   *  label bag, as a PROMISE the page starts but never awaits (#1011): the
   *  slow worker-readiness reads behind it must not hold the whole
   *  conversation surface out of the shell flush. It resolves inside an
   *  invisible Suspense boundary below (SpineStream pattern). `null`
   *  (the design preview) renders nothing at all; a resolved `hidden`
   *  model renders nothing either — exactly as before. */
  personalIntroPayload?: Promise<PersonalIntroPayload> | null;
  /** ŠIANDIEN — the worker's opening context (owner decision 0017): a
   *  server-rendered block the page composes for a worker in their personal
   *  space. It takes the SAME intro slot the S2 block uses (above the
   *  greeting, above the composer, gone after the first real turn), so the
   *  home stays ONE conversation for every identity. When present it wins
   *  over the S2 payload — the page hands only one of the two. */
  openingContext?: ReactNode;
  /** Role-aware action cards for homes whose own opening does not include them. */
  openingNavigation?: ReactNode;
  /** The opening context is a full working home that uses the desktop width
   *  (the worker's four regions) rather than a chat-width block. */
  openingContextWide?: boolean;
  /** One line explaining why this home is the screen the person got, when a
   *  role gate sent them here. Server-resolved and already localized, so the
   *  internal `needs_<role>_role` token never crosses into the client bundle.
   *  `null` on every ordinary visit — which is almost all of them. */
  accessNotice?: ReactNode;
  /** Localized country names, resolved server-side. The demand prefill needs a
   *  WORD for the location field — the ISO code is an internal value (§23). */
  countryLabels?: Record<string, string>;
  /** M10 — SERVER-resolved: the active organization holds the education
   *  capability and not the employer one (`isEducationFirstWorkspace` over the
   *  canonical `organization_roles` read). Since 2026-09-04 the starters are
   *  derived on the server from the same reading (`starters` below); the flag
   *  stays on the contract for the page and the design preview. */
  educationWorkspace?: boolean;
  /** Real recruiter pilot (2026-09-04) — SERVER-resolved: the active
   *  organization's company is a staffing agency (`company_type`). Decides
   *  the agency starters, the agency fallback and which sentence handlers
   *  may open the agency bridge; still the company identity, never a third
   *  base identity (an agency is a company TYPE). */
  agencyWorkspace?: boolean;
  /** M10 — SERVER-resolved sentence for a person with an ACTIVE learner link
   *  (`engagement_contexts` relationship `student`), already localized with
   *  the institution's real name. `null` = no link or the read degraded —
   *  nothing is rendered, never a fabricated learning context. */
  learnerContextLine?: string | null;
  /** STARTERS ARE SUGGESTIONS (owner contract 2026-09-04 §6) — SERVER-derived
   *  from the workspace's held capabilities + the facts that decide each
   *  track's next real step (`lib/conversation/starters.ts`). At most three,
   *  a MIX across capabilities, never one role's fixed menu. `null` (design
   *  preview / script) falls back to the identity default. Labels resolve
   *  from the ONE chat label bag; ids are the existing `handleChip`
   *  vocabulary. */
  starters?: readonly StarterChipSpec[] | null;
  /**
   * KNOWN-STATE-FIRST (owner P0 §3, 2026-09-06): does the product already
   * hold something real about this person — skills, work history or journal
   * entries? Read on the server in the SAME batch as the starters.
   *
   * `null` is UNKNOWN and must stay distinguishable from `false`. When the
   * person says "tu jau turi mano duomenis" the answer depends on this: with
   * `true` we say we will use it, with `false` we say honestly that there is
   * nothing to use yet, and with `null` we claim neither (§10 — never assert
   * we hold data that canonical state has not proven).
   */
  personHasProfileData?: boolean | null;
  /** The not-understood answer, composed on the server from the same
   *  capability tracks ("I can help with needs, candidates, projects,
   *  clients…"). `null` = the identity's plain fallback. */
  contextFallback?: string | null;
  /** The "on whose behalf" line for a company workspace, with the real
   *  organization name and its capabilities — the active context stated in
   *  the column the person reads (CHAT_FIRST_DASHBOARD CF-4), never only in
   *  the header chip. `null` = nothing rendered. */
  workspaceContextLine?: string | null;
  /** MY SPACE (owner contract 2026-09-04 §4C) — the person's own pinned
   *  references for THIS workspace, read on the server under RLS. `null` =
   *  the store is unavailable (migration unapplied / read failed): no row,
   *  no ask — never an invented empty desktop. */
  pins?: readonly WorkspacePin[] | null;
}) {
  const auth0 = useAuthOptional();
  const router = useRouter();
  /** The acting identity decides which WORK the greeting offers (rebuild W4):
   *  an employer gets employer starters, a worker gets worker starters — same
   *  window, same dispatcher, no second entry point. It FOLLOWS the active
   *  workspace (server-resolved, see `actingIdentity`), and the page keys this
   *  component on both, so a switch mounts a fresh conversation for it. */
  const identity: BaseIdentity = actingIdentity;

  /**
   * §2 — THE PERSON IS ONE. `identity` above is the ACTIVE workspace, not who
   * the person is: production has five profiles that hold the company role
   * while sitting in `worker`, exactly as many as are currently in `company`.
   * Half the employer-capable people on the platform were therefore telling a
   * chat that plays dumb about hiring.
   *
   * `roles` is the HELD catalogue (`profile_roles`, is_active) — the same set
   * `requireRoleOrRedirect` checks — so holding `company` means the company
   * hub will genuinely open. No role is switched on their behalf: the chip is
   * the confirmation, and a person without the role still gets the honest
   * fallback because for them the surface really is closed.
   */
  const canActAsEmployer = Boolean(auth0?.roles?.includes("company"));

  /**
   * The greeting row: signal-derived suggestions from the server (a mix across
   * the capabilities the workspace holds — see `lib/conversation/starters.ts`),
   * or the identity default when the page did not resolve any (design
   * preview). OWNER RULING 2026-07-29 (§D): at most THREE meaningful starts;
   * everything else is contextual. OWNER CONTRACT 2026-09-04 (§5–§6): the row
   * suggests, it never bounds — the router understands every sentence
   * regardless of which chips are shown, and being an agency or a school
   * never erases what else the company does.
   */
  const starterChips: ChoiceChip[] = useMemo(
    () =>
      (starters ?? personStarters({ learnerLinked: false }))
        .slice(0, STARTER_CAP)
        .map((s) => ({ id: s.id, label: labels[s.labelKey] })),
    [labels, starters],
  );

  /**
   * THE NOT-UNDERSTOOD ANSWER FOLLOWS THE WORKSPACE (real recruiter pilot,
   * 2026-09-04). The first real recruiter, in the agency workspace, typed a
   * valid agency sentence and read "I can help with your CV, profile and job
   * offers" above employer chips — worker copy for a company context. A
   * fallback is the product's description of itself; it must describe the
   * capabilities of the context the person is standing in, never another
   * actor's — and ALL of them (owner contract 2026-09-04 §5): the server
   * composes the sentence from the capability tracks the workspace holds, so
   * an agency that also employs hears both. The plain company / worker copy
   * stands only when nothing was resolved.
   */
  const fallbackText =
    contextFallback ??
    (identity === "company" ? labels.fallbackCompany : labels.fallback);
  /** Coarse role for the chat-execution funnel — the EXISTING telemetry
   *  vocabulary; agency = the company identity in an agency workspace. */
  const roleContextNow: "worker" | "company" | "agency" =
    identity === "company" ? (agencyWorkspace ? "agency" : "company") : "worker";

  /**
   * The greeting says the user's name when the product already knows it.
   *
   * "Hi. How can I help you today?" is a search box pretending to be a
   * conversation — it proves the system knows nothing about you. The name is
   * ALREADY in the client auth context (the header renders initials from it),
   * so this costs no new query, no new API and no page-load work; it is the
   * same fact, used once more. No name → the neutral greeting, never an
   * invented one.
   */
  const t = useTranslations("conversation.chat");
  const tWorkCard = useTranslations("auth.dashboard.workCard");
  const tOfferTerms = useTranslations("teamDemandOffer.terms");
  const tSummary = useTranslations("conversation.summary");
  /** V9 value-intent: slug → localized work-type label for honest readbacks
   *  and demand-form prefill (the ONE taxonomy label map, not a new list). */
  const workTypeLabels = useMemo(() => buildWorkTypeLabelMap(locale), [locale]);
  /** The ONE profession catalogue (49 rows, `professions.json`) — the role
   *  label offered when a sentence names a profession outside the closed
   *  work-type set ("reikia 2 mechanikų" → "Automechanikas"). */
  const tProfessions = useTranslations("professions");
  /** AI-workspace copy (W4) — explanations, workflow answers, chip labels. */
  const tAi = useTranslations("workspace.ai");
  const tRelationships = useTranslations("relationshipTypes");
  const tInvitePage = useTranslations("network.invitePage");
  const tMarket = useTranslations("marketplace");
  const tListings = useTranslations("marketplaceListings");
  const tRecheck = useTranslations("candidatePipeline.recheck");
  /** The leave request the conversation prepares from a sentence. */
  const tLeave = useTranslations("conversation.leave");
  /** The capability doors reuse the names their own pages already give:
   *  absence kinds and states, offer states, project states, and the action
   *  forms' refusals (permission, not enabled, plan limit). */
  const tAbsences = useTranslations("absences");
  const tOfferStatus = useTranslations("teamDemandOffer.status");
  const tResults = useTranslations("conversation.results");
  const tFormsUi = useTranslations("conversation.forms.ui");
  const tPlanCaps = useTranslations("planCaps");
  /** The map's own names for its layers and times: the answer names what was opened with them. */
  const tWorld = useTranslations("marketMap.world");
  /** The AI's hand on World State, published by the bridge inside the provider. */
  const worldRef = useRef<AiWorldStateHandle | null>(null);
  const auth = useAuthOptional();
  const firstName = useMemo(() => {
    const full = auth?.profile?.full_name?.trim();
    if (!full) return null;
    const first = full.split(/\s+/)[0];
    // Guard against a pasted paragraph or an email fragment in the name field.
    return first && first.length <= 24 ? first : null;
  }, [auth?.profile?.full_name]);

  const greetingText = firstName
    ? t("greetingNamed", { name: firstName })
    : labels.greeting;

  const initial: ThreadItem[] = useMemo(() => {
    if (script) return script.map((message) => ({ id: message.id, message }));
    const opening: ThreadItem[] = [
      {
        id: nid(),
        message: {
          id: nid(),
          role: "assistant",
          // The opening turn is the screen's page title, not a chat bubble.
          kind: "greeting",
          text: greetingText,
          assistantName: labels.assistantName,
          chips: starterChips,
        } as ChatMessage,
      },
    ];
    // M10 — a linked learner's opening acknowledges their REAL learning
    // context (server-resolved, real institution name — never invented). A
    // plain assistant turn under the greeting, carrying the same starters:
    // chip rows render only on the newest message, so the row simply moves
    // down one turn — same mechanics as the opening brief.
    if (learnerContextLine && identity === "person") {
      opening.push({
        id: nid(),
        message: {
          id: nid(),
          role: "assistant",
          kind: "text",
          text: learnerContextLine,
          chips: starterChips,
        } as ChatMessage,
      });
    }
    // ACTIVE CONTEXT = "on whose behalf am I acting?" (owner contract
    // 2026-09-04 §5; CF-4). EVERY organization workspace opens by naming it —
    // the chip's own label and the person's relationship to it, plus what the
    // product can do there for a company workspace — stated in the column the
    // person reads, with the same starter row moved under it. The server
    // composes the line only for an organization workspace, so it is shown for
    // whichever identity the person acts as there (an employee included).
    if (workspaceContextLine) {
      opening.push({
        id: nid(),
        message: {
          id: nid(),
          role: "assistant",
          kind: "text",
          text: workspaceContextLine,
          chips: starterChips,
        } as ChatMessage,
      });
    }
    return opening;
  }, [script, greetingText, labels.assistantName, starterChips, learnerContextLine, workspaceContextLine, identity]);

  /**
   * The workspace labels a person actually reads, from the chip's own builder
   * (`workspaceDisplayLabels`). Every chip the chat offers to switch context
   * uses them: a bare `w.name` rendered an EMPTY chip for an organization
   * with no stored name, and a different text than the chip for two that
   * collide.
   */
  const workspaceLabelById = useMemo(
    () =>
      workspaceDisplayLabels(auth0?.workspaces ?? [], {
        personal: t("workspacePersonal"),
        unnamedOrganization: {
          company: t("workspaceUnnamedCompany"),
          agency: t("workspaceUnnamedAgency"),
          team: t("workspaceUnnamedTeam"),
          other: t("workspaceUnnamed"),
        },
      }),
    [auth0?.workspaces, t],
  );
  const workspaceLabelOf = useCallback(
    (w: WorkspaceInfo) => workspaceLabelById.get(w.id) ?? w.name,
    [workspaceLabelById],
  );

  const [items, setItems] = useState<ThreadItem[]>(initial);
  const [typing, setTyping] = useState(false);
  /** QA Q-4: a `?say=` sentence that did NOT arrive through our own door is
   *  handed to the composer for the person to send — see `referrerIsOurOwnDoor`. */
  const [sayPrefill, setSayPrefill] = useState("");
  // VOICE DOOR (owner U-26): a second way to INPUT the same typed turn. The
  // origin only changes two guards (lib/conversation/voice-turn-policy.ts);
  // routing, authority and confirmation are the typed path's, unchanged.
  const turnOriginRef = useRef<TurnOrigin>("typed");
  const voiceProvenanceRef = useRef<{ language: string; disclosureVersion: string } | null>(null);
  const [voiceService, setVoiceService] = useState<boolean | null>(null);
  const voiceSources = useDictationSources();
  const voiceAvailable = voiceSources?.local === true || voiceService === true ||
    (voiceService === false && voiceSources?.browser === true);
  useEffect(() => {
    let alive = true;
    isVoiceTranscriptionConfigured()
      .then((ok) => {
        if (alive) setVoiceService(ok);
      })
      .catch(() => {
        /* An unknown service cannot offer upload; on-device recognition remains available. */
      });
    return () => {
      alive = false;
    };
  }, []);

  /**
   * Transcript persistence (owner-gated schema). While the RED migration is
   * unapplied `loadAssistantThread` reports unavailable and this surface stays
   * session-only — no fake "saved" claims. Once applied: the last turns are
   * restored above the greeting on mount, and every text turn is appended
   * through the hash-chaining RPC. Fire-and-forget: a failed append never
   * blocks the visible conversation and never fabricates a success.
   */
  // ONE ordered chain for every transcript write (production walk 2026-10-12):
  // turns typed before the thread finished loading used to be dropped, and a
  // question and its answer appended concurrently before the first
  // conversation existed could open TWO threads. The chain starts with the
  // load, so early turns wait for it, and each append waits for the previous
  // one, so the first append creates the thread and the rest reuse it.
  const voiceOwnerId = auth?.user?.id;
  const displayedWorkspaceId = auth?.activeWorkspaceId;
  const displayedThread = useMemo(() =>
    voiceOwnerId && displayedWorkspaceId
      ? { profileId: voiceOwnerId, workspaceId: displayedWorkspaceId }
      : undefined, [voiceOwnerId, displayedWorkspaceId]);
  const transcriptRef = useRef<{ conversationId: string | null; enabled: boolean; chain: Promise<void> }>({
    conversationId: null,
    enabled: false,
    chain: Promise.resolve(),
  });
  // The router compiles its patterns on first use; build them in idle slices
  // once the conversation is on screen so the first sentence finds them ready.
  useEffect(() => prewarmIntentRouter(), []);
  useEffect(() => {
    if (script) return; // design preview: never touches real persistence
    let cancelled = false;
    const loading = loadAssistantThread(40, displayedThread);
    // The load only supplies a conversation-id HINT now; appends no longer
    // wait for it (the server resolves the thread itself — see persistTurn).
    loading.then(
      (res) => {
        if (cancelled || !res.available) return;
        if (transcriptRef.current.conversationId === null) {
          transcriptRef.current.conversationId = res.conversationId;
        }
        transcriptRef.current.enabled = true;
      },
      () => undefined,
    );
    loading
      .then((res) => {
        if (cancelled || !res.available) return;
        if (res.messages.length > 0) {
          // ChatGPT-style history model: earlier turns arrive as ONE collapsed
          // block above the active conversation — never an unbounded dump.
          // The block pages backwards in chunks on demand (see HistoryBlock).
          const restored = res.messages;
          setItems((prev) => [
            {
              id: nid(),
              history: true,
              embed: (
                <HistoryBlock
                  messages={restored}
                  labels={{
                    title: t("historyTitle"),
                    countLabel: t("historyCount", { count: restored.length }),
                    show: t("historyShow"),
                    showMore: t("historyMore"),
                    speakerAssistant: labels.assistantName,
                    speakerYou: labels.speakerYou,
                  }}
                />
              ),
            },
            ...prev,
          ]);
        }
      })
      .catch(() => {
        /* unavailable — honest session-only mode */
      });
    return () => {
      cancelled = true;
    };
    // labels/t are stable per locale; run once per surface mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [script, displayedThread]);

  const persistTurn = useCallback(
    (role: "user" | "assistant", text: string) => {
      if (script || !text.trim()) return;
      const tr = transcriptRef.current;
      // P0 2026-10-14: the append used to be a server action, and Next.js runs
      // a page's server actions one at a time — it queued behind every other
      // action the chat fires, so a message sent just before the person
      // closed or left the page was never written. A keepalive fetch to the
      // transcript route runs beside that queue and is finished by the
      // browser even after unload. The chain still orders the appends, so a
      // question is always written before its answer.
      tr.chain = tr.chain
        .then(async () => {
          const saved = await postTranscriptTurn({ conversationId: tr.conversationId, role, text, language: locale, expected: displayedThread });
          if (saved) tr.conversationId = saved;
        })
        .catch(() => {
          /* degraded — nothing claimed */
        });
    },
    [locale, script, displayedThread],
  );

  const pushMessage = useCallback((message: ChatMessage) => {
    setItems((prev) => [...prev, { id: message.id, message }]);
  }, []);
  const pushEmbed = useCallback((embed: ReactNode) => {
    setItems((prev) => [...prev, { id: nid(), embed }]);
  }, []);
  /** The moment the thread last asked a QUESTION (a message with chips). On a
   *  phone the bottom sheet yields to it when it is still showing the same
   *  thing — prod walk 2026-09-04: "Kas turėtų jame dirbti?" and its chips
   *  sat under the open project sheet and could not be tapped. */
  const [chipsPostedAt, setChipsPostedAt] = useState<number | null>(null);
  const [planChoice, setPlanChoice] = useState<ChoiceChip | null>(null);
  const planRef = useRef<ReturnType<typeof createPlanContinuation> | null>(null);
  if (!planRef.current) {
    planRef.current = createPlanContinuation((choice) => {
      setPlanChoice(choice);
      if (choice) setChipsPostedAt(Date.now());
    });
  }
  const plan = planRef.current;
  /** The moment the OPENING BRIEF posted its chips. Kept apart from
   *  `chipsPostedAt`: the brief is not an answer about what the sheet shows,
   *  so it may close a sheet that opened on its own (a pending invitation) but
   *  never a result or selection the person asked for — sharing the stamp
   *  collapsed every `?result=` deep link on a phone (QA 2026-10-16). */
  const [briefChipsPostedAt, setBriefChipsPostedAt] = useState<number | null>(null);

  /**
   * THE ACTIVE CONVERSATION GOAL (owner P0 §1/§5, 2026-09-06).
   *
   * A ref, not state: every answer in this component reads it through stable
   * callbacks, and re-rendering the whole thread because a constraint was
   * remembered would be a regression of its own. It survives every action —
   * opening a form, a panel, the World — which is the §5 requirement that a
   * visual action must not destroy the goal a sentence set.
   */
  const goalRef = useRef<ConversationGoal | null>(null);
  /** The last sentence the router dispatched, with its intent (see `goalContinuation`). */
  const lastRoutedRef = useRef<{ intent: ConversationIntent; text: string } | null>(null);

  /**
   * THE GOAL SURVIVES A PAGE SWITCH (owner P1 2026-11-22). Leaving home for
   * the journal or the board unmounts this chat, and the goal lived only in
   * `goalRef`: "Užpildyk vakarykštį darbo žurnalą", a look at the journal,
   * back, "6 valandas" — and the six hours were filed today. The goal is kept
   * in this TAB's session storage when the chat unmounts and taken back by the
   * next chat of the SAME person in the SAME workspace within 30 minutes. It
   * is the short-term conversation state only (decision 0024): the person's
   * own words for the goal, never a fact, never sent anywhere; a different
   * person, workspace or a stale entry is dropped, never replayed.
   */
  const goalOwnerKey = `${auth0?.user?.id ?? ""}:${auth0?.activeWorkspaceId ?? ""}`;
  useLayoutEffect(() => () => { plan.reset(); }, [plan, goalOwnerKey]);
  useEffect(() => {
    if (!auth0?.user?.id) return;
    try {
      const raw = window.sessionStorage.getItem(GOAL_ACROSS_PAGES_KEY);
      if (raw) {
        window.sessionStorage.removeItem(GOAL_ACROSS_PAGES_KEY);
        const kept = JSON.parse(raw) as { owner?: unknown; at?: unknown; goal?: ConversationGoal | null };
        if (
          kept.owner === goalOwnerKey &&
          typeof kept.at === "number" &&
          Date.now() - kept.at < GOAL_ACROSS_PAGES_TTL_MS &&
          kept.goal &&
          goalRef.current === null
        ) {
          goalRef.current = kept.goal;
        }
      }
    } catch {
      /* storage unavailable or malformed: start without the goal */
    }
    const keep = () => {
      try {
        if (goalRef.current) {
          window.sessionStorage.setItem(
            GOAL_ACROSS_PAGES_KEY,
            JSON.stringify({ owner: goalOwnerKey, at: Date.now(), goal: goalRef.current }),
          );
        }
      } catch {
        /* storage unavailable: the goal is simply not kept */
      }
    };
    // The unmount cleanup only runs on an in-app navigation. When the
    // DOCUMENT goes — a link that loads a page, a reload, an address typed,
    // the phone discarding the tab — React never unmounts, so the goal was
    // lost on exactly those switches (signup-isolated PG, 2026-11-22: the
    // six hours were filed today). `pagehide` is the one event every browser
    // fires then; the same keep, same key, same owner check on the way back.
    // Back from the back/forward cache this chat still holds its goal, so the
    // kept copy is retired: a goal finished here must not be revived later.
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      try {
        window.sessionStorage.removeItem(GOAL_ACROSS_PAGES_KEY);
      } catch {
        /* storage unavailable: nothing was kept */
      }
    };
    window.addEventListener("pagehide", keep);
    window.addEventListener("pageshow", back);
    return () => {
      window.removeEventListener("pagehide", keep);
      window.removeEventListener("pageshow", back);
      keep();
    };
  }, [auth0?.user?.id, goalOwnerKey]);

  const assistant = useCallback(
    (text: string, chips?: ChoiceChip[]) => {
      // ANTI-LOOP, at the ONE place chips reach the thread (owner §6). An
      // action the person has already refused cannot be re-offered by ANY
      // answer — including the many written long before the goal existed.
      // This is deliberately not a CV-specific guard: the ledger is keyed on
      // the action id, so it covers every offer the product makes.
      const shown = withoutDeclined(goalRef.current, chips) as ChoiceChip[] | undefined;
      const id = nid();
      pushMessage({ id, role: "assistant", kind: "text", text, chips: shown });
      persistTurn("assistant", text);
      if (shown && shown.length > 0) {
        setChipsPostedAt(Date.now());
        // Remember what is on the table, so the next turn can tell whether
        // the person is refusing it.
        goalRef.current = noteOffered(goalRef.current, shown.map((c) => c.id));
      }
      // The id lets a caller that must keep ONE copy of a question (the
      // attach question) retire it later.
      return id;
    },
    [pushMessage, persistTurn],
  );
  /** True once the person has sent their first message — the opening brief
   *  (a slow read) must never land AFTER it and take the answer's chip row. */
  const userSpokeRef = useRef(false);
  const user = useCallback(
    (text: string) => {
      userSpokeRef.current = true;
      pushMessage({ id: nid(), role: "user", kind: "text", text });
      persistTurn("user", text);
    },
    [pushMessage, persistTurn],
  );

  const withTyping = useMemo(() => plan.typing(setTyping), [plan]);

  /**
   * THE WORKSPACE THIS CONVERSATION WAS OPENED FOR, sent with every write
   * (owner program 2026-09-23). The server re-resolves the organization at
   * execution time, so a screen opened for organization A could write into B
   * after a switch in another tab, on another device or through the MCP door.
   * The dispatcher compares this with the workspace IT resolves and answers
   * `stale_context` on a mismatch — a staleness check only: the server-resolved
   * workspace stays the authority, and this id grants nothing.
   */
  const expectedWorkspaceId = auth0?.activeWorkspaceId ?? undefined;
  /** A write refused as `stale_context` says so and offers the refresh that
   *  re-reads the context — never the action's generic failure line. Returns
   *  whether it handled the result.
   *
   *  Every confirmed write the conversation sends through the one dispatcher
   *  reads its result here first, so this is also where World State learns a
   *  confirmed write changed the world: the map and the Context Panel read it
   *  again. The conversation's own saves (a stated skill, a profession) say
   *  it where they answer ok. */
  const answeredStaleContext = useCallback(
    (res: { ok: boolean; code?: string }): boolean => {
      if (res.ok) worldRef.current?.recordChange();
      if (res.ok || res.code !== "stale_context") return false;
      setTyping(false);
      assistant(t("staleContext"), [{ id: "ctx:refresh", label: t("staleContextRefresh") }]);
      return true;
    },
    [assistant, t],
  );

  /** Contextual follow-up after the employer demand form.
   *
   *  W8 puts the JOURNEY'S OWN next step first: a need has just been described,
   *  so the thing the employer actually wants is who can do it. That used to be
   *  unreachable from here — the only follow-ups were the company hub (a route
   *  out of the workspace) and "describe another need" — so the chat's employer
   *  path dead-ended at the intake form it had just closed. */
  const companyFollowup = useCallback(() => {
    assistant(labels.companyDemandNext, [
      { id: "candidates", label: labels.chipCandidates },
      { id: "link:/dashboard/company", label: labels.chipCompanyHub },
      { id: "f:company.create-demand", label: labels.chipNeedWorkers },
    ]);
  }, [
    assistant,
    labels.companyDemandNext,
    labels.chipCandidates,
    labels.chipCompanyHub,
    labels.chipNeedWorkers,
  ]);

  /**
   * NOT UNDERSTOOD IS A QUESTION, NEVER THE GREETING ROW (owner program
   * 2026-09-23, P0 §10 / CASE 3, 4, 12).
   *
   * The owner asked an agency workspace to rename itself and was answered
   * with "Įkelti CV · Mano profilis · Ieškau darbo" — the GREETING's starter
   * row, attached to every sentence the product did not understand. Those
   * chips describe what a person might want on arrival; offered in reply to a
   * specific request they are unrelated doors, and they read as the product
   * pretending it understood.
   *
   * So a not-understood answer — the fallback, a model `clarification`, a
   * bare name that resolves to nothing, an unanswerable question — is ONE
   * concise question tied to what was said, plus at most ONE door: "Ką galiu
   * čia daryti?", which runs `startCapabilities` and is therefore derived
   * from the ACTIVE context at the moment it is tapped, not from the identity
   * the page was rendered with. The greeting keeps its starter row.
   */
  const clarifyDoor: ChoiceChip[] = useMemo(
    () => [{ id: "capabilities", label: t("chipWhatCanIDo") }],
    [t],
  );
  const askToClarify = useCallback(
    (line: string) => assistant(line, clarifyDoor),
    [assistant, clarifyDoor],
  );

  /**
   * NEVER THE GENERIC MENU (owner order 2026-11-24, decision 0034 rule 3).
   * An organization action asked where no workspace can do it is said as
   * such, with the ONE door that makes it possible; a personal read asked in
   * an organization offers the switch. The greeting's starter row is not an
   * answer to a request.
   */
  const answerNeedsOrganization = useCallback(
    () =>
      assistant(t("needsOrganization"), [
        { id: "link:/dashboard/start/company", label: labels.chipCreateOrganization },
      ]),
    [assistant, labels.chipCreateOrganization, t],
  );
  const answerPersonalOnly = useCallback(() => {
    const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
    assistant(
      t("personalOnlyInCompany"),
      personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
    );
  }, [assistant, auth?.workspaces, t]);

  /**
   * "Which state?" with the three states as the answer (Codex P2 on #3783):
   * the question alone could not be answered — the next sentence lost the
   * task or stage it was about. Each chip re-runs the SAME handler on the
   * SAME sentence with the state picked; nothing is written by the question.
   */
  const pendingStatusRef = useRef<{ kind: "task" | "stage"; sentence: string } | null>(null);
  const askStatus = useCallback(
    (kind: "task" | "stage", sentence: string) => {
      pendingStatusRef.current = { kind, sentence };
      assistant(t(kind === "task" ? "taskStatusAsk" : "stageStatusAsk"), [
        { id: "pstatus:in_progress", label: t("chipStatusStarted") },
        { id: "pstatus:done", label: t("chipStatusDone") },
        { id: "pstatus:blocked", label: t("chipStatusBlocked") },
      ]);
    },
    [assistant, t],
  );

  const openForm = useCallback(
    (
      // A registered action id, or a spec BUILT for this turn (the agency
      // candidate offer lists the roster the adapter just read — same
      // InlineActionForm, same dispatcher, same confirmation).
      actionOrSpec: string | WorkerFormSpec,
      onCloseOverride?: () => void,
      continueLabel?: string,
      initialValues?: Record<string, string | boolean>,
      onDone?: (res: { ok: true; data?: Record<string, unknown> }) => void,
    ) => {
      // ONE form renderer, BOTH sides (rebuild W4): worker specs and company
      // specs share InlineActionForm + the canonical dispatcher.
      const spec =
        typeof actionOrSpec === "string"
          ? (getWorkerForm(actionOrSpec) ?? getCompanyForm(actionOrSpec))
          : actionOrSpec;
      if (spec) {
        const actionId = spec.actionId;
        const isEmployer =
          actionId.startsWith("company.") || actionId.startsWith("agency.");
        // The chat's demand intake rendered (activation audit 2026-10-26 §2):
        // the same `demand_form_viewed` the Needs door's intake sends, with
        // the chat as its surface — whichever chip or sentence opened it.
        if (actionId === "company.create-demand") {
          trackFunnel(FUNNEL_EVENTS.demandFormViewed, {
            surface: "chat",
            role_context: "company",
          });
        }
        const render = plan.bindRead((values?: Record<string, string | boolean>) => pushEmbed(
          <InlineActionForm
            spec={spec}
            locale={locale}
            // V9 value-intent: what the person already SAID pre-fills the
            // fields — visible, editable, still reviewed before any write.
            initialValues={values}
            onDone={onDone}
            // Closing a form shows the contextual next step, never a generic
            // menu: worker forms re-read the REAL profile state; the employer
            // demand form offers the real demand follow-ups. A caller with a
            // flow of its own (the search dialog, P0.5) hands in the next
            // step explicitly.
            onClose={
              onCloseOverride ??
              (isEmployer
                ? companyFollowup
                : () => startProfileSummaryRef.current("profile"))
            }
            // Beta audit W-J1: when the caller's next step is a real action
            // (not "add another row"), the button says so.
            continueLabel={continueLabel}
          />,
        ));
        // W6: the work card ALWAYS opens showing what it already holds —
        // whichever chip or sentence opened it — read through the ONE
        // canonical worker snapshot; what the caller stated (a parsed date,
        // `?preferredCountries=…`) is laid OVER the current values. Its
        // country list is saved whole, so an empty box would have let one
        // new entry replace the rest (measured, #1579). A failed read opens
        // the form blank: a blank field is "keep", so nothing is lost.
        if (actionId === "worker.save-work-card") {
          loadWorkCardPrefillForChat()
            .then((r) => render({ ...(r.kind === "prefill" ? r.values : {}), ...(initialValues ?? {}) }))
            .catch(() => render(initialValues));
          return;
        }
        render(initialValues);
      }
    },
    [plan, locale, pushEmbed, companyFollowup],
  );
  /** Late-bound ref so openForm (declared earlier) can call the summary
   *  (declared later) without a dependency cycle. */
  const startProfileSummaryRef = useRef<
    (v: ProfileSummaryVariant, opts?: { quiet?: boolean }) => void
  >(() => {});

  /** Contextual follow-ups after a search: change the criteria or review the
   *  profile — the actions that actually alter the NEXT search result. */
  const searchChips: ChoiceChip[] = useMemo(
    () => [
      { id: "f:worker.save-preferences", label: labels.chipPrefs },
      { id: "profile", label: labels.chipProfile },
    ],
    [labels.chipPrefs, labels.chipProfile],
  );

  /**
   * THE AI WORKSPACE (W4). A stated goal runs a real workflow: the canonical
   * read happens server-side, the answer arrives with its explanation, and an
   * "open this" outcome writes World State instead of navigating.
   *
   * Every result renders through the EXISTING message + chip mechanisms — the
   * assistant grew new abilities, not a new UI.
   */
  const runWorkflow = useCallback(
    (workflow: () => Promise<WorkflowResult>) => {
      setTyping(true);
      workflow()
        .then(plan.bindRead((res) => {
          setTyping(false);
          // The WHY is part of the answer, never a footnote the caller may
          // forget: the contract makes it required and this renders it.
          const why = res.explanation.why;
          const unsupported = res.explanation.unsupported ?? [];
          const tail = [
            why,
            ...unsupported.map((d) => tAi("unsupportedDimension", { dimension: tAi(`dimension.${d}` as never) })),
          ].filter(Boolean);

          if (res.kind === "matches") {
            // The world the search actually ran in comes back from the server
            // and is carried on the goal, so the NEXT turn narrows further
            // instead of starting over (owner §4, constraint accumulation).
            if (res.worldState && goalRef.current) {
              goalRef.current = { ...goalRef.current, filters: res.worldState };
            }
            const applied = res.appliedFilters
              .map((f) => `${f.label}: ${f.matchedText}`)
              .join(" · ");
            if (applied) assistant(applied);
            if (res.result.kind === "matches") {
              // Same rule as the chip path: the AI EXPLAINS, the panel SHOWS.
              // This branch used to push a second copy of the thread's job
              // cards, which is how one answer ended up with two renderers.
              assistant([res.result.intro, ...tail].filter(Boolean).join("\n"));
              openResultRef.current("opportunities");
            } else {
              assistant([res.result.message, ...tail].join("\n"), searchChips);
            }
            return;
          }

          if (res.kind === "open-entity") {
            // The AI changes World State. It does not change the page.
            worldRef.current?.openEntity(res.ref);
            assistant([res.text, ...tail].join("\n"));
            return;
          }

          assistant(
            [res.text, ...tail].join("\n"),
            res.kind === "answer" && res.chips
              ? res.chips.map((c) => ({ id: c.id, label: c.label }))
              : undefined,
          );
        }))
        .catch(plan.bindRead(() => {
          setTyping(false);
          assistant(t("readFailed"));
        }));
    },
    [assistant, plan, searchChips, tAi, t],
  );

  /**
   * Late-bound so the find-work flow (declared here) can open a result whose
   * hook lives further down, next to the URL state it writes. Same pattern as
   * `startProfileSummaryRef` — a ref, not a second copy of the hook.
   */
  const openResultRef = useRef<(kind: ResultKind) => void>(() => {});
  /** Opens the Player Card result in a mode (bound with `openResultRef`). */
  const openPlayerCardRef = useRef<(mode: PlayerCardMode) => void>(() => {});
  /** The sentence the router just routed — read once by the card opener. */
  const routedTextRef = useRef<string | null>(null);
  /** Late-bound for the same reason as `openResultRef`: the chip handler is
   *  declared above `useResultParam()`, and the experience handoff needs the
   *  ONE writer that sets result + interaction in a single push. */
  const selectInteractionRef = useRef<(token: string) => void>(() => {});
  /** W8 — same pattern for the employer handoff: one writer that sets result +
   *  demand in a single push, so the panel never opens at the wrong depth. */
  const selectDemandRef = useRef<(requestId: string) => void>(() => {});
  /** W11 — the project handoff: one writer that sets result + project in a
   *  single push, for the same reason. */
  const selectProjectRef = useRef<(projectId: string) => void>(() => {});

  /** The REAL search request (employer/opportunity read) — its own typing
   *  lifecycle (async). Reached only once the criteria dialog is satisfied. */
  const doFindWork = useCallback(() => {
    setTyping(true);
    findWorkForChat()
      .then((res) => {
        setTyping(false);
        if (res.kind === "matches") {
          // THE ANSWER OPENS THE PANEL. The thread used to draw its own job
          // cards here — a second renderer and a second place to act on the
          // same rows. The chat now EXPLAINS the answer in one sentence and
          // opens the one surface that shows it, which is also the surface
          // that reports what it actually rendered.
          assistant(res.intro);
          openResultRef.current("opportunities");
        } else {
          // Empty/blocked: the useful next steps are the ones that change the
          // outcome — criteria and profile — not the four-item menu.
          assistant(res.message, searchChips);
        }
      })
      .catch(() => {
        setTyping(false);
        assistant(t("readFailed"));
      });
  }, [assistant, searchChips, t]);

  /**
   * "Ieškau darbo" starts a DIALOGUE, not a verdict (owner audit P0.5). The
   * old flow searched immediately and greeted the person with "nothing found"
   * before they had said a single criterion. Now: read the REAL persisted
   * criteria first; if the important ones are missing, say what is already
   * known, ask for the rest with the canonical work-card form (location,
   * availability, salary), and only run the search once the person answers.
   * A person whose criteria are already complete goes straight to results.
   */
  const startFindWork = useCallback(() => {
    setTyping(true);
    loadCriteriaSummaryForChat()
      .then((res) => {
        if (
          res.kind === "criteria" &&
          (res.lines.length === 0 || res.missing.length > 0)
        ) {
          setTyping(false);
          const known = res.lines.map((l) => `${l.label}: ${l.value}`);
          const missingBlock =
            res.missingIntro && res.missing.length > 0
              ? [res.missingIntro, ...res.missing.map((m) => `— ${m}`)]
              : [];
          assistant(
            [labels.searchAskCriteria, ...known, ...missingBlock].join("\n"),
          );
          // The dialog's answer form; when it closes, the search actually runs.
          // Beta audit W-J1: that continuation was real but hid behind a button
          // labelled "Add another", so the sentence above ("fill this in and
          // I'll search right away") ended at a dead card and the search never
          // ran. The button now carries the name of what it does.
          openForm("worker.save-work-card", doFindWork, labels.userFindWork);
          return;
        }
        // Criteria complete (or the read degraded) → the real search now.
        doFindWork();
      })
      .catch(() => doFindWork());
  }, [assistant, labels.searchAskCriteria, labels.userFindWork, openForm, doFindWork]);

  const profileChips: ChoiceChip[] = useMemo(
    () => [
      { id: "f:worker.add-language", label: labels.chipLang },
      { id: "f:worker.add-work-history", label: labels.chipExp },
      { id: "f:worker.add-education", label: labels.chipEdu },
      { id: "f:worker.save-work-card", label: labels.chipCard },
      { id: "f:worker.save-preferences", label: labels.chipPrefs },
    ],
    [labels.chipLang, labels.chipExp, labels.chipEdu, labels.chipCard, labels.chipPrefs],
  );

  /**
   * "Show my profile" / "what's left?" / "where did I stop?" — one REAL
   * server-derived answer, three openings. Because the facts are re-read every
   * turn, the same answer is correct after a reload and after a fresh login:
   * the chat's continuity is the user's persisted state, not a remembered
   * script. The follow-up chips are the existing profile actions, so what is
   * missing is one tap from being fixed.
   */
  const startProfileSummary = useCallback(
    (variant: ProfileSummaryVariant, opts?: { quiet?: boolean }) => {
      setTyping(true);
      loadProfileSummaryForChat(variant)
        .then(plan.bindRead((res) => {
          setTyping(false);
          if (res.kind === "summary") {
            // The recommended chip is the one that closes the FIRST gap the
            // server reported — its ordering, its data. No match (about /
            // skills have no chip here) means no recommendation at all.
            const recommendedId = res.missingKeys
              .map((step) => CHIP_FOR_STEP[step])
              .find((id): id is string => Boolean(id));
            pushMessage({
              id: nid(),
              role: "assistant",
              kind: "profile-summary",
              intro: res.intro,
              done: res.done,
              missing: res.missing,
              // Counts and copy come from the server; the card renders them.
              stepsDone: res.stepsDone,
              stepsTotal: res.stepsTotal,
              progressLabel: tSummary("progress", {
                done: res.stepsDone,
                total: res.stepsTotal,
              }),
              progressAriaLabel: tSummary("progressAria", {
                done: res.stepsDone,
                total: res.stepsTotal,
              }),
              doneWord: tSummary("doneWord"),
              missingWord: tSummary("missingWord"),
              lastActivity: res.lastActivity,
              // Owner cap (§D): at most THREE follow-ups, the recommended
              // one first — never the full five-action catalogue. No client
              // sorting: the server's own ordering picked `recommendedId`,
              // and this only moves that one chip to the front.
              chips:
                res.missing.length > 0
                  ? [
                      ...profileChips
                        .filter((c) => c.id === recommendedId)
                        .map((c) => ({ ...c, recommended: true })),
                      ...profileChips.filter((c) => c.id !== recommendedId),
                    ].slice(0, 3)
                  : starterChips,
            });
          } else if (!opts?.quiet) {
            assistant(res.message, starterChips);
          }
        }))
        .catch(plan.bindRead(() => {
          setTyping(false);
          if (!opts?.quiet) assistant(t("readFailed"));
        }));
    },
    [plan, pushMessage, assistant, starterChips, profileChips, tSummary, t],
  );
  startProfileSummaryRef.current = startProfileSummary;

  /**
   * "Ką man daryti toliau?" asked while ACTING FOR AN ORGANISATION. The
   * profile summary is the PERSON's ladder (profession, availability, card);
   * on production (2026-09-06) the company workspace answered exactly that —
   * "Profesija · Prieinamumas · Darbo kortelė" — to a manager who had asked
   * about the company. The company's next step is the manager's own ladder
   * the opening already composes (`loadEmployerOpeningBrief`: reviews,
   * absences, unread, needs); nothing to report → the company hub door.
   * Same reads, same honesty, no second brief.
   */
  const startCompanyNextStep = useCallback(() => {
    setTyping(true);
    const hub = () =>
      assistant(labels.adminRouteHint, [
        { id: "link:/dashboard/company", label: labels.chipCompanyHub },
      ]);
    loadEmployerOpeningBrief()
      .then(plan.bindRead((brief) => {
        setTyping(false);
        if (brief.kind === "brief") assistant(brief.lines.join("\n"), brief.chips);
        else hub();
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        hub();
      }));
  }, [plan, assistant, labels.adminRouteHint, labels.chipCompanyHub]);

  /**
   * State-aware opening (owner ruling 2026-07-29, W2): the first paint must
   * not be an empty greeting when the product already KNOWS this user
   * (doctrine §18). One server action composes the OPENING BRIEF from the
   * canonical reads — new matching opportunities, calendar conflicts, work
   * done but not logged, the first missing profile step — as at most three
   * short lines with at most three contextual chips. Nothing relevant →
   * `none`, and the greeting alone stands with its small starter row.
   * Signed-out visitors and the design preview keep the plain greeting.
   */
  const openedWithStateRef = useRef(false);
  const todayOnScreen = Boolean(openingContext);
  useEffect(() => {
    if (script || openedWithStateRef.current) return;
    if (!auth?.profile) return; // signed-out: nothing real to show
    // V8 GAP 1: the employer no longer opens to silence. Each identity gets
    // its OWN brief over its OWN reads — the worker ladder for a person, the
    // manager's morning ladder (reviews, absence decisions, absent-today,
    // unread) for an organization. Same caps, same honesty: a failed read
    // contributes nothing and `none` leaves the greeting standing alone.
    openedWithStateRef.current = true;
    // ŠIANDIEN owns the attention it already renders (owner §20): with it on
    // screen, the brief leaves out the rungs ŠIANDIEN states and keeps the
    // ones only the brief carries (lib/today/today-route.ts).
    const briefOptions = todayOnScreen ? { omit: TODAY_COVERED_BRIEF_RUNGS } : undefined;
    (identity === "person" ? loadOpeningBrief(briefOptions) : loadEmployerOpeningBrief())
      .then((brief) => {
        if (brief.kind !== "brief") return; // honest: nothing to report
        // The brief is a slow read. On production (2026-09-06) it landed
        // AFTER the person's first sentence and took the answer's chip row —
        // the worker who asked "kas man trūksta?" saw the brief's chips, not
        // the answer's. Once the person has spoken, their question owns the
        // thread; the brief's items keep surfacing through Attention.
        if (userSpokeRef.current) return;
        pushMessage({
          id: nid(),
          role: "assistant",
          kind: "text",
          text: brief.lines.join("\n"),
          chips: brief.chips,
        });
        // The brief asks with chips like any assistant() turn, so the phone
        // sheet (auto-opened for a pending invitation) yields to it the same
        // way instead of staying over the home.
        if (brief.chips.length > 0) setBriefChipsPostedAt(Date.now());
      })
      .catch(() => {
        /* the greeting stands on its own — never a fabricated brief */
      });
  }, [script, auth?.profile, identity, pushMessage, todayOnScreen]);

  /**
   * "Kokie kriterijai pas mane nurodyti?" — a REAL readback of the worker's
   * persisted search criteria (the same canonical columns matching consumes).
   * Never a generic fallback: set criteria are listed, important unset ones
   * are named, and the follow-up chip is the existing preferences form.
   */
  const startCriteria = useCallback(() => {
    setTyping(true);
    loadCriteriaSummaryForChat()
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "criteria") {
          const lines = res.lines.map((l) => `${l.label}: ${l.value}`);
          const missingBlock =
            res.missingIntro && res.missing.length > 0
              ? `\n${res.missingIntro}\n${res.missing.map((m) => `— ${m}`).join("\n")}`
              : "";
          assistant(
            [res.intro, ...lines].join("\n") + missingBlock,
            [
              { id: "f:worker.save-preferences", label: labels.chipPrefs },
              { id: "jobs", label: labels.chipJobs },
            ],
          );
        } else {
          assistant(res.message, starterChips);
        }
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(t("readFailed"));
      }));
  }, [plan, assistant, starterChips, labels.chipPrefs, labels.chipJobs, t]);

  /**
   * THE PLAYER CARD OPENS IN THE PANEL (W3 row 1).
   *
   * "Parodyk mano kortelę" used to push the canonical `WorkerPlayerCard` into
   * the THREAD as an embedded turn. That gave one capability two renderers —
   * and worse, a thread copy is frozen at the moment it was pushed, so asking
   * twice left two versions of the same person on screen, each claiming to be
   * current. The chat now EXPLAINS and opens the one surface that SHOWS,
   * exactly as row 5 did for job matches.
   *
   * It still runs right after a work log lands, so the person sees their card
   * grow the moment their record changed — the card is simply in the panel.
   */
  /**
   * "KĄ GALIU PADARYTI ŠIOJE PASKYROJE?" — ANSWERED FROM THE ACTIVE CONTEXT.
   *
   * The owner asked this of a signed-in agency workspace and was told, in
   * effect, "Įmonės erdvė". The sentence scored 0 in the deterministic
   * router, so it reached the generic fallback — whose composed capability
   * sentence answers a PERSON with nothing at all, ignores current state
   * entirely, and is frozen at page load so it describes the workspace the
   * person may already have switched away from.
   *
   * Nothing a person hears here is written in this component. The server
   * reads the ACTIVE context and the workspace's real counts through the SAME
   * loaders the suggestion chips use, the pure resolver turns those into a
   * short ordered list of OUTCOMES, and this renders one localized line each.
   * Change what the workspace holds and the answer changes; no capability id,
   * route, table or role name ever reaches the person.
   *
   * Read at ASK time, not at page load, because switching context is a
   * CONVERSATION act ("perjunk į įmonę X") — a page-load snapshot would
   * answer for the previous workspace.
   *
   * Read-only. Nothing here writes, dispatches or confirms.
   */
  const startCapabilities = useCallback(() => {
    setTyping(true);
    readCapabilityAnswer()
      .then(plan.bindRead((answer) => {
        setTyping(false);
        if (answer.kind !== "outcomes" || answer.outcomes.length === 0) {
          // OUR failure, said plainly. "You have nothing available" is a
          // claim about the person's account and may not be produced by a
          // read that did not complete (SEP-7).
          assistant(t("capUnreadable"));
          return;
        }
        const lines: string[] = [];
        if (answer.organizationName) {
          lines.push(t("capWorkspaceNamed", { company: answer.organizationName }));
        }
        lines.push(t(introMessageKey(answer.context)));
        for (const outcome of answer.outcomes) {
          lines.push(
            `• ${t(outcomeMessageKey(outcome), { count: outcome.count ?? 0 })}`,
          );
        }
        // Said only when a read that COULD have contributed a number did not
        // come back — so a missing figure is visibly missing, not silently
        // absent.
        if (answer.degraded) lines.push(t("capPartial"));
        // The answer is a starting point for a conversation, not a menu.
        lines.push(t("capContinue"));
        assistant(lines.join("\n"));
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(t("capUnreadable"));
      }));
  }, [plan, assistant, t]);

  /**
   * "Noriu pamatyti savo CV" — ANSWERED FROM THE REAL RECORD.
   *
   * The previous handler asserted "Here is your CV — what the system knows
   * about you today" as a CONSTANT: it read nothing, so for a person with no
   * CV the product's first sentence about their working life was false, and
   * for a person WITH one the fallback chips offered to upload it again. That
   * is the defect the owner walked into — the product offering to CREATE what
   * it never checked whether it already HAS.
   *
   * Three things change, and only these three:
   *
   *  1. IT READS FIRST. `readMyCvState` calls the SAME builder the printed CV
   *     page renders from (`buildVerifiedCv`), so the chat can never disagree
   *     with the document. No second CV reader, no second CV truth.
   *
   *  2. A FAILED READ IS NOT AN EMPTY CV (SEP-7). `unreadable` gets its own
   *     sentence that says the fault is ours. Rendering a failed read as an
   *     empty record is the class the 2026-09-09 honesty sweep closed
   *     elsewhere; it is not being re-introduced here.
   *
   *  3. THE CV BELONGS TO THE HUMAN, NOT TO THE ACTIVE WORKSPACE (SEP-5,
   *     IDENTITY != ROLE). The old gate was `identity === "person"`, so the
   *     same person sitting in their company workspace was refused their own
   *     CV and dropped into the generic fallback. `identity` is the ACTIVE
   *     WORKSPACE, never who the person is — the file header two thousand
   *     lines up says exactly that about `canActAsEmployer`. A person with no
   *     personal work record still gets an honest, specific answer
   *     (`not_a_worker`), which is why removing the gate cannot invent a CV
   *     for a company-only account.
   *
   * Read-only. Nothing here writes, dispatches or confirms.
   */
  const startCvState = useCallback(() => {
    setTyping(true);
    readMyCvState()
      .then((state) => {
        setTyping(false);
        const openCv = { id: "link:/cv", label: labels.chipCvSheet };
        const openProfile = { id: "profile", label: labels.chipProfile };
        const importCv = { id: "cv", label: labels.chipCv };
        switch (state.presence) {
          case "substantive":
            assistant(
              t("cvStateSubstantive", {
                work: state.workHistory,
                skills: state.skills,
                confirmed: state.confirmedSkills,
                proof: state.confirmedProof,
              }),
              [openCv, openProfile],
            );
            return;
          case "started":
            assistant(
              t("cvStateStarted", {
                skills: state.skills,
                education: state.education,
                certificates: state.certificates,
                languages: state.languages,
              }),
              [openCv, openProfile],
            );
            return;
          case "empty":
            // The ONLY branch where offering to build one is honest.
            assistant(t("cvStateEmpty"), [importCv, openProfile]);
            return;
          case "not_a_worker":
            assistant(t("cvStateNotWorker"), [openProfile]);
            return;
          default:
            // `unreadable` and `unauthenticated`: our failure, said plainly,
            // and deliberately WITHOUT an import chip — we have not
            // established that there is nothing to import.
            assistant(t("cvStateUnreadable"));
        }
      })
      .catch(() => {
        setTyping(false);
        assistant(t("cvStateUnreadable"));
      });
  }, [assistant, labels.chipCv, labels.chipCvSheet, labels.chipProfile, t]);

  const startPlayerCard = useCallback(
    (opts?: { intro?: string }) => {
      assistant(opts?.intro ?? labels.playerCardOpened);
      // THE LENS THE SENTENCE ASKED FOR (owner 2026-09-29 §21): "kokie mano
      // įgūdžiai patvirtinti?" opens the SAME card on its skills; a sentence
      // that names no lens opens the whole card. Chips and flows that call
      // this without a routed sentence open the whole card as before.
      openPlayerCardRef.current(cardModeFromText(routedTextRef.current));
      routedTextRef.current = null;
    },
    [assistant, labels.playerCardOpened],
  );
  /** Late-bound so earlier flows (work-log onClose) can show the card. */
  const startPlayerCardRef = useRef(startPlayerCard);

  /**
   * A PROFESSION SAID IN CHAT — REVIEWED, THEN SAVED (owner continuation
   * 2026-09-29). "Esu pastolininkas" used to get a link to the profile page.
   * Now the person's current professions are read, and for each stated one
   * (0/1/N) the chat offers the explicit choice the profile offers: make it
   * the primary, add it as another direction, or keep it in their own words
   * when the catalogue has no entry. A chip is the confirmation; the write is
   * the existing profile action; the answer is the read-back.
   */
  const professionLabelOf = useCallback(
    (slug: string | null, label: string) =>
      slug && tProfessions.has(slug as never) ? tProfessions(slug as never) : label,
    [tProfessions],
  );
  const professionSummary = useCallback(
    (state: MyProfessionState) => {
      if (state.kind !== "ok") return "";
      const names = [
        ...state.slugs.map((s) => (tProfessions.has(s as never) ? tProfessions(s as never) : s)),
        ...state.ownLabels,
      ];
      const primary = state.primarySlug ? professionLabelOf(state.primarySlug, state.primarySlug) : null;
      return t("professionSave.nowHeld", {
        list: names.join(", ") || "—",
        primary: primary ?? "—",
      });
    },
    [t, tProfessions, professionLabelOf],
  );
  const offerProfessionSave = useCallback(
    (text: string) => {
      const items = readStatedProfessions(text).filter((r) => r.tense === "present");
      if (items.length === 0) return false;
      setTyping(true);
      readMyProfessions()
        .then(plan.bindRead((state) => {
          setTyping(false);
          if (state.kind !== "ok") {
            assistant(t(state.kind === "no-worker" ? "professionSave.noWorker" : "professionSave.unreadable"));
            return;
          }
          const lines: string[] = [];
          const chips: ChoiceChip[] = [];
          for (const it of items) {
            const name = professionLabelOf(it.professionSlug, it.label);
            if (it.professionSlug && tProfessions.has(it.professionSlug as never)) {
              if (state.slugs.includes(it.professionSlug)) {
                lines.push(t("professionSave.alreadyHeld", { name }));
                if (state.primarySlug !== it.professionSlug) {
                  chips.push({ id: `prof:primary:${it.professionSlug}`, label: t("professionSave.chipMakePrimary", { name }) });
                }
              } else if (!state.primarySlug) {
                chips.push({ id: `prof:primary:${it.professionSlug}`, label: t("professionSave.chipSavePrimary", { name }) });
              } else {
                chips.push({ id: `prof:direction:${it.professionSlug}`, label: t("professionSave.chipAddDirection", { name }) });
                chips.push({ id: `prof:primary:${it.professionSlug}`, label: t("professionSave.chipMakePrimary", { name }) });
              }
            } else if (state.ownLabels.some((l) => l.toLowerCase() === it.label.toLowerCase())) {
              lines.push(t("professionSave.alreadyHeld", { name }));
            } else {
              chips.push({ id: `prof:own:${encodeURIComponent(it.label)}`, label: t("professionSave.chipSaveOwn", { name }) });
            }
          }
          lines.push(professionSummary(state));
          if (chips.length > 0) lines.push(t("professionSave.ask"));
          assistant(lines.join("\n"), chips.length > 0 ? chips : undefined);
        }))
        .catch(plan.bindRead(() => {
          setTyping(false);
          assistant(t("professionSave.unreadable"));
        }));
      return true;
    },
    [plan, assistant, t, tProfessions, professionLabelOf, professionSummary],
  );
  const offerProfessionSaveRef = useRef(offerProfessionSave);
  offerProfessionSaveRef.current = offerProfessionSave;
  const runProfessionSave = useCallback(
    (chipId: string) => {
      const [, mode, raw] = chipId.split(":");
      const value = decodeURIComponent(raw ?? "");
      if (!value || (mode !== "primary" && mode !== "direction" && mode !== "own")) return;
      setTyping(true);
      saveStatedProfessionAction(
        mode === "own" ? { mode, label: value, locale } : { mode, slug: value },
      )
        .then((res) => {
          setTyping(false);
          if (!res.ok) {
            assistant(t(res.reason === "invalid" ? "professionSave.invalid" : "professionSave.failed"));
            return;
          }
          worldRef.current?.recordChange();
          assistant([t("professionSave.saved"), professionSummary(res.state)].join("\n"), [
            { id: "jobs", label: labels.chipJobs },
            { id: "profile", label: labels.chipProfile },
          ]);
        })
        .catch(() => {
          setTyping(false);
          assistant(t("professionSave.failed"));
        });
    },
    [assistant, t, locale, professionSummary, labels.chipJobs, labels.chipProfile],
  );
  startPlayerCardRef.current = startPlayerCard;

  /**
   * THE EXPERIENCE ENTRY POINT (W6 slice 3D).
   *
   * This is the ONLY way a person reaches the experience submit form, and it
   * is deliberately not a button. `ExperienceSubmitForm` needs a real finished
   * interaction as its context — an interaction kind, an id, both parties and
   * a resolved subject — and a generic "leave a review" control anywhere would
   * force the SERVER to accept a subject the client picked. So the chat asks
   * the server which of the person's REAL interactions could ground an
   * experience, and offers one chip per interaction.
   *
   * THE ANSWER IS ALWAYS THE REAL STATE, and the three states are three
   * different sentences because they mean different things:
   *   - eligible interactions exist → one chip each, each carrying its own
   *     `kind:uuid` token;
   *   - everything finished is already described → said plainly, no chips;
   *   - nothing is finished yet → said plainly, no chips.
   * There is never a chip that opens an empty form, and never a prompt to
   * describe someone the person has not actually worked with.
   *
   * The panel still SHOWS and the chat EXPLAINS — same split as the player
   * card and the calendar. The chip pushes the depth into the URL, so the form
   * survives a reload and Back returns to the list.
   */
  const startExperiences = useCallback(() => {
    setTyping(true);
    loadExperienceInvitationsAction()
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.state !== "list") {
          // Unavailable / not authenticated / read failure are NOT rendered as
          // "you have nothing to describe" — that would be a claim about the
          // person's work, made because a table was missing.
          assistant(labels.experiencesUnavailable);
          openResultRef.current("experiences");
          return;
        }
        const eligible = res.invitations.filter((i) => i.state === "eligible");
        const submitted = res.invitations.filter((i) => i.state === "already_submitted");
        if (eligible.length > 0) {
          const chips: ChoiceChip[] = eligible.slice(0, 4).map((i) => ({
            // The token IS the chip: there is no chip that means "leave an
            // experience" in general.
            id: `xp:${i.kind}:${i.interactionId}`,
            label: i.contextLabel
              ? `${labels.experienceLeave}: ${i.contextLabel}`
              : labels.experienceLeave,
          }));
          assistant(labels.experiencesEligible, chips);
        } else if (submitted.length > 0) {
          assistant(labels.experiencesAllSubmitted);
        } else {
          assistant(labels.experiencesNothingYet);
        }
        openResultRef.current("experiences");
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.experiencesUnavailable);
      }));
  }, [
    plan,
      assistant,
    labels.experiencesUnavailable,
    labels.experiencesEligible,
    labels.experiencesAllSubmitted,
    labels.experiencesNothingYet,
    labels.experienceLeave,
  ]);

  /**
   * THE EMPLOYER'S HIRING STAGE (W8).
   *
   * The employer half of this workspace stopped at the intake form: nine of
   * the ten employer executors were wired server-side with no client caller,
   * and the only "candidates" affordance was a link OUT of the conversation.
   * This is the entry point that closes it, and it follows the SAME split every
   * other result follows — the chat EXPLAINS, the panel SHOWS AND ACTS.
   *
   * THE ANSWER IS ALWAYS THE REAL STATE, and the states are different sentences
   * because they are different truths:
   *   - one demand      → open it directly; asking someone to pick from a list
   *                       of one is a step that answers nothing;
   *   - several demands → one chip per REAL demand, each carrying its own id;
   *   - no demands      → said plainly, with the one act that changes it;
   *   - no company      → said plainly, and it is NOT "you have no needs";
   *   - read failed     → its own sentence, never rendered as emptiness.
   *
   * A chip is a request to look, never a permission: the id travels to
   * `runScouting`, which re-derives the company context and re-verifies the row
   * belongs to the caller before ranking anybody.
   */
  const startEmployerCandidates = useCallback(() => {
    setTyping(true);
    loadEmployerDemandsForChat()
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "no-company-context") {
          // The organisations as `ws:` chips: picking one switches and the
          // same request continues there (`goalContinuation`).
          assistant(labels.candidatesNoCompany, workspaceChipsRef.current);
          return;
        }
        if (res.kind === "blocked") {
          assistant(labels.candidatesUnavailable);
          return;
        }
        if (res.kind === "empty") {
          // The ONE act that changes this state — not a generic menu.
          assistant(labels.candidatesNoDemands, [
            { id: "f:company.create-demand", label: labels.chipNeedWorkers },
          ]);
          return;
        }
        if (res.demands.length === 1) {
          assistant(labels.candidatesOpened);
          selectDemandRef.current(res.demands[0].requestId);
          return;
        }
        assistant(
          labels.candidatesOpened,
          // Owner cap (§D): at most three. The rest stay in the panel's own
          // demand list, which this same call opens.
          res.demands.slice(0, 3).map((d) => ({
            id: `demand:${d.requestId}`,
            label: d.title,
          })),
        );
        openResultRef.current("candidates");
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.candidatesUnavailable);
      }));
  }, [
    plan,
      assistant,
    labels.candidatesNoCompany,
    labels.candidatesUnavailable,
    labels.candidatesNoDemands,
    labels.candidatesOpened,
    labels.chipNeedWorkers,
  ]);

  /**
   * WORK RELATIONSHIPS IN THE CONVERSATION (§7.1).
   *
   * The door `end_company_worker_engagement_v1` never had. The RPC has been
   * applied in production since 20260723120000 with ZERO client callers — a
   * real capability nobody could reach — and this is the entry that closes it.
   *
   * The SAME split every result follows: the chat EXPLAINS, the panel SHOWS
   * AND ACTS. The chat never ends anything and never offers a confirmation;
   * the confirmation belongs to one real row inside the panel.
   *
   * ONE ENTRY, BOTH SIDES. Which slice is meaningful is decided by the active
   * identity — an employer is asking about their roster, a person about their
   * own work — and it is decided SERVER-side by `loadEngagementsForResult`.
   * The chat only picks which sentence is true, and the three ways there can
   * be nothing to show stay three different sentences because they are three
   * different truths.
   */
  const startEngagements = useCallback(() => {
    setTyping(true);
    loadEngagementsForResult(identity === "company" ? "organization" : "personal")
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "needs-migration") {
          // The source is not available here. NOT "you work with nobody".
          assistant(labels.engagementsUnavailable);
          openResultRef.current("engagements");
          return;
        }
        if (res.kind === "blocked") {
          assistant(
            identity === "company"
              ? labels.engagementsNoCompany
              : labels.engagementsUnavailable,
          );
          openResultRef.current("engagements");
          return;
        }
        if (res.kind === "empty") {
          assistant(labels.engagementsNone);
          openResultRef.current("engagements");
          return;
        }
        assistant(labels.engagementsOpened);
        openResultRef.current("engagements");
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.engagementsUnavailable);
      }));
  }, [
    plan,
      assistant,
    identity,
    labels.engagementsNone,
    labels.engagementsNoCompany,
    labels.engagementsOpened,
    labels.engagementsUnavailable,
  ]);

  /**
   * CONTEXT SWITCHING BY SENTENCE (chat-first audit 2026-08-30, gap G1).
   *
   * ONE ACTIVE CONTEXT is the state every other answer resolves against, and
   * until this it was the only piece of product state the chat could not
   * touch: "Perjunk į Nonstop Group" fell to the generic fallback while the
   * header dropdown did exactly that. The switch itself stays the ONE
   * existing, server-validated path (`auth.switchWorkspace` → the same
   * membership-checked pointer the header uses) — the chat adds language on
   * top, never a second switching mechanism.
   *
   * Honesty: `switchWorkspace` now reports whether the server accepted the
   * switch, so the done-message is only said when it is true. An ambiguous or
   * unmatched sentence ASKS with one chip per real workspace — it never
   * guesses, and the chip carries only the workspace id the server
   * re-validates.
   */
  const performContextSwitch = useCallback(
    (workspace: WorkspaceInfo, continueSentence?: string, thenOpen?: string) => {
      // The chip's own label: an unnamed organization says so, never "".
      const displayName =
        workspace.kind === "personal" ? t("switchContextPersonal") : workspaceLabelOf(workspace);
      if (auth?.activeWorkspaceId === workspace.id) {
        if (thenOpen) router.push(thenOpen);
        else assistant(t("switchContextAlready", { name: displayName }));
        return;
      }
      // THE SAME TASK CONTINUES ACROSS THE SWITCH (owner 2026-10-01). The
      // dashboard keys this chat on the active workspace, so a switch REMOUNTS
      // it: anything said after `switchWorkspace` resolves would be printed
      // into an instance that is about to disappear. The sentence that needed
      // the other context is therefore handed to the NEW instance through
      // session storage (one-shot, short-lived, bound to the target workspace)
      // and re-run there through the one router.
      plan.reset();
      if (continueSentence) {
        try {
          window.sessionStorage.setItem(
            CONTINUE_AFTER_SWITCH_KEY,
            JSON.stringify({ ws: workspace.id, say: continueSentence.slice(0, 500), at: Date.now() }),
          );
        } catch {
          /* storage unavailable: the switch still happens, only the resume is lost */
        }
      }
      setTyping(true);
      (auth
        ? auth.switchWorkspace(workspace.id)
        : Promise.resolve(false)
      )
        .then((accepted) => {
          setTyping(false);
          assistant(
            accepted
              ? t("switchContextDone", { name: displayName })
              : t("switchContextFailed"),
          );
          // SWITCH AND OPEN (decision 0034 rule 3): the page asked for lives in
          // the space just entered; it opens only once the server accepted.
          if (accepted && thenOpen) router.push(thenOpen);
          if (!accepted && continueSentence) {
            try {
              window.sessionStorage.removeItem(CONTINUE_AFTER_SWITCH_KEY);
            } catch {
              /* nothing to clean */
            }
          }
        })
        .catch(() => {
          setTyping(false);
          assistant(t("switchContextFailed"));
        });
    },
    [assistant, auth, router, t, workspaceLabelOf, plan],
  );

  /**
   * A REQUEST THAT BELONGS TO THE OTHER SPACE (decision 0034 rule 3, owner P0
   * 2026-11-24). One short line and ONE action that switches through the
   * same server-validated switch and opens the target; or, when it is not
   * clear whose thing is meant, ONE question with the real options. Never the
   * other space's generic menu (see `lib/conversation/cross-space.ts`).
   */
  const pendingCrossSpaceSentenceRef = useRef("");
  const presentCrossSpace = useCallback(
    (decision: NonNullable<CrossSpaceDecision>, sentence: string) => {
      const workspaces = auth?.workspaces ?? [];
      const openChip = (target: PersonalTarget): ChoiceChip =>
        workspaces.some((w) => w.kind === "personal")
          ? { id: `xs:${target}`, label: t(`crossSpace.open.${target}`) }
          : { id: `link:${PERSONAL_TARGET_PATH[target]}`, label: t(`crossSpace.open.${target}`) };
      if (decision.kind === "to-personal") {
        assistant(t(`crossSpace.personal.${decision.target}`), [openChip(decision.target)]);
        return;
      }
      if (decision.kind === "organization-history") {
        assistant(t("crossSpace.organizationHistory"), [
          { id: `link:${ORGANIZATION_HISTORY_PATH}`, label: t("crossSpace.openOrganizationHistory") },
        ]);
        return;
      }
      if (decision.kind === "ask-whose-cv") {
        assistant(t("crossSpace.askWhoseCv"), [
          openChip("cv"),
          { id: "candidates", label: labels.chipCandidates },
        ]);
        return;
      }
      const organizations = workspaces.filter((w) => w.kind !== "personal");
      pendingCrossSpaceSentenceRef.current = sentence;
      if (organizations.length === 1) {
        const name = workspaceLabelOf(organizations[0]);
        assistant(t("crossSpace.organization", { name }), [
          { id: `xso:${organizations[0].id}`, label: t("crossSpace.switchTo", { name }) },
        ]);
        return;
      }
      assistant(
        t("crossSpace.whichOrganization"),
        organizations.map((w) => ({ id: `xso:${w.id}`, label: workspaceLabelOf(w) })),
      );
    },
    [assistant, auth, labels.chipCandidates, t, workspaceLabelOf],
  );

  /**
   * THE GOAL RIDES ACROSS A WORKSPACE SWITCH (owner P1 2026-11-21).
   *
   * The switch remounts this chat, and the goal lived only in this instance's
   * `goalRef`: "Man reikia penkių darbuotojų" said in the personal space,
   * then the company picked from a chip, landed on the company's greeting with
   * the five workers forgotten. The words that built the goal are handed to
   * the SAME one-shot continuation `performContextSwitch` already carries for
   * the partner request, and re-run through the one router in the new
   * workspace — where the server-resolved context decides what they can do.
   * Only a goal-bearing goal with words is carried; nothing is executed by
   * the hand-off itself (a write still opens its confirm card).
   */
  const goalContinuation = useCallback((): string | undefined => {
    const goal = goalRef.current;
    if (goal && GOAL_BEARING_INTENTS.has(goal.intent) && goal.said.length > 0) {
      return goalSentence(goal, "") || undefined;
    }
    // A request that only an organisation can answer, said just before the
    // switch ("Surask kandidatus", "Noriu pasiūlyti savo komandą"): it is
    // no running goal, but it IS what the switch is for.
    const last = lastRoutedRef.current;
    if (last && CONTINUES_ACROSS_SWITCH.has(last.intent)) return last.text;
    return undefined;
  }, []);

  /**
   * FIND BUSINESS PARTNERS (owner 2026-10-01) — what the company context
   * offers. The marketplace is ONE existing capability: service offerings
   * and requests, work-resource listings, and the relationship door. This
   * hands over those doors and builds nothing of its own.
   */
  const pendingPartnersSentenceRef = useRef("");
  const showPartnerDoorsOnly = useCallback(() => {
    assistant(t("findPartnersDoors"), [
      { id: "link:/dashboard/service-requests", label: t("chipPartnersServices") },
      { id: "link:/dashboard/listings", label: t("chipPartnersListings") },
      { id: "link:/dashboard/company/partners", label: t("chipPartnersRelations") },
    ]);
  }, [assistant, t]);
  const showPartnerDoors = useCallback(() => {
    // REAL RESULTS FIRST (owner P1 2026-11-22): "Ieškau subrangovų" answered
    // with three doors and no provider. The active services other providers
    // publish are read through the SAME read `service_offering.discover` and
    // the marketplace page use (RLS: active rows of others only, QA rows
    // hidden) and listed in their own words; the doors follow. A failed or
    // unavailable read says nothing it does not know — the doors still come.
    setTyping(true);
    listDiscoverableOfferings()
      .then((res) => {
        setTyping(false);
        if (res.kind !== "ok") return;
        if (res.rows.length === 0) {
          assistant(tMarket("discoverEmpty"));
          return;
        }
        assistant(
          [
            tMarket("discoverHeading"),
            ...res.rows
              .slice(0, 5)
              .map((r) => [`• ${r.title}`, r.locationCountry, r.rateText].filter(Boolean).join(" · ")),
          ].join("\n"),
        );
      })
      .catch(() => setTyping(false))
      .finally(() => showPartnerDoorsOnly());
  }, [assistant, tMarket, showPartnerDoorsOnly]);

  /**
   * "Noriu rasti partnerių savo verslui" — a BUSINESS request, never a job
   * search. In a company context the marketplace doors open; from the
   * personal space the chat asks WHICH company (membership-validated `wsp:`
   * chips, the same switch the `ws:` chips run) and then continues the same
   * request there. The meaning of the sentence is never changed.
   */
  const startFindPartners = useCallback((sentence: string) => {
    pendingPartnersSentenceRef.current = sentence;
    const workspaces = auth?.workspaces ?? [];
    const active = workspaces.find((w) => w.id === auth?.activeWorkspaceId);
    if (identity === "company" || active?.kind === "organization") {
      showPartnerDoors();
      return;
    }
    const organizations = workspaces.filter(
      (w) => w.kind === "organization" && w.name.trim() !== "",
    );
    if (organizations.length === 0) {
      assistant(t("findPartnersNoCompany"), [
        { id: "link:/dashboard/start/company", label: labels.chipCreateOrganization },
        { id: "link:/dashboard/service-requests", label: t("chipPartnersServices") },
      ]);
      return;
    }
    assistant(
      t("findPartnersPickCompany"),
      organizations.map((w) => ({ id: `wsp:${w.id}`, label: workspaceLabelOf(w) })),
    );
  }, [assistant, auth?.activeWorkspaceId, auth?.workspaces, identity, labels.chipCreateOrganization, showPartnerDoors, t, workspaceLabelOf]);

  /**
   * "REIKIA KAMBARIO OSLE" / "BŪSTAS BRIGADAI" (FN-6.22) — the market search
   * with the category `accommodation`: the same read the listings page and
   * `marketplace_listing.discover` use, offers first and the named country's
   * first among them, then the door to the whole search. A failed read is
   * never "no listings".
   */
  const startFindHousing = useCallback((sentence: string) => {
    const door = { id: `link:${marketCategoryPath("accommodation")}`, label: t("valueIntent.chipListings") };
    const country = readMapRequest(sentence, todayIso()).place?.country ?? null;
    setTyping(true);
    discoverMarketplaceListings({ category: "accommodation" })
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind !== "ok") {
          assistant(tListings("readUnavailable"), [door]);
          return;
        }
        const rows = rowsForSeeker(res.rows, country);
        if (rows.length === 0) {
          assistant(`${tListings("categories.accommodation")}: ${tListings("browseEmpty")}`, [
            door,
            { id: "link:/dashboard/listings?tab=mine", label: tListings("addButton") },
          ]);
          return;
        }
        assistant(
          [
            tListings("categories.accommodation"),
            ...rows
              .slice(0, 5)
              .map((r) =>
                [
                  `• ${r.title}`,
                  r.direction === "offer" ? null : tListings(`directions.${r.direction}`),
                  [r.locationLabel, r.locationCountry].filter(Boolean).join(", "),
                  r.priceText ?? (r.priceAmount === null ? null : `${r.priceAmount} ${r.currency ?? ""}`.trim()),
                ]
                  .filter(Boolean)
                  .join(" · "),
              ),
          ].join("\n"),
          [door],
        );
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(tListings("readUnavailable"), [door]);
      }));
  }, [plan, assistant, t, tListings]);

  /**
   * "PARAŠYK JONUI" / "ATIDARYK POKALBĮ SU JONU" (owner 2026-10-01). The chat
   * owns NO message logic: it asks the conversation system WHO the person
   * means (their existing counterparts and their own team, nobody else), and
   * once exactly one is chosen it opens the ONE conversation — the same
   * thread the Messages page shows — and navigates there. Nothing is sent from
   * here; the person writes in the conversation's own composer.
   */
  const openConversationTarget = useCallback(
    (target: { conversationId?: string; profileId?: string; label: string }, turn = plan.currentTurn()) => {
      if (!plan.isCurrent(turn)) return;
      setTyping(true);
      openConversationWith({
        locale,
        conversationId: target.conversationId ?? null,
        profileId: target.profileId ?? null,
      })
        .then((res) => {
          if (!plan.isCurrent(turn)) return;
          setTyping(false);
          if (res.ok) {
            assistant(t("openConversationOpening", { name: target.label }));
            // `href` carries the locale; the localized router adds its own.
            router.push(res.href.replace(/^\/[a-z]{2}(?=\/)/, "") as "/dashboard");
            return;
          }
          assistant(
            res.reason === "no_permission"
              ? t("openConversationNoPermission", { name: target.label })
              : t("openConversationFailed"),
          );
        })
        .catch(() => {
          if (!plan.isCurrent(turn)) return;
          setTyping(false);
          assistant(t("openConversationFailed"));
        });
    },
    [assistant, locale, plan, router, t],
  );

  const startOpenConversation = useCallback(
    (sentence: string, turn: number, needsTap: boolean) => {
      if (!plan.isCurrent(turn)) return;
      setTyping(true);
      // Nobody named ("Padėk susisiekti"): ASK which of the person's own
      // counterparts they mean — never open or send anything on a guess.
      findConversationPeople(sentence, { listWhenUnnamed: isBareContactRequest(sentence) })
        .then((res) => {
          if (!plan.isCurrent(turn)) return;
          setTyping(false);
          if (res.status === "none") {
            assistant(t("openConversationNone"), [
              { id: "link:/dashboard/communication", label: t("navMessages") },
            ]);
            return;
          }
          if (res.status === "one") {
            const p = res.person;
            // Voice: the single phonetic match is a chip the person presses.
            if (needsTap) {
              assistant(t("openConversationWhich"), [
                {
                  id: p.kind === "conversation" ? `oc:c:${p.conversationId}` : `oc:p:${p.profileId}`,
                  label: p.label,
                },
              ]);
              return;
            }
            openConversationTarget(
              p.kind === "conversation"
                ? { conversationId: p.conversationId, label: p.label }
                : { profileId: p.profileId, label: p.label },
              turn,
            );
            return;
          }
          assistant(
            t("openConversationWhich"),
            res.people.map((p) => ({
              id: p.kind === "conversation" ? `oc:c:${p.conversationId}` : `oc:p:${p.profileId}`,
              label: p.label,
            })),
          );
        })
        .catch(() => {
          if (!plan.isCurrent(turn)) return;
          setTyping(false);
          assistant(t("openConversationFailed"));
        });
    },
    [assistant, openConversationTarget, plan, t],
  );

  const startSwitchContext = useCallback(
    (text: string, turn: number, needsTap: boolean) => {
      if (!plan.isCurrent(turn)) return;
      const workspaces = auth?.workspaces ?? [];
      if (!auth || workspaces.length === 0 || auth.workspacePointerAvailable === false) {
        // The pointer is honestly unavailable (owner-gated migration) or the
        // list did not resolve — say so, never a silent no-op.
        plan.typing(setTyping, turn)(() => assistant(t("switchContextUnavailable")));
        return;
      }
      const organizations = workspaces.filter(
        (w) => w.kind === "organization" && w.name.trim() !== "",
      );
      // "asmenin…" / "personal" / "личн…" / "persoonlijk…" / "persönlich…" /
      // "personlig" / "privat" — the personal space by name. One reader
      // (`asksForPersonalWorkspace`); a hint inside one of the person's own
      // organization names is that organization, never the personal space.
      const wantsPersonal = asksForPersonalWorkspace(
        text,
        fold,
        organizations.map((w) => w.name),
      );
      let target: WorkspaceInfo | undefined = wantsPersonal
        ? workspaces.find((w) => w.kind === "personal")
        : undefined;
      if (!target && !wantsPersonal) {
        // Full-name inclusion first; then a single ≥4-char name token. Real
        // entity names only (§6 of the train: no "Workspace 1" labels) — and
        // anything short/ambiguous falls through to the explicit question.
        //
        // The matcher moved to `lib/conversation/workspace-reference.ts`
        // (unchanged) so that slice A's bare-name path recognises exactly the
        // same organisations this does. Two matchers would eventually
        // disagree about the same word.
        const candidates = matchWorkspacesByName(organizations, text, fold);
        if (candidates.length === 1) target = candidates[0];
      }
      if (!target) {
        assistant(
          t("switchContextPick"),
          workspaces.map((w) => ({
            id: `ws:${w.id}`,
            label: w.kind === "personal" ? t("switchContextPersonal") : workspaceLabelOf(w),
          })),
        );
        return;
      }
      // Voice: one fuzzy name match is offered as a chip, not acted on - a
      // misheard organisation would silently re-attribute everything after it.
      if (needsTap) {
        assistant(t("switchContextPick"), [
          {
            id: `ws:${target.id}`,
            label: target.kind === "personal" ? t("switchContextPersonal") : workspaceLabelOf(target),
          },
        ]);
        return;
      }
      performContextSwitch(target);
    },
    [assistant, auth, performContextSwitch, plan, t, workspaceLabelOf],
  );

  /**
   * "PERVADINK ŠIĄ AGENTŪRĄ Į NONSTOP GROUP UAB." (owner program 2026-09-23,
   * CASE 3/4) — rename the ACTIVE organization by sentence.
   *
   * ASK THE SERVER FIRST, THEN OFFER THE ONE FORM. Whether this workspace can
   * be renamed by this person is decided by the same gate chain the write
   * runs (lib/company/organization-rename.ts), read here before any form is
   * shown — so a refusal is one honest sentence now, not an error after the
   * person has reviewed and confirmed a form that could never save.
   *
   *   · ready               → the confirm form, PREFILLED with the name the
   *                           sentence carried (`readRenameTarget`, casing as
   *                           typed); nothing is saved until they confirm.
   *   · personal workspace  → ask WHICH organization, one membership-validated
   *                           `ws:` chip each (unnamed ones labelled by their
   *                           real type — `workspaceDisplayLabels`, the chip's
   *                           own labeller). The switch is theirs to make.
   *   · no company profile  → said as that, with the one canonical door
   *                           (create a company profile). Never retargeted to
   *                           another organization the person owns.
   *   · not allowed / verified legal name / unreadable → said as such.
   *
   * The receipt after the save names old → new from the server's READBACK.
   */
  const startRenameOrganization = useCallback(
    (text: string) => {
      const proposed = readRenameTarget(text);
      setTyping(true);
      readRenameTargetForChat()
        .then((target) => {
          setTyping(false);
          switch (target.kind) {
            case "ready":
              assistant(
                target.currentName
                  ? t("renameAsk", { current: target.currentName })
                  : t("renameAskUnnamed"),
              );
              openForm(
                "company.rename-organization",
                // Closing continues with the COMPANY's own next step — never
                // the demand follow-up the employer forms default to.
                startCompanyNextStep,
                labels.chipCompanyHub,
                // `expectedOrganizationId` is not a field and not a target:
                // it makes the save refuse if the workspace changes while
                // the form is open (switched in another tab).
                {
                  ...(proposed ? { name: proposed } : {}),
                  expectedOrganizationId: target.organizationId,
                },
                (res) => {
                  const name = typeof res.data?.name === "string" ? res.data.name : "";
                  const previous =
                    typeof res.data?.previousName === "string" ? res.data.previousName : null;
                  assistant(
                    res.data?.unchanged === true
                      ? t("renameUnchanged", { name })
                      : previous
                        ? t("renameDone", { previous, name })
                        : t("renameDoneUnnamed", { name }),
                  );
                },
              );
              return;
            case "personal": {
              const workspaces = auth?.workspaces ?? [];
              const organizations = workspaces.filter((w) => w.kind === "organization");
              if (organizations.length === 0) {
                assistant(t("renameNoOrganization"));
                return;
              }
              const labelById = workspaceDisplayLabels(workspaces, {
                personal: t("workspacePersonal"),
                unnamedOrganization: {
                  company: t("workspaceUnnamedCompany"),
                  agency: t("workspaceUnnamedAgency"),
                  team: t("workspaceUnnamedTeam"),
                  other: t("workspaceUnnamed"),
                },
              });
              assistant(
                t("renameAskWhich"),
                organizations.map((w) => ({ id: `ws:${w.id}`, label: labelById.get(w.id) ?? w.name })),
              );
              return;
            }
            case "no-company-profile":
              // Said as the fact and its reason, with NO door. "Create a
              // company profile" would make a SEPARATE organization — a
              // duplicate of the one the person meant, while the owner decision
              // for such organizations (a RED rename RPC, or archive/merge into
              // the canonical one) is open. Never offered as the way forward.
              assistant(t("renameNoCompanyProfile"));
              return;
            case "not-authorized":
              assistant(t("renameNotAllowed"));
              return;
            case "legal-name-verified":
              // The organization's own record, where a typed help request
              // reaches the administrator who may change a verified name.
              assistant(t("renameLegalNameVerified"), [
                { id: "link:/dashboard/company/settings", label: t("chipOrganizationSettings") },
              ]);
              return;
            default:
              assistant(t("renameUnavailable"));
          }
        })
        .catch(() => {
          setTyping(false);
          assistant(t("renameUnavailable"));
        });
    },
    [assistant, auth?.workspaces, openForm, startCompanyNextStep, labels.chipCompanyHub, t],
  );

  /**
   * A NAME WAS TYPED ON ITS OWN (takeover slice A, 2026-09-10).
   *
   * "Baltic Staffing Group" used to score 3 on the single keyword "staffing"
   * and open the employer DEMAND intake — an `access: "write"` intent, reached
   * from a company's own name. `understand` now labels that shape a
   * REFERENCE, and this is what happens instead.
   *
   * RESOLVE FIRST, ASK SECOND, NEVER ACT.
   *   1. Is it one of the caller's OWN workspaces? That is real resolution
   *      against real state, using the list the session already read under
   *      their RLS and the SAME matcher `startSwitchContext` uses. Exactly one
   *      match is OFFERED, never performed: switching context changes what
   *      every later answer means, so it stays the person's decision.
   *   2. Several matches → ask which.
   *   3. Otherwise → say plainly that it reads like a name, that nothing was
   *      done, and ask what they want — with the ONE context-derived door
   *      ("what can I do here", read at tap time), never the greeting's
   *      starter row (owner program 2026-09-23: a not-understood answer
   *      never carries unrelated chips).
   *
   * WHY THE MODEL PROPOSER IS NOT ASKED HERE. `proposeConversationIntentAction`
   * can only return an id that already exists in `INTENT_REGISTRY`, and every
   * id in it is an OPERATION. Handing it a bare company name could only ever
   * produce another operational guess — the exact jump this slice exists to
   * stop. Making that safe needs the proposer to be able to answer "this is an
   * entity" or "ask this question", which is a change to its output contract,
   * not to this call site. Recorded as the next architectural step.
   *
   * Nothing here writes, dispatches or confirms.
   */
  const handleReference = useCallback(
    (name: string) => {
      const workspaces = auth?.workspaces ?? [];
      const candidates = matchWorkspacesByName(
        workspaces.filter((w) => w.kind === "organization" && w.name.trim() !== ""),
        name,
        fold,
      );
      if (candidates.length === 1) {
        const only = candidates[0];
        assistant(t("refWorkspaceAsk", { name: workspaceLabelOf(only) }), [
          { id: `ws:${only.id}`, label: workspaceLabelOf(only) },
        ]);
        return;
      }
      if (candidates.length > 1) {
        assistant(
          t("refWorkspaceMany"),
          candidates.map((w) => ({ id: `ws:${w.id}`, label: workspaceLabelOf(w) })),
        );
        return;
      }
      askToClarify(t("refLooksLikeName"));
    },
    [assistant, askToClarify, auth?.workspaces, t, workspaceLabelOf],
  );

  /**
   * WHOSE FILE IS THIS? (slice C, 2026-09-10.)
   *
   * The conversation's file vocabulary said WHICH SURFACE a document belonged
   * to and never WHOSE IT WAS, so "Įkeliu 20 kandidatų CV" reached `cv` — the
   * uploader's OWN import — and the English equivalent reached the demand
   * surface instead. Every CV confirm action binds to the caller, so the
   * Lithuanian reading pointed a bulk candidate import straight at the
   * uploader's own professional history.
   *
   * `readFileIntent` reads the two things the person actually stated (whose,
   * and what kind) and `routeFileIntent` names the EXISTING door — or says
   * honestly that there is none. NOTHING here parses, uploads or attaches;
   * it decides which door the file is standing at.
   *
   * Three answers matter more than the rest:
   *   · an UNSTATED owner ASKS. It never defaults to the uploader.
   *   · another person's document is understood and REFUSED, because no
   *     candidate-CV import exists — saying so is the only safe answer.
   *   · an organisation's file needs an organisation context, or it is
   *     refused for want of authority rather than quietly retargeted.
   */
  const handleFileIntent = useCallback(
    (intent: FileIntent) => {
      const route = routeFileIntent(intent, {
        identity,
        educationWorkspace: Boolean(educationWorkspace),
      });
      switch (route.kind) {
        case "ask_subject":
          assistant(t("fileAskSubject"));
          return;
        case "needs_organization":
          // The honest door is the context switch, and the copy names it.
          // No chip is invented for it: `handleChip` has no generic intent
          // fallthrough, so an unrecognised id would render a dead button.
          assistant(t("fileNeedsOrganization"));
          return;
        case "capability":
          if (route.capability === "self_cv_import") {
            assistant(t("fileSelfCv"), [{ id: "cv", label: labels.chipCv }]);
            return;
          }
          if (route.capability === "self_document") {
            assistant(t("fileSelfDocument"), [
              { id: "documents-centre", label: labels.documentsChip },
            ]);
            return;
          }
          // Own work photos: the photo-led work log, where the photo belongs
          // to an entry the person saves first (never a loose drop).
          if (route.capability === "self_work_evidence") {
            assistant(t("fileSelfWorkEvidence"), [
              { id: "attach:photo", label: labels.chipAttachPhoto },
            ]);
            return;
          }
          // The organization's PEOPLE go to the roster importer, which is
          // where a file of names can actually complete: parse → preview →
          // resolve → confirm → commit → receipt. Work EVIDENCE about those
          // people is the neighbouring import on the same page.
          //
          // THE ROUTE WAS ALREADY RIGHT AND THE WORDS WERE WRONG. Both
          // branches shared one sentence — which named the work-evidence
          // import — and one chip label, `documentsChip` ("My documents").
          // So a manager attaching a workforce list was told, twice, that
          // they were going somewhere they were not. Two destinations, two
          // sentences, two labels.
          if (intent.kind === "workforce_table") {
            assistant(t("fileOrgPeople"), [
              {
                id: "link:/dashboard/company/people#people-import-section",
                label: labels.chipPeopleImport,
              },
            ]);
            return;
          }
          assistant(t("fileOrgEvidence"), [
            {
              id: "link:/dashboard/company/history#evidence-import",
              label: labels.documentsChip,
            },
          ]);
          return;
        default: {
          // Understood, and honestly not yet servable. EACH SUBJECT GETS ITS
          // OWN SENTENCE, because they are different situations. A first
          // draft used one line for all of them and rendering caught it: it
          // told an agency uploading twenty CVs about "another person's CV" —
          // singular, and naming the wrong document for a certificate.
          const notYet: Record<string, string> = {
            cohort: "fileNotYetCohort",
            self: "fileNotYetSelf",
            many_people: "fileNotYetManyPeople",
            organization: "fileNotYetOrganization",
          };
          assistant(t(notYet[route.subject] ?? "fileNotYetOther"), starterChips);
          return;
        }
      }
    },
    [assistant, educationWorkspace, identity, labels.chipCv, labels.documentsChip, labels.chipPeopleImport, labels.chipAttachPhoto, starterChips, t],
  );

  /**
   * A QUESTION (owner approval 2026-09-10 — understanding contract widening).
   *
   * Questions are first-class: the model may now answer `question` instead of
   * being forced to name an operation. What the product does with one is
   * bounded by what it can actually READ.
   *
   * If the question names something that resolves to one of the caller's own
   * workspaces, that is answered from the session's own authorized read —
   * real data, and explicitly bounded ("that is everything I know about it
   * from your own data"). Anything else is answered honestly as not-yet-
   * answerable. NOTHING is invented, and a question NEVER becomes a write
   * because an operation sounded related.
   */
  const handleQuestion = useCallback(
    (text: string, reference: string | null) => {
      const workspaces = auth?.workspaces ?? [];
      if (reference) {
        const candidates = matchWorkspacesByName(
          workspaces.filter((w) => w.kind === "organization" && w.name.trim() !== ""),
          reference,
          fold,
        );
        if (candidates.length === 1) {
          const only = candidates[0];
          assistant(t("questionWorkspaceKnown", { name: workspaceLabelOf(only) }), [
            { id: `ws:${only.id}`, label: workspaceLabelOf(only) },
          ]);
          return;
        }
        askToClarify(t("questionUnansweredAbout", { name: reference }));
        return;
      }
      void text;
      askToClarify(t("questionUnanswered"));
    },
    [assistant, askToClarify, auth?.workspaces, t, workspaceLabelOf],
  );

  /**
   * PROJECTS IN THE CONVERSATION (W11).
   *
   * The same split every result follows — the chat EXPLAINS, the panel SHOWS
   * AND ACTS. One project opens directly; several offer one chip each; the
   * three ways there can be nothing to show stay three different sentences.
   */
  /** Instruction threads the projects answer read (keyed by conversation id) — for the reply after recording. */
  const askReplyThreadsRef = useRef(new Map<string, ChatInboxThread>());
  const startProjects = useCallback(() => {
    setTyping(true);
    loadProjectsForResult()
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "no-company-context") {
          // A PERSON asking for "my projects" means the projects they are
          // ASSIGNED to (owner contract §11, prod walk 2026-09-05): the same
          // read the worker's project page uses. Only with no assignment at
          // all does the honest workspace line remain.
          setTyping(true);
          loadWorkerProjectsForChat()
            .then(plan.bindRead((mine) => {
              setTyping(false);
              if (mine.kind !== "ok") {
                assistant(labels.projectsNoCompany);
                return;
              }
              // §12 — what each project still needs from THIS person: the
              // manager's open checklist rows (verbatim labels) with the
              // person's own document state next to each document row; the
              // chip closes the first recordable gap over the SAME add-document
              // flow the sentence uses.
              const askWord = (a: WorkerProjectAsk) => {
                const base = a.status === "rejected" || a.status === "expired" ? `${a.label} ${labels.blockedSuffix}` : a.label;
                if (a.own === null) return base;
                return `${base} (${a.own === "ready" ? labels.askOwnReady : a.own === "expiring" ? labels.askOwnExpiring : labels.askOwnNone})`;
              };
              const lines = mine.projects.flatMap((pr) => {
                const head = `• ${pr.title}${pr.place ? ` — ${pr.place}` : ""}${pr.assignmentStatus === "ended" ? ` · ${labels.workerProjectsEnded}` : ""}`;
                if (pr.asks.length === 0) return [head];
                return [head, `  ${labels.workerProjectAsks.replace("{items}", pr.asks.map(askWord).join(" · "))}`];
              });
              // The manager's instruction thread per project (the SAME direct
              // conversation `send_work_instruction_to_project` wrote into) —
              // kept for the reply the person may send after recording.
              askReplyThreadsRef.current = new Map(
                mine.projects.flatMap((pr) =>
                  pr.instruction
                    ? [[pr.instruction.conversationId, { conversationId: pr.instruction.conversationId, counterpart: pr.instruction.authorName, preview: pr.instruction.text, waitingHours: null, overdue: false } satisfies ChatInboxThread]]
                    : [],
                ),
              );
              const recordable = mine.recordable;
              const replyConversationId = recordable ? (mine.projects.find((pr) => pr.projectId === recordable.projectId)?.instruction?.conversationId ?? null) : null;
              const chips = [
                ...(recordable ? [{ id: `add-document:${recordable.documentTypeSlug}${replyConversationId ? `:${replyConversationId}` : ""}`, label: labels.chipRecordDocument.replace("{label}", recordable.label) }] : []),
                ...mine.projects
                  .filter((pr) => pr.assignmentStatus === "active")
                  .slice(0, recordable ? 2 : 3)
                  .map((pr) => ({ id: `link:/dashboard/projects/${pr.projectId}`, label: `${labels.chipOpenProjectPrefix}: ${pr.title}` })),
              ];
              assistant(
                [labels.workerProjectsIntro.replace("{count}", String(mine.activeCount)), ...lines].join("\n"),
                chips,
              );
            }))
            .catch(plan.bindRead(() => {
              setTyping(false);
              assistant(labels.projectsNoCompany);
            }));
          return;
        }
        if (res.kind === "blocked") {
          assistant(labels.projectsUnavailable);
          return;
        }
        if (res.kind === "empty") {
          // The panel carries the real screen where a project is created; the
          // chat does not grow a second creation path.
          //
          // §7.1: no project does NOT mean no engaged people — the two are
          // unrelated rows (an engagement has no project at all). This is the
          // one honest adjacency where the relationships chip belongs, and it
          // is how an employer reaches the result by clicking rather than by
          // typing. The greeting's three-starter cap (§D) is untouched.
          assistant(labels.projectsNone, [
            { id: "engagements", label: labels.chipEngagements },
          ]);
          openResultRef.current("project");
          return;
        }
        if (res.projects.length === 1) {
          assistant(labels.projectsOpened);
          selectProjectRef.current(res.projects[0].projectId);
          return;
        }
        assistant(
          labels.projectsOpened,
          res.projects.slice(0, 3).map((p) => ({
            id: `project:${p.projectId}`,
            label: p.title,
          })),
        );
        openResultRef.current("project");
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.projectsUnavailable);
      }));
  }, [
    plan,
      assistant,
    labels.chipEngagements,
    labels.projectsNoCompany,
    labels.projectsUnavailable,
    labels.projectsNone,
    labels.projectsOpened,
  ]);

  /**
   * ASSIGNING SOMEONE TO A PROJECT (W11) — the activation of
   * `company.assign-worker`, the last employer executor that had no client
   * caller.
   *
   * The panel asks; this flow answers. It offers ONE CHIP PER REAL PERSON the
   * server would actually accept — `loadAssignableWorkersForProject` reads the
   * same population the RPC's two gates allow (the roster via
   * `caller_manages_worker` AND accepted-booking engagements via
   * `caller_has_booking_engagement_for_project`), through the same two reads
   * the projects page uses — so there is never a control that looks like it
   * works and is then refused, and never a person the page offers that the
   * chat hides (D5 agency-chain walk, 2026-09-06). An engagement candidate's
   * chip says so, the way the page's optgroup does.
   *
   * The chip carries `projectId:workerProfileId` and NOTHING else. It is a
   * request, not a permission: the dispatcher re-checks the role, the schema
   * and a fresh confirmation token, and the RPC re-checks BOTH gates plus the
   * completed-project rule before a row moves.
   */
  const startAssignWorker = useCallback(
    (projectId: string) => {
      setTyping(true);
      loadAssignableWorkersForProject()
        .then((res) => {
          setTyping(false);
          if (res.kind === "workers") {
            assistant(
              labels.assignPickWorker,
              res.workers.slice(0, 4).map((w) => ({
                id: `assign:${projectId}:${w.profileId}`,
                label:
                  w.source === "engagement"
                    ? `${w.name} · ${labels.assignEngagementCandidate}`
                    : w.name,
              })),
            );
            return;
          }
          // "Nobody is assignable", "you are not acting for a company" and
          // "the roster could not be read" stay three different answers.
          assistant(
            res.kind === "empty"
              ? labels.assignNoWorkers
              : res.kind === "no-company-context"
                ? labels.projectsNoCompany
                : labels.assignUnavailable,
          );
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.assignUnavailable);
        });
    },
    [
      assistant,
      labels.assignPickWorker,
      labels.assignNoWorkers,
      labels.assignUnavailable,
      labels.assignEngagementCandidate,
      labels.projectsNoCompany,
    ],
  );

  /**
   * The assignment itself. `company.assign-worker` is a STRONG-tier action
   * (it binds a person to a project), so a fresh one-time confirmation token is
   * minted immediately before dispatch and the dispatcher refuses the write
   * without it. The outcome shown is the SERVER's — a refusal is never dressed
   * up as a success, and the panel is re-opened on the project so the person
   * sees the roster that actually resulted.
   */
  const offerKeep = useCallback(
    (projectId: string, workerProfileId: string, data: Record<string, unknown> | undefined) => {
      const chips = keepClashChips(projectId, workerProfileId, data, labels);
      if (chips) assistant(labels.keepPrompt, chips);
    },
    [assistant, labels],
  );

  /** The decision itself: a fresh token, then the ONE dispatcher runs
   *  `company.keep-assignment` (the page's keepAssignmentAction -> the one keep
   *  core). FAIL-LOUD: "recorded" is said only when the server answered ok. */
  const runKeepAssignment = useCallback(
    (projectId: string, workerProfileId: string, reasonCode: OverrideReasonCode | null) => {
      setTyping(true);
      const input = reasonCode ? { projectId, workerProfileId, reasonCode } : { projectId, workerProfileId };
      prepareConfirmationAction("company.keep-assignment", input)
        .then((prep) => {
          if (!prep.ok && prep.code !== "no_confirmation_needed") {
            setTyping(false);
            assistant(labels.keepFailed);
            return;
          }
          return dispatchWorkerAction("company.keep-assignment", input, {
            locale,
            confirmationToken: prep.ok ? prep.token : undefined,
            expectedWorkspaceId,
          }).then((res) => {
            if (answeredStaleContext(res)) return;
            setTyping(false);
            assistant(res.ok ? labels.keepRecorded : labels.keepFailed);
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.keepFailed);
        });
    },
    [assistant, locale, labels.keepFailed, labels.keepRecorded, expectedWorkspaceId, answeredStaleContext],
  );

  const runAssignWorker = useCallback(
    (projectId: string, workerProfileId: string) => {
      setTyping(true);
      const input = { projectId, workerProfileId };
      prepareConfirmationAction("company.assign-worker", input)
        .then((prep) => {
          if (!prep.ok) {
            setTyping(false);
            assistant(labels.assignFailed);
            return;
          }
          return dispatchWorkerAction("company.assign-worker", input, {
            locale,
            confirmationToken: prep.token,
            expectedWorkspaceId,
          }).then((res) => {
            if (answeredStaleContext(res)) return;
            setTyping(false);
            assistant(
              res.ok
                ? [labels.assignDone, reservationNote(res.data, labels)]
                    .filter(Boolean)
                    .join(" ")
                : labels.assignFailed,
            );
            // The clash was reported above; offer the knowing-keep decision.
            if (res.ok) offerKeep(projectId, workerProfileId, res.data);
            // Re-open the project either way: after a success it shows the new
            // roster, and after a refusal it shows the state that refused.
            selectProjectRef.current(projectId);
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.assignFailed);
        });
    },
    [
      assistant,
      locale,
      labels.assignDone,
      labels.assignFailed,
      labels.assignAlreadyCommitted,
      labels.assignCommitmentUnknown,
      expectedWorkspaceId,
      answeredStaleContext,
      offerKeep,
    ],
  );

  /** The CLIENT's decision on an agency's offer (owner contract §15): the
   *  SAME token-confirmed dispatch as every important write, over the SAME
   *  canonical action the scouting page's buttons call. The readback names
   *  the real consequence (accept → a booking proposed to the worker). */
  const runOfferDecision = useCallback(
    (offerId: string, decision: "accepted" | "declined") => {
      setTyping(true);
      const input = { offerId, decision };
      prepareConfirmationAction("company.respond-offer", input)
        .then((prep) => {
          if (!prep.ok) {
            setTyping(false);
            assistant(labels.offerDecisionFailed);
            return;
          }
          return dispatchWorkerAction("company.respond-offer", input, {
            locale,
            confirmationToken: prep.token,
            expectedWorkspaceId,
          }).then((res) => {
            if (answeredStaleContext(res)) return;
            setTyping(false);
            assistant(
              res.ok
                ? decision === "accepted" ? labels.offerAccepted : labels.offerDeclined
                : res.code === "worker_unavailable" ? tRecheck("notAvailable") : labels.offerDecisionFailed,
              [{ id: "candidates", label: labels.chipCandidates }],
            );
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.offerDecisionFailed);
        });
    },
    [assistant, locale, labels.offerAccepted, labels.offerDeclined, labels.offerDecisionFailed, labels.chipCandidates, expectedWorkspaceId, answeredStaleContext, tRecheck],
  );

  /** The receiver's answer to a brigade / company offer — the same confirmed
   *  canonical action as the scouting page's buttons (2026-10-11). */
  const runTeamOfferDecision = useCallback(
    async (offerId: string, decision: "accepted" | "declined", shownVersion?: number): Promise<void> => {
      setTyping(true);
      // Nobody agrees to terms they have not seen: open terms are shown first,
      // and the answer then carries exactly the version that was shown.
      let expectedVersion: number | null = null;
      if (decision === "accepted") {
        const terms = await loadOfferTermsAction({ offerId }).catch(() => ({ status: "error" as const }));
        if (terms.status !== "ok") {
          setTyping(false);
          assistant(tOfferTerms("unavailable"));
          return;
        }
        const step = acceptStep(terms.versions, shownVersion);
        if (step.kind !== "send") {
          setTyping(false);
          const v = terms.versions.find((x) => x.status === "proposed")!;
          const row = (label: string, value: string | number | null) => (value === null ? [] : [`• ${label}: ${value}`]);
          assistant(
            [
              v.mine ? tOfferTerms("byYou") : tOfferTerms("byOther"),
              ...row(tOfferTerms("capacity"), v.capacity),
              ...row(tOfferTerms("rate"), v.rateText),
              ...row(tOfferTerms("start"), v.startDate),
              ...row(tOfferTerms("end"), v.endDate),
              ...row(tOfferTerms("place"), v.placeText),
              ...row(tOfferTerms("scope"), v.scopeText),
              ...row(tOfferTerms("conditions"), v.conditionsText),
              ...(v.mine ? [] : [tOfferTerms("agreeNote")]),
            ].join("\n"),
            [
              ...(step.kind === "show"
                ? [
                    { id: `team-offer-agree:${offerId}:${step.version}`, label: tOfferTerms("agree", { version: step.version }) },
                    { id: `team-offer-decline:${offerId}`, label: labels.chipOfferDecline },
                  ]
                : []),
              { id: `team-offer-thread:${offerId}`, label: labels.chipTeamOfferThread },
            ],
          );
          return;
        }
        expectedVersion = step.expectedVersion;
      }
      const input = { offerId, decision, ...(expectedVersion === null ? {} : { expectedVersion }) };
      return prepareConfirmationAction("company.respond-team-offer", input)
        .then((prep) => {
          if (!prep.ok) {
            setTyping(false);
            assistant(labels.offerDecisionFailed);
            return;
          }
          return dispatchWorkerAction("company.respond-team-offer", input, {
            locale,
            confirmationToken: prep.token,
            expectedWorkspaceId,
          }).then((res) => {
            if (answeredStaleContext(res)) return;
            setTyping(false);
            assistant(
              res.ok ? (decision === "accepted" ? labels.teamOfferAgreed : labels.teamOfferDeclined) : labels.offerDecisionFailed,
              res.ok && decision === "accepted"
                ? [{ id: `team-offer-thread:${offerId}`, label: labels.chipTeamOfferThread }]
                : [{ id: "candidates", label: labels.chipCandidates }],
            );
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.offerDecisionFailed);
        });
    },
    [assistant, locale, tOfferTerms, labels.chipOfferDecline, labels.teamOfferAgreed, labels.teamOfferDeclined, labels.offerDecisionFailed, labels.chipTeamOfferThread, labels.chipCandidates, expectedWorkspaceId, answeredStaleContext],
  );

  /**
   * LEAVE IN A SENTENCE (#4040: the platform prepares, the person confirms).
   * "Noriu atostogų gruodžio 22–24" used to get only the route hint to the
   * requests area, where leave is not filed (the requests engine keeps leave
   * out of its vocabulary). Now, when the sentence names an absence and the
   * person has a worker record, the chat prepares the request on the leave
   * card with what the sentence said — kind, days, half day — for the person
   * to check, change and send. The send is the leave page's own write
   * (`requestAbsenceAction`, via `sendLeaveFromChatAction`); nothing is sent
   * from here. Anything else — no absence word, no worker record, the leave
   * store not answering — keeps the reply it always had: the route hint and
   * the requests-area chip (pinned by the owner's examples). Returns whether
   * it took the sentence.
   */
  const startLeaveRequest = useCallback(
    (sentence: string): boolean => {
      // Cancel / change leave already filed: the person's own leave list.
      if (isExistingLeaveChange(sentence)) {
        assistant(labels.adminRouteHint, [{ id: "link:/dashboard/absences", label: labels.absencesChip }]);
        return true;
      }
      const draft = readLeaveStatement(sentence, todayIso());
      if (!draft) return false;
      const routeHint = () =>
        assistant(labels.adminRouteHint, [
          { id: "link:/dashboard/network?area=requests", label: labels.adminRequestsChip },
        ]);
      setTyping(true);
      loadLeaveChatContextAction()
        .then((ctx) => {
          setTyping(false);
          if (ctx.kind !== "ok") {
            routeHint();
            return;
          }
          assistant(tLeave("intro"), [
            { id: "link:/dashboard/absences", label: labels.absencesChip },
            { id: "link:/dashboard/network?area=requests", label: labels.adminRequestsChip },
          ]);
          pushEmbed(<LeaveRequestAction draft={draft} rows={ctx.rows} />);
        })
        .catch(() => {
          setTyping(false);
          routeHint();
        });
      return true;
    },
    [assistant, pushEmbed, tLeave, labels.adminRouteHint, labels.adminRequestsChip, labels.absencesChip],
  );

  /**
   * "EVERY FRIDAY SEND MY HOURS REPORT" — the person's own report schedule.
   * The sentence fills the card; the card's button saves it through the
   * timesheets form's own write. Without a published approval template there
   * is nobody to send to, and the answer says so. Switching it off is the
   * timesheets page's own control.
   */
  const startHoursReportSchedule = useCallback(
    (sentence: string) => {
      const chip = [{ id: "link:/dashboard/planning?section=timesheets", label: labels.timesheetsChip }];
      const draft = readHoursReportSchedule(sentence);
      if (draft.stop) {
        assistant(labels.adminRouteHint, chip);
        return;
      }
      setTyping(true);
      loadHoursReportChatAction()
        .then((ctx) => {
          setTyping(false);
          assistant(ctx.text, chip);
          if (ctx.kind === "ok") pushEmbed(<HoursReportScheduleAction draft={draft} context={ctx} />);
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.adminRouteHint, chip);
        });
    },
    [assistant, pushEmbed, labels.adminRouteHint, labels.timesheetsChip],
  );

  /**
   * CAPABILITY DOORS (owner order 2026-12-19: "The AI chat = a real control
   * interface that performs actions within the user's rights and
   * confirmations"). A change asked for by name — cancel my leave, move my
   * newest entry to yesterday, pause a project, close or reopen a need,
   * withdraw our offer — is prepared by that action's OWN prepare step on the
   * server (`prepareCapabilityDoorAction`, the reviewed rows in
   * `capability-doors.ts`) and shown on the thread's existing confirmation
   * card. Nothing changes until its button is pressed; the press runs the
   * action's own confirm with its own single-use token. The card is pushed,
   * never persisted: a token does not outlive the screen it was shown on.
   */
  const doorCardsRef = useRef(
    new Map<string, { request: DoorPrepareRequest; input: Readonly<Record<string, string>>; token: string | null; view: DoorView }>(),
  );
  /** The door's own open question (which one / which state) and its sentence. */
  const doorAskRef = useRef<{ doorId: DoorId; sentence: string; objectId?: string } | null>(null);
  /** The last prepare, for the "try again" chip of a refusal. */
  const doorAgainRef = useRef<DoorPrepareRequest | null>(null);

  const projectStateLabel = useCallback(
    (s: string | null | undefined) => (isProjectStatus(s) ? tResults(`projectStatus.${s}`) : (s ?? "")),
    [tResults],
  );

  /** One wording per door, for its card, its chips and its done line. */
  const doorWords = useCallback(
    (view: DoorView): { title: string; body?: string; strong?: boolean; done: string; chip: string } => {
      switch (view.door) {
        case "absence.cancel": {
          const type = tAbsences(`types.${isAbsenceType(view.absenceType) ? view.absenceType : "other"}`);
          const status = (ABSENCE_STATUSES as readonly string[]).includes(view.status) ? tAbsences(`statuses.${view.status}`) : view.status;
          const days = view.startDate === view.endDate ? view.startDate : `${view.startDate} → ${view.endDate}`;
          return {
            title: t("capabilityDoor.leaveTitle"),
            body: t("capabilityDoor.leaveBody", { type, days, status }),
            done: t("capabilityDoor.leaveDone"),
            chip: `${type} · ${days}`,
          };
        }
        case "journal.correct":
          return {
            title: t("capabilityDoor.correctTitle", { date: view.toDate }),
            body: t("capabilityDoor.correctBody", { text: view.text, date: view.fromDate }),
            done: t("capabilityDoor.correctDone", { date: view.toDate }),
            chip: view.text,
          };
        case "project.status_set": {
          const title = view.title || "—";
          const state = projectStateLabel(view.to);
          const now = t("capabilityDoor.projectNow", { state: projectStateLabel(view.from) });
          return {
            title: t("capabilityDoor.projectTitle", { title, state }),
            body: view.to === "completed" ? `${now} ${t("capabilityDoor.projectFinal")}` : now,
            strong: view.to === "completed",
            done: t("capabilityDoor.projectDone", { title, state }),
            chip: `${title} · ${projectStateLabel(view.from)}`,
          };
        }
        case "demand.close":
          return {
            title: t("capabilityDoor.closeTitle", { title: view.title || "—" }),
            body: t("capabilityDoor.closeBody"),
            done: t("capabilityDoor.closeDone"),
            chip: view.when ? `${view.title || "—"} · ${view.when}` : view.title || "—",
          };
        case "demand.reopen":
          return {
            title: t("capabilityDoor.reopenTitle", { title: view.title || "—" }),
            done: t("capabilityDoor.reopenDone"),
            chip: view.when ? `${view.title || "—"} · ${view.when}` : view.title || "—",
          };
        case "offer.withdraw": {
          const status = ["offered", "accepted", "declined", "withdrawn", "assigned"].includes(view.status)
            ? tOfferStatus(view.status)
            : view.status;
          return {
            title: t("capabilityDoor.withdrawTitle", { title: view.title || "—" }),
            body: t("capabilityDoor.withdrawBody", { status }),
            strong: true,
            done: t("capabilityDoor.withdrawDone"),
            chip: `${view.title || "—"} · ${status}${view.when ? ` · ${view.when}` : ""}`,
          };
        }
      }
    },
    [t, tAbsences, tOfferStatus, projectStateLabel],
  );

  /** The page that holds the door's objects, where the chat has a chip for it. */
  const doorHomeChips = useCallback(
    (doorId: DoorId | null): ChoiceChip[] =>
      doorId === "absence.cancel"
        ? [{ id: "link:/dashboard/absences", label: labels.absencesChip }]
        : doorId === "project.status_set"
          ? [{ id: "projects", label: labels.chipProjects }]
          : [],
    [labels.absencesChip, labels.chipProjects],
  );

  /** A door's refusal, said with the line its own surface already uses. */
  const answerDoorRefusal = useCallback(
    (doorId: DoorId | null, refusal: DoorRefusal, sentence: string) => {
      setTyping(false);
      const again: ChoiceChip[] = [{ id: "cdoor:again", label: t("capabilityDoor.again") }];
      // The organization that refused, bound at answer time (account-plan-href.ts).
      const planChip: ChoiceChip[] = [{ id: `link:${accountPlanHref(expectedWorkspaceId)}`, label: labels.chipBillingPlan }];
      switch (refusal.code) {
        case "stale_context":
          answeredStaleContext({ ok: false, code: "stale_context" });
          return;
        case "needs_organization":
          if ((auth?.workspaces ?? []).some((w) => w.kind !== "personal")) presentCrossSpace({ kind: "to-organization" }, sentence);
          else answerNeedsOrganization();
          return;
        case "personal_only":
          answerPersonalOnly();
          return;
        case "not_allowed":
          assistant(tFormsUi("errorNotAllowed"));
          return;
        case "needs_migration":
          assistant(tFormsUi("errorNeedsMigration"));
          return;
        // The need forms' own answers to the plan ceiling, with the plan as
        // the way forward where one exists (inline-action-form.tsx).
        case "over_plan_cap":
          assistant(tPlanCaps("generic"), planChip);
          return;
        case "need_limit_upgrade":
          assistant(tFormsUi("errorOpenNeedLimitUpgrade"), planChip);
          return;
        case "need_limit_individual":
          assistant(tFormsUi("errorOpenNeedLimitIndividual"));
          return;
        case "locked":
          assistant(t("correctWork.confirmed", { date: refusal.date ?? "", text: refusal.text ?? "" }));
          return;
        case "no_entry":
          assistant(t("correctWork.none"), [{ id: "logwork", label: t("chipLogWork") }]);
          return;
        case "nothing_eligible":
          if (doorId === "journal.correct") assistant(t("capabilityDoor.noneCorrect", { date: refusal.date ?? "" }));
          else if (doorId === "absence.cancel") assistant(t("capabilityDoor.noneLeave"), doorHomeChips(doorId));
          else if (doorId === "project.status_set") assistant(t("capabilityDoor.noneProject"), doorHomeChips(doorId));
          else if (doorId === "demand.close") assistant(t("capabilityDoor.noneClose"));
          else if (doorId === "demand.reopen") assistant(t("capabilityDoor.noneReopen"));
          else assistant(t("capabilityDoor.noneWithdraw"));
          return;
        case "name_it":
          assistant(t("capabilityDoor.nameIt"), doorHomeChips(doorId));
          return;
        case "not_named":
          assistant(t("capabilityDoor.notNamed"), doorHomeChips(doorId));
          return;
        case "not_found":
          assistant(t("capabilityDoor.notFound"));
          return;
        case "invalid_transition":
          assistant(
            t("capabilityDoor.invalidTransition", { title: refusal.title || "—", state: projectStateLabel(refusal.from) }),
            doorHomeChips(doorId),
          );
          return;
        case "expired":
          assistant(t("capabilityDoor.expired"), again);
          return;
        default:
          assistant(t("capabilityDoor.failed"), again);
      }
    },
    [answeredStaleContext, auth?.workspaces, presentCrossSpace, answerNeedsOrganization, answerPersonalOnly, assistant, tFormsUi, tPlanCaps, t, doorHomeChips, projectStateLabel, expectedWorkspaceId, labels.chipBillingPlan],
  );

  const startCapabilityDoor = useCallback(
    (doorId: DoorId, sentence: string, pick?: { objectId?: string; toStatus?: ProjectStatus }) => {
      const request: DoorPrepareRequest = {
        doorId,
        sentence,
        locale,
        expectedWorkspaceId,
        todayIso: todayIso(),
        ...(pick?.objectId ? { objectId: pick.objectId } : {}),
        ...(pick?.toStatus ? { toStatus: pick.toStatus } : {}),
      };
      doorAgainRef.current = request;
      setTyping(true);
      prepareCapabilityDoorAction(request)
        .then((res) => {
          setTyping(false);
          if (res.kind === "refused") {
            answerDoorRefusal(res.doorId ?? doorId, res.refusal, sentence);
            return;
          }
          if (res.kind === "choose") {
            doorAskRef.current = { doorId, sentence };
            assistant(
              t(
                doorId === "absence.cancel"
                  ? "capabilityDoor.chooseLeave"
                  : doorId === "project.status_set"
                    ? "capabilityDoor.chooseProject"
                    : doorId === "offer.withdraw"
                      ? "capabilityDoor.chooseOffer"
                      : "capabilityDoor.chooseNeed",
              ),
              res.options.map((o) => ({ id: `cdoor:pick:${o.id}`, label: doorWords(o.view).chip })),
            );
            return;
          }
          if (res.kind === "ask-status") {
            doorAskRef.current = { doorId, sentence, objectId: res.objectId };
            assistant(
              t("capabilityDoor.askStatus", { title: res.title || "—" }),
              res.options.map((s) => ({ id: `cdoor:status:${s}`, label: projectStateLabel(s) })),
            );
            return;
          }
          const words = doorWords(res.view);
          const id = nid();
          doorCardsRef.current.set(id, { request, input: res.input, token: res.token, view: res.view });
          pushMessage({
            id,
            role: "assistant",
            kind: "confirmation",
            title: words.title,
            body: words.body,
            strong: words.strong,
            confirmLabel: t("capabilityDoor.confirm"),
            cancelLabel: t("capabilityDoor.dismiss"),
          });
        })
        .catch(() => answerDoorRefusal(doorId, { code: "failed" }, sentence));
    },
    [locale, expectedWorkspaceId, answerDoorRefusal, assistant, t, doorWords, projectStateLabel, pushMessage],
  );

  /** The card's button: the action's own confirm, once. */
  const confirmDoorCard = useCallback(
    (messageId: string) => {
      const pending = doorCardsRef.current.get(messageId);
      if (!pending) return;
      // One press, one confirm: a second press finds nothing to send.
      doorCardsRef.current.delete(messageId);
      plan.reset();
      setTyping(true);
      confirmCapabilityDoorAction({
        doorId: pending.request.doorId,
        input: pending.input,
        token: pending.token,
        locale,
        expectedWorkspaceId,
      })
        .then((res) => {
          setTyping(false);
          if (res.kind === "done") {
            const done = doorWords(pending.view).done;
            setItems((prev) =>
              prev.map((it) =>
                it.id === messageId && "message" in it && it.message.kind === "confirmation"
                  ? { ...it, message: { ...it.message, confirmedText: done } }
                  : it,
              ),
            );
            router.refresh();
            return;
          }
          setItems((prev) => prev.filter((it) => it.id !== messageId));
          doorAgainRef.current = pending.request;
          answerDoorRefusal(res.doorId ?? pending.request.doorId, res.refusal, pending.request.sentence);
        })
        .catch(() => {
          setItems((prev) => prev.filter((it) => it.id !== messageId));
          doorAgainRef.current = pending.request;
          answerDoorRefusal(pending.request.doorId, { code: "failed" }, pending.request.sentence);
        });
    },
    [locale, expectedWorkspaceId, doorWords, router, answerDoorRefusal, plan],
  );

  /** The card's other button: nothing is sent, and the card goes. */
  const cancelDoorCard = useCallback(
    (messageId: string) => {
      if (!doorCardsRef.current.delete(messageId)) return;
      plan.reset();
      setItems((prev) => prev.filter((it) => it.id !== messageId));
      assistant(t("capabilityDoor.dismissed"));
    },
    [assistant, t, plan],
  );

  /**
   * MESSAGES IN THE CONVERSATION (owner audit §8.1). The chat reads the real
   * inbox (same RLS-scoped reads the messages page uses), shows only the
   * threads that genuinely await this person, and offers a reply that is
   * SENT ONLY AFTER an explicit confirmation of the exact text.
   */
  /**
   * INVITATIONS ADDRESSED TO ME (owner contract §4D — someone is waiting on
   * you; §15 the learner's invitation, §9 the employer's). Transactional
   * e-mail is an owner gate, so the chat is where a signed-in person learns
   * that an institution, employer or agency invited them. The read is the
   * ONE domain read (`lib/invitations/attention`: the network page's
   * canonical invitations + the dashboard card's roster invitations, the
   * caller's verified e-mail); accepting runs the ONE dispatcher (strong
   * tier, explicit confirm) through the SAME accept those pages call. The
   * network page stays one chip away.
   */
  /**
   * THE ONE invitation card, wherever the chat shows it — the invitations
   * list and the accept-by-sentence door render the SAME `WorkerInvitationAction`
   * (its button carries the strong-tier confirmation; nothing here accepts).
   */
  const renderInvitationCard = useCallback(
    (inv: ChatInvitation) => {
      const who = inv.organizationName ?? inv.inviterName ?? labels.invitationSomeone;
      // The relationship word comes from the ONE localized vocabulary the
      // CV prints; " · " is layout, not language, so it is composed here.
      const role = inv.relationshipSlug ? (tRelationships.has(inv.relationshipSlug) ? String(tRelationships(inv.relationshipSlug as never)) : inv.relationshipSlug) : null;
      pushEmbed(
        <WorkerInvitationAction
          invitationRef={inv.ref}
          locale={locale}
          title={role ? `${who} · ${role}` : who}
          subtitle={[inv.projectTitle, inv.personalMessage].filter(Boolean).join(" · ") || null}
          reviewNoticeText={
            showsStaffReviewNotice(inv) ? tInvitePage("reviewNotice", { organization: inv.organizationName ?? "" }) : null
          }
          labels={{
            accept: labels.invAccept,
            later: labels.invLater,
            confirmTitle: labels.invConfirmTitle,
            confirmNote: labels.invConfirmNote,
            confirm: labels.invConfirm,
            cancel: labels.invCancel,
            working: labels.invWorking,
            done: labels.invDone,
            alreadyAnswered: labels.invAlreadyAnswered,
            errorStale: labels.invErrorStale,
            errorGeneric: labels.invErrorGeneric,
          }}
        />,
      );
    },
    [pushEmbed, locale, labels, tRelationships, tInvitePage],
  );

  /**
   * THE ONE booking-offer card (`WorkerBookingAction`), for the offers chip
   * and the accept-by-sentence door alike. Renders nothing when the page
   * shipped no offer labels (it ships them only with at least one offer).
   */
  const renderOfferCards = useCallback(
    (offers: readonly BookingOffer[]) => {
      if (!bookingLabels) return;
      offers.forEach((o) =>
        pushEmbed(
          <WorkerBookingAction
            bookingId={o.bookingId}
            locale={locale}
            title={o.title || bookingLabels.offerFrom}
            subtitle={o.subtitle}
            proposerLine={o.proposerLine}
            leadLine={o.leadLine}
            changedLine={o.changedLine}
            startDate={o.startDate}
            labels={bookingLabels}
          />,
        ),
      );
    },
    [bookingLabels, pushEmbed, locale],
  );

  const startInvitations = useCallback(() => {
    setTyping(true);
    loadInvitationsForChat()
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind !== "ok") {
          assistant(res.kind === "empty" ? labels.invitationsEmpty : labels.invitationsUnavailable, [{ id: "link:/dashboard/network", label: labels.chipNetwork }]);
          return;
        }
        assistant(labels.invitationsIntro.replace("{count}", String(res.total)), [{ id: "link:/dashboard/network", label: labels.chipNetwork }]);
        for (const inv of res.items) renderInvitationCard(inv);
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.invitationsUnavailable, [{ id: "link:/dashboard/network", label: labels.chipNetwork }]);
      }));
  }, [plan, assistant, labels, renderInvitationCard]);

  /**
   * ACCEPT BY SENTENCE (launch completion 2026-09-20, GREEN_COMPLETE).
   * "Priimu pasiūlymą" resolves to the ONE thing waiting and shows its
   * EXISTING accept card; the button is the commitment — a sentence never
   * performs the irreversible accept itself. Exactly one proposed offer →
   * that offer's card. No offer and exactly one pending invitation → that
   * invitation's card. Several of either → the list and "which one?". None
   * at all → the same honest empty answer the offers chip gives.
   */
  const startAcceptOffer = useCallback(() => {
    if (bookingOffers.length === 1) {
      withTyping(() => {
        assistant(labels.acceptOfferOne);
        renderOfferCards(bookingOffers);
      });
      return;
    }
    if (bookingOffers.length > 1) {
      withTyping(() => {
        assistant(labels.acceptOfferWhich);
        renderOfferCards(bookingOffers);
      });
      return;
    }
    setTyping(true);
    loadInvitationsForChat()
      .then((res) => {
        setTyping(false);
        if (res.kind === "ok" && res.items.length === 1) {
          assistant(labels.acceptOfferOne);
          renderInvitationCard(res.items[0]);
          return;
        }
        if (res.kind === "ok") {
          assistant(labels.acceptOfferWhich, [{ id: "link:/dashboard/network", label: labels.chipNetwork }]);
          for (const inv of res.items) renderInvitationCard(inv);
          return;
        }
        // Nothing waiting (or the invitations could not be read): the offers
        // answer, which points at the search — not at a menu.
        assistant(res.kind === "empty" ? labels.offersEmpty : labels.invitationsUnavailable, [
          { id: "jobs", label: labels.chipJobs },
          { id: "engagements", label: labels.chipEngagements },
          { id: "profile", label: labels.chipProfile },
        ]);
      })
      .catch(() => {
        setTyping(false);
        assistant(labels.invitationsUnavailable, [{ id: "link:/dashboard/network", label: labels.chipNetwork }]);
      });
  }, [assistant, bookingOffers, labels, renderInvitationCard, renderOfferCards, withTyping]);

  /**
   * THE PHOTO SHOWN BACK (issue #1689, defect G). "Parodyk įkeltą nuotrauką,
   * ar tikrai išsisaugojo" used to reach `cv-view` and answer that the CV
   * was empty — about a photo that WAS stored. This reads the ONE
   * personal-gallery projection (the same journal_entry_photos rows, the
   * same signed URLs `/dashboard/gallery` renders) and SHOWS the stored
   * photos in the thread. Honest states: `none` says no stored photo was
   * FOUND (the read cannot tell "nothing" from "could not read", so it never
   * claims "nothing uploaded"); `no-worker` says this account holds no
   * journal; unavailable previews are said, never rendered broken.
   */
  const startEvidencePhotos = useCallback(() => {
    setTyping(true);
    const chips = [
      { id: "link:/dashboard/gallery", label: t("chipGallery") },
      { id: "link:/dashboard/journal#journal-entries", label: labels.navJournal },
    ];
    readRecentPhotosForChat({ limit: 3 })
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "no-worker") {
          assistant(t("photosNoWorker"), chips);
          return;
        }
        if (res.kind === "none") {
          assistant(t("photosNone"), chips);
          return;
        }
        assistant(t("photosRecent", { count: res.photos.length, total: res.total }), chips);
        pushEmbed(
          <ChatPhotoStrip photos={res.photos} locale={locale} previewsUnavailable={res.previewsUnavailable} />,
        );
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        // A failed read says it could not check — never that nothing is stored.
        assistant(t("photosUnavailable"), chips);
      }));
  }, [plan, assistant, pushEmbed, locale, labels.navJournal, t]);
  /**
   * "KAS PASIKEITĖ?" (Future Experience A, owner 2026-10-14) — the ONE
   * consequence trace read back in the thread: what the person did → what
   * changed → what it opened, worded by the same function the home uses.
   * Honest states: `none` = the reads answered and nothing changed in the
   * window; `unknown` / a thrown read = could not check (never "nothing").
   */
  const startWhatChanged = useCallback(() => {
    setTyping(true);
    const chips = [{ id: "link:/dashboard/journal#journal-entries", label: labels.navJournal }];
    readWhatChangedForChat({ locale })
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "unknown") {
          assistant(t("whatChangedUnavailable"), chips);
          return;
        }
        if (res.kind === "none") {
          assistant(res.partial ? `${t("whatChangedNone")} ${res.partial}` : t("whatChangedNone"), chips);
          return;
        }
        assistant(t("whatChangedIntro", { count: res.items.length }), chips);
        pushEmbed(<ChatTraceStrip items={res.items} partial={res.partial} />);
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(t("whatChangedUnavailable"), chips);
      }));
  }, [plan, assistant, pushEmbed, locale, labels.navJournal, t]);
  /**
   * "KAS MATO MANO PROFILĮ?" (capability matrix P0, 2026-09-23) — the state,
   * read and said first (on / off / unknown), then the EXISTING consent
   * inline. The sentence writes nothing; the consent's own equal buttons do.
   * Unknown embeds nothing (its choice screen would claim "not visible").
   */
  const startEmployerVisibility = useCallback(() => {
    setTyping(true);
    loadEmployerVisibilityForChat()
      .then((res) => {
        setTyping(false);
        assistant(res.line, [{ id: `link:${EMPLOYER_VISIBILITY_HREF}`, label: res.chipLabel }]);
        if (res.kind === "state" && res.consent) {
          pushEmbed(<DiscoverabilityConsent locale={locale} source="conversation" {...res.consent} />);
        }
      })
      .catch(() => {
        setTyping(false);
        assistant(t("visibilityUnavailable"), [
          { id: `link:${EMPLOYER_VISIBILITY_HREF}`, label: t("chipVisibility") },
        ]);
      });
  }, [assistant, pushEmbed, locale, t]);
  const startMessages = useCallback(() => {
    setTyping(true);
    loadMessagesForChat()
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "threads") {
          assistant(res.intro);
          pushEmbed(<ChatMessageReply threads={res.threads} locale={locale} />);
        } else {
          assistant(res.message, [
            { id: "link:/dashboard/communication", label: labels.navMessages },
          ]);
        }
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.navMessages, [
          { id: "link:/dashboard/communication", label: labels.navMessages, line: 0 },
        ]);
      }));
  }, [plan, assistant, pushEmbed, locale, labels.navMessages]);

  /**
   * THE OPEN ATTACH TARGETS (owner P0 2026-09-23, CASE 6). This used to be a
   * STICKY `"worklog" | "cv" | null`, set whenever such a flow opened and
   * never reset — so after any work-log form, even a cancelled or saved one,
   * every paperclip click pushed another independently savable form. A
   * target now lives exactly as long as the flow that registered it (see
   * `attach-sink.ts`); the file's purpose is still never guessed from its
   * name (a photo called `cv.jpg` is a photo).
   */
  const attachSinksRef = useRef(createAttachSinkStack());
  /** THE ONE PENDING ATTACHMENT: picked, shown in the composer, not yet
   *  routed. It exists only in this tab until a flow's own confirm. */
  const [pendingAttachment, setPendingAttachment] = useState<File | null>(null);
  const pendingAttachmentRef = useRef<File | null>(null);
  /** The message id of the ONE open "what is this file for?" question. */
  const attachQuestionRef = useRef<string | null>(null);
  /** The answers that question offered, indexed by its chips. */
  const attachAnswersRef = useRef<readonly AttachAnswer[]>([]);
  /** Bumped per question: a chip from an older question answers nothing. */
  const attachSeqRef = useRef(0);
  /** Late-bound, like handleChipRef: the chip handler is defined above the
   *  attach resolver it calls. */
  const attachChoiceRef = useRef<(chip: ChoiceChip) => void>(() => {});

  /** Work-log from a natural sentence → real journal save (deterministic). */
  const startWorkLog = useCallback(
    (
      text: string,
      opts?: {
        photoFirst?: boolean;
        explicit?: boolean;
        file?: File;
        reviewedContext?: DisplayedConversationContext;
        voice?: { language: string; disclosureVersion: string };
      },
    ) => {
      // ASK -> PREFILL -> THE EXISTING SAVE FLOW.
      //
      // When a work-evidence conversation is in flight, the form opens filled
      // from EVERYTHING the person already said - all their sentences as the
      // evidence text, plus the site and duration they gave in answers. Nobody
      // should have to type again what they just told the chat.
      //
      // With no conversation this is byte-for-byte `extractWorkLog`, so a
      // chip, the journal hand-off and a plain sentence behave exactly as they
      // did. And `hasSignal` can only rise, never fall, so the clarify
      // question can never come back after the person has answered it - the
      // loop the form was built to end stays ended.
      const evidenceGoal =
        goalRef.current?.evidence && goalRef.current.intent === "log-work"
          ? goalRef.current
          : null;
      const draft = evidenceGoal
        ? worklogDraftFromEvidence({
            said: evidenceGoal.said,
            evidence: evidenceGoal.evidence,
            today: todayIso(),
            latest: text,
          })
        : extractWorkLog(text, todayIso());
      // A photo-led log is a deliberate request to attach evidence, so the
      // flow opens even with nothing parsed — the short text stays required
      // inside it. A TYPED sentence with no signal still gets the one clarify
      // question rather than a form nobody asked for.
      //
      // `explicit` is the same escape hatch for a sentence that ASKED for the
      // journal ("Užpildyk darbo žurnalą") or for the log-work chip / the
      // journal page's hand-off. Those are decisions, not vague mentions: the
      // clarify question answered them with "which day and how long did you
      // work?", and asking again returned the identical sentence — the loop a
      // real tester reported, which made the journal unfillable because chat
      // is its ONLY intake (owner audit §6.1). Opening the flow asks for the
      // same facts in fields that can actually be submitted. Same flow, same
      // `createJournalEntry` — no second intake path.
      if (!draft.hasSignal && !opts?.photoFirst && !opts?.explicit) {
        // Data unclear → ask ONE concrete question (brief §3).
        assistant(labels.clarifyWorkLog);
        return;
      }
      // THE REQUEST IS NOT THE WORK (production 2026-09-06): "Užpildyk darbo
      // žurnalą" opened the flow with the request sentence as the entry's
      // evidence, and two taps later it was persisted as `original_text`.
      // Such a META REQUEST opens the flow with the evidence field EMPTY and
      // asks what was done; the server schema refuses it even if typed back.
      //
      // Judged on the DRAFT, and blanked ONLY for a meta request (owner P0
      // 2026-09-23). It used to be judged on the raw `text` and blanked for
      // anything short of "ok": a chip or paperclip open (text "") threw away
      // the notes the evidence goal had composed from everything the person
      // said, and "Šiandien buvau objekte" arrived as an empty field — text
      // the server would have taken, gone before the person saw it.
      const readiness = journalDraftReadiness(draft.notes);
      const isRequest = readiness === "meta-request";
      if (isRequest) {
        assistant(t("journalAskWhatYouDid"));
      }
      pushEmbed(
        <WorkerWorkLogFlow
          draft={isRequest ? { ...draft, notes: "" } : draft}
          locale={locale}
          labels={workLogLabels}
          photoFirst={opts?.photoFirst ?? false}
          initialFile={opts?.file ?? null}
          reviewedContext={opts?.reviewedContext}
          voice={
            opts?.voice ??
            (turnOriginRef.current === "voice" ? (voiceProvenanceRef.current ?? undefined) : undefined)
          }
          onRegisterAttachSink={attachSinksRef.current.register}
          // After a work log lands, the person SEES their card change
          // (owner audit §5.1 "matoma po darbo įrašo atnaujinimo"): the
          // canonical Player Card re-renders with the just-strengthened
          // record — the real payoff of logging work, not a generic menu.
          onClose={() => startPlayerCardRef.current({ intro: labels.playerCardAfterLog })}
          // The entry exists now: the work-log goal is finished. A later
          // "ne 5, o 6" is a correction of THIS entry (correct-work), not a
          // continuation that would open a second one (2026-09-29).
          onSaved={() => {
            if (goalRef.current?.intent === "log-work") goalRef.current = null;
          }}
        />,
      );
    },
    [assistant, pushEmbed, locale, workLogLabels, labels.clarifyWorkLog, labels.playerCardAfterLog, t],
  );

  /**
   * Voice hand-off (W5 slice 2). The voice surface stores the worker-REVIEWED
   * transcript under a read-once sessionStorage key. Chat-first intake means
   * the CHAT consumes it: the transcript appears as the worker's own visible
   * turn, then the SAME deterministic work-log flow runs on it (preview +
   * explicit confirm + createJournalEntry — no second write path). An unclear
   * transcript gets the one clarify question and the text stays on screen.
   */
  /**
   * Journal → chat hand-off (real-user acceptance). The Work Journal page has
   * no composer by design (chat-first intake, owner audit §6.1), so its
   * "record work" CTA navigates here. Landing on the GENERIC greeting is what
   * the tester described as being thrown back to the first page: they pressed
   * the journal's own fill button and arrived somewhere that said nothing
   * about the journal. `?intent=log-work` makes the hand-off land IN the
   * work-log flow, so the navigation reads as continuing one task instead of
   * losing it.
   *
   * Consumed once per mount, then stripped from the URL so a later Back /
   * refresh does not silently re-open the flow over the user's conversation.
   */
  const logWorkIntentConsumedRef = useRef(false);
  useEffect(() => {
    if (logWorkIntentConsumedRef.current) return;
    if (!auth?.profile || identity !== "person") return;
    let wanted = false;
    try {
      wanted =
        new URLSearchParams(window.location.search).get("intent") ===
        "log-work";
    } catch {
      wanted = false;
    }
    if (!wanted) return;
    logWorkIntentConsumedRef.current = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("intent");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* URL cleanup is cosmetic — never block the flow on it. */
    }
    startWorkLog("", { explicit: true });
  }, [auth?.profile, identity, startWorkLog]);

  useEffect(() => {
    if (script || !auth?.profile || identity !== "person" || !displayedThread) return;
    let draft: string | null;
    try {
      draft = window.sessionStorage.getItem(VOICE_TRANSCRIPT_DRAFT_KEY);
    } catch {
      return;
    }
    if (!draft) return;
    const { profileId, workspaceId } = displayedThread;
    const handoff = decodeVoiceHandoff(draft, profileId, workspaceId);
    if (!handoff) {
      try { window.sessionStorage.removeItem(VOICE_TRANSCRIPT_DRAFT_KEY); } catch { /* unavailable */ }
      return;
    }
    // A cached layout can outlive a session change in another tab. Check
    // just the displayed IDs before using any words. A later visit may retry
    // a failed read. Never clear a newer draft or use a late response.
    let cancelled = false;
    void isCurrentConversationContext(displayedThread).then((current) => {
      if (cancelled || !current) return;
      try {
        if (window.sessionStorage.getItem(VOICE_TRANSCRIPT_DRAFT_KEY) !== draft) return;
        window.sessionStorage.removeItem(VOICE_TRANSCRIPT_DRAFT_KEY);
      } catch {
        return;
      }
      const text = handoff.text;
      user(text);
      startWorkLog(text, { voice: {
        language: handoff.language, disclosureVersion: handoff.disclosureVersion,
      }, reviewedContext: displayedThread });
    }).catch(() => { /* Keep the same-person draft on a transient read failure. */ });
    return () => { cancelled = true; };
  }, [script, auth?.profile, identity, displayedThread, user, startWorkLog]);

  /**
   * The ONE work-context readback (Context Intelligence, rebuild phase 3):
   * the canonical calendar projection PLUS the deterministic context — real
   * conflicts, overdue deadlines, and at most two rule-based next-step
   * suggestions rendered through the EXISTING chip mechanisms. The full
   * calendar stays one tap away; the chat never grows a second calendar view.
   *
   * W3 calendar slice: the chat EXPLAINS (the sentence) and the panel SHOWS —
   * the same `?result=` mechanism rows 1 and 5 use, reading the same
   * projection. One calculation, two presentations, zero new routes.
   */
  const startAgenda = useCallback(() => {
    setTyping(true);
    loadContextBrief(locale)
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "summary") {
          const chips: ChoiceChip[] = res.suggestions.map((s) =>
            s.kind === "overdue-tasks"
              ? { id: "link:/dashboard/tasks", label: labels.chipTasks }
              : s.kind === "log-today"
                ? { id: "logwork", label: labels.chipLogWork }
                : {
                    // The server bound the day to its deadlines' organization (round 9).
                    id: `link:${s.href}`,
                    label: labels.navCalendar,
                  },
          );
          assistant(
            res.text,
            chips.length > 0 ? chips : undefined,
          );
          // The panel holds the CURRENT visual plan while the thread keeps
          // the sentence — same split as the player card (row 1).
          openResultRef.current("calendar");
        } else {
          assistant(labels.calendarHint);
        }
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.calendarHint);
      }));
  }, [plan, assistant, locale, labels.calendarHint, labels.chipTasks, labels.chipLogWork, labels.navCalendar]);

  /** Late-bound self-reference so one chip case can reuse another's behaviour
   *  without a second copy of it (same pattern as `startProfileSummaryRef`). */
  /**
   * THE AGENCY BRIDGE, OPERATED FROM THE CONVERSATION (real recruiter pilot,
   * 2026-09-04).
   *
   * NATURAL LANGUAGE → INTENT (router) → ACTIVE CONTEXT (identity +
   * agencyWorkspace, both server-resolved) → ALREADY-KNOWN DATA (the sentence's
   * e-mail, the roster, the shared requests) → ONE MISSING QUESTION (the
   * inline form) → AUTHORIZATION (dispatcher role gate + `owns_company` in
   * SQL) → CANONICAL EXECUTOR → REAL ROW → READBACK IN WORDS → NEXT CHIPS.
   *
   * Nothing here writes: the writes are the registered actions
   * (`agency.invite-client`, `company.invite-worker`,
   * `agency.propose-candidate`) behind the ONE dispatcher; the reads are the
   * agency bridge adapter over the same canonical reads the company page
   * renders. The workspace stays one chip away, never a mandatory stop.
   */
  const agencyRosterRef = useRef<readonly AgencyChatRosterWorker[]>([]);
  const agencyChips: ChoiceChip[] = useMemo(
    () => [
      { id: "f:agency.invite-client", label: labels.chipInviteClient },
      { id: "agency:demand", label: labels.chipClientDemand },
      { id: "agency:progress", label: labels.chipProposalStatus },
    ],
    [labels.chipInviteClient, labels.chipClientDemand, labels.chipProposalStatus],
  );
  const agencyFollowup = useCallback(() => {
    assistant(labels.agencyNext, agencyChips);
  }, [assistant, labels.agencyNext, agencyChips]);
  /** "You can do that as your company" — the person holds the company role
   *  but stands in the personal space: offer the real workspaces (the SAME
   *  membership-validated switch the `ws:` chips already run). */
  const workspaceChips: ChoiceChip[] = useMemo(
    () =>
      (auth?.workspaces ?? [])
        .filter((w) => w.kind === "organization")
        .slice(0, 3)
        .map((w) => ({ id: `ws:${w.id}`, label: workspaceLabelOf(w) })),
    [auth?.workspaces, workspaceLabelOf],
  );
  /** Late-bound copy for callbacks declared above this point. */
  const workspaceChipsRef = useRef<ChoiceChip[]>([]);
  workspaceChipsRef.current = workspaceChips;

  const openProposeForm = useCallback(
    (shareId: string) => {
      const roster = agencyRosterRef.current;
      if (roster.length === 0) {
        assistant(labels.agencyRosterEmpty, [
          { id: "f:company.invite-worker", label: labels.chipInviteCandidate },
        ]);
        return;
      }
      trackFunnel(FUNNEL_EVENTS.chatMissingDataAsked, {
        surface: "chat",
        step: "agency.propose-candidate",
        role_context: "agency",
      });
      openForm(
        agencyProposeCandidateForm(shareId, roster),
        agencyFollowup,
        labels.chipProposalStatus,
        undefined,
        () => assistant(labels.agencyProposeDone),
      );
    },
    [assistant, labels.agencyRosterEmpty, labels.chipInviteCandidate, labels.chipProposalStatus, labels.agencyProposeDone, openForm, agencyFollowup],
  );

  const startAgencyBridge = useCallback(
    (mode: "demand" | "progress" | "propose") => {
      setTyping(true);
      loadAgencyBridgeForChat()
        .then(plan.bindRead((res) => {
          setTyping(false);
          if (res.kind === "not-agency") {
            assistant(labels.agencyNotAgencyWorkspace, [
              { id: `link:${res.hubHref}`, label: labels.chipCompanyHub },
            ]);
            return;
          }
          if (res.kind !== "ok") {
            assistant(labels.agencyUnavailable, [
              { id: `link:${res.kind === "no-company" ? "/dashboard/company" : res.hubHref}`, label: labels.chipCompanyHub },
            ]);
            return;
          }
          agencyRosterRef.current = res.roster;
          if (mode === "progress") {
            if (res.progress.length === 0) {
              assistant(labels.agencyProposalsNone, [
                { id: "agency:demand", label: labels.chipClientDemand },
                { id: "f:agency.invite-client", label: labels.chipInviteClient },
              ]);
              return;
            }
            const lines = res.progress.map(
              (p) =>
                `• ${p.title} — ${p.workerLabel} · ${p.stageLabel}${p.decisionLabel ? ` · ${p.decisionLabel}` : ""}`,
            );
            assistant([labels.agencyProposalsIntro, ...lines].join("\n"), [
              { id: "agency:demand", label: labels.chipClientDemand },
              { id: `link:${res.hubHref}`, label: labels.chipCompanyHub },
            ]);
            return;
          }
          // THE CLIENTS THEMSELVES first (AGENCY loop walk 2026-09-29): the
          // partners page lists each connection by its invited address and
          // status; the chat says the same before the needs.
          const clientsLine =
            res.connections.length > 0
              ? labels.agencyClientsLine.replace(
                  "{list}",
                  res.connections
                    .map((c) => `${isOpenNeedConnection(c.invitedEmail) ? labels.agencyClientOpenNeed : c.invitedEmail} (${c.status === "active" ? labels.agencyClientActive : labels.agencyClientPending})`)
                    .join(", "),
                )
              : null;
          if (res.shared.length === 0) {
            assistant([clientsLine, labels.agencyClientDemandNone].filter(Boolean).join("\n"), [
              { id: "f:agency.invite-client", label: labels.chipInviteClient },
              { id: "agency:progress", label: labels.chipProposalStatus },
            ]);
            return;
          }
          if (mode === "propose" && res.shared.length === 1) {
            openProposeForm(res.shared[0].shareId);
            return;
          }
          const lines = res.shared.map((r) => `• ${r.title}`);
          assistant(
            [...(mode === "propose" || !clientsLine ? [] : [clientsLine]), mode === "propose" ? labels.agencyProposeAsk : labels.agencyClientDemandIntro, ...lines].join("\n"),
            res.shared.slice(0, 3).map((r) => ({
              id: `agency-propose:${r.shareId}`,
              label: `${labels.chipProposeFor}: ${r.title}`,
            })),
          );
        }))
        .catch(plan.bindRead(() => {
          setTyping(false);
          assistant(labels.agencyUnavailable, [
            { id: "link:/dashboard/company", label: labels.chipCompanyHub },
          ]);
        }));
    },
    [plan, assistant, labels, openProposeForm],
  );

  /** Identity gate shared by the agency reads: the company identity asks the
   *  adapter (which answers "not an agency" honestly); an employer-capable
   *  person in the personal space is offered the real switch; everyone else
   *  gets the context-aware fallback. */
  const runAgencyRead = useCallback(
    (mode: "demand" | "progress" | "propose") => {
      if (identity === "company") {
        startAgencyBridge(mode);
      } else if (canActAsEmployer && workspaceChips.length > 0) {
        withTyping(() => assistant(labels.agencySwitchHint, workspaceChips));
      } else {
        withTyping(() => answerNeedsOrganization());
      }
    },
    [identity, canActAsEmployer, workspaceChips, startAgencyBridge, withTyping, assistant, labels.agencySwitchHint, answerNeedsOrganization],
  );

  /** "Noriu pakviesti klientą" / "pakviesk darbuotoją": the ONE missing fact
   *  is the e-mail — asked once, or pre-filled when the sentence carried it;
   *  the inline form is the confirmation; the readback names the REAL state. */
  /** F2 — "sukurk projektą Roterdame": the SITE as a project object, by
   *  sentence. Company identity only (a person in their personal space gets
   *  the workspace hint, never a wrong-audience form); the city the sentence
   *  named pre-fills the form — visible, editable, still confirmed. */
  const startCreateProject = useCallback(
    (sentence: string) => {
      if (identity !== "company") {
        if (canActAsEmployer && workspaceChips.length > 0) {
          assistant(labels.agencySwitchHint, workspaceChips);
        } else {
          answerNeedsOrganization();
        }
        return;
      }
      const city = structureValueStatement(sentence).city ?? "";
      const title = projectTitleFromSentence(sentence) ?? "";
      const prefill = { ...(title ? { title } : {}), ...(city ? { city } : {}) };
      assistant(labels.projectCreateIntro);
      openForm(
        "company.create-project",
        undefined,
        undefined,
        title || city ? prefill : undefined,
        // PROJECT AFTER CREATION (owner contract §11 seed): the new project
        // opens in the panel — its real (empty) roster and the assignment
        // controls — so people are assigned right where the project was
        // just named. Same panel the "projects" chip opens; no id → the list.
        (res) => {
          const id = typeof res.data?.projectId === "string" ? res.data.projectId : null;
          assistant(labels.projectCreatedNext);
          if (id) selectProjectRef.current(id);
          else handleChipRef.current({ id: "projects", label: "" });
        },
      );
    },
    [identity, canActAsEmployer, workspaceChips, assistant, labels.agencySwitchHint, labels.projectCreateIntro, labels.projectCreatedNext, openForm, answerNeedsOrganization],
  );

  /** PROGRESS (§11): a stage moved to a real status — the SAME token-confirmed
   *  dispatch every write uses, over the operations page's own stage action.
   *  Reached by sentence ("etapas pamatai baigtas") and by the stage row's
   *  control in the panel; the project re-opens so the stages show the change. */
  const runStageStatus = useCallback(
    (projectId: string | null, stageId: string, status: StageStatus, blockedReason?: string) => {
      setTyping(true);
      const input = { stageId, status, blockedReason: blockedReason ?? null };
      prepareConfirmationAction("company.update-stage-status", input)
        .then((prep) => {
          // `reversible_write` needs no token: the dispatcher honestly answers
          // `no_confirmation_needed` and the write proceeds without one. Any
          // other refusal is a real one (prod defect 2026-09-04, stage walk).
          if (!prep.ok && prep.code !== "no_confirmation_needed") {
            setTyping(false);
            assistant(labels.stageFailed);
            return;
          }
          return dispatchWorkerAction("company.update-stage-status", input, {
            locale,
            confirmationToken: prep.ok ? prep.token : undefined,
            expectedWorkspaceId,
          }).then((res) => {
            if (answeredStaleContext(res)) return;
            setTyping(false);
            assistant(
              res.ok
                ? status === "done"
                  ? labels.stageDone
                  : status === "blocked"
                    ? labels.stageBlocked
                    : labels.stageStarted
                : labels.stageFailed,
            );
            if (projectId) selectProjectRef.current(projectId);
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.stageFailed);
        });
    },
    [assistant, locale, labels.stageDone, labels.stageBlocked, labels.stageStarted, labels.stageFailed, expectedWorkspaceId, answeredStaleContext],
  );

  /** The team names of a move sentence; a team whose name could not be read
   *  is said as an unnamed team, never dropped. */
  const moveTeamNames = useCallback(
    (teams: readonly (string | null)[]) => [...new Set(teams.map((n) => n ?? t("moveTeamUnnamed")))].join(", "),
    [t],
  );

  /** The door to a move's source project, named by the project's title as
   *  the what-if read it (the confirm chip carries ids only). */
  const moveSourceTitles = useRef(new Map<string, string>());
  const moveSourceChip = useCallback(
    (projectId: string, title: string) => ({
      id: `link:/dashboard/projects/${projectId}`,
      label: `${labels.chipOpenProjectPrefix}: ${title}`,
    }),
    [labels.chipOpenProjectPrefix],
  );

  /** §11 WHAT-IF (owner contract 2026-09-04): the consequences of moving ONE
   *  person from project X to project Y, from the operations centre's own
   *  reads, shown BEFORE anything changes. Only the confirm chip (strong
   *  tier, token) commits — assign to Y, then end X, both canonical. */
  const runMoveWhatIf = useCallback(
    (workerProfileId: string, fromProjectId: string, toProjectId: string) => {
      setTyping(true);
      loadProjectMoveWhatIfForChat({ workerProfileId, fromProjectId, toProjectId })
        .then((res) => {
          setTyping(false);
          if (res.kind === "via-team-only") {
            // On the source only through a team: no move is offered; the team
            // assignment is changed on the project page.
            assistant(t("moveViaTeamOnly", { name: res.workerName, from: res.fromTitle, team: moveTeamNames(res.teams) }), [
              moveSourceChip(res.fromProjectId, res.fromTitle),
            ]);
            return;
          }
          if (res.kind !== "ok") {
            assistant(res.kind === "not-found" ? labels.moveNotFound : labels.projectsUnavailable, [{ id: "projects", label: labels.chipProjects }]);
            return;
          }
          const w = res.whatIf;
          moveSourceTitles.current.set(w.from.projectId, w.from.title);
          const out: string[] = [
            t("moveWhatIfTitle", { name: w.workerName, from: w.from.title, to: w.to.title }),
            t("moveFromLine", { from: w.from.title, before: w.from.headcountBefore, after: w.from.headcountAfter ?? "—", tasks: w.from.openTasksForWorker, checked: w.from.readinessChecked, total: w.from.readinessTotal }),
            t("moveToLine", { to: w.to.title, before: w.to.headcountBefore, after: w.to.headcountAfter, total: w.to.readinessTotal }),
          ];
          // Team rows unread: whether they stay is said as not known.
          if (w.from.staysViaTeams === null) out.push(t("moveTeamUnknownLine", { from: w.from.title }));
          else if (w.from.staysViaTeams.length > 0) out.push(t("moveStaysViaTeamLine", { from: w.from.title, team: moveTeamNames(w.from.staysViaTeams) }));
          if (w.countryChanges) out.push(t("moveCountryLine", { from: w.from.country ?? "—", to: w.to.country ?? "—" }));
          if (!w.to.startDate || !w.to.endDate) out.push(t("moveNoDatesLine", { to: w.to.title }));
          else if (w.to.unavailabilitySpans === null) out.push(t("moveAvailabilityUnknownLine"));
          else if (w.to.unavailabilitySpans > 0) out.push(t("moveAvailabilityLine", { count: w.to.unavailabilitySpans, start: w.to.startDate, end: w.to.endDate }));
          else out.push(t("moveAvailabilityFreeLine", { to: w.to.title }));
          out.push(t("moveOnlyConfirmLine"));
          assistant(out.join("\n"), [
            { id: `move-confirm:${w.workerProfileId}:${w.from.projectId}:${w.to.projectId}`, label: labels.moveConfirmChip },
            { id: "projects", label: labels.moveCancelChip },
          ]);
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.projectsUnavailable);
        });
    },
    [assistant, t, labels.moveNotFound, labels.projectsUnavailable, labels.chipProjects, labels.moveConfirmChip, labels.moveCancelChip, moveTeamNames, moveSourceChip],
  );

  /** The confirmed commit — strong tier: a fresh token, then the ONE
   *  dispatcher runs `company.move-worker` (assign to Y, then end X). The
   *  answer is the executor's: a half-done move is said as such. */
  const runMoveCommit = useCallback(
    (workerProfileId: string, fromProjectId: string, toProjectId: string) => {
      setTyping(true);
      const input = { workerProfileId, fromProjectId, toProjectId };
      // Refused, at prepare or at confirm. Only through a team (the standing
      // changed since the what-if): said as that, with the door to the source
      // project by its title; nothing was written. A title the what-if did
      // not leave is read again by the what-if itself.
      const refused = (code: string | undefined) => {
        const viaTeamOnly = code === "via_team_only";
        const title = viaTeamOnly ? moveSourceTitles.current.get(fromProjectId) : undefined;
        if (viaTeamOnly && !title) {
          runMoveWhatIf(workerProfileId, fromProjectId, toProjectId);
          return;
        }
        setTyping(false);
        if (title) assistant(t("moveViaTeamOnlyNow"), [moveSourceChip(fromProjectId, title)]);
        else assistant(labels.moveFailed);
      };
      prepareConfirmationAction("company.move-worker", input)
        .then((prep) => {
          if (!prep.ok && prep.code !== "no_confirmation_needed") {
            refused(prep.code);
            return;
          }
          return dispatchWorkerAction("company.move-worker", input, {
            locale,
            confirmationToken: prep.ok ? prep.token : undefined,
            expectedWorkspaceId,
          }).then((res) => {
            if (answeredStaleContext(res)) return;
            if (!res.ok) {
              refused(res.code);
              return;
            }
            setTyping(false);
            // `stillViaTeams`: the teams that keep the person on the source;
            // null = the team rows were not read, said as not known.
            const data = res.data as { ended?: boolean; stillViaTeams?: readonly (string | null)[] | null } | undefined;
            const ended = data?.ended === true;
            const teams = ended ? data?.stillViaTeams : undefined;
            const still =
              teams === null
                ? `\n${t("moveStillViaTeamUnknown")}`
                : teams && teams.length > 0
                  ? `\n${t("moveStillViaTeam", { team: moveTeamNames(teams) })}`
                  : "";
            assistant((ended ? t("moveDone") : t("moveDonePartial")) + still);
            offerKeep(toProjectId, workerProfileId, res.data);
            selectProjectRef.current(toProjectId);
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.moveFailed);
        });
    },
    [assistant, locale, t, labels.moveFailed, expectedWorkspaceId, answeredStaleContext, offerKeep, moveTeamNames, moveSourceChip, runMoveWhatIf],
  );

  /** "perkelk Joną į projektą Y": the person and the destination are
   *  resolved against the company's REAL projects and active assignments;
   *  what the sentence leaves open is asked with chips built from those rows.
   *  Company identity only. */
  const startMoveWorker = useCallback(
    (sentence: string, picked?: { workerProfileId: string; fromProjectId: string }) => {
      if (identity !== "company") {
        if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
        else answerNeedsOrganization();
        return;
      }
      setTyping(true);
      loadProjectMoveOptionsForChat()
        .then((res) => {
          setTyping(false);
          if (res.kind !== "ok") {
            assistant(res.kind === "no-company" ? labels.projectsNoCompany : labels.projectsUnavailable);
            return;
          }
          if (res.projects.length < 2 || res.workers.length === 0) {
            assistant(labels.moveNoOptions, [{ id: "projects", label: labels.chipProjects }]);
            return;
          }
          const lower = sentence.toLowerCase();
          const nameHit = (name: string) => {
            const n = name.toLowerCase().trim();
            if (n.length >= 3 && lower.includes(n)) return true;
            const first = n.split(/\s+/)[0] ?? "";
            return first.length >= 3 && new RegExp(`(^|[^\\p{L}])${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(lower);
          };
          const who = picked
            ? res.workers.filter((w) => w.workerProfileId === picked.workerProfileId && w.projectId === picked.fromProjectId)
            : res.workers.filter((w) => nameHit(w.name));
          const dest = res.projects.filter((p) => p.title.length >= 3 && lower.includes(p.title.toLowerCase()));
          if (who.length === 1) {
            const from = who[0];
            const targets = dest.filter((p) => p.projectId !== from.projectId);
            if (targets.length === 1) {
              runMoveWhatIf(from.workerProfileId, from.projectId, targets[0].projectId);
              return;
            }
            const others = res.projects.filter((p) => p.projectId !== from.projectId).slice(0, 4);
            assistant(t("moveAskProject", { name: from.name }), others.map((p) => ({ id: `move:${from.workerProfileId}:${from.projectId}:${p.projectId}`, label: `${labels.chipMovePrefix}: ${p.title}` })));
            return;
          }
          const candidates = (who.length > 1 ? who : res.workers).slice(0, 4);
          assistant(labels.moveAskWorker, candidates.map((w) => ({ id: `move-who:${w.workerProfileId}:${w.projectId}`, label: `${w.name} (${w.projectTitle})` })));
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.projectsUnavailable);
        });
    },
    [identity, canActAsEmployer, workspaceChips, assistant, labels, t, runMoveWhatIf, answerNeedsOrganization],
  );

  /** "Kokius kandidatus pasiūlė agentūra?" — the offers on the company's OWN
   *  demands, from the SAME reads the scouting page renders; each open offer
   *  carries its accept / decline chip. An agency workspace asking this
   *  means its own proposals — routed there, never guessed. */
  /**
   * The CLIENT's other two bridge edges by chip (2026-09-19): accept /
   * decline an agency's invitation, share a need with a connected agency.
   * Each chip carries ids only; the dispatcher's token + the RPC's own
   * ownership checks are the authority — exactly the partners page's forms.
   */
  const runClientBridgeWrite = useCallback(
    (
      actionId: "company.accept-connection" | "company.decline-connection" | "company.share-request",
      input: { connectionId: string; requestId?: string },
      done: string,
    ) => {
      setTyping(true);
      prepareConfirmationAction(actionId, input)
        .then((prep) => {
          if (!prep.ok) {
            setTyping(false);
            assistant(labels.bridgeActionFailed);
            return;
          }
          return dispatchWorkerAction(actionId, input, { locale, confirmationToken: prep.token, expectedWorkspaceId }).then((res) => {
            if (answeredStaleContext(res)) return;
            setTyping(false);
            assistant(res.ok ? done : labels.bridgeActionFailed, [
              { id: "link:/dashboard/company/partners", label: labels.chipCompanyHub },
            ]);
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.bridgeActionFailed);
        });
    },
    [assistant, locale, labels.bridgeActionFailed, labels.chipCompanyHub, expectedWorkspaceId, answeredStaleContext],
  );

  const startClientBridge = useCallback(() => {
    if (identity !== "company") {
      if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
      else answerNeedsOrganization();
      return;
    }
    setTyping(true);
    loadClientBridgeForChat()
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind !== "ok") {
          assistant(labels.agencyUnavailable, [
            { id: `link:${res.kind === "no-company" ? "/dashboard/company/partners" : res.partnersHref}`, label: labels.chipCompanyHub },
          ]);
          return;
        }
        if (res.invites.length === 0 && res.shareable.length === 0) {
          assistant(labels.clientBridgeNone, [
            { id: `link:${res.partnersHref}`, label: labels.chipCompanyHub },
          ]);
          return;
        }
        const lines: string[] = [];
        const chips: { id: string; label: string }[] = [];
        if (res.invites.length > 0) {
          lines.push(labels.clientBridgeInvitesIntro, ...res.invites.map((i) => `• ${i.agencyName}`));
          for (const i of res.invites) {
            chips.push({ id: `connection-accept:${i.connectionId}`, label: `${labels.chipConnectionAccept}: ${i.agencyName}` });
            chips.push({ id: `connection-decline:${i.connectionId}`, label: `${labels.chipConnectionDecline}: ${i.agencyName}` });
          }
        }
        if (res.shareable.length > 0) {
          lines.push(labels.clientBridgeShareIntro, ...res.shareable.map((r) => `• ${r.demandTitle} → ${r.agencyName}`));
          for (const r of res.shareable) {
            chips.push({ id: `share-request:${r.connectionId}:${r.requestId}`, label: `${labels.chipShareRequest}: ${r.demandTitle} → ${r.agencyName}` });
          }
        }
        assistant(lines.join("\n"), chips);
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.agencyUnavailable, [
          { id: "link:/dashboard/company/partners", label: labels.chipCompanyHub },
        ]);
      }));
  }, [plan, identity, canActAsEmployer, workspaceChips, assistant, labels, answerNeedsOrganization]);

  const startClientOffers = useCallback(() => {
    if (identity !== "company") {
      if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
      else answerNeedsOrganization();
      return;
    }
    if (agencyWorkspace) {
      handleChipRef.current({ id: "agency:progress", label: "" });
      return;
    }
    setTyping(true);
    const { bindRead } = planRef.current!;
    loadClientOffersForChat()
      .then(bindRead((res) => {
        setTyping(false);
        if (res.kind !== "ok") {
          assistant(labels.agencyUnavailable, [{ id: "candidates", label: labels.chipCandidates }]);
          return;
        }
        // A read that did not answer is not "nobody offered" (decision 0022):
        // say which part could not be read.
        const unreadLines = [
          ...(res.offersUnreadable ? [labels.clientOffersUnavailable] : []),
          ...(res.teamOffersUnreadable ? [labels.teamOffersUnavailable] : []),
        ];
        if (res.offers.length === 0 && res.teamOffers.length === 0 && unreadLines.length > 0) {
          assistant(unreadLines.join("\n"), [{ id: "candidates", label: labels.chipCandidates }]);
          return;
        }
        if (res.offers.length === 0 && res.teamOffers.length === 0) {
          assistant(labels.clientOffersNone, [
            { id: "candidates", label: labels.chipCandidates },
            { id: "team-offer-mine", label: labels.chipOfferOurs },
          ]);
          return;
        }
        const lines = res.offers.map((o) => `• ${o.demandTitle} — ${o.agencyName}${o.note ? ` · ${o.note}` : ""}`);
        // Brigades / companies offered against the same needs (2026-10-11):
        // team-level only. Agreeing is agreed in principle; "write" opens the
        // negotiation thread with the person who made the offer.
        const teamLines = res.teamOffers.map(
          (o) =>
            `• ${o.demandTitle} — ${o.teamName}${o.status === "offered" ? "" : ` · ${labels.teamOfferStatusAgreed}`}`,
        );
        const text = [
          ...(lines.length > 0 ? [labels.clientOffersIntro, ...lines] : []),
          ...(teamLines.length > 0 ? [labels.teamOffersIntro, ...teamLines] : []),
          // Some offers were read, but not every need's: say so.
          ...unreadLines,
        ].join("\n");
        assistant(text, [
          ...res.offers.slice(0, 3).flatMap((o) => [
            { id: `offer-accept:${o.offerId}`, label: `${labels.chipOfferAccept}: ${o.demandTitle}` },
            { id: `offer-decline:${o.offerId}`, label: `${labels.chipOfferDecline}: ${o.demandTitle}` },
          ]),
          ...res.teamOffers.slice(0, 3).flatMap((o) => [
            ...(o.status === "offered"
              ? [
                  { id: `team-offer-agree:${o.offerId}`, label: `${labels.chipTeamOfferAgree}: ${o.teamName}` },
                  { id: `team-offer-decline:${o.offerId}`, label: `${labels.chipOfferDecline}: ${o.teamName}` },
                ]
              : []),
            { id: `team-offer-thread:${o.offerId}:${o.requestId}`, label: `${labels.chipTeamOfferThread}: ${o.teamName}` },
          ]),
        ]);
      }))
      .catch(bindRead(() => {
        setTyping(false);
        assistant(labels.agencyUnavailable, [{ id: "candidates", label: labels.chipCandidates }]);
      }));
  }, [identity, canActAsEmployer, workspaceChips, agencyWorkspace, assistant, labels, answerNeedsOrganization]);

  /** "Turiu naują A1 iki 2027-03" — a document RECORDED by sentence (owner
   *  contract §12/§14). The form is built from the canonical catalogues per
   *  turn; what the sentence said (type, valid-until) pre-fills it — visible,
   *  editable, confirmed. After the save the readiness answer re-runs, so the
   *  person sees the gap close (or not). Person identity only. */
  /**
   * ONE GROUPED CONFIRMATION, not four forms (owner P0 2026-09-22 §1).
   *
   * Every row shows the person's OWN words — `statedAs` — rather than a
   * catalogue label they did not use. That is provenance, it is locale-neutral,
   * and it cannot put a word in their mouth. The canonical slug rides along for
   * the write; it is never what the sentence claims to have understood.
   *
   * NOTHING IS PERSISTED HERE. The chips open the EXISTING canonical surfaces
   * — the profile (where `profile_skill_claims` are confirmed and saved as
   * `self_declared`), the work-history form, and the SAME `add-document:<type>`
   * chip the projects answer already uses. No second store, no second write.
   *
   * THE CREDENTIAL IS A CLAIM. Its line says so in words: until the document
   * is added it stays self-declared, not a verified qualification. The owner's
   * rule, on the one screen where a person might otherwise believe otherwise.
   */
  const presentCompoundStatement = useCallback(
    (reading: ReturnType<typeof readCompoundStatement>) => {
      const lines: string[] = [t("compoundStatement.intro")];
      const chips: ChoiceChip[] = [];
      let credentialSlug: string | null = null;

      for (const fact of reading.facts) {
        if (fact.kind === "experience") {
          lines.push(
            t("compoundStatement.lineExperience", {
              value: fact.statedAs,
              years: fact.years ?? 0,
            }),
          );
          continue;
        }
        if (fact.kind === "credential") {
          credentialSlug = fact.canonicalSlug;
          lines.push(t("compoundStatement.lineCredential"));
          continue;
        }
        lines.push(
          t(
            fact.kind === "profession"
              ? "compoundStatement.lineProfession"
              : "compoundStatement.lineSkill",
            { value: fact.statedAs },
          ),
        );
      }

      // The honesty footer applies to EVERY row, not only the credential.
      lines.push(t("compoundStatement.selfDeclared"));

      const kinds = new Set(reading.facts.map((f) => f.kind));
      if (kinds.has("profession") || kinds.has("skill")) {
        chips.push({ id: "link:/dashboard/profile", label: t("compoundStatement.chipProfile") });
      }
      if (kinds.has("experience")) {
        chips.push({ id: "f:worker.add-work-history", label: t("compoundStatement.chipExperience") });
      }
      if (credentialSlug) {
        // The EXISTING chip format: `add-document:<type>` opens the one
        // document flow with the type already chosen.
        chips.push({
          id: `add-document:${credentialSlug}`,
          label: t("compoundStatement.chipDocument"),
        });
      }

      assistant(lines.join("\n"), chips.length > 0 ? chips : undefined);
    },
    [assistant, t],
  );

  const startAddDocument = useCallback(
    (
      sentence: string,
      // `file`: the paperclip file the person said is this document. It goes
      // into the file embed of the record this form creates — never uploaded
      // before that record exists and the person presses the embed's submit.
      explicit?: { typeSlug?: string; thenReply?: ChatInboxThread; file?: File },
    ) => {
      if (identity !== "person") {
        assistant(labels.adminRouteHint, [{ id: "link:/dashboard/documents", label: labels.documentsChip }]);
        return;
      }
      setTyping(true);
      loadDocumentFormOptionsForChat()
        .then((opts) => {
          setTyping(false);
          if (opts.types.length === 0) {
            assistant(labels.documentAddUnavailable, [{ id: "documents-centre", label: labels.documentsChip }]);
            return;
          }
          const typeSlug = guessDocumentType(sentence);
          // An explicit type (the project-asks chip) wins over the sentence guess.
          const chosenSlug = explicit?.typeSlug ?? typeSlug;
          const validUntil = parseEndDate(sentence, todayIso(), null);
          const prefill: Record<string, string> = {};
          if (chosenSlug && opts.types.some((o) => o.value === chosenSlug)) prefill.typeSlug = chosenSlug;
          if (validUntil) prefill.validUntil = validUntil;
          assistant(labels.documentAddIntro);
          openForm(
            workerAddDocumentForm(opts.types, opts.countries),
            undefined,
            undefined,
            Object.keys(prefill).length > 0 ? prefill : undefined,
            (res) => {
              // §5.5 one backbone: the FILE is offered right here, over the
              // same write the documents page uses — only when that page's
              // file layer really answers for the row just recorded.
              const data = res.data ?? {};
              const savedSlug = typeof data.typeSlug === "string" ? data.typeSlug : "";
              const savedCountry = typeof data.country === "string" && data.country !== "" ? data.country : null;
              // §11/§12 — the instruction that asked for this document: the
              // person may ANSWER it here, in their own words, sent only after
              // the confirm step (ChatMessageReply → the canonical sendMessage).
              // The chat never drafts the text for them (§7).
              const thenReply = explicit?.thenReply;
              const offerInstructionReply = () => {
                if (!thenReply) return;
                assistant(thenReply.counterpart ? labels.askReplyIntro.replace("{name}", thenReply.counterpart) : labels.askReplyIntroUnnamed);
                pushEmbed(<ChatMessageReply threads={[thenReply]} locale={locale} />);
              };
              const finishWithReadiness = () => {
                assistant(labels.documentAddDone);
                runWorkflow(() => runDocumentsReadiness());
                offerInstructionReply();
              };
              // A handed-over file with no file layer to take it is said out
              // loud — never silently dropped behind "document recorded".
              const sayFileNotAttached = () => {
                if (explicit?.file) assistant(labels.documentFileFailed);
              };
              if (savedSlug === "") {
                sayFileNotAttached();
                finishWithReadiness();
                return;
              }
              loadDocumentFileTargetForChat({ typeSlug: savedSlug, country: savedCountry })
                .then((target) => {
                  if (target.kind !== "ready") {
                    sayFileNotAttached();
                    finishWithReadiness();
                    return;
                  }
                  assistant(labels.documentFileOffer);
                  pushEmbed(
                    <DocumentFileEmbed
                      documentId={target.documentId}
                      labels={{
                        choose: labels.documentFileChoose,
                        submit: labels.documentFileSubmit,
                        uploading: labels.documentFileUploading,
                        skip: labels.documentFileSkip,
                        tooLarge: labels.documentFileTooLarge,
                        unsupported: labels.documentFileUnsupported,
                        failed: labels.documentFileFailed,
                      }}
                      onUploaded={() => {
                        assistant(labels.documentFileUploaded);
                        runWorkflow(() => runDocumentsReadiness());
                        offerInstructionReply();
                      }}
                      onSkip={finishWithReadiness}
                      initialFile={explicit?.file ?? null}
                      onRegisterAttachSink={attachSinksRef.current.register}
                    />,
                  );
                })
                .catch(() => {
                  sayFileNotAttached();
                  finishWithReadiness();
                });
            },
          );
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.documentAddUnavailable, [{ id: "documents-centre", label: labels.documentsChip }]);
        });
    },
    [identity, assistant, labels.adminRouteHint, labels.documentsChip, labels.documentAddUnavailable, labels.documentAddIntro, labels.documentAddDone, labels.documentFileOffer, labels.documentFileChoose, labels.documentFileSubmit, labels.documentFileUploading, labels.documentFileSkip, labels.documentFileUploaded, labels.documentFileTooLarge, labels.documentFileUnsupported, labels.documentFileFailed, labels.askReplyIntro, labels.askReplyIntroUnnamed, openForm, runWorkflow, pushEmbed, locale],
  );

  /** PROJECT → WORK (§11): "pridėk užduotį projektui: …" — the one form over
   *  the one task create, built from the company's real projects. What the
   *  sentence said pre-fills it (title after the colon, a written or spoken
   *  due day, a project it names); after the save the project re-opens so
   *  the pulse shows the task. Company identity only. */
  const startCreateTask = useCallback(
    (sentence: string) => {
      if (identity !== "company") {
        if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
        else answerNeedsOrganization();
        return;
      }
      setTyping(true);
      loadProjectsForResult()
        .then((res) => {
          setTyping(false);
          const projects = res.kind === "projects" ? res.projects.map((p) => ({ value: p.projectId, label: p.title })) : [];
          const colon = sentence.indexOf(":");
          const dueDate = parseEndDate(sentence, todayIso(), null) ?? parseStartDate(sentence, todayIso());
          // the deadline the sentence stated is its own field — not a title tail
          const rawTitle = colon >= 0 ? sentence.slice(colon + 1).trim() : "";
          const title = dueDate ? stripEndDatePhrase(rawTitle) : rawTitle;
          // The project the sentence NAMES — by its core words, only when
          // exactly one matches (2026-09-29: the whole stored title was required).
          const named = projectNamedInSentence(sentence, projects);
          const prefill: Record<string, string> = {};
          if (title) prefill.title = title.slice(0, 160);
          if (dueDate) prefill.dueDate = dueDate;
          if (named) prefill.projectId = named.value;
          assistant(labels.taskCreateIntro);
          openForm(
            companyCreateTaskForm(projects),
            undefined,
            undefined,
            Object.keys(prefill).length > 0 ? prefill : undefined,
            (done) => {
              const projectId = typeof done.data?.projectId === "string" ? done.data.projectId : null;
              assistant(labels.taskCreatedNext, [{ id: "link:/dashboard/tasks", label: labels.chipTasks }]);
              if (projectId) selectProjectRef.current(projectId);
            },
          );
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.projectsUnavailable);
        });
    },
    [identity, canActAsEmployer, workspaceChips, assistant, labels.agencySwitchHint, labels.taskCreateIntro, labels.taskCreatedNext, labels.chipTasks, labels.projectsUnavailable, openForm, answerNeedsOrganization],
  );

  /** CAPACITY (§11): "kas laisvas šią savaitę?" — the company's roster against
   *  approved absences (when, never why) for the next days, answered in the
   *  chat with the projects chip beside it. Company identity only. */
  /** §11 READINESS / §12 / §16: "kas trūksta projektui X?" — the people on
   *  the named live project with what each still needs, from the operations
   *  centre's OWN per-person read: the derived reason codes (name / declared
   *  skills / work evidence), the manager-kept checklist rows still needed or
   *  missing (labels verbatim), the rejected / expired rows, checked/total.
   *  Ends with the way forward: the operations page; people when there are
   *  none. Nothing is scored; nothing is written. Company identity only. */
  /** §14 EMPLOYER CONFIRMATION: what awaits the manager's confirmation — the
   *  inbox's own one-tap queue — and who is not reviewable yet. The chips run
   *  the SAME writes the inbox runs (confirm = approve the entry and verify
   *  the declared skills it proves; enable review = the membership RPC), then
   *  the same read again. Company identity only. */
  const lastConfirmRef = useRef<Extract<ConfirmWorkChatResult, { kind: "ok" }> | null>(null);
  const startConfirmWork = useCallback(
    (sentence: string) => {
      if (identity !== "company") {
        if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
        else answerNeedsOrganization();
        return;
      }
      setTyping(true);
      loadConfirmWorkForChat(sentence)
        .then((res) => {
          setTyping(false);
          if (res.kind === "no-company") {
            assistant(labels.projectsNoCompany);
            return;
          }
          if (res.kind !== "ok") {
            assistant(labels.confirmUnavailable);
            return;
          }
          lastConfirmRef.current = res;
          const lines: string[] = [];
          const chips: { id: string; label: string }[] = [];
          if (res.entries.length > 0) {
            lines.push(labels.confirmIntro.replace("{count}", String(res.entryTotal)));
            for (const e of res.entries) {
              lines.push(
                labels.confirmLine
                  .replace("{name}", e.workerName)
                  .replace("{date}", e.createdAt.slice(0, 10))
                  .replace("{text}", e.excerpt)
                  .replace("{skills}", String(e.skillsToConfirm.length)),
              );
            }
            for (const e of res.entries.slice(0, 4)) {
              chips.push({
                id: `confirm:${e.entryId}:${e.skillsToConfirm.map((s) => s.id).join(",")}`,
                label: labels.confirmChip.replace("{name}", e.workerName).replace("{date}", e.createdAt.slice(0, 10)),
              });
            }
          } else {
            lines.push(labels.confirmNone);
          }
          if (res.notEnabled.length > 0) {
            lines.push(labels.confirmNotEnabled.replace("{names}", res.notEnabled.map((m) => m.name).join(", ")));
            for (const m of res.notEnabled) chips.push({ id: `review-on:${m.engagementId}`, label: labels.confirmEnableChip.replace("{name}", m.name) });
          }
          chips.push({ id: "link:/dashboard/inbox/quick", label: labels.chipOpenInbox });
          assistant(lines.join("\n"), chips);
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.confirmUnavailable);
        });
    },
    [identity, canActAsEmployer, workspaceChips, assistant, labels, answerNeedsOrganization],
  );

  /** The confirmation writes over the ONE dispatcher (confirm = important tier,
   *  the chip is the explicit confirmation; enabling review = reversible, no
   *  token), then the SAME read again so the answer says what still awaits. */
  const runConfirmWrite = useCallback(
    (
      actionId: "company.confirm-work" | "company.enable-journal-review",
      input: Record<string, unknown>,
      said: (data: Record<string, unknown> | undefined) => string,
    ) => {
      setTyping(true);
      prepareConfirmationAction(actionId, input)
        .then((prep) => {
          if (!prep.ok && prep.code !== "no_confirmation_needed") {
            setTyping(false);
            assistant(labels.confirmFailed);
            return;
          }
          return dispatchWorkerAction(actionId, input, {
            locale,
            confirmationToken: prep.ok ? prep.token : undefined,
            expectedWorkspaceId,
          }).then((res) => {
            if (answeredStaleContext(res)) return;
            setTyping(false);
            if (!res.ok) {
              assistant(labels.confirmFailed);
              return;
            }
            assistant(said(res.data));
            // READBACK — what still awaits, from the same canonical read
            startConfirmWork("");
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.confirmFailed);
        });
    },
    [assistant, locale, labels.confirmFailed, startConfirmWork, expectedWorkspaceId, answeredStaleContext],
  );

  const lastReadinessRef = useRef<Extract<ProjectReadinessChatResult, { kind: "ok" }> | null>(null);
  const readinessCodeLabel = useCallback(
    (c: ReadinessMissingCode) => (c === "name" ? labels.missingName : c === "declared_skills" ? labels.missingDeclaredSkills : labels.missingEvidence),
    [labels.missingName, labels.missingDeclaredSkills, labels.missingEvidence],
  );
  const runProjectReadiness = useCallback(
    (projectId: string | null, sentence: string) => {
      setTyping(true);
      loadProjectReadinessForChat({ projectId, sentence })
        .then(plan.bindRead((res) => {
          setTyping(false);
          if (res.kind === "no-company") {
            assistant(labels.projectsNoCompany);
            return;
          }
          if (res.kind === "empty") {
            assistant(labels.riskNone, [{ id: "f:company.create-project", label: labels.chipCreateProject }]);
            return;
          }
          if (res.kind === "error") {
            assistant(labels.readinessUnavailable, [{ id: "projects", label: labels.chipProjects }]);
            return;
          }
          if (res.kind === "ask" || res.kind === "not-found") {
            assistant(
              res.kind === "ask" ? labels.readinessAsk : labels.readinessNotFound,
              res.projects.map((p) => ({ id: `ready:${p.projectId}`, label: `${labels.chipReadinessPrefix}: ${p.title}` })),
            );
            return;
          }
          lastReadinessRef.current = res;
          // §11/§12 — the person's own answer to the instruction (the SAME
          // direct thread `send_work_instruction_to_project` wrote into, read
          // by the instruction channel's own read) sits on their line, so the
          // manager can mark the row received without leaving the chat.
          const replied = (w: (typeof res.workers)[number]) =>
            w.reply ? ` · ${labels.readinessRepliedSuffix.replace("{date}", w.reply.at.slice(0, 10)).replace("{text}", w.reply.text)}` : "";
          const lines = res.workers.map((w) => {
            if (w.ready) {
              return labels.readinessReadyLine.replace("{name}", w.name).replace("{checked}", String(w.checked)).replace("{total}", String(w.total)) + replied(w);
            }
            const gaps = [...w.missing.map(readinessCodeLabel), ...w.itemsMissing.map((i) => i.label), ...w.itemsBlocked.map((i) => `${i.label} ${labels.blockedSuffix}`)];
            return labels.readinessGapLine
              .replace("{name}", w.name)
              .replace("{gaps}", gaps.join(", "))
              .replace("{checked}", String(w.checked))
              .replace("{total}", String(w.total)) + replied(w);
          });
          const head = labels.readinessIntro.replace("{title}", res.title).replace("{ready}", String(res.readyCount)).replace("{people}", String(res.workerTotal));
          // P2 — the ratio lines above are DERIVED (checklist rows + profile
          // records), not a rating; the design marks a derivation as such.
          const tail = res.workerTotal === 0 ? [labels.readinessNoPeople] : res.checklistTracked ? [labels.readinessDerivedNote] : [labels.readinessNoChecklist];
          // §12 / §16 — the gap continues into the corrective action that EXISTS:
          // start the checklist when nothing is tracked; mark the first person's
          // first missing row received; ask that person (a work instruction);
          // the operations page; people when there are none. Bounded chips.
          const chips: { id: string; label: string }[] = [];
          const first = res.workers.find((w) => !w.ready);
          if (res.workerTotal > 0 && !res.checklistTracked) {
            chips.push({ id: `ready-seed:${res.projectId}`, label: labels.readinessSeedChip.replace("{count}", String(res.workerTotal)) });
          }
          if (first && first.itemsMissing.length > 0) {
            const it = first.itemsMissing[0];
            chips.push({ id: `ready-got:${res.projectId}:${first.workerProfileId}:${it.key}`, label: labels.readinessGotChip.replace("{label}", it.label).replace("{name}", first.name) });
          }
          // §12 REVIEW — a row the manager marked received awaits their check; the
          // SAME executor as "Gauta" with status `checked` (the operations page's own
          // transition). checked/total is what readiness recalculates from.
          const withReceived = res.workers.find((w) => w.itemsReceived.length > 0);
          if (withReceived) {
            const it = withReceived.itemsReceived[0];
            chips.push({ id: `ready-checked:${res.projectId}:${withReceived.workerProfileId}:${it.key}`, label: labels.readinessCheckedChip.replace("{label}", it.label).replace("{name}", withReceived.name) });
          }
          if (first && (first.itemsMissing.length > 0 || first.missing.length > 0)) {
            chips.push({ id: `ready-ask:${res.projectId}:${first.workerProfileId}`, label: labels.readinessAskChip.replace("{name}", first.name) });
          }
          chips.push({ id: `link:/dashboard/projects/${res.projectId}/operations`, label: labels.chipOpenOperations });
          if (res.workerTotal === 0) chips.push({ id: "f:company.invite-worker", label: labels.chipInviteCandidate });
          assistant([head, ...lines, ...tail].join("\n"), chips);
        }))
        .catch(plan.bindRead(() => {
          setTyping(false);
          assistant(labels.readinessUnavailable, [{ id: "projects", label: labels.chipProjects }]);
        }));
    },
    [plan, assistant, labels, readinessCodeLabel],
  );

  /** The corrective action a readiness chip names, over the ONE dispatcher
   *  (reversible tier without a token; the instruction is important tier and
   *  the chip is its explicit confirmation), then the SAME readiness read
   *  again — the person sees what changed, in the same words. */
  const runReadinessWrite = useCallback(
    (
      actionId: "company.set-readiness-item" | "company.seed-readiness-checklist" | "company.request-readiness",
      input: Record<string, unknown>,
      projectId: string,
      said: (data: Record<string, unknown> | undefined) => string,
    ) => {
      setTyping(true);
      prepareConfirmationAction(actionId, input)
        .then((prep) => {
          if (!prep.ok && prep.code !== "no_confirmation_needed") {
            setTyping(false);
            assistant(labels.readinessWriteFailed);
            return;
          }
          return dispatchWorkerAction(actionId, input, {
            locale,
            confirmationToken: prep.ok ? prep.token : undefined,
            expectedWorkspaceId,
          }).then((res) => {
            if (answeredStaleContext(res)) return;
            setTyping(false);
            if (!res.ok) {
              assistant(labels.readinessWriteFailed);
              return;
            }
            assistant(said(res.data));
            // READBACK — the same canonical read, so the answer and the
            // operations page agree on what just changed.
            runProjectReadiness(projectId, "");
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.readinessWriteFailed);
        });
    },
    [assistant, locale, labels.readinessWriteFailed, runProjectReadiness, expectedWorkspaceId, answeredStaleContext],
  );

  const startProjectReadiness = useCallback(
    (sentence: string) => {
      if (identity !== "company") {
        if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
        else answerNeedsOrganization();
        return;
      }
      runProjectReadiness(null, sentence);
    },
    [identity, canActAsEmployer, workspaceChips, assistant, labels.agencySwitchHint, runProjectReadiness, answerNeedsOrganization],
  );

  /** §14 WORK PERFORMED → RESULT: a task moved to a real status — the SAME
   *  token-less reversible dispatch the stage flow uses, over the tasks page's
   *  own status write (`set_work_task_status_v2` re-checks creator / assignee /
   *  project manager). Reached by sentence ("užduotis sumontuoti pastolius
   *  atlikta") and by the pick chip. A company re-opens the project so its
   *  pulse shows the change; a person who finished is offered to write the
   *  work down (WORK → JOURNAL → EVIDENCE). */
  const runTaskStatus = useCallback(
    (projectId: string | null, taskId: string, status: WorkTaskStatus) => {
      setTyping(true);
      const input = { taskId, status };
      prepareConfirmationAction("company.update-task-status", input)
        .then((prep) => {
          // `reversible_write` needs no token: the dispatcher honestly answers
          // `no_confirmation_needed` and the write proceeds without one.
          if (!prep.ok && prep.code !== "no_confirmation_needed") {
            setTyping(false);
            assistant(labels.taskFailed);
            return;
          }
          return dispatchWorkerAction("company.update-task-status", input, {
            locale,
            confirmationToken: prep.ok ? prep.token : undefined,
            expectedWorkspaceId,
          }).then((res) => {
            if (answeredStaleContext(res)) return;
            setTyping(false);
            if (!res.ok) {
              assistant(labels.taskFailed);
              return;
            }
            const said = status === "done" ? labels.taskDone : status === "blocked" ? labels.taskBlocked : labels.taskStarted;
            if (identity === "company") {
              assistant(said);
              if (projectId) selectProjectRef.current(projectId);
            } else {
              assistant(said, status === "done" ? [{ id: "logwork", label: labels.chipLogWork }] : undefined);
            }
          });
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.taskFailed);
        });
    },
    [assistant, identity, locale, labels.taskDone, labels.taskBlocked, labels.taskStarted, labels.taskFailed, labels.chipLogWork, expectedWorkspaceId, answeredStaleContext],
  );

  /** "Užduotis sumontuoti pastolius atlikta" — the status the sentence names,
   *  resolved against the REAL open tasks the person may close (their own
   *  and, for a company, its projects'): one match runs it, several ask with
   *  one chip each, none is said honestly. Both identities. */
  const startTaskStatus = useCallback(
    (sentence: string, picked?: StatedProgress) => {
      const lower = sentence.toLowerCase();
      // The state the sentence SAYS — never a default. A sentence that names a
      // task and states no state ("Was ist mit der Aufgabe Malen?") writes
      // nothing: it used to be recorded as done. The question offers the three
      // states; a tap runs THIS handler again on the SAME sentence.
      const status: WorkTaskStatus | null = picked ?? readStatedProgress(sentence, "task");
      if (status === null) {
        askStatus("task", sentence);
        return;
      }
      setTyping(true);
      loadOpenTasksForChat()
        .then((res) => {
          setTyping(false);
          if (res.kind !== "ok") {
            assistant(labels.taskUnavailable);
            return;
          }
          if (res.tasks.length === 0) {
            assistant(labels.taskNone, identity === "company" ? [{ id: "f:company.create-task", label: labels.chipAddTask }] : undefined);
            return;
          }
          const named = res.tasks.filter((t) => t.title.length >= 3 && lower.includes(t.title.toLowerCase()));
          const chip = (t: (typeof res.tasks)[number]) => ({
            id: `task:${t.projectId ?? "-"}:${t.taskId}:${status}`,
            label: `${labels.chipTaskPrefix}: ${t.title}${t.projectTitle ? ` (${t.projectTitle})` : ""}`,
          });
          if (named.length === 1) {
            runTaskStatus(named[0].projectId, named[0].taskId, status);
            return;
          }
          assistant(named.length > 1 ? labels.taskAsk : labels.taskNotFound, (named.length > 1 ? named : res.tasks).slice(0, 4).map(chip));
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.taskUnavailable);
        });
    },
    [identity, assistant, labels, runTaskStatus, askStatus],
  );

  /** "Kuris projektas rizikoje?" (§11 / §16): every live project with the SAME
   *  facts the panel's pulse shows — overdue tasks, blocked stages, people with
   *  missing documents, a live project with nobody on it — most signals first,
   *  then the chips that continue: open the project, add people. Nothing here
   *  is a score. Company identity only. */
  const startProjectRisk = useCallback(() => {
    if (identity !== "company") {
      if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
      else answerNeedsOrganization();
      return;
    }
    setTyping(true);
    loadProjectRiskForChat()
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "no-company") {
          assistant(labels.projectsNoCompany);
          return;
        }
        if (res.kind === "empty") {
          assistant(labels.riskNone, [{ id: "f:company.create-project", label: labels.chipCreateProject }]);
          return;
        }
        if (res.kind !== "ok") {
          assistant(labels.riskUnavailable, [{ id: "projects", label: labels.chipProjects }]);
          return;
        }
        const fill = (tpl: string, r: ProjectRiskRow) =>
          tpl
            .replace("{title}", r.title)
            .replace("{people}", String(r.people))
            .replace("{open}", String(r.tasksOpen))
            .replace("{overdue}", String(r.tasksOverdue))
            .replace("{blocked}", r.stagesBlocked === null ? "—" : String(r.stagesBlocked))
            .replace("{docs}", String(r.workersWithMissingDocs))
            .replace("{checked}", String(r.readinessChecked))
            .replace("{total}", String(r.readinessTotal));
        const lines = res.rows.map((r) => {
          if (!r.pulseKnown) return fill(labels.riskUnknownLine, r);
          const base = fill(r.signals === 0 ? labels.riskOkLine : labels.riskLine, r);
          return r.nobodyOnLiveProject ? `${base}; ${labels.riskNobody}` : base;
        });
        const chips = res.rows.slice(0, PROJECT_RISK_CHIP_LIMIT).map((r) => ({
          id: `link:/dashboard/projects/${r.projectId}`,
          label: `${labels.chipOpenProjectPrefix}: ${r.title}`,
        }));
        if (res.rows.some((r) => r.nobodyOnLiveProject)) chips.push({ id: "f:company.invite-worker", label: labels.chipInviteCandidate });
        assistant([labels.riskIntro.replace("{count}", String(res.total)), ...lines].join("\n"), chips);
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.riskUnavailable, [{ id: "projects", label: labels.chipProjects }]);
      }));
  }, [plan, identity, canActAsEmployer, workspaceChips, assistant, labels, answerNeedsOrganization]);

  const startWhoAvailable = useCallback((sentence = "") => {
    if (identity !== "company") {
      if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
      else answerNeedsOrganization();
      return;
    }
    setTyping(true);
    // The day the sentence named ("pirmadienį", "rytoj", an ISO date) narrows the
    // ONE availability read to that day; no day named keeps the default window.
    const day = readAvailabilityDay(sentence, todayIso());
    loadWhoIsAvailableForChat(undefined, day)
      .then(plan.bindRead((res) => {
        setTyping(false);
        if (res.kind === "empty") {
          assistant(labels.capacityEmpty, [{ id: "f:company.invite-worker", label: labels.chipInviteCandidate }]);
          return;
        }
        if (res.kind !== "ok") {
          assistant(labels.capacityUnavailable, [{ id: "projects", label: labels.chipProjects }]);
          return;
        }
        // THREE ANSWERS, NOT TWO. "Away until Friday" and "on the Vilnius
        // site until Friday" are different facts an employer plans around
        // differently; saying "busy" for both would trade a false "free" for
        // a vague one.
        const lines = res.rows.map((r) => {
          const until = r.unavailableUntil ?? res.to;
          if (r.state === "free") return `• ${r.label} — ${labels.capacityFree}`;
          if (r.state === "unavailable") {
            return `• ${r.label} — ${labels.capacityBusyUntil.replace("{date}", until)}`;
          }
          // An assignment nobody dated: the work is named, the END is not
          // invented (SEP-7) — `until` would otherwise fall back to the
          // window's last day and read as a fact.
          if (r.undated) {
            const undatedText = r.committedTo
              ? labels.capacityCommittedUndated.replace("{what}", r.committedTo)
              : labels.capacityCommittedUndated.replace(/^[^,]*,\s*/, "");
            return `• ${r.label} — ${undatedText}`;
          }
          // A real title when the source carries one, the plain phrasing when
          // it does not — never an invented name for the work.
          return r.committedTo
            ? `• ${r.label} — ${labels.capacityCommittedToUntil.replace("{what}", r.committedTo).replace("{date}", until)}`
            : `• ${r.label} — ${labels.capacityCommittedUntil.replace("{date}", until)}`;
        });
        const head = labels.capacityIntro
          .replace("{from} – {to}", res.from === res.to ? res.from : "{from} – {to}")
          .replace("{from}", res.from)
          .replace("{to}", res.to)
          .replace("{count}", String(res.rosterTotal));
        // An input that did not answer is named. Production carried ZERO
        // absence rows and three real commitments, so "everybody is free" was
        // once produced entirely from signals nobody had checked.
        const caveats = [
          ...(res.absencesKnown ? [] : [labels.capacityAbsencesUnknown]),
          ...(res.commitmentsKnown ? [] : [labels.capacityCommitmentsUnknown]),
        ];
        assistant([head, ...lines, ...caveats].join("\n"), [
          { id: "projects", label: labels.chipProjects },
          { id: "f:company.create-task", label: labels.chipAddTask },
        ]);
      }))
      .catch(plan.bindRead(() => {
        setTyping(false);
        assistant(labels.capacityUnavailable, [{ id: "projects", label: labels.chipProjects }]);
      }));
  }, [plan, identity, canActAsEmployer, workspaceChips, assistant, labels, answerNeedsOrganization]);

  /** "Etapas pamatai baigtas" — the status the sentence names, resolved
   *  against the company's REAL stages: one match runs it, several ask with
   *  one chip each, none is said honestly. Company identity only. */
  const startStageStatus = useCallback(
    (sentence: string, picked?: StatedProgress) => {
      if (identity !== "company") {
        if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
        else answerNeedsOrganization();
        return;
      }
      const lower = sentence.toLowerCase();
      // The state the sentence SAYS — never a default. "Erkläre die Etappe
      // Fundament" is a question; a stage is not marked done by one.
      const status: StageStatus | null = picked ?? readStatedProgress(sentence, "stage");
      if (status === null) {
        askStatus("stage", sentence);
        return;
      }
      setTyping(true);
      loadCompanyStagesForChat()
        .then((res) => {
          setTyping(false);
          if (res.kind !== "ok") {
            assistant(res.kind === "no-company" ? labels.projectsNoCompany : labels.projectsUnavailable);
            return;
          }
          const open = res.stages.filter((s) => s.status !== "done" && s.status !== "cancelled");
          if (open.length === 0) {
            assistant(labels.stageNone, [{ id: "projects", label: labels.chipProjects }]);
            return;
          }
          const named = open.filter((s) => s.name.length >= 3 && lower.includes(s.name.toLowerCase()));
          const chip = (s: (typeof open)[number]) => ({ id: `stage:${s.projectId}:${s.stageId}:${status}`, label: `${labels.chipStagePrefix}: ${s.name} (${s.projectTitle})` });
          if (named.length === 1) {
            runStageStatus(named[0].projectId, named[0].stageId, status, status === "blocked" ? sentence.slice(0, 500) : undefined);
            return;
          }
          assistant(named.length > 1 ? labels.stageAsk : labels.stageNotFound, (named.length > 1 ? named : open).slice(0, 4).map(chip));
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.projectsUnavailable);
        });
    },
    [identity, canActAsEmployer, workspaceChips, assistant, labels, runStageStatus, answerNeedsOrganization, askStatus],
  );

  const startAgencyInvite = useCallback(
    (actionId: "agency.invite-client" | "company.invite-worker", sentence: string) => {
      const isClient = actionId === "agency.invite-client";
      if (identity !== "company") {
        if (canActAsEmployer && workspaceChips.length > 0) {
          assistant(labels.agencySwitchHint, workspaceChips);
        } else {
          answerNeedsOrganization();
        }
        return;
      }
      if (isClient && !agencyWorkspace) {
        assistant(labels.agencyNotAgencyWorkspace, [
          { id: "link:/dashboard/company", label: labels.chipCompanyHub },
        ]);
        return;
      }
      const email = extractEmail(sentence);
      if (email) {
        if (isClient) assistant(labels.agencyInviteClientPrefilled);
      } else {
        assistant(isClient ? labels.agencyInviteClientAsk : labels.agencyInviteCandidateAsk);
        trackFunnel(FUNNEL_EVENTS.chatMissingDataAsked, {
          surface: "chat",
          step: actionId,
          role_context: roleContextNow,
        });
      }
      openForm(
        actionId,
        agencyFollowup,
        isClient ? labels.chipClientDemand : labels.chipProposalStatus,
        email ? { email } : undefined,
        (res) => {
          if (isClient) {
            assistant(labels.agencyInviteClientDone);
          } else {
            assistant(
              res.data?.outcome === "invited"
                ? labels.agencyInviteCandidateDone
                : labels.agencyInviteCandidateExists,
            );
          }
        },
      );
    },
    [identity, canActAsEmployer, workspaceChips, agencyWorkspace, assistant, labels, roleContextNow, openForm, agencyFollowup, answerNeedsOrganization],
  );

  /**
   * EDUCATION, OPERATED FROM THE CONVERSATION (owner contract 2026-09-04 §15).
   * Same chain as the agency bridge: NATURAL LANGUAGE → INTENT → ACTIVE
   * CONTEXT (company identity; the RPCs re-check the training_provider
   * capability and manager authority) → ALREADY-KNOWN DATA (the sentence's
   * e-mail, the institution's programmes / cohorts / accepted learners) →
   * ONE MISSING QUESTION (the inline form) → CANONICAL EXECUTOR → REAL ROW →
   * READBACK IN WORDS → NEXT CHIPS. Nothing here writes.
   */
  const educationChips: ChoiceChip[] = useMemo(
    () => [
      { id: "edu:cohort", label: labels.chipCreateCohort },
      { id: "edu:assign", label: labels.chipAssignLearner },
      { id: "f:company.invite-learner", label: labels.chipInviteStudent },
    ],
    [labels.chipCreateCohort, labels.chipAssignLearner, labels.chipInviteStudent],
  );
  const educationFollowup = useCallback(() => {
    assistant(labels.eduNext, educationChips);
  }, [assistant, labels.eduNext, educationChips]);

  const startEducationInvite = useCallback(
    (sentence: string) => {
      if (identity !== "company") {
        if (canActAsEmployer && workspaceChips.length > 0) {
          assistant(labels.agencySwitchHint, workspaceChips);
        } else {
          answerNeedsOrganization();
        }
        return;
      }
      const email = extractEmail(sentence);
      if (!email) {
        assistant(labels.eduInviteAsk);
        trackFunnel(FUNNEL_EVENTS.chatMissingDataAsked, {
          surface: "chat",
          step: "company.invite-learner",
          role_context: roleContextNow,
        });
      }
      openForm(
        "company.invite-learner",
        educationFollowup,
        labels.chipProgrammes,
        email ? { email } : undefined,
        (res) =>
          assistant(
            res.data?.outcome === "sent" ? labels.eduInviteDone : labels.eduInviteCreatedNoEmail,
          ),
      );
    },
    [identity, canActAsEmployer, workspaceChips, assistant, labels, roleContextNow, openForm, educationFollowup, answerNeedsOrganization],
  );

  const runEducationProgrammes = useCallback(
    (mode: "list" | "create" | "cohort" | "assign" | EducationQuestionKind, programId?: string) => {
      if (identity !== "company") {
        if (canActAsEmployer && workspaceChips.length > 0) {
          assistant(labels.agencySwitchHint, workspaceChips);
        } else {
          answerNeedsOrganization();
        }
        return;
      }
      if (isEducationQuestionKind(mode)) {
        // The institution's QUESTION about its students (window 6, lane C):
        // answered from its real reads (outcomes) or the stated privacy
        // boundary — localised in the education adapter, same degraded
        // kinds as the programmes read. Never the owner's own worker answer.
        setTyping(true);
        loadEducationAnswerForChat(mode)
          .then((res) => {
            setTyping(false);
            if (res.kind === "no-company") {
              assistant(labels.engagementsNoCompany, workspaceChips);
              return;
            }
            if (res.kind === "not-institution") {
              assistant(labels.eduNotInstitution, [
                { id: `link:${res.capabilitiesHref}`, label: labels.chipEduCapabilities },
              ]);
              return;
            }
            if (res.kind !== "ok") {
              assistant(res.line, [
                { id: `link:${res.programmesHref}`, label: labels.chipProgrammes },
              ]);
              return;
            }
            assistant(res.lines.join("\n"), educationChips);
          })
          .catch(() => {
            setTyping(false);
            assistant(labels.eduUnavailable, [
              { id: "link:/dashboard/company/education?view=programs#institution-programs-title", label: labels.chipProgrammes },
            ]);
          });
        return;
      }
      if (mode === "create") {
        openForm(
          "company.create-programme",
          educationFollowup,
          labels.chipCreateCohort,
          undefined,
          () => assistant(labels.eduProgrammeCreated),
        );
        return;
      }
      if (mode === "cohort" && programId) {
        openForm(
          educationCreateCohortForm(programId),
          educationFollowup,
          labels.chipAssignLearner,
          undefined,
          () => assistant(labels.eduCohortCreated),
        );
        return;
      }
      setTyping(true);
      loadEducationWorkspaceForChat()
        .then((res) => {
          setTyping(false);
          if (res.kind === "no-company") {
            assistant(labels.engagementsNoCompany, workspaceChips);
            return;
          }
          if (res.kind === "not-institution") {
            assistant(labels.eduNotInstitution, [
              { id: `link:${res.capabilitiesHref}`, label: labels.chipEduCapabilities },
            ]);
            return;
          }
          if (res.kind !== "ok") {
            assistant(labels.eduUnavailable, [
              { id: `link:${res.programmesHref}`, label: labels.chipProgrammes },
            ]);
            return;
          }
          if (mode === "cohort") {
            if (res.programmes.length === 0) {
              assistant(labels.eduProgrammesNone, [{ id: "edu:create", label: labels.chipCreateProgramme }]);
              return;
            }
            if (res.programmes.length === 1) {
              runEducationProgrammesRef.current("cohort", res.programmes[0].id);
              return;
            }
            trackFunnel(FUNNEL_EVENTS.chatMissingDataAsked, {
              surface: "chat",
              step: "company.create-cohort",
              role_context: roleContextNow,
            });
            assistant(
              labels.eduCohortPick,
              res.programmes.slice(0, 3).map((p) => ({ id: `edu-cohort:${p.id}`, label: p.name })),
            );
            return;
          }
          if (mode === "assign") {
            const cohorts = res.programmes.flatMap((p) =>
              p.cohorts.map((c) => ({ id: c.id, label: `${p.name} — ${c.name}` })),
            );
            if (cohorts.length === 0) {
              assistant(labels.eduAssignNoCohort, [{ id: "edu:cohort", label: labels.chipCreateCohort }]);
              return;
            }
            // J-12: only the institution's own owner/admin/manager changes
            // membership — say so instead of "no learners yet".
            if (!res.membersVisible) {
              assistant(labels.eduMembersNotForRole, [
                { id: `link:${res.programmesHref}`, label: labels.chipProgrammes },
              ]);
              return;
            }
            if (res.assignable.length === 0) {
              assistant(labels.eduAssignNoLearners, [
                { id: "f:company.invite-learner", label: labels.chipInviteStudent },
              ]);
              return;
            }
            openForm(
              educationAssignLearnerForm(cohorts, res.assignable),
              educationFollowup,
              labels.chipProgrammes,
              undefined,
              () => assistant(labels.eduAssignDone),
            );
            return;
          }
          if (res.programmes.length === 0) {
            assistant(labels.eduProgrammesNone, [
              { id: "edu:create", label: labels.chipCreateProgramme },
              { id: "f:company.invite-learner", label: labels.chipInviteStudent },
            ]);
            return;
          }
          const lines = res.programmes.map((p) =>
            labels.eduProgrammeLine
              .replace("{name}", p.name)
              .replace("{cohorts}", String(p.cohorts.length))
              .replace("{demand}", p.demandCount === null ? "—" : String(p.demandCount)),
          );
          assistant([labels.eduProgrammesIntro, ...lines].join("\n"), educationChips);
        })
        .catch(() => {
          setTyping(false);
          assistant(labels.eduUnavailable, [
            { id: "link:/dashboard/company/education?view=programs#institution-programs-title", label: labels.chipProgrammes },
          ]);
        });
    },
    [identity, canActAsEmployer, workspaceChips, assistant, labels, openForm, educationFollowup, educationChips, roleContextNow, answerNeedsOrganization],
  );
  const runEducationProgrammesRef = useRef(runEducationProgrammes);
  runEducationProgrammesRef.current = runEducationProgrammes;

  /**
   * MY SPACE (owner contract 2026-09-04 §4C): PIN · UNPIN · the ASK after
   * repeated use. Pins are references the chat already resolves; the row
   * above the thread runs the same handlers the chips run. Usage is counted
   * in the browser (per viewer) and the product asks ONCE per reference when
   * it crosses the threshold — never silently fills the desktop.
   */
  const [pinned, setPinned] = useState<WorkspacePin[]>(() => (pins ?? []).slice(0, PIN_CAP));
  const pinsAvailable = pins !== null;
  const pendingPinLabelRef = useRef(new Map<string, string>());
  const pinLabelFor = useCallback(
    (ref: string): string => {
      const own = pinned.find((p) => p.ref === ref)?.label;
      if (own) return own;
      const pending = pendingPinLabelRef.current.get(ref);
      if (pending) return pending;
      const fromRow = starterChips.find((c) => c.id === ref)?.label;
      return fromRow ?? ref.replace(/^(f:|link:\/dashboard\/)/, "");
    },
    [pinned, starterChips],
  );
  const usageRef = useRef<{ usage: PinUsage; asked: Set<string> }>({ usage: {}, asked: new Set() });
  useEffect(() => {
    try {
      const u = localStorage.getItem(PIN_USAGE_KEY);
      const a = localStorage.getItem(PIN_ASKED_KEY);
      usageRef.current = { usage: u ? (JSON.parse(u) as PinUsage) : {}, asked: new Set(a ? (JSON.parse(a) as string[]) : []) };
    } catch {
      /* a browser without storage simply never asks */
    }
  }, []);
  const noteUsage = useCallback(
    (ref: string, label: string) => {
      if (!pinsAvailable || !isPinnableRef(ref)) return;
      const now = Date.now();
      const next = recordPinUsage(usageRef.current.usage, ref, now);
      usageRef.current = { ...usageRef.current, usage: next };
      try {
        localStorage.setItem(PIN_USAGE_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      if (shouldAskToPin(next, ref, now, new Set(pinned.map((p) => p.ref)), usageRef.current.asked)) {
        usageRef.current.asked.add(ref);
        try {
          localStorage.setItem(PIN_ASKED_KEY, JSON.stringify([...usageRef.current.asked]));
        } catch {
          /* ignore */
        }
        pendingPinLabelRef.current.set(ref, label);
        assistant(labels.pinAsk, [
          { id: `pin:${ref}`, label: labels.chipPinYes },
          { id: `pin-no:${ref}`, label: labels.chipPinNo },
        ]);
      }
    },
    [pinsAvailable, pinned, assistant, labels.pinAsk, labels.chipPinYes, labels.chipPinNo],
  );
  /** The label the ask shows for a reference reached by SENTENCE (no chip
   *  was clicked, so no chip label is at hand): the same chip wording the
   *  starters use, falling back to the pin label resolver. */
  const sentencePinLabel = useCallback(
    (ref: string): string => {
      const named: Readonly<Record<string, string | undefined>> = {
        logwork: labels.chipLogWork,
        jobs: labels.chipJobs,
        profile: labels.chipProfile,
        candidates: labels.chipCandidates,
        engagements: labels.chipEngagements,
        "agency:demand": labels.chipClientDemand,
        "agency:progress": labels.chipProposalStatus,
        "f:company.create-demand": labels.chipNeedWorkers,
        "f:agency.invite-client": labels.chipInviteClient,
        "f:company.invite-worker": labels.chipInviteCandidate,
        "f:company.invite-learner": labels.chipInviteStudent,
        "compass-page": labels.chipLearningCompass,
      };
      return named[ref] ?? pinLabelFor(ref);
    },
    [labels, pinLabelFor],
  );
  const runPinChip = useCallback(
    (id: string): boolean => {
      if (id.startsWith("pin:")) {
        const ref = id.slice(4);
        const label = pinLabelFor(ref);
        void pinAction({ ref, label, expectedWorkspaceId }).then((r) => {
          if (r.ok) {
            setPinned((prev) =>
              prev.some((p) => p.ref === ref) ? prev : [...prev, { ref, kind: "action", label, position: prev.length }],
            );
            assistant(labels.pinDone);
          } else if (r.code === "cap") {
            assistant(labels.pinCap.replace("{max}", String(PIN_CAP)));
          } else {
            assistant(labels.pinUnavailable);
          }
        });
        return true;
      }
      if (id.startsWith("pin-no:")) return true;
      // REORDER (§4C) as an ordinary-human gesture: "put this first". The
      // canonical reorder action receives the whole new order; the row
      // re-renders from the same list the server holds.
      if (id.startsWith("pin-first:")) {
        const ref = id.slice(10);
        const next = [...pinned.filter((p) => p.ref === ref), ...pinned.filter((p) => p.ref !== ref)];
        if (next.length === 0 || next[0]?.ref !== ref) return true;
        void reorderPinsAction({ refs: next.map((p) => p.ref), expectedWorkspaceId }).then((r) => {
          if (r.ok) {
            setPinned(next.map((p, i) => ({ ...p, position: i })));
            assistant(labels.reorderDone.replace("{label}", next[0]?.label ?? pinLabelFor(ref)));
          } else {
            assistant(labels.pinUnavailable);
          }
        });
        return true;
      }
      if (id.startsWith("unpin:")) {
        const ref = id.slice(6);
        void unpinAction({ ref, expectedWorkspaceId }).then((r) => {
          if (r.ok) {
            setPinned((prev) => prev.filter((p) => p.ref !== ref));
            assistant(labels.unpinDone);
          } else {
            assistant(labels.pinUnavailable);
          }
        });
        return true;
      }
      if (id === "pins:manage") {
        if (pinned.length === 0) assistant(labels.pinsNone);
        else
          assistant(
            labels.pinsManageIntro,
            pinned.flatMap((p, i) => [
              ...(i > 0 ? [{ id: `pin-first:${p.ref}`, label: `${labels.pinFirstPrefix}: ${p.label ?? pinLabelFor(p.ref)}` }] : []),
              { id: `unpin:${p.ref}`, label: `${labels.unpinPrefix}: ${p.label ?? pinLabelFor(p.ref)}` },
            ]),
          );
        return true;
      }
      return false;
    },
    [pinned, pinLabelFor, assistant, labels, expectedWorkspaceId],
  );

  const handleChipRef = useRef<(chip: ChoiceChip) => void>(() => {});

  const handleChip = useCallback(
    (chip: ChoiceChip, source: "input" | "intent" = "input") => {
      if (chip.id.startsWith("plan-step:")) {
        plan.choose(chip.id);
        return;
      }
      // A person chose a new action. An intent reusing this dispatcher is
      // still answering the same sentence and must retain its next step.
      if (source === "input") {
        plan.reset();
        setTyping(false);
      }
      if (runPinChip(chip.id)) return;
      noteUsage(chip.id, chip.label);
      // A "describe a need" door was tapped — the starter chip, the follow-up
      // after a saved need, or the employer bridge's link to the Needs door.
      // Same event and the same bounded surface as every other need door
      // (`lib/company/need-door.ts`); the form's own view is counted in
      // `openForm`.
      if (chip.id.split("?")[0] === "f:company.create-demand" || chip.id === `link:${NEED_DOOR_HREF}`) {
        trackFunnel(FUNNEL_EVENTS.companyDemandActionClicked, {
          surface: "chat",
          role_context: "company",
        });
      }
      // PERSONAL ACTS ARE NOT COMPANY ACTS (owner 2026-10-01). The CV, the
      // personal profile and the person's own work log belong to the PERSON;
      // in a company workspace the chip says so and offers the personal space
      // (the same membership-validated `ws:` switch) instead of running the
      // person's flow on the company's behalf. Same rule the job search has.
      if (identity === "company" && (chip.id === "logwork" || chip.id === "cv" || chip.id === "profile")) {
        const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
        user(chip.label);
        assistant(
          t("personalOnlyInCompany"),
          personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
        );
        return;
      }
      // An answer to "what is this file for?" (per-question ids, never a
      // pinnable ref, so noteUsage above records nothing for it).
      if (chip.id.startsWith("attach-file:")) {
        attachChoiceRef.current(chip);
        return;
      }
      switch (chip.id) {
        case "capabilities":
          // The ONE door a not-understood answer offers ("Ką galiu čia
          // daryti?") — the SAME answer the sentence reaches, read from the
          // active context at the moment it is tapped.
          user(chip.label);
          startCapabilities();
          return;
        case "agency-offers":
          // The attention chip ("N agentūros pasiūlymai laukia…") — the SAME
          // in-chat offers answer the sentence runs.
          startClientOffers();
          return;
        case "journal-numbers":
          // "Work in numbers" (issue #1689) — the journal's own totals, skill
          // hours and directions. The workflow layer names the step; the
          // route is emitted here, as for every other route chip (W4).
          assistant(labels.chipJournalNumbers, [
            { id: "link:/dashboard/journal#work-intelligence", label: labels.chipJournalNumbers, line: 0 },
          ]);
          return;
        case "compass-page":
          // The compass answer names its next steps as chat actions; the
          // profile section that renders the full compass is one chip away
          // (route emitted by the chat, never by the workflow layer — W4).
          assistant(labels.chipLearningCompass, [
            { id: "link:/dashboard/profile#learning-compass", label: labels.chipLearningCompass, line: 0 },
          ]);
          return;
        case "documents-centre":
          // The document-gap answer names the closing step; the centre (add,
          // renew, send for verification) is the ONE existing surface for it.
          // The workflow layer emits no route (W4 guard) — the chat does, as
          // it already does for every other route chip.
          assistant(labels.adminRouteHint, [
            { id: "link:/dashboard/documents", label: labels.documentsChip },
          ]);
          return;
        case "documents-gap":
          // "Kokių dokumentų man trūksta?" as a chip — the SAME readiness
          // answer the `documents` sentence runs (have / expiring / missing
          // per chosen country), offered from a search that named a country
          // the person has not chosen yet.
          user(chip.label);
          runWorkflow(() => runDocumentsReadiness());
          return;
        case "player-card":
          // The confirmation line in the opening brief ("the employer
          // confirmed N of your entries") — the SAME card the sentence
          // "mano kortelė" opens; the verified skills live there, nowhere else.
          startPlayerCard();
          return;
        case "logwork":
          user(labels.userLogWork);
          // Opens the SAME deterministic work-log flow the typed sentence
          // reaches. Pressing "log my work" IS the explicit request, so the
          // flow opens with an empty draft and collects the day/duration in
          // its own fields — answering a deliberate tap with a question the
          // user then had to retype was the dead end the tester hit.
          withTyping(() => startWorkLog("", { explicit: true }));
          break;
        case "agenda":
          user(labels.userAgenda);
          // The same canonical Time Engine readback the typed intent reaches.
          startAgenda();
          break;
        case "cv":
          user(labels.userCv);
          // CV import ends with the refreshed REAL profile state, so the user
          // sees what the import actually changed. While open, it is where a
          // paperclip CV goes — this flow, not a second one.
          withTyping(() =>
            pushEmbed(
              <WorkerCvFlow
                onClose={() => startProfileSummaryRef.current("profile")}
                onRegisterAttachSink={attachSinksRef.current.register}
              />,
            ),
          );
          break;
        // The typed "čia mano darbo nuotrauka" door (fileSelfWorkEvidence):
        // the photo-led work log, whose own photo field takes the file.
        case "attach:photo":
          user(labels.userAttachPhoto);
          withTyping(() => startWorkLog("", { photoFirst: true }));
          break;
        case "profile":
          user(labels.userProfile);
          // Real state first, then the actions — not a blind menu.
          startProfileSummary("profile");
          break;
        case "invitations":
          // The brief invitation line: the same in-chat decision the sentence reaches.
          user(labels.userInvitations);
          startInvitations();
          return;
        case "offers":
          user(labels.userOffers);
          withTyping(() => {
            if (bookingOffers.length > 0 && bookingLabels) {
              renderOfferCards(bookingOffers);
            } else {
              // No offers: the contextual next step is a search, not a menu.
              //
              // §7.1: no new OFFER does not mean no current WORK — they are
              // different rows entirely. This is the worker-side adjacency
              // where the relationships chip belongs, and it is how a worker
              // reaches the result by clicking rather than by typing.
              assistant(labels.offersEmpty, [
                { id: "jobs", label: labels.chipJobs },
                { id: "engagements", label: labels.chipEngagements },
                { id: "profile", label: labels.chipProfile },
              ]);
            }
          });
          break;
        case "jobs":
          user(labels.userJobs);
          // Real search now, not a canned answer.
          startFindWork();
          break;
        case "candidates":
          user(labels.userCandidates);
          // W8 — the employer's real demands, then the panel. Never a route.
          startEmployerCandidates();
          break;
        case "projects":
          user(labels.userProjects);
          // W11 — the employer's real projects, then the panel.
          startProjects();
          break;
        case "engagements":
          user(labels.userEngagements);
          // §7.1 — the real work relationships, then the panel. Both
          // identities enter here; the SERVER picks the slice.
          startEngagements();
          break;
        case "agency:demand":
          user(labels.userClientDemand);
          // The agency bridge read, answered IN the chat — the same rows the
          // company page's bridge section renders.
          runAgencyRead("demand");
          break;
        case "agency:progress":
          user(labels.userProposalStatus);
          runAgencyRead("progress");
          break;
        default:
          if (chip.id.startsWith("skill:save:")) {
            user(chip.label);
            const phrase = decodeURIComponent(chip.id.slice("skill:save:".length));
            setTyping(true);
            saveStatedSkillAction(phrase)
              .then((res) => {
                setTyping(false);
                if (!res.ok || !res.saved) {
                  assistant(t("skillStatement.failed"));
                  return;
                }
                worldRef.current?.recordChange();
                assistant(
                  [
                    t("skillStatement.saved", { phrase }),
                    res.promoted > 0 || res.alreadySaved > 0
                      ? t("skillStatement.linked")
                      : res.outsideDirections > 0
                        ? t("skillStatement.outsideDirections")
                        : t("skillStatement.wordsOnly"),
                  ].join("\n"),
                  [{ id: "profile", label: labels.chipProfile }],
                );
              })
              .catch(() => {
                setTyping(false);
                assistant(t("skillStatement.failed"));
              });
            break;
          }
          if (chip.id.startsWith("prof:")) {
            user(chip.label);
            runProfessionSave(chip.id);
            break;
          }
          if (chip.id.startsWith("profask:")) {
            user(chip.label);
            offerProfessionSaveRef.current(decodeURIComponent(chip.id.slice("profask:".length)));
            break;
          }
          if (chip.id === "edu:create" || chip.id === "edu:cohort" || chip.id === "edu:assign") {
            runEducationProgrammes(chip.id.slice(4) as "create" | "cohort" | "assign");
            break;
          }
          if (chip.id.startsWith("edu-cohort:")) {
            runEducationProgrammes("cohort", chip.id.slice(11));
            break;
          }
          if (chip.id.startsWith("assign:")) {
            // W11 — `assign:<projectId>:<workerProfileId>`. Both ids are
            // real rows the server re-verifies; the chip grants nothing.
            const [pid, wid] = chip.id.slice(7).split(":");
            if (pid && wid) runAssignWorker(pid, wid);
          } else if (chip.id.startsWith("keep:")) {
            // J-TIME-FREEDOM — `keep:<projectId>:<workerProfileId>:<reason|none>`.
            // The reason must be one of the CLOSED codes; the server recomputes
            // the collisions and re-checks authority. A chip grants nothing.
            const [pid, wid, reason] = chip.id.slice(5).split(":");
            const code = (OVERRIDE_REASON_CODES as readonly string[]).includes(reason ?? "")
              ? (reason as OverrideReasonCode)
              : null;
            if (pid && wid && (code || reason === "none")) runKeepAssignment(pid, wid, code);
          } else if (chip.id.startsWith("project:")) {
            // W11 — the project-bound handoff, same shape as `demand:`.
            selectProjectRef.current(chip.id.slice(8));
          } else if (chip.id.startsWith("demand:")) {
            // W8 — the demand-bound handoff. The chip carries an id and
            // NOTHING else; it opens the candidates result at that demand's
            // depth, where the SERVER re-derives the company context and
            // re-verifies ownership before ranking anybody.
            selectDemandRef.current(chip.id.slice(7));
          } else if (chip.id.startsWith("xp:")) {
            // W6 slice 3D — the interaction-bound handoff. The chip carries a
            // `kind:uuid` token and NOTHING else; it opens the result at the
            // submit depth, where the SERVER re-derives participation,
            // completion, the subject and duplicate state before any form
            // exists. A chip is a request to look, never a permission.
            selectInteractionRef.current(chip.id.slice(3));
          } else if (chip.id === "ctx:refresh") {
            // A write was refused as `stale_context`: the workspace changed
            // elsewhere. Re-reading the server state re-renders the page for
            // the workspace that is REALLY active, and the page's key on it
            // mounts a fresh conversation there — nothing is retried blindly.
            user(chip.label);
            router.refresh();
          } else if (chip.id.startsWith("ws:")) {
            // Context-switch chip (gap G1) — carries ONLY the workspace id;
            // membership is re-validated server-side, the chip grants nothing.
            const target = (auth?.workspaces ?? []).find(
              (w) => w.id === chip.id.slice(3),
            );
            if (target) {
              user(chip.label);
              // The goal in flight continues in the workspace picked.
              performContextSwitch(target, goalContinuation());
            }
          } else if (chip.id.startsWith("xs:")) {
            // Switch to the personal space and open the person's own thing
            // there (decision 0034 rule 3). Only the target's NAME rides on the
            // chip; the path comes from the fixed map, never from input.
            const target = chip.id.slice(3) as PersonalTarget;
            const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
            const path = PERSONAL_TARGET_PATH[target];
            if (personal && path) {
              user(chip.label);
              performContextSwitch(personal, undefined, path);
            }
          } else if (chip.id.startsWith("xso:")) {
            // An organization request said in the personal space: switch to the
            // organization picked, then continue the SAME sentence there.
            const target = (auth?.workspaces ?? []).find((w) => w.id === chip.id.slice(4));
            if (target) {
              user(chip.label);
              performContextSwitch(target, pendingCrossSpaceSentenceRef.current || undefined);
            }
          } else if (chip.id.startsWith("cdoor:")) {
            // A capability door's own question — which one, which state — or
            // "try again" after a refusal. Only an id or a state rides on the
            // chip; the server reads and checks everything again.
            const [, kind, value] = chip.id.split(":");
            const ask = doorAskRef.current;
            if (kind === "again") {
              const again = doorAgainRef.current;
              if (again) {
                user(chip.label);
                startCapabilityDoor(again.doorId, again.sentence, { objectId: again.objectId, toStatus: again.toStatus });
              }
            } else if (ask && kind === "pick" && value) {
              doorAskRef.current = null;
              user(chip.label);
              startCapabilityDoor(ask.doorId, ask.sentence, { objectId: value });
            } else if (ask?.objectId && kind === "status" && isProjectStatus(value)) {
              doorAskRef.current = null;
              user(chip.label);
              startCapabilityDoor(ask.doorId, ask.sentence, { objectId: ask.objectId, toStatus: value });
            }
          } else if (chip.id.startsWith("pstatus:")) {
            // The state picked for the task or stage the question was about.
            const picked = chip.id.slice(8) as StatedProgress;
            const pending = pendingStatusRef.current;
            if (pending && (picked === "in_progress" || picked === "done" || picked === "blocked")) {
              pendingStatusRef.current = null;
              user(chip.label);
              if (pending.kind === "task") startTaskStatus(pending.sentence, picked);
              else startStageStatus(pending.sentence, picked);
            }
          } else if (chip.id.startsWith("oc:")) {
            // "Which Jonas?" — the chip carries an id and nothing else; the
            // conversation system re-checks access before anything opens.
            const [, kind, id] = chip.id.split(":");
            user(chip.label);
            if (id && kind === "c") openConversationTarget({ conversationId: id, label: chip.label });
            else if (id && kind === "p") openConversationTarget({ profileId: id, label: chip.label });
          } else if (chip.id.startsWith("wsp:")) {
            // Business-partner request from the personal space: switch to the
            // company the person picked, then continue the SAME request.
            const target = (auth?.workspaces ?? []).find(
              (w) => w.id === chip.id.slice(4),
            );
            if (target) {
              user(chip.label);
              performContextSwitch(target, pendingPartnersSentenceRef.current || undefined);
            }
          } else if (chip.id.startsWith("stage:")) {
            // `stage:<projectId>:<stageId>:<status>` — the person picked which
            // real stage the sentence meant; the RPC re-checks the project.
            const [, projectId, stageId, status] = chip.id.split(":");
            user(chip.label);
            runStageStatus(projectId || null, stageId, status as StageStatus);
          } else if (chip.id.startsWith("confirm:")) {
            // `confirm:<entryId>:<skillId,skillId…>` — the inbox's one-tap confirm
            const [, entryId, ids] = chip.id.split(":");
            const skillIds = ids ? ids.split(",").filter(Boolean) : [];
            const e = lastConfirmRef.current?.entries.find((x) => x.entryId === entryId);
            user(chip.label);
            runConfirmWrite("company.confirm-work", { entryId, skillIds }, (d) =>
              labels.confirmDone.replace("{name}", e?.workerName ?? "").replace("{count}", String(d?.verifiedSkills ?? 0)),
            );
          } else if (chip.id.startsWith("review-on:")) {
            // `review-on:<engagementId>` — journal review ON for that person
            const engagementId = chip.id.slice(10);
            const m = lastConfirmRef.current?.notEnabled.find((x) => x.engagementId === engagementId);
            user(chip.label);
            runConfirmWrite("company.enable-journal-review", { engagementId }, () => labels.confirmEnabled.replace("{name}", m?.name ?? ""));
          } else if (chip.id.startsWith("ready-seed:")) {
            // `ready-seed:<projectId>` — start the standard checklist for everyone
            const projectId = chip.id.slice(11);
            user(chip.label);
            runReadinessWrite("company.seed-readiness-checklist", { projectId }, projectId, (d) =>
              labels.readinessSeeded.replace("{count}", String(d?.seeded ?? 0)).replace("{items}", String(d?.items ?? 0)),
            );
          } else if (chip.id.startsWith("ready-got:")) {
            // `ready-got:<projectId>:<workerProfileId>:<itemKey>` — the SAME row
            // the answer named (key + stored label), marked received
            const [, projectId, workerProfileId, itemKey] = chip.id.split(":");
            const w = lastReadinessRef.current?.workers.find((x) => x.workerProfileId === workerProfileId);
            const item = w?.itemsMissing.find((i) => i.key === itemKey);
            user(chip.label);
            if (!w || !item) assistant(labels.readinessWriteFailed);
            else
              runReadinessWrite(
                "company.set-readiness-item",
                { projectId, workerProfileId, itemKey, label: item.label, status: "received" },
                projectId,
                () => labels.readinessGotDone.replace("{label}", item.label).replace("{name}", w.name),
              );
          } else if (chip.id.startsWith("ready-checked:")) {
            // `ready-checked:<projectId>:<workerProfileId>:<itemKey>` — the SAME received
            // row the answer named, marked checked (the manager's review, §12)
            const [, projectId, workerProfileId, itemKey] = chip.id.split(":");
            const w = lastReadinessRef.current?.workers.find((x) => x.workerProfileId === workerProfileId);
            const item = w?.itemsReceived.find((i) => i.key === itemKey);
            user(chip.label);
            if (!w || !item) assistant(labels.readinessWriteFailed);
            else
              runReadinessWrite(
                "company.set-readiness-item",
                { projectId, workerProfileId, itemKey, label: item.label, status: "checked" },
                projectId,
                () => labels.readinessCheckedDone.replace("{label}", item.label).replace("{name}", w.name),
              );
          } else if (chip.id.startsWith("ready-ask:")) {
            // `ready-ask:<projectId>:<workerProfileId>` — a work instruction whose
            // body is the REAL gap list, in the project's thread
            const [, projectId, workerProfileId] = chip.id.split(":");
            const last = lastReadinessRef.current;
            const w = last?.workers.find((x) => x.workerProfileId === workerProfileId);
            user(chip.label);
            if (!last || !w) assistant(labels.readinessWriteFailed);
            else {
              const gaps = [...w.missing.map(readinessCodeLabel), ...w.itemsMissing.map((i) => i.label)];
              const body = labels.readinessRequestBody.replace("{title}", last.title).replace("{items}", gaps.join(", "));
              runReadinessWrite("company.request-readiness", { projectId, workerProfileId, body }, projectId, () =>
                labels.readinessAskDone.replace("{name}", w.name),
              );
            }
          } else if (chip.id.startsWith("ready:")) {
            // `ready:<projectId>` — the person picked which live project the
            // readiness question meant; the read is RLS-scoped.
            user(chip.label);
            runProjectReadiness(chip.id.slice(6), "");
          } else if (chip.id.startsWith("task:")) {
            // `task:<projectId|->:<taskId>:<status>` — the person picked which
            // real task the sentence meant; the RPC re-checks who may close it.
            const [, projectId, taskId, status] = chip.id.split(":");
            user(chip.label);
            runTaskStatus(projectId && projectId !== "-" ? projectId : null, taskId, status as WorkTaskStatus);
          } else if (chip.id.startsWith("move-who:")) {
            // `move-who:<workerProfileId>:<fromProjectId>` — the person picked; the
            // destination is asked next from the real project list.
            const [, workerProfileId, fromProjectId] = chip.id.split(":");
            user(chip.label);
            startMoveWorker("", { workerProfileId, fromProjectId });
          } else if (chip.id.startsWith("move:")) {
            // `move:<workerProfileId>:<from>:<to>` — the what-if, nothing written.
            const [, workerProfileId, fromProjectId, toProjectId] = chip.id.split(":");
            user(chip.label);
            runMoveWhatIf(workerProfileId, fromProjectId, toProjectId);
          } else if (chip.id.startsWith("move-confirm:")) {
            // The ONLY chip that changes canonical state — strong tier, token.
            const [, workerProfileId, fromProjectId, toProjectId] = chip.id.split(":");
            user(chip.label);
            runMoveCommit(workerProfileId, fromProjectId, toProjectId);
          } else if (chip.id.startsWith("team-offer-agree:") || chip.id.startsWith("team-offer-decline:")) {
            // A brigade / company offer: the chip carries the offer id only;
            // the RPC re-checks that the caller receives the need.
            user(chip.label);
            const [, offerId, version] = chip.id.split(":");
            void runTeamOfferDecision(
              offerId,
              chip.id.startsWith("team-offer-agree:") ? "accepted" : "declined",
              version ? Number(version) : undefined,
            );
          } else if (chip.id.startsWith("team-offer-thread:")) {
            // The negotiation thread of one offer — the same server gate as
            // the scouting page's "Message" button; null = nothing opens.
            const [, offerId, requestId] = chip.id.split(":");
            user(chip.label);
            setTyping(true);
            openTeamOfferThreadForChat({ offerId, requestId: requestId ?? null, locale })
              .then(({ route }) => {
                setTyping(false);
                if (!route) {
                  assistant(labels.teamOfferThreadFailed);
                  return;
                }
                // `route` carries the locale; the localized router adds its own.
                router.push(route.replace(/^\/[a-z]{2}(?=\/)/, "") as "/dashboard");
              })
              .catch(() => {
                setTyping(false);
                assistant(labels.teamOfferThreadFailed);
              });
          } else if (chip.id === "team-offer-mine") {
            // Offering OUR brigade / company is done on the people page, where
            // the offer form lives (the chat never grows a duplicate of it).
            user(chip.label);
            router.push("/dashboard/company/people" as "/dashboard");
          } else if (chip.id.startsWith("offer-accept:") || chip.id.startsWith("offer-decline:")) {
            // The client's decision: the chip carries the offer id and nothing
            // else; the RPC re-checks the demand is theirs and the offer open.
            user(chip.label);
            runOfferDecision(
              chip.id.slice(chip.id.indexOf(":") + 1),
              chip.id.startsWith("offer-accept:") ? "accepted" : "declined",
            );
          } else if (chip.id.startsWith("connection-accept:") || chip.id.startsWith("connection-decline:")) {
            // The client's answer to an agency's invitation: the chip carries
            // the connection id only; the RPC re-checks the invited e-mail is
            // the caller's and the client company is the active workspace.
            user(chip.label);
            const accept = chip.id.startsWith("connection-accept:");
            runClientBridgeWrite(
              accept ? "company.accept-connection" : "company.decline-connection",
              { connectionId: chip.id.slice(chip.id.indexOf(":") + 1) },
              accept ? labels.connectionAccepted : labels.connectionDeclined,
            );
          } else if (chip.id.startsWith("share-request:")) {
            // Share one of the company's OWN needs with a connected agency.
            user(chip.label);
            const [, connectionId, requestId] = chip.id.split(":");
            runClientBridgeWrite("company.share-request", { connectionId, requestId }, labels.requestShared);
          } else if (chip.id.startsWith("agency-propose:")) {
            // The share-bound handoff: the chip carries the share id and
            // NOTHING else; the RPC re-verifies the share is active and the
            // worker is on THIS agency's roster before any row exists.
            user(chip.label);
            openProposeForm(chip.id.slice(15));
          } else if (chip.id.startsWith("add-document:")) {
            // "Įrašyti: <the manager's row>" from the worker's project answer:
            // the SAME add-document flow the sentence reaches, the type
            // prefilled from the readiness-item to document-type map.
            user(chip.label);
            // `add-document:<type>[:<instruction conversation>]` — the thread
            // id only selects a thread the projects answer ALREADY read under
            // the person's RLS; an unknown id offers no reply.
            const [, chipType, chipConversation] = chip.id.split(":");
            startAddDocument("", { typeSlug: chipType, thenReply: chipConversation ? askReplyThreadsRef.current.get(chipConversation) : undefined });
          } else if (chip.id.startsWith("f:")) {
            // `f:<action>[?field=value&…]` — a chip may carry PREFILL for the
            // form it opens (the answer that names a country the person has
            // not chosen offers the work card with that country already in
            // the list). Visible, editable, still reviewed before any write;
            // the same `initialValues` path the sentence prefills use.
            const [formAction, query] = chip.id.slice(2).split("?");
            openForm(
              formAction,
              undefined,
              undefined,
              query ? Object.fromEntries(new URLSearchParams(query)) : undefined,
            );
          } else if (chip.id.startsWith("download:")) {
            // §19 EXPORT: a canonical file route (Content-Disposition: attachment)
            // — a full navigation so the browser saves it; `router.push` would
            // fetch it as a page. The route re-checks manager role + RLS.
            user(chip.label);
            window.location.assign(chip.id.slice(9));
          } else if (chip.id.startsWith("journal-entries:")) {
            // `journal-entries:<skill slug>:<period>` — the SOURCE ENTRIES
            // behind a work-intelligence answer ("kiek programavau?"), via
            // the journal's EXISTING skill + period drill-down (W5 slice 3 /
            // issue #1689). The workflow hands over the slug and the period;
            // the route is emitted here, as for every other route chip (W4).
            const [, slug, period] = chip.id.split(":");
            if (slug && /^[a-z0-9_-]{1,80}$/.test(slug) && period && /^[a-z]{1,8}$/.test(period)) {
              router.push(`/dashboard/journal?skill=${slug}&period=${period}#journal-entries` as "/dashboard");
            }
          } else if (chip.id.startsWith(VACANCY_CHIP_PREFIX)) {
            // An imported public ad named in an answer (new jobs, saved jobs)
            // is an entity of this workspace: the tap selects it in World
            // State and the Context Panel shows it, the address unchanged —
            // the same transition the find-work row makes. Only without World
            // State to write does it open the public page, as it used to.
            const target = vacancyChipTarget(chip.id, worldRef.current !== null);
            if (target?.kind === "open") worldRef.current?.openEntity(target.ref);
            else if (target?.kind === "navigate") router.push(target.href as "/dashboard");
          } else if (chip.id.startsWith(JOB_CHIP_PREFIX)) {
            // A platform need named in an answer (saved jobs): the worker's
            // `job` entity, the same transition the find-work match row
            // makes. Without World State, the board at that need.
            const target = jobChipTarget(chip.id, worldRef.current !== null);
            if (target?.kind === "open") worldRef.current?.openEntity(target.ref);
            else if (target?.kind === "navigate") router.push(target.href as "/dashboard");
          } else if (chip.id.startsWith("link:")) {
            // Contextual navigation to a REAL canonical surface (rebuild W4)
            // — the chat routes to the one existing screen, it never grows a
            // duplicate view of it. The chip's path is opened EXACTLY as the
            // server wrote it (PR #4014 round 5): a server answer that knows
            // the one organization its link shows binds it there, at ANSWER
            // time (`org=` in the chip id, workspace-href.ts). The tab's
            // workspace at CLICK time is never added — after a switch it is
            // not the workspace the answer was produced for — so a link the
            // server left bare stays bare and the page reads the active one.
            const href: string = chip.id.slice(5);
            router.push(href as "/dashboard");
          }
      }
    },
    [plan, identity, t, labels, user, assistant, withTyping, pushEmbed, openForm, bookingOffers, bookingLabels, renderOfferCards, locale, starterChips,runEducationProgrammes, runPinChip, noteUsage, startPlayerCard, startAddDocument, startInvitations, startFindWork, startProfileSummary, startWorkLog, startAgenda, startEmployerCandidates, startProjects, startEngagements, runAssignWorker, runKeepAssignment, runMoveWhatIf, runMoveCommit, startMoveWorker, router, auth, performContextSwitch, goalContinuation, openConversationTarget, runAgencyRead, openProposeForm, startCapabilities, startCapabilityDoor],
  );
  handleChipRef.current = (chip) => handleChip(chip, "intent");

  /**
   * THE PAPERCLIP ATTACHES A FILE (owner P0 2026-09-23, CASE 5/6/7).
   *
   * It used to be a flow launcher routed by a sticky ref: no file picker ever
   * opened, a click in "work-log context" pushed ANOTHER savable form, and a
   * click with no context posted ANOTHER "Kam skirtas šis failas?" — so
   * several clicks stacked several questions and several forms. Now:
   *
   *   1. an OPEN flow that takes this file gets it, in its own field — the
   *      open form, never a second one;
   *   2. otherwise the conversation holds ONE pending file (the composer shows
   *      it) and asks ONCE what it is for. A new pick replaces the file and
   *      re-asks in place of the old question — never beside it;
   *   3. the answers come from `lib/conversation/file-subject` — the SAME
   *      router a typed "čia mano CV" reaches, with its subject rules: each
   *      door is a self-STATED intent, and "someone else's file" is refused
   *      out loud, never written into the uploader's record.
   *
   * Nothing is uploaded here. Until the chosen flow's own confirm, the file
   * exists only in this browser tab.
   */
  const discardPendingAttachment = useCallback(() => {
    const openId = attachQuestionRef.current;
    attachQuestionRef.current = null;
    attachAnswersRef.current = [];
    // Any chip still on screen now belongs to a question that is gone.
    attachSeqRef.current += 1;
    pendingAttachmentRef.current = null;
    setPendingAttachment(null);
    if (openId) setItems((prev) => prev.filter((it) => it.id !== openId));
  }, []);

  const handleAttachFile = useCallback(
    (file: File) => {
      const open = attachSinksRef.current.current(file);
      if (open) {
        open.attach(file);
        return;
      }
      const answers = attachAnswersForFile(file, {
        identity,
        educationWorkspace: Boolean(educationWorkspace),
      });
      if (answers.length === 0) {
        assistant(t("attachUnsupported"));
        return;
      }
      // ONE question per pending file: a new pick retires the old question
      // (wherever it scrolled to) before the current one is asked.
      const openId = attachQuestionRef.current;
      if (openId) setItems((prev) => prev.filter((it) => it.id !== openId));
      const seq = attachSeqRef.current + 1;
      attachSeqRef.current = seq;
      attachAnswersRef.current = answers;
      pendingAttachmentRef.current = file;
      setPendingAttachment(file);
      const chips: ChoiceChip[] = answers.map((a, i): ChoiceChip => {
        if (a.kind === "surface") {
          if (a.surface === "work_report") {
            return { id: "link:/dashboard/documents", label: t("chipAttachWorkReport") };
          }
          if (a.surface === "organization_document") {
            return { id: "link:/dashboard/documents", label: t("chipAttachOrgDocument") };
          }
          return {
            id: "link:/dashboard/company/people#people-import-section",
            label: labels.chipPeopleImport,
          };
        }
        const label =
          a.kind === "not_yet"
            ? t("chipAttachOther")
            : a.capability === "self_work_evidence"
              ? labels.chipAttachPhoto
              : a.capability === "self_cv_import"
                ? labels.chipAttachCv
                : t("chipAttachDocument");
        return { id: `attach-file:${seq}:${i}`, label };
      });
      chips.push({ id: `attach-file:${seq}:cancel`, label: labels.invCancel });
      // A page link cannot carry the file — say so before it is chosen.
      const text = answers.some((a) => a.kind === "surface")
        ? `${labels.attachChoice}\n${t("attachLinkNote")}`
        : labels.attachChoice;
      attachQuestionRef.current = assistant(text, chips);
    },
    [assistant, educationWorkspace, identity, labels.attachChoice, labels.chipAttachCv, labels.chipAttachPhoto, labels.chipPeopleImport, labels.invCancel, t],
  );

  /** The person answered "what is this file for?". */
  const resolveAttachChoice = useCallback(
    (chip: ChoiceChip) => {
      const [, seqRaw, choice] = chip.id.split(":");
      const file = pendingAttachmentRef.current;
      // A chip of a question that was replaced or cancelled answers nothing.
      if (!file || Number(seqRaw) !== attachSeqRef.current) return;
      if (choice === "cancel") {
        discardPendingAttachment();
        return;
      }
      const answer = attachAnswersRef.current[Number(choice)];
      if (!answer || answer.kind === "surface") return;
      // Answered: the file leaves the composer for where the answer says.
      attachQuestionRef.current = null;
      attachAnswersRef.current = [];
      pendingAttachmentRef.current = null;
      setPendingAttachment(null);
      user(chip.label);
      if (answer.kind === "not_yet") {
        // Understood and honestly refused, through the typed path's own
        // answer — nothing is attached to anyone.
        handleFileIntent(answer.intent);
        return;
      }
      const sinks = attachSinksRef.current;
      switch (answer.capability) {
        case "self_work_evidence": {
          // The form already open takes it; only otherwise does one open.
          const open = sinks.openOf("worklog", file);
          if (open) open.attach(file);
          else withTyping(() => startWorkLog("", { photoFirst: true, file }));
          return;
        }
        case "self_cv_import": {
          const open = sinks.openOf("cv", file);
          if (open) {
            open.attach(file);
            return;
          }
          withTyping(() =>
            pushEmbed(
              <WorkerCvFlow
                initialFile={file}
                onClose={() => startProfileSummaryRef.current("profile")}
                onRegisterAttachSink={sinks.register}
              />,
            ),
          );
          return;
        }
        case "self_document":
          // The document is RECORDED first (type, country, validity) — the
          // file then goes into that record's own file embed.
          startAddDocument("", { file });
          return;
        default:
          handleFileIntent(answer.intent);
      }
    },
    [discardPendingAttachment, handleFileIntent, pushEmbed, startAddDocument, startWorkLog, user, withTyping],
  );
  attachChoiceRef.current = resolveAttachChoice;

  /** V9 value-intent: the honest one-line readback of what was understood —
   *  only facts the structurer actually read, joined plainly. */
  const valueSummary = useCallback(
    (v: ValueStatement): string => {
      const parts: string[] = [];
      if (v.subjectLabel) parts.push(v.subjectLabel);
      else if (v.workType) parts.push(workTypeLabels[v.workType] ?? v.workType);
      if (v.subject === "goods" && v.quantity) parts.push(v.quantity.raw);
      if (v.headcount !== null) {
        // Teams of a stated size read back as both: "12 žmonių (3 brigados po 4)".
        const people = t("valueIntent.people", { count: v.headcount });
        parts.push(
          v.teamCount != null && v.perTeamSize != null
            ? `${people} (${t("valueIntent.teams", { teams: v.teamCount, perTeam: v.perTeamSize })})`
            : people,
        );
      }
      if (v.window) {
        if (v.window.kind === "days_count") {
          parts.push(t("valueIntent.daysCount", { count: v.window.days ?? 0 }));
        } else if (v.window.kind === "from_date" && v.window.startIso) {
          parts.push(t("valueIntent.fromDate", { date: formatDay(v.window.startIso, locale) }));
        } else {
          const base = t(
            `valueIntent.window.${v.window.kind}` as Parameters<typeof t>[0],
          );
          parts.push(
            v.window.days
              ? `${base} (${t("valueIntent.daysCount", { count: v.window.days })})`
              : base,
          );
        }
      }
      if (v.city) parts.push(v.city);
      else if (v.country) parts.push(v.country);
      return parts.join(" · ");
    },
    [t, workTypeLabels, locale],
  );

  /** V9: demand-form prefill from the read statement — initial values only,
   *  every field stays visible/editable and the review step still gates. */
  const demandPrefill = useCallback(
    (v: ValueStatement, original: string): Record<string, string | boolean> => {
      const out: Record<string, string | boolean> = { description: original };
      const roleLabel = v.workType ? workTypeLabels[v.workType] : undefined;
      if (roleLabel) out.role = roleLabel;
      // Real-user walk 2026-09-06: "mano autoservisui reikia 2 mechanikų"
      // opened the form with the role EMPTY. When the closed work-type set
      // misses but the profession lexicon hits, the person reads the
      // profession's name in the field and confirms or edits it — a
      // suggestion (§7), never a canonical column set behind their back.
      else if (v.professionSlug && tProfessions.has(v.professionSlug)) {
        out.role = tProfessions(v.professionSlug as never);
      }
      // Window 6 (production 2026-09-06): an accountant, a lawyer, an
      // engineer, a designer, a project manager, a sales specialist — none
      // is in either closed catalogue, and six of eleven employer sentences
      // opened the form with the role EMPTY. The person's OWN word, in the
      // nominative, is the honest free-text label; no canonical column is
      // set from it (`workType` / `professionSlug` stay null).
      else if (v.roleLabel) {
        out.role = v.roleLabel;
      }
      // The structurer already read the country out of the sentence; without
      // this the form asked for a location the person had just given. The NAME
      // goes in, never the ISO code — the field is something they are about to
      // read and edit.
      const countryLabel = v.country ? countryLabels?.[v.country] : undefined;
      // The CITY the person named stays beside the market — "Rotterdam,
      // Nyderlandai", never just the country (owner contract 2026-09-04 §9).
      if (countryLabel) out.location = v.city ? `${v.city}, ${countryLabel}` : countryLabel;
      else if (v.city) out.location = v.city;
      // Derived facts ride the form state unrendered: the executor sets the
      // canonical columns from them (the label above is what the person reads).
      if (v.workType) out.workType = v.workType;
      if (v.country) out.country = v.country;
      if (v.headcount !== null) out.teamSize = String(v.headcount);
      // Teams of a stated size ride the form state unrendered, like the work
      // type: the executor stores them in `structured_v2.team` only while the
      // number of workers still equals teams × size.
      if (v.teamCount != null && v.perTeamSize != null) {
        out.teamCount = String(v.teamCount);
        out.perTeamSize = String(v.perTeamSize);
      }
      if (v.window) {
        if (v.window.kind === "from_date" && v.window.startIso) {
          out.startDate = v.window.startIso;
          // The END, when stated as a date or a duration ("iki spalio 20",
          // "3 savaitėms") — never invented.
          if (v.window.endIso) out.endDate = v.window.endIso;
          out.urgency = daysUntil(v.window.startIso) <= 7 ? "this_week" : "flexible";
        } else {
          out.urgency = v.window.kind === "next_month" ? "flexible" : "this_week";
          // A coarse window ("kitą mėnesį", "kitą savaitę") has a first day:
          // it goes into the editable start field as the suggestion it is
          // (production 2026-09-06 left the start empty for "kitą mėnesį").
          if (v.window.startIso) out.startDate = v.window.startIso;
        }
      }
      return out;
    },
    [workTypeLabels, countryLabels, tProfessions],
  );

  /** V10 §36: the LAST value interpretation, held for explicit corrections.
   *  Component state ONLY — nothing from this pair is ever persisted, so a
   *  correction can never create a duplicate inquiry. */
  const lastValueRef = useRef<{ statement: ValueStatement; text: string } | null>(
    null,
  );

  /**
   * V10: render a value statement through channel DISCOVERY — the honest
   * readback ("as you state it"), only-missing questions, and the real
   * next step the registry verdict allows. Shared by the offer-value intent
   * and the correction path, so both render identically.
   */
  const renderValueStatement = useCallback(
    (v: ValueStatement, text: string) => {
      const summary = valueSummary(v);
      const understood = summary
        ? t("valueIntent.understood", { summary })
        : null;
      const questions = v.missing
        .filter(
          (m): m is "location" | "window" | "quantity" | "headcount" | "team_size" =>
            m === "location" ||
            m === "window" ||
            m === "quantity" ||
            m === "headcount" ||
            // Teams named without a size or as a range: ask about the teams.
            m === "team_size",
        )
        .map((m) => t(`valueIntent.ask.${m}` as Parameters<typeof t>[0]));

      const discovery = discoverChannels(v, text);
      // RESTRICTED categories: every channel refused — a clear refusal, no
      // alternatives, and no stored interpretation to "correct" into a route.
      const restricted =
        discovery.options.length > 0 &&
        discovery.options.every(
          (o) =>
            o.verdict.kind === "UNSUPPORTED" &&
            o.verdict.reasonKey === "restricted_category",
        );
      if (restricted) {
        lastValueRef.current = null;
        assistant(t("valueIntent.unsupported"));
        return;
      }
      lastValueRef.current = { statement: v, text };

      if (v.subject === "goods") {
        const marketplace = discovery.options.find(
          (o) => o.channelId === "internal_marketplace_listings",
        );
        const verdict = marketplace?.verdict;
        if (verdict?.kind === "CAN_ROUTE") {
          // A real next step on the existing work-bounded listings board.
          assistant(
            [
              understood,
              // review of #2434: a goods subject (produce, handmade, household,
              // other) is not a "work-related resource" — say Goods.
              typeof verdict.listingCategory === "string" &&
              verdict.listingCategory.startsWith("goods_")
                ? t("valueIntent.goodsListableGoods")
                : verdict.listingKind === "rental"
                  ? t("valueIntent.goodsListableRental")
                  : t("valueIntent.goodsListable"),
              ...questions,
            ]
              .filter((l): l is string => Boolean(l))
              .join("\n"),
            [
              {
                id: "link:/dashboard/listings",
                label: t("valueIntent.chipListings"),
              },
            ],
          );
          return;
        }
        if (verdict?.kind === "LEGAL_CHECK_REQUIRED") {
          // Food/produce: name plainly WHAT has to be checked, then the
          // channel truth — the goods board accepts a draft and asks for the
          // legal acknowledgement on publish (audit 2026-10-16, M-1). Nothing
          // is saved here; the chip opens the board.
          assistant(
            [
              understood,
              t("valueIntent.legalCheckFood"),
              t("valueIntent.goodsChannelGated"),
            ]
              .filter((l): l is string => Boolean(l))
              .join("\n"),
            [
              {
                id: "link:/dashboard/listings",
                label: t("valueIntent.chipListings"),
              },
            ],
          );
          return;
        }
        // (The former category_not_supported branch is gone: since M-1 the
        // marketplace channel never emits it for a lawful goods statement.)
        // NEEDS_MORE_INFORMATION → the unclear branch below asks for it.
      }

      if (v.subject === "service") {
        assistant(
          [understood, t("valueIntent.serviceNext"), ...questions]
            .filter((l): l is string => Boolean(l))
            .join("\n"),
          [
            {
              id: "link:/dashboard/services",
              label: t("valueIntent.chipServices"),
            },
          ],
        );
        return;
      }

      if (v.subject === "work_capacity" && identity === "person") {
        // Real next steps: the existing work-card form persists the
        // availability fields; find-work runs the existing search over
        // the open inquiries the person can see now.
        assistant(
          [understood, t("valueIntent.capacityNext"), ...questions]
            .filter((l): l is string => Boolean(l))
            .join("\n"),
          [
            { id: "f:worker.save-work-card", label: labels.chipCard },
            { id: "jobs", label: labels.chipJobs },
          ],
        );
        return;
      }

      if (
        (v.subject === "workforce" || v.axis === "seek") &&
        identity === "company"
      ) {
        if (understood) assistant(understood);
        openForm(
          "company.create-demand",
          undefined,
          undefined,
          demandPrefill(v, text),
        );
        return;
      }

      /**
       * §2, fourth instance. The statement was READ as a workforce need —
       * `v.subject === "workforce"` is the structurer's own verdict — and then
       * a person who holds the company role but is standing in their personal
       * space was told "I am not sure whether you are offering something or
       * looking for something". The product understood them and then said it
       * did not.
       *
       * Same correction as #1278 and the same two labels: say what was read,
       * then hand them the door. Nothing is switched on their behalf and a
       * person with no company role still falls through to the honest
       * ambiguity question below, because for them the reading really is
       * unclear.
       */
      if (
        (v.subject === "workforce" || v.axis === "seek") &&
        canActAsEmployer
      ) {
        if (understood) assistant(understood);
        assistant(labels.employerBridgeHint, [
          // The person's organizations first: picking one switches, and the
          // goal in flight continues there (`goalContinuation`), so the need
          // form opens with what was already said. Then the page door.
          ...workspaceChips,
          {
            id: "link:/dashboard/company/needs#demand-intake",
            label: labels.chipNeedWorkers,
          },
        ]);
        return;
      }

      // Ambiguous — say what WAS read, ask what would disambiguate.
      assistant(
        [understood, t("valueIntent.unclear"), ...questions]
          .filter((l): l is string => Boolean(l))
          .join("\n"),
        starterChips,
      );
    },
    [
      assistant,
      t,
      valueSummary,
      demandPrefill,
      identity,
      canActAsEmployer,
      labels.chipCard,
      labels.chipJobs,
      labels.employerBridgeHint,
      labels.chipNeedWorkers,
      workspaceChips,
      openForm,
      starterChips,
    ],
  );

  const handleSend = useCallback(
    /**
     * `sent` is the RAW sentence exactly as typed. It is what the person
     * sees in the thread, what the router classifies and what the goal
     * records. Below, `text` becomes the sentence the HANDLERS see — the
     * same thing for a new goal, and the whole goal so far for a
     * continuation (see the comment where it is derived).
     */
    (sent: string, originArg?: unknown) => {
      const turn = plan.reset();
      const withTyping = plan.typing(setTyping, turn);
      setTyping(false);
      user(sent);
      // QA Q-4: whatever is sent, a pending hand-off is consumed — the composer
      // that mounts after the first turn must not offer the sentence again.
      setSayPrefill("");
      // Anything that is not exactly "voice" is a typed turn (callbacks may
      // hand this function a second, unrelated argument).
      const origin: TurnOrigin = originArg === "voice" ? "voice" : "typed";
      turnOriginRef.current = origin;
      // A lookup belongs to this sentence even if a later turn is typed.
      const needsTap = {
        switchContext: singleMatchNeedsChip(turnOriginRef.current, "switchContext"),
        openConversation: singleMatchNeedsChip(turnOriginRef.current, "openConversation"),
        writeEmployer: singleMatchNeedsChip(turnOriginRef.current, "writeEmployer"),
      };
      if (origin === "typed") voiceProvenanceRef.current = null;
      // A bare "yes" from speech is noise, never an acceptance: the person is
      // pointed at the button on the card (a spoken "yes" is NOT the
      // confirmation) and nothing is routed, continued or executed.
      if (preRouteDisposition({ origin, text: sent }) === "refuse-bare-affirmation") {
        assistant(t("voiceBareYes"));
        return;
      }

      // V10 §36: an explicit correction ("Ne 30, o 300 kg") of the LAST
      // interpretation replaces exactly the corrected fact and re-renders
      // the SAME statement — state only, nothing dispatched or persisted.
      // A bare restatement is NOT a correction and falls through to full
      // structuring below.
      const last = lastValueRef.current;
      if (last) {
        const corrected = applyCorrection(
          last.statement,
          sent,
          new Date().toISOString().slice(0, 10),
        );
        if (corrected) {
          const changes = corrected.changes
            .map((c) =>
              c.previous
                ? t("valueIntent.changeInsteadOf", {
                    next: c.next,
                    previous: c.previous,
                  })
                : c.next,
            )
            .join("; ");
          withTyping(() => {
            // The OLD value is named as replaced — never silently swapped.
            assistant(t("valueIntent.corrected", { changes }));
            renderValueStatement(corrected.statement, last.text);
            // A corrected value statement is still the same goal in flight —
            // the early return must not leave it un-aged.
            goalRef.current = advanceGoal({
              goal: goalRef.current,
              kind: "correction",
              routedIntent: goalRef.current?.intent ?? "unknown",
              text: sent,
            });
          });
          return;
        }
      }

      /**
       * ── IS THIS A COMMAND AT ALL? (takeover slice A, 2026-09-10) ─────────
       *
       * A staffing agency typed its OWN NAME and the product opened an
       * employer demand intake:
       *
       *     "Baltic Staffing Group"  →  need-workers  (score 3, one keyword)
       *
       * `understand` is a layer ABOVE the router, so nothing that already
       * routed correctly changes: it only re-labels a WEAK match on a
       * REFERENCE-SHAPED utterance. A name is then resolved against the
       * person's own world before anything else happens — never turned into
       * an operation, and never used to create anything.
       */
      /**
       * ── IS THE PERSON HANDING US A FILE, AND WHOSE IS IT? (slice C) ──────
       *
       * Checked BEFORE the intent path, because the intent path is exactly
       * what got this wrong: a bulk candidate import scored as the uploader's
       * own CV. `readFileIntent` requires a DEPOSIT signal ("čia", "įkeliu",
       * "here is", "загружаю"), so a question about a file — "Noriu pamatyti
       * savo CV", "rodyk CV" — is untouched and slice D still runs.
       */
      const fileIntent = readFileIntent(sent);
      if (fileIntent) {
        handleFileIntent(fileIntent);
        goalRef.current = advanceGoal({
          goal: goalRef.current,
          kind: "new-goal",
          routedIntent: "unknown",
          text: sent,
        });
        return;
      }

      const reading = understand(sent);
      if (reading.kind === "reference") {
        handleReference(reading.text);
        // The goal still AGES on this turn — the loop must know a turn
        // happened, which is the bug the turn-kind machinery exists for.
        // `unrelated` is the honest kind: a bare name did not advance
        // whatever we were pursuing, and it did not start a new goal either,
        // because we have not established what it is for yet.
        goalRef.current = advanceGoal({
          goal: goalRef.current,
          kind: "unrelated",
          routedIntent: "unknown",
          text: sent,
        });
        return;
      }

      const { intent: routedIntent, score: routedScore } = classifyIntent(sent);
      // The route the sentence had before the map took it (FN-12.1), asked
      // only for a sentence the map answers: whose space it belongs to is
      // read from that route, below.
      const routedBefore = routedIntent === "market-map" ? classifyIntent(sent).before : undefined;

      /**
       * "RYTOJ SERGU" — the speaker's own absence, said without a filing word,
       * in any served language. No router rule knows these sentences, so they
       * went to the language model (a sentence about the person's health) or
       * were swallowed by whatever goal was open. The reader is narrow (first
       * person, no question), it is asked only when the router found nothing,
       * and the answer is the SAME leave card: prepared here, sent only by
       * the person.
       */
      const ownLeave =
        routedIntent === "unknown" && identity === "person" && readOwnLeaveRequest(sent, todayIso()) !== null;

      /**
       * ── WHAT KIND OF TURN IS THIS? (owner P0 §4, 2026-09-06) ─────────────
       *
       * The deterministic router stays the floor and has just run. This asks
       * the second question it never asked: is this sentence a CONTINUATION
       * of what we were already doing?
       *
       * The observed failure was the absence of this step. "tu jau turi mano
       * duomenis" scored 0, fell to the generic fallback, and the fallback's
       * chip row offered the same import again — twice in a row, because
       * nothing in the loop knew there had been a first time.
       */
      const priorGoal = goalRef.current;
      const turnKind = classifyTurn({
        text: sent,
        routedIntent,
        routedScore,
        goal: priorGoal,
      });
      // WORK EVIDENCE ACROSS TURNS (addendum §5). A work-logging goal
      // accumulates an EVIDENCE payload beside the discovery filters, so a
      // second sentence about the same day enriches one account instead of
      // re-classifying from scratch. Facts are read with the journal's OWN
      // recognizer — no second parser — and a discovery goal is unaffected
      // because `advanceGoal` only merges into a payload that exists.
      const evidenceTurn =
        EVIDENCE_BEARING_INTENTS.has(routedIntent) || priorGoal?.evidence
          ? evidenceFromSuggestions(extractJournalSuggestions(sent), sent)
          : undefined;
      goalRef.current = advanceGoal({
        goal: priorGoal,
        // A complete request of its own never continues the goal in flight.
        kind: ownLeave ? "unrelated" : turnKind,
        routedIntent,
        text: sent,
        evidence: evidenceTurn,
      });

      // A refusal, or a statement that the product already holds what it was
      // asking for, retires EVERY offer that was on the table. Both are the
      // person saying "not this" — the difference is only whether they also
      // told us why, and neither may be answered by repeating the offer.
      if (turnKind === "rejection" || turnKind === "use-known-state") {
        goalRef.current = declineOutstandingOffers(goalRef.current);
      }

      /**
       * A CONTINUATION RE-ENTERS THE GOAL, not the router (owner §1/§4).
       *
       * "gerai, tada ieškok visoje Europoje", "Ne, 12.", "Nuo spalio.",
       * "tu jau turi mano duomenis" — none of these name their destination,
       * and three of the four scored 0. Routed on their own they became a
       * fallback; routed against the goal they are what they actually are:
       * the same goal, with one more thing known about it.
       *
       * Execution is unchanged. This re-enters the SAME handler the goal's
       * intent already had — one dispatcher, one registry, one set of
       * executors — so nothing here can reach a write the sentence could not
       * have reached on its own.
       */
      const continuing =
        goalRef.current !== null &&
        (turnKind === "follow-up" ||
          turnKind === "correction" ||
          turnKind === "use-known-state");

      const intent: ConversationIntent = continuing
        ? goalRef.current!.intent
        : routedIntent;

      /**
       * THE SENTENCE THE HANDLERS SEE.
       *
       * For a new goal it is exactly what the person just typed. For a
       * continuation it is everything said about THIS goal, latest last —
       * because the handlers that prefill a form read facts out of words, not
       * out of `filters`. Without this, "Ne, 12." reopened the employer's
       * intake carrying only "12" and lost the trade named a turn earlier: a
       * correction that destroyed the thing it was correcting (owner §9 F —
       * the canonical state must end up 12 mechanics, not two demands and not
       * ten). A reader that lets the LAST mention win therefore sees the
       * correction, and the rest of the goal survives it.
       */
      const text = continuing ? goalSentence(goalRef.current, sent) : sent;
      // Chat-first execution funnel: was the sentence understood, and by WHOM —
      // the deterministic router (the always-on floor), the ACTIVE GOAL (a
      // continuation the router alone reads as `unknown`), or, failing both,
      // the Gemini proposer (owner approval 2026-09-05). The intent id, the
      // coarse role and the resolution only — never the sentence. "goal" is
      // its own value so the owner can measure how much of the conversation
      // the new memory is actually carrying.
      const trackResolution = (
        resolved: ConversationIntent,
        resolution: "deterministic" | "goal" | "llm",
      ) =>
        trackFunnel(
          resolved === "unknown" ? FUNNEL_EVENTS.chatIntentUnrecognized : FUNNEL_EVENTS.chatIntentRecognized,
          { surface: "chat", step: resolved, role_context: roleContextNow, resolution },
        );
      if (intent !== "unknown") {
        trackResolution(intent, continuing ? "goal" : "deterministic");
      }
      // The own-leave sentence is answered before any continuation of the goal.
      if (ownLeave && startLeaveRequest(sent)) {
        trackResolution("admin-requests", "deterministic");
        return;
      }

      // MY SPACE §4C — the typed sentence is a use of the SAME reference its
      // chip carries ("užrašyk darbą" three times = the log-work chip three
      // times). One counter, one ask, one key space: the ref goes through
      // `noteUsage` exactly like a chip click.
      {
        const sentenceRef = pinRefForSentence(intent, identity === "company" ? "company" : "person");
        if (sentenceRef) noteUsage(sentenceRef, sentencePinLabel(sentenceRef));
      }

      // Set when a route comes from the model's proposal, not from the typed
      // rule: a handler that would act at once (the map) offers instead.
      let proposedByModel = false;

      /**
       * G2: the sentence dispatch goes through THE declarative intent
       * registry (`lib/conversation/intent-registry.ts`). The table is the
       * enumerable contract — domain, read/write class, typing behavior —
       * and these are the component-bound handler implementations it names.
       * Exhaustive in BOTH directions at compile time: a new
       * `ConversationIntent` without a registry row, or a registry row
       * naming a handler missing here, refuses to build — never a silent
       * fallthrough to the generic fallback.
       */
      const handlersFor = (text: string, handlerIntent: ConversationIntent): IntentHandlers => ({
        /**
         * AI-workspace goals (W4). Each one is a real workflow over canonical
         * reads; "find-work" goes through it too, because the sentence may
         * carry World State ("…in Germany") that the plain search would drop
         * on the floor. "Kokias galimybes man gali pasiūlyti?" is the SAME
         * question as "rask man darbą", so `opportunities` maps to the SAME
         * handler in the registry: one matching pipeline, one result surface,
         * no second stack.
         */
        findWork: () => runWorkflow(async () => {
          // THE COMPANY CONTEXT NEVER RUNS THE PERSON'S JOB SEARCH (company
          // walk 2026-09-06, lane G): "ieškau darbo" in the company space
          // answered "5 public ads… searched your whole list" while the panel
          // said the result was unavailable in this context. A job search is
          // the person's own act; the honest answer here is one line and the
          // door to the personal space (the same membership-validated `ws:`
          // switch the context chips run) — rendered through the workflow
          // contract, so the WHY is stated like every other answer.
          // THE ACTIVE WORKSPACE decides, not only the acting role (production
          // walk 2026-10-01): a worker standing in an ORGANIZATION workspace has
          // the person identity but an organization result context, and the
          // search ran and drew a card beside "Šis rezultatas nepasiekiamas
          // dabartiniame kontekste" — the result registry offers the job matches
          // in the personal context only. Same one-line answer + door instead.
          if (identity === "company" || Boolean(auth?.activeOrganizationId || auth?.activeOrgName)) {
            const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
            return {
              kind: "answer" as const,
              text: t("findWorkInCompanyContext"),
              explanation: { why: t("findWorkInCompanyWhy") },
              chips: personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
            };
          }
          // Window 6 (production 2026-09-06): "esu buhalteris, ieškau darbo"
          // ran the search over an unnarrowed board and never read the
          // profession the person had just stated. The search still runs;
          // the ONE fact that would narrow the list is read back FIRST, with
          // the door that records it — before any foreign listing (G-A1).
          /**
           * "tu jau turi mano duomenis" (owner P0 §3/§7/§10, 2026-09-06).
           *
           * The person is not asking for an import — they are telling us to
           * stop asking for one. The answer says what will be used, and it
           * says it from CANONICAL STATE: `true` promises the profile, and
           * `false` admits honestly that there is nothing in it yet rather
           * than claiming to hold data we do not. `null` (the read degraded)
           * claims neither and simply searches.
           */
          if (goalRef.current?.useKnownState) {
            if (personHasProfileData === true) {
              assistant(
                statedConstraintCount(goalRef.current) > 0
                  ? t("knownState.usingProfileNarrowed")
                  : t("knownState.usingProfile"),
              );
            } else if (personHasProfileData === false) {
              assistant(t("knownState.profileEmpty"), [
                { id: "logwork", label: labels.chipLogWork },
              ]);
            }
          }
          const stated = readProfessionStatement(text);
          if (stated) {
            const label =
              stated.professionSlug && tProfessions.has(stated.professionSlug)
                ? tProfessions(stated.professionSlug as never)
                : stated.label;
            assistant(t("professionStatement.readBesideSearch", { label }), [
              { id: `profask:${encodeURIComponent(text)}`, label: t("professionStatement.chipSetProfession") },
            ]);
          }
          // The world earlier turns of THIS goal already narrowed travels
          // with the search; a new goal carries nothing (owner §4).
          return runFindWork(text, goalRef.current?.filters);
        }),
        /**
         * "esu buhalteris" / "dirbu inžinieriumi" / "dirbau projektų vadovu
         * 5 metus" (window 6). The sentence is READ (`readProfessionStatement`,
         * the same reader the router's pattern is built from) and answered
         * with the doors that already exist: the profile's `#profile-edit`
         * section sets a catalogue profession (the chip names that anchor, so
         * it lands on the opened section — in the profession picker when the
         * person has none — not at the top of the page two interactions
         * away from it); work history takes any title in the person's
         * own words (the honest carry for a profession the catalogue lacks);
         * the board searches. A past-tense job opens the work-history form
         * with the title already in it. Nothing is persisted here.
         */
        professionStatement: () => {
          /**
           * A PAST JOB WITH ITS YEARS (2026-09-29): "2019–2022 dirbau įmonėje
           * X Vokietijoje" used to open TODAY's journal card with the current
           * employer preselected. It is the person's own work history: the
           * self-declared history form opens with the years and their words,
           * said plainly to be a claim of theirs — not employer-confirmed.
           * The store has no organization / country field yet, so those stay
           * in their words in the title, and the answer says so.
           */
          const period = readPastWorkPeriod(text, Number(todayIso().slice(0, 4)));
          if (period) {
            if (identity === "company") {
              const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
              assistant(
                t("pastWork.notInCompany"),
                personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
              );
              return;
            }
            const role = readProfessionStatement(text);
            const words = pastWorkOwnWords(text);
            const rest = role ? words.replace(role.raw, "").replace(/\s+/g, " ").trim() : words;
            const title = role ? (rest ? `${role.label}, ${rest}` : role.label) : words;
            const years = period.isCurrent
              ? t("pastWork.yearsCurrent", { from: period.startYear })
              : period.startYear === period.endYear
                ? String(period.startYear)
                : `${period.startYear}–${period.endYear}`;
            assistant(t("pastWork.understood", { years, title: title || "…" }));
            openForm("worker.add-work-history", undefined, undefined, {
              ...(title.length >= 3 ? { title } : {}),
              startYear: String(period.startYear),
              ...(period.endYear !== null ? { endYear: String(period.endYear) } : {}),
              isCurrent: period.isCurrent,
            });
            return;
          }
          const stated = readProfessionStatement(text);
          if (!stated) {
            askToClarify(t("professionAsk"));
            return;
          }
          const inCatalogue = Boolean(stated.professionSlug && tProfessions.has(stated.professionSlug));
          const label = inCatalogue ? tProfessions(stated.professionSlug as never) : stated.label;
          if (identity === "company") {
            assistant(t("professionStatement.understood", { label }), [
              { id: "link:/dashboard/profile#profile-edit", label: t("professionStatement.chipSetProfession") },
            ]);
            return;
          }
          if (stated.tense === "past") {
            assistant(t("professionStatement.pastJob", { label }));
            openForm("worker.add-work-history", undefined, undefined, { title: stated.label });
            return;
          }
          // Understood, then the REVIEW: the person's current professions are
          // read and the save choices offered (0/1/N stated professions) —
          // the profile's own write path, confirmed by a chip.
          assistant(t("professionStatement.understood", { label }));
          offerProfessionSave(text);
        },
        /**
         * "galiu dirbti nuo spalio 1 d." (production 2026-09-06: answered as a
         * search with no criteria). The person stated WHEN they can work — the
         * availability fact the work card holds. The ONE work-card form opens
         * (the same `worker.save-work-card` the chip "Nurodyti, kada galiu
         * dirbti" opens) with the status set to available and the parsed
         * date in `availableFrom` (`parseAvailabilityStart`: the demand
         * intake's reader for "nuo spalio 5", plus a bare "nuo pirmadienio"). Editable, reviewed, then
         * saved by the form — nothing is persisted from the sentence itself.
         * In the company space the fact belongs to the person, so the answer
         * is the door to the personal space.
         */
        availabilityStatement: () => {
          if (identity === "company") {
            const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
            assistant(
              t("availability.notInCompany"),
              personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
            );
            return;
          }
          const from = parseAvailabilityStart(text, todayIso());
          // A CHANGE REQUEST STATES NOTHING (owner P0 2026-09-22, section A).
          // "Pakeisk mano prieinamumą" asks to edit the fact; it does not
          // claim availability. Pre-filling `available` there would record a
          // fact the person never gave — the same card, but words in their
          // mouth. A STATEMENT ("galiu dirbti nuo pirmadienio") still
          // pre-fills, because they did say it.
          const changeRequest = isAvailabilityChangeRequest(text);
          assistant(
            changeRequest
              ? t("availability.changeRequested")
              : from
                ? t("availability.understoodFrom", { date: formatUtcDate(from, locale, { dateStyle: "medium" }) ?? from })
                : t("availability.understood"),
          );
          openForm(
            "worker.save-work-card",
            undefined,
            undefined,
            changeRequest
              ? {}
              : {
                  availabilityStatus: "available",
                  ...(from ? { availableFrom: from } : {}),
                },
          );
        },
        /**
         * "Mano atlyginimo lūkestis nuo 2500 iki 3500 eurų" (2026-09-29): the
         * person states a PAY EXPECTATION. Its one home is the work card's
         * pay, so the SAME `worker.save-work-card` form opens with the
         * figures and their unit laid over what the card holds; nothing is
         * written until the person saves it. An unreadable figure is asked
         * about, never guessed.
         */
        /**
         * "Kalbu angliškai ir rusiškai" (2026-09-29): the languages the person
         * named, one language form each (worker.add-language — the profile's
         * own write), prefilled; a level only when they said one. The
         * sentence writes nothing.
         */
        /**
         * "Išmokau skaityti techninius brėžinius" (2026-09-29): the person's
         * words, offered as their own skill claim; the chip saves it through
         * the profile's path. Never marked verified.
         */
        /**
         * "Parodyk išsaugotus darbus" (Chat ↔ visual loop walk, 2026-09-29):
         * the private saved list the opportunities page renders — the SAME
         * board read — with doors back into the real page and the saved ads.
         */
        /**
         * "Kokios užduotys projekte …?" (COMPANY loop walk, 2026-09-29): the
         * open tasks from the SAME read task-status resolves against — one
         * project when the sentence names it — with the door to the tasks page.
         */
        openTasks: () => {
          setTyping(true);
          loadOpenTasksForChat()
            .then(plan.bindRead((res) => {
              setTyping(false);
              if (res.kind !== "ok") {
                assistant(t("openTasks.unavailable"));
                return;
              }
              const projectsSeen = [
                ...new Map(
                  res.tasks
                    .filter((x) => x.projectId && x.projectTitle)
                    .map((x) => [x.projectId as string, { value: x.projectId as string, label: x.projectTitle as string }]),
                ).values(),
              ];
              const named = projectNamedInSentence(text, projectsSeen);
              const tasks = named ? res.tasks.filter((x) => x.projectId === named.value) : res.tasks;
              if (tasks.length === 0) {
                assistant(named ? t("openTasks.noneInProject", { project: named.label }) : t("openTasks.none"), [
                  { id: "link:/dashboard/tasks", label: labels.chipTasks },
                ]);
                return;
              }
              const statusLabel = (st: string) =>
                t.has(`openTasks.status_${st}` as never) ? t(`openTasks.status_${st}` as never) : st;
              assistant(
                [
                  named
                    ? t("openTasks.introProject", { count: tasks.length, project: named.label })
                    : t("openTasks.intro", { count: tasks.length }),
                  ...tasks.map(
                    (x) => `• ${x.title}${!named && x.projectTitle ? ` — ${x.projectTitle}` : ""} (${statusLabel(x.status)})`,
                  ),
                ].join("\n"),
                [{ id: "link:/dashboard/tasks", label: labels.chipTasks }],
              );
            }))
            .catch(plan.bindRead(() => {
              setTyping(false);
              assistant(t("openTasks.unavailable"));
            }));
        },
        savedOpportunities: () => {
          if (identity === "company") {
            answerPersonalOnly();
            return;
          }
          setTyping(true);
          loadSavedOpportunitiesForChat()
            .then(plan.bindRead((res) => {
              setTyping(false);
              if (res.kind !== "ok") {
                assistant(t("savedOpportunities.unavailable"));
                return;
              }
              if (res.items.length === 0) {
                assistant(t("savedOpportunities.none"), [{ id: "jobs", label: labels.chipJobs }]);
                return;
              }
              assistant(
                [
                  t("savedOpportunities.intro", { count: res.items.length }),
                  ...res.items.slice(0, 8).map((it) => `• ${it.label}`),
                ].join("\n"),
                [
                  { id: "link:/dashboard/opportunities#opportunities-saved", label: t("savedOpportunities.chipOpen") },
                  // A saved public ad opens in the Context Panel, not on its
                  // public page (`lib/conversation/vacancy-chip.ts`).
                  ...res.items
                    .filter((it) => it.kind === "vacancy")
                    .slice(0, 2)
                    .map((it) => vacancyChip(it.id, it.label.slice(0, 40))),
                  // A saved platform need opens as the worker's `job` in the
                  // Context Panel too. Never under a raw id: a need whose
                  // role has no name is left to the board link above.
                  ...res.items
                    .filter((it) => it.kind === "need" && it.label !== it.id)
                    .slice(0, 2)
                    .map((it) => jobChip(it.id, it.label.slice(0, 40)))
                    .filter((c): c is { readonly id: string; readonly label: string } => c !== null),
                ],
              );
            }))
            .catch(plan.bindRead(() => {
              setTyping(false);
              assistant(t("savedOpportunities.unavailable"));
            }));
        },
        skillStatement: () => {
          if (identity === "company") {
            const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
            assistant(
              t("skillStatement.notInCompany"),
              personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
            );
            return;
          }
          const stated = readSkillStatement(text);
          if (!stated) {
            startProfileSummary("profile");
            return;
          }
          assistant(t("skillStatement.understood", { phrase: stated.phrase }), [
            { id: `skill:save:${encodeURIComponent(stated.phrase)}`, label: t("skillStatement.chipSave") },
          ]);
        },
        languageStatement: () => {
          if (identity === "company") {
            const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
            assistant(
              t("languageStatement.notInCompany"),
              personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
            );
            return;
          }
          const langs = readStatedLanguages(text);
          if (langs.length === 0) {
            assistant(t("languageStatement.askWhich"));
            openForm("worker.add-language");
            return;
          }
          assistant(
            t("languageStatement.understood", {
              list: langs.map((l) => spokenLanguageName(l.lang, locale)).join(", "),
            }),
          );
          for (const l of langs) {
            openForm("worker.add-language", undefined, undefined, {
              lang: l.lang,
              ...(l.level ? { level: l.level } : {}),
            });
          }
        },
        payStatement: () => {
          if (identity === "company") {
            const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
            assistant(
              t("pay.notInCompany"),
              personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
            );
            return;
          }
          const pay = readPayStatement(text);
          assistant(
            pay.kind === "pay"
              ? t("pay.understood", { pay: statedPayText(pay.pay, locale, tWorkCard) })
              : t("pay.askFigure"),
          );
          // One statement: a side the sentence does not name is not kept from the card.
          openForm("worker.save-work-card", undefined, undefined, pay.kind === "pay" ? { salaryMin: "", salaryMax: "", ...payPrefill(pay) } : {});
        },
        /**
         * "Ne 5, o 6 valandas" / "Tai buvo vakar" (2026-09-29): a correction of
         * the entry that EXISTS, never a new one — walked on production, the
         * sentence opened a second 6 h entry that would have counted on top
         * of the first. The newest live entry is named and the canonical
         * supersede editor opens for it (the old entry stays in history as
         * corrected). A confirmed entry is said to be closed to edits. The
         * sentence writes nothing.
         */
        correctWork: () => {
          if (identity === "company") {
            const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
            assistant(
              t("correctWork.notInCompany"),
              personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
            );
            return;
          }
          const ask = readCorrectionAsk(text);
          // "Tai buvo vakar": the journal.correct door — the entry's own
          // correction behind the confirmation card. Hours keep the editor.
          if (ask.kind === "day") {
            startCapabilityDoor("journal.correct", text);
            return;
          }
          setTyping(true);
          loadLatestOwnEntryForCorrection()
            .then((entry) => {
              setTyping(false);
              if (entry.kind === "none" || entry.kind === "no-worker") {
                assistant(t("correctWork.none"), [{ id: "logwork", label: t("chipLogWork") }]);
                return;
              }
              if (entry.kind !== "entry") {
                assistant(t("correctWork.unreadable"));
                return;
              }
              const excerpt = entry.text.length > 80 ? `${entry.text.slice(0, 77)}…` : entry.text;
              if (entry.confirmed) {
                assistant(t("correctWork.confirmed", { date: entry.workDate, text: excerpt }));
                return;
              }
              const change =
                ask.kind === "hours" ? t("correctWork.changeHours", { to: ask.to }) : t("correctWork.changeUnspecified");
              assistant(t("correctWork.found", { date: entry.workDate, text: excerpt, change }), [
                { id: `link:${correctionHref(entry.id)}`, label: t("correctWork.chipEdit") },
              ]);
            })
            .catch(() => {
              setTyping(false);
              assistant(t("correctWork.unreadable"));
            });
        },
        /**
         * "Atšauk mano atostogas", "sustabdyk projektą Alfa", "withdraw our
         * offer" (owner order 2026-12-19): a reviewed capability door. The
         * door reads the one object meant and the action's own prepare step
         * returns the card; only the card's button acts.
         */
        capabilityDoor: () => {
          const door = readCapabilityDoor(text);
          if (!door) {
            askToClarify(t("capabilityDoor.unclear"));
            return;
          }
          startCapabilityDoor(door, text);
        },
        /**
         * "Kur dabar dirbu?" (2026-09-29): answered from the person's canonical
         * work contexts — the SAME read the work-log card files under — never
         * from the booking-engagements panel alone, which listed only an ended
         * placement while the active organization was missing. Ended
         * relationships are named as ended. Read-only.
         */
        currentWork: () => {
          if (identity === "company") {
            const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
            assistant(
              t("currentWork.notInCompany"),
              personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
            );
            return;
          }
          setTyping(true);
          listWorkLogEngagements()
            .then(plan.bindRead((res) => {
              setTyping(false);
              // A read that did not answer is not "no work relationship".
              if (res.kind === "unavailable") {
                assistant(t("currentWork.unreadable"));
                return;
              }
              const active = res.kind === "ok" ? res.engagements.filter((e) => e.orgName) : [];
              const ended =
                res.kind === "ok" || res.kind === "no-context" ? (res.endedOrgNames ?? []) : [];
              const lines = [
                active.length > 0
                  ? t("currentWork.now", { list: active.map((e) => e.label).join("; ") })
                  : t("currentWork.none"),
                ...(ended.length > 0 ? [t("currentWork.ended", { list: ended.join(", ") })] : []),
              ];
              assistant(lines.join("\n"), [
                { id: "logwork", label: t("chipLogWork") },
                { id: "engagements", label: labels.chipEngagements },
              ]);
            }))
            .catch(plan.bindRead(() => {
              setTyping(false);
              assistant(t("currentWork.unreadable"));
            }));
        },
        skillGap: () => runWorkflow(() => runSkillGap(text)),
        // A company space asks about the TEAM's work — the organization's
        // journal report, never the person's own (2026-09-29).
        recentJournal: () => runWorkflow(() => {
          // A person asking about A WEEK also sees it (owner §21): the reply
          // is unchanged, and the calendar panel opens on this week's rhythm.
          if (identity !== "company" && asksAboutAWeek(text)) openResultRef.current("calendar");
          return identity === "company" ? runOrganizationJournal(text) : runRecentJournal(text);
        }),
        // Work intelligence by sentence (issue #1689, owner lines 2–7): the
        // intent names the facet, ONE workflow reads the ONE model.
        workIntelligence: () => runWorkflow(() => runWorkIntelligenceQuestion(text, handlerIntent)),
        figures: () => runWorkflow(() => runFigures()),
        openProject: () => runWorkflow(() => runOpenProject(text)),
        // G8: the typed sentence runs the SAME functions the `projects` and
        // `candidates` chips run — never a second engine for the same request.
        projectsList: () => startProjects(),
        employerCandidates: () => startEmployerCandidates(),
        findWorkers: () => runWorkflow(() => runFindWorkers()),
        contextReadback: () => runWorkflow(() => runContextReadback()),
        // "Kas susidomėjo mano poreikiu?" — routed by IDENTITY, because the
        // sentence means two different real things. For the employer it is
        // "which of my demands, and who is on them" (the demand list whose
        // chips run scouting in-panel). For the worker it is their own board,
        // where "Mano susidomėjimai" carries the company's answer. Neither
        // branch invents a candidate the reader is not allowed to see.
        // A person who can act as an employer but is standing in their
        // personal space used to get a JOB SEARCH — an answer to neither
        // reading of the question. The honest answer there is to ASK rather
        // than to guess: both readings answer INSIDE the workspace (W8) —
        // these are the existing in-chat results the starter chips run,
        // carrying labels that name the two readings, never `link:` routes
        // out of the chat-first workspace (`w8-employer-chat-workspace`
        // refuses those by name).
        interestInbox: () => {
          if (identity === "company" || !canActAsEmployer) {
            runWorkflow(() =>
              identity === "company" ? runFindWorkers() : runFindWork(text),
            );
            return;
          }
          withTyping(() =>
            assistant(labels.interestInboxAmbiguous, [
              { id: "candidates", label: labels.chipInterestOnMyNeeds },
              { id: "jobs", label: labels.chipMyOwnInterest },
            ]),
          );
        },
        // ONE ACTIVE CONTEXT by sentence (gap G1) — resolves the target
        // against the caller's real workspace list, asks when ambiguous.
        switchContext: () => startSwitchContext(text, turn, needsTap.switchContext),
        // RENAME THE ACTIVE ORGANIZATION (owner program 2026-09-23): the
        // server says whether it can be renamed here, then the ONE confirm
        // form opens prefilled — see `startRenameOrganization`.
        renameOrganization: () => startRenameOrganization(text),
        // These run a real async server read with their own typing cue.
        //
        // THE ACTING IDENTITY DECIDES WHOSE PROFILE (owner program
        // 2026-09-23). Acting for a company or agency, `profile` — whether the
        // router or the model proposed it — answers with the COMPANY's next
        // step (the manager's own ladder, else the company hub), never the
        // person's ladder of language / work history / work card chips, which
        // is the wrong actor's answer (prod 2026-09-06: the proposer picked
        // `profile` for a company sentence). The person's own profile stays
        // one tap away through the explicit "Mano profilis" chip.
        //
        // NOT A FIX FOR THE DESYNCED STATE (map RC3, OPEN — owner decision:
        // does the acting identity follow the workspace?). `identity` is
        // `profiles.active_role`, while the workspace comes from the stored
        // pointer. With active_role `worker` inside an agency workspace — the
        // owner's own state on 2026-09-23 — `identity` is "person" and this
        // gate does not fire. The rename does not depend on it (the server
        // resolves the workspace); this gate does.
        profileSummary: () =>
          identity === "company" ? startCompanyNextStep() : startProfileSummary("profile"),
        // The COMPANY workspace asks about the company, never about the
        // person behind it (see `startCompanyNextStep`).
        nextActionSummary: () =>
          identity === "company" ? startCompanyNextStep() : startProfileSummary("next"),
        resumeSummary: () => startProfileSummary("resume"),
        criteria: () => startCriteria(),
        // The canonical card, rendered IN the conversation (§5.1).
        playerCard: () => startPlayerCard(),
        // §7.1 — the real work relationships, in the panel. Saying "end my
        // engagement" opens the LIST, never a confirmation: the confirmation
        // belongs to one real row and is minted there.
        engagements: () => startEngagements(),
        // W6 slice 3D — the real state of the person's experiences, plus one
        // chip per interaction they could actually describe. Never a form.
        experiences: () => startExperiences(),
        // Real agenda readback from the canonical Time Engine (async, own
        // typing cue) — no longer a bare navigation hint.
        agenda: () => startAgenda(),
        cvChip: () => handleChip({ id: "cv", label: "" }, "intent"),
        offersChip: () => handleChip({ id: "offers", label: "" }, "intent"),
        // A sentence that NAMES the journal is a request, not a vague
        // mention: open the flow instead of answering with the clarify
        // question the user cannot escape by rephrasing.
        logWork: () =>
          startWorkLog(text, { explicit: isExplicitJournalRequest(text) }),
        // Employer demand (rebuild W4): the canonical intake as an inline
        // form — for the employer identity only; a worker typing about
        // workers gets the honest fallback, never a wrong-audience form.
        // V9: what the sentence already SAID pre-fills the form (visible,
        // editable, still reviewed — nothing submitted on their behalf).
        /**
         * SUPPLY — "AŠ TURIU / GALIU" (owner window 7 §4, 2026-09-06).
         *
         * "Turime 20 suvirintojų ir ieškome jiems darbo Nyderlanduose."
         * Before this handler that sentence reached `find-work`: a staffing
         * agency with twenty welders was answered as one person hunting for a
         * job. The market has two sides and the product only heard one.
         *
         * It opens the SAME canonical intake a need uses, in its supply
         * wording, stamped `intent: "partner"` → `customer_requests` with
         * `kind = 'agency_offer'`. One intake, one schema, one confirmation
         * token, one executor — the door was the only thing missing.
         */
        /**
         * "NORIU PASIŪLYTI SAVO KOMANDĄ" (owner P1 2026-11-22) — the ONE
         * team-offer flow, in the conversation: the organisation offers itself
         * against an open need (`TeamDemandOfferForm`, kind "organization", the
         * form the people page carries). It writes nothing until its own
         * button; `offer_team_to_demand_v1` re-checks who may offer.
         */
        offerTeam: () => {
          const orgId = auth?.activeOrganizationId;
          if (identity === "company" && orgId) {
            pushEmbed(<TeamDemandOfferForm teamId={orgId} memberCount={0} kind="organization" defaultOpen />);
            return;
          }
          if (canActAsEmployer && workspaceChips.length > 0) {
            withTyping(() => assistant(t("offerCapacity.needsCompany"), workspaceChips));
            return;
          }
          withTyping(() =>
            assistant(t("offerCapacity.personalSpace"), [
              { id: "f:company.create-organization", label: labels.chipCreateOrganization },
              { id: "link:/dashboard/services", label: t("valueIntent.chipServices") },
            ]),
          );
        },
        offerCapacity: () => {
          if (identity === "company") {
            openForm(
              supplyOfferFormSpec(),
              undefined,
              undefined,
              demandPrefill(structureValueStatement(text), text),
            );
            return;
          }
          if (canActAsEmployer && workspaceChips.length > 0) {
            // They DO represent a company — just not in this space. Capacity
            // belongs to an organisation, never to a personal profile, so the
            // honest answer is the real switch, not a refusal.
            withTyping(() => assistant(t("offerCapacity.needsCompany"), workspaceChips));
            return;
          }
          // A person with no organisation. Offering other people's capacity
          // is an organisation's act; what this person CAN do is offer their
          // own service or start the organisation — both already exist.
          withTyping(() =>
            assistant(t("offerCapacity.personalSpace"), [
              { id: "f:company.create-organization", label: labels.chipCreateOrganization },
              { id: "link:/dashboard/services", label: t("valueIntent.chipServices") },
            ]),
          );
        },
        needWorkers: () => {
          if (identity === "company") {
            openForm(
              "company.create-demand",
              undefined,
              undefined,
              demandPrefill(structureValueStatement(text), text),
            );
          } else if (canActAsEmployer) {
            // They ARE an employer, just not in that workspace right now.
            // Say so and hand them the door rather than pretending not to
            // understand a sentence the product understood perfectly. The
            // door is the company itself first: picking it switches and the
            // SAME sentence continues there (`goalContinuation`), so the need
            // form opens with what was already said — five stays five.
            assistant(labels.employerBridgeHint, [
              ...workspaceChips,
              {
                id: "link:/dashboard/company/needs#demand-intake",
                label: labels.chipNeedWorkers,
              },
            ]);
          } else {
            // A private person who is an employer nowhere. The sentence NAMED a
            // trade ("reikia santechniko"), so the router scored it as employer
            // demand — but for a private person that is a JOB TO BE DONE (§33),
            // and the door for it already exists (the service-request loop);
            // the door to become an employer exists too. On production
            // (2026-09-06) this branch answered the not-understood menu for a
            // sentence the product had understood perfectly.
            assistant(labels.serviceNeedHint, [
              {
                id: "link:/dashboard/service-requests",
                label: labels.chipServiceRequests,
              },
              {
                id: "link:/dashboard/start/company",
                label: labels.chipCreateOrganization,
              },
            ]);
          }
        },
        // §33 — "reikia, kad kas nors sutaisytų stogą" is a request for a
        // JOB TO BE DONE, not for somebody to fill a job. Routes to the
        // surface that already exists for exactly this (a buyer discovering
        // active offerings and requesting one) rather than growing a second
        // intake inside the chat. Not identity gated: needing a service is
        // not a workspace role.
        needService: () =>
          assistant(labels.serviceNeedHint, [
            {
              id: "link:/dashboard/service-requests",
              label: labels.chipServiceRequests,
            },
          ]),
        // V9/V10: read the statement, run channel DISCOVERY, render the
        // honest options (renderValueStatement — shared with the
        // correction path so both render identically).
        offerValue: () =>
          renderValueStatement(structureValueStatement(text), text),
        // "Noriu rasti partnerių savo verslui" — a business-side request:
        // company context → the marketplace doors; personal context → which
        // company, then the same doors. Never the job search.
        findPartners: () => startFindPartners(text),
        findHousing: () => startFindHousing(text),
        // "Kaip pridėti žmogų?" / "Kur mano valandos?" - HOW to use the product,
        // in plain words WITH the way to do it (chips to the existing surfaces).
        // The topic is read from the same sources the router rule is built from.
        openConversation: () => startOpenConversation(text, turn, needsTap.openConversation),
        // "Kokių naujų darbų man atsirado?" - the person's own preferences over
        // the ONE job-alert matching (same as the notification bell). A company
        // workspace has no such act; a failed read is never "no new jobs".
        newJobs: () => {
          if (identity === "company" || Boolean(auth?.activeOrganizationId || auth?.activeOrgName)) {
            const personal = (auth?.workspaces ?? []).find((w) => w.kind === "personal");
            assistant(
              t("findWorkInCompanyContext"),
              personal ? [{ id: `ws:${personal.id}`, label: t("workspacePersonal") }] : undefined,
            );
            return;
          }
          setTyping(true);
          loadNewJobsForChat()
            .then(plan.bindRead((res) => {
              setTyping(false);
              if (res.kind === "ok") {
                assistant(
                  [
                    t("newJobsIntro", { count: String(res.jobs.length) }),
                    ...res.jobs.map(
                      (j) => `• ${[j.title, j.country, j.salary].filter(Boolean).join(" · ")}`,
                    ),
                  ].join("\n"),
                  [
                    // Each new ad opens in the Context Panel, not on its
                    // public page (`lib/conversation/vacancy-chip.ts`).
                    ...res.jobs.map((j) => vacancyChip(j.id, j.title.slice(0, 40))),
                    { id: "link:/dashboard/opportunities", label: t("newJobsAll") },
                  ],
                );
              } else if (res.kind === "empty") {
                assistant(t("newJobsNone"), [{ id: "link:/dashboard/opportunities", label: t("newJobsAll") }]);
              } else if (res.kind === "incomplete") {
                assistant(
                  t(res.missing.includes("profession") ? "newJobsNeedProfession" : "newJobsNeedCountry"),
                  [{ id: "f:worker.save-preferences", label: labels.chipPrefs }],
                );
              } else if (res.kind === "no-worker") {
                assistant(t("newJobsNoProfile"), [{ id: "profile", label: labels.chipProfile }]);
              } else {
                assistant(t("newJobsUnavailable"));
              }
            }))
            .catch(plan.bindRead(() => {
              setTyping(false);
              assistant(t("newJobsUnavailable"));
            }));
        },
        productHelp: () => {
          const topic = readHelpTopic(text);
          if (!topic) {
            startCapabilities();
            return;
          }
          const labelOf = (key: string): string =>
            key === "workHoursChip"
              ? labels.workHoursChip
              : key === "activityChip"
                ? labels.activityChip
                : t(`productHelp.chips.${key}` as never);
          assistant(
            t(`productHelp.${topic.id}` as never),
            helpChipsFor(topic, identity === "company" ? "company" : "person").map((c) => ({
              id: `link:${c.target}`,
              label: labelOf(c.label),
            })),
          );
        },
        // Honest blocked/hint answers explain themselves; repeating the same
        // four-item menu under every one of them taught users to ignore the
        // chips entirely. The menu stays where it is a menu: the greeting
        // and the not-understood fallback.
        //
        // "Kas vyksta mano įmonėje?" — the same link-chip move as the admin
        // areas: route to the ONE canonical company screen rather than grow
        // a second company view inside the chat. Identity-gated exactly like
        // `need-workers`: a person in their personal space has no company
        // hub to open — but a company owner asking what is happening in
        // their company gets their company, not a shrug, whichever workspace
        // they happen to be standing in.
        companyOverview: () => {
          if (identity === "company" || canActAsEmployer) {
            assistant(labels.adminRouteHint, [
              { id: "link:/dashboard/company", label: labels.chipCompanyHub },
            ]);
          } else {
            answerNeedsOrganization();
          }
        },
        // "Sukurk įmonės profilį" — START an organization. Routes to the ONE
        // canonical setup surface (`/dashboard/start/company`) — the
        // verification ladder, the ownership rules and the persistence all
        // stay where they already live. NOT identity-gated: starting an
        // organization is precisely what a person WITHOUT one does. Somebody
        // who already acts as an employer is offered their existing
        // workspace alongside it — creating a second company is legitimate,
        // but landing on a blank form when they meant "my company" is the
        // dead end this pass exists to remove.
        createOrganization: () =>
          assistant(
            labels.createOrganizationHint,
            canActAsEmployer
              ? [
                  {
                    id: "link:/dashboard/start/company?new=1",
                    label: labels.chipCreateOrganization,
                  },
                  { id: "link:/dashboard/company", label: labels.chipCompanyHub },
                ]
              : [
                  {
                    id: "link:/dashboard/start/company?new=1",
                    label: labels.chipCreateOrganization,
                  },
                ],
          ),
        // "Kiek turiu LMC?" — a `link:` chip to the ONE canonical surface,
        // not a second balance rendered in the thread: the figure comes from
        // `lmc_account_balances` under the caller's own RLS, and a number
        // repeated in two places is a number that will eventually disagree
        // with itself — on money, that is not a cosmetic problem. The anchor
        // matters as much as the route: dropping somebody at the top of a
        // settings page is not an answer to "how much do I have".
        lmc: () =>
          assistant(labels.chipLmc, [
            { id: "link:/dashboard/account#lmc", label: labels.chipLmc, line: 0 },
          ]),
        // "Parodyk mano sutartis" / "my orders" — the two canonical order
        // screens. `link:` chips only: nothing is created, sent or accepted
        // by the sentence (no autonomous commercial operation).
        commercial: () =>
          assistant(labels.chipCommercial, [
            { id: "link:/dashboard/commercial", label: labels.chipCommercial, line: 0 },
            { id: "link:/dashboard/service-requests", label: labels.chipServiceRequests },
          ]),
        // "Kokia mano prenumerata?" — the account plan fold (its hash opener
        // expands it). Read-only by construction: the chip is a door, and
        // paying or cancelling stays the person's own click on that page.
        billingPlan: () =>
          assistant(labels.chipBillingPlan, [
            { id: "link:/dashboard/account#account-plan", label: labels.chipBillingPlan, line: 0 },
            { id: "link:/dashboard/account#lmc", label: labels.chipLmc },
          ]),
        // "Ką turiu patvirtinti?" — the approvals area. A `link:` chip is
        // the sanctioned move here: it routes to the ONE canonical screen
        // and never grows a second view of it.
        adminApprovals: () =>
          assistant(labels.adminRouteHint, [
            {
              id: "link:/dashboard/network?area=approvals",
              label: labels.adminApprovalsChip,
            },
          ]),
        // "Noriu pateikti atostogų prašymą" — the filing half of the same
        // engine (leave, trip, expense), same routing rule.
        adminRequests: () => {
          if (startLeaveRequest(text)) return;
          assistant(labels.adminRouteHint, [
            {
              id: "link:/dashboard/network?area=requests",
              label: labels.adminRequestsChip,
            },
          ]);
        },
        // "Parodyk mano tabelį" — the timesheet documents live under the
        // planning page's dedicated timesheets view.
        timesheets: () =>
          assistant(labels.adminRouteHint, [
            {
              id: "link:/dashboard/planning?section=timesheets",
              label: labels.timesheetsChip,
            },
          ]),
        hoursReportSchedule: () => startHoursReportSchedule(text),
        // ── §9 chat-first coverage ────────────────────────────────────────
        // Six domains the product already ships, each of which could only be
        // reached by KNOWING ITS URL until now. Every one answers the same
        // way the admin areas do: the honest route hint plus ONE chip
        // carrying a human label to the single canonical screen. No second
        // view of the domain grows inside the thread, and — because these are
        // route-class — no second write path either: the screen the chip
        // opens owns its own writes, with its own confirmations.
        //
        // "Įkelk tabelį" lands on the hours screen in its import mode: the
        // historical grid and today's quick entry produce the same canonical
        // allocations, so they are one surface, not two.
        //
        // ── BUT ONLY FOR THE ACTOR WHOSE SURFACE THAT IS ─────────────────
        // (owner readiness window 2026-09-09, Priority 6)
        //
        // `hours-import` is reached by BOTH actors: #1670 made it the front
        // door for "I want to upload my old work history", which is §7's
        // foundational PERSON journey, and it is also the employer's
        // timesheet import. One chip served both, and it pointed at
        // `/dashboard/hours`, whose own page header calls it "the operator's
        // daily surface" and which answers `states.noCompany` to anyone
        // without a company. So a person asking to bring their history in was
        // sent to a screen that tells them they have no company.
        //
        // #1678 fixed the IDENTITY (they are no longer signed up as an
        // organisation); this fixes the DESTINATION. Both chips already
        // exist and are exactly what `cvChoose` offers a person — the CV
        // import flow and their profile. No new route, no new label, no
        // second import model.
        // ── AND FOR THE ORGANIZATION, TO THE RECONSTRUCTION, NOT THE FORM ──
        // (owner human walk 2026-09-16, design/final/03 §3 P0-1)
        //
        // "noriu įkelti istorinius duomenis" → this intent → a chip to
        // `/dashboard/hours?import=1`, whose gate answered "first create at
        // least one object". The person asked to bring reality in and was
        // handed a prerequisite the file itself satisfies. The organization's
        // canonical historical import (`/dashboard/company/history`, the ONE
        // evidence import engine) reads the same grid AND the long tables,
        // matches people and sites, PREPARES the missing ones in the preview
        // plan and asks only about real ambiguity. The hours grid is a format
        // of that engine and is linked from the door — never a second importer.
        timesheetImport: () =>
          identity === "person"
            ? assistant(labels.adminRouteHint, [
                { id: "cv", label: labels.chipCv },
                { id: "profile", label: labels.chipProfile },
              ])
            : assistant(labels.historyImportHint, [
                {
                  id: "link:/dashboard/company/history",
                  label: labels.historyImportChip,
                },
              ]),
        workHours: () => {
          // Same rule: "kiek valandų dirbau šią savaitę?" also shows the week.
          if (identity !== "company" && asksAboutAWeek(text)) openResultRef.current("calendar");
          assistant(labels.adminRouteHint, [
            { id: "link:/dashboard/hours", label: labels.workHoursChip },
          ]);
        },
        absences: () =>
          assistant(labels.adminRouteHint, [
            { id: "link:/dashboard/absences", label: labels.absencesChip },
          ]),
        // Owner contract 2026-09-04 §12: a person's documents are ANSWERED
        // (have / expiring / missing for the countries they want to work in,
        // who can issue), never only routed. A company workspace keeps the
        // route to its own document centre (the org read is a different join).
        documents: () =>
          identity === "person"
            ? runWorkflow(() => runDocumentsReadiness())
            : assistant(labels.adminRouteHint, [
                { id: "link:/dashboard/documents", label: labels.documentsChip },
              ]),
        /**
         * THE MAP, DRIVEN BY THE SENTENCE (FN-12.1). The sentence is read for
         * a layer, a place and a time (`map-request.ts`); the map opens on
         * what was read and the answer names it in one line. What was said
         * but not understood is said back, never guessed, and then the map
         * waits for the person (`opensMapAtOnce`). A sentence that asks for
         * the map and nothing more keeps the plain link.
         */
        marketMap: () => {
          const asked = readMapRequest(text, todayIso());
          const source: MapRequestSource = proposedByModel ? "model" : "typed";
          if (!isSpecificMapRequest(asked)) {
            assistant(labels.adminRouteHint, [
              { id: "link:/dashboard/market-map", label: labels.marketMapChip },
            ]);
            return;
          }
          const href = mapRequestHref(asked);
          const place = asked.place
            ? [asked.placeName, countryDisplayName(asked.place.country, locale)].filter(Boolean).join(", ")
            : null;
          const time =
            asked.time === null || asked.time === "any" || asked.time === "undated"
              ? null
              : isWorldMonth(asked.time)
                ? (formatUtcDate(`${asked.time}-01`, locale, { year: "numeric", month: "long" }) ?? asked.time)
                : tWorld(`time.${asked.time}`);
          const what = [asked.layer ? tWorld(`layers.${asked.layer}`) : null, place, time]
            .filter(Boolean)
            .join(" · ");
          const line = [
            what ? t("mapOpening", { what }) : t("mapOpeningPlain"),
            asked.unreadPlace ? t("mapUnreadPlace", { words: asked.unreadPlace }) : null,
            asked.unreadTime ? t("mapUnreadTime", { words: asked.unreadTime }) : null,
          ]
            .filter(Boolean)
            .join(" ");
          assistant(line, [{ id: `link:${href}`, label: labels.marketMapChip }]);
          // The map opens by itself only for a typed request read in full. A
          // word said back must stay on screen to be read, and what the model
          // proposed is offered: the chip opens it. Where the workspace map is
          // on screen and draws what was asked, the request is written into
          // World State and that map shows it in place; elsewhere the World
          // map page opens on it.
          if (opensMapAtOnce(asked, source) && worldRef.current?.showOnMap(asked) !== true) {
            router.push(href as "/dashboard");
          }
        },
        activityCentre: () =>
          assistant(labels.adminRouteHint, [
            { id: "link:/dashboard/activity", label: labels.activityChip },
          ]),
        // "Parodyk mano komandą" — the people surface both identities
        // already have (a worker's relationships, an organization's
        // members). Same chip the invitation answers use.
        networkPeople: () =>
          assistant(labels.adminRouteHint, [
            { id: "link:/dashboard/network", label: labels.chipNetwork },
          ]),
        // No scheduler exists — never a fake reminder (honest degradation).
        // ── AGENCY (real recruiter pilot, 2026-09-04) ─────────────────────
        // "noriu pakviesti klientą" → the ONE missing question (e-mail) → the
        // canonical client invitation → readback. The candidate invite and
        // the proposal run the same way; the two reads answer in the chat.
        inviteClient: () => startAgencyInvite("agency.invite-client", text),
        inviteCandidate: () => startAgencyInvite("company.invite-worker", text),
        clientDemand: () => runAgencyRead("demand"),
        proposeCandidate: () => runAgencyRead("propose"),
        // "How are my proposals doing?" means two real things: the agency's
        // offers (company identity) or the worker's own booking offers
        // (person) — routed by the ACTIVE identity, never guessed.
        proposalStatus: () => {
          if (identity === "person" && !canActAsEmployer) {
            handleChip({ id: "offers", label: "" }, "intent");
            return;
          }
          runAgencyRead("progress");
        },
        // ── STUDENT / INSTITUTION — the one chip to the canonical surface ──
        // Owner contract 2026-09-04 §15: the student's compass is ANSWERED
        // in the chat (becoming · evidence · fits · missing · next step) for a
        // person; a company workspace is handed the section.
        learningCompass: () =>
          identity === "person"
            ? runWorkflow(() => runLearningCompass())
            : assistant(labels.chipLearningCompass, [
                { id: "link:/dashboard/profile#learning-compass", label: labels.chipLearningCompass, line: 0 },
              ]),
        // ── "KAM PATEIKTI ATLIKTĄ DARBĄ?" (owner P0 2026-09-06) ───────────
        // The WORKER's side of the confirmation loop. This sentence used to
        // match `find-work` on the bare noun `darbą` and was answered with job
        // adverts — the person had asked who RECEIVES work they already did.
        // The workflow names a real verifier, presents a choice when several
        // are legitimate, and says "nobody yet" plainly when none resolves.
        // It never invents one.
        whoVerifiesWork: () => runWorkflow(() => runWhoVerifiesWork()),
        // ── EDUCATION (owner contract 2026-09-04 §15) ─────────────────────
        // The institution's commands by SENTENCE over the ONE dispatcher:
        // "pakviesk studentą" → one question (e-mail) → canonical invitation
        // with the student relationship; "sukurk programą / grupę",
        // "priskirk studentą grupei" → the matching inline form built from
        // the institution's REAL programmes, cohorts and accepted learners;
        // "parodyk programas" → answered in the chat.
        inviteStudent: () => startEducationInvite(text),
        programmes: () => runEducationProgrammes(educationModeFromText(text)),
        createProject: () => startCreateProject(text),
        clientOffers: () => startClientOffers(),
        clientBridge: () => startClientBridge(),
        addDocument: () => startAddDocument(text),
        addTask: () => startCreateTask(text),
        whoAvailable: () => startWhoAvailable(text),
        stageStatus: () => startStageStatus(text),
        taskStatus: () => startTaskStatus(text),
        projectRisk: () => startProjectRisk(),
        projectReadiness: () => startProjectReadiness(text),
        // "Kas laukia vadovo patvirtinimo?" said by a WORKER in their own space
        // (owner continuation 2026-09-29) fell to the fallback: confirm-work is
        // the manager's queue. In the person space it is answered from the
        // person's own entries — the SAME confirmed-vs-recorded read as "kiek
        // patvirtinta?" — and someone who can also manage is offered the switch.
        confirmWork: () => {
          if (identity === "company") return startConfirmWork(text);
          runWorkflow(() => runWorkIntelligenceQuestion(text, "journal-confirmed"));
          if (canActAsEmployer && workspaceChips.length > 0) assistant(labels.agencySwitchHint, workspaceChips);
        },
        moveWorker: () => startMoveWorker(text),
        // "Atsisiųsk mano CV" is the verified CV SHEET (print-to-PDF), not the
        // import flow the bare "cv" chip starts. One chip to the one canonical
        // output; a company identity has no own CV to show.
        cvExport: () =>
          identity === "person"
            ? assistant(labels.chipCvSheet, [{ id: "link:/cv", label: labels.chipCvSheet, line: 0 }])
            : assistant(fallbackText, starterChips),
        // "Noriu pamatyti savo CV" — the SAME `/cv` page, said as a read.
        // Before this it reached `cvChip` and opened the import: the person
        // asked to see what the product holds and was told to upload it
        // (owner window 11 §30, the exact production journey).
        //
        // It now READS the record before saying anything about it, for the
        // person whatever workspace they are sitting in — see `startCvState`.
        cvView: () => {
          // "Parodyk mano darbo istoriją" (owner §20–§21): the CV reply is
          // unchanged; a sentence that asks for a HISTORY also opens the SAME
          // Player Card on its History lens beside it. Not gated on the
          // workspace — the history belongs to the human (SEP-5).
          if (cardModeFromText(text) === "history") openPlayerCardRef.current("history");
          startCvState();
        },
        // Derived at ask time from the active context — see `startCapabilities`.
        capabilities: () => startCapabilities(),
        // The sentence named the CV and stopped. Three real doors, no guess
        // and no write — owner §5: "If uncertain, ask." The third door is the
        // profile because the CV is DERIVED from it: "pakeisk mano CV" has no
        // document to edit, it has a professional history to add to.
        cvChoose: () =>
          identity === "person"
            ? assistant(labels.cvChooseAsk, [
                { id: "link:/cv", label: labels.chipCvSheet },
                { id: "cv", label: labels.chipCv },
                { id: "profile", label: labels.chipProfile },
              ])
            : assistant(fallbackText, starterChips),
        reminderBlocked: () => assistant(labels.reminderBlocked),
        // No real translation engine — never a fake translation.
        translateBlocked: () => assistant(labels.translateBlocked),
        // §8.1: the chat SHOWS the waiting threads, drafts a reply and
        // sends it after confirmation — the full inbox stays one tap away.
        messages: () => startMessages(),
        invitations: () => startInvitations(),
        // The stored work photos, shown back (issue #1689, defect G).
        evidencePhotos: () => startEvidencePhotos(),
        whatChanged: () => startWhatChanged(),
        // "Kas mato mano profilį?" — state first, then the existing consent.
        employerVisibility: () => startEmployerVisibility(),
        // ACCEPT BY SENTENCE (launch completion 2026-09-20): the one waiting
        // card — never the accept itself.
        acceptOffer: () => startAcceptOffer(),
        /**
         * WRITE TO THE EMPLOYER (launch completion 2026-09-20, GREEN_CONNECT
         * — gap G18 closed). The person's own ACTIVE interest signals decide
         * whom the sentence can reach: exactly one → the in-app thread opens
         * through the SAME `contactEmployerAction` the interest card's button
         * runs (server-side re-verification, nothing sent outside) and the
         * chat hands over to it; several → the board, so the person picks the
         * card; none → the board, where each need carries its own action.
         * A company context answers with the personal-act line.
         */
        writeEmployer: () => {
          if (identity === "company") {
            // Writing to an employer is a personal act: the one personal-act answer.
            withTyping(answerPersonalOnly);
            return;
          }
          setTyping(true);
          void answerEmployerContact({
            needsTap: needsTap.writeEmployer,
            current: () => plan.isCurrent(turn),
            lookup: resolveWriteEmployerTarget,
            contact: (requestId) => contactEmployerAction({ locale, requestId }),
            open: (conversationId) => {
              setTyping(false);
              router.push(`/dashboard/communication/${conversationId}` as "/dashboard");
            },
            board: (hasCandidates) => {
              setTyping(false);
              if (hasCandidates) assistant(labels.writeEmployerMany);
              plan.runRead(turn, () => runWorkflow(() => runFindWork(text)));
            },
            failed: () => {
              setTyping(false);
              assistant(labels.writeEmployerFailed, [{ id: "jobs", label: labels.chipJobs }]);
            },
          });
        },
      });
      const handlers = handlersFor(text, routedIntent);
      const modelHandlersFor = (words: string, step: RoutedIntent) => plan.handlersFor(turn, step, handlersFor(words, step));
      // NOT UNDERSTOOD → one clarifying question + the ONE context-derived
      // door, never the greeting's starter row (see `askToClarify`).
      const fallback = () => askToClarify(t("notUnderstood"));
      // EVERY routed request passes the space check first (decision 0034 rule
      // 3): a request for the OTHER space is said as such, never answered
      // with this space's menu or a different object.
      const hasOrganization = (auth?.workspaces ?? []).some((w) => w.kind !== "personal");
      const crossSpaceAnswered = (
        routed: Parameters<typeof dispatchIntent>[0], words = text,
      ): boolean => {
        const cross = crossSpaceRequest({ intent: routed, text: words, identity, hasOrganization });
        if (!cross) return false;
        withTyping(() => presentCrossSpace(cross, words));
        return true;
      };
      // The model half could not answer because of ITS state (not switched
      // on, allowance spent, a vendor fault, too many requests) — said as
      // that state, never as "I did not understand you" (owner 2026-09-23).
      const aiState = (key: string) => withTyping(() => askToClarify(t(key)));

      // ── ONE SENTENCE, SEVERAL FACTS (owner P0 2026-09-22 §1) ─────────────
      //
      // "Esu suvirintojas, 8 metus dirbu MIG/MAG, turiu VCA." routed ENTIRELY
      // to add-document, because "turiu VCA" outscored everything else: the
      // person stated four things and the product answered one. The check sits
      // BEFORE the single-route dispatch because that is the defect — not a
      // wrong route, but a whole sentence forced through one.
      //
      // It is deliberately NARROW. `isCompound` demands two DISTINCT kinds, so
      // every single-fact sentence stays on the route that already answers it
      // correctly. And it is person-only: a profession/credential claim is a
      // personal fact, so in a company or agency space the existing routes
      // keep the sentence (the same rule `availabilityStatement` follows).
      // A dated past job ("2018–2020 dirbau stogdengiu Norvegijoje") is ONE
      // fact with its period — the work-history door, not a list of facts
      // that loses the years (production walk 2026-09-29).
      if (identity === "person" && !readPastWorkPeriod(text, Number(todayIso().slice(0, 4)))) {
        const compound = readCompoundStatement(text);
        if (compound.isCompound) {
          presentCompoundStatement(compound);
          return;
        }
      }

      if (intent !== "unknown") {
        // WHOSE thing the sentence is about is read from the route it had
        // before the map took it: "parodyk mano darbuotojus žemėlapyje" said
        // in the personal space is still a request for the organization.
        if (!continuing && routedBefore && crossSpaceAnswered(routedBefore)) return;
        if (crossSpaceAnswered(intent)) return;
        lastRoutedRef.current = { intent, text };
        routedTextRef.current = text;
        dispatchIntent(intent, handlers, withTyping, fallback);
        // THE DAY'S WORK INSIDE A LONGER MESSAGE (2026-09-29): "Esu
        // pastolininkas. … Šiandien 7 valandas montavau pastolius. Ieškau …"
        // answered the search and dropped the seven hours. A sentence that is
        // itself a clear work statement also opens the SAME work-log card —
        // reviewed and saved by the person, nothing written from here.
        if (identity === "person" && intent !== "log-work" && !continuing) {
          const work = secondaryWorkStatement(text, todayIso());
          if (work) {
            assistant(t("alsoWorkLog"));
            startWorkLog(work);
          }
        }
        return;
      }
      // THE MODEL HALF OF UNDERSTANDING (owner approval 2026-09-05, contract
      // widened 2026-09-10). Asked ONLY about a message the deterministic
      // layer could not read — so a message it already understands costs
      // nothing and this call rate is unchanged by the widening.
      //
      // It now returns the SAME typed union the deterministic layer produces,
      // so a message can come back as a NAME, a QUESTION or a CORRECTION
      // instead of being forced into an operation. An `intent` is still only
      // ever an id the registry already owns, re-validated server-side, and
      // it still runs the SAME handler the deterministic path would have run;
      // every write still goes through the dispatcher. Low confidence on an
      // action is honestly "not understood", never a guess.
      //
      // No provider is named here or in the server action, which routes by
      // TASK through the cost-aware chain (free-local → free-tier → paid).
      // The client never calls a model — a guard in llm-proposal.test.ts
      // pins that this file contains no runtime AI import at all.
      setTyping(true);
      plan.answer(turn, proposeUnderstandingAction({ sentence: text, locale, identity }),
          (res) => {
            setTyping(false);
            proposedByModel = true;
            switch (res.kind) {
              case "intent": {
                const handlers = modelHandlersFor(text, res.intent);
                trackResolution(res.intent, "llm");
                if (crossSpaceAnswered(res.intent)) return;
                dispatchIntent(res.intent, handlers, withTyping, fallback);
                return;
              }
              case "plan": {
                // ONE SENTENCE, SEVERAL STEPS, IN ORDER (owner 2026-10-14 §4).
                // The first step runs now; each next one is offered and runs
                // when tapped. Every step is an existing handler; a write is
                // only ever the last step and only opens its confirm card.
                trackResolution(res.steps[0].intent, "llm");
                const count = res.steps.length;
                plan.start(turn, res.steps, {
                  sentence: text,
                  locale,
                  label: (n) => t("planStep", { n, count }),
                  announce: (first) => assistant(first ? t("planIntro", { count }) : t("planNextOffer")),
                  selected: user,
                  crossSpaceAnswered,
                  run: (step, words) => dispatchIntent(step, modelHandlersFor(words, step), withTyping, fallback),
                  clarify: fallback,
                });
                return;
              }
              case "reference":
                // Resolve against the caller's own world — never an operation.
                trackResolution("unknown", "llm");
                handleReference(res.text);
                return;
              case "question":
                trackResolution("unknown", "llm");
                handleQuestion(res.text, res.reference);
                return;
              case "clarification":
                // A correction or a fragment. Ask; do not guess an operation.
                trackResolution("unknown", "llm");
                askToClarify(t("understandClarify"));
                return;
              default: {
                trackResolution("unknown", "deterministic");
                const stateKey = res.kind === "unsupported" ? aiStateMessageKey(res.reason) : null;
                if (stateKey) aiState(stateKey);
                else dispatchIntent("unknown", handlers, withTyping, fallback);
              }
            }
          },
          // THE PROPOSER ITSELF REJECTED (the server action threw, the network
          // dropped): the model half is unavailable — OUR fault, said as the
          // assistant being unavailable, never as "I did not understand you".
          // This is the rejection handler of `.then`, so it sees ONLY the
          // proposer's own failure (adversarial review of #1848).
          () => {
            setTyping(false);
            trackResolution("unknown", "deterministic");
            aiState("aiTemporarilyUnavailable");
          },
        )
        // A HANDLER threw while answering a result the proposer DID return.
        // That is not an AI failure and is not said as one: the model answered,
        // and the fault is in answering it. The resolution was already tracked
        // by the branch that threw, so it is not counted twice.
        .catch(() => {
          if (!plan.isCurrent(turn)) return;
          setTyping(false);
          askToClarify(t("answerFailed"));
        });
    },
    [plan, startLeaveRequest, startHoursReportSchedule, startCapabilityDoor, presentCrossSpace, noteUsage, sentencePinLabel, startCreateProject, startClientOffers, startAddDocument, startInvitations, startAcceptOffer, router, startEvidencePhotos, startWhatChanged, startEmployerVisibility, startCreateTask, startWhoAvailable, startStageStatus, startMoveWorker, user, handleChip, assistant, labels, starterChips, runWorkflow, startEducationInvite, runEducationProgrammes, startWorkLog, startProfileSummary, startCompanyNextStep, startCriteria, startAgenda, startPlayerCard, startCvState, startCapabilities, handleReference, handleQuestion, handleFileIntent, startMessages, startExperiences, startEngagements, startSwitchContext, startFindPartners, startFindHousing, startOpenConversation, startProjects, startEmployerCandidates, openForm, identity, t, tProfessions, demandPrefill, renderValueStatement, fallbackText, roleContextNow, canActAsEmployer, workspaceChips, startAgencyInvite, runAgencyRead, locale, askToClarify, startRenameOrganization, answerNeedsOrganization, answerPersonalOnly, tWorld],
  );

  /**
   * THE VOICE DOOR. One reusable capture panel enters the thread as a card
   * (like every other flow); the REVIEWED text is sent through the same
   * `handleSend` a typed sentence takes, tagged "voice". The panel imports no
   * action module (guard: voice-door-adapter-boundary). Without a speech
   * server the panel listens through the browser's own dictation.
   */
  const openVoiceDoor = useCallback(() => {
    pushEmbed(
      <VoiceCapturePanel
        serviceConfigured={voiceService === true}
        target="chat"
        onUse={(r: VoiceCaptureResult) => {
          voiceProvenanceRef.current = { language: r.language, disclosureVersion: r.disclosureVersion };
          handleSend(r.text, "voice");
          return true;
        }}
      />,
    );
  }, [pushEmbed, handleSend, voiceService]);

  /**
   * Public entry hand-off (frozen design contract §5 P1, #1528): the landing
   * carries the visitor's OWN sentence through signup / login as
   * `/dashboard?say=<sentence>` (built by `buildReturnValue`, sanitised by
   * `getSafeReturnPath`). The chat consumes it ONCE per mount — the sentence
   * appears as the person's own turn and runs through the SAME `handleSend`
   * path as the composer (the one router, the one dispatcher, no second
   * mechanism) — then strips it from the URL so Back / refresh never re-sends
   * it. Bounded to the same 500 characters the proposer accepts. Consumed for
   * every identity: an organisation's "Reikia 12 pastolininkų" must land in
   * the demand flow exactly as if typed.
   *
   * QA Q-4: it is SENT only when the page load came through our own door
   * (`referrerIsOurOwnDoor` — same-origin referrer). Otherwise a link anyone
   * could paste would persist a turn in the person's name and spend a
   * proposer call; then the sentence is PREFILLED in the composer for the
   * person to send — never silently dropped.
   */
  const resumeConsumedRef = useRef(false);
  // The workspace THIS instance was mounted for: only a chat born in the target
  // workspace may resume the hand-off — the outgoing instance can observe the
  // new id for a moment before it unmounts and must not answer into itself.
  const mountedWorkspaceRef = useRef<string | null>(auth?.activeWorkspaceId ?? null);
  useEffect(() => {
    if (resumeConsumedRef.current) return;
    if (!auth?.profile || !auth.activeWorkspaceId) return;
    let raw: string | null = null;
    try {
      raw = window.sessionStorage.getItem(CONTINUE_AFTER_SWITCH_KEY);
    } catch {
      raw = null;
    }
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { ws?: unknown; say?: unknown; at?: unknown };
      if (parsed.ws !== mountedWorkspaceRef.current || parsed.ws !== auth.activeWorkspaceId) return;
      resumeConsumedRef.current = true;
      window.sessionStorage.removeItem(CONTINUE_AFTER_SWITCH_KEY);
      if (
        typeof parsed.say === "string" &&
        parsed.say &&
        typeof parsed.at === "number" &&
        Date.now() - parsed.at < 120_000
      ) {
        handleSend(parsed.say);
      }
    } catch {
      /* a malformed or stale hand-off is dropped, never replayed */
    }
  }, [auth?.profile, auth?.activeWorkspaceId, handleSend]);

  const sayConsumedRef = useRef(false);
  useEffect(() => {
    if (sayConsumedRef.current) return;
    if (!auth?.profile) return;
    let say = "";
    try {
      say = (new URLSearchParams(window.location.search).get("say") ?? "").trim();
    } catch {
      say = "";
    }
    if (!say) return;
    sayConsumedRef.current = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("say");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* URL cleanup is cosmetic — never block the sentence on it. */
    }
    if (referrerIsOurOwnDoor()) {
      handleSend(say.slice(0, 500));
    } else {
      setSayPrefill(say.slice(0, 500));
    }
  }, [auth?.profile, handleSend]);

  const nav = {
    chat: labels.navChat,
    journal: labels.navJournal,
    messages: labels.navMessages,
    calendar: labels.navCalendar,
    profile: labels.navProfile,
  };

  /** OPENING state (owner audit §4.1) — mirrors the thread's own predicate:
   *  only the assistant's opening turns are on screen. It decides WHERE the
   *  composer lives: centred inside the composition vs the sticky bottom. */
  const opening =
    !typing &&
    items.length <= 3 &&
    items.every((it) => "message" in it && it.message.role === "assistant");

  /**
   * The Context Panel acts by asking the conversation to do what it already
   * does (W3). It never owns an action: a chip id from the panel enters the
   * SAME `handleChip` a chip in the thread enters, so there is one dispatcher
   * and one set of flows no matter which part of the workspace was touched.
   */
  const handlePanelChip = useCallback(
    (chipId: string) => handleChip({ id: chipId, label: "" }),
    [handleChip],
  );

  /**
   * THE RESULT (unified premium product v1). `?result=` is the workspace's
   * result state: it survives reload, it is shareable, and it changes the query
   * string only — the conversation is never remounted and no page transition
   * happens, so this is emphatically not the navigation the panel forbids.
   *
   * `openStation` is the honest way on for a result that cannot yet render
   * inline, and each inline result's own NAMED door to its station. It keeps
   * every existing route reachable, which is what makes this work purely
   * additive (NO REGRESSION).
   */
  const {
    result,
    geography,
    geoToken,
    projectId,
    interactionToken,
    demandId,
    expanded: resultExpanded,
    expandResult,
    collapseResult,
    openResult,
    openPlayerCard,
    closeResult,
    selectGeography,
    selectProject,
    selectInteraction,
    selectDemand,
    openProjectResult,
    clearGeography,
    clearProject,
    clearInteraction,
    clearDemand,
  } = useResultParam();
  // Bind the late-bound opener: the find-work flow above calls this to put its
  // answer in the panel instead of drawing a second card list in the thread.
  openResultRef.current = openResult;
  openPlayerCardRef.current = openPlayerCard;
  selectInteractionRef.current = selectInteraction;
  selectDemandRef.current = selectDemand;
  selectProjectRef.current = openProjectResult;
  // The acting context is the organisation WORKSPACE, keyed by its id - never
  // by its display name: a fresh organisation that has not named itself yet
  // (legal_name/display_name null) is still acting as an organisation. Keying
  // on the name made "parodyk kandidatus" fall back to "unavailable in this
  // context" for exactly the newest organisations (full-spine prod walk,
  // 2026-09-05). The name stays a label for the header only.
  const resultContext: ResultContext =
    auth0?.activeOrganizationId || auth0?.activeOrgName ? "organization" : "personal";
  /**
   * "OPEN FULL SCREEN" EXPANDS — IT NEVER ESCAPES (owner P0/P1 §17,
   * 2026-09-23: "Open full screen may expand a contextual result when more
   * space is useful. It must not be an escape hatch into a second legacy
   * application").
   *
   * It used to be `router.push(route)`: "full screen" of a compact card meant
   * unmounting the conversation for the result's pre-chat page (the player
   * card's pointed at a 1,463-line profile). Now it is the `?full=` state of
   * the SAME result — same depth, same conversation, one control to come
   * back — and only for a result with a real inline renderer (the panel asks
   * the registry). Nothing is navigated.
   */
  const openFullScreen = expandResult;
  /**
   * A NAMED STATION DOOR. The result's own button to its station
   * (`/dashboard/profile`, `/dashboard/planning`, …) and the fallback's way on
   * — every one labelled with the station's name, never "full screen". This
   * one does navigate, through the locale-aware router already in this
   * component: the station is a REAL screen the person keeps, not a dead end.
   */
  const openStation = useCallback(
    (route: string) => router.push(route),
    [router],
  );
  /** The expanded state as the workspace applies it: honoured only for a
   *  result that renders inline — the same registry rule the panel uses, so
   *  the two halves can never disagree about whether the result is "full". */
  const resultFull =
    resultExpanded && result !== null && canRenderInline(result, resultContext);

  /**
   * GOAL 3 — the depth inside the market result, assembled here because this is
   * where the URL already lives. The panel receives it as opaque props and
   * learns nothing about geography or projects, which is what keeps its "no
   * per-type branch" guard true.
   */
  const resultNavigation = useMemo(
    () => ({
      geography,
      geoToken,
      projectId,
      // W6 slice 3D — the experiences result's depth travels the same way: an
      // opaque validated token in, a "step back up" callback out. The panel
      // still learns nothing about interactions, bookings or engagements.
      interactionToken,
      // W8 — the candidates result's depth travels the same way: a validated
      // id in, a "step back up" callback out. The panel still learns nothing
      // about demands, matching or shortlists.
      demandId,
      // Null means "no organization is active" — the panel renders its own
      // localized word for that rather than this layer inventing one.
      workspace: auth0?.activeOrgName ?? null,
      onSelectGeography: selectGeography,
      onSelectProject: selectProject,
      onBackToMarket: clearGeography,
      onBackToProjects: clearProject,
      onBackToExperiences: clearInteraction,
      onSelectDemand: selectDemand,
      onBackToDemands: clearDemand,
      // W11 — the panel asks the CONVERSATION to assign; it never acts itself.
      onAssignWorker: startAssignWorker,
      // The stage row's own control in the panel: same dispatch, same readback.
      onStageStatus: (projectId: string, stageId: string, status: StageStatus) => runStageStatus(projectId, stageId, status),
    }),
    [
      geography,
      geoToken,
      projectId,
      interactionToken,
      demandId,
      auth0?.activeOrgName,
      selectGeography,
      selectProject,
      selectDemand,
      clearGeography,
      clearProject,
      clearInteraction,
      clearDemand,
      startAssignWorker,
    ],
  );

  /** The drill-down puts rows the person has to compare in the panel, which
   *  22rem cannot hold honestly. Depth 0 (the map) keeps the narrow column.
   *
   *  W3 row 1 adds the player card for the same reason and by the same
   *  mechanism — the SAME panel takes more of the desktop column, never a
   *  second surface. The card carries two side-by-side charts (evidence over
   *  time, evidence per skill); at 22rem their axis labels wrapped to one word
   *  per line, which is a chart the reader cannot actually read.
   *
   *  W8 adds the candidates result at DEMAND depth for exactly the first
   *  reason: an employer comparing people reads a match status, a coverage
   *  figure, a pipeline stage and three controls per row. At 22rem that stack
   *  wraps into an unreadable column, and the decision it exists to support
   *  is a comparison. The demand LIST is a list of titles and keeps the
   *  narrow column. */
  const panelWide =
    result !== null &&
    (geography !== null ||
      result === "player-card" ||
      (result === "candidates" && demandId !== null));

  return (
    /**
     * ONE WORKSPACE (W3). The conversation and the Context Panel share one
     * World State: the panel follows the selection, the conversation performs
     * the actions, and the person never leaves this page. The map joins the
     * same state in W6 — that is why the state lives here rather than inside
     * either part.
     */
    <WorldStateProvider avatarId={auth0?.user?.id ?? null}>
      {/* Publishes open/close into `worldRef` so the send handler — which sits
          above this provider — can let the AI change World State (W4). */}
      <AiWorkspaceBridge bind={worldRef} />
      <div
        role="main"
        className={`flex flex-col bg-ink-900 ${mobile ? "h-full" : "h-[100dvh]"}`}
        data-testid="conversation-chat"
      >
        <ConversationHeader
          title={labels.headerTitle}
          nav={nav}
          mobile={mobile}
          journalDay={() => assistantJournalDay(goalRef.current, todayIso())}
        />
        {/* Directly under the one top bar, above everything the person came
            here to do: the answer to "why am I on this screen?" has to arrive
            before they start reading the conversation, not after. */}
        {accessNotice}
        <MySpaceRow
          pins={pinned.map((p) => ({ ref: p.ref, label: p.label ?? pinLabelFor(p.ref) }))}
          title={labels.mySpaceTitle}
          manageLabel={labels.chipManagePins}
          onPin={(ref) => handleChip({ id: ref, label: pinLabelFor(ref) })}
          onManage={() => handleChip({ id: "pins:manage", label: labels.chipManagePins })}
        />
        {/* Column on phones (panel docks under the composer, collapsed until
            something is selected), row from `lg` (panel is the right column
            and is always visible). Same component, one mount. */}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* When a result is EXPANDED the conversation docks to a narrow
              column on desktop and the panel takes the rest — the person
              keeps the thread and the composer on screen, nothing unmounts.
              On a phone the expanded sheet covers the screen and its own
              header carries the way back. */}
          <div
            className={`flex min-h-0 flex-1 flex-col ${
              resultFull ? "lg:w-[22rem] lg:flex-none xl:w-[26rem]" : ""
            }`}
            data-docked={resultFull ? "true" : undefined}
          >
            <ConversationThread
              items={items}
              planChoice={planChoice}
              typing={typing}
              introWide={(Boolean(openingNavigation) || (Boolean(openingContext) && openingContextWide)) && !script}
              /* "Mano erdvė" (S2). It sits INSIDE the opening composition, so
                 the workspace still opens as a conversation: the block, the
                 greeting and the composer are one centred first screen, and
                 the first real turn scrolls it out of the way. Its actions go
                 through the SAME dispatcher every chip uses — one set of
                 flows, no second action system. */
              intro={
                openingContext && !script ? (
                  openingContext
                ) : !script && (openingNavigation || personalIntroPayload) ? (
                  <>
                    {openingNavigation}
                    {personalIntroPayload && (
                      <Suspense fallback={<PersonalWorkspaceIntroPending />}>
                        <PersonalWorkspaceIntroStream
                          payload={personalIntroPayload}
                          onAction={handlePanelChip}
                        />
                      </Suspense>
                    )}
                  </>
                ) : undefined
              }
              handlers={{
                onChip: handleChip,
                onConfirm: confirmDoorCard,
                onCancel: cancelDoorCard,
                speakers: { assistant: labels.assistantName, user: labels.speakerYou },
              }}
              // While the conversation is opening the composer renders inside
              // the centred composition (owner audit §4.1); afterwards the
              // thread ignores this prop and the sticky bar below takes over.
              //
              // NOT when an OPENING CONTEXT is on screen (owner constraint
              // 2026-09-22: "removing the separate ask door is correct only if
              // the composer remains immediately available from the canonical
              // root"). Measured at 375x812 on the first walk of this change:
              // with ŠIANDIEN above it, the inline composer sat below the fold
              // and the person had to scroll past their whole day to type —
              // the `?ask=1` door removed and nothing put in its place. The
              // sticky bar below takes over instead, so the composer is on
              // screen at every width from the first frame.
              composer={
                openingContext || openingNavigation ? undefined : (
                  <Composer
                    variant="inline"
                    placeholder={labels.composerPlaceholder}
                    attachLabel={labels.attach}
                    sendLabel={labels.send}
                    onSend={handleSend}
                    onAttachFile={handleAttachFile}
                    pendingAttachment={pendingAttachment}
                    onRemoveAttachment={discardPendingAttachment}
                    attachRemoveLabel={t("attachRemove")}
                    attachSelectedLabel={t("attachSelected")}
                    prefill={sayPrefill}
                    onVoice={voiceAvailable ? openVoiceDoor : undefined}
                    voiceLabel={t("voiceOpen")}
                  />
                )
              }
            />
            {opening && !openingContext && !openingNavigation ? null : (
              <Composer
                placeholder={labels.composerPlaceholder}
                attachLabel={labels.attach}
                sendLabel={labels.send}
                onSend={handleSend}
                onAttachFile={handleAttachFile}
                pendingAttachment={pendingAttachment}
                onRemoveAttachment={discardPendingAttachment}
                attachRemoveLabel={t("attachRemove")}
                attachSelectedLabel={t("attachSelected")}
                prefill={sayPrefill}
                onVoice={voiceAvailable ? openVoiceDoor : undefined}
                voiceLabel={t("voiceOpen")}
              />
            )}
          </div>
          <ContextPanel
            locale={locale}
            onChip={handlePanelChip}
            // THE RESULT (unified premium product v1). The conversation owns
            // the `?result=` deep link and hands the panel a validated kind —
            // the panel itself stays free of the routing its guard forbids.
            result={result}
            resultContext={resultContext}
            resultNavigation={resultNavigation}
            wide={panelWide}
            full={resultFull}
            chipsPostedAt={chipsPostedAt}
            briefChipsPostedAt={briefChipsPostedAt}
            onCloseResult={closeResult}
            // Two different verbs, two different callbacks: the station door
            // navigates and says where; "full screen" expands in place.
            onOpenFull={openStation}
            onExpand={openFullScreen}
            onCollapse={collapseResult}
          />
        </div>
      </div>
    </WorldStateProvider>
  );
}
