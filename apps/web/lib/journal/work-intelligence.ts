/**
 * WORK INTELLIGENCE — what a person's recorded work adds up to. Pure: no IO,
 * no persistence, no AI, no clock of its own (the caller passes `todayIso`).
 *
 * This is the attribution + aggregation layer OVER the one canonical
 * work-time rule (`deriveEntryWorkTime`, owner ruling 2026-08-18). It never
 * re-derives an hour: every figure here is a sum of lines that rule produced,
 * and every entry is counted exactly ONCE in every total. The chain it
 * completes (issue #1689, owner direction §4–§7):
 *
 *   REAL ACTIVITY + DATE + DURATION + CONTEXT   (journal entry + metrics)
 *     → ACTIVITY / WORK PACKAGE                  (fragment activity, direction)
 *     → SKILLS ACTUALLY USED                     (journal_entry_skills links)
 *     → EVIDENCE / PROVENANCE                    (metric source, document,
 *                                                 photo, confirmation)
 *     → CUMULATIVE HOURS · FREQUENCY · RECENCY   (this module)
 *     → LIVING CV · ANALYTICS · ADJACENCY        (this module → consumers)
 *
 * ── FOUR KINDS OF TIME, KEPT APART (owner rule §5) ────────────────────────
 *   ENTRY WORKED TIME      the entry's canonical duration — counted once;
 *   ACTIVITY TIME          hours on the SAME fragment as an activity label,
 *                          or the entry's own direction for an entry-level
 *                          duration — a direct evidence relation;
 *   SKILL INVOLVEMENT      a skill was linked to an entry — counted as
 *                          entries / days / contexts, and as `involvedHours`
 *                          (the worked time of entries it took part in —
 *                          shown as involvement, never summed across skills);
 *   ATTRIBUTABLE PRACTICE  hours a skill can actually claim: entries where
 *                          it is the ONLY linked skill, plus — on any other
 *                          entry — the fragments whose OWN duration the
 *                          link was recognised on (`fragment_skill` rows,
 *                          written by the skill pipeline / the worker's
 *                          confirmation; see fragment-skill-evidence.ts)
 *                          when exactly one linked skill sits on that
 *                          fragment.
 *
 * An 8-hour entry linked to four skills is 8 hours of work, four skills
 * involved, and ZERO attributable hours for each — never 32. There is no
 * evidence for the split and the product refuses to guess one. The same
 * caution runs the other way: an entry whose OWN timed fragments say the
 * time was split ("6 h tiles, 2 h plaster" — or three timed parts with no
 * kind of work named at all) but carries one linked skill is not 8 h of
 * that skill either — the evidence says the time was split, so
 * unless the link says WHERE (a `fragment_skill` row on the 6 h fragment →
 * 6 h of tiling, the 2 h stay MULTI_ACTIVITY) those hours stay involvement
 * and are split by ACTIVITY only. Every hour is still counted once:
 * attributed + shared + multi-activity + unattributed = total.
 *
 * ── THE SECOND HOUR LEDGER, BRIDGED, NOT MERGED (owner §19, re-audit F7) ──
 * An organization records attendance hours about a person too:
 * `work_hour_allocations` — a timesheet line an operator typed, or a row an
 * imported document produced. Those hours are a FACT about the person's
 * work and used to be invisible here (a second hour universe the section,
 * the CV and the day check never saw). They are now read into this model
 * as `organizationRecords`, a ledger of their own:
 *   · NEVER added to `periods` / `totalHours` — the journal total stays the
 *     journal's; the same day recorded by both is two records, not 16 h;
 *   · NEVER attributed to a skill, an activity or a context — an hour
 *     record carries no description of the work, so it proves no skill
 *     (the table's own contract);
 *   · named by provenance: entered by the organization, imported from a
 *     document, approved in a timesheet, linked to a journal entry the
 *     journal already counts;
 *   · fed into the DAY check, so an imported timesheet on top of a live
 *     record is caught by arithmetic rather than claimed in a comment.
 * `null` means the ledger could not be read (UNKNOWN); an empty array means
 * it was read and holds nothing (ZERO). SEP-7 keeps the two apart.
 *
 * ── FIVE RULES THE RE-AUDIT PINNED (2026-09-11, F8–F12) ───────────────────
 *   F8  INVOLVEMENT IS NEVER A TOTAL. A skill's `sharedHours` is the whole
 *       remainder of every entry it shares — five skills on one 8 h entry
 *       each show 8 h of involvement, and the person's `sharedHours` is 8,
 *       not 40. No consumer may add per-skill involvement; the guard
 *       (`lib/guards/journal-work-intelligence.test.ts`, block 13) forbids
 *       the sum in every surface that reads this model.
 *   F9  OUTPUT IS COUNTED PER UNIT × KIND OF WORK. Every completed quantity
 *       an entry recorded in a NON-time unit counts — one per unit within
 *       the entry (the latest row for that unit, so a re-sent figure never
 *       doubles), so "40 m² tiles and 12 m skirting" is two outputs, not
 *       "12 m". Across entries a unit is totalled only inside one kind of
 *       work: km driven and km of cable laid stay two lines, never 320 km.
 *   F10 THE WORK DAY IS THE PERSON'S STATED DAY. Every intake surface that
 *       records time sends `work_date` from the person's own calendar; the
 *       UTC save day is only a fallback, and an entry placed by it is
 *       counted as `entriesDayInferred` so the section can say so (SEP-1:
 *       a placement is not a fact). Storage and display stay UTC (W12) —
 *       a viewer-local model would be an owner decision, not a fix here.
 *   F11 ONE SKILL, ONE ROW. Skill rows are collapsed by SLUG (the canonical
 *       skill identity everywhere else — matching, recognition, the CV):
 *       two rows for one slug are one skill with its strongest REAL tier,
 *       and a link to either id is a link to that one skill — it can never
 *       demote an entry to "shared" or list the skill twice.
 *   F12 A CHIP NAMES ITS BASE. Per-skill `confirmedHours` travels with
 *       `attributedHours` to every consumer (`confirmedHoursBySlug`), so a
 *       chip inside a verification tier states in words which of its hours
 *       a manager confirmed and which are the person's own record — never
 *       only in a hover title.
 *
 * ── ONE TIME SCOPE (issue #1689, lane B) ──────────────────────────────────
 *   RANGE FOCUS   a consumer that asks about a window the section has no
 *                 tab for ("yesterday", "the last 14 days") passes
 *                 `focusRange` — an explicit inclusive UTC-day window. The
 *                 model then adds ONE more `periods` row keyed `range` (and
 *                 one more organization-ledger row) and scopes every focus
 *                 section to it, so the chat's "recent" answer is the same
 *                 arithmetic as the section's tabs — never a second sum
 *                 over another surface's duration labels.
 *   COVERAGE      `coverage` says how many counted entries the figures rest
 *                 on and whether a bounded read stopped short (`truncated`
 *                 — SEP-7: a figure over a capped read is "from the last N
 *                 entries", never a total). The reader fills it from the
 *                 journal-list read; a pure caller defaults to "all given
 *                 entries, nothing cut".
 *   THE DAY       every consumer that groups by day uses
 *                 `resolveWorkDayDetail` (latest stated `work_date` wins) —
 *                 the diary's day card and the period tile are the SAME
 *                 day, by construction.
 *
 * ── WHAT THIS IS NOT ──────────────────────────────────────────────────────
 * Nothing here is a score, a rating, a rank or a tier OF THE PERSON. A share
 * is a fraction of that person's own attributed hours; a tier is the evidence
 * ladder of one skill row (`lib/evidence/evidence-tier.ts`); recency is a
 * date; a trend compares two windows of the person's own hours. `days`-unit
 * durations stay in day units (no invented workday) and a non-time quantity
 * is OUTPUT, never time (`work-time.ts` already refuses both).
 */

import {
  deriveEntryWorkTime,
  isWorkTimeUnit,
  statesDuration,
  type EntryWorkTime,
  type WorkTimeMetricRow,
  type WorkTimeLine,
} from "@/lib/journal/work-time";
import { EVIDENCE_TIER_RANK, type EvidenceTier } from "@/lib/evidence/evidence-tier";
import type { EntrySkillProvenance } from "@/lib/journal/entry-skill-source";
import type { HistoryContext } from "@/lib/organization-evidence/professional-history-context";
import {
  standingEvidenceTier,
  type CrossPartyConfirmationState,
} from "@/lib/evidence/skill-confirmation-standing";
import { fragmentSkillsByIndex } from "@/lib/journal/fragment-skill-evidence";
import {
  deriveWorkTimeChecks,
  type WorkTimeCheck,
} from "@/lib/journal/work-time-plausibility";
import { SOURCE_DOCUMENT_METRIC_SLUG } from "@/lib/journal/document-journal-draft-model";
import { isValidIsoDate } from "@/lib/journal/work-date";

const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The skill's attributed hours as a fraction of every recorded hour in the same window. */
export function shareOfRecordedHours(attributedHours: number, recordedHours: number): number {
  return recordedHours > 0 ? round2(attributedHours / recordedHours) : 0;
}

