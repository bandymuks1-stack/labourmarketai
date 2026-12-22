import { isUuid } from "@/lib/journal/counterparty-review-model";
import { isIsoDay } from "@/lib/journal/journal-calendar";
import type { WorkTimeCheck } from "@/lib/journal/work-time-plausibility";
import type { ReviewResult } from "@/lib/journal/review-status";

export const JOURNAL_FOCUSED_RECORDS_ID = "journal-focused-records";

export function isAwaitingEvidenceReview(status: ReviewResult): boolean {
  return status === "submitted" || status === "changes_requested";
}

/** Reopen the exact diary scope with only the entries waiting for review. */
export function journalAwaitingRecordsHref(scope: URLSearchParams): string {
  const query = new URLSearchParams(scope);
  query.set("evidence", "awaiting");
  return `/dashboard/journal?${query}#${JOURNAL_FOCUSED_RECORDS_ID}`;
}

export function journalRecordHref(entryId: string): string {
  const query = new URLSearchParams({ entry: entryId });
  return `/dashboard/journal?${query}#${JOURNAL_FOCUSED_RECORDS_ID}`;
}

/** More ids than this no longer fit a safe address length (about 4 KB). */
const MAX_LINKED_RECORDS = 100;

/**
 * The diary narrowed to exactly these records. With none to name, or more than
 * an address can carry, it is the WHOLE diary: its other filters cannot hold
 * such a set.
 */
export function journalRecordsHref(entryIds: readonly string[]): string {
  if (entryIds.length === 0 || entryIds.length > MAX_LINKED_RECORDS) return "/dashboard/journal";
  const query = new URLSearchParams();
  for (const id of entryIds) query.append("entry", id);
  return `/dashboard/journal?${query}#${JOURNAL_FOCUSED_RECORDS_ID}`;
}

export function historicalJournalReviewHref(noticeId: string | undefined, decision?: string): string {
  const query = new URLSearchParams({ reviewNotice: noticeId ?? "unavailable" });
  if (decision) query.set("decision", decision);
  return `/dashboard/journal?${query}#${JOURNAL_FOCUSED_RECORDS_ID}`;
}

export function journalCheckRecordsHref(check: Pick<WorkTimeCheck, "day" | "entryIds">): string {
  const query = new URLSearchParams({ date: check.day });
  for (const id of check.entryIds) query.append("entry", id);
  return `/dashboard/journal?${query}#${JOURNAL_FOCUSED_RECORDS_ID}`;
}

/** This only narrows records already read under the worker's own session. */
export function requestedJournalRecordIds(raw: string | string[] | undefined): Set<string> | null {
  if (raw === undefined) return null;
  const ids = Array.isArray(raw) ? raw : [raw];
  return new Set(ids.filter(isUuid).map((id) => id.toLowerCase()));
}

/**
 * `untimed` / `unlabelled` ask the person to repair records;
 * `recorded` / `confirmed` / `actual` open the records a figure was counted
 * from, by the day worked (`actual`: hours nobody else has confirmed, as the
 * hours ledger names them); `filed` opens what was written on one day,
 * whenever it was done.
 */
export type JournalRecordReview = "untimed" | "unlabelled" | "recorded" | "confirmed" | "actual" | "filed";
/** One line of the hours ledger: a job and a project, each `null` when the record names none. */
export type JournalRecordWork = { readonly engagementContextId: string | null; readonly projectId: string | null };
type ReviewBounds = { startIso: string | null; endIso: string; work?: JournalRecordWork };

/** The longest window (in days) each bounded review accepts. */
const REVIEW_SPAN_DAYS: Partial<Record<JournalRecordReview, number>> = { unlabelled: 0, filed: 0 };

/** Days opened at once behind a figure; the rest is one link further. */
export const JOURNAL_PERIOD_DAY_LIMIT = 31;

/** Whether a record was written on the review's day (UTC, as `created_at` is stored). */
export function isFiledOn(createdAt: string, day: string): boolean {
  return createdAt.slice(0, 10) === day;
}

