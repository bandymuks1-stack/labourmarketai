import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  isEmployerContextFailure,
  requireEmployerCompany,
} from "@/lib/company/employer-company-context";
import { createClient } from "@/lib/supabase/server";
import { countedOnce } from "@/lib/journal/counted-once";
import {
  JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
  JOURNAL_ENTRY_METRICS_EMBED,
  type JournalConfirmationRow,
  type JournalMetricRow,
} from "@/lib/journal/journal-list-core";
import { deriveIndependentReviewResult } from "@/lib/journal/review-status";
import {
  deriveWorkIntelligence,
  type WorkIntelligenceEntry,
} from "@/lib/journal/work-intelligence";
import { resolveWorkDay } from "@/lib/journal/work-time";
import {
  WORKER_NAME_FIELDS,
  NO_READABLE_NAME,
  resolveWorkerName,
} from "@/lib/journal/worker-name";
import { getAllocationsForRange } from "@/lib/work-hours/allocations";
import { ALLOCATION_READ_LIMIT } from "@/lib/work-hours/allocations-model";
import { EVIDENCE_READ_CEILING, readAllPages } from "@/lib/organization-evidence/evidence-pagination";
import { viewerWorkToday } from "@/lib/time/viewer-day";

/**
 * Windowed journal report (V8 employer daily loop, GAP 4).
 *
 * The manager's "what was recorded last week?" answer — per-worker counts of
 * work-journal entries over a FIXED calendar window, with review state. The
 * pending-review RPC the inbox uses is deliberately NOT part of this path: it
 * answers "what waits on me NOW" (a queue), not "what happened in a window"
 * (history). Review state here is derived from `journal_entry_confirmations`
 * directly.
 *
 * ── SCOPE ──────────────────────────────────────────────────────────────────
 * The org resolves through `requireEmployerCompany()` — the ONE canonical
 * fail-closed resolver (W8 slice 1); no id is ever accepted from the caller.
 * Entries are the org's engagement contexts' entries; `journal_entries` RLS's
 * org-manager branch authorizes the read — nothing here widens or bypasses it.
 *
 * ── WORK TIME (issue #1689, owner §14 — the per-member roll-up) ────────────
 * With `workTime: true` the same read also embeds each entry's metric rows
 * and every member's figures are derived by THE work-intelligence model
 * (`deriveWorkIntelligence` over the one canonical work-time rule): hours
 * counted once per entry, confirmed hours from APPROVED confirmations only,
 * days worked, and the main kind of work the member's own metrics named.
 * No second timesheet universe — the person page (org view) and this table
 * read the same rows through the same model, so they can never disagree.
 * Skills are deliberately not read here: an organization's roll-up answers
 * "how much, on what, backed by what"; the per-member skill reading lives
 * on the person page. Without the option the figures are `null` — NOT
 * MEASURED, never zero (SEP-7).
 *
 * ── THE ORGANIZATION'S OWN LEDGER, BESIDE (2026-09-20) ────────────────────
 * The team tile reads each member's `work_hour_allocations` beside their
 * journal (`readOrganizationRecords`); this report read the journal only,
 * so /dashboard/reports and the team roll-up named different totals for
 * the same window. With `workTime` the SAME window is now read from the
 * organization's hour ledger through its own org-keyed reader
 * (`getAllocationsForRange`) and returned as `organizationLedger` — a
 * figure of its own with its own state, never added to `totals.work`.
 *
 * ── REVIEW STATE (fixed 2026-09-11) ───────────────────────────────────────
 * `confirmed` counts entries whose current review result is APPROVED
 * (`deriveReviewResult`, latest-wins); `returned` counts rejected / changes-
 * requested ones; `awaitingReview` counts the rest. Before this, ANY
 * confirmation row — a rejection included — counted as "confirmed", which
 * reached the reports hub tile as well.
 *
 * ── PRIVACY (minimum necessary, enforced by the query) ─────────────────────
 * This is an AGGREGATE report: counts, durations and timestamps only. The
 * entry text (`original_text`) and photos are never selected — not fetched-
 * and-hidden, never in the payload. The work-time rows it embeds are the
 * metric rows (durations, dates, activity labels), not the diary text.
 * Worker names resolve the same way the review report resolves them
 * (workers → profiles full_name / email local part). No absence table is
 * touched here at all.
 *
 * ── WINDOW SEMANTICS (W12 doctrine: dates are UTC calendar days) ───────────
 * today = one UTC calendar day; week = 7 calendar days inclusive ending
 * today; month = 30 calendar days inclusive ending today. Pure derivation in
 * `journalReportWindow` so the boundaries are unit-testable.
 *
 * ── THE WINDOW IS THE DAY THE WORK HAPPENED (re-audit 2026-09-11, F6) ──────
 * Hours are dated by the entry's own `work_date` (`resolveWorkDay`, the rule
 * every hour figure already follows), so the window must be too. Before,
 * this read bounded by `created_at` alone: last month's 40 h typed this
 * morning showed under "Today", and Monday's shift logged on Friday was in
 * the wrong week. The read is now the D-13 shape the planning read already
 * uses: (A) entries CREATED in the window and (B) entries whose stated
 * `work_date` falls in it — both RLS-scoped to the org's engagements —
 * merged by id and kept only when the resolved work day lies inside the
 * window (`inWorkWindow`). An entry with no stated work day stays where
 * `created_at` puts it, exactly as every other surface places it.
 *
 * ── ALL TIME, ONE PROJECT, ONE PERSON (owner order 2026-12-22) ────────────
 * `all` is what the organization history's journal figures and a project's
 * evidence figures count, so it is read as they read it: every live entry,
 * paged to the end, no work-day bound. `recordedOnProjectId` keeps the
 * entries recorded on one project (`journal_entries.project_id`, the evidence
 * figure's own key) and `workerId` one person's, each of whose entries is
 * then returned as a line of `records`: day, kind of work, time, decision.
 *
 * Read-only. No admin client, no outbound call.
 */

