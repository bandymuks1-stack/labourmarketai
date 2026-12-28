"use client";

import { clearTabDraft, readTabDraft, writeTabDraft } from "@/lib/drafts/tab-draft";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  resolveEngagementContext,
  type EngagementCandidate,
} from "@/lib/journal/engagement-context-selection";

import { CameraCaptureButton } from "@/components/app/camera-capture-button";
import { useLocale, useTranslations } from "next-intl";
import { quoteText } from "@/lib/i18n/quote";
import { Button } from "@/components/ui/Button";
import { Label } from "@/components/ui/Label";
import { DarkListbox } from "@/components/ui/DarkListbox";
import { Input } from "@/components/ui/Input";
import {
  DetectedSuggestionCard,
  type SuggestionStatus,
} from "@/components/app/detected-suggestion-card";
import { DetectedSuggestionList } from "@/components/app/detected-suggestion-list";
import { WorkEntrySkillReview } from "@/components/app/work-entry-skill-review";
import {
  extractJournalSuggestions,
  type JournalFragmentSuggestion,
} from "@/lib/structuring/extract-journal-suggestions";
import { dedupeSignalsByLabel } from "@/lib/structuring/signal-dedupe";
import { localizeCapabilityLabel } from "@/lib/structuring/capability-labels";
import type { SkillConfidence } from "@/lib/structuring/skill-recognition";
import {
  recognizeNewSkillSuggestions,
  labelForLocale,
  NEW_SKILL_LIMIT,
} from "@/lib/structuring/new-skill-suggestions";
import { classifyEntryRecognition } from "@/lib/structuring/recognition-tiers";
import { SimilarSkillsSection } from "@/components/app/similar-skills-section";
import {
  createJournalEntry,
  supersedeJournalEntry,
} from "@/lib/journal/actions";
import type {
  JournalPipelineCandidate,
  JournalSkillPipelineResult,
} from "@/lib/journal/skill-pipeline";
import {
  confirmJournalSkillCandidate,
  confirmJournalAmbiguousChoice,
  rejectJournalSkillCandidate,
  rejectJournalAmbiguousCandidate,
  rejectJournalClaimCandidate,
  nameUnresolvedFragment,
  dismissUnresolvedFragment,
  searchTaxonomySkills,
  type TaxonomySkillHit,
} from "@/lib/journal/skill-pipeline-actions";
import {
  summarizeJournalPipelineResult,
  JOURNAL_PIPELINE_VERSION,
  type JournalUnresolvedFragment,
} from "@/lib/journal/journal-recognition";
import { saveProfileSkillClaimsAction } from "@/lib/profile/profile-skill-claims-actions";
import type { JournalEditingEntry } from "@/lib/journal/edit-entry";
import { seedFragmentsFromEntry } from "@/lib/journal/edit-fragment-seed";
import {
  templateScaffoldText,
  type JournalTemplateOption,
} from "@/lib/journal/journal-templates-model";
import { JournalAiSuggestions } from "@/components/app/journal-ai-suggestions";
import {
  isValidJournalPhoto,
  uploadJournalEntryPhoto,
  type JournalPhotoUploadResult,
} from "@/lib/journal/photo-upload";
import { compressImageFile } from "@/lib/browser/image-compress";
import { durationLocale, formatDuration } from "@/lib/journal/format-duration";
import { PLATFORM_OUTPUT_UNIT_SLUGS, WORK_TIME_UNIT_SLUGS } from "@/lib/journal/work-time";
import {
  completeTask,
  errorTask,
  recordEvent,
  startTask,
  trackFunnel,
} from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import {
  reviewUnconfirmedWorkTime,
  statedDurationCount,
} from "@/lib/journal/unconfirmed-work-time";
import { reviewTimeSuggestion } from "@/lib/journal/intake-work-time";
import { cn } from "@/lib/utils";
import { Link } from "@/lib/i18n/navigation";
import type { WorkDayCheck } from "@/lib/journal/work-time-plausibility";
import { formatUtcDate } from "@/lib/time/display";
import { personCalendarDay } from "@/lib/time/person-calendar-day";
import { JournalModuleFields } from "@/components/app/journal-module-fields";
import {
  MODULE_METRICS_FIELD,
  serializeModuleFields,
  type ModuleFieldValues,
} from "@/lib/journal/journal-module-fields";

import {
  PROJECT_FIELD_NONE,
  projectChoiceIsSatisfied,
  projectDisplayLabel,
  projectPromptFor,
  type AssignedProject,
} from "@/lib/journal/project-attribution";
import { NumberInput, reportUnreadableNumbers } from "@/components/ui/NumberInput";
import {
  decideEntryTime,
  filledFromEntry,
  filledFromText,
  type EntryTime,
} from "@/lib/journal/entry-time-decision";
import { entryTimeFragment } from "@/lib/journal/entry-time-fragment";
import { decimalsToHold, parseTypedNumber, writeNumberText } from "@/lib/numbers/number-text";

/** The tab-draft surface of the full journal composer (lib/drafts/tab-draft.ts). */
const JOURNAL_COMPOSER_DRAFT = "journal-composer";

export type JournalEngagement = {
  id: string;
  label: string;
  isPrimary: boolean;
  /** The worker's relationship to the context (`employee`, `student`,
   *  `volunteer`, …) — what decides which archetype module fields the
   *  editors compose for an entry logged against it (owner §12). Optional
   *  so older callers keep working; absent → no module fields. */
  relationshipSlug?: string;
  /** The projects the worker is ACTIVELY assigned to in THIS context's
   *  organization. Two or more → the composer must ask which; one → the
   *  database attributes it; none → a non-project entry, nothing to ask. */
  projects?: AssignedProject[];
};

/** How the entry's engagement context was decided — see
 *  `lib/journal/engagement-context-selection`. `rule: "C"` means SEVERAL are
 *  legitimately possible, so nothing is preselected and the worker must pick
 *  before the entry can be submitted. */
export type JournalContextResolution = {
  rule: "A" | "W" | "B" | "C" | "D" | "NONE";
  selectedId: string | null;
  activeWorkspaceWithoutContext?: true;
};
export type JournalDirection = {
  slug: string;
  name: string;
  /** ISCO-08 group of the profession's ESCO occupation (server-resolved from
   *  `professions.esco_uri`); null for an unmapped profession. Decides which
   *  archetype module fields the entry composes (owner §12). */
  iscoGroup?: string | null;
};
export type JournalSkill = { slug: string; name: string };
/** A worker skill matched to the entry, carrying why it was suggested and how
 *  strong the evidence is (Recognition v1). */
export type ComposerSkillSuggestion = JournalSkill & {
  matchedText: string;
  confidence: SkillConfidence;
};
/** A skill the entry hints at that the worker has NOT declared yet
 *  (Recognition v1.1). Adding it creates ONLY a self-declared profile claim
 *  — never verified, never manager-confirmed, never journal evidence. */
export type ComposerNewSkillSuggestion = {
  slug: string;
  /** Canonical (LT) label — used for dedupe and as the stored profile claim. */
  name: string;
  /** Locale-aware label for DISPLAY only; falls back to `name`. */
  displayName?: string;
  matchedText: string;
  confidence: SkillConfidence;
};
type NewSkillAddStatus = "idle" | "adding" | "added" | "error";

/** The quantity picker: time units first (a confirmed quantity can still be
 *  a duration when no fragment carries it), then every platform OUTPUT unit
 *  the registry knows — the ONE list shared with the compact editor. */
const UNIT_OPTIONS = [...WORK_TIME_UNIT_SLUGS, ...PLATFORM_OUTPUT_UNIT_SLUGS] as const;

type Stage = "compose" | "review";

/** A value the person confirmed or wrote themselves is saved; one the system
 *  read and nobody answered (`pending`) is not. */
const stands = (s: SuggestionStatus) => s === "confirmed" || s === "edited";

/** A detail is on screen while it holds something, or was cleared to be typed
 *  again. */
const isShown = (value: string, s: SuggestionStatus) => value !== "" || s === "edited";

/** WAGON 8 (area 14) — entry-mode PRESETS over the ONE composer. A mode never
 *  creates a second journal system or save path: all three write the same
 *  spine via the same createJournalEntry / supersedeJournalEntry actions.
 *    quick      — write + save in one step (the existing default);
 *    structured — same text, but the primary action runs "Sutvarkyti tekstą"
 *                 first so time/quantity/direction get reviewed before save;
 *    photo      — photo-first work report: the photo field leads, the short
 *                 text stays required (the photo uploads only AFTER the entry
 *                 saves, exactly as before). */
export type ComposerMode = "quick" | "structured" | "photo";
const COMPOSER_MODES: readonly ComposerMode[] = [
  "quick",
  "structured",
  "photo",
];

type FragmentReviewState = JournalFragmentSuggestion & {
  status: SuggestionStatus;
  /** When the parser flagged this fragment as `isUnknown`, the worker can
   *  type a short free-text label ("Nesuprasta / patikslinkite"). The label
   *  is forwarded to the save action as a review-only `unknown_phrase`
   *  metric — never auto-promoted to a verified taxonomy entry. */
  userLabel: string;
  /** Provenance of a fragment SEEDED from the saved entry (an edit): an
   *  untouched fragment keeps the source it was saved with; a parse-derived
   *  or relabelled fragment is the worker's own input (server default). */
  source?: "worker_input" | "ai_extracted" | null;
};

export type { JournalEditingEntry };

