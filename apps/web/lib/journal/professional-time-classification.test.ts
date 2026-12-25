import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { hoursRangeText } from "@/lib/journal/hours-range";
import { MAX_HOURS_PER_CALENDAR_DAY } from "@/lib/journal/hours-ledger";
import {
  activityCategoryOfKind,
  activityCategoryOfRelationship,
  clockOverlapHours,
  deriveProfessionalExperience,
  similarDuration,
  type ExperienceRelationship,
} from "@/lib/journal/professional-experience";
import {
  deriveWorkIntelligence,
  type WorkIntelligence,
  type WorkIntelligenceEntry,
  type WorkIntelligenceOrganizationPeriodRecord,
  type WorkIntelligenceOrganizationRecord,
} from "@/lib/journal/work-intelligence";
import type { HistoryContext } from "@/lib/organization-evidence/professional-history-context";

/**
 * SAME DAY IS NOT THE SAME WORK (owner decision 2026-12-05, register OI-146,
 * OI-147, OI-148). A person can do several different jobs on one day in one
 * organization: a journal entry and an organization day record of the same
 * person, day and organization are CLASSIFIED, never assumed duplicates, and
 * an unclear case is a RANGE, never a falsely precise figure. Learning, work
 * and other professional activity stay apart; their sum is professional
 * activity time, never "work hours".
 */

const TODAY = "2026-12-05";
const ORG = "org-a";
const CTX = "ctx-a";
const CTX_STUDY = "ctx-study";
const CTX_OWN = "ctx-own";

type Metric = WorkIntelligenceEntry["metrics"][number];
const m = (metric_slug: string, value_numeric: number | null, value_text: string | null, unit_slug: string | null): Metric => ({
  metric_slug,
  value_numeric,
  value_text,
  unit_slug,
  source: "worker_input",
  created_at: "2026-11-01T10:00:00Z",
});

function entry(
  id: string,
  ctx: string | null,
  workDate: string,
  hours: number,
  opts: { project?: string | null; clock?: [string, string] } = {},
): WorkIntelligenceEntry {
  return {
    entryId: id,
    createdAt: `${workDate}T18:00:00Z`,
    metrics: [
      m("quantity", hours, null, "hours"),
      m("work_date", null, workDate, null),
      ...(opts.clock ? [m("work_start", null, opts.clock[0], null), m("work_end", null, opts.clock[1], null)] : []),
    ],
    engagementContextId: ctx,
    projectId: opts.project ?? null,
    reviewResult: "submitted",
    linkedSkillIds: [],
  };
}

function day(
  id: string,
  workDate: string,
  hours: number,
  opts: { project?: string | null; clock?: [string, string]; journalEntryId?: string | null; org?: string; activityKind?: string } = {},
): WorkIntelligenceOrganizationRecord {
  return {
    id,
    workDate,
    hours,
    source: "manual",
    status: "recorded",
    organizationId: opts.org ?? ORG,
    journalEntryId: opts.journalEntryId ?? null,
    ...(opts.project ? { projectId: opts.project } : {}),
    ...(opts.clock ? { clock: { start: opts.clock[0], end: opts.clock[1] } } : {}),
    ...(opts.activityKind ? { context: { activityKind: opts.activityKind, source: { label: null, supplierName: null } } as unknown as HistoryContext } : {}),
  };
}

function model(entries: WorkIntelligenceEntry[], dayRecords: WorkIntelligenceOrganizationRecord[], periodRecords: WorkIntelligenceOrganizationPeriodRecord[] = []): WorkIntelligence {
  return deriveWorkIntelligence({
    entries,
    skills: [],
    todayIso: TODAY,
    focus: "all",
    organizationRecords: dayRecords,
    organizationPeriodRecords: periodRecords,
  });
}

const rel = (ctx: string, relationship: string, org: string | null = ORG): ExperienceRelationship => ({
  engagementContextId: ctx,
  organizationId: org,
  organizationName: org ? `Org ${org}` : null,
  relationship,
  title: null,
  startedAt: null,
  endedAt: null,
  current: true,
  source: "engagement",
  businessPeriods: [],
});
const RELS = [rel(CTX, "employee"), rel(CTX_STUDY, "student", "org-school"), rel(CTX_OWN, "volunteer", "org-own")];

const exp = (entries: WorkIntelligenceEntry[], records: WorkIntelligenceOrganizationRecord[], periods: WorkIntelligenceOrganizationPeriodRecord[] = []) =>
  deriveProfessionalExperience({ wi: model(entries, records, periods), relationships: RELS });

const orgLine = (e: ReturnType<typeof exp>) => e.lines.filter((l) => l.source === "organization_day");

