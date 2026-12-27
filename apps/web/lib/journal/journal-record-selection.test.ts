import { describe, expect, it } from "vitest";
import { findHistoricalJournalReviewEntry, journalReviewEntityId } from "@/lib/notifications/message-coalescing";

import {
  isAwaitingEvidenceReview,
  journalAwaitingRecordsHref,
  journalCheckRecordsHref,
  journalMonthRecordsHref,
  journalRecordHref,
  isReviewedRecord,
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
  it("carries the diary day and record selection when opening the waiting records", () => {
    const scope = new URLSearchParams({ date: DAY, month: DAY, cal: "week", skill: "tile-setting" });
    scope.append("entry", entries[1].id);
    scope.append("entry", entries[2].id);
    const url = new URL(journalAwaitingRecordsHref(scope), "https://example.test");
    expect(url.pathname).toBe("/dashboard/journal");
    expect(url.hash).toBe("#journal-focused-records");
    expect(url.searchParams.get("evidence")).toBe("awaiting");
    expect(url.searchParams.get("date")).toBe(DAY);
    expect(url.searchParams.get("skill")).toBe("tile-setting");
    expect(url.searchParams.get("cal")).toBe("week");
    expect(url.searchParams.getAll("entry")).toEqual([entries[1].id, entries[2].id]);
    expect(scope.has("evidence")).toBe(false);
  });

  it("selects only submitted and returned records from the displayed group", () => {
    const day = {
      isoKey: DAY,
      totalMinutes: 211,
      entries: [
        { ...entries[0], status: "approved" },
        { ...entries[1], status: "submitted" },
        { ...entries[2], status: "changes_requested" },
        { id: "another-visible-record", minutes: 1, status: "rejected" },
      ] as const,
    };
    const selected = selectJournalRecordGroup(
      { ...day, entries: [...day.entries] },
      (record: (typeof day.entries)[number]) => isAwaitingEvidenceReview(record.status),
      (record) => record.minutes,
    );
    expect(selected?.entries).toEqual(day.entries.slice(1, 3));
    expect(selected?.totalMinutes).toBe(90);
    expect(day.entries).toHaveLength(4);
  });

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
    expect(requestedJournalRecordReview("untimed", "2026-02-30", DAY)).toBeNull();
    expect(requestedJournalRecordReview("unlabelled", week.startIso, DAY)).toBeNull();
    expect(requestedJournalRecordReview("unlabelled", DAY, DAY))
      .toEqual({ review: "unlabelled", startIso: DAY, endIso: DAY });
  });

  it("opens the records behind a figure for any window, or for all time", () => {
    for (const review of ["recorded", "confirmed", "actual", "untimed"] as const) {
      const quarter = { startIso: "2026-07-13", endIso: DAY };
      const url = new URL(journalRecordReviewHref(review, quarter, "tile-setting"), "https://example.test");
      expect(url.hash).toBe("#journal-focused-records");
      expect(url.searchParams.get("skill")).toBe("tile-setting");
      const read = (href: string) => {
        const q = new URL(href, "https://example.test").searchParams;
        return requestedJournalRecordReview(q.get("review"), q.get("from") ?? undefined, q.get("to"));
      };
      expect(read(url.href)).toEqual({ review, ...quarter });
      const allTime = { startIso: null, endIso: DAY };
      expect(read(journalRecordReviewHref(review, allTime))).toEqual({ review, ...allTime });
      // A malformed or reversed bound is refused, never widened to all time.
      expect(requestedJournalRecordReview(review, "2026-02-30", DAY)).toBeNull();
      expect(requestedJournalRecordReview(review, "2026-10-11", DAY)).toBeNull();
      expect(requestedJournalRecordReview(review, undefined, undefined)).toBeNull();
    }
    expect(requestedJournalRecordReview("unlabelled", undefined, DAY)).toBeNull();
  });

  it("opens one line of the hours ledger: a job and a project, or records that name neither", () => {
    const read = (href: string) => {
      const q = new URL(href, "https://example.test").searchParams;
      return requestedJournalRecordReview(q.get("review"), q.get("from") ?? undefined, q.get("to"), q.get("job") ?? undefined, q.get("project") ?? undefined);
    };
    const allTime = { startIso: null, endIso: DAY };
    for (const work of [
      { engagementContextId: entries[0].id, projectId: entries[1].id },
      { engagementContextId: entries[0].id, projectId: null },
      { engagementContextId: null, projectId: null },
    ]) {
      expect(read(journalRecordReviewHref("actual", { ...allTime, work }))).toEqual({ review: "actual", ...allTime, work });
    }
    // Half an address, or a broken one, is refused, never widened to every job.
    expect(requestedJournalRecordReview("actual", undefined, DAY, "none", undefined)).toBeNull();
    expect(requestedJournalRecordReview("actual", undefined, DAY, "x", "none")).toBeNull();
  });

  it("a review holds exactly the records its count was made of", () => {
    const [JOB, PROJECT] = [entries[0].id, entries[1].id];
    const base = {
      day: DAY, createdAt: `${DAY}T08:00:00Z`, engagementContextId: JOB, projectId: PROJECT,
      confirmed: false, hours: 8, hasDuration: true, hasUnlabelledHours: false,
    };
    const records = {
      own: base,
      confirmed: { ...base, confirmed: true },
      untimed: { ...base, hours: 0, hasDuration: false },
      // Recorded in days: a duration, but not hours.
      days: { ...base, hours: 0 },
      otherJob: { ...base, engagementContextId: null },
      otherProject: { ...base, projectId: null },
      long: { ...base, day: "2024-01-05", hours: 0, hasDuration: false },
      tomorrow: { ...base, day: "2026-10-11" },
    };
    const held = (review: "recorded" | "confirmed" | "actual" | "untimed", work?: { engagementContextId: string | null; projectId: string | null }) =>
      Object.entries(records).filter(([, r]) => isReviewedRecord({ review, startIso: null, endIso: DAY, work }, r)).map(([name]) => name);
    expect(held("untimed")).toEqual(["untimed", "long"]);
    expect(held("actual")).toEqual(["own", "otherJob", "otherProject"]);
    const work = { engagementContextId: JOB, projectId: PROJECT };
    expect(held("actual", work)).toEqual(["own"]);
    expect(held("confirmed", work)).toEqual(["confirmed"]);
    expect(held("actual", { ...work, projectId: null })).toEqual(["otherProject"]);
    expect(isReviewedRecord({ review: "untimed", startIso: "2026-01-01", endIso: DAY }, records.long)).toBe(false);
  });

  it("bounds a month by its own last day", () => {
    const q = new URL(journalMonthRecordsHref("confirmed", "2028-02"), "https://example.test").searchParams;
    expect(requestedJournalRecordReview(q.get("review"), q.get("from"), q.get("to")))
      .toEqual({ review: "confirmed", startIso: "2028-02-01", endIso: "2028-02-29" });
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