/** Whether the review lists what a figure counted, for any window. */
export function isJournalPeriodReview(review: JournalRecordReview): boolean {
  return REVIEW_SPAN_DAYS[review] === undefined;
}

/** What an address says for a record that names no job, or no project. */
const NO_WORK = "none";

export function journalRecordReviewHref(
  review: JournalRecordReview,
  bounds: ReviewBounds,
  skill?: string | null,
): string {
  const query = new URLSearchParams({ review, to: bounds.endIso });
  if (bounds.startIso) query.set("from", bounds.startIso);
  if (skill) query.set("skill", skill);
  if (bounds.work) {
    query.set("job", bounds.work.engagementContextId ?? NO_WORK);
    query.set("project", bounds.work.projectId ?? NO_WORK);
  }
  return `/dashboard/journal?${query}#${JOURNAL_FOCUSED_RECORDS_ID}`;
}

/** The records of one calendar month (`YYYY-MM`). */
export function journalMonthRecordsHref(
  review: "recorded" | "confirmed",
  month: string,
  skill?: string | null,
): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const endIso = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  return journalRecordReviewHref(review, { startIso: `${month}-01`, endIso }, skill);
}

export function requestedJournalRecordReview(
  review: unknown,
  from: unknown,
  to: unknown,
  job?: unknown,
  project?: unknown,
): { review: JournalRecordReview; startIso: string | null; endIso: string; work?: JournalRecordWork } | null {
  if (review === "untimed" || review === "recorded" || review === "confirmed" || review === "actual") {
    // No `from` is all time; a malformed one is refused, never widened.
    if (!isIsoDay(to)) return null;
    if (from !== undefined && !(isIsoDay(from) && from <= to)) return null;
    const bounds = { review, startIso: from ?? null, endIso: to } as const;
    if (job === undefined && project === undefined) return bounds;
    const work = [job, project];
    if (!work.every((id) => id === NO_WORK || isUuid(id))) return null;
    const [engagementContextId, projectId] = work.map((id) => (id === NO_WORK ? null : String(id).toLowerCase()));
    return { ...bounds, work: { engagementContextId, projectId } };
  }
  if ((review !== "unlabelled" && review !== "filed") || !isIsoDay(from) || !isIsoDay(to) || from > to) return null;
  const spanDays = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (spanDays > (REVIEW_SPAN_DAYS[review] ?? 0)) return null;
  return { review, startIso: from, endIso: to };
}

/** Whether one record is what the review asks for. */
export function isReviewedRecord(
  { review, startIso, endIso, work }: NonNullable<ReturnType<typeof requestedJournalRecordReview>>,
  record: JournalRecordWork & {
    /** The day worked. */
    readonly day: string;
    readonly createdAt: string;
    /** By someone other than the person. */
    readonly confirmed: boolean;
    readonly hours: number;
    /** Stated in hours or in days. */
    readonly hasDuration: boolean;
    readonly hasUnlabelledHours: boolean;
  },
): boolean {
  if (review === "filed") return isFiledOn(record.createdAt, endIso);
  if (record.day > endIso || (startIso !== null && record.day < startIso)) return false;
  if (work && (record.engagementContextId !== work.engagementContextId || record.projectId !== work.projectId)) return false;
  switch (review) {
    case "recorded": return true;
    case "confirmed": return record.confirmed;
    case "actual": return record.hours > 0 && !record.confirmed;
    case "untimed": return !record.hasDuration;
    case "unlabelled": return record.hasUnlabelledHours;
  }
}

export function selectJournalRecordGroup<T, G extends {
  entries: T[];
  totalMinutes: number;
}>(group: G, matches: (record: T) => boolean, minutesOf: (record: T) => number): G | null {
  const entries = group.entries.filter(matches);
  if (entries.length === 0) return null;
  return { ...group, entries, totalMinutes: entries.reduce((total, record) => total + minutesOf(record), 0) };
}
