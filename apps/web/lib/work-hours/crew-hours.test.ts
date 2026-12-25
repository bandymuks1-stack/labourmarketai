import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";

import { deriveEntryWorkTime, type WorkTimeMetricRow } from "@/lib/journal/work-time";
import { exportDisposition } from "@/lib/projects/operations-report";
import { buildXlsxTable } from "@/lib/reports/xlsx-table";
import type { WorkHourAllocation } from "@/lib/work-hours/allocations-model";
import {
  CREW_HOURS_COLUMNS,
  crewHoursCsv,
  crewHoursFilename,
  crewHoursRows,
  crewHoursTable,
  type CrewHoursInput,
  type CrewJournalEntry,
} from "@/lib/work-hours/crew-hours";

/**
 * The crew hours file: what a company pays people from. Every work hour once,
 * unknown said as unknown, each row with its confirmation.
 */

const allocation = (p: Partial<WorkHourAllocation>): WorkHourAllocation => ({
  id: "a1",
  organizationId: "org",
  workerId: "w1",
  enteredBy: "m",
  workDate: "2026-12-01",
  workObjectId: "s1",
  hours: 8,
  note: null,
  source: "manual",
  status: "recorded",
  journalEntryId: null,
  correctionOf: null,
  supersededBy: null,
  createdAt: "2026-12-01T18:00:00Z",
  ...p,
});

const entry = (
  id: string,
  day: string,
  amount: { value: number; unit: string } | null,
  p: Partial<CrewJournalEntry> = {},
): CrewJournalEntry => {
  const metric = (m: Partial<WorkTimeMetricRow> & { metric_slug: string }): WorkTimeMetricRow => ({
    value_text: null,
    value_numeric: null,
    unit_slug: null,
    ...m,
  });
  return {
    workerId: "w1",
    correctionOf: null,
    projectId: null,
    review: "submitted",
    reviewEnabled: true,
    work: deriveEntryWorkTime({
      entryId: id,
      createdAt: `${day}T18:00:00Z`,
      metrics: [
        metric({ metric_slug: "work_date", value_text: day }),
        ...(amount
          ? [metric({ metric_slug: "quantity", value_numeric: amount.value, unit_slug: amount.unit })]
          : []),
      ],
    }),
    ...p,
  };
};

const rowsOf = (p: Partial<CrewHoursInput>) =>
  crewHoursRows({
    allocations: [],
    entries: [],
    recordsOfEntries: new Map(),
    timesheets: [],
    workerNames: new Map([
      ["w1", "Šarūnas Žukas"],
      ["w2", "Adomas Balys"],
    ]),
    sites: new Map([["s1", { name: "Kranto g. 5", projectId: "p1" }]]),
    projectTitles: new Map([["p1", "Krantinė"]]),
    ...p,
  });

const table = (p: Partial<CrewHoursInput>) => crewHoursTable(rowsOf(p), (k) => k);
const col = (name: (typeof CREW_HOURS_COLUMNS)[number]) => CREW_HOURS_COLUMNS.indexOf(name);
const sum = (t: ReturnType<typeof table>) =>
  t.rows.reduce((n, r) => n + (typeof r[col("hours")] === "number" ? (r[col("hours")] as number) : 0), 0);

describe("every work hour once", () => {
  it("different days from both records add up", () => {
    const t = table({
      allocations: [allocation({})],
      entries: [entry("e1", "2026-12-02", { value: 7.5, unit: "hours" })],
    });
    expect(sum(t)).toBe(15.5);
  });

  it("a journal entry on a day the company recorded is listed and not added", () => {
    const rows = rowsOf({
      allocations: [allocation({})],
      entries: [entry("e1", "2026-12-01", { value: 8, unit: "hours" })],
    });
    expect(rows.map((r) => [r.source, r.hours, r.notCounted])).toEqual([
      ["company", 8, null],
      ["journal", 8, "companyRecord"],
    ]);
    const t = table({
      allocations: [allocation({})],
      entries: [entry("e1", "2026-12-01", { value: 8, unit: "hours" })],
    });
    expect(sum(t)).toBe(8);
    expect(t.rows[1]![col("notCountedHours")]).toBe(8);
  });

  it("an entry the company's record points at is not added on another day, nor is its correction", () => {
    const t = table({
      allocations: [allocation({ journalEntryId: "e1" })],
      recordsOfEntries: new Map([["e1", ["a1"]], ["e2", ["a1"]]]),
      entries: [
        entry("e1", "2026-12-03", { value: 8, unit: "hours" }),
        entry("e2", "2026-12-04", { value: 6, unit: "hours" }, { correctionOf: "e1" }),
      ],
    });
    expect(sum(t)).toBe(8);
  });

  it("another person's record on the same day covers nobody else", () => {
    const t = table({
      allocations: [allocation({ workerId: "w2" })],
      entries: [entry("e1", "2026-12-01", { value: 8, unit: "hours" })],
    });
    expect(sum(t)).toBe(16);
  });

  it("a rejected record is listed, not counted, and does not hide the worker's own entry", () => {
    const t = table({
      allocations: [allocation({ status: "rejected" })],
      entries: [entry("e1", "2026-12-01", { value: 7, unit: "hours" })],
    });
    expect(sum(t)).toBe(7);
    expect(t.rows.map((r) => r[col("notCountedReason")])).toEqual(["notCounted.rejected", ""]);
  });
});