/** One live journal entry as this module needs to read it. */
export type WorkIntelligenceEntry = {
  readonly entryId: string;
  readonly createdAt: string;
  readonly originalText?: string | null;
  readonly metrics: readonly WorkTimeMetricRow[];
  readonly engagementContextId: string | null;
  /** The entry's current review result — `approved` is the ONLY value that
   *  counts hours as confirmed. Derived by the caller from the confirmation
   *  rows (`deriveReviewResult`); never inferred here. */
  readonly reviewResult: "submitted" | "approved" | "rejected" | "changes_requested";
  /** The worker's own durable skill links on this entry (skill ids). */
  readonly linkedSkillIds: readonly string[];
  /** Stored write-time provenance per linked skill id (null pre-migration). */
  readonly linkProvenance?: ReadonlyMap<string, EntrySkillProvenance | null>;
  /** Uploaded photos on this entry, when the caller read them (0 = none
   *  read OR none uploaded — the caller decides whether photos were read). */
  readonly photoCount?: number;
  /** The project the entry was written against (`journal_entries.project_id`),
   *  when the caller read it. Lets the all-time journal lines split by
   *  project; never changes an hour. */
  readonly projectId?: string | null;
};

/** A declared skill row (worker_skills) as the core reader hands it over. */
export type WorkIntelligenceSkillRow = {
  readonly skillId: string;
  readonly slug: string;
  readonly verified: boolean | null;
  readonly source: string | null;
  /** The standing read's verdict on a recorded confirmation (absent when
   *  none was flagged) — an UNKNOWN one is journal-level evidence, never
   *  erased to self-declared (standingEvidenceTier). */
  readonly confirmation?: CrossPartyConfirmationState;
};

/** One live organization hour record (`work_hour_allocations`, not
 *  superseded) as the reader hands it over: a (worker, day, object, hours)
 *  fact with its provenance. No text, no skill — by the table's contract. */
export type WorkIntelligenceOrganizationRecord = {
  readonly id: string;
  /** The organization's stated work day (`YYYY-MM-DD`). */
  readonly workDate: string;
  readonly hours: number;
  /** Open by convention: `manual` (an operator typed it), `import` (an
   *  imported document), … — the same shape `worker_skills.source` uses. */
  readonly source: string;
  /** `recorded` | `submitted` | `approved` | `rejected` — the timesheet's
   *  decision about the row, when one exists. */
  readonly status: string;
  readonly organizationId: string;
  /** Set only when the organization explicitly tied the row to a journal
   *  entry — the journal then already counts that work. */
  readonly journalEntryId: string | null;
  /** The project the record's work object belongs to (`work_objects.project_id`,
   *  timesheet lines), when the reader resolved it under the caller's RLS.
   *  Imported records name theirs in `context.project`. Read only by the
   *  same-day classification; never changes an hour. */
  readonly projectId?: string | null;
  /** The clock span of the record (HH:MM), when its source states one. No
   *  organization source records clock times today; absent = not placed in
   *  the day. */
  readonly clock?: { readonly start: string; readonly end: string } | null;
  /** What the record can say about the work behind the hours (project,
   *  client, capacity, source, proof facts) - carried, never summed, and
   *  absent where the record does not hold it. Imported evidence only. */
  readonly context?: HistoryContext;
};

/** One record the organization holds about the person whose DURATION IS NOT
 *  STATED (`hours` null at the source). The work happened and was recorded;
 *  its length is unknown. UNKNOWN is never zero (SEP-7): carried beside the
 *  other ledgers so the Living CV can show the day or span with "duration to
 *  be confirmed" — never an hour in any period, total, skill or activity. */
export type WorkIntelligenceOrganizationPendingRecord = {
  readonly id: string;
  readonly organizationId: string;
  /** ISO day of a day record, or null. */
  readonly workDate: string | null;
  /** ISO span of a period record, or null. */
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly source: string;
  readonly context?: HistoryContext;
};

/** One PERIOD record the organization holds about the person: a total over
 *  a span with NO source days ("800 h, 2025-06-01 → 2025-11-30", from an
 *  imported document). Carried BESIDE the day records (IA §2), never summed
 *  into any period's hours and never placed on a day. */
export type WorkIntelligenceOrganizationPeriodRecord = {
  readonly id: string;
  /** ISO days, inclusive. */
  readonly periodStart: string;
  readonly periodEnd: string;
  /** The figure as the organization stated it. */
  readonly hours: number;
  readonly source: string;
  readonly organizationId: string;
  /** How the SPAN came to be: `source` when the source stated it,
   *  `human_choice` when a person chose it at import, `derived` otherwise.
   *  A span that is not the source's is shown at month precision with this
   *  label, and never split (owner rule 2026-09-23). */
  readonly provenance: "source" | "human_choice" | "derived";
  /** The figure's stated basis (`derived.hoursBasis`: actual / estimated,
   *  with its method), when a source or a correction stated one. Absent =
   *  not stated — read as an organization-reported figure, never as actual. */
  readonly hoursBasis?: { readonly value: string; readonly method: string | null; readonly note: string | null } | null;
  /** The same context the day records carry (imported evidence only). */
  readonly context?: HistoryContext;
};

export type WorkPeriodKey = "today" | "week" | "month" | "year" | "all";
export const WORK_PERIOD_KEYS = ["today", "week", "month", "year", "all"] as const;

/** A period row's key: one of the section's tabs, or the explicit window a
 *  consumer asked for (`focusRange`). */
export type WorkPeriodScope = WorkPeriodKey | "range";

/** An explicit inclusive UTC calendar-day window (`YYYY-MM-DD`, start ≤ end). */
export type WorkRange = {
  readonly startIso: string;
  readonly endIso: string;
};

/** What the reads behind a model actually covered (SEP-7). */
export type WorkIntelligenceCoverage = {
  /** Counted entries the figures rest on. */
  readonly entriesRead: number;
  /** The entry read stopped at a ceiling — older entries MAY exist and are
   *  not in any figure. */
  readonly truncated: boolean;
  /** The skill-link read stopped at a ceiling — some entries may read as
   *  linked to no skill and their hours as unattributed. */
  readonly linksTruncated: boolean;
};

export type WorkIntelligenceInput = {
  readonly entries: readonly WorkIntelligenceEntry[];
  readonly skills: readonly WorkIntelligenceSkillRow[];
  /** Include bounded source excerpts only for an explicitly opted-in own-CV projection. */
  readonly includeSkillSamples?: boolean;
  /** UTC calendar day the periods end on (inclusive). */
  readonly todayIso: string;
  /** Last work day that is NOT future (`lib/time/local-day.ts`). A work day
   *  is the person's LOCAL day, so for a viewer ahead of UTC it can be
   *  later than the UTC `todayIso`; the unbounded `all` period (and so every
   *  all-time figure) ends here instead of dropping those hours as
   *  "tomorrow". Omitted = `todayIso`. */
  readonly horizonIso?: string;
  /** The period the skill / activity / context / output / provenance
   *  sections describe. `periods` and `months` are always computed over
   *  everything. Defaults to `all`. */
  readonly focus?: WorkPeriodKey;
  /** An explicit window instead of a tab: when given (and well-formed), it
   *  scopes every focus section and adds a `range` row to `periods` and to
   *  the organization ledger. A malformed range is ignored, never guessed
   *  at — the output's `focusRange` is then null and `scope` is `focus`. */
  readonly focusRange?: WorkRange | null;
  /** What the reads behind these entries covered. Omitted = every given
   *  entry, nothing cut (the pure caller's truth). */
  readonly coverage?: Partial<WorkIntelligenceCoverage>;
  /** The organization's own hour records about this person (owner §19).
   *  `undefined` / `null` = not read (UNKNOWN); `[]` = read, none. */
  readonly organizationRecords?: readonly WorkIntelligenceOrganizationRecord[] | null;
  /** The organization's PERIOD records (a total over a span, no source
   *  days). Passed through beside the day records; `null` / omitted = not
   *  read. Ignored when `organizationRecords` is null — a half-read ledger
   *  would pose as a smaller one. */
  readonly organizationPeriodRecords?: readonly WorkIntelligenceOrganizationPeriodRecord[] | null;
  /** The organization's records with NO stated duration. Passed through,
   *  summed into nothing; ignored when `organizationRecords` is null. */
  readonly organizationPendingRecords?: readonly WorkIntelligenceOrganizationPendingRecord[] | null;
};

/** Inclusive UTC calendar-day windows ending today (W12 doctrine: dates are
 *  UTC calendar days; week = 7, month = 30, year = 365 — stated as such). */
const PERIOD_DAYS: Record<Exclude<WorkPeriodKey, "all">, number> = {
  today: 1,
  week: 7,
  month: 30,
  year: 365,
};

/** Totals for one period. Every entry counted once. */
export type WorkPeriodTotals = {
  readonly key: WorkPeriodScope;
  /** First day (inclusive) — null for `all`. */
  readonly startIso: string | null;
  readonly endIso: string;
  readonly hours: number;
  /** `days`-unit durations, kept apart — never converted to hours. */
  readonly dayUnits: number;
  /** Hours on entries a manager/client APPROVED. Self-reported = hours − this. */
  readonly confirmedHours: number;
  /** Of `dayUnits`, the part on approved entries — work recorded in days
   *  has its own confirmed figure, never a converted one (re-audit F5). */
  readonly confirmedDayUnits: number;
  readonly entries: number;
  /** Entries in the period that record no usable duration at all. */
  readonly entriesWithoutDuration: number;
  /** Entries in the period whose day is NOT the person's stated `work_date`
   *  but the UTC day the row was saved (re-audit F10) — a placement the
   *  reader may name, never silently a fact. */
  readonly entriesDayInferred: number;
  /** Distinct calendar days that carry at least one duration line — an
   *  hour line or a `days`-unit line. */
  readonly daysWorked: number;
};

export type SkillTimeBasis = "attributed" | "shared" | "multi_activity" | "none";