describe("classification matrix — journal entry vs organization day record, same person, day and organization", () => {
  it("explicit link (journalEntryId) = the same work: listed, not added (rule 1, unchanged)", () => {
    const e = exp([entry("j1", CTX, "2026-11-02", 8)], [day("d1", "2026-11-02", 8, { journalEntryId: "j1" })]);
    expect(orgLine(e)[0]).toMatchObject({ counted: false, sameDay: "linked_duplicate", notCountedReason: "describes_journal_entry" });
    expect(e.hours).toMatchObject({ total: 8, mayOverlap: 0, range: null });
  });

  it("overlapping clock spans: the record's time inside the journal's = the same time, not added", () => {
    const e = exp(
      [entry("j1", CTX, "2026-11-02", 8, { clock: ["08:00", "16:00"] })],
      [day("d1", "2026-11-02", 4, { clock: ["09:00", "13:00"] })],
    );
    expect(orgLine(e)[0]).toMatchObject({ counted: false, sameDay: "same_time", notCountedReason: "same_time_as_journal" });
    expect(e.hours).toMatchObject({ total: 8, range: null });
  });

  it("partly overlapping clock spans: both kept, the shared time is the range's width", () => {
    const e = exp(
      [entry("j1", CTX, "2026-11-02", 4, { clock: ["08:00", "12:00"] })],
      [day("d1", "2026-11-02", 4, { clock: ["10:00", "14:00"] })],
    );
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "overlapping_interval", mayOverlapHours: 2 });
    expect(e.hours).toMatchObject({ total: 8, mayOverlap: 2, range: { min: 6, max: 8 } });
  });

  it("non-overlapping clock spans, same day, different tasks: both counted, precise", () => {
    const e = exp(
      [entry("j1", CTX, "2026-11-02", 4, { clock: ["08:00", "12:00"] })],
      [day("d1", "2026-11-02", 3, { clock: ["13:00", "16:00"] })],
    );
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "complementary", mayOverlapHours: 0 });
    expect(e.hours).toMatchObject({ total: 7, mayOverlap: 0, range: null });
  });

  it("different named projects, no clock times: different work, both counted", () => {
    const e = exp([entry("j1", CTX, "2026-11-02", 6, { project: "p-roof" })], [day("d1", "2026-11-02", 2, { project: "p-office" })]);
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "complementary" });
    expect(e.hours).toMatchObject({ total: 8, range: null });
  });

  it("same project and a similar duration, no clock times: probably the same work — listed beside the journal, not added", () => {
    const e = exp([entry("j1", CTX, "2026-11-02", 8, { project: "p-roof" })], [day("d1", "2026-11-02", 7.5, { project: "p-roof" })]);
    expect(orgLine(e)[0]).toMatchObject({ counted: false, sameDay: "probable_duplicate", notCountedReason: "probable_same_work", hours: 7.5 });
    // Both originals stay listed: the journal line counted, the record beside it.
    expect(e.lines.find((l) => l.source === "journal")).toMatchObject({ counted: true, hours: 8 });
    expect(e.hours).toMatchObject({ total: 8, notCounted: 7.5, range: null });
  });

  it("a record another party attested is never set aside on a likelihood: it stays counted and confirmed, and the total is a range", () => {
    const attested = {
      ...day("d1", "2026-11-02", 7.5, { project: "p-roof" }),
      context: { project: { id: "p-roof", name: "Roof" }, source: { label: null, supplierName: null }, proof: { attestedByRole: "employer", concepts: [], contested: false } } as unknown as HistoryContext,
    };
    const e = exp([entry("j1", CTX, "2026-11-02", 8, { project: "p-roof" })], [attested]);
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "uncertain", attestedHours: 7.5 });
    expect(e.hours).toMatchObject({ total: 15.5, range: { min: 8, max: 15.5 } });
    expect(e.ledger.byState.confirmed).toBe(7.5);
  });

  it("a record that is partly the journal's work is still one record of the organization", () => {
    const e = exp([entry("j1", CTX, "2026-11-02", 8, { project: "p-roof" })], [day("d1", "2026-11-02", 10, { project: "p-roof" })]);
    expect(orgLine(e)).toHaveLength(2);
    expect(e.organizations.find((o) => o.organizationId === ORG)?.records).toBe(1);
  });

  it("counts a timesheet approval without import proof and keeps the possible journal overlap", () => {
    const approved = { ...day("d1", "2026-11-02", 8, { project: "p-a" }), status: "approved" };
    const e = exp([entry("j1", CTX, "2026-11-02", 8, { project: "p-a" })], [approved]);
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "uncertain", attestedHours: 8 });
    expect(e.hours).toMatchObject({ journalConfirmed: 0, range: { min: 8, max: 16 } });
    expect(e.ledger.byState.confirmed).toBe(8);
  });

  it("two ends that read the same are printed as one figure", () => {
    const whole = (h: number) => h.toFixed(0);
    expect(hoursRangeText(7.6, 8.4, whole)).toBe("8");
    expect(hoursRangeText(7, 12, whole)).toBe("7–12");
    expect(hoursRangeText(null, 12, whole)).toBe("12");
  });

  it("same project but a clearly different duration: not enough to tell — a range, not a single figure", () => {
    const e = exp([entry("j1", CTX, "2026-11-02", 8, { project: "p-roof" })], [day("d1", "2026-11-02", 3, { project: "p-roof" })]);
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "uncertain", mayOverlapHours: 3 });
    expect(e.hours).toMatchObject({ total: 11, mayOverlap: 3, range: { min: 8, max: 11 } });
  });

  it("ambiguous (no project, no clock): min = max(journal, organization), max = journal + organization", () => {
    const e = exp([entry("j1", CTX, "2026-11-02", 5)], [day("d1", "2026-11-02", 7)]);
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "uncertain", mayOverlapHours: 5 });
    expect(e.hours).toMatchObject({ total: 12, mayOverlap: 5, range: { min: 7, max: 12 } });
  });

  it("no journal of that organization on that day: independent, precise", () => {
    const e = exp([entry("j1", CTX, "2026-11-02", 5)], [day("d1", "2026-11-03", 7)]);
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "independent", mayOverlapHours: 0 });
    expect(e.hours).toMatchObject({ total: 12, range: null });
  });

  it("several jobs in one day: a probable duplicate is matched first, the rest of the journal stays possible overlap only up to what is left", () => {
    const e = exp(
      [entry("j1", CTX, "2026-11-02", 4, { project: "p-roof" }), entry("j2", CTX, "2026-11-02", 2)],
      [day("d1", "2026-11-02", 4, { project: "p-roof" }), day("d2", "2026-11-02", 5)],
    );
    const lines = orgLine(e);
    expect(lines.find((l) => l.sameDay === "probable_duplicate")).toMatchObject({ counted: false, hours: 4 });
    // Journal 6 h, 4 h matched to d1 → at most 2 h of d2 may be the same work.
    expect(lines.find((l) => l.sameDay === "uncertain")).toMatchObject({ counted: true, hours: 5, mayOverlapHours: 2 });
    expect(e.hours).toMatchObject({ total: 11, mayOverlap: 2, range: { min: 9, max: 11 } });
  });

  it("provenance kept: no source row disappears, every record is still listed with its class", () => {
    const records = [day("d1", "2026-11-02", 7.5, { project: "p-roof" }), day("d2", "2026-11-03", 2)];
    const e = exp([entry("j1", CTX, "2026-11-02", 8, { project: "p-roof" })], records);
    const listedHours = orgLine(e).reduce((s, l) => s + l.hours, 0);
    const listedRecords = orgLine(e).reduce((s, l) => s + l.records, 0);
    expect(listedHours).toBe(9.5);
    expect(listedRecords).toBe(2);
    expect(records.map((r) => r.id)).toEqual(["d1", "d2"]);
  });
});

