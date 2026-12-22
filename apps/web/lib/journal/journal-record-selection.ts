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
 * an address can carry, it is the WHOLE diary: its other filters (one day, a
 * skill, up to a week without a duration) cannot hold such a set.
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

type JournalRecordReview = "untimed" | "unlabelled";
type ReviewBounds = { startIso: string | null; endIso: string };

export function journalRecordReviewHref(review: JournalRecordReview, bounds: ReviewBounds): string {
  const query = new URLSearchParams({ review, to: bounds.endIso });
  if (bounds.startIso) query.set("from", bounds.startIso);
  return `/dashboard/journal?${query}#${JOURNAL_FOCUSED_RECORDS_ID}`;
}

export function requestedJournalRecordReview(
  review: unknown,
  from: unknown,
  to: unknown,
): { review: JournalRecordReview; startIso: string; endIso: string } | null {
  if ((review !== "untimed" && review !== "unlabelled") || !isIsoDay(from) || !isIsoDay(to) || from > to) return null;
  const spanDays = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (spanDays > (review === "untimed" ? 6 : 0)) return null;
  return { review, startIso: from, endIso: to };
}

export function selectJournalRecordGroup<T, G extends {
  entries: T[];
  totalMinutes: number;
}>(group: G, matches: (record: T) => boolean, minutesOf: (record: T) => number): G | null {
  const entries = group.entries.filter(matches);
  if (entries.length === 0) return null;
  return { ...group, entries, totalMinutes: entries.reduce((total, record) => total + minutesOf(record), 0) };
}