/** A bounded excerpt of an existing linked entry, never a generated work summary. */
export type SkillWorkSample = {
  readonly entryId: string;
  readonly originalText: string;
  /** The stated work day; a save-date fallback is not presented as a work date. */
  readonly date: string | null;
  /** Only this skill's attributed part; shared involvement is not its duration. */
  readonly attributedHours: number;
  readonly engagementContextId: string | null;
  readonly textTruncated: boolean;
};

const SKILL_SAMPLE_LIMIT = 3;
const SKILL_SAMPLE_TEXT_LIMIT = 240;

function skillSampleText(text: string): Pick<SkillWorkSample, "originalText" | "textTruncated"> {
  let originalText = "";
  let length = 0;
  for (const character of text) {
    if (length === SKILL_SAMPLE_TEXT_LIMIT) return { originalText, textTruncated: true };
    originalText += character;
    length += 1;
  }
  return { originalText, textTruncated: false };
}

/** One skill and what the person's own recorded work says about it. */
export type SkillWorkTime = {
  readonly skillId: string;
  readonly slug: string;
  /** The evidence ladder of the skill row itself — never a person tier. */
  readonly tier: EvidenceTier;
  /** ATTRIBUTABLE PRACTICE: hours from entries where this was the ONLY
   *  linked skill, plus fragments the link was recognised on (see the
   *  module header). */
  readonly attributedHours: number;
  /** Of `attributedHours`, the part on approved entries. */
  readonly confirmedHours: number;
  /** INVOLVEMENT: worked time of entries this skill shares with other
   *  linked skills — shown as involvement, never summed into attributed
   *  figures and never into the person's total twice. */
  readonly sharedHours: number;
  /** Distinct entries linked to this skill (frequency). */
  readonly entries: number;
  /** Of `entries`, those stating no duration, neither hours nor days. */
  readonly entriesWithoutDuration: number;
  /** Distinct calendar days with a linked entry (frequency). */
  readonly days: number;
  /** Distinct engagement contexts the linked entries belong to (diversity)
   *  — `contextIds.length`; a personal entry (no context) counts none. */
  readonly contexts: number;
  /** The distinct engagement context ids those entries belong to, sorted;
   *  the null (personal) context is excluded — it names nothing. */
  readonly contextIds: readonly string[];
  /** Up to three newest linked-entry examples within this reading's scope. */
  readonly samples?: readonly SkillWorkSample[];
  /** The earliest day a linked entry was worked, or null. */
  readonly firstWorkedDay: string | null;
  /** The earliest work day STATED on a linked entry itself (never the day an
   *  entry was merely typed in), or null. Always set by the model. */
  readonly firstStatedWorkedDay?: string | null;
  /** Linked entries that state no work day of their own. */
  readonly unstatedEntries?: number;
  /** The most recent day a linked entry was worked, or null. */
  readonly lastWorkedDay: string | null;
  /** Share of the person's own ATTRIBUTED hours, 0..1 (0 when none). */
  readonly share: number;
  /** Share of ALL recorded hours in the same focus window, 0..1 (0 when none). */
  readonly recordedShare: number;
  /** Direction of the person's own USE of this skill — the hours of the
   *  entries it is linked to (attributed or involvement alike, this is a
   *  direction, not a total) in the focus window's last 30 days against
   *  the 30 days before them. Same windows as an activity's trend; never a
   *  forecast. Read by the growth reading (`growth-reading.ts`). */
  readonly trend: WorkTrend;
  /** How many of the linked entries were RECOGNIZED from the text, the
   *  worker's MANUAL link, or confirmed — the provenance behind the link. */
  readonly provenance: {
    readonly recognized: number;
    readonly manual: number;
    readonly confirmed: number;
    /** Historic links written before provenance existed. */
    readonly unrecorded: number;
  };
};

/** Direction of the person's own hours: the focus window's last 30 days
 *  against the 30 days before them. `new` = nothing before, something now;
 *  `none` = nothing in either. Never a forecast. */
export type WorkTrend = "up" | "down" | "flat" | "new" | "none";

/** Hours per activity / work package — the label the worker's own metric
 *  carried against that duration (a profession slug or free text). */
export type ActivityWorkTime = {
  readonly key: string;
  readonly hours: number;
  /** Of `hours`, the part on entries another party APPROVED (the same rule as
   *  a period's `confirmedHours`; the person's own decision never counts).
   *  The figure a division of this kind of work stands on (decision 0035). */
  readonly confirmedHours: number;
  /** The projects these hours were recorded against, sorted. Entries written
   *  against no project name none. */
  readonly projectIds: readonly string[];
  /** The records these hours are read from, sorted, so a figure can open them. */
  readonly entryIds: readonly string[];
  /** Share of ALL recorded hours in the focus period, 0..1 — the timed
   *  parts that carry no kind-of-work label stay in the denominator
   *  (`unlabelledHours` names them), so a "main activity" is never chosen
   *  from a partial base (re-audit F2). */
  readonly share: number;
  readonly entries: number;
  readonly contexts: number;
  readonly lastWorkedDay: string | null;
  readonly trend: WorkTrend;
};

export type ContextWorkTime = {
  readonly engagementContextId: string | null;
  readonly hours: number;
  readonly confirmedHours: number;
  readonly entries: number;
  /** First / latest work day STATED on these entries — the day an entry was
   *  merely typed in is no work date; null = none of them states a day. */
  readonly firstWorkedDay: string | null;
  readonly lastWorkedDay: string | null;
};

/** One live journal entry's work day and hours (see `WorkIntelligence.journalEntryDays`). */
export type JournalEntryDay = {
  readonly entryId: string;
  /** `YYYY-MM-DD` — the day the entry's hours are counted on. */
  readonly day: string;
  readonly hours: number;
  readonly engagementContextId: string | null;
  readonly projectId: string | null;
  /** The entry's own clock span (`work_start`–`work_end`, HH:MM), only
   *  when it stated both. */
  readonly clock?: { readonly start: string; readonly end: string };
};

/**
 * ALL-TIME journal work per (engagement context, project) — the lines the
 * one professional-experience reading (`professional-experience.ts`) joins to
 * organizations and projects. Unlike `contexts`, which describes the FOCUS
 * period, these cover entries through the model horizon, so the all-time
 * figure never changes with the period tab. Every entry counted once.
 */
export type JournalAllTimeLine = {
  readonly engagementContextId: string | null;
  readonly projectId: string | null;
  readonly hours: number;
  readonly confirmedHours: number;
  readonly entries: number;
  /** Hours per accounting day (`YYYY-MM-DD`, ascending) — only days that carry
   *  hours. Lets a reading tell which of the line's hours fall inside a span
   *  an organization stated, without inventing a distribution. */
  readonly hoursByDay: readonly {
    readonly day: string;
    readonly hours: number;
    readonly confirmedHours: number;
    /** The clock spans (`work_start`–`work_end`, HH:MM) the day's entries
     *  stated, when EVERY entry with hours on the day stated one; absent when
     *  any entry carries no clock times (the day's time is then not placed).
     *  Read only by the same-day classification of professional-experience.ts. */
    readonly clockSpans?: readonly { readonly start: string; readonly end: string }[];
    /** Of `confirmedHours`, the hours of entries that state this day
     *  themselves. Always set by the model. */
    readonly statedConfirmedHours?: number;
  }[];
  /** Accounting days (ascending). An inferred key still allocates its hours
   *  and entry to the same side of an organization period. It says nothing
   *  about the span unless someone also stated that day as a work date. */
  readonly entryDays: readonly {
    readonly day: string;
    readonly entries: number;
    readonly hasStatedWorkDay: boolean;
    /** Entries on this day that state it THEMSELVES, entries another party
     *  approved, and approved entries that state it themselves. A day's flag
     *  above is true when any entry states it; these keep each entry's own
     *  fact, so one entry never borrows a neighbour's stated day or approval.
     *  Always set by the model. */
    readonly statedEntries?: number;
    readonly approvedEntries?: number;
    readonly approvedStatedEntries?: number;
  }[];
  /** Entries with neither a duration nor a stated work day: recorded work
   *  that stands on no accounting day above (`entries` counts them). Always
   *  set by the model. */
  readonly unplacedEntries?: number;
  /** Of those, the entries another party approved. */
  readonly unplacedApprovedEntries?: number;
  /** First / last valid day actually stated, including untimed work. */
  readonly firstWorkedDay: string | null;
  readonly lastWorkedDay: string | null;
};

export type MonthWorkTime = {
  /** `YYYY-MM` */
  readonly month: string;
  readonly hours: number;
  readonly confirmedHours: number;
  readonly entries: number;
};

/** OUTPUT — completed quantities in their RECORDED unit (m², pieces, …).
 *  Never converted, never mixed across units, never time — and never mixed
 *  across kinds of work either (re-audit F9): a unit is totalled only
 *  inside one `activity` (the entry's own kind of work, the same key
 *  `activities` uses; null when the entry names none). */
export type OutputTotal = {
  readonly unit: string;
  /** The kind of work the output belongs to (a profession slug), or null. */
  readonly activity: string | null;
  readonly value: number;
  readonly entries: number;
};

/** Where the derived hours came from, by the metric row's own `source`. */
export type ProvenanceSplit = {
  readonly workerInput: number;
  readonly aiExtracted: number;
  readonly managerCorrected: number;
  readonly unknown: number;
};

/** EVIDENCE STRENGTH — how many entries in the focus window carry each kind
 *  of backing. Counts, not a score: an entry may hold several. */
export type EvidenceStrength = {
  readonly entries: number;
  readonly confirmed: number;
  readonly withPhotos: number;
  readonly fromDocument: number;
  /** Entries with none of the above — the person's own record alone. */
  readonly selfOnly: number;
};

