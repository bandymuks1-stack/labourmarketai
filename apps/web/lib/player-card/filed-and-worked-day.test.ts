import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  isFiledOn,
  journalMonthRecordsHref,
  journalRecordReviewHref,
  requestedJournalRecordReview,
} from "@/lib/journal/journal-record-selection";
import { resolveWorkDay } from "@/lib/journal/work-time";

type Row = {
  id: string;
  created_at: string;
  correction_of: string | null;
  deleted_at: string | null;
  superseded_by: string | null;
  worker_id: string;
  journal_entry_metrics: { metric_slug: string; value_text: string | null; value_numeric: null; unit_slug: null }[];
};
const day = (value: string) => [{ metric_slug: "work_date", value_text: value, value_numeric: null, unit_slug: null }];
const row = (o: Partial<Row> & Pick<Row, "id" | "created_at">): Row => ({
  correction_of: null,
  deleted_at: null,
  superseded_by: null,
  worker_id: "w1",
  journal_entry_metrics: [],
  ...o,
});

/** Work done on 28 November, written down on 3 December. */
const LATE = row({ id: "late", created_at: "2026-12-03T18:00:00+00:00", journal_entry_metrics: day("2026-11-28") });
const ROWS: Row[] = [
  LATE,
  row({ id: "same-day", created_at: "2026-12-03T19:00:00+00:00", journal_entry_metrics: day("2026-12-03") }),
  row({ id: "corrected", created_at: "2026-12-03T07:00:00+00:00", journal_entry_metrics: day("2026-12-02") }),
  row({ id: "correction", created_at: "2026-12-03T08:00:00+00:00", correction_of: "corrected", journal_entry_metrics: day("2026-12-02") }),
  row({ id: "earlier", created_at: "2026-12-01T08:00:00+00:00", journal_entry_metrics: day("2026-12-01") }),
  row({ id: "deleted", created_at: "2026-12-03T08:00:00+00:00", deleted_at: "2026-12-03T09:00:00+00:00" }),
];

/** A PostgREST-shaped query over ROWS that applies the filters it is given. */
function query(rows: Row[]) {
  const q = {
    select: () => q,
    order: () => q,
    eq: (column: string, value: unknown) =>
      column.includes(".") ? q : query(rows.filter((r) => r[column as keyof Row] === value)),
    is: (column: string, value: null) => query(rows.filter((r) => r[column as keyof Row] === value)),
    gte: (column: string, value: string) =>
      query(rows.filter((r) => Date.parse(String(r[column as keyof Row])) >= Date.parse(value))),
    range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
  };
  return q;
}
const client = { from: () => query(ROWS) };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));

/** What the journal lists for a link: its own day rule, corrections once. */
const opened = (href: string) => {
  const q = new URL(href, "https://example.test").searchParams;
  const review = requestedJournalRecordReview(q.get("review"), q.get("from") ?? undefined, q.get("to"))!;
  return ROWS.filter((r) => !r.deleted_at && r.id !== "corrected")
    .filter((r) => {
      if (review.review === "filed") return isFiledOn(r.created_at, review.endIso);
      const worked = resolveWorkDay(r.journal_entry_metrics, r.created_at);
      return worked >= review.startIso! && worked <= review.endIso;
    })
    .map((r) => r.id);
};

describe("work done 28 Nov, logged 3 Dec: the figure and what it opens agree", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-03T20:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  it("today's count is what was filed today, and its link opens exactly those", async () => {
    const { countTodayJournalEntries } = await import("./today-activity");
    const ids = opened(journalRecordReviewHref("filed", { startIso: "2026-12-03", endIso: "2026-12-03" }));
    expect(ids).toContain(LATE.id);
    expect(await countTodayJournalEntries("w1")).toBe(ids.length);
    expect(ids).toHaveLength(3);
  });

  it("the timeline counts it in November, where the month link lists it", async () => {
    const { journalEntryWorkDays } = await import("./player-card");
    const { deriveEvidenceTimeline } = await import("./evidence-visuals");
    const months = deriveEvidenceTimeline((await journalEntryWorkDays(client as never, "w1"))!, new Date(), 2);
    expect(months).toEqual([
      { month: "2026-11", entries: 1 },
      { month: "2026-12", entries: 3 },
    ]);
    for (const m of months) expect(opened(journalMonthRecordsHref("recorded", m.month))).toHaveLength(m.entries);
    expect(opened(journalMonthRecordsHref("recorded", "2026-11"))).toEqual([LATE.id]);
  });

  it("a filing day is one day, never a widened window", () => {
    expect(requestedJournalRecordReview("filed", "2026-12-02", "2026-12-03")).toBeNull();
    expect(requestedJournalRecordReview("filed", undefined, "2026-12-03")).toBeNull();
  });
});
