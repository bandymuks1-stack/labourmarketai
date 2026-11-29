import { describe, expect, it } from "vitest";
import { findHistoricalJournalReviewEntry, journalReviewEntityId } from "@/lib/notifications/message-coalescing";

import {
  journalCheckRecordsHref,
  journalRecordHref,
  journalRecordReviewHref,
  requestedJournalRecordIds,
  requestedJournalRecordReview,
  selectJournalRecordGroup,
} from "./journal-record-selection";

const DAY = "2026-10-10";
const entries = [
  { id: "10000000-0000-0000-0000-000000000001", minutes: 120 },
  { id: "10000000-0000-0000-0000-000000000002", minutes: 30 },
  { id: "10000000-0000-0000-0000-000000000003", minutes: 60 },
];
const dayGroup = { isoKey: DAY, entries, totalMinutes: 210 };
const minutesOf = (record: (typeof entries)[number]) => record.minutes;
const forIds = (ids: ReadonlySet<string>) => (record: (typeof entries)[number]) => ids.has(record.id);

describe("focused Journal records", () => {
  it("recovers an actual old review hash only within the caller-owned records", () => {
    const noticeId = journalReviewEntityId(entries[1].id, "changes_requested");
    expect(findHistoricalJournalReviewEntry(noticeId, entries, ["approved", "changes_requested"])).toBe(entries[1].id);
    expect(findHistoricalJournalReviewEntry(noticeId, entries, ["approved"])).toBeNull();
    expect(findHistoricalJournalReviewEntry(noticeId, entries.slice(2), ["changes_requested"])).toBeNull();
  });
  it("supports a single notice record without a known work date", () => {
    const id = entries[0].id;
    expect(journalRecordHref(id)).toBe(`/dashboard/journal?entry=${id}#journal-focused-records`);
  });

  it("preserves bounded snapshot dates for the review links", () => {
    const week = { startIso: "2026-10-04", endIso: DAY };
    const untimed = new URL(journalRecordReviewHref("untimed", week), "https://example.test");
    const { searchParams } = untimed;
    expect(requestedJournalRecordReview(searchParams.get("review"), searchParams.get("from"), searchParams.get("to")))
      .toEqual({ review: "untimed", ...week });
    expect(requestedJournalRecordReview("untimed", "2026-10-03", DAY)).toBeNull();
    expect(requestedJournalRecordReview("untimed", "2026-02-30", DAY)).toBeNull();
    expect(requestedJournalRecordReview("unlabelled", week.startIso, DAY)).toBeNull();
    expect(requestedJournalRecordReview("unlabelled", DAY, DAY))
      .toEqual({ review: "unlabelled", startIso: DAY, endIso: DAY });
  });

  it("retains the date and selects only the single record named by the warning", () => {
    const href = journalCheckRecordsHref({ day: DAY, entryIds: [entries[1].id] });
    const url = new URL(href, "https://example.test");
    expect(url.pathname).toBe("/dashboard/journal");
    expect(url.searchParams.get("date")).toBe(DAY);
    expect(url.hash).toBe("#journal-focused-records");
    const ids = requestedJournalRecordIds(url.searchParams.get("entry") ?? undefined)!;
    expect(selectJournalRecordGroup(dayGroup, forIds(ids), minutesOf)).toEqual({
      ...dayGroup,
      entries: [entries[1]],
      totalMinutes: 30,
    });
  });

  it("retains every involved record already visible to the worker and keeps diary order", () => {
    const href = journalCheckRecordsHref({ day: DAY, entryIds: [entries[2].id, entries[0].id] });
    const ids = requestedJournalRecordIds(new URL(href, "https://example.test").searchParams.getAll("entry"))!;
    expect(selectJournalRecordGroup(dayGroup, forIds(ids), minutesOf)?.entries).toEqual([entries[0], entries[2]]);
    expect(selectJournalRecordGroup(dayGroup, forIds(ids), minutesOf)?.totalMinutes).toBe(180);
    expect(dayGroup.entries).toHaveLength(3);
    expect(dayGroup.totalMinutes).toBe(210);
  });

  it("keeps old day links unfiltered and never widens an unavailable selection", () => {
    expect(requestedJournalRecordIds(undefined)).toBeNull();
    for (const invalid of ["", "bad", "10000000-0000-0000-0000-000000000004"]) {
      expect(selectJournalRecordGroup(dayGroup, forIds(requestedJournalRecordIds(invalid)!), minutesOf)).toBeNull();
    }
    const ids = requestedJournalRecordIds([entries[2].id, "10000000-0000-0000-0000-000000000004"])!;
    expect(selectJournalRecordGroup(dayGroup, forIds(ids), minutesOf)?.entries).toEqual([entries[2]]);
  });
});