/** The organization's hour records over one period — a ledger of its own,
 *  never summed into `WorkPeriodTotals` and never reaching a skill. */
export type OrganizationRecordTotals = {
  readonly key: WorkPeriodScope;
  readonly startIso: string | null;
  readonly endIso: string;
  /** Hours on live rows the organization has not rejected. */
  readonly hours: number;
  readonly rows: number;
  readonly daysWorked: number;
  /** Of `hours`: rows whose `source` is `import` (an imported document). */
  readonly importedHours: number;
  /** Of `hours`: rows an approved timesheet covers (`status = approved`). */
  readonly approvedHours: number;
  /** Of `hours`: rows explicitly tied to a LIVE journal entry — work the
   *  journal figures already count; the rest may or may not overlap, and
   *  the model says so rather than guessing. */
  readonly linkedHours: number;
  /** Hours on rows a timesheet rejected — kept visible, counted nowhere. */
  readonly rejectedHours: number;
  /** Distinct organizations that recorded in the period. */
  readonly organizations: number;
};

export type WorkIntelligence = {
  /** The period every section below `periods` / `months` describes. */
  readonly focus: WorkPeriodKey;
  /** The explicit window the focus sections describe INSTEAD of `focus`,
   *  when the caller passed one (echoed back, normalized); else null. */
  readonly focusRange: WorkRange | null;
  /** Which `periods` row the focus sections match: `focus`, or `range`
   *  when `focusRange` is set. */
  readonly scope: WorkPeriodScope;
  /** What the reads covered — a consumer names the base when `truncated`. */
  readonly coverage: WorkIntelligenceCoverage;
  /** The section's five tabs, plus one `range` row when `focusRange` is set. */
  readonly periods: readonly WorkPeriodTotals[];
  /** Entries whose written hours never became recorded time, with the
   *  earliest such work day (lib/journal/unrecorded-hours.ts). Set by the
   *  read layer; absent when the model was derived without entry text. */
  readonly unrecordedHours?: { readonly entries: number; readonly earliestDay: string } | null;
  /** The organization's own hour records per period (owner §19) — read
   *  beside the journal, shown beside it, added to nothing. `null` when the
   *  ledger could not be read; every period at zero when it holds nothing. */
  readonly organizationRecords: readonly OrganizationRecordTotals[] | null;
  /** The organization's PERIOD records, newest span first — a figure of
   *  their own beside `organizationRecords`, in no period's `hours`, on no
   *  day. `null` exactly when `organizationRecords` is null (UNKNOWN). */
  readonly organizationPeriodRecords: readonly WorkIntelligenceOrganizationPeriodRecord[] | null;
  /** The organization's records with NO stated duration (SEP-7: unknown,
   *  never zero) — shown as "duration to be confirmed", in no sum. `null`
   *  exactly when `organizationRecords` is null (UNKNOWN). Optional so
   *  hand-built models in callers stay valid; absent = none. */
  readonly organizationPendingRecords?: readonly WorkIntelligenceOrganizationPendingRecord[] | null;
  /** The organization's DAY records that carry a professional-history context
   *  (imported evidence), as read - handed through untouched so the Living CV can
   *  name the work behind the hours. A pass-through, never a sum: no figure in
   *  this model is derived from it a second time. `null` exactly when
   *  `organizationRecords` is null (UNKNOWN). */
  readonly organizationContextRecords?: readonly WorkIntelligenceOrganizationRecord[] | null;
  /** EVERY live organization DAY record (timesheet lines and imported
   *  evidence), as read - a pass-through so an all-time reading can refuse to
   *  add a period record over days the same organization already recorded
   *  (lib/journal/organization-all-time.ts). Never summed here. `null` exactly
   *  when `organizationRecords` is null (UNKNOWN). */
  readonly organizationDayRecords?: readonly WorkIntelligenceOrganizationRecord[] | null;
  /** Every declared skill, hours desc (declared-only skills at zero). */
  readonly skills: readonly SkillWorkTime[];
  readonly activities: readonly ActivityWorkTime[];
  readonly contexts: readonly ContextWorkTime[];
  /** ALL-TIME journal work per (context, project) — the focus tab does not
   *  scope it (see `JournalAllTimeLine`). Hours desc. */
  readonly journalAllTime: readonly JournalAllTimeLine[];
  /** Every entry id the model was built from (live entries, counted once) —
   *  so a reading beside the model can tell an organization record that
   *  describes one of THESE entries from one that describes other work. */
  readonly entryIds: readonly string[];
  /** The work day and hours of each of those entries, with where it was
   *  written — so a reading can tell WHICH journal hours an organization
   *  record linked to an entry describes (its day, its hours), never
   *  another day's. Sorted by entry id. */
  readonly journalEntryDays: readonly JournalEntryDay[];
  /** The last day the all-time history reaches: a later day has not come yet. */
  readonly historyEndIso: string;
  /** Oldest → newest, only months that carry at least one entry. */
  readonly months: readonly MonthWorkTime[];
  readonly outputs: readonly OutputTotal[];
  readonly evidence: EvidenceStrength;
  /** Hours on entries linked to two or more skills (reported once). */
  readonly sharedHours: number;
  readonly sharedEntries: number;
  /** Hours on single-skill entries whose timed fragments say the time was
   *  split (several kinds of work, or timed parts with no kind named) and no
   *  `fragment_skill` row says where — split by activity, never by skill
   *  (reported once). */
  readonly multiActivityHours: number;
  readonly multiActivityEntries: number;
  /** Hours on entries linked to no skill at all (reported once). */
  readonly unattributedHours: number;
  readonly unattributedEntries: number;
  /** Sum of every skill's attributed hours — the denominator of `share`. */
  readonly attributedHours: number;
  /** COVERAGE of the activity reading: hours in the focus period whose
   *  duration line carries a kind-of-work label (the sum of `activities`),
   *  and the timed hours that carry none. `activityHours + unlabelledHours`
   *  = the focus period's hours — nothing vanishes from "kinds of work". */
  readonly activityHours: number;
  readonly unlabelledHours: number;
  /** Entries in the focus period with at least one unlabelled timed hour. */
  readonly unlabelledEntries: number;
  readonly provenance: ProvenanceSplit;
  /** Plausibility checks over the focus period's lines (owner §13): a day
   *  above 24 h, a long day, a single duration longer than a day, an entry-
   *  level duration the rule set aside. Warnings only — no figure above is
   *  changed by them; acknowledged checks stay listed with their reason. */
  readonly checks: readonly WorkTimeCheck[];
  /** All-time hours, for callers that want the one headline figure. */
  readonly totalHours: number;
  readonly totalEntries: number;
};