const period = (id: string, periodStart: string, periodEnd: string, hours: number, org = ORG): WorkIntelligenceOrganizationPeriodRecord => ({
  id,
  periodStart,
  periodEnd,
  hours,
  source: "import",
  organizationId: org,
  provenance: "source",
});

describe("each journal hour is matched at most once (PR #4021 review)", () => {
  it("an explicit link consumes its journal hours: another record of the same project is not discarded against them", () => {
    // Journal: the morning shift only. Organization: morning (linked) + afternoon.
    const e = exp(
      [entry("j1", CTX, "2026-11-02", 4, { project: "p-roof" })],
      [day("d1", "2026-11-02", 4, { project: "p-roof", journalEntryId: "j1" }), day("d2", "2026-11-02", 4, { project: "p-roof" })],
    );
    expect(orgLine(e).find((l) => l.sameDay === "linked_duplicate")).toMatchObject({ counted: false, hours: 4 });
    expect(orgLine(e).find((l) => l.counted)).toMatchObject({ sameDay: "complementary", hours: 4, mayOverlapHours: 0 });
    expect(e.hours).toMatchObject({ total: 8, notCounted: 4, mayOverlap: 0, range: null });
  });

  it("two journal shifts, one linked: the other record matches only the shift the link left", () => {
    const e = exp(
      [entry("j1", CTX, "2026-11-02", 4, { project: "p-roof" }), entry("j2", CTX, "2026-11-02", 4, { project: "p-roof" })],
      [day("d1", "2026-11-02", 4, { project: "p-roof", journalEntryId: "j1" }), day("d2", "2026-11-02", 4, { project: "p-roof" })],
    );
    expect(orgLine(e).find((l) => l.sameDay === "probable_duplicate")).toMatchObject({ counted: false, hours: 4 });
    expect(e.hours).toMatchObject({ total: 8, notCounted: 8, range: null });
  });

  it("a link to an entry of ANOTHER day consumes nothing of the record's day (review finding 2)", () => {
    // R1 dated D links to E1 of D-1; E2 is the journal of D; R2 on D is unlinked.
    const e = exp(
      [entry("e1", CTX, "2026-11-01", 8), entry("e2", CTX, "2026-11-02", 8)],
      [day("r1", "2026-11-02", 8, { journalEntryId: "e1" }), day("r2", "2026-11-02", 8)],
    );
    expect(orgLine(e).find((l) => l.sameDay === "linked_duplicate")).toMatchObject({ counted: false, hours: 8 });
    expect(orgLine(e).find((l) => l.counted)).toMatchObject({ sameDay: "uncertain", hours: 8, mayOverlapHours: 8 });
    expect(e.hours).toMatchObject({ total: 24, mayOverlap: 8, range: { min: 16, max: 24 } });
  });

  it("a link consumes at most its entry's own hours of that day", () => {
    // E1 (2 h) linked by an 8 h record; E2 (6 h) the same day; R2 (6 h) unlinked.
    const e = exp(
      [entry("e1", CTX, "2026-11-02", 2), entry("e2", CTX, "2026-11-02", 6)],
      [day("r1", "2026-11-02", 8, { journalEntryId: "e1" }), day("r2", "2026-11-02", 6)],
    );
    expect(orgLine(e).find((l) => l.counted)).toMatchObject({ sameDay: "uncertain", hours: 6, mayOverlapHours: 6 });
    expect(e.hours).toMatchObject({ total: 14, mayOverlap: 6, range: { min: 8, max: 14 } });
  });

  it("a link removes only the clock minutes it shares with its own entry; the day's other entries keep their time", () => {
    // E1 08–10, E2 10–16. R1 08–16 linked to E1; R2 10–16 unlinked is E2's time.
    const e = exp(
      [entry("e1", CTX, "2026-11-02", 2, { clock: ["08:00", "10:00"] }), entry("e2", CTX, "2026-11-02", 6, { clock: ["10:00", "16:00"] })],
      [
        day("r1", "2026-11-02", 8, { clock: ["08:00", "16:00"], journalEntryId: "e1" }),
        day("r2", "2026-11-02", 6, { clock: ["10:00", "16:00"] }),
      ],
    );
    const r2 = orgLine(e).find((l) => l.sameDay !== "linked_duplicate");
    expect(r2?.sameDay).not.toBe("complementary");
    expect(r2).toMatchObject({ sameDay: "same_time", counted: false, hours: 6 });
    expect(e.hours).toMatchObject({ total: 8, range: null });
  });

  it("a link to an entry of another organization, or of no organization, takes no hours or time of the day", () => {
    for (const ctx of [CTX_STUDY, null]) {
      const e = exp(
        [entry("e1", ctx, "2026-11-02", 8), entry("e2", CTX, "2026-11-02", 8)],
        [day("r1", "2026-11-02", 8, { journalEntryId: "e1" }), day("r2", "2026-11-02", 8)],
      );
      expect(orgLine(e).find((l) => l.sameDay === "linked_duplicate")).toMatchObject({ counted: false, hours: 8 });
      expect(orgLine(e).find((l) => l.counted)).toMatchObject({ sameDay: "uncertain", hours: 8, mayOverlapHours: 8 });
    }
  });

  it("a link takes its entry's own project hours, not another project's of the day", () => {
    // E1 on P is linked by a record that names Q; the day's Q hours stay for R2 on Q.
    const e = exp(
      [entry("e1", CTX, "2026-11-02", 4, { project: "p-p" }), entry("e2", CTX, "2026-11-02", 4, { project: "p-q" })],
      [day("r1", "2026-11-02", 4, { project: "p-q", journalEntryId: "e1" }), day("r2", "2026-11-02", 4, { project: "p-q" })],
    );
    expect(orgLine(e).find((l) => l.sameDay !== "linked_duplicate")).toMatchObject({ sameDay: "probable_duplicate", counted: false, hours: 4 });
    expect(e.hours).toMatchObject({ total: 8, notCounted: 8, range: null });
  });

  it("several records linking one entry share that entry's hours; the rest of the day stays to match", () => {
    // E1 4 h linked by R1a (3 h) and R1b (3 h): together they take E1's 4 h only; E2's 4 h stay for R2.
    const e = exp(
      [entry("e1", CTX, "2026-11-02", 4), entry("e2", CTX, "2026-11-02", 4)],
      [
        day("r1a", "2026-11-02", 3, { journalEntryId: "e1" }),
        day("r1b", "2026-11-02", 3, { journalEntryId: "e1" }),
        day("r2", "2026-11-02", 4),
      ],
    );
    expect(orgLine(e).find((l) => l.counted)).toMatchObject({ sameDay: "uncertain", hours: 4, mayOverlapHours: 4 });
    expect(e.hours).toMatchObject({ total: 12, mayOverlap: 4, range: { min: 8, max: 12 } });
  });

  it("clock time matched to one record is not matched to a second record again", () => {
    const e = exp(
      [entry("j1", CTX, "2026-11-02", 4, { clock: ["08:00", "12:00"] })],
      [day("d1", "2026-11-02", 4, { clock: ["08:00", "12:00"] }), day("d2", "2026-11-02", 4, { clock: ["08:00", "12:00"] })],
    );
    const lines = orgLine(e);
    expect(lines.find((l) => l.sameDay === "same_time")).toMatchObject({ counted: false, hours: 4, records: 1 });
    expect(lines.find((l) => l.counted)).toMatchObject({ sameDay: "complementary", hours: 4 });
    expect(e.hours).toMatchObject({ total: 8, range: null });
  });

  it("a probable match removes only the part the journal covers; the rest of the record counts", () => {
    const e = exp([entry("j1", CTX, "2026-11-02", 8, { project: "p-roof" })], [day("d1", "2026-11-02", 10, { project: "p-roof" })]);
    const lines = orgLine(e);
    expect(lines.find((l) => l.sameDay === "probable_duplicate")).toMatchObject({ counted: false, hours: 8, notCountedReason: "probable_same_work" });
    expect(lines.find((l) => l.counted)).toMatchObject({ sameDay: "complementary", hours: 2, mayOverlapHours: 0 });
    // Both parts are listed: no record hour disappears.
    expect(lines.reduce((s, l) => s + l.hours, 0)).toBe(10);
    expect(e.hours).toMatchObject({ total: 10, notCounted: 8, range: null });
  });

  it("a record naming a project can overlap only that project's (and unprojected) journal hours", () => {
    const e = exp(
      [entry("j1", CTX, "2026-11-02", 2, { project: "p-a" }), entry("j2", CTX, "2026-11-02", 8, { project: "p-b" })],
      [day("d1", "2026-11-02", 6, { project: "p-a" })],
    );
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "uncertain", mayOverlapHours: 2 });
    expect(e.hours).toMatchObject({ total: 16, mayOverlap: 2, range: { min: 14, max: 16 } });
  });
});