export function JournalEntryComposer({
  engagements,
  contextResolution,
  activeWorkspaceNotice = null,
  contextCandidates,
  activeOrganizationId = null,
  directions,
  workerSkills,
  editingEntry,
  draftOwner = null,
  defaultWorkDate = null,
  templates,
  onSaved,
  onCancelEdit,
}: {
  engagements: JournalEngagement[];
  contextResolution?: JournalContextResolution;
  /** Server-localized sentence for an organization the person acts for —
   *  shown under the context picker only while the resolution for the work
   *  date says no work relationship there applies (owner P0 2026-10-29), so
   *  that organization is never silently missing. */
  activeWorkspaceNotice?: string | null;
  /** The person's contexts with their bounds (the same facts the server
   *  resolved from). When given, the composer RE-RESOLVES on its own work
   *  date: a context is only a candidate on days inside its bounds, so a
   *  September day is never preselected into a context that began in
   *  October (Codex P2 on #2884). */
  contextCandidates?: readonly EngagementCandidate[];
  /** The server-resolved active workspace's organization (rule W), or null. */
  activeOrganizationId?: string | null;
  directions: JournalDirection[];
  workerSkills: JournalSkill[];
  /** When set, the composer opens in EDIT mode: textarea is prefilled
   *  with `editingEntry.originalText`, the submit CTA reads
   *  "Atnaujinti įrašą", and on save the action calls
   *  `supersedeJournalEntry(editingEntry.id, …)` (RPC from migration 0018)
   *  instead of the create path. */
  editingEntry?: JournalEditingEntry | null;
  /** The signed-in person in the workspace they act for
   *  (`quickRecordDraftOwner`): the started entry is kept for this tab until
   *  it is saved, so an error, a reload or a sign-in again loses nothing.
   *  Not used while editing an existing entry. */
  draftOwner?: string | null;
  /** The day the person already picked on the journal calendar. A NEW
   *  record starts on it instead of today; an edit keeps its saved day. */
  defaultWorkDate?: string | null;
  /** ACTIVE profession templates from the §10 registry
   *  (journal_profession_templates — owner-gated draft migration). Empty /
   *  omitted → the picker renders NOTHING (honest absence). A template only
   *  prefills the textarea scaffold + default quantity unit — same fields,
   *  same single save path. */
  templates?: JournalTemplateOption[];
  /** Edit-in-place hosting (journal compact UX v1): when the composer runs
   *  inside the entry-row drawer, the host closes the drawer after a
   *  successful EDIT save (the worker returns to the exact same list spot;
   *  `revalidatePath` refreshes the row in place). Never called on create. */
  onSaved?: () => void;
  /** Drawer-hosted cancel: renders the edit-banner cancel as a plain button
   *  that closes the drawer — no navigation, no page reload. Absent → the
   *  page-level `?editing=` flow keeps its link back to the journal URL. */
  onCancelEdit?: () => void;
}) {
  const t = useTranslations("journal");
  const tS = useTranslations("structuring");
  const tBucket = useTranslations("structuring.buckets");
  const tUnit = useTranslations("productivityUnits");
  const tProf = useTranslations("professions");
  const tSkill = useTranslations("skillNames");
  const tCheck = useTranslations("journal.intelligence.checks");
  const locale = useLocale();
  const formRef = useRef<HTMLFormElement>(null);
  const timeFieldRef = useRef<HTMLDivElement>(null);
  const qtyFieldRef = useRef<HTMLDivElement>(null);

  // Context Intelligence (rebuild phase 3): the page hands the list ordered
  // ACTIVE-WORKSPACE-first (then primary) — the first entry IS the resolved
  // default context, so the picker only matters on real ambiguity.
  // The DEFAULT context. On rule C the resolution deliberately selects
  // nothing: several employers are legitimately possible and guessing between
  // them is what put 15 production entries somewhere they could never be read.
  // An empty default makes the picker required rather than pre-answered.
  const primaryId =
    contextResolution?.selectedId ?? (contextResolution ? "" : engagements[0]?.id ?? "");

  const today = new Date().toISOString().slice(0, 10);

  // EDIT-mode preload (v5): when editing, reconstruct the saved structured
  // state so the composer re-sends date / hours / quantity / direction / skills
  // even on a text-only edit — `supersedeJournalEntry` rebuilds metrics from
  // the form, so anything not preloaded here would be silently dropped. The
  // composer is remounted per edit target (page `key`), so these initial values
  // re-run for each edit. Preloaded values open as `confirmed` so they persist
  // without forcing the worker to re-run "Sutvarkyti tekstą".
  const editSkillSuggestions: ComposerSkillSuggestion[] = (
    editingEntry?.skillSlugs ?? []
  )
    .map((slug) => {
      const w = workerSkills.find((s) => s.slug === slug);
      return w
        ? {
            slug: w.slug,
            name: w.name,
            matchedText: w.name,
            confidence: "high" as SkillConfidence,
          }
        : null;
    })
    .filter((row): row is ComposerSkillSuggestion => !!row);

  const [stage, setStage] = useState<Stage>("compose");
  // Entry-mode preset (WAGON 8, area 14). Presentation-only: it reorders and
  // re-emphasises the SAME fields/actions; every mode saves through submit().
  // Hidden while editing — an edit continues the entry's own flow.
  const [mode, setMode] = useState<ComposerMode>("quick");
  const [text, setText] = useState(editingEntry?.originalText ?? "");
  // THE STARTED ENTRY SURVIVES (owner P0 2026-11-22): restored once, for the
  // same person and workspace, when this is a new entry.
  const keepsDraft = !editingEntry && !!draftOwner;
  useEffect(() => {
    if (!keepsDraft || !draftOwner) return;
    const kept = readTabDraft(JOURNAL_COMPOSER_DRAFT, draftOwner);
    if (kept?.text) setText((now) => (now.trim() === "" ? kept.text : now));
  }, [keepsDraft, draftOwner]);
  // Activation funnel (P0-A): fire once when the worker first types into a
  // NEW entry (skip edits of an existing entry, which start pre-filled).
  const journalStartedRef = useRef(Boolean(editingEntry));
  // Voice hand-off moved to the chat (W5 slice 2): since chat-first intake,
  // this composer mounts only in EDIT mode, so a consumer here could never
  // run — the conversation chat now consumes the read-once transcript key.
  function noteJournalEntryStarted(next: string): void {
    if (journalStartedRef.current) return;
    if (next.trim().length === 0) return;
    journalStartedRef.current = true;
    trackFunnel(FUNNEL_EVENTS.journalEntryStarted, { surface: "journal" });
  }
  // Edit-flow honesty (P0): when the worker changes the text of an entry they
  // are editing, the structured details carried over from the OLD text may no
  // longer match. We never silently keep showing them as current — the
  // preserved block is muted and a neutral prompt asks the worker to re-run
  // "Sutvarkyti tekstą" so the system re-evaluates the CURRENT full text.
  const textDirty =
    !!editingEntry && text.trim() !== (editingEntry.originalText ?? "").trim();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  // How many structured details were actually persisted with the last save —
  // drives the "N details added" line in the success banner so the result is
  // visible, not silent. Counts only what the save action truly writes
  // (metrics + confirmed fragments), never the display-only skill hints.
  const [savedDetailCount, setSavedDetailCount] = useState(0);
  // Free-tier photo evidence: ONE photo per entry (more = future VIP/Pro,
  // stated honestly in copy). The file is uploaded AFTER the entry saves;
  // photoOutcome drives an honest line in the success banner.
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoOutcome, setPhotoOutcome] =
    useState<JournalPhotoUploadResult | null>(null);  const [photoPrep, setPhotoPrep] = useState<"idle" | "preparing" | "ready">(
    "idle",
  );


  const [timeStatus, setTimeStatus] = useState<SuggestionStatus>(
    editingEntry?.time ? "confirmed" : "pending",
  );
  const [timeValue, setTimeValue] = useState<string>(
    editingEntry?.time ? writeNumberText(editingEntry.time.value) : "",
  );
  // The time the form itself put in the field (a stored one, or one read from
  // the text): it may be finer than the two digits a person types.
  const [timeFilled, setTimeFilled] = useState(timeValue);
  const [timeReading, setTimeReading] = useState(() =>
    filledFromEntry(editingEntry?.time ?? null, seedFragmentsFromEntry(editingEntry)),
  );
  const [timeUnit, setTimeUnit] = useState<string>(
    editingEntry?.time?.unitSlug ?? "hours",
  );
  const [qtyStatus, setQtyStatus] = useState<SuggestionStatus>(
    editingEntry?.quantity ? "confirmed" : "pending",
  );
  const [qtyValue, setQtyValue] = useState<string>(
    editingEntry?.quantity ? writeNumberText(editingEntry.quantity.value) : "",
  );
  const [qtyUnit, setQtyUnit] = useState<string>(
    editingEntry?.quantity?.unitSlug ?? "square_meters",
  );
  const [dirStatus, setDirStatus] = useState<SuggestionStatus>(
    editingEntry?.workDirectionSlug ? "confirmed" : "pending",
  );
  const [dirSlug, setDirSlug] = useState<string>(
    editingEntry?.workDirectionSlug ?? "",
  );
  const [siteStatus, setSiteStatus] = useState<SuggestionStatus>(
    editingEntry?.siteName ? "confirmed" : "pending",
  );
  const [siteName, setSiteName] = useState<string>(editingEntry?.siteName ?? "");
  const [skillStatuses, setSkillStatuses] = useState<
    Record<string, SuggestionStatus>
  >(Object.fromEntries(editSkillSuggestions.map((s) => [s.slug, "confirmed"])));
  // Wagon 5: per-row corrected labels ("Pataisyti") + the honest save-result
  // summary counts shown in the saved banner.
  const [skillEditedLabels, setSkillEditedLabels] = useState<
    Record<string, string>
  >({});
  const [savedSkillsSummary, setSavedSkillsSummary] = useState<{
    added: number;
    corrected: number;
    rejected: number;
  } | null>(null);
  // P0 Track B: the AWAITED server-side pipeline result for the last save —
  // real counts (detected/added/strengthened/review) + honest failure state.
  const [savedPipeline, setSavedPipeline] =
    useState<JournalSkillPipelineResult | null>(null);
  // P1 recall repair: the saved entry id (candidate confirm/reject targets it)
  // + per-candidate action state for the one-tap confirm/reject buttons.
  const [savedEntryId, setSavedEntryId] = useState<string | null>(null);
  /** Owner §13 — the open day-level plausibility check the saved record
   *  takes part in (its day now above 24 h / a long day). null = none or
   *  not readable: nothing is shown, no figure is touched. */
  const [savedDayCheck, setSavedDayCheck] = useState<WorkDayCheck | null>(
    null,
  );
  const [candidateStates, setCandidateStates] = useState<
    Record<string, "idle" | "working" | "confirmed" | "rejected" | "error">
  >({});
  // Universal pipeline v2 — "Kita veikla" rename drafts per ambiguous
  // candidate + unresolved-fragment naming state (search / claim drafts).
  const [renameDrafts, setRenameDrafts] = useState<Record<string, string>>({});
  const [unresolvedStates, setUnresolvedStates] = useState<
    Record<string, "idle" | "working" | "named" | "skipped" | "error">
  >({});
  const [unresolvedQueries, setUnresolvedQueries] = useState<
    Record<string, string>
  >({});
  const [unresolvedHits, setUnresolvedHits] = useState<
    Record<string, TaxonomySkillHit[]>
  >({});
  const [unresolvedClaimDrafts, setUnresolvedClaimDrafts] = useState<
    Record<string, string>
  >({});
  const [skillSuggestions, setSkillSuggestions] = useState<
    ComposerSkillSuggestion[]
  >(editSkillSuggestions);
  // Recognition v1.1 — skills the entry hints at that the worker has NOT
  // declared yet, surfaced separately as "possible new skills" they may add.
  const [newSkillSuggestions, setNewSkillSuggestions] = useState<
    ComposerNewSkillSuggestion[]
  >([]);
  // Owner 3-level model — tier 2 (CANDIDATE). When the entry was NOT confidently
  // recognised but similar catalogue matches exist, they surface here, in their
  // OWN "Panašūs įgūdžiai / Similar skills" section (never as current signals or
  // facts). Mutually exclusive with `newSkillSuggestions`: a confident entry
  // uses the "Possible new skill" group, an unsure one uses Similar skills.
  const [candidateSuggestions, setCandidateSuggestions] = useState<
    ComposerNewSkillSuggestion[]
  >([]);
  const [newSkillStatus, setNewSkillStatus] = useState<
    Record<string, NewSkillAddStatus>
  >({});
  // Multi-fragment review state — populated when the parser splits the text
  // into more than one work fragment (the owner sentence yields 3).
  const [fragments, setFragments] = useState<FragmentReviewState[]>(() =>
    seedFragmentsFromEntry(editingEntry),
  );
  // v3 — institution / topic detection cards.
  const [institutionStatus, setInstitutionStatus] = useState<SuggestionStatus>(
    editingEntry?.institutionName ? "confirmed" : "pending",
  );
  const [institutionName, setInstitutionName] = useState<string>(
    editingEntry?.institutionName ?? "",
  );
  const [topicStatus, setTopicStatus] = useState<SuggestionStatus>(
    editingEntry?.topic ? "confirmed" : "pending",
  );
  const [topic, setTopic] = useState<string>(editingEntry?.topic ?? "");
  // An edit keeps the entry's OWN engagement (the compact editor already
  // did; this path defaulted to the primary and could silently move the
  // work). A legacy entry with no stored engagement falls back as before.
  const [engagementId, setEngagementId] = useState<string>(
    editingEntry?.engagementContextId ?? primaryId,
  );
  // WHICH PROJECT the hours belong to. Only a NEW record asks (an edit keeps
  // the entry's own project — the supersede RPC copies it). With two or more
  // active projects in the chosen context nothing is preselected: the
  // database never guesses between them (handoff 2026-10-02 §7).
  const [projectChoice, setProjectChoice] = useState<string>("");
  const contextProjects: AssignedProject[] = editingEntry
    ? []
    : (engagements.find((e) => e.id === engagementId)?.projects ?? []);
  const projectPrompt = projectPromptFor(contextProjects);
  // A choice made for another context's projects never carries over.
  const projectChoiceValid =
    projectChoice === PROJECT_FIELD_NONE ||
    contextProjects.some((p) => p.id === projectChoice)
      ? projectChoice
      : "";
  // Owner §12 — archetype module fields for the selected engagement's
  // relationship, preloaded on edit so they are re-sent, not lost.
  const [moduleFields, setModuleFields] = useState<ModuleFieldValues>(
    editingEntry?.moduleFields ?? {},
  );
  const selectedRelationship =
    engagements.find((e) => e.id === engagementId)?.relationshipSlug ?? null;
  // Preserve the entry's saved work date on edit (do NOT reset to today).
  const [workDate, setWorkDate] = useState<string>(
    editingEntry?.workDate ?? defaultWorkDate ?? today,
  );
  // A NEW entry defaults to the PERSON's calendar day, not the server's UTC
  // day (re-audit F10): at 01:30 in Vilnius the UTC key still says
  // yesterday. Applied after mount so server and client hydrate the same
  // markup; an already-edited date is left alone.
  useEffect(() => {
    if (editingEntry?.workDate || defaultWorkDate) return;
    setWorkDate((d) => (d === today ? personCalendarDay() : d));
  }, [editingEntry?.workDate, defaultWorkDate, today]);

  // THE RESOLUTION FOLLOWS THE WORK DATE (Codex P2 on #2884). Applicability
  // is bounded by the day the work happened, so the default is re-resolved
  // whenever the date changes — the SAME pure resolver the server ran. Until
  // the person picks a context themselves; after that their choice stands.
  const liveResolution = useMemo(
    () =>
      contextCandidates
        ? resolveEngagementContext({
            candidates: contextCandidates,
            workDay: workDate,
            activeOrganizationId,
          })
        : (contextResolution ?? null),
    [contextCandidates, workDate, activeOrganizationId, contextResolution],
  );
  const mustChooseContext = liveResolution?.rule === "C";
  const contextTouched = useRef(false);
  const liveSelectedId = liveResolution?.selectedId ?? "";
  useEffect(() => {
    if (editingEntry || contextTouched.current || !contextCandidates) return;
    setEngagementId(liveSelectedId);
  }, [editingEntry, contextCandidates, liveSelectedId]);
  const pickEngagement = (id: string) => {
    contextTouched.current = true;
    setEngagementId(id);
  };

  const existingSkillRefs = useMemo(
    () => workerSkills.map((s) => ({ slug: s.slug, label: s.name })),
    [workerSkills],
  );
  const workerSkillBySlug = useMemo(
    () => new Map(workerSkills.map((s) => [s.slug, s])),
    [workerSkills],
  );
  const directionBySlug = useMemo(
    () => new Map(directions.map((d) => [d.slug, d])),
    [directions],
  );
  // Occupation path (owner §12): the ISCO group of the direction this entry
  // names, else of the worker's primary profession (`directions` arrives
  // primary-first); null when unmapped, so no family is guessed.
  const selectedIscoGroup =
    (dirSlug ? directionBySlug.get(dirSlug) : directions[0])?.iscoGroup ?? null;

  function reviewedSuggestions(raw: string) {
    const parsed = extractJournalSuggestions(raw);
    const reviewed = reviewTimeSuggestion(raw, workDate || today, parsed);
    // One work item needs no list of its own: its cards already say everything.
    const items = reviewed.fragments.length > 1 ? reviewed.fragments : [];
    return {
      ...parsed,
      time: reviewed.time,
      fragments: reviewed.fragments,
      timeReading: filledFromText(parsed, { time: reviewed.time, fragments: items }),
    };
  }

  function analyse(raw: string) {
    setError(null);
    // The review offers the time the chat / MCP intake would record for the
    // same sentence (a stated span, never the break) — reviewTimeSuggestion.
    const s = reviewedSuggestions(raw);
    // Pilot telemetry: a journal entry begins when the worker asks for
    // structure suggestions. Edit mode lets us tell create vs supersede
    // apart downstream.
    const taskName = editingEntry ? "journal_entry_edit" : "journal_entry_create";
    startTask(taskName);
    recordEvent("journal_suggest_clicked", {
      fragment_count: s.fragments.length,
    });
    setText(raw);
    setTimeStatus("pending");
    const timeRead = s.time ? writeNumberText(s.time.value) : "";
    setTimeValue(timeRead);
    setTimeFilled(timeRead);
    setTimeReading(s.timeReading);
    setTimeUnit(s.time?.unitSlug ?? "hours");
    setQtyStatus("pending");
    if (s.quantity) {
      setQtyValue(writeNumberText(s.quantity.value));
      setQtyUnit(s.quantity.unitSlug);
    } else {
      setQtyValue("");
      setQtyUnit("square_meters");
    }
    setDirStatus("pending");
    setDirSlug(
      s.workDirectionSlug && directionBySlug.has(s.workDirectionSlug)
        ? s.workDirectionSlug
        : "",
    );
    setSiteStatus("pending");
    setSiteName(s.siteName ?? "");
    // Layer E narrowing: keep only skills the worker has actually declared
    // (no broad cloud), carrying the match reason + confidence for each.
    const matchedSkills: ComposerSkillSuggestion[] = s.skillSuggestions
      .map((m) => {
        const row = workerSkillBySlug.get(m.slug);
        return row
          ? { ...row, matchedText: m.matchedText, confidence: m.confidence }
          : null;
      })
      .filter((row): row is ComposerSkillSuggestion => !!row);
    setSkillSuggestions(matchedSkills);
    setSkillStatuses(
      Object.fromEntries(matchedSkills.map((row) => [row.slug, "pending"])),
    );

    // Recognition v1.1 — possible NEW (undeclared) skills, surfaced separately.
    // Two sources, both excluding what the worker already declared:
    //   1. construction skills the engine recognised but the worker has not
    //      declared (name from the skill taxonomy);
    //   2. cross-sector skills from the sector-neutral catalogue (name carried
    //      with the suggestion).
    // Low-confidence (fuzzy) hits are NOT offered for add — they go to the
    // manual-pick path, so a weak guess never becomes a one-tap profile claim.
    const declaredSlugSet = new Set(workerSkills.map((w) => w.slug));
    const undeclaredFromEngine: ComposerNewSkillSuggestion[] = s.skillSuggestions
      .filter((m) => !declaredSlugSet.has(m.slug) && m.confidence !== "low")
      .map((m) => ({
        slug: m.slug,
        name: tSkillSafe(tSkill, m.slug),
        matchedText: m.matchedText,
        confidence: m.confidence,
      }));
    const crossSector: ComposerNewSkillSuggestion[] = recognizeNewSkillSuggestions(
      raw,
      declaredSlugSet,
    ).map((m) => ({
      slug: m.slug,
      name: labelForLocale(m.labels, locale),
      matchedText: m.matchedText,
      confidence: m.confidence,
    }));
    // Explicit named capabilities/specializations the worker wrote (e.g.
    // "lietuviškos virtuvės gamyba", "vairavimas", "sutarčių ruošimas").
    // These are the strongest evidence — the worker said them outright — and
    // preserve specializations the slug engine would flatten, so they lead the
    // list. They carry a synthetic `claim:` slug (no taxonomy row) and add to
    // the profile as a self-declared claim via the SAME action as below.
    const capabilityNew: ComposerNewSkillSuggestion[] = s.capabilitySuggestions.map(
      (c) => ({
        slug: `claim:${c.normalizedLabel}`,
        // Canonical LT label (dedupe + stored claim); localized for display only
        // so EN/RU never see the LT-only capability label.
        name: c.label,
        displayName: localizeCapabilityLabel(c.label, locale),
        // Reason from the text fragment (every suggestion explains WHY it shows).
        matchedText: c.reason ?? c.label,
        confidence: "medium" as SkillConfidence,
      }),
    );
    // Concept dedupe (round 3, corrected owner P0 2026-07-02): one concept =
    // one ACTIONABLE signal. Seed "already shown" with the worker's declared
    // skills and the matched declared-skill chips only. Fragment activity
    // labels must NOT seed it: a fragment card is informational (it has no
    // add-to-profile action, and single-fragment entries render no card at
    // all), so seeding with it deleted the only actionable chip — e.g. the
    // "Programavimas" add-to-profile chip vanished because a fragment carried
    // the same label. True duplicates (two chips for one skill) are still
    // collapsed by dedupeSignalsByLabel across the merged list itself. Labels
    // are always localized (journal-no-raw-slug guard), so label dedupe is
    // concept dedupe.
    const alreadyShown = [
      ...workerSkills.map((w) => w.name),
      ...matchedSkills.map((m) => m.name),
    ];
    const mergedNew = dedupeSignalsByLabel(
      [...capabilityNew, ...undeclaredFromEngine, ...crossSector].filter(
        (item) => !declaredSlugSet.has(item.slug),
      ),
      alreadyShown,
    );
    // Allow headroom beyond NEW_SKILL_LIMIT so explicitly-named capabilities
    // are not crowded out by engine guesses; still bounded for the review grid.
    const cappedNew = mergedNew.slice(0, Math.max(NEW_SKILL_LIMIT, 12));

    // Owner 3-level routing. `classifyEntryRecognition` is the single source of
    // truth for the tier (same classifier the audit scores against):
    //   - candidate_suggestion → no confident signal, but similar matches exist
    //     → route the cross-sector catalogue hits to the SEPARATE "Similar
    //     skills" section; the "Possible new skill" group stays empty so the two
    //     are never blurred.
    //   - auto_signal / manual_only → keep the existing "Possible new skill"
    //     group (undeclared mentions of an UNDERSTOOD entry); no Similar skills.
    const tier = classifyEntryRecognition(raw, declaredSlugSet);
    const inCandidateMode = tier.tier === "candidate_suggestion";
    const visibleNew = inCandidateMode ? [] : cappedNew;
    const candidates = inCandidateMode ? crossSector : [];
    setNewSkillSuggestions(visibleNew);
    setCandidateSuggestions(candidates);
    setNewSkillStatus(
      Object.fromEntries(
        [...visibleNew, ...candidates].map((row) => [
          row.slug,
          "idle" as NewSkillAddStatus,
        ]),
      ),
    );
    // Multi-fragment view is only meaningful when the worker logged more
    // than one work item — otherwise the single-bucket cards already cover
    // the entry without visual duplication.
    if (s.fragments.length > 1) {
      setFragments(
        s.fragments.map((f) => ({
          ...f,
          status: "pending" as SuggestionStatus,
          userLabel: "",
        })),
      );
    } else {
      setFragments([]);
    }
    // v3: institution / topic.
    setInstitutionStatus("pending");
    setInstitutionName(s.institutionName ?? "");
    setTopicStatus("pending");
    setTopic(s.topic ?? "");
    setStage("review");
  }

  function setSkillStatus(slug: string, next: SuggestionStatus) {
    setSkillStatuses((prev) => ({ ...prev, [slug]: next }));
  }

  /** Wagon 5: direct correction of a suggested skill row. The corrected text
   *  becomes a SELF-DECLARED claim on save (same path as addNewSkill — never
   *  verified, never linked as evidence without the worker). An empty
   *  correction can never be saved (filtered at submit). */
  function editSkillLabel(slug: string, next: string) {
    setSkillEditedLabels((prev) => ({ ...prev, [slug]: next }));
    setSkillStatuses((prev) => ({ ...prev, [slug]: "edited" }));
  }

  /** Add an undeclared skill to the worker's profile as a SELF-DECLARED claim
   *  only (profile_skill_claims). This never sets verified / manager_confirmed
   *  and never creates Work-Journal evidence — the entry is not linked here. */
  async function addNewSkill(slug: string, name: string) {
    setNewSkillStatus((prev) => ({ ...prev, [slug]: "adding" }));
    try {
      await saveProfileSkillClaimsAction([name]);
      setNewSkillStatus((prev) => ({ ...prev, [slug]: "added" }));
      recordEvent("journal_new_skill_added", {});
    } catch (e) {
      console.error("[journal-composer] add new skill failed:", e);
      setNewSkillStatus((prev) => ({ ...prev, [slug]: "error" }));
    }
  }

  // ── P1 recall repair — one-tap confirm/reject on pipeline candidates ────
  const candidateKey = (c: JournalPipelineCandidate) => `${c.kind}:${c.label}`;

  /** Locale-aware display label per candidate kind. Fuzzy candidates carry a
   *  taxonomy slug (localized via skillNames); ambiguous candidates show
   *  their canonical clarification label; claims localize via the capability
   *  label map (LT fallback — never a raw slug). */
  function candidateDisplayLabel(c: JournalPipelineCandidate): string {
    if (c.kind === "fuzzy_skill" && c.slug) return tSkillSafe(tSkill, c.slug);
    if (c.kind === "claim") return localizeCapabilityLabel(c.label, locale);
    return c.label;
  }

  function setCandidateState(
    key: string,
    next: "idle" | "working" | "confirmed" | "rejected" | "error",
  ) {
    setCandidateStates((prev) => ({ ...prev, [key]: next }));
  }

  /** Pipeline version of the LAST save — every confirm/reject/name action
   *  ships it; the server refuses stale versions (trust boundary). */
  const savedPipelineVersion =
    savedPipeline?.recognition.pipelineVersion ?? JOURNAL_PIPELINE_VERSION;

  /** Confirm a candidate — every path is the honest existing lane: fuzzy
   *  taxonomy candidates via confirmJournalSkillCandidate (verified:false,
   *  self_declared, yellow + entry link; server re-derives + membership-
   *  checks), claims via the profile claim action. The button state shows
   *  the RETURNED result, never an optimistic count. */
  async function confirmCandidate(c: JournalPipelineCandidate) {
    const key = candidateKey(c);
    setCandidateState(key, "working");
    try {
      if (c.kind === "claim") {
        await saveProfileSkillClaimsAction([c.label]);
        setCandidateState(key, "confirmed");
        return;
      }
      if (!savedEntryId || !c.slug) {
        setCandidateState(key, "error");
        return;
      }
      const res = await confirmJournalSkillCandidate(
        savedEntryId,
        c.slug,
        savedPipelineVersion,
      );
      setCandidateState(key, res.ok ? "confirmed" : "error");
    } catch (e) {
      console.error("[journal-composer] candidate confirm failed:", e);
      setCandidateState(key, "error");
    }
  }

  /** Resolve an AMBIGUOUS candidate by picking one of its curated choices
   *  (server validates the choice belongs to the candidate's derivation). */
  async function chooseAmbiguous(c: JournalPipelineCandidate, slug: string) {
    const key = candidateKey(c);
    if (!savedEntryId) {
      setCandidateState(key, "error");
      return;
    }
    setCandidateState(key, "working");
    try {
      const res = await confirmJournalAmbiguousChoice(
        savedEntryId,
        c.label,
        slug,
        savedPipelineVersion,
      );
      setCandidateState(key, res.ok ? "confirmed" : "error");
    } catch (e) {
      console.error("[journal-composer] ambiguous choice failed:", e);
      setCandidateState(key, "error");
    }
  }

  /** "Kita veikla" — the worker renames the ambiguous phrase themselves:
   *  the typed label becomes a SELF-DECLARED claim; the open clarification
   *  is closed via the entry-scoped reject action. Never a taxonomy write. */
  async function renameAmbiguous(c: JournalPipelineCandidate) {
    const key = candidateKey(c);
    const label = (renameDrafts[key] ?? "").trim();
    if (!label || !savedEntryId) return;
    setCandidateState(key, "working");
    try {
      await saveProfileSkillClaimsAction([label.slice(0, 120)]);
      await rejectJournalAmbiguousCandidate(
        savedEntryId,
        c.label,
        savedPipelineVersion,
      );
      setCandidateState(key, "confirmed");
    } catch (e) {
      console.error("[journal-composer] ambiguous rename failed:", e);
      setCandidateState(key, "error");
    }
  }

  /** Reject a candidate — ALL paths are entry-scoped append-only markers on
   *  the server (skill_rejected / skill_claim_rejected); nothing global,
   *  nothing rewritten (doctrine §3). */
  async function rejectCandidate(c: JournalPipelineCandidate) {
    const key = candidateKey(c);
    if (!savedEntryId) {
      setCandidateState(key, "error");
      return;
    }
    setCandidateState(key, "working");
    try {
      if (c.kind === "ambiguous") {
        const res = await rejectJournalAmbiguousCandidate(
          savedEntryId,
          c.label,
          savedPipelineVersion,
        );
        setCandidateState(key, res.ok ? "rejected" : "error");
        return;
      }
      if (c.kind === "claim") {
        const res = await rejectJournalClaimCandidate(
          savedEntryId,
          c.label,
          savedPipelineVersion,
        );
        setCandidateState(key, res.ok ? "rejected" : "error");
        return;
      }
      if (!c.slug) {
        setCandidateState(key, "error");
        return;
      }
      const res = await rejectJournalSkillCandidate(
        savedEntryId,
        c.slug,
        savedPipelineVersion,
      );
      setCandidateState(key, res.ok ? "rejected" : "error");
    } catch (e) {
      console.error("[journal-composer] candidate reject failed:", e);
      setCandidateState(key, "error");
    }
  }

  // ── Unresolved fragments — the worker names what the lexicon missed ────
  function setUnresolvedState(
    id: string,
    next: "idle" | "working" | "named" | "skipped" | "error",
  ) {
    setUnresolvedStates((prev) => ({ ...prev, [id]: next }));
  }

  async function searchUnresolved(fragmentId: string, q: string) {
    setUnresolvedQueries((prev) => ({ ...prev, [fragmentId]: q }));
    if (q.trim().length < 2) {
      setUnresolvedHits((prev) => ({ ...prev, [fragmentId]: [] }));
      return;
    }
    try {
      const hits = await searchTaxonomySkills(q);
      setUnresolvedHits((prev) => ({ ...prev, [fragmentId]: hits }));
    } catch {
      setUnresolvedHits((prev) => ({ ...prev, [fragmentId]: [] }));
    }
  }

  async function nameUnresolvedAsSkill(
    u: JournalUnresolvedFragment,
    slug: string,
  ) {
    if (!savedEntryId) return;
    setUnresolvedState(u.fragmentId, "working");
    try {
      const res = await nameUnresolvedFragment(
        savedEntryId,
        u.normalized,
        { type: "skill", slug },
        savedPipelineVersion,
      );
      setUnresolvedState(u.fragmentId, res.ok ? "named" : "error");
    } catch {
      setUnresolvedState(u.fragmentId, "error");
    }
  }

  async function nameUnresolvedAsClaim(u: JournalUnresolvedFragment) {
    const label = (unresolvedClaimDrafts[u.fragmentId] ?? "").trim();
    if (!label || !savedEntryId) return;
    setUnresolvedState(u.fragmentId, "working");
    try {
      const res = await nameUnresolvedFragment(
        savedEntryId,
        u.normalized,
        { type: "claim", label: label.slice(0, 120) },
        savedPipelineVersion,
      );
      setUnresolvedState(u.fragmentId, res.ok ? "named" : "error");
    } catch {
      setUnresolvedState(u.fragmentId, "error");
    }
  }

  async function skipUnresolved(u: JournalUnresolvedFragment) {
    if (!savedEntryId) return;
    setUnresolvedState(u.fragmentId, "working");
    try {
      const res = await dismissUnresolvedFragment(
        savedEntryId,
        u.normalized,
        savedPipelineVersion,
      );
      setUnresolvedState(u.fragmentId, res.ok ? "skipped" : "error");
    } catch {
      setUnresolvedState(u.fragmentId, "error");
    }
  }

  function setFragmentStatus(idx: number, next: SuggestionStatus) {
    setFragments((prev) =>
      prev.map((f, i) => {
        if (i !== idx) return f;
        // v4 clarify prompt: an unknown fragment cannot be confirmed
        // without a user label. The Confirm tap is treated as a request
        // for clarification rather than a hard error — we keep the
        // status `pending` so the worker sees the inline hint + input.
        if (
          next === "confirmed" &&
          f.isUnknown &&
          f.userLabel.trim().length === 0
        ) {
          return { ...f, status: "pending" };
        }
        return { ...f, status: next };
      }),
    );
  }

  function setFragmentUserLabel(idx: number, label: string) {
    setFragments((prev) =>
      prev.map((f, i) => (i === idx ? { ...f, userLabel: label, source: "worker_input" } : f)),
    );
  }

  // Durations the worker WROTE that a save would throw away, because they are
  // still awaiting review. Measured in production: 14 of the 16 entries that
  // stated hours lost them exactly this way, silently, while the entry saved.
  // This does not decide for the worker (doctrine §7 — a parsed duration only
  // becomes their claim when they say so); it makes the loss impossible to do
  // by accident.
  const unconfirmedTime = reviewUnconfirmedWorkTime({
    fragments: fragments.map((f) => ({
      status: f.status,
      timeValue: f.time?.value ?? null,
    })),
    entryTimeStatus: timeStatus,
    entryTimeValue: timeValue,
  });

  async function submit() {
    if (!text.trim()) {
      setError(t("notesRequiredCopy"));
      return;
    }
    // Rule C: several engagement contexts are legitimately possible. Saving
    // without a choice would put the work somewhere nobody decided on — which
    // is how hours end up in a context no employer can ever read.
    if (mustChooseContext && !engagementId) {
      setError(t("engagementAmbiguous"));
      return;
    }
    // Two or more active projects: the hours must say which project they are
    // for (or that they are not project work) — otherwise they would be saved
    // against no project at all.
    if (!projectChoiceIsSatisfied(contextProjects, projectChoiceValid)) {
      setError(t("projectAmbiguous"));
      return;
    }
    // A quick save from the text alone never parsed it: a stated duration
    // ("dirbau 2 valandas") would be recorded with no time at all. Chat and
    // quick-record show the parse and let the worker confirm it; the full form
    // does the same by opening the existing review step first (doctrine §7 —
    // never confirmed for them).
    if (stage === "compose" && !editingEntry) {
      const stated = statedDurationCount(reviewedSuggestions(text));
      if (stated > 0) {
        analyse(text);
        setError(t("unconfirmedTimeBlocked", { count: stated }));
        return;
      }
    }
    // A duration or a quantity that cannot be read is corrected or discarded
    // first. A discarded one is not saved, so it never holds the save.
    if (timeStatus !== "discarded" && reportUnreadableNumbers(timeFieldRef.current)) return;
    if (qtyStatus !== "discarded" && reportUnreadableNumbers(qtyFieldRef.current)) return;
    // Saving now would discard hours the worker actually wrote. Say so and
    // stop; `confirmAllPending` (the existing control) is one tap away, and
    // discarding deliberately is also a real answer.
    if (unconfirmedTime.wouldSilentlyDiscard) {
      setError(
        t("unconfirmedTimeBlocked", { count: unconfirmedTime.unreviewedCount }),
      );
      return;
    }
    // Forward confirmed fragments as reviewable metadata. Empty when the
    // entry is single-fragment. The optional `userLabel` ships only when
    // the parser flagged the fragment as `isUnknown` and the worker typed
    // a clarification — persisted server-side as `unknown_phrase` metric.
    // Typing it is the worker's answer; a pending fragment with a duration
    // was stopped above.
    const ships = (f: FragmentReviewState) =>
      f.status === "confirmed" || (f.status === "pending" && f.isUnknown && f.userLabel.trim() !== "");
    // The one rule for the time beside the items and the quantity.
    const savesQty = stands(qtyStatus) && qtyValue !== "";
    const time = stands(timeStatus) ? parseTypedNumber(timeValue) : null;
    const timeDecision = decideEntryTime({
      time: time === null ? null : { value: time, unit: timeUnit },
      filled: timeReading,
      items: fragments.map((f) => ({
        kept: ships(f),
        time: f.time && { value: f.time.value, unit: f.time.unitSlug },
      })),
      hasQuantity: savesQty,
    });
    if (!timeDecision.ok) {
      const say = (d: EntryTime) => formatDuration(d.value, d.unit, durationLocale(locale));
      setError(t("timeMismatch", { time: say(timeDecision.time), items: timeDecision.items.map(say).join(" + ") }));
      // Back to an open answer: the card shows its buttons again.
      setTimeStatus("edited");
      timeFieldRef.current?.querySelector("input")?.focus();
      return;
    }
    const { slot: timeSlot, ownItem, corrected } = timeDecision;
    const savedFragments = fragments.flatMap((f, i) => {
      if (!ships(f)) return [];
      const fixed = corrected?.index === i ? corrected.time : null;
      const source = fixed ? "worker_input" : f.source;
      return [
        {
          rawPhrase: f.rawPhrase,
          timeValue: fixed?.value ?? f.time?.value ?? null,
          timeUnit: fixed?.unit ?? f.time?.unitSlug ?? null,
          activitySlug: f.activitySlug,
          activityLabel: f.activityLabel,
          isUnknown: f.isUnknown,
          userLabel: f.userLabel.trim() || null,
          ...(source ? { source } : {}),
        },
      ];
    });
    const keptFragments = savedFragments.length;
    if (ownItem) savedFragments.push(entryTimeFragment(text, ownItem.value, ownItem.unit));
    setError(null);
    setSavedPipeline(null);
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("locale", locale);
      fd.set("engagement_context_id", engagementId);
      if (projectPrompt === "ask") fd.set("project_id", projectChoiceValid);
      fd.set("notes", text);
      fd.set("work_date", workDate);
      const savesSite = stands(siteStatus) && siteName.trim() !== "";
      const savesDir = stands(dirStatus) && dirSlug !== "";
      const savesInstitution = stands(institutionStatus) && institutionName.trim() !== "";
      const savesTopic = stands(topicStatus) && topic.trim() !== "";
      if (savesSite) fd.set("site_name", siteName.trim());
      if (savesDir) fd.set("work_direction", dirSlug);
      if (savesQty) {
        fd.set("quantity", qtyValue);
        fd.set("unit_slug", qtyUnit);
      } else if (timeSlot) {
        fd.set("quantity", writeNumberText(timeSlot.value));
        fd.set("unit_slug", timeSlot.unit);
      }
      if (savesInstitution) fd.set("institution_name", institutionName.trim());
      if (savesTopic) fd.set("topic", topic.trim());
      // Owner §12 — module fields, one metric row each server-side, accepted
      // by the engagement's own composition.
      const moduleJson = serializeModuleFields(moduleFields);
      if (moduleJson) fd.set(MODULE_METRICS_FIELD, moduleJson);
      if (savedFragments.length > 0) {
        fd.set("fragments_json", JSON.stringify(savedFragments));
      }
      // P0 Track B: rows the worker explicitly REJECTED in review ship WITH
      // the save so the SERVER-side pipeline excludes them — a rejected
      // suggestion leaves no trace, not even an internal evidence link.
      const rejectedSlugs = Object.entries(skillStatuses)
        .filter(([, s]) => s === "discarded")
        .map(([slug]) => slug);
      fd.set("rejected_slugs_json", JSON.stringify(rejectedSlugs));
      const result = editingEntry
        ? await supersedeJournalEntry(editingEntry.id, fd)
        : await createJournalEntry(fd);
      const taskName = editingEntry
        ? "journal_entry_edit"
        : "journal_entry_create";
      if (!result.ok) {
        setError(result.message);
        recordEvent("journal_save_error_code", {
          result_kind: result.code,
        });
        errorTask(taskName, result.code, {
          fragment_count: keptFragments,
          unresolved_unknown_count: fragments.filter(
            (f) => f.isUnknown && f.userLabel.trim().length === 0,
          ).length,
        });
        return;
      }
      // Photo evidence (free tier: 1 photo) — uploaded only AFTER the entry
      // is truly saved, so a photo failure can never lose the entry. The
      // outcome is reported honestly in the success banner.
      if (photoFile) {
        const outcome = await uploadJournalEntryPhoto(
          result.entryId,
          photoFile,
        );
        setPhotoOutcome(outcome);
        recordEvent("journal_photo_outcome", { outcome });
      } else {
        setPhotoOutcome(null);
      }
      // P0 Track B: recognition → evidence → CV now runs SERVER-side inside
      // the save action (awaited, idempotent, RLS-scoped). The result below
      // is the real outcome — no fire-and-forget call that can silently die.
      setSavedPipeline(result.skills);
      setSavedEntryId(result.entryId);
      setSavedDayCheck(result.dayCheck ?? null);
      setCandidateStates({});
      setRenameDrafts({});
      setUnresolvedStates({});
      setUnresolvedQueries({});
      setUnresolvedHits({});
      setUnresolvedClaimDrafts({});
      // Wagon 5: persist corrected rows ("Pataisyti") as SELF-DECLARED claims.
      // The action dedups by normalized label; EMPTY corrections are filtered
      // here so an empty value can never be saved. Never verified, never
      // linked as evidence without the worker's own action.
      const correctedLabels = Object.entries(skillStatuses)
        .filter(([, s]) => s === "edited")
        .map(([slug]) => (skillEditedLabels[slug] ?? "").trim())
        .filter((v) => v.length > 0);
      if (correctedLabels.length > 0) {
        try {
          await saveProfileSkillClaimsAction(correctedLabels);
        } catch (e) {
          console.error("[journal-composer] corrected skill save failed:", e);
        }
      }
      setSavedSkillsSummary({
        added:
          Object.values(skillStatuses).filter((s) => s === "confirmed").length +
          Object.values(newSkillStatus).filter((s) => s === "added").length,
        corrected: correctedLabels.length,
        rejected: rejectedSlugs.length,
      });
      recordEvent("journal_save_success", {
        fragment_count: keptFragments,
      });
      // Activation funnel (P0-A) — canonical journal-artifact-created signal.
      trackFunnel(FUNNEL_EVENTS.journalEntrySaved, {
        surface: "journal",
        success: true,
      });
      completeTask(taskName, {
        fragment_count: keptFragments,
      });
      // Edit-in-place hosting: a drawer-hosted EDIT save hands control back
      // to the host (drawer closes, the refreshed row shows the result in
      // place). The create flow and the page-level edit flow keep the
      // in-form saved banner below.
      if (editingEntry && onSaved) {
        onSaved();
        return;
      }
      // Count only what the action actually persisted (metrics + confirmed
      // fragments) so the success banner can honestly say how much structure
      // was saved. A plain direct save (no review) yields 0 and the banner
      // shows the base saved state without an inflated count.
      const savedDetails =
        [savesSite, savesDir, savesQty || timeSlot !== null, savesInstitution, savesTopic].filter(Boolean).length +
        savedFragments.length;
      setSavedDetailCount(savedDetails);
      formRef.current?.reset();
      setStage("compose");
      setText("");
      clearTabDraft(JOURNAL_COMPOSER_DRAFT);
      setTimeValue("");
      setQtyValue("");
      setDirSlug("");
      setSiteName("");
      setSkillSuggestions([]);
      setSkillStatuses({});
      setNewSkillSuggestions([]);
      setCandidateSuggestions([]);
      setNewSkillStatus({});
      setFragments([]);
      setInstitutionName("");
      setTopic("");
      setPhotoFile(null);
      setPhotoError(null);
      setPhotoPrep("idle");
      setSavedAt(Date.now());
    } catch (e) {
      // Network / unexpected — only the truly unexpected path falls through
      // to the generic copy now, since the server action returns structured
      // failures for known reasons.
      console.error("[journal-composer] submit failed:", e);
      setError(t("saveError"));
    } finally {
      setSubmitting(false);
    }
  }

  function confirmAllPending() {
    if (timeStatus === "pending" && timeValue) setTimeStatus("confirmed");
    if (qtyStatus === "pending" && qtyValue) setQtyStatus("confirmed");
    if (dirStatus === "pending" && dirSlug) setDirStatus("confirmed");
    if (siteStatus === "pending" && siteName) setSiteStatus("confirmed");
    if (institutionStatus === "pending" && institutionName)
      setInstitutionStatus("confirmed");
    if (topicStatus === "pending" && topic) setTopicStatus("confirmed");
    setSkillStatuses((prev) => {
      const next = { ...prev };
      for (const slug of Object.keys(next)) {
        if (next[slug] === "pending") next[slug] = "confirmed";
      }
      return next;
    });
    setFragments((prev) =>
      prev.map((f) => (f.status === "pending" ? { ...f, status: "confirmed" } : f)),
    );
  }

  // Journal Proof Engine v1 (§10): templates whose slug has a localized label
  // — a slug without a label is skipped entirely, never rendered raw.
  const visibleTemplates = (templates ?? [])
    .map((tpl) => ({ tpl, label: tTemplateSafe(t, tpl.slug) }))
    .filter((x): x is { tpl: JournalTemplateOption; label: string } => !!x.label);

  /** Prefill from a picked template: scaffold lines into the textarea
   *  (appended when the worker already typed — nothing is overwritten) and
   *  the template's default quantity unit. Presentation-only; the single
   *  createJournalEntry save path is untouched. */
  function applyTemplate(tpl: JournalTemplateOption) {
    const scaffold = templateScaffoldText(tpl);
    setText((prev) => (prev.trim() ? `${prev}\n${scaffold}` : scaffold));
    if (
      tpl.defaultUnitSlug &&
      (UNIT_OPTIONS as readonly string[]).includes(tpl.defaultUnitSlug)
    ) {
      setQtyUnit(tpl.defaultUnitSlug);
    }
    recordEvent("journal_template_applied", { template: tpl.slug });
  }

  if (stage === "compose") {
    // ONE photo field, placed by the active mode preset: photo-first mode
    // leads with it, the other modes keep it after the text (same field,
    // same free-tier rules, same after-save upload either way).
    /* ONE photo handler, shared by the picker and the camera button. */
    const acceptPhoto = async (f: File | null) => {
      if (!f) {
        setPhotoFile(null);
        setPhotoError(null);
        setPhotoPrep("idle");
        return;
      }
      // Wrong format → honest error; size is handled by compression.
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) {
        setPhotoFile(null);
        setPhotoError(t("photo.invalidFile"));
        setPhotoPrep("idle");
        return;
      }
      setPhotoError(null);
      setPhotoPrep("preparing");
      // Auto-resize/compress normal phone photos before upload.
      const { file: prepared } = await compressImageFile(f);
      if (!isValidJournalPhoto(prepared)) {
        setPhotoFile(null);
        setPhotoPrep("idle");
        setPhotoError(t("photo.tooLargeAfter"));
        return;
      }
      setPhotoFile(prepared);
      setPhotoPrep("ready");
    };

    const photoField = (
      <div
        className="flex flex-col gap-1.5 rounded-md border border-ink-600 bg-ink-800/40 p-3"
        data-testid="journal-photo-field"
      >
        <Label htmlFor="journal-photo">{t("photo.label")}</Label>
        {mode === "photo" && (
          <p
            className="text-meta leading-relaxed text-text-secondary"
            data-testid="journal-photo-first-note"
          >
            {t("modes.photoFirstNote")}
          </p>
        )}
        <input
          id="journal-photo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          data-testid="journal-photo-input"
          onChange={(e) => void acceptPhoto(e.target.files?.[0] ?? null)}
          className="text-xs text-text-secondary file:mr-3 file:rounded-md file:border file:border-ink-500 file:bg-ink-700 file:px-3 file:py-1.5 file:text-xs file:text-text-primary"
        />
        {/* The camera as a second door into the SAME field (phones only). */}
        <CameraCaptureButton
          label={t("photo.takePhoto")}
          testId="journal-photo-camera"
          onFile={(f) => void acceptPhoto(f)}
        />
        {photoError ? (
          <p className="text-xs text-state-danger" role="alert">
            {photoError}
          </p>
        ) : null}
        {photoPrep === "preparing" ? (
          <p
            className="text-xs text-text-secondary"
            role="status"
            data-testid="journal-photo-preparing"
          >
            {t("photo.preparing")}
          </p>
        ) : null}
        {photoPrep === "ready" ? (
          <p
            className="text-xs text-state-success"
            role="status"
            data-testid="journal-photo-prepared"
          >
            {t("photo.prepared")}
          </p>
        ) : null}
        <p
          className="text-meta leading-relaxed text-text-muted"
          data-testid="journal-photo-free-tier-note"
        >
          {t("photo.freeTierNote")}
        </p>
      </div>
    );

    return (
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          setSavedAt(null);
          // Primary action is now SAVE — write and save in one step. Structuring
          // is an optional secondary step (the "Sutvarkyti tekstą" button below).
          void submit();
        }}
        className="card-border flex flex-col gap-4 p-4 sm:p-6"
      >
        {savedAt !== null && (
          <div
            role="status"
            data-testid="journal-saved-banner"
            className="flex flex-col gap-2 rounded-md border border-state-success/40 bg-state-success/5 px-3 py-3"
          >
            <p className="text-sm font-semibold text-state-success">
              ✓ {t("savedTitle")}
            </p>
            <p className="text-xs text-text-secondary">
              {savedDetailCount > 0
                ? t("savedBodyWithDetails", { count: savedDetailCount })
                : t("savedBody")}
            </p>
            {/* Wagon 5 save result: honest per-save skill summary — how many
                suggestions the worker added / corrected / rejected. Rendered
                only when the review step was actually used (all zeros → no
                inflated line). */}
            {savedSkillsSummary !== null &&
              savedSkillsSummary.added +
                savedSkillsSummary.corrected +
                savedSkillsSummary.rejected >
                0 && (
                <p
                  className="text-xs leading-relaxed text-text-secondary"
                  data-testid="journal-saved-skills-line"
                >
                  {t("savedSkillsLine", savedSkillsSummary)}
                </p>
              )}
            {/* Owner §13 — this record pushed its day above 24 h / into a
                long day. A warning beside the save, never a changed figure:
                the person checks for a duplicate or stands by the record
                with a reason in the "work in numbers" section. */}
            {savedDayCheck !== null && (
              <p
                className="rounded-md border border-state-warning/40 bg-state-warning/5 px-3 py-2 text-xs leading-relaxed text-state-warning"
                data-testid="journal-saved-day-check"
                data-check-code={savedDayCheck.code}
              >
                {tCheck(savedDayCheck.code, {
                  hours: new Intl.NumberFormat(locale, {
                    maximumFractionDigits: 1,
                  }).format(savedDayCheck.hours),
                  day:
                    formatUtcDate(savedDayCheck.day, locale, {
                      month: "short",
                      day: "numeric",
                    }) ?? savedDayCheck.day,
                  entries: savedDayCheck.entries,
                })}{" "}
                <Link
                  href={"/dashboard/journal#work-intelligence" as "/dashboard"}
                  className="font-semibold underline underline-offset-2"
                  data-testid="journal-saved-day-check-link"
                >
                  {tCheck("openInJournal")}
                </Link>
              </p>
            )}
            {/* P0 Track B: honest SERVER-side pipeline outcome — real counts
                from the awaited recognition→evidence→CV run, or the failure
                line with its trace id (never a silent death). */}
            {savedPipeline !== null &&
              (savedPipeline.status === "failed" ? (
                <p
                  className="text-xs leading-relaxed text-state-warning"
                  data-testid="journal-pipeline-failed"
                >
                  {t("pipelineFailed", { trace: savedPipeline.trace })}
                </p>
              ) : (
                (() => {
                  // ONE summary rule: the line renders the pure summary
                  // derived from the result LISTS — counts can never drift
                  // from the groups below.
                  const summary = summarizeJournalPipelineResult(savedPipeline);
                  return (
                    <p
                      className="text-xs leading-relaxed text-text-secondary"
                      data-testid="journal-pipeline-result"
                    >
                      {t("pipelineLine", {
                        detected: summary.detected,
                        added: summary.added,
                        strengthened: summary.strengthened,
                        review: summary.reviewNeeded,
                      })}{" "}
                      {summary.cvUpdated
                        ? t("pipelineCvUpdated")
                        : t("pipelineCvUnchanged")}
                    </p>
                  );
                })()
              ))}
            {/* Universal pipeline v2: per-category result — real lists, not
                just counts, fed ONLY from result.recognition + persisted
                deltas. FIVE labelled groups (recognized+linked / needs your
                choice / possible capabilities / unresolved-name-it-yourself /
                rejected); each renders ONLY with real data. All actions ride
                the honest lanes (self-declared skill, clarification, claim,
                entry-scoped markers) — nothing is ever marked verified here,
                and nothing the derivation produced can disappear. */}
            {savedPipeline !== null &&
              savedPipeline.status !== "failed" &&
              (() => {
                const detectedSlugs = [
                  ...new Set([
                    ...savedPipeline.addedSkills.map((s) => s.slug),
                    ...savedPipeline.strengthenedSkills.map((s) => s.slug),
                  ]),
                ];
                const skillCandidates = savedPipeline.candidates.filter(
                  (c) => c.kind !== "claim",
                );
                const claimCandidates = savedPipeline.candidates.filter(
                  (c) => c.kind === "claim",
                );
                const unresolvedList =
                  savedPipeline.recognition.unresolvedFragments;
                const groups =
                  detectedSlugs.length +
                  skillCandidates.length +
                  claimCandidates.length +
                  unresolvedList.length +
                  savedPipeline.rejected.length;
                if (groups === 0) return null;
                const candidateActions = (
                  c: JournalPipelineCandidate,
                  state: string,
                ) => (
                  <span className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={state === "working"}
                      aria-busy={state === "working" || undefined}
                      onClick={() => void confirmCandidate(c)}
                      data-testid="journal-candidate-confirm"
                      className="rounded-md border border-brand-blue/50 px-2.5 py-1 text-meta font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10 disabled:opacity-50"
                    >
                      {state === "working"
                        ? t("candidateConfirming")
                        : t("candidateConfirm")}
                    </button>
                    <button
                      type="button"
                      disabled={state === "working"}
                      onClick={() => void rejectCandidate(c)}
                      data-testid="journal-candidate-reject"
                      className="rounded-md border border-ink-500 px-2.5 py-1 text-meta text-text-secondary transition-colors hover:border-state-danger/60 hover:text-state-danger disabled:opacity-50"
                    >
                      {t("candidateReject")}
                    </button>
                  </span>
                );
                const stateBadge = (state: string) =>
                  state === "confirmed" ? (
                    <span
                      className="text-meta font-semibold text-state-success"
                      data-testid="journal-candidate-confirmed"
                    >
                      ✓ {t("candidateConfirmed")}
                    </span>
                  ) : state === "rejected" ? (
                    <span
                      className="text-meta text-text-muted"
                      data-testid="journal-candidate-rejected"
                    >
                      {t("candidateRejected")}
                    </span>
                  ) : null;
                return (
                  <div
                    className="flex flex-col gap-2"
                    data-testid="journal-pipeline-groups"
                  >
                    {/* 1 · Automatically recognised + linked */}
                    {(detectedSlugs.length > 0 ||
                      savedPipeline.addedSkills.length > 0) && (
                      <div
                        className="flex flex-col gap-1.5"
                        data-testid="journal-group-recognized"
                      >
                        <span className="font-mono text-meta uppercase tracking-label text-text-secondary">
                          {t("groupRecognized")}
                        </span>
                        {detectedSlugs.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                              {t("resultDetected")}
                            </span>
                            {detectedSlugs.map((slug) => (
                              <span
                                key={`det-${slug}`}
                                className="rounded-md border border-ink-500 px-2 py-0.5 text-meta text-text-secondary"
                                data-testid={`journal-detected-skill-${slug}`}
                              >
                                {tSkillSafe(tSkill, slug)}
                              </span>
                            ))}
                          </div>
                        )}
                        {savedPipeline.addedSkills.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                              {t("resultAutoAdded")}
                            </span>
                            {savedPipeline.addedSkills.map((s) => (
                              <span
                                key={`add-${s.slug}`}
                                className="rounded-md border border-state-success/40 bg-state-success/5 px-2 py-0.5 text-meta text-state-success"
                                data-testid={`journal-added-skill-${s.slug}`}
                              >
                                {tSkillSafe(tSkill, s.slug)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {/* 2 · Needs YOUR choice (fuzzy + ambiguous readings) */}
                    {skillCandidates.length > 0 && (
                      <div
                        className="flex flex-col gap-1.5"
                        data-testid="journal-group-choice"
                      >
                        <span className="font-mono text-meta uppercase tracking-label text-text-secondary">
                          {t("groupChoice")}
                        </span>
                        <span className="sr-only">{t("resultNeedsConfirm")}</span>
                        {skillCandidates.map((c) => {
                          const key = candidateKey(c);
                          const state = candidateStates[key] ?? "idle";
                          return (
                            <div
                              key={key}
                              className="flex flex-col gap-1.5 rounded-md border border-brand-blue/30 bg-brand-blue/5 px-2.5 py-1.5"
                              data-testid="journal-candidate-chip"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-text-primary">
                                  {candidateDisplayLabel(c)}
                                </span>
                                {c.reason ? (
                                  <span className="text-meta text-text-muted">
                                    {c.kind === "ambiguous"
                                      ? c.reason
                                      : t("reasonFound", { word: c.reason })}
                                  </span>
                                ) : null}
                                {stateBadge(state)}
                              </div>
                              {state !== "confirmed" &&
                                state !== "rejected" &&
                                (c.kind === "ambiguous" && c.choices?.length ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {c.choices.map((ch) => (
                                      <button
                                        key={ch.slug}
                                        type="button"
                                        disabled={state === "working"}
                                        onClick={() =>
                                          void chooseAmbiguous(c, ch.slug)
                                        }
                                        data-testid="journal-ambiguous-choice"
                                        className="rounded-md border border-brand-blue/50 px-2.5 py-1 text-meta font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10 disabled:opacity-50"
                                      >
                                        {ch.label}
                                      </button>
                                    ))}
                                    <span className="flex items-center gap-1">
                                      <input
                                        type="text"
                                        value={renameDrafts[key] ?? ""}
                                        onChange={(e) =>
                                          setRenameDrafts((prev) => ({
                                            ...prev,
                                            [key]: e.target.value,
                                          }))
                                        }
                                        placeholder={t("ambiguousOtherPlaceholder")}
                                        aria-label={t("ambiguousOther")}
                                        data-testid="journal-ambiguous-rename-input"
                                        className="w-40 rounded-md border border-ink-500 bg-transparent px-2 py-1 text-meta text-text-primary"
                                      />
                                      <button
                                        type="button"
                                        disabled={
                                          state === "working" ||
                                          (renameDrafts[key] ?? "").trim()
                                            .length === 0
                                        }
                                        onClick={() => void renameAmbiguous(c)}
                                        data-testid="journal-ambiguous-rename"
                                        className="rounded-md border border-ink-500 px-2 py-1 text-meta text-text-secondary transition-colors hover:border-brand-blue disabled:opacity-50"
                                      >
                                        {t("ambiguousOtherSave")}
                                      </button>
                                    </span>
                                    <button
                                      type="button"
                                      disabled={state === "working"}
                                      onClick={() => void rejectCandidate(c)}
                                      data-testid="journal-candidate-reject"
                                      className="rounded-md border border-ink-500 px-2.5 py-1 text-meta text-text-secondary transition-colors hover:border-state-danger/60 hover:text-state-danger disabled:opacity-50"
                                    >
                                      {t("candidateReject")}
                                    </button>
                                  </div>
                                ) : (
                                  candidateActions(c, state)
                                ))}
                              {state === "error" && (
                                <span
                                  className="text-meta text-state-danger"
                                  role="alert"
                                  data-testid="journal-candidate-error"
                                >
                                  {t("candidateError")}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {/* 3 · Possible additional capabilities (claims) */}
                    {claimCandidates.length > 0 && (
                      <div
                        className="flex flex-col gap-1.5"
                        data-testid="journal-group-claims"
                      >
                        <span className="font-mono text-meta uppercase tracking-label text-text-secondary">
                          {t("groupClaims")}
                        </span>
                        {claimCandidates.map((c) => {
                          const key = candidateKey(c);
                          const state = candidateStates[key] ?? "idle";
                          return (
                            <div
                              key={key}
                              className="flex flex-wrap items-center gap-2 rounded-md border border-brand-blue/30 bg-brand-blue/5 px-2.5 py-1.5"
                              data-testid="journal-candidate-chip"
                            >
                              <span className="text-xs font-semibold text-text-primary">
                                {candidateDisplayLabel(c)}
                              </span>
                              {stateBadge(state) ??
                                candidateActions(c, state)}
                              {state === "error" && (
                                <span
                                  className="text-meta text-state-danger"
                                  role="alert"
                                  data-testid="journal-candidate-error"
                                >
                                  {t("candidateError")}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {/* 4 · Unresolved — the worker names it themselves */}
                    {unresolvedList.length > 0 && (
                      <div
                        className="flex flex-col gap-1.5"
                        data-testid="journal-group-unresolved"
                      >
                        <span className="font-mono text-meta uppercase tracking-label text-text-secondary">
                          {t("groupUnresolved")}
                        </span>
                        <p className="text-meta leading-relaxed text-text-muted">
                          {t("unresolvedHint")}
                        </p>
                        {unresolvedList.map((u) => {
                          const state =
                            unresolvedStates[u.fragmentId] ?? "idle";
                          return (
                            <div
                              key={u.fragmentId}
                              className="flex flex-col gap-1.5 rounded-md border border-state-warning/40 bg-state-warning/5 px-2.5 py-1.5"
                              data-testid="journal-unresolved-chip"
                            >
                              <span className="text-xs font-semibold text-text-primary">
                                {quoteText(locale, u.text)}
                              </span>
                              {state === "named" ? (
                                <span
                                  className="text-meta font-semibold text-state-success"
                                  data-testid="journal-unresolved-named"
                                >
                                  ✓ {t("unresolvedSaved")}
                                </span>
                              ) : state === "skipped" ? (
                                <span
                                  className="text-meta text-text-muted"
                                  data-testid="journal-unresolved-skipped"
                                >
                                  {t("unresolvedSkipped")}
                                </span>
                              ) : (
                                <>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <input
                                      type="text"
                                      value={
                                        unresolvedQueries[u.fragmentId] ?? ""
                                      }
                                      onChange={(e) =>
                                        void searchUnresolved(
                                          u.fragmentId,
                                          e.target.value,
                                        )
                                      }
                                      placeholder={t(
                                        "unresolvedSearchPlaceholder",
                                      )}
                                      aria-label={t(
                                        "unresolvedSearchPlaceholder",
                                      )}
                                      data-testid="journal-unresolved-search"
                                      className="w-44 rounded-md border border-ink-500 bg-transparent px-2 py-1 text-meta text-text-primary"
                                    />
                                    {(unresolvedHits[u.fragmentId] ?? []).map(
                                      (hit) => (
                                        <button
                                          key={hit.slug}
                                          type="button"
                                          disabled={state === "working"}
                                          onClick={() =>
                                            void nameUnresolvedAsSkill(
                                              u,
                                              hit.slug,
                                            )
                                          }
                                          data-testid="journal-unresolved-skill-pick"
                                          className="rounded-md border border-brand-blue/50 px-2 py-1 text-meta font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10 disabled:opacity-50"
                                        >
                                          {hit.label}
                                        </button>
                                      ),
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <input
                                      type="text"
                                      value={
                                        unresolvedClaimDrafts[u.fragmentId] ??
                                        ""
                                      }
                                      onChange={(e) =>
                                        setUnresolvedClaimDrafts((prev) => ({
                                          ...prev,
                                          [u.fragmentId]: e.target.value,
                                        }))
                                      }
                                      placeholder={t(
                                        "unresolvedClaimPlaceholder",
                                      )}
                                      aria-label={t("unresolvedSaveClaim")}
                                      data-testid="journal-unresolved-claim-input"
                                      className="w-44 rounded-md border border-ink-500 bg-transparent px-2 py-1 text-meta text-text-primary"
                                    />
                                    <button
                                      type="button"
                                      disabled={
                                        state === "working" ||
                                        (
                                          unresolvedClaimDrafts[
                                            u.fragmentId
                                          ] ?? ""
                                        ).trim().length === 0
                                      }
                                      onClick={() =>
                                        void nameUnresolvedAsClaim(u)
                                      }
                                      data-testid="journal-unresolved-save-claim"
                                      className="rounded-md border border-brand-blue/50 px-2.5 py-1 text-meta font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10 disabled:opacity-50"
                                    >
                                      {t("unresolvedSaveClaim")}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={state === "working"}
                                      onClick={() => void skipUnresolved(u)}
                                      data-testid="journal-unresolved-skip"
                                      className="rounded-md border border-ink-500 px-2.5 py-1 text-meta text-text-secondary transition-colors hover:border-state-danger/60 hover:text-state-danger disabled:opacity-50"
                                    >
                                      {t("unresolvedSkip")}
                                    </button>
                                  </div>
                                </>
                              )}
                              {state === "error" && (
                                <span
                                  className="text-meta text-state-danger"
                                  role="alert"
                                  data-testid="journal-unresolved-error"
                                >
                                  {t("candidateError")}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {/* 5 · Rejected — visible with the honest reason */}
                    {savedPipeline.rejected.length > 0 && (
                      <div
                        className="flex flex-col gap-1"
                        data-testid="journal-group-rejected"
                      >
                        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                          {t("resultRejected")}
                        </span>
                        {savedPipeline.rejected.map((r) => (
                          <p
                            key={`rej-${r.label}`}
                            className="text-meta leading-relaxed text-text-muted"
                            data-testid="journal-rejected-line"
                          >
                            {tSkillSafe(tSkill, r.label)} —{" "}
                            {r.reason === "user_rejected"
                              ? t("rejectedReasonUser")
                              : t("rejectedReasonInactive")}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            {/* Honest "what's next + who confirms" — saving is never a dead end:
                the entry is below, skills surface in the profile, and it stays
                private until a real human confirms it. */}
            <p className="text-meta leading-relaxed text-text-muted">
              {t("savedConfirmNote")}
            </p>
            {photoOutcome ? (
              <p
                className={cn(
                  "text-meta leading-relaxed",
                  photoOutcome === "uploaded"
                    ? "text-state-success"
                    : "text-state-warning",
                )}
                data-testid="journal-photo-outcome"
              >
                {photoOutcome === "uploaded"
                  ? t("photo.uploaded")
                  : photoOutcome === "limit"
                    ? t("photo.limitReached")
                    : photoOutcome === "quota"
                      ? t("photo.quotaReached")
                    : photoOutcome === "not-ready"
                      ? t("photo.notReady")
                      : photoOutcome === "invalid"
                        ? t("photo.invalidFile")
                        : t("photo.uploadFailed")}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              <a
                href="#journal-entries"
                className="text-xs font-semibold text-brand-blue hover:text-brand-champagne"
                data-testid="journal-saved-see-entries"
              >
                {t("savedSeeEntries")} →
              </a>
              <Link
                href="/dashboard/profile#capabilities"
                className="text-xs font-semibold text-brand-blue hover:text-brand-champagne"
                data-testid="journal-saved-open-profile"
              >
                {t("savedOpenProfile")} →
              </Link>
              {/* Living CV (canonical-journey P2): a saved entry feeds the
                  Verified CV's evidence tiers — make the destination where
                  the change becomes visible one tap away. */}
              <Link
                href={"/cv" as "/dashboard"}
                className="text-xs font-semibold text-brand-blue hover:text-brand-champagne"
                data-testid="journal-saved-open-cv"
              >
                {t("savedOpenCv")} →
              </Link>
            </div>
          </div>
        )}
        {editingEntry && !onCancelEdit ? (
          // Drawer hosting already shows this title in the sheet header —
          // render it here only for the page-level `?editing=` flow.
          <h3 className="font-display text-lg font-semibold text-text-primary">
            {t("editEntryTitle")}
          </h3>
        ) : null}
        {editingEntry && (
          // v4 — explicit edit-mode banner so the worker knows their save
          // will REPLACE an earlier entry rather than create a new one.
          <p
            className="rounded-md border border-brand-blue/30 bg-brand-blue/5 px-3 py-2 text-xs leading-relaxed text-text-secondary"
            data-testid="journal-edit-mode-banner"
          >
            {t("editEntryBanner")}{" "}
            {onCancelEdit ? (
              // Drawer-hosted: cancel simply closes the drawer — no
              // navigation, the worker stays exactly where they were.
              <button
                type="button"
                onClick={onCancelEdit}
                data-testid="journal-edit-cancel"
                className="font-mono text-meta uppercase tracking-label text-brand-blue hover:underline"
              >
                {t("editEntryCancel")}
              </button>
            ) : (
              <a
                href={`/${locale}/dashboard/journal`}
                className="font-mono text-meta uppercase tracking-label text-brand-blue hover:underline"
              >
                {t("editEntryCancel")}
              </a>
            )}
          </p>
        )}
        {editingEntry && (
          // v5 — show the structured state carried over from the saved entry so
          // the worker can SEE that date / hours / quantity / direction / skills
          // are preserved (and will be re-saved) even on a text-only edit.
          <div
            className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2"
            data-testid="journal-edit-preserved"
          >
            <p className="text-meta font-medium text-text-secondary">
              {t("editPreservedTitle")}
            </p>
            {textDirty && (
              <div className="flex flex-col gap-1.5">
                <p
                  className="text-meta leading-relaxed text-state-warning"
                  data-testid="journal-edit-text-changed"
                >
                  {t("editTextChangedHint")}
                </p>
                {/* One clear action to re-run cleanup on the CURRENT text so
                    current signals come from the current text, not the old one. */}
                <button
                  type="button"
                  onClick={() => {
                    setSavedAt(null);
                    analyse(text);
                  }}
                  data-testid="journal-edit-rerun"
                  className="w-fit rounded-md border border-brand-blue/50 px-3 py-1.5 text-xs font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10"
                >
                  {t("organizeText")}
                </button>
              </div>
            )}
            <div className={cn("flex flex-wrap gap-1.5", textDirty && "opacity-50")}>
              {workDate && (
                <span className="rounded-md border border-ink-500 px-2 py-0.5 text-meta text-text-secondary" data-testid="journal-edit-preserved-date">
                  {workDate}
                </span>
              )}
              {timeValue && (
                // LT plural honesty: "1 valandos" is wrong — format durations
                // through the shared duration formatter ("1 val.", "9 val.").
                <span className="rounded-md border border-ink-500 px-2 py-0.5 text-meta text-text-secondary" data-testid="journal-edit-preserved-time">
                  {formatDuration(
                    parseTypedNumber(timeValue) ?? 0,
                    timeUnit,
                    durationLocale(locale),
                  )}
                </span>
              )}
              {qtyValue && (
                <span className="rounded-md border border-ink-500 px-2 py-0.5 text-meta text-text-secondary" data-testid="journal-edit-preserved-qty">
                  {parseTypedNumber(qtyValue) ?? qtyValue} {tUnit(qtyUnit)}
                </span>
              )}
              {dirSlug && (
                <span className="rounded-md border border-ink-500 px-2 py-0.5 text-meta text-text-secondary" data-testid="journal-edit-preserved-dir">
                  {directionBySlug.get(dirSlug)?.name ?? dirSlug}
                </span>
              )}
              {skillSuggestions.map((s) => (
                <span
                  key={s.slug}
                  className="rounded-md border border-brand-blue/40 bg-brand-blue/5 px-2 py-0.5 text-meta text-brand-blue"
                  data-testid={`journal-edit-preserved-skill-${s.slug}`}
                >
                  {s.name}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Wagon 5 first view: the question leads, then ONE large input, ONE
            plain example and ONE primary action. Every advanced control
            (modes, templates, engagement, photo, more examples) lives behind
            the single "more options" disclosure below — same fields, same
            ONE save path, nothing removed. */}
        <label className="flex flex-col gap-2">
          <span className="font-display text-xl font-semibold tracking-tightest text-text-primary sm:text-2xl">
            {t("whatDidYouDo")}
          </span>
          <textarea
            value={text}
            onChange={(e) => {
              noteJournalEntryStarted(e.target.value);
              setText(e.target.value);
              if (keepsDraft && draftOwner) writeTabDraft(JOURNAL_COMPOSER_DRAFT, draftOwner, { text: e.target.value });
            }}
            rows={5}
            required
            placeholder={t("textPlaceholder")}
            className="w-full rounded-md border border-ink-500 bg-ink-700 px-4 py-3 text-base text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-brand-blue sm:text-sm"
          />
        </label>
        <p
          className="text-xs leading-relaxed text-text-muted"
          data-testid="journal-example-line"
        >
          {t("exampleLine")}
        </p>

        {mode === "structured" && !editingEntry ? (
          // STRUCTURED preset: the primary action tidies the text into
          // reviewable fields first (same analyse → review → submit chain);
          // direct save stays one tap away. Same spine, different emphasis.
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={() => {
                setSavedAt(null);
                analyse(text);
              }}
              disabled={text.trim().length === 0 || submitting}
              data-testid="journal-organize-text"
            >
              {t("organizeText")}
            </Button>
            <button
              type="submit"
              disabled={text.trim().length === 0 || submitting}
              className="rounded-md border border-ink-500 px-3 py-1.5 text-xs text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary disabled:opacity-50"
              data-testid="journal-save-entry"
            >
              {submitting ? t("saving") : t("saveEntry")}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            {/* PRIMARY: save the entry directly — one obvious step. */}
            <Button
              type="submit"
              disabled={text.trim().length === 0 || submitting}
              data-testid="journal-save-entry"
            >
              {submitting
                ? t("saving")
                : editingEntry
                  ? t("updateEntry")
                  : t("saveEntry")}
            </Button>
            {/* SECONDARY (optional): tidy the text into structured fields first.
                Not a primary action and makes no AI/auto claim. */}
            <button
              type="button"
              onClick={() => {
                setSavedAt(null);
                analyse(text);
              }}
              disabled={text.trim().length === 0 || submitting}
              className="rounded-md border border-ink-500 px-3 py-1.5 text-xs text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary disabled:opacity-50"
              data-testid="journal-organize-text"
            >
              {t("organizeText")}
            </button>
          </div>
        )}

        {/* A refused save says why HERE too (R-3 walk, 2026-11-22): the
            compose stage set the error but never drew it, so a direct save
            that the server refused (a future day) or that a rule stopped
            (no context chosen) looked like nothing happened. The SAME alert
            the review stage shows; the text stays in the field. */}
        {error && (
          <p
            className="rounded-md border border-state-danger/40 bg-state-danger/5 px-3 py-2 text-xs text-state-danger"
            role="alert"
            data-testid="journal-save-error"
          >
            {error}
          </p>
        )}

        <details
          className="rounded-md border border-ink-600 bg-ink-800/40"
          data-testid="journal-more-options"
        >
          <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary">
            {t("moreOptions")}
          </summary>
          <div className="flex flex-col gap-4 p-3">
        {!editingEntry && (
          // WAGON 8 (area 14): entry-mode presets over the ONE composer.
          // Selecting a mode only re-emphasises the same fields — no second
          // journal system, no separate save path.
          <div className="flex flex-col gap-2" data-testid="journal-mode-picker">
            <Label>{t("modes.title")}</Label>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t("modes.title")}>
              {COMPOSER_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  data-testid={`journal-mode-${m}`}
                  onClick={() => {
                    setMode(m);
                    recordEvent("journal_mode_selected", { mode: m });
                  }}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors",
                    mode === m
                      ? "border-brand-blue bg-brand-blue/10 text-brand-blue"
                      : "border-ink-500 text-text-secondary hover:border-brand-blue hover:text-text-primary",
                  )}
                >
                  {t(`modes.${m}`)}
                </button>
              ))}
            </div>
            <p
              className="text-meta leading-relaxed text-text-muted"
              data-testid="journal-mode-hint"
            >
              {t(`modes.${mode}Hint`)}
            </p>
          </div>
        )}

        {!editingEntry && visibleTemplates.length > 0 && (
          // Journal Proof Engine v1 (§10): ACTIVE profession templates from
          // the journal_profession_templates registry. Picking one only
          // prefills the textarea scaffold + default quantity unit — the
          // worker edits freely and the ONE save path is unchanged. No
          // active template for this worker → this block renders nothing.
          <div
            className="flex flex-col gap-2"
            data-testid="journal-template-picker"
          >
            <Label>{t("templates.title")}</Label>
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label={t("templates.title")}
            >
              {visibleTemplates.map(({ tpl, label }) => (
                <button
                  key={tpl.slug}
                  type="button"
                  data-testid={`journal-template-${tpl.slug}`}
                  onClick={() => applyTemplate(tpl)}
                  className="rounded-md border border-ink-500 px-3 py-1.5 text-xs font-semibold text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary"
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-meta leading-relaxed text-text-muted">
              {t("templates.hint")}
            </p>
          </div>
        )}

        <label className="flex flex-col gap-1.5">
          <Label>{t("engagement")}</Label>
          <DarkListbox
            value={engagementId}
            onChange={pickEngagement}
            options={[
              // Rule C: an explicit unchosen option, so the field reads as a
              // question rather than as an answer someone already gave.
              ...(mustChooseContext
                ? [{ value: "", label: t("engagementChoose") }]
                : []),
              ...engagements.map((e) => ({ value: e.id, label: e.label })),
            ]}
            ariaLabel={t("engagement")}
            testId="journal-engagement-switcher"
          />
          {mustChooseContext && engagementId === "" ? (
            <p
              className="text-meta leading-relaxed text-state-warning"
              data-testid="journal-engagement-must-choose"
            >
              {t("engagementAmbiguous")}
            </p>
          ) : null}
          {activeWorkspaceNotice && liveResolution?.activeWorkspaceWithoutContext ? (
            <p
              className="text-meta leading-relaxed text-text-secondary"
              data-testid="journal-engagement-active-workspace-notice"
            >
              {activeWorkspaceNotice}
            </p>
          ) : null}
        </label>

        {projectPrompt === "ask" ? (
          <label className="flex flex-col gap-1.5">
            <Label>{t("project")}</Label>
            <DarkListbox
              value={projectChoiceValid}
              onChange={setProjectChoice}
              options={[
                { value: "", label: t("projectChoose") },
                ...contextProjects.map((p) => ({
                  value: p.id,
                  label: projectDisplayLabel(p, (k, v) => t(k, v)),
                })),
                { value: PROJECT_FIELD_NONE, label: t("projectNone") },
              ]}
              ariaLabel={t("project")}
              testId="journal-project-switcher"
            />
            {projectChoiceValid === "" ? (
              <p
                className="text-meta leading-relaxed text-state-warning"
                data-testid="journal-project-must-choose"
              >
                {t("projectAmbiguous")}
              </p>
            ) : null}
          </label>
        ) : projectPrompt === "auto" ? (
          <p
            className="text-meta leading-relaxed text-text-muted"
            data-testid="journal-project-auto"
          >
            {t("projectAuto", {
              name: contextProjects[0]
                ? projectDisplayLabel(contextProjects[0], (k, v) => t(k, v))
                : "",
            })}
          </p>
        ) : null}

        {/* Owner §12 — the module fields the entry's OCCUPATION (the named
            direction, else the worker's primary profession, through its
            ISCO group) and the relationship compose — a tiler's inspection
            fields, a placement's supervision, a volunteer's field project;
            nothing renders when neither source adds a module. */}
        <JournalModuleFields
          relationshipSlug={selectedRelationship}
          iscoGroup={selectedIscoGroup}
          values={moduleFields}
          onChange={setModuleFields}
        />

        {mode === "photo" && !editingEntry && photoField}

        {/* Photo evidence — free tier: ONE photo per entry, enforced
            server-side; more photos are an honestly-labelled future
            VIP feature (no fake tier, no fake upload). In photo-first
            mode this same field renders ABOVE the text instead. */}
        {(mode !== "photo" || editingEntry) && photoField}

        <details className="rounded-md border border-ink-600 bg-ink-800/40 p-3 text-xs text-text-secondary">
          <summary className="cursor-pointer select-none font-mono text-meta uppercase tracking-label text-text-muted">
            {t("examplesTitle")}
          </summary>
          <ul className="mt-2 flex flex-col gap-1.5 leading-relaxed">
            <li>· {t("example1")}</li>
            <li>· {t("example2")}</li>
            <li>· {t("example3")}</li>
            <li>· {t("example4")}</li>
          </ul>
        </details>

          </div>
        </details>
      </form>
    );
  }

  // Review stage — show structured suggestions and a final confirm CTA.
  const fragmentTimes = fragments.filter((f) => f.time !== null).length;
  const fragmentActivities = fragments.filter(
    (f) => f.activitySlug !== null || f.activityLabel !== null,
  ).length;
  const totalDetected =
    [
      isShown(timeValue, timeStatus),
      isShown(qtyValue, qtyStatus),
      dirSlug !== "",
      isShown(siteName, siteStatus),
      isShown(institutionName, institutionStatus),
      isShown(topic, topicStatus),
    ].filter(Boolean).length +
    skillSuggestions.length +
    newSkillSuggestions.length +
    candidateSuggestions.length +
    fragments.length;

  return (
    <div className="card-border flex flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-lg font-semibold text-text-primary">
          {tS("groupEyebrow")}
        </h3>
        <button
          type="button"
          onClick={() => setStage("compose")}
          className="text-xs text-text-secondary hover:text-text-primary"
        >
          ← {t("editText")}
        </button>
      </div>

      {/* The cross-sector "what I understood / did" panel is a CONFIDENT-signal
          view. In candidate mode (unsure) we suppress it so a candidate is never
          presented as a current signal — the "Similar skills" section is shown
          instead (owner rule: candidates must not appear as current signals). */}
      {candidateSuggestions.length === 0 && (
        <WorkEntrySkillReview text={text} existingSkills={existingSkillRefs} />
      )}

      {fragments.length > 0 && (
        // Multi-fragment summary — required by the supersprint goal so the
        // worker sees how many work items the parser found before reviewing.
        <p
          data-testid="journal-fragment-summary"
          className="rounded-md border border-state-warning/30 bg-state-warning/5 px-3 py-2 text-xs leading-relaxed text-text-secondary"
        >
          {t("foundSummary", { times: fragmentTimes, activities: fragmentActivities })}
        </p>
      )}

      {totalDetected === 0 ? (
        // Tier 3 — MANUAL ONLY: nothing confident, no similar candidate. The
        // system never guesses; it offers an honest manual fallback instead.
        <div
          className="flex flex-col gap-2 rounded-md border border-ink-500 bg-ink-800/40 p-4"
          data-testid="manual-fallback"
        >
          <p className="text-sm text-text-secondary">{tS("noMatches")}</p>
          <p className="text-meta leading-relaxed text-text-muted">
            {t("addManuallyHint")}
          </p>
          <Link
            href="/dashboard/profile#capabilities"
            className="w-fit text-meta font-semibold text-brand-blue hover:text-brand-champagne"
            data-testid="manual-fallback-link"
          >
            {t("addManuallyCta")} →
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {fragments.length > 0 && (
            <DetectedSuggestionList
              className="md:col-span-2"
              title={tBucket("fragments")}
              count={fragments.length}
            >
              {fragments.map((f, idx) => {
                const timeLabel = f.time
                  ? formatDuration(
                      f.time.value,
                      f.time.unitSlug, durationLocale(locale),
                    )
                  : t("fragment.noTime");
                // Label-only activity/capability labels are canonical LT — localize
                // for display so EN/RU never see the LT label. (A matched profession
                // slug already localizes via tProf; its LT fallback is localized too.)
                const localizedFragmentLabel = f.activityLabel
                  ? localizeCapabilityLabel(f.activityLabel, locale)
                  : null;
                const activityName = f.isUnknown
                  ? t("fragment.unknownTitle")
                  : f.activitySlug
                    ? tProfSafe(tProf, f.activitySlug, localizedFragmentLabel)
                    : (localizedFragmentLabel ?? t("fragment.noActivity"));
                return (
                  <DetectedSuggestionCard
                    key={`${idx}-${f.rawPhrase}`}
                    label={`${timeLabel} · ${activityName}`}
                    hint={quoteText(locale, f.rawPhrase)}
                    status={f.status}
                    onConfirm={() => setFragmentStatus(idx, "confirmed")}
                    onDiscard={() => setFragmentStatus(idx, "discarded")}
                  >
                    {f.isUnknown && (
                      <div className="flex flex-col gap-1.5">
                        <p className="text-meta leading-relaxed text-text-secondary">
                          {t("fragment.unknownHint")}
                        </p>
                        <Input
                          type="text"
                          value={f.userLabel}
                          maxLength={120}
                          placeholder={t("fragment.unknownPlaceholder")}
                          onChange={(e) =>
                            setFragmentUserLabel(idx, e.target.value)
                          }
                          data-testid={`fragment-unknown-label-${idx}`}
                        />
                        {f.status === "pending" && f.userLabel.trim().length === 0 && (
                          // v4 — the Confirm button on the card calls
                          // setFragmentStatus(confirmed). The setter
                          // refuses to flip an empty-label unknown to
                          // confirmed, so we render a precise inline
                          // hint so the worker knows what's blocking them.
                          <p
                            className="text-meta leading-relaxed text-state-warning"
                            data-testid={`fragment-unknown-clarify-${idx}`}
                          >
                            {t("fragment.unknownClarifyPrompt")}
                          </p>
                        )}
                      </div>
                    )}
                  </DetectedSuggestionCard>
                );
              })}
            </DetectedSuggestionList>
          )}

          {isShown(institutionName, institutionStatus) && (
            <DetectedSuggestionList
              title={tBucket("institution")}
              count={1}
            >
              <DetectedSuggestionCard
                label={institutionName}
                hint={t("fragment.institutionHint")}
                status={institutionStatus}
                editable
                editValue={institutionName}
                onEdit={(next) => {
                  setInstitutionName(next);
                  setInstitutionStatus("edited");
                }}
                onConfirm={() => setInstitutionStatus("confirmed")}
                onDiscard={() => setInstitutionStatus("discarded")}
              />
            </DetectedSuggestionList>
          )}
          {isShown(topic, topicStatus) && (
            <DetectedSuggestionList
              title={tBucket("topic")}
              count={1}
            >
              <DetectedSuggestionCard
                label={topic}
                hint={t("fragment.topicHint")}
                status={topicStatus}
                editable
                editValue={topic}
                onEdit={(next) => {
                  setTopic(next);
                  setTopicStatus("edited");
                }}
                onConfirm={() => setTopicStatus("confirmed")}
                onDiscard={() => setTopicStatus("discarded")}
              />
            </DetectedSuggestionList>
          )}
          <DetectedSuggestionList
            title={tBucket("time")}
            count={isShown(timeValue, timeStatus) ? 1 : 0}
          >
            {isShown(timeValue, timeStatus) && (
              <DetectedSuggestionCard
                // LT plural honesty: never "1 valandos" — the duration
                // formatter renders the correct short form ("1 val.").
                label={formatDuration(
                  parseTypedNumber(timeValue) ?? 0,
                  timeUnit,
                  durationLocale(locale),
                )}
                status={timeStatus}
                onConfirm={() => setTimeStatus("confirmed")}
                onDiscard={() => setTimeStatus("discarded")}
              >
                <div ref={timeFieldRef} className="grid grid-cols-2 gap-2">
                  <NumberInput
                    decimals={decimalsToHold(timeFilled, 2)}
                    value={timeValue}
                    min={0}
                    onValueChange={(v) => {
                      setTimeValue(v);
                      setTimeStatus("edited");
                    }}
                  />
                  <DarkListbox
                    value={timeUnit}
                    onChange={(v) => {
                      setTimeUnit(v);
                      setTimeStatus("edited");
                    }}
                    options={(["hours", "minutes", "days"] as const).map((u) => ({
                      value: u,
                      label: tUnit(u),
                    }))}
                  />
                </div>
              </DetectedSuggestionCard>
            )}
          </DetectedSuggestionList>

          <DetectedSuggestionList
            title={tBucket("quantity")}
            count={isShown(qtyValue, qtyStatus) ? 1 : 0}
          >
            {isShown(qtyValue, qtyStatus) && (
              <DetectedSuggestionCard
                label={`${parseTypedNumber(qtyValue) ?? qtyValue} ${tUnit(qtyUnit)}`}
                status={qtyStatus}
                onConfirm={() => setQtyStatus("confirmed")}
                onDiscard={() => setQtyStatus("discarded")}
              >
                <div ref={qtyFieldRef} className="grid grid-cols-2 gap-2">
                  <NumberInput
                    // Grams and metres of a weight or a length need three digits.
                    decimals="any"
                    value={qtyValue}
                    min={0}
                    onValueChange={(v) => {
                      setQtyValue(v);
                      setQtyStatus("edited");
                    }}
                  />
                  <DarkListbox
                    value={qtyUnit}
                    onChange={(v) => {
                      setQtyUnit(v);
                      setQtyStatus("edited");
                    }}
                    options={UNIT_OPTIONS.map((u) => ({ value: u, label: tUnit(u) }))}
                  />
                </div>
              </DetectedSuggestionCard>
            )}
          </DetectedSuggestionList>

          <DetectedSuggestionList
            title={tBucket("directions")}
            count={dirSlug ? 1 : 0}
          >
            {dirSlug && (
              <DetectedSuggestionCard
                label={directionBySlug.get(dirSlug)?.name ?? dirSlug}
                status={dirStatus}
                onConfirm={() => setDirStatus("confirmed")}
                onDiscard={() => setDirStatus("discarded")}
              >
                <DarkListbox
                  value={dirSlug}
                  onChange={(v) => {
                    setDirSlug(v);
                    setDirStatus("edited");
                  }}
                  options={directions.map((d) => ({ value: d.slug, label: d.name }))}
                />
              </DetectedSuggestionCard>
            )}
          </DetectedSuggestionList>

          <DetectedSuggestionList
            title={tBucket("site")}
            count={isShown(siteName, siteStatus) ? 1 : 0}
          >
            {isShown(siteName, siteStatus) && (
              <DetectedSuggestionCard
                label={siteName}
                status={siteStatus}
                onConfirm={() => setSiteStatus("confirmed")}
                onDiscard={() => setSiteStatus("discarded")}
                editable
                editValue={siteName}
                onEdit={(next) => {
                  setSiteName(next);
                  setSiteStatus("edited");
                }}
              />
            )}
          </DetectedSuggestionList>

          <DetectedSuggestionList
            className="md:col-span-2"
            title={tBucket("skills")}
            count={skillSuggestions.length}
          >
            {skillSuggestions.length === 0 && (
              // Honest empty state for the "skills you already declared" bucket:
              // none matched. The manual-link is offered only when there is also
              // NO similar candidate and NO possible-new-skill — i.e. the genuine
              // tier-3 MANUAL ONLY case — so it never competes with the "Similar
              // skills" choice the worker should make first.
              <div
                className="md:col-span-2 flex flex-col gap-1.5"
                data-testid="skill-suggestions-empty-note"
              >
                <p className="text-meta leading-relaxed text-text-muted">
                  {t("skillNoMatch")}
                </p>
                {candidateSuggestions.length === 0 &&
                  newSkillSuggestions.length === 0 && (
                    <Link
                      href="/dashboard/profile#capabilities"
                      className="w-fit text-meta font-semibold text-brand-blue hover:text-brand-champagne"
                      data-testid="skill-add-manually-link"
                    >
                      {t("addManuallyCta")} →
                    </Link>
                  )}
              </div>
            )}
            {skillSuggestions.map((row) => (
              <DetectedSuggestionCard
                key={row.slug}
                label={row.name}
                // Reason: WHY this skill was suggested (the word we found).
                hint={t("reasonFound", { word: row.matchedText })}
                status={skillStatuses[row.slug] ?? "pending"}
                // Wagon 5: direct correction on the row — the corrected text
                // saves as a self-declared claim; empty corrections are
                // filtered at submit and can never be saved.
                editable
                editValue={skillEditedLabels[row.slug] ?? row.name}
                onEdit={(next) => editSkillLabel(row.slug, next)}
                onConfirm={() => setSkillStatus(row.slug, "confirmed")}
                onDiscard={() => setSkillStatus(row.slug, "discarded")}
              >
                {row.confidence === "low" && (
                  <span
                    className="text-meta text-text-muted"
                    data-testid="skill-suggestion-weak"
                  >
                    {t("reasonWeak")}
                  </span>
                )}
              </DetectedSuggestionCard>
            ))}
          </DetectedSuggestionList>

          {newSkillSuggestions.length > 0 && (
            // Recognition v1.1 — possible NEW skills the worker has not declared
            // yet. Adding one creates ONLY a self-declared profile claim (never
            // verified, never manager-confirmed, never journal evidence until
            // the worker explicitly links it). Kept visually separate from the
            // "already in your profile" bucket above.
            <DetectedSuggestionList
              className="md:col-span-2"
              // "Possible new skill" — undeclared skills an UNDERSTOOD entry
              // mentioned. The unsure CANDIDATE tier is a separate section
              // ("Similar skills"), so this group keeps its own clear meaning.
              title={t("newSkillGroupTitle")}
              count={newSkillSuggestions.length}
            >
              <p
                className="md:col-span-2 text-meta leading-relaxed text-text-muted"
                data-testid="new-skill-suggestions-intro"
              >
                {t("newSkillIntro")}
              </p>
              {newSkillSuggestions.map((row) => {
                const status = newSkillStatus[row.slug] ?? "idle";
                return (
                  <div
                    key={row.slug}
                    data-testid={`new-skill-suggestion-${row.slug}`}
                    className="flex flex-col gap-2 rounded-md border border-brand-blue/30 bg-brand-blue/5 px-3 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-text-primary">
                        {row.displayName ?? row.name}
                      </span>
                      {status === "added" ? (
                        <span
                          className="text-xs font-semibold text-state-success"
                          data-testid={`new-skill-added-${row.slug}`}
                        >
                          ✓ {t("newSkillAdded")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={status === "adding"}
                          aria-busy={status === "adding" || undefined}
                          onClick={() => addNewSkill(row.slug, row.name)}
                          data-testid={`new-skill-add-${row.slug}`}
                          // Mobile-safe target (≥44px, full-width on phones) so
                          // adding a skill is no longer a tiny text tap. Clear
                          // adding/added/disabled feedback via state above.
                          className="inline-flex min-h-[2.75rem] w-full items-center justify-center gap-1.5 rounded-md border border-brand-blue/50 px-4 text-sm font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                        >
                          {status === "adding"
                            ? t("newSkillAdding")
                            : t("newSkillAdd")}
                        </button>
                      )}
                    </div>
                    <p className="text-meta leading-relaxed text-text-muted">
                      {t("reasonFound", { word: row.matchedText })}
                      {row.confidence === "medium" && ` · ${t("reasonWeak")}`}
                    </p>
                    {status === "error" && (
                      <p
                        className="text-meta text-state-danger"
                        role="alert"
                        data-testid={`new-skill-error-${row.slug}`}
                      >
                        {t("newSkillError")}
                      </p>
                    )}
                  </div>
                );
              })}
            </DetectedSuggestionList>
          )}

          {/* Tier 2 — CANDIDATE: a distinct "Panašūs įgūdžiai / Similar skills"
              section, separate from current signals, the "Possible new skill"
              group, linked skills and the manual fallback. Renders ONLY for an
              unsure entry; choosing one routes through addNewSkill (the existing
              self-declared-claim path) — never a current signal, never a fact. */}
          <SimilarSkillsSection
            candidates={candidateSuggestions}
            statusBySlug={newSkillStatus}
            onAdd={addNewSkill}
          />
        </div>
      )}

      {/* Journal Proof Engine v1 (§3): OPTIONAL, user-initiated AI suggestions
          over THIS entry draft. The deterministic cards above stay the
          always-on layer; this block adds labelled candidates (skills /
          achievements / experience / project link) only when the worker taps
          the button AND the AI runtime is live — otherwise one honest line.
          Every candidate is confirm/discard (§7.1). */}
      <JournalAiSuggestions
        // A late answer belongs only to the draft and available contexts
        // that prompted it. The selected context itself can change in place.
        key={JSON.stringify([text, engagements.map((e) => [e.id, e.label])])}
        selectedEngagementId={engagementId}
        text={text}
        engagements={engagements.map((e) => ({ id: e.id, label: e.label }))}
        onPickEngagement={pickEngagement}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <Label>{t("engagement")}</Label>
          <DarkListbox
            value={engagementId}
            onChange={pickEngagement}
            options={engagements.map((e) => ({ value: e.id, label: e.label }))}
            ariaLabel={t("engagement")}
            testId="journal-engagement-switcher"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <Label>{t("date")}</Label>
          <Input
            type="date"
            value={workDate}
            max={personCalendarDay()}
            onChange={(e) => setWorkDate(e.target.value)}
          />
        </label>
      </div>

      {(() => {
        // v4 — surface a banner when any unknown fragment is still
        // unresolved (pending OR confirmed-but-empty-label). The Save
        // button stays enabled (worker can still save without resolving),
        // but the banner makes it visible so they don't ship with
        // unanswered "patikslinkite" cards in the saved metadata.
        const unresolvedUnknownCount = fragments.filter(
          (f) => f.isUnknown && f.userLabel.trim().length === 0,
        ).length;
        if (unresolvedUnknownCount === 0) return null;
        return (
          <p
            data-testid="journal-unresolved-unknowns"
            className="rounded-md border border-state-warning/40 bg-state-warning/5 px-3 py-2 text-xs leading-relaxed text-text-secondary"
          >
            {t("fragment.unresolvedUnknownsBanner", {
              count: unresolvedUnknownCount,
            })}
          </p>
        );
      })()}
      {error && (
        <p
          className="rounded-md border border-state-danger/40 bg-state-danger/5 px-3 py-2 text-xs text-state-danger"
          role="alert"
          data-testid="journal-save-error"
        >
          {error}
        </p>
      )}

      <div className={cn("flex flex-wrap items-center gap-3")}>
        <Button
          type="button"
          onClick={submit}
          disabled={submitting}
          data-testid="journal-confirm-entry"
        >
          {submitting
            ? t("saving")
            : editingEntry
              ? t("updateEntry")
              : t("confirmEntry")}
        </Button>
        {totalDetected > 0 && (
          <button
            type="button"
            onClick={confirmAllPending}
            data-testid="journal-confirm-all-suggestions"
            className="rounded-md border border-state-success/40 px-3 py-1.5 text-xs font-semibold text-state-success hover:border-state-success"
          >
            {t("confirmAllSuggestions")}
          </button>
        )}
        <button
          type="button"
          onClick={() => setStage("compose")}
          className="rounded-md border border-ink-500 px-3 py-1.5 text-xs text-text-secondary hover:border-brand-blue hover:text-text-primary"
        >
          {t("editText")}
        </button>
      </div>
      <p className="text-meta text-text-muted">{t("reviewMetaNote")}</p>
    </div>
  );
}

/** Resolve a profession slug to its localized label, falling back to the
 *  raw LT label when the taxonomy doesn't have an entry yet (rule-based
 *  matches outside the construction set, e.g. cashier — surfaced via the
 *  free-text label rather than a fake taxonomy entry). Asks `has` first: a
 *  missing key is an expected outcome here, not an error — next-intl logged
 *  `MISSING_MESSAGE: professions.<label>` on every such render (#1689). */
function tProfSafe(
  tProf: { (key: string): string; has: (key: string) => boolean },
  slug: string,
  fallback: string | null,
): string {
  if (tProf.has(slug)) {
    const v = tProf(slug);
    if (v && v !== slug) return v;
  }
  return fallback ?? slug;
}

/** Resolve a template slug to its localized picker label. Missing label →
 *  null → the template is SKIPPED (§10: a raw slug never reaches the UI). */
function tTemplateSafe(
  t: (key: string) => string,
  slug: string,
): string | null {
  const key = `templates.${slug}`;
  try {
    const v = t(key);
    return v && v !== key && v !== `journal.${key}` ? v : null;
  } catch {
    return null;
  }
}

/** Resolve a skill slug to its localized taxonomy name, falling back to the
 *  raw slug when the namespace has no entry (keeps the composer renderable
 *  even if a recognised slug is missing a name). */
function tSkillSafe(tSkill: (key: string) => string, slug: string): string {
  try {
    const v = tSkill(slug);
    if (v && v !== slug) return v;
  } catch {
    /* fall through */
  }
  return slug;
}