/** ISO day `days` calendar days before `todayIso` (UTC — never local time). */
function isoDayMinus(todayIso: string, days: number): string {
  const d = new Date(`${todayIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** A well-formed range (two plain ISO days, start ≤ end) or null — a
 *  malformed one is refused, never repaired into a window nobody asked for. */
export function normalizeWorkRange(range: WorkRange | null | undefined): WorkRange | null {
  if (!range) return null;
  const startIso = String(range.startIso ?? "").trim();
  const endIso = String(range.endIso ?? "").trim();
  if (!DAY_RX.test(startIso) || !DAY_RX.test(endIso) || startIso > endIso) return null;
  return { startIso, endIso };
}

/** Pure period bounds: inclusive UTC calendar days ending on `todayIso`.
 *  The `range` scope is the caller's own window (`focusRange`); asked for
 *  without one it is all time — the widest honest answer, said so by the
 *  model's `focusRange: null`. */
export function workPeriodBounds(
  key: WorkPeriodScope,
  todayIso: string,
  focusRange?: WorkRange | null,
  horizonIso?: string,
): { startIso: string | null; endIso: string } {
  const open = horizonIso && horizonIso > todayIso ? horizonIso : todayIso;
  if (key === "range") {
    const range = normalizeWorkRange(focusRange);
    return range ? { startIso: range.startIso, endIso: range.endIso } : { startIso: null, endIso: open };
  }
  if (key === "all") return { startIso: null, endIso: open };
  return {
    startIso: isoDayMinus(todayIso, PERIOD_DAYS[key] - 1),
    endIso: todayIso,
  };
}

/**
 * The organization's live hour records summed per calendar day inside
 * `bounds` — the ONE map the day check reads (`deriveWorkTimeChecks`,
 * `organizationHoursByDay`), so the section's checks and the intake
 * composer's saved-record check add the same ledger to the same days.
 * Rejected rows count nowhere; `null` records (UNKNOWN) yield an empty map.
 */
export function organizationHoursPerDay(
  records: readonly WorkIntelligenceOrganizationRecord[] | null | undefined,
  bounds: { startIso: string | null; endIso: string } = { startIso: null, endIso: "9999-12-31" },
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of records ?? []) {
    if (!Number.isFinite(r.hours) || r.hours <= 0 || r.status === "rejected") continue;
    if (!inPeriod(r.workDate, bounds)) continue;
    out.set(r.workDate, (out.get(r.workDate) ?? 0) + r.hours);
  }
  return out;
}

/** How one entry's hours divide between its linked skills and the rest. */
type EntryAttribution = {
  /** Hours a single linked skill can claim, by skill id. */
  readonly bySkill: ReadonlyMap<string, number>;
  /** Hours no single linked skill can claim (kept as involvement). */
  readonly remainderHours: number;
};

type DerivedEntry = {
  readonly entry: WorkIntelligenceEntry;
  readonly time: EntryWorkTime;
  readonly basis: SkillTimeBasis;
  readonly attribution: EntryAttribution;
};

function inPeriod(
  day: string,
  bounds: { startIso: string | null; endIso: string },
): boolean {
  if (!DAY_RX.test(day)) return false;
  if (bounds.startIso && day < bounds.startIso) return false;
  return day <= bounds.endIso;
}

/**
 * Whether one linked skill may claim the WHOLE entry. It may not when the
 * entry's own timed fragments say the time was split: two or more timed
 * parts that do not all carry the SAME kind-of-work label. The brake keys
 * on the timed parts, not on the labels — three unlabelled parts ("5 h X,
 * 2 h Y, 2 h Z" with no recognised kind of work) are still three parts,
 * and the unlabelled path is the majority case in production (re-audit
 * 2026-09-11, F4). Only a `fragment_skill` row can then say WHERE the
 * skill was used; the rest stays involvement.
 */
function skillBasis(entry: WorkIntelligenceEntry, time: EntryWorkTime): SkillTimeBasis {
  const n = new Set(entry.linkedSkillIds).size;
  if (n > 1) return "shared";
  if (n === 0) return "none";
  const fragments = time.lines.filter((l) => l.hours > 0 && l.derivedFrom === "fragment_time");
  if (fragments.length > 1) {
    const labels = new Set(fragments.map((l) => (l.workTypeKey ?? "").trim()));
    const oneKindOfWork = labels.size === 1 && !labels.has("");
    if (!oneKindOfWork) return "multi_activity";
  }
  return "attributed";
}

/**
 * Divide an entry's hours between its linked skills. `attributed` basis:
 * the one linked skill claims everything. Otherwise ONLY a fragment line
 * whose `fragment_skill` rows name exactly ONE linked skill is claimed by
 * that skill; every other hour (entry-level lines, fragments with no row,
 * fragments two linked skills sit on) stays in the remainder. A row naming a
 * skill that is no longer linked is inert — the link is the evidence.
 */
function attributeEntry(
  entry: WorkIntelligenceEntry,
  time: EntryWorkTime,
  basis: SkillTimeBasis,
  idBySlug: ReadonlyMap<string, string>,
): EntryAttribution {
  const ids = [...new Set(entry.linkedSkillIds)];
  if (basis === "none" || time.totalHours <= 0) {
    return { bySkill: new Map(), remainderHours: time.totalHours };
  }
  if (basis === "attributed") {
    return { bySkill: new Map([[ids[0]!, time.totalHours]]), remainderHours: 0 };
  }
  const linked = new Set(ids);
  const byIndex = fragmentSkillsByIndex(entry.metrics);
  const bySkill = new Map<string, number>();
  let remainder = 0;
  for (const line of time.lines) {
    if (line.hours <= 0) continue;
    const slugs =
      line.derivedFrom === "fragment_time" && line.fragmentIndex !== null
        ? byIndex.get(line.fragmentIndex)
        : undefined;
    const claimants = new Set<string>();
    for (const slug of slugs ?? []) {
      const id = idBySlug.get(slug);
      if (id && linked.has(id)) claimants.add(id);
    }
    if (claimants.size === 1) {
      const id = [...claimants][0]!;
      bySkill.set(id, (bySkill.get(id) ?? 0) + line.hours);
    } else {
      remainder += line.hours;
    }
  }
  return { bySkill, remainderHours: remainder };
}

/** The entry's own `work_direction` (a profession slug), latest row wins. */
function directionOf(metrics: readonly WorkTimeMetricRow[]): string | null {
  const rows = metrics.filter(
    (m) => m.metric_slug === "work_direction" && typeof m.value_text === "string",
  );
  if (rows.length === 0) return null;
  rows.sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  const v = rows[0]!.value_text!.trim();
  return v || null;
}

function activityKeyForLine(line: WorkTimeLine, direction: string | null): string {
  return line.derivedFrom === "fragment_time" ? (line.workTypeKey ?? "").trim() : (direction ?? "");
}

export function hasUnlabelledWorkHours(time: EntryWorkTime, metrics: readonly WorkTimeMetricRow[]): boolean {
  const direction = directionOf(metrics);
  return time.lines.some((line) => line.hours > 0 && !activityKeyForLine(line, direction));
}

/** The entry's completed OUTPUTS: every `quantity` / `area_done` row in a
 *  NON-time unit, ONE per unit — the latest row for that unit wins, so a
 *  figure sent twice (a header quantity and a module field carrying the
 *  same 40 m²) is counted once, while 40 m² and 12 m are both kept
 *  (re-audit F9). A time unit is work time, handled elsewhere. */
function outputsOf(
  metrics: readonly WorkTimeMetricRow[],
): readonly { unit: string; value: number }[] {
  const rows = metrics
    .filter(
      (m) =>
        (m.metric_slug === "quantity" || m.metric_slug === "area_done") &&
        typeof m.value_numeric === "number" &&
        Number.isFinite(m.value_numeric) &&
        m.value_numeric > 0 &&
        typeof m.unit_slug === "string" &&
        m.unit_slug.trim() !== "" &&
        !isWorkTimeUnit(m.unit_slug),
    )
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  const byUnit = new Map<string, number>();
  for (const row of rows) {
    const unit = row.unit_slug!.trim();
    if (!byUnit.has(unit)) byUnit.set(unit, row.value_numeric as number);
  }
  return [...byUnit.entries()]
    .map(([unit, value]) => ({ unit, value }))
    .sort((a, b) => a.unit.localeCompare(b.unit));
}

function hasDocumentSource(metrics: readonly WorkTimeMetricRow[]): boolean {
  return metrics.some(
    (m) =>
      m.metric_slug === SOURCE_DOCUMENT_METRIC_SLUG &&
      typeof m.value_text === "string" &&
      m.value_text.trim() !== "",
  );
}

function trendOf(recent: number, prior: number): WorkTrend {
  if (recent <= 0 && prior <= 0) return "none";
  if (prior <= 0) return "new";
  if (recent <= 0) return "down";
  const ratio = recent / prior;
  if (ratio >= 1.15) return "up";
  if (ratio <= 0.85) return "down";
  return "flat";
}

/**
 * Derive everything the person's recorded work supports. Deterministic:
 * same rows in → same figures out, independent of input order.
 */
export function deriveWorkIntelligence(
  input: WorkIntelligenceInput,
): WorkIntelligence {
  // Declared rows carry the tier and the slug; a skill that appears only
  // through a link (slug unknown here) is skipped rather than invented.
  // ONE SKILL, ONE ROW (re-audit F11): rows are collapsed by SLUG — the
  // canonical skill identity — so two rows for one slug (whatever their
  // ids) are one skill with its strongest REAL tier, and every id that
  // carried the slug is an alias of the one canonical id (the smallest,
  // so the result is independent of input order).
  const canonicalIdBySlug = new Map<string, string>();
  const canonicalIdByAlias = new Map<string, string>();
  const tierBySlug = new Map<string, EvidenceTier>();
  for (const s of [...input.skills].sort((a, b) => a.skillId.localeCompare(b.skillId))) {
    const slug = (s.slug ?? "").trim();
    if (!slug || !s.skillId) continue;
    const tier = standingEvidenceTier({ verified: s.verified, source: s.source, confirmation: s.confirmation });
    const canonical = canonicalIdBySlug.get(slug) ?? s.skillId;
    canonicalIdBySlug.set(slug, canonical);
    canonicalIdByAlias.set(s.skillId, canonical);
    const existing = tierBySlug.get(slug);
    // Several rows for one skill: the strongest REAL tier wins, never an
    // averaged one.
    if (!existing || EVIDENCE_TIER_RANK[tier] > EVIDENCE_TIER_RANK[existing]) {
      tierBySlug.set(slug, tier);
    }
  }
  const rowsById = new Map<string, { slug: string; tier: EvidenceTier }>();
  for (const [slug, id] of canonicalIdBySlug) rowsById.set(id, { slug, tier: tierBySlug.get(slug)! });
  const idBySlug = new Map<string, string>();
  for (const [id, row] of rowsById) idBySlug.set(row.slug, id);
  // A link to an alias id is a link to the one skill; an id no declared
  // row carries stays as it is (a link is evidence even before the slug
  // is known here — it is skipped in the skill list, never invented).
  const canonicalLinkIds = (ids: readonly string[]): string[] => [
    ...new Set(ids.map((id) => canonicalIdByAlias.get(id) ?? id)),
  ];

  const derived: DerivedEntry[] = input.entries.map((raw) => {
    const linkedSkillIds = canonicalLinkIds(raw.linkedSkillIds);
    const linkProvenance = raw.linkProvenance
      ? new Map(
          [...raw.linkProvenance].map(([id, p]) => [canonicalIdByAlias.get(id) ?? id, p] as const),
        )
      : raw.linkProvenance;
    const entry: WorkIntelligenceEntry = { ...raw, linkedSkillIds, linkProvenance };
    const time = deriveEntryWorkTime({
      entryId: entry.entryId,
      createdAt: entry.createdAt,
      originalText: entry.originalText ?? null,
      metrics: entry.metrics,
    });
    const basis = skillBasis(entry, time);
    return { entry, time, basis, attribution: attributeEntry(entry, time, basis, idBySlug) };
  });

  // ── periods ───────────────────────────────────────────────────────────
  // The five tabs, plus the caller's explicit window when it passed one.
  const focusRange = normalizeWorkRange(input.focusRange);
  const periodKeys: readonly WorkPeriodScope[] = focusRange
    ? [...WORK_PERIOD_KEYS, "range"]
    : WORK_PERIOD_KEYS;
  const periods: WorkPeriodTotals[] = periodKeys.map((key) => {
    const bounds = workPeriodBounds(key, input.todayIso, focusRange, input.horizonIso);
    let hours = 0;
    let dayUnits = 0;
    let confirmedHours = 0;
    let confirmedDayUnits = 0;
    let entries = 0;
    let entriesWithoutDuration = 0;
    let entriesDayInferred = 0;
    const days = new Set<string>();
    for (const d of derived) {
      if (!inPeriod(d.time.day, bounds)) continue;
      entries += 1;
      if (d.time.dayBasis === "created") entriesDayInferred += 1;
      if (!statesDuration(d.time)) {
        entriesWithoutDuration += 1;
        continue;
      }
      hours += d.time.totalHours;
      dayUnits += d.time.totalDayUnits;
      if (d.entry.reviewResult === "approved") {
        confirmedHours += d.time.totalHours;
        confirmedDayUnits += d.time.totalDayUnits;
      }
      if (d.time.totalHours > 0 || d.time.totalDayUnits > 0) days.add(d.time.day);
    }
    return {
      key,
      startIso: bounds.startIso,
      endIso: bounds.endIso,
      hours: round2(hours),
      dayUnits: round2(dayUnits),
      confirmedHours: round2(confirmedHours),
      confirmedDayUnits: round2(confirmedDayUnits),
      entries,
      entriesWithoutDuration,
      entriesDayInferred,
      daysWorked: days.size,
    };
  });

  // Everything from here on describes the FOCUS period only — the same
  // inclusive bounds the matching `periods` row states: the explicit
  // window when one was passed, else the tab.
  const focus: WorkPeriodKey = input.focus ?? "all";
  const scope: WorkPeriodScope = focusRange ? "range" : focus;
  const focusBounds = workPeriodBounds(scope, input.todayIso, focusRange, input.horizonIso);
  const scoped = derived.filter((d) => inPeriod(d.time.day, focusBounds));

  // ── skills ────────────────────────────────────────────────────────────
  type SkillAcc = {
    attributed: number;
    confirmed: number;
    shared: number;
    entries: Set<string>;
    days: Set<string>;
    contexts: Set<string>;
    samples: { sample: SkillWorkSample; sortDay: string }[];
    first: string | null;
    firstStated: string | null;
    unstated: number;
    untimed: number;
    last: string | null;
    recent: number;
    prior: number;
    prov: { recognized: number; manual: number; confirmed: number; unrecorded: number };
  };
  const skillAcc = new Map<string, SkillAcc>();
  // the same two 30-day windows an activity's trend compares
  const recentStart = isoDayMinus(focusBounds.endIso, 29);
  const priorStart = isoDayMinus(focusBounds.endIso, 59);
  const accFor = (skillId: string): SkillAcc => {
    let a = skillAcc.get(skillId);
    if (!a) {
      a = {
        attributed: 0,
        confirmed: 0,
        shared: 0,
        entries: new Set(),
        days: new Set(),
        contexts: new Set(),
        samples: [],
        first: null,
        firstStated: null,
        unstated: 0,
        untimed: 0,
        last: null,
        recent: 0,
        prior: 0,
        prov: { recognized: 0, manual: 0, confirmed: 0, unrecorded: 0 },
      };
      skillAcc.set(skillId, a);
    }
    return a;
  };

  let sharedHours = 0;
  let sharedEntries = 0;
  let multiActivityHours = 0;
  let multiActivityEntries = 0;
  let unattributedHours = 0;
  let unattributedEntries = 0;

  for (const d of scoped) {
    const ids = [...new Set(d.entry.linkedSkillIds)];
    const text = input.includeSkillSamples ? d.entry.originalText?.trim() : null;
    const sampleText = text ? skillSampleText(text) : null;
    for (const id of ids) {
      const a = accFor(id);
      if (!a.entries.has(d.entry.entryId)) {
        // The entry's OWN stated day, kept apart from its accounting day.
        if (d.time.dayBasis === "stated" && isValidIsoDate(d.time.day)) {
          if (a.firstStated === null || d.time.day < a.firstStated) a.firstStated = d.time.day;
        } else {
          a.unstated += 1;
        }
        if (!statesDuration(d.time)) a.untimed += 1;
      }
      a.entries.add(d.entry.entryId);
      if (sampleText && d.entry.entryId && !a.samples.some(({ sample }) => sample.entryId === d.entry.entryId)) {
        a.samples.push({
          sortDay: d.time.day,
          sample: {
            entryId: d.entry.entryId,
            ...sampleText,
            date: d.time.dayBasis === "stated" && DAY_RX.test(d.time.day) ? d.time.day : null,
            attributedHours: round2(d.attribution.bySkill.get(id) ?? 0),
            engagementContextId: d.entry.engagementContextId,
          },
        });
        a.samples.sort((left, right) =>
          right.sortDay.localeCompare(left.sortDay) || left.sample.entryId.localeCompare(right.sample.entryId),
        );
        a.samples.length = Math.min(a.samples.length, SKILL_SAMPLE_LIMIT);
      }
      // a personal entry names no context — it is not a context of its own
      if (d.entry.engagementContextId) a.contexts.add(d.entry.engagementContextId);
      if (DAY_RX.test(d.time.day)) {
        a.days.add(d.time.day);
        if (a.first === null || d.time.day < a.first) a.first = d.time.day;
        if (a.last === null || d.time.day > a.last) a.last = d.time.day;
        // use = the linked entry's own hours; a direction, never a total
        if (d.time.day >= recentStart) a.recent += d.time.totalHours;
        else if (d.time.day >= priorStart) a.prior += d.time.totalHours;
      }
      const p = d.entry.linkProvenance?.get(id) ?? null;
      if (p === "recognized") a.prov.recognized += 1;
      else if (p === "manual") a.prov.manual += 1;
      else if (p === "confirmed") a.prov.confirmed += 1;
      else a.prov.unrecorded += 1;
    }
    if (d.time.totalHours <= 0) continue;
    // Hours a single linked skill can claim — the whole entry (single
    // skill, one kind of work) or the fragments its link was recognised on.
    for (const [id, hours] of d.attribution.bySkill) {
      const a = accFor(id);
      a.attributed += hours;
      if (d.entry.reviewResult === "approved") a.confirmed += hours;
    }
    // The rest stays involvement, named by why it could not be attributed.
    const remainder = d.attribution.remainderHours;
    if (remainder <= 0) continue;
    if (d.basis === "shared") {
      sharedHours += remainder;
      sharedEntries += 1;
      for (const id of ids) accFor(id).shared += remainder;
    } else if (d.basis === "multi_activity") {
      multiActivityHours += remainder;
      multiActivityEntries += 1;
      accFor(ids[0]!).shared += remainder;
    } else if (d.basis === "none") {
      unattributedHours += remainder;
      unattributedEntries += 1;
    }
  }

  const attributedHours = round2(
    [...skillAcc.values()].reduce((sum, a) => sum + a.attributed, 0),
  );

  const recordedHours = periods.find((p) => p.key === scope)?.hours ?? 0;
  const skills: SkillWorkTime[] = [...rowsById.entries()].map(([skillId, row]) => {
    const a = skillAcc.get(skillId);
    const attributed = round2(a?.attributed ?? 0);
    return {
      skillId,
      slug: row.slug,
      tier: row.tier,
      attributedHours: attributed,
      confirmedHours: round2(a?.confirmed ?? 0),
      sharedHours: round2(a?.shared ?? 0),
      entries: a?.entries.size ?? 0,
      entriesWithoutDuration: a?.untimed ?? 0,
      days: a?.days.size ?? 0,
      contexts: a?.contexts.size ?? 0,
      contextIds: [...(a?.contexts ?? [])].sort(),
      ...(input.includeSkillSamples ? { samples: a?.samples.map(({ sample }) => sample) ?? [] } : {}),
      firstWorkedDay: a?.first ?? null,
      firstStatedWorkedDay: a?.firstStated ?? null,
      unstatedEntries: a?.unstated ?? 0,
      lastWorkedDay: a?.last ?? null,
      share: attributedHours > 0 ? round2(attributed / attributedHours) : 0,
      recordedShare: shareOfRecordedHours(attributed, recordedHours),
      trend: trendOf(a?.recent ?? 0, a?.prior ?? 0),
      provenance: a?.prov ?? { recognized: 0, manual: 0, confirmed: 0, unrecorded: 0 },
    };
  });
  skills.sort(
    (x, y) =>
      y.attributedHours - x.attributedHours ||
      y.sharedHours - x.sharedHours ||
      y.entries - x.entries ||
      x.slug.localeCompare(y.slug),
  );

  // ── activities (direct evidence relation: same fragment, or the entry's
  //    own direction for an entry-level duration) ────────────────────────
  type ActAcc = {
    hours: number;
    confirmed: number;
    projects: Set<string>;
    entries: Set<string>;
    contexts: Set<string>;
    last: string | null;
    recent: number;
    prior: number;
  };
  const actAcc = new Map<string, ActAcc>();
  let activityHours = 0;
  let unlabelledHours = 0;
  let unlabelledEntries = 0;
  for (const d of scoped) {
    const direction = directionOf(d.entry.metrics);
    let entryUnlabelled = false;
    for (const line of d.time.lines) {
      if (line.hours <= 0) continue;
      const key = activityKeyForLine(line, direction);
      if (!key) {
        // A timed part with no kind of work: counted in the denominator,
        // named as unlabelled — never dropped from the reading.
        unlabelledHours += line.hours;
        entryUnlabelled = true;
        continue;
      }
      activityHours += line.hours;
      let a = actAcc.get(key);
      if (!a) {
        a = { hours: 0, confirmed: 0, projects: new Set(), entries: new Set(), contexts: new Set(), last: null, recent: 0, prior: 0 };
        actAcc.set(key, a);
      }
      a.hours += line.hours;
      if (d.entry.reviewResult === "approved") a.confirmed += line.hours;
      if (d.entry.projectId) a.projects.add(d.entry.projectId);
      a.entries.add(d.entry.entryId);
      a.contexts.add(d.entry.engagementContextId ?? "");
      if (DAY_RX.test(line.day)) {
        if (a.last === null || line.day > a.last) a.last = line.day;
        if (line.day >= recentStart) a.recent += line.hours;
        else if (line.day >= priorStart) a.prior += line.hours;
      }
    }
    if (entryUnlabelled) unlabelledEntries += 1;
  }
  // The activity share's base is EVERY recorded hour of the focus period —
  // the same figure the period tile shows — not only the labelled ones.
  const focusHours = periods.find((p) => p.key === focus)?.hours ?? 0;
  const activities: ActivityWorkTime[] = [...actAcc.entries()]
    .map(([key, a]) => ({
      key,
      hours: round2(a.hours),
      confirmedHours: round2(a.confirmed),
      projectIds: [...a.projects].sort(),
      entryIds: [...a.entries].sort(),
      share: focusHours > 0 ? round2(a.hours / focusHours) : 0,
      entries: a.entries.size,
      contexts: a.contexts.size,
      lastWorkedDay: a.last,
      trend: trendOf(a.recent, a.prior),
    }))
    .sort((x, y) => y.hours - x.hours || x.key.localeCompare(y.key));

  // ── contexts ──────────────────────────────────────────────────────────
  const ctxAcc = new Map<
    string | null,
    { hours: number; confirmed: number; entries: number; first: string | null; last: string | null }
  >();
  for (const d of scoped) {
    const key = d.entry.engagementContextId ?? null;
    let a = ctxAcc.get(key);
    if (!a) {
      a = { hours: 0, confirmed: 0, entries: 0, first: null, last: null };
      ctxAcc.set(key, a);
    }
    if (d.time.dayBasis === "stated" && isValidIsoDate(d.time.day)) {
      if (a.first === null || d.time.day < a.first) a.first = d.time.day;
      if (a.last === null || d.time.day > a.last) a.last = d.time.day;
    }
    a.entries += 1;
    a.hours += d.time.totalHours;
    if (d.entry.reviewResult === "approved") a.confirmed += d.time.totalHours;
  }
  const contexts: ContextWorkTime[] = [...ctxAcc.entries()]
    .map(([engagementContextId, a]) => ({
      engagementContextId,
      hours: round2(a.hours),
      confirmedHours: round2(a.confirmed),
      entries: a.entries,
      firstWorkedDay: a.first,
      lastWorkedDay: a.last,
    }))
    .sort(
      (x, y) =>
        y.hours - x.hours ||
        y.entries - x.entries ||
        String(x.engagementContextId ?? "").localeCompare(String(y.engagementContextId ?? "")),
    );

  // ── all-time journal lines per (context, project) — NOT focus-scoped ──
  // The same once-per-entry rule as the `all` period row: an entry's hours
  // land on exactly one line, keyed by where it was written. The professional
  // experience reading joins these to organizations and projects.
  const allTimeAcc = new Map<
    string,
    {
      ctx: string | null;
      project: string | null;
      hours: number;
      confirmed: number;
      entries: number;
      days: Map<
        string,
        { hours: number; confirmed: number; statedConfirmed: number; spans: { start: string; end: string }[]; untimed: boolean }
      >;
      entryDays: Map<
        string,
        { entries: number; hasStatedWorkDay: boolean; statedEntries: number; approvedEntries: number; approvedStatedEntries: number }
      >;
      unplaced: number;
      unplacedApproved: number;
    }
  >();
  const clockOf = (metrics: WorkIntelligenceEntry["metrics"], slug: string): string | null => {
    const v = metrics.find((m) => m.metric_slug === slug)?.value_text ?? null;
    return typeof v === "string" && /^\d{2}:\d{2}$/.test(v.trim()) ? v.trim() : null;
  };
  // The same horizon as the `all` period row: a day that has not come yet is
  // not history.
  const historyEnd = workPeriodBounds("all", input.todayIso, null, input.horizonIso).endIso;
  const history = derived.filter((d) => !isValidIsoDate(d.time.day) || d.time.day <= historyEnd);
  for (const d of history) {
    const ctx = d.entry.engagementContextId ?? null;
    const project = d.entry.projectId ?? null;
    const key = `${ctx ?? ""}|${project ?? ""}`;
    let a = allTimeAcc.get(key);
    if (!a) {
      a = {
        ctx,
        project,
        hours: 0,
        confirmed: 0,
        entries: 0,
        days: new Map(),
        entryDays: new Map(),
        unplaced: 0,
        unplacedApproved: 0,
      };
      allTimeAcc.set(key, a);
    }
    a.entries += 1;
    a.hours += d.time.totalHours;
    // An untimed entry counts on the day the person STATED; the day it was
    // merely typed in says nothing about when the work was.
    const approved = d.entry.reviewResult === "approved";
    const statedDay = d.time.dayBasis === "stated" && isValidIsoDate(d.time.day);
    if (DAY_RX.test(d.time.day) && (d.time.totalHours > 0 || statedDay)) {
      const bucket = a.entryDays.get(d.time.day) ?? {
        entries: 0,
        hasStatedWorkDay: false,
        statedEntries: 0,
        approvedEntries: 0,
        approvedStatedEntries: 0,
      };
      bucket.entries += 1;
      bucket.hasStatedWorkDay ||= statedDay;
      if (statedDay) bucket.statedEntries += 1;
      if (approved) bucket.approvedEntries += 1;
      if (approved && statedDay) bucket.approvedStatedEntries += 1;
      a.entryDays.set(d.time.day, bucket);
    } else {
      // Neither a duration nor a stated day: recorded work on no accounting day.
      a.unplaced += 1;
      if (approved) a.unplacedApproved += 1;
    }
    if (approved) a.confirmed += d.time.totalHours;
    if (d.time.totalHours > 0) {
      const day = a.days.get(d.time.day) ?? { hours: 0, confirmed: 0, statedConfirmed: 0, spans: [], untimed: false };
      day.hours += d.time.totalHours;
      if (approved) day.confirmed += d.time.totalHours;
      if (approved && statedDay) day.statedConfirmed += d.time.totalHours;
      const start = clockOf(d.entry.metrics, "work_start");
      const end = clockOf(d.entry.metrics, "work_end");
      if (start && end) day.spans.push({ start, end });
      else day.untimed = true;
      a.days.set(d.time.day, day);
    }
  }
  const journalAllTime: JournalAllTimeLine[] = [...allTimeAcc.values()]
    .map((a) => {
      const hoursByDay = [...a.days.entries()]
        .sort(([x], [y]) => x.localeCompare(y))
        .map(([day, v]) => ({
          day,
          hours: round2(v.hours),
          confirmedHours: round2(v.confirmed),
          statedConfirmedHours: round2(v.statedConfirmed),
          ...(!v.untimed && v.spans.length > 0 ? { clockSpans: v.spans } : {}),
        }));
      const entryDays = [...a.entryDays.entries()]
        .sort(([x], [y]) => x.localeCompare(y))
        .map(([day, totals]) => ({ day, ...totals }));
      const span = entryDays.filter((d) => d.hasStatedWorkDay);
      return {
        engagementContextId: a.ctx,
        projectId: a.project,
        hours: round2(a.hours),
        confirmedHours: round2(a.confirmed),
        entries: a.entries,
        hoursByDay,
        entryDays,
        unplacedEntries: a.unplaced,
        unplacedApprovedEntries: a.unplacedApproved,
        firstWorkedDay: span[0]?.day ?? null,
        lastWorkedDay: span[span.length - 1]?.day ?? null,
      };
    })
    .sort(
      (x, y) =>
        y.hours - x.hours ||
        y.entries - x.entries ||
        `${x.engagementContextId ?? ""}|${x.projectId ?? ""}`.localeCompare(
          `${y.engagementContextId ?? ""}|${y.projectId ?? ""}`,
        ),
    );
  // Only an entry that is itself in the history may stand for an organization's
  // record of the same work.
  const entryIds = history.map((d) => d.entry.entryId).sort();
  const journalEntryDays: JournalEntryDay[] = history
    .map((d) => {
      const start = clockOf(d.entry.metrics, "work_start");
      const end = clockOf(d.entry.metrics, "work_end");
      return {
        entryId: d.entry.entryId,
        day: d.time.day,
        hours: d.time.totalHours,
        engagementContextId: d.entry.engagementContextId ?? null,
        projectId: d.entry.projectId ?? null,
        ...(start && end ? { clock: { start, end } } : {}),
      };
    })
    .sort((x, y) => x.entryId.localeCompare(y.entryId));

  // ── months (always all-time — the evolution axis) ─────────────────────
  const monthAcc = new Map<string, { hours: number; confirmed: number; entries: number }>();
  for (const d of derived) {
    if (!DAY_RX.test(d.time.day)) continue;
    const month = d.time.day.slice(0, 7);
    let a = monthAcc.get(month);
    if (!a) {
      a = { hours: 0, confirmed: 0, entries: 0 };
      monthAcc.set(month, a);
    }
    a.entries += 1;
    a.hours += d.time.totalHours;
    if (d.entry.reviewResult === "approved") a.confirmed += d.time.totalHours;
  }
  const months: MonthWorkTime[] = [...monthAcc.entries()]
    .map(([month, a]) => ({
      month,
      hours: round2(a.hours),
      confirmedHours: round2(a.confirmed),
      entries: a.entries,
    }))
    .sort((x, y) => x.month.localeCompare(y.month));

  // ── outputs (completed quantities in their recorded unit, per unit ×
  //    kind of work — re-audit F9) ─────────────────────────────────────
  const outAcc = new Map<
    string,
    { unit: string; activity: string | null; value: number; entries: number }
  >();
  for (const d of scoped) {
    const activity = directionOf(d.entry.metrics);
    for (const o of outputsOf(d.entry.metrics)) {
      const key = `${o.unit}|${activity ?? ""}`;
      const a = outAcc.get(key) ?? { unit: o.unit, activity, value: 0, entries: 0 };
      a.value += o.value;
      a.entries += 1;
      outAcc.set(key, a);
    }
  }
  const outputs: OutputTotal[] = [...outAcc.values()]
    .map((a) => ({ unit: a.unit, activity: a.activity, value: round2(a.value), entries: a.entries }))
    .sort(
      (x, y) =>
        y.entries - x.entries ||
        x.unit.localeCompare(y.unit) ||
        String(x.activity ?? "").localeCompare(String(y.activity ?? "")),
    );

  // ── evidence strength ─────────────────────────────────────────────────
  const evidence = { entries: 0, confirmed: 0, withPhotos: 0, fromDocument: 0, selfOnly: 0 };
  for (const d of scoped) {
    evidence.entries += 1;
    const confirmed = d.entry.reviewResult === "approved";
    const photos = (d.entry.photoCount ?? 0) > 0;
    const doc = hasDocumentSource(d.entry.metrics);
    if (confirmed) evidence.confirmed += 1;
    if (photos) evidence.withPhotos += 1;
    if (doc) evidence.fromDocument += 1;
    if (!confirmed && !photos && !doc) evidence.selfOnly += 1;
  }

  // ── provenance of the hours themselves ────────────────────────────────
  const provenance = { workerInput: 0, aiExtracted: 0, managerCorrected: 0, unknown: 0 };
  for (const d of scoped) {
    for (const line of d.time.lines) {
      if (line.hours <= 0) continue;
      if (line.metricSource === "worker_input") provenance.workerInput += line.hours;
      else if (line.metricSource === "ai_extracted") provenance.aiExtracted += line.hours;
      else if (line.metricSource === "manager_corrected") provenance.managerCorrected += line.hours;
      else provenance.unknown += line.hours;
    }
  }

  // ── the organization's hour records — a ledger beside, never inside ──
  // Derived after every journal figure is final: nothing above can see it.
  const orgRows = input.organizationRecords ?? null;
  const organizationRecords: readonly OrganizationRecordTotals[] | null =
    orgRows === null
      ? null
      : periodKeys.map((key) => {
          const bounds = workPeriodBounds(key, input.todayIso, focusRange, input.horizonIso);
          // An entry dated after the period cannot stand for a record inside it.
          const liveEntryIds = new Set(
            derived.filter((d) => !isValidIsoDate(d.time.day) || d.time.day <= bounds.endIso).map((d) => d.entry.entryId),
          );
          let hours = 0;
          let rows = 0;
          let importedHours = 0;
          let approvedHours = 0;
          let linkedHours = 0;
          let rejectedHours = 0;
          const days = new Set<string>();
          const orgs = new Set<string>();
          for (const r of orgRows) {
            if (!Number.isFinite(r.hours) || r.hours <= 0) continue;
            if (!inPeriod(r.workDate, bounds)) continue;
            if (r.status === "rejected") {
              rejectedHours += r.hours;
              continue;
            }
            rows += 1;
            hours += r.hours;
            days.add(r.workDate);
            orgs.add(r.organizationId);
            if (r.source === "import") importedHours += r.hours;
            if (r.status === "approved") approvedHours += r.hours;
            if (r.journalEntryId && liveEntryIds.has(r.journalEntryId)) linkedHours += r.hours;
          }
          return {
            key,
            startIso: bounds.startIso,
            endIso: bounds.endIso,
            hours: round2(hours),
            rows,
            daysWorked: days.size,
            importedHours: round2(importedHours),
            approvedHours: round2(approvedHours),
            linkedHours: round2(linkedHours),
            rejectedHours: round2(rejectedHours),
            organizations: orgs.size,
          };
        });

  // Period records ride beside the day ledger, untouched by any sum above:
  // a plausible figure over a well-formed span, newest span first. UNKNOWN
  // follows the day ledger — one ledger, one answer to "could it be read".
  const organizationPeriodRecords: readonly WorkIntelligenceOrganizationPeriodRecord[] | null =
    orgRows === null
      ? null
      : (input.organizationPeriodRecords ?? [])
          .filter(
            (p) =>
              Number.isFinite(p.hours) &&
              p.hours > 0 &&
              DAY_RX.test(p.periodStart) &&
              DAY_RX.test(p.periodEnd) &&
              p.periodStart <= p.periodEnd,
          )
          .slice()
          .sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : a.periodEnd > b.periodEnd ? -1 : 0));

  // ── plausibility checks (warn, never corrupt) ─────────────────────────
  // The same records per day, for the DAY check only: an imported
  // timesheet on top of a live journal record is then arithmetic. ONE
  // helper builds the map here and in the intake's saved-record check.
  const organizationHoursByDay = organizationHoursPerDay(orgRows, focusBounds);
  const checks = deriveWorkTimeChecks(
    scoped.map((d) => ({ time: d.time, metrics: d.entry.metrics })),
    { organizationHoursByDay },
  );

  const coverage: WorkIntelligenceCoverage = {
    entriesRead: input.coverage?.entriesRead ?? input.entries.length,
    truncated: input.coverage?.truncated ?? false,
    linksTruncated: input.coverage?.linksTruncated ?? false,
  };

  const all = periods.find((p) => p.key === "all")!;
  return {
    focus,
    focusRange,
    scope,
    coverage,
    periods,
    organizationRecords,
    organizationPeriodRecords,
    organizationPendingRecords: orgRows === null ? null : [...(input.organizationPendingRecords ?? [])],
    organizationContextRecords:
      orgRows === null
        ? null
        : orgRows.filter((r) => r.context !== undefined && r.status !== "rejected" && Number.isFinite(r.hours) && r.hours > 0),
    organizationDayRecords:
      orgRows === null
        ? null
        : orgRows.filter((r) => r.status !== "rejected" && Number.isFinite(r.hours) && r.hours > 0),
    skills,
    activities,
    contexts,
    journalAllTime,
    entryIds,
    journalEntryDays,
    historyEndIso: historyEnd,
    months,
    outputs,
    evidence,
    sharedHours: round2(sharedHours),
    sharedEntries,
    multiActivityHours: round2(multiActivityHours),
    multiActivityEntries,
    unattributedHours: round2(unattributedHours),
    unattributedEntries,
    attributedHours,
    activityHours: round2(activityHours),
    unlabelledHours: round2(unlabelledHours),
    unlabelledEntries,
    provenance: {
      workerInput: round2(provenance.workerInput),
      aiExtracted: round2(provenance.aiExtracted),
      managerCorrected: round2(provenance.managerCorrected),
      unknown: round2(provenance.unknown),
    },
    checks,
    totalHours: all.hours,
    totalEntries: all.entries,
  };
}

/**
 * Evidence-backed adjacency input: the slugs whose OWN recorded work backs
 * them (attributed or shared hours, or at least one linked entry). Declared-
 * only skills are excluded on purpose — a growth reading built on what the
 * person merely said would be the CV-builder collapse, not intelligence.
 */
export function evidencedSkillSlugs(wi: WorkIntelligence): string[] {
  return wi.skills
    .filter((s) => s.attributedHours > 0 || s.sharedHours > 0 || s.entries > 0)
    .map((s) => s.slug);
}

/** Hours per skill slug for consumers that key on slugs (Living CV chips).
 *  Attributed hours only — shared hours are not a per-skill figure. */
export function attributedHoursBySlug(wi: WorkIntelligence): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of wi.skills) if (s.attributedHours > 0) out.set(s.slug, s.attributedHours);
  return out;
}

/** CONFIRMED hours per skill slug — of `attributedHoursBySlug`, the part a
 *  manager/client approved (re-audit F12). Travels with the attributed
 *  figure so a chip can say which of its hours are confirmed and which are
 *  the person's own record; a slug with attributed hours and no confirmed
 *  ones is present at 0 (ZERO, not UNKNOWN). */
export function confirmedHoursBySlug(wi: WorkIntelligence): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of wi.skills) if (s.attributedHours > 0) out.set(s.slug, s.confirmedHours);
  return out;
}

/** Involvement per skill slug — entries / days / contexts a skill took part
 *  in, for the Living CV's evidence-backed history line. */
export function involvementBySlug(
  wi: WorkIntelligence,
): Map<string, { entries: number; days: number; contexts: number; lastWorkedDay: string | null }> {
  const out = new Map<string, { entries: number; days: number; contexts: number; lastWorkedDay: string | null }>();
  for (const s of wi.skills) {
    if (s.entries > 0) {
      out.set(s.slug, {
        entries: s.entries,
        days: s.days,
        contexts: s.contexts,
        lastWorkedDay: s.lastWorkedDay,
      });
    }
  }
  return out;
}