describe("the range is on the same basis as the capped total (PR #4021 review)", () => {
  it("an overlap the 16-hour capacity check already removed is not removed again", () => {
    const e = exp([entry("j1", null, "2026-11-02", 16)], [], [period("p1", "2026-11-02", "2026-11-02", 8)]);
    // 16 + 8 on one day: the cap takes 8 from the reported period figure.
    expect(e.hours?.capacityExcess).toBe(8);
    expect(e.hours).toMatchObject({ total: 16, mayOverlap: 0, range: null });
  });

  it("min and max never exceed the capped total", () => {
    const e = exp([entry("j1", null, "2026-11-02", 12)], [], [period("p1", "2026-11-02", "2026-11-02", 8)]);
    // Raw 20 h on one day → capped 16; at most 8 h may be the same work → 12.
    expect(e.hours).toMatchObject({ total: 16, range: { min: 12, max: 16 }, mayOverlap: 4 });
    expect(e.hours!.range!.max).toBeLessThanOrEqual(e.hours!.total);
  });
});

describe("the lower end does not depend on input order (PR #4021 review)", () => {
  const entries = [
    entry("j1", null, "2026-10-01", 8),
    entry("j2", null, "2026-10-02", 8),
    entry("j3", CTX, "2026-11-02", 5, { project: "p-a" }),
    entry("j4", CTX, "2026-11-02", 3),
    entry("j5", null, "2026-11-03", 4),
  ];
  const records = [
    day("d1", "2026-11-02", 6, { project: "p-a" }),
    day("d2", "2026-11-02", 4),
    day("d3", "2026-11-03", 6),
    day("d4", "2026-11-02", 2, { project: "p-b" }),
  ];
  const periods = [period("pa", "2026-10-01", "2026-10-02", 8), period("pb", "2026-10-01", "2026-10-01", 8)];

  it("overlapping periods take the personal days so that the overlap is the largest possible", () => {
    const e = exp(entries.slice(0, 2), [], periods);
    // pb (ends first) takes 1 Oct, pa takes 2 Oct: 16 h may be shared.
    expect(e.hours?.range?.min).toBe(16);
    const reversed = exp(entries.slice(0, 2), [], [...periods].reverse());
    expect(reversed.hours).toEqual(e.hours);
  });

  const projectPeriod = (id: string, start: string, end: string, hours: number, project: string) => ({
    ...period(id, start, end, hours, "org-b"),
    context: { project: { id: project, name: project }, source: { label: null, supplierName: null } } as HistoryContext,
  });

  it("reassigns an earlier period to its project day so a second project can use the unprojected day", () => {
    const personal = [entry("j1", null, "2026-11-01", 8), entry("j2", null, "2026-11-02", 8, { project: "a" })];
    const periods = [
      projectPeriod("pa", "2026-11-01", "2026-11-02", 8, "a"),
      projectPeriod("pb", "2026-11-01", "2026-11-03", 8, "b"),
    ];
    const e = exp(personal, [], periods);
    expect(e.hours).toMatchObject({ mayOverlap: 16, range: { min: 16, max: 32 } });
    expect(exp([...personal].reverse(), [], [...periods].reverse()).hours).toEqual(e.hours);
  });

  it("can reassign part of a day record when a period needs the same unprojected hours", () => {
    const e = exp(
      [entry("free", null, "2026-11-01", 4), entry("named", null, "2026-11-01", 2.5, { project: "a" })],
      [day("d1", "2026-11-01", 4)],
      [projectPeriod("pb", "2026-11-01", "2026-11-02", 4, "b")],
    );
    expect(e.hours).toMatchObject({ mayOverlap: 6.5, range: { min: 8, max: 14.5 } });
    expect(e.lines.find((l) => l.source === "journal" && l.projectId === "a")?.mayOverlapHours).toBe(2.5);
  });

  it("can exchange organization and personal journal hours between two allocations on one day", () => {
    const date = "2026-11-02";
    const entries = [entry("org", CTX, date, 8), entry("personal", null, date, 8, { project: "a" })];
    const records = [day("a", date, 8, { project: "a" }), day("b", date, 8, { project: "b" })];
    const e = exp(entries, records);
    expect(e.hours).toMatchObject({ journal: 16, organizationDays: 16, mayOverlap: 16, range: { min: 16, max: 32 } });
    expect(e.lines.find((l) => l.source === "journal" && l.projectId === "a")?.mayOverlapHours).toBe(8);
    expect(orgLine(e).find((l) => l.sameDay === "uncertain")?.mayOverlapHours).toBe(8);
    expect(exp([...entries].reverse(), [...records].reverse()).hours).toEqual(e.hours);
  });

  it("exhausts overlapping historical periods while preserving a later journal day for its own period", () => {
    const date = (i: number) => new Date(Date.UTC(2023, 0, 1 + 2 * i)).toISOString().slice(0, 10);
    const entries = Array.from({ length: 450 }, (_, i) => entry(`j${i}`, null, date(i), 8));
    const periods = Array.from({ length: 550 }, (_, i) => {
      const inset = i % 5;
      return period(`p${i}`, date(inset), date(449 - inset), 8);
    });
    const e = exp([...entries, entry("later", null, date(460), 8)], [], [
      ...periods,
      period("later-period", date(460), date(461), 8),
    ]);
    expect(e.hours).toMatchObject({ journal: 3608, mayOverlap: 3608, range: { min: 4408, max: 8016 } });
  });

  it("property: any order of entries, records and periods gives the same hours", () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const shuffle = <T,>(xs: readonly T[]): T[] => {
      const a = [...xs];
      for (let i = a.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rand() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    const base = exp(entries, records, periods);
    expect(base.hours?.range).not.toBeNull();
    const sortedLines = (x: ReturnType<typeof exp>) =>
      x.lines.map((l) => `${l.key}:${l.hours}:${l.counted}:${l.mayOverlapHours}`).sort();
    for (let i = 0; i < 25; i += 1) {
      const e = exp(shuffle(entries), shuffle(records), shuffle(periods));
      expect(e.hours).toEqual(base.hours);
      expect(sortedLines(e)).toEqual(sortedLines(base));
    }
  });
});

describe("personal-context entries beside an organization's counted record (H2)", () => {
  it("retains submitted work without a project, organization or workplace, separately from confirmation", () => {
    const e = exp([entry("personal", null, "2026-11-02", 3)], []);
    expect(e.hours).toMatchObject({ total: 3, journal: 3, journalConfirmed: 0, range: null });
    expect(e.lines.find((l) => l.source === "journal")).toMatchObject({
      organizationId: null, counted: true, hours: 3, confirmedHours: 0,
    });
  });

  it("a personal journal day with a counted organization record: not re-attributed, carried in the range", () => {
    const e = exp([entry("j1", null, "2026-11-02", 6)], [day("d1", "2026-11-02", 8)]);
    const personal = e.lines.find((l) => l.source === "journal")!;
    expect(personal).toMatchObject({ organizationId: null, counted: true, mayOverlapHours: 6 });
    expect(orgLine(e)[0]).toMatchObject({ counted: true, sameDay: "independent" });
    expect(e.hours).toMatchObject({ total: 14, mayOverlap: 6, range: { min: 8, max: 14 } });
  });

  it("a personal journal day inside a counted organization period: carried in the range, up to the period's figure", () => {
    const period: WorkIntelligenceOrganizationPeriodRecord = {
      id: "p1",
      periodStart: "2026-10-01",
      periodEnd: "2026-10-31",
      hours: 3,
      source: "import",
      organizationId: ORG,
      provenance: "source",
    };
    const e = exp([entry("j1", null, "2026-10-10", 5)], [], [period]);
    expect(e.hours).toMatchObject({ total: 8, mayOverlap: 3, range: { min: 5, max: 8 } });
  });

  it("a personal entry that names another project is other work: precise; the same or no project stays a range", () => {
    const against = (project: string | null) =>
      exp([entry("j1", null, "2026-11-02", 6, { project })], [day("d1", "2026-11-02", 8, { project: "p-b" })]).hours;
    expect(against("p-a")).toMatchObject({ total: 14, mayOverlap: 0, range: null });
    expect(against("p-b")).toMatchObject({ total: 14, range: { min: 8, max: 14 } });
    expect(against(null)).toMatchObject({ total: 14, range: { min: 8, max: 14 } });
  });

  it("the lower end never takes the person's own hours away: what the cap already removed is not removed again", () => {
    const e = exp(
      [entry("j1", null, "2026-11-02", 16), entry("j2", CTX, "2026-11-03", 16)],
      [],
      [period("per", "2026-11-02", "2026-11-03", 8, "org-b")],
    );
    expect(e.hours).toMatchObject({ total: 32, journal: 32, mayOverlap: 0, range: null });
  });

  it("a personal journal day with no organization record that day stays precise", () => {
    const e = exp([entry("j1", null, "2026-11-02", 6)], [day("d1", "2026-11-04", 8)]);
    expect(e.hours).toMatchObject({ total: 14, mayOverlap: 0, range: null });
  });
});

describe("learning, work and other professional activity apart (H3)", () => {
  it("each line carries its category; the three add up to the total", () => {
    const e = exp(
      [entry("j1", CTX, "2026-11-02", 8), entry("j2", CTX_STUDY, "2026-11-03", 3), entry("j3", CTX_OWN, "2026-11-04", 2)],
      [day("d1", "2026-11-05", 4, { org: "org-school", activityKind: "practice" }), day("d2", "2026-11-06", 1, { org: "org-v", activityKind: "volunteering" })],
    );
    expect(e.hours?.byCategory).toEqual({ learning: 7, work: 8, other: 3 });
    const c = e.hours!.byCategory;
    expect(c.learning + c.work + c.other).toBe(e.hours!.total);
  });

  it("the category vocabulary follows relationship_types and the import's activity kinds", () => {
    expect(activityCategoryOfRelationship("student")).toBe("learning");
    expect(activityCategoryOfRelationship("intern")).toBe("learning");
    expect(activityCategoryOfRelationship("owner")).toBe("work");
    expect(activityCategoryOfRelationship("manager")).toBe("work");
    expect(activityCategoryOfRelationship("volunteer")).toBe("other");
    expect(activityCategoryOfRelationship("employee")).toBe("work");
    expect(activityCategoryOfRelationship(null)).toBe("work");
    expect(activityCategoryOfKind("training")).toBe("learning");
    expect(activityCategoryOfKind("apprenticeship")).toBe("learning");
    expect(activityCategoryOfKind("volunteering")).toBe("other");
    expect(activityCategoryOfKind("work")).toBe("work");
    expect(activityCategoryOfKind(null)).toBe("work");
  });
});

describe("helpers", () => {
  it("clock overlap reads HH:MM spans, past midnight included", () => {
    expect(clockOverlapHours([{ start: "08:00", end: "12:00" }], [{ start: "10:00", end: "14:00" }])).toBe(2);
    expect(clockOverlapHours([{ start: "22:00", end: "02:00" }], [{ start: "23:00", end: "01:00" }])).toBe(2);
    expect(clockOverlapHours([{ start: "08:00", end: "12:00" }], [{ start: "12:00", end: "14:00" }])).toBe(0);
  });
  it("similar duration: within half an hour or a fifth of the larger", () => {
    expect(similarDuration(8, 7.5)).toBe(true);
    expect(similarDuration(10, 8)).toBe(true);
    expect(similarDuration(8, 3)).toBe(false);
  });
});

describe("labels: the total is professional activity time, never work hours (H3)", () => {
  // The twelve catalogs with a root file: every one carries the new labels
  // (no locale exempted, no English fallback for them).
  const LOCALES = ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"];
  const read = (p: string) => JSON.parse(readFileSync(join(__dirname, "../../messages", p), "utf8"));
  it("every catalog carries the total, range, category and source labels", () => {
    for (const loc of LOCALES) {
      const exp = read(`${loc}/journal.json`).intelligence?.experience;
      expect(exp, `${loc} journal.intelligence.experience`).toBeTruthy();
      for (const k of ["totalLabel", "categoryLearning", "categoryWork", "categoryOther", "mayOverlap", "rangeValue", "totalSourceRange", "totalSourceRangeConfirmed"]) {
        expect(typeof exp[k] === "string" && exp[k].length > 0, `${loc} journal.intelligence.experience.${k}`).toBe(true);
      }
      expect(exp.rangeValue, `${loc} rangeValue`).toContain("{min}");
      expect(exp.rangeValue, `${loc} rangeValue`).toContain("{max}");
      expect(exp.totalSourceRangeConfirmed, `${loc} totalSourceRangeConfirmed`).toContain("{confirmed}");
      expect(exp.notCounted.probable_same_work, `${loc} probable_same_work`).toBeTruthy();
      expect(exp.notCounted.same_time_as_journal, `${loc} same_time_as_journal`).toBeTruthy();
      const root = read(`${loc}.json`);
      const range = root.cvExport.professionalExperienceTotalRange;
      for (const v of ["{min}", "{max}", "{hours}", "{journal}", "{organization}"]) {
        expect(range, `${loc} cvExport.professionalExperienceTotalRange ${v}`).toContain(v);
      }
      expect(root.cvExport.professionalExperienceMayOverlap, `${loc} old key removed`).toBeUndefined();
      if (loc !== "en") {
        const en = read("en.json").cvExport.professionalExperienceTotalRange;
        expect(range, `${loc} translated, not English`).not.toBe(en);
      }
    }
  });
  it("the English totals say professional activity, not work hours or experience", () => {
    const en = read("en.json");
    const enJournal = read("en/journal.json").intelligence.experience;
    for (const s of [enJournal.totalLabel, en.playerCard.identity.experienceTotal, en.cvExport.premium.facts.experienceTotal, en.cvExport.professionalExperienceTotal]) {
      expect(s.toLowerCase()).toContain("professional activity");
      expect(s.toLowerCase()).not.toContain("work hours");
    }
  });
  it("a range never claims that every activity was counted once", () => {
    const en = read("en.json").cvExport.professionalExperienceTotalRange.toLowerCase();
    const enJournal = read("en/journal.json").intelligence.experience;
    for (const s of [en, enJournal.totalSourceRange.toLowerCase(), enJournal.totalSourceRangeConfirmed.toLowerCase()]) {
      expect(s).not.toContain("counted once");
    }
  });
});

describe("every surface shows the same range (PR #4021 review)", () => {
  const src = (p: string) => readFileSync(join(__dirname, "../..", p), "utf8");
  it("the printable CV says the range sentence instead of the counted-once total, and its chart total is the range", () => {
    const cv = src("app/[locale]/cv/page.tsx");
    expect(cv).toContain('t("professionalExperienceTotalRange"');
    expect(cv).not.toContain("professionalExperienceMayOverlap");
    // The counted-once sentence is the branch WITHOUT a range.
    expect(cv).toMatch(/experienceTotal\.range\s*\?\s*t\("professionalExperienceTotalRange"[\s\S]*?:\s*t\("professionalExperienceTotal"/);
    // The evidence-mix chart total reads the same range.
    expect(cv).toContain("totalValue={hoursRangeText(experience?.hours?.range?.min, ");
    // The premium fact reads the same range.
    expect(cv).toContain("value: hoursRangeText(experience.hours.range?.min, experience.hours.total, ");
  });
  it("the Work in numbers total drops the counted-once source line when it is a range", () => {
    const scale = src("components/app/work-in-numbers/experience-scale.tsx");
    expect(scale).toMatch(/total\?\.range\s*\?\s*confirmedWords !== null\s*\?\s*t\("experience\.totalSourceRangeConfirmed"/);
  });
});

describe("the 16-hour cap and its formula are untouched (OI-149, owner 2026-12-05)", () => {
  it("MAX_HOURS_PER_CALENDAR_DAY stays 16 and the capacity code is the pinned one", () => {
    expect(MAX_HOURS_PER_CALENDAR_DAY).toBe(16);
    const src = readFileSync(join(__dirname, "hours-ledger.ts"), "utf8");
    expect(src).toContain("export const MAX_HOURS_PER_CALENDAR_DAY = 16;");
    expect(src).toContain("const capacity = segDays * MAX_HOURS_PER_CALENDAR_DAY;");
    expect(src).toContain('shares.push({ line, share, reducible: basisOf(line) !== "actual" });');
    expect(src).toContain('export const HOURS_LEDGER_VERSION = "hours-ledger/2026-10-24.v1";');
  });
});