export type JournalWindowKey = "today" | "week" | "month" | "all";

export const JOURNAL_WINDOW_KEYS = ["today", "week", "month", "all"] as const;

/** Inclusive UTC calendar-day window. */
export interface JournalReportWindow {
  readonly key: JournalWindowKey;
  /** First UTC day of the window (YYYY-MM-DD, inclusive). All time has no
   *  first day: it carries `ALL_TIME_START_ISO` and shows no range. */
  readonly startIso: string;
  /** Last UTC day of the window (YYYY-MM-DD, inclusive) — today. */
  readonly endIso: string;
}

export const ALL_TIME_START_ISO = "0001-01-01";

const WINDOW_DAYS: Record<Exclude<JournalWindowKey, "all">, number> = {
  today: 1,
  week: 7,
  month: 30,
};

/** ISO date `days` calendar days before `todayIso` (UTC — never local time). */
function isoDayMinus(todayIso: string, days: number): string {
  const d = new Date(`${todayIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Pure window derivation: `key` over the UTC day `todayIso` (inclusive). */
export function journalReportWindow(
  key: JournalWindowKey,
  todayIso: string,
): JournalReportWindow {
  return {
    key,
    startIso: key === "all" ? ALL_TIME_START_ISO : isoDayMinus(todayIso, WINDOW_DAYS[key] - 1),
    endIso: todayIso,
  };
}

/**
 * `created_at` bounds for an inclusive day window: `gteIso` at the window's
 * first instant, `ltIso` at the first instant AFTER the window (exclusive) —
 * so a timestamp anywhere inside the last day still counts.
 */
export function windowCreatedAtBounds(window: JournalReportWindow): {
  readonly gteIso: string;
  readonly ltIso: string;
} {
  return {
    gteIso: `${window.startIso}T00:00:00.000Z`,
    ltIso: `${isoDayMinus(window.endIso, -1)}T00:00:00.000Z`,
  };
}

/**
 * Whether the row's WORK DAY — its stated `work_date`, else the UTC day it
 * was created — lies inside the window. Pure; the one rule that decides
 * membership after the two reads above are merged.
 */
export function inWorkWindow(
  row: Pick<JournalWindowEntryRow, "created_at" | "journal_entry_metrics">,
  window: JournalReportWindow,
): boolean {
  const day = resolveWorkDay(row.journal_entry_metrics ?? [], row.created_at);
  return day >= window.startIso && day <= window.endIso;
}

/** What the window's entries add up to in WORK TIME, from the one model.
 *  Every entry counted once; `days`-unit durations kept apart. */
export interface JournalWindowWorkTime {
  readonly hours: number;
  /** Hours on entries the organization APPROVED — self-reported = hours − this. */
  readonly confirmedHours: number;
  /** `days`-unit durations — never converted into hours. */
  readonly dayUnits: number;
  /** Distinct calendar days that carry at least one hour line. */
  readonly daysWorked: number;
  /** Entries in the window that record no usable duration at all. */
  readonly entriesWithoutDuration: number;
  /** The kind of work with the most hours (an activity label the member's
   *  own metrics carried — a profession slug or their own words), or null. */
  readonly mainActivity: {
    readonly key: string;
    readonly hours: number;
    /** Share of ALL the member's window hours — the unlabelled timed parts
     *  stay in the base (`unlabelledHours`), so "mainly X" is never chosen
     *  from a partial denominator (re-audit F2). */
    readonly share: number;
  } | null;
  /** Window hours whose duration line names no kind of work. */
  readonly unlabelledHours: number;
}

export interface JournalWindowWorkerRow {
  readonly workerId: string;
  readonly name: string;
  readonly entries: number;
  /** Entries with no review decision yet, in a context where review IS on. */
  readonly awaitingReview: number;
  /** Entries with no decision in a context where the organization has NOT
   *  switched review on - recorded, not "awaiting": nobody is expected to
   *  review them. */
  readonly reviewNotEnabled: number;
  /** Entries whose current review result is APPROVED. */
  readonly confirmed: number;
  /** Entries rejected or sent back for changes (reviewed, not confirmed). */
  readonly returned: number;
  readonly lastEntryAtIso: string;
  /** Work time over this member's window entries; `null` = not measured
   *  (the caller did not ask for work time), never "no hours". */
  readonly work: JournalWindowWorkTime | null;
}

export type JournalReviewState = "confirmed" | "awaiting" | "not_enabled" | "returned";

/** One entry behind a figure. Never its text: a line says when, what kind of
 *  work, how long and what was decided. */
export interface JournalWindowRecord {
  readonly id: string;
  /** The day the work was done. */
  readonly day: string;
  readonly work: JournalWindowWorkTime;
  readonly review: JournalReviewState;
}

/** The organization's own hour records over the same window — read beside
 *  the journal, shown beside it, added to nothing (owner §19). */
export type JournalWindowOrganizationLedger =
  | {
      readonly state: "measured";
      /** Hours on live rows the organization has not rejected. */
      readonly hours: number;
      readonly rows: number;
      /** Distinct people the rows name. */
      readonly workers: number;
      /** Hours on rows a timesheet rejected — visible, counted nowhere. */
      readonly rejectedHours: number;
      /** The read stopped at its ceiling — the figure rests on the first N. */
      readonly truncated: boolean;
    }
  /** The ledger is not installed in this database — no store, not "0 h". */
  | { readonly state: "none" }
  /** The ledger read failed — UNKNOWN, never zero. */
  | { readonly state: "unknown" };

export type JournalWindowReport =
  | {
      readonly applied: true;
      readonly window: JournalReportWindow;
      readonly workers: readonly JournalWindowWorkerRow[];
      readonly totals: {
        readonly entries: number;
        readonly awaitingReview: number;
        readonly reviewNotEnabled: number;
        readonly confirmed: number;
        readonly returned: number;
        readonly workers: number;
        /** Sum over members; `null` when work time was not measured. */
        readonly work: JournalWindowWorkTime | null;
      };
      /** The organization's own ledger for the window; `null` when work
       *  time was not measured (the count-sized tile), never "no hours". */
      readonly organizationLedger: JournalWindowOrganizationLedger | null;
      /** One person's entries, newest day first; absent unless one was asked for. */
      readonly records?: readonly JournalWindowRecord[];
      /** With `workerId`: who that is, also when nothing was recorded. `null` = the reader has no name for them. */
      readonly personName?: string | null;
    }
  | {
      readonly applied: false;
      readonly reason: "not-authed" | "no-org" | "error";
    };

/** Bounded reads — the report never streams unbounded rows. */
const CONTEXT_READ_LIMIT = 500;
const ENTRY_READ_LIMIT = 1000;
/** Ids per `.in()` of the all-time read — a URL-length bound, not a cap. */
const CONTEXT_CHUNK = 100;
/** The org ledger's own ceiling (`getAllocationsForRange`). */
const ORG_LEDGER_READ_LIMIT = ALLOCATION_READ_LIMIT;

/** Pure roll-up of the org ledger's window rows into its own figure. */
export function rollUpOrganizationLedger(
  read:
    | { readonly kind: "ok"; readonly rows: readonly { readonly workerId: string; readonly hours: number; readonly status: string }[] }
    | { readonly kind: "needs-migration" }
    | { readonly kind: "no-company" }
    | { readonly kind: "error" },
  readLimit: number,
): JournalWindowOrganizationLedger {
  if (read.kind === "needs-migration") return { state: "none" };
  if (read.kind !== "ok") return { state: "unknown" };
  let hours = 0;
  let rejectedHours = 0;
  let rows = 0;
  const workers = new Set<string>();
  for (const r of read.rows) {
    if (r.status === "rejected") {
      rejectedHours += r.hours;
      continue;
    }
    hours += r.hours;
    rows += 1;
    workers.add(r.workerId);
  }
  return {
    state: "measured",
    hours: Math.round(hours * 100) / 100,
    rows,
    workers: workers.size,
    rejectedHours: Math.round(rejectedHours * 100) / 100,
    truncated: read.rows.length >= readLimit,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** One window entry as the report reads it — ids, timestamps, the review
 *  rows and (with `workTime`) the metric rows. Never the entry text. */
export type JournalWindowEntryRow = {
  id: string;
  worker_id: string | null;
  created_at: string;
  /** The confirmed original this row corrects (0018) — the roll-up counts
   *  each correction chain once (`lib/journal/counted-once.ts`). */
  correction_of?: string | null;
  engagement_context_id: string | null;
  workers: {
    display_name: string | null;
    profiles: { full_name: string | null; email: string | null } | null;
  } | null;
  /** The subject (`subject:workers(profile_id)` alias) - independence
   *  ("not the subject's own decision") needs it. */
  subject?: { profile_id: string | null } | null;
  journal_entry_confirmations: JournalConfirmationRow[] | null;
  /** Present only when the read embedded the metric rows. */
  journal_entry_metrics?: JournalMetricRow[] | null;
};

/** One shared rule for every journal surface — see lib/journal/worker-name.ts
 *  for why the readable source is `workers.display_name` and not `profiles`. */
function workerName(row: JournalWindowEntryRow): string {
  return resolveWorkerName(row.workers);
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Work time of one member's window entries — THE work-intelligence model
 * over the rows this report already holds. Pure. Skill links are not part
 * of this read, so the model is asked only what it can answer without them:
 * periods (hours, confirmed hours, days, day units) and activities. Nothing
 * skill-shaped is derived from an empty link set.
 */
export function deriveWindowWorkTime(
  rows: readonly JournalWindowEntryRow[],
  todayIso: string,
  horizonIso?: string,
): JournalWindowWorkTime {
  const entries: WorkIntelligenceEntry[] = rows.map((r) => ({
    entryId: r.id,
    createdAt: r.created_at,
    metrics: r.journal_entry_metrics ?? [],
    engagementContextId: r.engagement_context_id ?? null,
    reviewResult: deriveIndependentReviewResult(
      r.journal_entry_confirmations,
      r.subject?.profile_id ?? null,
    ),
    linkedSkillIds: [],
  }));
  const wi = deriveWorkIntelligence({
    entries,
    skills: [],
    todayIso,
    horizonIso,
    focus: "all",
  });
  const all = wi.periods.find((p) => p.key === "all");
  const main = wi.activities[0] ?? null;
  return {
    hours: wi.totalHours,
    confirmedHours: all?.confirmedHours ?? 0,
    dayUnits: all?.dayUnits ?? 0,
    daysWorked: all?.daysWorked ?? 0,
    entriesWithoutDuration: all?.entriesWithoutDuration ?? 0,
    mainActivity: main ? { key: main.key, hours: main.hours, share: main.share } : null,
    unlabelledHours: wi.unlabelledHours,
  };
}

function sumWorkTime(
  parts: readonly JournalWindowWorkTime[],
): JournalWindowWorkTime {
  let hours = 0;
  let confirmedHours = 0;
  let dayUnits = 0;
  let daysWorked = 0;
  let entriesWithoutDuration = 0;
  let unlabelledHours = 0;
  for (const p of parts) {
    hours += p.hours;
    confirmedHours += p.confirmedHours;
    dayUnits += p.dayUnits;
    daysWorked += p.daysWorked;
    entriesWithoutDuration += p.entriesWithoutDuration;
    unlabelledHours += p.unlabelledHours;
  }
  // A sum across members has no single "main" kind of work — the total
  // never invents one. `daysWorked` here is member-days (a day two people
  // worked counts twice), which the table's basis line states.
  return {
    hours: round2(hours),
    confirmedHours: round2(confirmedHours),
    dayUnits: round2(dayUnits),
    daysWorked,
    entriesWithoutDuration,
    mainActivity: null,
    unlabelledHours: round2(unlabelledHours),
  };
}

/**
 * What was decided about one entry. ONE definition of "confirmed"
 * (review-status.ts): the subject's own approval is a decision, not a
 * confirmation. REVIEW OFF != AWAITING REVIEW, the same split the worker-facing
 * verification state makes (review_not_enabled vs verification_pending).
 */
function reviewStateOf(
  row: JournalWindowEntryRow,
  reviewOffContextIds: ReadonlySet<string> | undefined,
): JournalReviewState {
  const result = deriveIndependentReviewResult(row.journal_entry_confirmations, row.subject?.profile_id ?? null);
  if (result === "approved") return "confirmed";
  if (result !== "submitted") return "returned";
  return row.engagement_context_id && reviewOffContextIds?.has(row.engagement_context_id) ? "not_enabled" : "awaiting";
}

/** The rows a roll-up counts: each correction chain once, then the approved
 *  ones when only those were asked for. */
function countedRows(rows: readonly JournalWindowEntryRow[], confirmedOnly: boolean | undefined) {
  // A confirmed entry the member corrected is one day of work, not two: the
  // live correction replaces the original it points at (audit F1). Its
  // approval belongs to the withdrawn figure and is not carried over.
  // Narrowed after that, so a corrected original never comes back as confirmed.
  return countedOnce(rows).filter((row) => !confirmedOnly || reviewStateOf(row, undefined) === "confirmed");
}

/** Pure: the counted entries one by one, newest day first. */
export function journalWindowRecords(
  rows: readonly JournalWindowEntryRow[],
  opts: {
    readonly todayIso: string;
    readonly horizonIso?: string;
    readonly reviewOffContextIds?: ReadonlySet<string>;
    readonly confirmedOnly?: boolean;
  },
): readonly JournalWindowRecord[] {
  return countedRows(rows, opts.confirmedOnly)
    .map((row) => ({
      id: row.id,
      day: resolveWorkDay(row.journal_entry_metrics ?? [], row.created_at),
      work: deriveWindowWorkTime([row], opts.todayIso, opts.horizonIso),
      review: reviewStateOf(row, opts.reviewOffContextIds),
    }))
    .sort((a, b) => b.day.localeCompare(a.day) || a.id.localeCompare(b.id));
}

/**
 * Pure roll-up of the window's rows into per-member lines and totals — the
 * part of the report a test can pin without a database. The latest
 * `created_at` wins per member whatever order the rows arrive in.
 */
export function rollUpJournalWindow(
  rows: readonly JournalWindowEntryRow[],
  opts: {
    readonly workTime: boolean;
    readonly todayIso: string;
    readonly horizonIso?: string;
    /** Engagement contexts whose organization has review switched OFF. A
     *  decision-less entry there is "review not enabled", never "awaiting". */
    readonly reviewOffContextIds?: ReadonlySet<string>;
    /** Only the entries `confirmed` counts. */
    readonly confirmedOnly?: boolean;
  },
): {
  readonly workers: readonly JournalWindowWorkerRow[];
  readonly totals: Extract<JournalWindowReport, { applied: true }>["totals"];
} {
  type Bucket = {
    name: string;
    rows: JournalWindowEntryRow[];
    awaitingReview: number;
    reviewNotEnabled: number;
    confirmed: number;
    returned: number;
    lastEntryAtIso: string;
  };
  const byWorker = new Map<string, Bucket>();
  const counted = countedRows(rows, opts.confirmedOnly);
  for (const row of counted) {
    const key = row.worker_id ?? "—";
    const bucket = byWorker.get(key) ?? {
      name: workerName(row),
      rows: [],
      awaitingReview: 0,
      reviewNotEnabled: 0,
      confirmed: 0,
      returned: 0,
      lastEntryAtIso: row.created_at,
    };
    bucket.rows.push(row);
    const review = reviewStateOf(row, opts.reviewOffContextIds);
    if (review === "confirmed") bucket.confirmed += 1;
    else if (review === "awaiting") bucket.awaitingReview += 1;
    else if (review === "not_enabled") bucket.reviewNotEnabled += 1;
    else bucket.returned += 1;
    if (row.created_at > bucket.lastEntryAtIso) bucket.lastEntryAtIso = row.created_at;
    byWorker.set(key, bucket);
  }

  const workers: JournalWindowWorkerRow[] = [...byWorker.entries()]
    .map(([workerId, b]) => ({
      workerId,
      name: b.name,
      entries: b.rows.length,
      awaitingReview: b.awaitingReview,
      reviewNotEnabled: b.reviewNotEnabled,
      confirmed: b.confirmed,
      returned: b.returned,
      lastEntryAtIso: b.lastEntryAtIso,
      work: opts.workTime ? deriveWindowWorkTime(b.rows, opts.todayIso, opts.horizonIso) : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    workers,
    totals: {
      entries: counted.length,
      awaitingReview: workers.reduce((n, w) => n + w.awaitingReview, 0),
      reviewNotEnabled: workers.reduce((n, w) => n + w.reviewNotEnabled, 0),
      confirmed: workers.reduce((n, w) => n + w.confirmed, 0),
      returned: workers.reduce((n, w) => n + w.returned, 0),
      workers: workers.length,
      work: opts.workTime
        ? sumWorkTime(
            workers
              .map((w) => w.work)
              .filter((w): w is JournalWindowWorkTime => w !== null),
          )
        : null,
    },
  };
}

/**
 * The same report for some of its members (a project's assigned workers): the
 * lines already read, and totals summed from those lines alone. The
 * organization's hours ledger is not split per project, so it is left out.
 */
export function journalWindowOfWorkers(
  report: JournalWindowReport,
  workerIds: readonly string[],
): JournalWindowReport {
  if (!report.applied) return report;
  const ids = new Set(workerIds);
  const workers = report.workers.filter((w) => ids.has(w.workerId));
  const sum = (key: "entries" | "awaitingReview" | "reviewNotEnabled" | "confirmed" | "returned") =>
    workers.reduce((n, w) => n + w[key], 0);
  return {
    ...report,
    workers,
    totals: {
      entries: sum("entries"),
      awaitingReview: sum("awaitingReview"),
      reviewNotEnabled: sum("reviewNotEnabled"),
      confirmed: sum("confirmed"),
      returned: sum("returned"),
      workers: workers.length,
      work: report.totals.work
        ? sumWorkTime(workers.map((w) => w.work).filter((w): w is JournalWindowWorkTime => w !== null))
        : null,
    },
    organizationLedger: null,
    // Somebody who is not one of these members has no lines here either.
    ...(report.records ? { records: workers.length > 0 ? report.records : [] } : {}),
  };
}

export async function getJournalWindowReport(
  windowKey: JournalWindowKey,
  todayIsoArg: string | undefined = undefined,
  opts: {
    /** Also embed the metric rows and derive each member's work time. Off
     *  by default so the hub tile and the daily panel stay count-sized. */
    readonly workTime?: boolean;
    /** Only the entries the `confirmed` total counts. The organization's hours
     *  ledger has no such split and is left out. */
    readonly confirmedOnly?: boolean;
    /** Only the entries recorded on this project. The caller checks that the
     *  project is the organization's; RLS decides which entries come back. */
    readonly recordedOnProjectId?: string | null;
    /** Only this person's entries, each also returned in `records`. */
    readonly workerId?: string | null;
  } = {},
): Promise<JournalWindowReport> {
  const employer = await requireEmployerCompany();
  if (!employer.ok) {
    if (employer.reason === "unauthenticated") {
      return { applied: false, reason: "not-authed" };
    }
    return {
      applied: false,
      reason: isEmployerContextFailure(employer.reason) ? "error" : "no-org",
    };
  }

  // The viewer's own day (lib/time/local-day.ts) unless the caller pinned one.
  const viewer = todayIsoArg ? null : await viewerWorkToday();
  const todayIso = todayIsoArg ?? viewer!.todayIso;
  const window = journalReportWindow(windowKey, todayIso);
  const supabase = await createClient();

  // The organization's OWN ledger over the same window — only when the
  // caller asked for work time (the hub tile stays count-sized). Read in
  // parallel with the contexts; never folded into the journal figures.
  // It is not split by project or person and has no all-time list here.
  const ledgerRead = opts.workTime && !opts.confirmedOnly && windowKey !== "all" && !opts.recordedOnProjectId && !opts.workerId
    ? getAllocationsForRange(window.startIso, window.endIso).then((r) =>
        rollUpOrganizationLedger(r, ORG_LEDGER_READ_LIMIT),
      )
    : Promise.resolve(null);

  // The org's engagement contexts — the person↔org spine the entries hang on.
  // Statuses are deliberately NOT filtered: an entry recorded under a since-
  // ended engagement is still work that happened in this organization.
  type ContextRow = { id: string; journal_review_enabled: boolean | null; profile_id?: string | null };
  const contexts = () =>
    asAny(supabase)
      .from("engagement_contexts")
      .select("id, journal_review_enabled, profile_id")
      .eq("organization_id", employer.organizationId);
  let contextRows: ContextRow[];
  if (windowKey === "all") {
    const read = await readAllPages<ContextRow>((from, to) => contexts().order("id", { ascending: true }).range(from, to));
    if (!read || read.truncated) return { applied: false, reason: "error" };
    contextRows = read.rows;
  } else {
    const ctxRes = await contexts().limit(CONTEXT_READ_LIMIT);
    if (ctxRes.error) return { applied: false, reason: "error" };
    contextRows = (ctxRes.data ?? []) as ContextRow[];
  }
  const contextIds = contextRows.map((r) => r.id);
  const reviewOffContextIds = new Set(
    contextRows.filter((r) => r.journal_review_enabled === false).map((r) => r.id),
  );
  if (contextIds.length === 0) {
    // Measured zero — the org genuinely has no engagements, not a read failure.
    return {
      applied: true,
      window,
      workers: [],
      totals: {
        entries: 0,
        awaitingReview: 0,
        reviewNotEnabled: 0,
        confirmed: 0,
        returned: 0,
        workers: 0,
        work: opts.workTime ? sumWorkTime([]) : null,
      },
      organizationLedger: await ledgerRead,
    };
  }

  // MINIMISED SELECT — ids, timestamps, the review rows and (on request) the
  // metric rows. The entry text and photos are never requested; the
  // workers→profiles embed carries the display name exactly the way the
  // review report resolves it. RLS's org-manager branch on every embedded
  // table decides what comes back — nothing here widens it.
  const { gteIso, ltIso } = windowCreatedAtBounds(window);
  // The metric projection is ALWAYS the list core's one embed — never a
  // hand-written second shape. Without `workTime` a query-time filter keeps
  // only the `work_date` row (one row or none per entry), so the hub tile
  // and the daily panel stay count-sized while every entry still lands on
  // the day it was WORKED; with it, the whole projection feeds the model.
  const select = [
    `id, worker_id, created_at, correction_of, engagement_context_id, workers(${WORKER_NAME_FIELDS}), subject:workers(profile_id)`,
    JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
    JOURNAL_ENTRY_METRICS_EMBED,
  ].join(", ");
  const liveEntries = (ofContexts: readonly string[] = contextIds) => {
    // Always the organization's own contexts, also for one project: whoever
    // manages two organizations never reads one's people in the other's report.
    let q = asAny(supabase)
      .from("journal_entries")
      .select(select)
      .in("engagement_context_id", ofContexts)
      .is("superseded_by", null)
      .is("deleted_at", null);
    if (opts.recordedOnProjectId) q = q.eq("project_id", opts.recordedOnProjectId);
    if (opts.workerId) q = q.eq("worker_id", opts.workerId);
    return opts.workTime ? q : q.eq("journal_entry_metrics.metric_slug", "work_date");
  };
  const answer = async (rows: readonly JournalWindowEntryRow[], horizonIso?: string): Promise<JournalWindowReport> => {
    const counting = { todayIso: window.endIso, horizonIso, reviewOffContextIds, confirmedOnly: opts.confirmedOnly };
    const rolledUp = rollUpJournalWindow(rows, { ...counting, workTime: opts.workTime === true });
    return {
      applied: true,
      window,
      ...rolledUp,
      organizationLedger: await ledgerRead,
      ...(opts.workerId
        ? {
            records: journalWindowRecords(rows, counting),
            personName: named(rolledUp.workers[0]?.name) ?? (await readPersonName(opts.workerId)),
          }
        : {}),
    };
  };
  const named = (name: string | undefined) => (name && name !== NO_READABLE_NAME ? name : null);
  // A person with no entries here is still that person: one of the
  // organization's own, named by the one readable name (worker-name.ts).
  const readPersonName = async (workerId: string): Promise<string | null> => {
    const { data } = await asAny(supabase)
      .from("workers")
      .select(`profile_id, ${WORKER_NAME_FIELDS}`)
      .eq("id", workerId)
      .maybeSingle();
    if (!data?.profile_id || !contextRows.some((c) => c.profile_id === data.profile_id)) return null;
    return named(resolveWorkerName(data));
  };

  if (windowKey === "all") {
    // Paged to the end; a failed or cut read is UNKNOWN, never a shorter total.
    // One ceiling for the whole read, and an entry written between two pages
    // (which moves the rows after it) is held once.
    const byId = new Map<string, JournalWindowEntryRow>();
    for (let i = 0; i < contextIds.length; i += CONTEXT_CHUNK) {
      const chunk = contextIds.slice(i, i + CONTEXT_CHUNK);
      const page = await readAllPages<JournalWindowEntryRow>(
        (from, to) => liveEntries(chunk).order("id", { ascending: true }).range(from, to),
        { ceiling: EVIDENCE_READ_CEILING - byId.size },
      );
      if (!page || page.truncated) return { applied: false, reason: "error" };
      for (const row of page.rows) byId.set(row.id, row);
      if (byId.size >= EVIDENCE_READ_CEILING) return { applied: false, reason: "error" };
    }
    return answer([...byId.values()], viewer?.horizonIso);
  }

  // (B) the ids whose STATED work day falls in the window — the metrics
  // table is the only place that day lives. RLS's org-manager branch on
  // the metrics table scopes the read; the entry read below re-checks the
  // org's contexts, so an id from elsewhere can never widen the report.
  const workDateIdsRes = await asAny(supabase)
    .from("journal_entry_metrics")
    .select("entry_id")
    .eq("metric_slug", "work_date")
    .gte("value_text", window.startIso)
    .lte("value_text", window.endIso)
    .limit(ENTRY_READ_LIMIT);
  if (workDateIdsRes.error) return { applied: false, reason: "error" };
  const workDateIds = [
    ...new Set(
      ((workDateIdsRes.data ?? []) as { entry_id: string }[]).map((m) => m.entry_id),
    ),
  ];

  const [createdRes, workedRes] = await Promise.all([
    // (A) entries CREATED in the window — keeps every entry that carries no
    // work day at all, exactly where `created_at` still puts it.
    liveEntries()
      .gte("created_at", gteIso)
      .lt("created_at", ltIso)
      .order("created_at", { ascending: true })
      .limit(ENTRY_READ_LIMIT),
    workDateIds.length > 0
      ? liveEntries().in("id", workDateIds).limit(ENTRY_READ_LIMIT)
      : Promise.resolve({ data: [], error: null }),
  ]);
  // The review rows ride the same select (the list core's projection), so a
  // failed read degrades the WHOLE report rather than silently rendering
  // every entry as unreviewed — a wrong count is worse than none. A failed
  // work-day read likewise must not shrink the answer back to the
  // `created_at`-only defect.
  if (createdRes.error || workedRes.error) return { applied: false, reason: "error" };
  const byId = new Map<string, JournalWindowEntryRow>();
  for (const row of [
    ...((createdRes.data ?? []) as JournalWindowEntryRow[]),
    ...((workedRes.data ?? []) as JournalWindowEntryRow[]),
  ]) {
    byId.set(row.id, row);
  }
  // Membership is decided ONCE, by the work day: an entry typed today about
  // last month leaves "Today"; one worked this week and typed later joins it.
  const entries = [...byId.values()]
    .filter((row) => inWorkWindow(row, window))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  return answer(entries);
}