describe("unknown is said, never zero", () => {
  it("no stated duration is unknown, and day units stay days", () => {
    const t = table({
      entries: [entry("e1", "2026-12-01", null), entry("e2", "2026-12-02", { value: 1, unit: "days" })],
    });
    expect(t.rows.map((r) => [r[col("hours")], r[col("days")]])).toEqual([
      ["unknown", ""],
      ["", 1],
    ]);
  });

  it("days that are not counted are still stated, beside the counted ones", () => {
    const t = table({
      allocations: [allocation({})],
      entries: [entry("e1", "2026-12-01", { value: 1, unit: "days" })],
    });
    const journal = t.rows[1]!;
    expect([journal[col("days")], journal[col("notCountedHours")], journal[col("notCountedDays")]]).toEqual(["", "", 1]);
    expect(t.rows[0]![col("notCountedDays")]).toBe("");
  });

  it("a name, site or project that could not be read is unknown; one never stated is empty", () => {
    const t = table({
      allocations: [allocation({ workerId: "gone", workObjectId: "gone" })],
      entries: [entry("e1", "2026-12-02", { value: 1, unit: "hours" }, { projectId: "gone" })],
    });
    const [own, company] = t.rows;
    expect([own![col("site")], own![col("project")]]).toEqual(["", "unknown"]);
    expect([company![col("worker")], company![col("site")], company![col("project")]]).toEqual([
      "unknown",
      "unknown",
      "unknown",
    ]);
    expect(company![col("workerId")]).toBe("gone");
  });
});

describe("confirmation", () => {
  const sheet = (status: "approved" | "submitted" | "rejected", value = 8) => ({
    status,
    lines: [
      { lineKey: "alloc:a1", value, unit: "hours" as const },
      { lineKey: "e1#entry", value, unit: "hours" as const },
    ],
  });

  it("follows the timesheet that froze the line", () => {
    const of = (s: ReturnType<typeof sheet>) =>
      rowsOf({
        allocations: [allocation({})],
        entries: [entry("e1", "2026-12-02", { value: 8, unit: "hours" })],
        timesheets: [s],
      }).map((r) => r.confirmation);
    expect(of(sheet("approved"))).toEqual(["approved", "approved"]);
    expect(of(sheet("submitted"))).toEqual(["awaiting", "awaiting"]);
    expect(of(sheet("rejected"))).toEqual(["returned", "returned"]);
    // Approved for another amount is no approval of this one.
    expect(of(sheet("approved", 6))).toEqual(["recorded", "awaiting"]);
  });

  it("follows the review of a journal entry", () => {
    const of = (p: Partial<CrewJournalEntry>) =>
      rowsOf({ entries: [entry("e1", "2026-12-02", { value: 8, unit: "hours" }, p)] })[0]!;
    expect(of({ review: "approved" }).confirmation).toBe("approved");
    expect(of({ review: "changes_requested" }).confirmation).toBe("returned");
    expect(of({ reviewEnabled: false }).confirmation).toBe("recorded");
    expect(of({ review: "rejected" })).toMatchObject({ confirmation: "rejected", notCounted: "rejected" });
  });
});

describe("the file", () => {
  it("groups people by name with their days in order", () => {
    const rows = rowsOf({
      allocations: [
        allocation({ id: "a2", workDate: "2026-12-03" }),
        allocation({ id: "a1" }),
        allocation({ id: "a3", workerId: "w2", workDate: "2026-12-09" }),
      ],
    });
    expect(rows.map((r) => `${r.workerName} ${r.day}`)).toEqual([
      "Adomas Balys 2026-12-09",
      "Šarūnas Žukas 2026-12-01",
      "Šarūnas Žukas 2026-12-03",
    ]);
  });

  it("never lets a typed name run as a formula, in CSV or Excel", async () => {
    const t = crewHoursTable(
      rowsOf({ allocations: [allocation({})], workerNames: new Map([["w1", "=HYPERLINK(1)"]]) }),
      (k) => k,
    );
    const csv = crewHoursCsv(t);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("\r\n'=HYPERLINK(1),2026-12-01,Kranto g. 5,Krantinė,8,");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await buildXlsxTable({ sheetName: "hours", ...t, createdDay: "2026-12-01" })) as unknown as ArrayBuffer,
    );
    const row = wb.worksheets[0]!.getRow(2);
    expect(row.getCell(1).type).toBe(ExcelJS.ValueType.String);
    expect(row.getCell(col("hours") + 1).value).toBe(8);
  });

  it("a long name is cut between characters, never inside one", () => {
    const range = { start: "2026-12-01", end: "2026-12-31" };
    const name = `a${"\u{20000}".repeat(60)}`;
    expect(() => exportDisposition(crewHoursFilename(name, range, "csv"))).not.toThrow();
  });

  it("is named after the organization and the period, in any script", () => {
    const range = { start: "2026-12-01", end: "2026-12-31" };
    expect(crewHoursFilename("Šiaurės statyba, UAB", range, "csv")).toBe(
      "worker-hours-siaures-statyba-uab-2026-12-01-2026-12-31.csv",
    );
    expect(exportDisposition(crewHoursFilename("Строй", range, "xlsx"))).toBe(
      "attachment; filename=\"worker-hours-2026-12-01-2026-12-31.xlsx\"; " +
        `filename*=UTF-8''worker-hours-${encodeURIComponent("строй")}-2026-12-01-2026-12-31.xlsx`,
    );
  });
});
