import { readFileSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The work-acceptance act: confirmed hours only, each once, and what is left
 * out said on it. The reads are faked at their own doors; the counting rule,
 * the sheet and the route are the real ones.
 */
vi.mock("server-only", () => ({}));
let manages: boolean;
let clients: { data: { name: string }[] | null; error: { code: string } | null };
const readCrewHours = vi.fn();
/** What the database holds: the tables under the caller's RLS, and the answer of
 *  `project_team_journal_hour_rows_v1`. */
type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let teamDoor: { data: Row[] | null; error: { code: string } | null };
let failing: string | null;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "manager" } } }) },
    rpc: async () => teamDoor,
    from: (table: string) => {
      const tests: ((r: Row) => boolean)[] = [];
      const q: Record<string, unknown> = {};
      const filter = (f: (r: Row) => boolean) => (tests.push(f), q);
      for (const m of ["select", "order"]) q[m] = () => q;
      q.eq = (c: string, v: unknown) => filter((r) => r[c] === v);
      q.is = (c: string, v: unknown) => filter((r) => (r[c] ?? null) === v);
      q.in = (c: string, v: unknown[]) => filter((r) => v.includes(r[c]));
      q.limit = async () => clients;
      q.range = async (from: number, to: number) =>
        failing === table
          ? { data: null, error: { code: "57014" } }
          : { data: (tables[table] ?? []).filter((r) => tests.every((t) => t(r))).slice(from, to + 1), error: null };
      return q;
    },
  }),
}));
vi.mock("@/lib/projects/project-manage-authority", () => ({ callerManagesProject: async () => manages }));
vi.mock("@/lib/projects/operations", () => ({
  getProjectOperations: async (id: string) => ({ project: { id, title: "=Krantinė" }, workers: [] }),
}));
vi.mock("@/lib/projects/responsible", () => ({ getProjectManageFacts: async () => ({ organizationId: "org" }) }));
vi.mock("@/lib/objects/objects", () => ({ listWorkObjectIdsForProject: async () => ({ kind: "ok", ids: [] }) }));
vi.mock("@/lib/work-hours/crew-hours-read", async (original) => ({
  ...(await original<typeof import("@/lib/work-hours/crew-hours-read")>()),
  readCrewHours: (...a: unknown[]) => readCrewHours(...a),
}));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: async () => ({ todayIso: "2026-12-21" }) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k }));

import { GET } from "@/app/[locale]/dashboard/projects/[id]/operations/report/route";
import { deriveEntryWorkTime } from "@/lib/journal/work-time";
import type { ReviewResult } from "@/lib/journal/review-status";
import { getProjectHoursSideBySide } from "@/lib/projects/project-hours";
import { readAcceptanceAct } from "@/lib/work-hours/acceptance-act-read";
import { buildAcceptanceAct, type TeamActEntry } from "@/lib/work-hours/acceptance-act";
import type { CrewHoursRow } from "@/lib/work-hours/crew-hours";

const row = (p: Partial<CrewHoursRow> = {}): CrewHoursRow => ({
  workerId: "w1",
  workerName: "Šarūnas Žukas",
  day: "2026-12-01",
  site: "Kranto g. 5",
  project: "Krantinė",
  projectId: "p1",
  hours: 8,
  dayUnits: 0,
  confirmation: "approved",
  source: "company",
  notCounted: null,
  recordIds: [],
  ...p,
});
const teamEntry = (
  hours: number | null,
  review: ReviewResult,
  recordIds: string[] = [],
  workerId: string | null = null,
): TeamActEntry => ({
  workerId,
  review,
  recordIds,
  work: deriveEntryWorkTime({
    entryId: "t",
    createdAt: "2026-12-02T18:00:00Z",
    metrics: hours === null ? [] : [{ metric_slug: "quantity", value_text: null, value_numeric: hours, unit_slug: "hours" }],
  }),
});
const NONE = { hours: 0, dayUnits: 0 };
const act = (...rows: CrewHoursRow[]) => buildAcceptanceAct("p1", rows, []);

describe("what the act counts", () => {
  it("adds only confirmed hours of this project, and says the unconfirmed ones", () => {
    const a = act(
      row(),
      row({ workerId: "w2", hours: 7.5 }),
      row({ day: "2026-12-02", hours: 4 }),
      row({ day: "2026-12-03", confirmation: "awaiting", hours: 5 }),
      row({ day: "2026-12-03", confirmation: "recorded", hours: 2 }),
      row({ day: "2026-12-04", confirmation: "returned", hours: 1 }),
      row({ day: "2026-12-05", confirmation: "rejected", notCounted: "rejected", hours: 9 }),
      row({ projectId: "p2", hours: 6 }),
      row({ projectId: null, hours: 6 }),
    );
    expect(a.lines).toEqual([
      { day: "2026-12-01", site: "Kranto g. 5", people: 2, hours: 15.5, dayUnits: 0 },
      { day: "2026-12-02", site: "Kranto g. 5", people: 1, hours: 4, dayUnits: 0 },
    ]);
    expect(a.total).toEqual({ hours: 19.5, dayUnits: 0 });
    expect(a.leftOut).toEqual({ unconfirmed: { hours: 8, dayUnits: 0 }, otherConfirmed: NONE, withoutDuration: 0 });
  });

  it("an entry beside the organization's own record of that day on the project is one work, not two", () => {
    const entry = { source: "journal", site: "", notCounted: "companyRecord" } as const;
    const both = act(row(), row({ ...entry }));
    expect(both.total.hours).toBe(8);
    expect(both.leftOut.otherConfirmed).toEqual(NONE);
    // Unconfirmed beside the record: already answered, not a second "8 h".
    expect(act(row(), row({ ...entry, confirmation: "awaiting" })).leftOut.unconfirmed).toEqual(NONE);
    // The record itself is unconfirmed: neither is added, and both facts are said.
    const doubt = act(row({ confirmation: "recorded" }), row({ ...entry }));
    expect(doubt.lines).toEqual([]);
    expect(doubt.leftOut).toMatchObject({ unconfirmed: { hours: 8 }, otherConfirmed: { hours: 8 } });
    // The record is of another project: this project's entry is left out, never silently.
    const elsewhere = act(row({ projectId: "p2" }), row({ ...entry, hours: 3 }));
    expect(elsewhere.lines).toEqual([]);
    expect(elsewhere.leftOut.otherConfirmed).toMatchObject({ hours: 3 });
    expect(act(row({ projectId: "p2" }), row({ ...entry, confirmation: "awaiting" })).leftOut.unconfirmed)
      .toMatchObject({ hours: 8 });
  });

  it("work without a duration is counted as entries, and day units stay days", () => {
    const a = act(row({ hours: null }), row({ day: "2026-12-02", hours: null, dayUnits: 1 }));
    expect(a.lines).toHaveLength(1);
    expect(a.total).toEqual({ hours: 0, dayUnits: 1 });
    expect(a.leftOut.withoutDuration).toBe(1);
  });

  it.each<[string, CrewHoursRow[], TeamActEntry[]]>([
    ["unconfirmed", [row({ source: "journal", confirmation: "awaiting", hours: null })], []],
    [
      "confirmed, beside an unconfirmed company record",
      [
        row({ confirmation: "recorded", hours: 2 }),
        row({ source: "journal", notCounted: "companyRecord", hours: null }),
      ],
      [],
    ],
    ["a team's, confirmed", [], [teamEntry(null, "approved")]],
    ["a team's, unconfirmed", [], [teamEntry(null, "submitted")]],
  ])("a left-out entry without a duration is said, not read as 0 h: %s", (_name, rows, team) => {
    const a = buildAcceptanceAct("p1", [row({ day: "2026-12-05" }), ...rows], team);
    expect(a.total.hours).toBe(8);
    expect(a.leftOut.withoutDuration).toBe(1);
  });

  it("unread entries of other workspaces leave every figure of the left-out work unknown", () => {
    expect(buildAcceptanceAct("p1", [row()], null).leftOut).toEqual({
      unconfirmed: null,
      otherConfirmed: null,
      withoutDuration: null,
    });
  });

  it("an entry the company's record points at is that record's work, on whatever day", () => {
    const record = row({ day: "2026-12-02", recordIds: ["a1"] });
    const entry = row({ source: "journal", site: "", notCounted: "companyRecord", recordIds: ["a1"] });
    const both = act(record, entry);
    expect(both.total.hours).toBe(8);
    expect(both.leftOut).toEqual({ unconfirmed: NONE, otherConfirmed: NONE, withoutDuration: 0 });
    expect(act(record, { ...entry, confirmation: "awaiting" }).leftOut.unconfirmed).toEqual(NONE);
    expect(buildAcceptanceAct("p1", [record], [teamEntry(8, "approved", ["a1"])]).leftOut.otherConfirmed).toEqual(NONE);
    // The record is not in this act (another period), or is not confirmed: said.
    expect(act(row({ day: "2026-12-02" }), entry).leftOut.otherConfirmed?.hours).toBe(8);
    expect(act({ ...record, confirmation: "recorded" }, entry).leftOut.otherConfirmed?.hours).toBe(8);
  });

  describe("hours of an entry beyond the company's record of that person's day", () => {
    const entry = (hours: number | null, p: Partial<CrewHoursRow> = {}) =>
      row({ source: "journal", site: "", notCounted: "companyRecord", hours, ...p });
    const said = (a: ReturnType<typeof act>) => [
      a.total.hours,
      a.leftOut.otherConfirmed?.hours,
      a.leftOut.unconfirmed?.hours,
      a.leftOut.withoutDuration,
    ];

    it("confirmed 8 h beside a record of 4 h: 4 h counted, the other 4 h said", () => {
      expect(said(act(row({ hours: 4 }), entry(8)))).toEqual([4, 4, 0, 0]);
      // By person and day: two entries and two records are compared as sums.
      expect(said(act(row({ hours: 4 }), row({ site: "B", hours: 2 }), entry(5), entry(2.25)))).toEqual([6, 1.25, 0, 0]);
      // Also when the record points at the entry from another day.
      const record = row({ day: "2026-12-02", hours: 4, recordIds: ["a1"] });
      expect(said(act(record, entry(8, { recordIds: ["a1"] })))).toEqual([4, 4, 0, 0]);
    });

    it("a record of more hours, another person's or another day's covers nothing extra", () => {
      expect(said(act(row({ hours: 8 }), entry(4)))).toEqual([8, 0, 0, 0]);
      expect(said(act(row({ hours: 4 }), row({ workerId: "w2" }), row({ day: "2026-12-02" }), entry(8)))).toEqual([20, 4, 0, 0]);
    });

    it("unconfirmed entries are compared with what the confirmed ones left of the records", () => {
      const awaiting = { confirmation: "awaiting" } as const;
      expect(said(act(row({ hours: 4 }), entry(8, awaiting)))).toEqual([4, 0, 4, 0]);
      expect(said(act(row({ hours: 4 }), entry(3, awaiting), entry(4)))).toEqual([4, 0, 3, 0]);
      // The unconfirmed record says its own 4 h, the entry the 4 h beyond it.
      expect(said(act(row({ hours: 4, confirmation: "recorded" }), entry(8, awaiting)))).toEqual([0, 0, 8, 0]);
    });

    it("an unknown duration is no number of hours, and days are not turned into hours", () => {
      expect(said(act(row({ hours: 4 }), entry(null)))).toEqual([4, 0, 0, 0]);
      expect(act(row({ hours: 4 }), entry(null, { dayUnits: 1 })).leftOut.otherConfirmed).toEqual(NONE);
      // The record's hours are another entry's work: this one is left out, said as unknown.
      expect(said(act(row({ hours: 4 }), entry(8), entry(null)))).toEqual([4, 4, 0, 1]);
    });

    it("days an entry states beside its hours are said, unless the record has hours left for them", () => {
      const other = (...rows: CrewHoursRow[]) => act(...rows).leftOut.otherConfirmed;
      expect(other(row({ hours: 3 }), entry(3, { dayUnits: 2 }))).toEqual({ hours: 0, dayUnits: 2 });
      expect(other(row({ hours: 4 }), entry(6, { dayUnits: 1 }))).toEqual({ hours: 2, dayUnits: 1 });
      expect(other(row({ hours: 8 }), entry(3, { dayUnits: 1 }))).toEqual(NONE);
      // One recorded day answers one stated day, however many records or entries it has.
      expect(other(row({ hours: 4 }), row({ site: "B", hours: 4 }), entry(null, { dayUnits: 2 }))).toEqual({ hours: 0, dayUnits: 1 });
      expect(other(row(), entry(null, { dayUnits: 0.5 }), entry(null, { dayUnits: 0.5 }))).toEqual(NONE);
    });

    it("a record that points at an entry is that entry's work before any other's of the day", () => {
      const record = row({ hours: 4, recordIds: ["a1"] });
      const linked = { recordIds: ["a1"] };
      // The linked entry is unconfirmed: the confirmed one is the work left out.
      expect(said(act(record, entry(4, { ...linked, confirmation: "awaiting" }), entry(4)))).toEqual([4, 4, 0, 0]);
      // The linked entry states no duration, or a day: the other's hours are not lost.
      expect(said(act(record, entry(null, linked), entry(4)))).toEqual([4, 4, 0, 0]);
      expect(said(act(record, entry(4), entry(null, { ...linked, dayUnits: 1 })))).toEqual([4, 4, 0, 0]);
    });

    it("a team's readable entry is matched by person and day; an opaque one stays said", () => {
      const withTeam = (...team: TeamActEntry[]) =>
        said(buildAcceptanceAct("p1", [row({ day: "2026-12-02" })], team));
      expect(withTeam(teamEntry(8, "approved", [], "w1"))).toEqual([8, 0, 0, 0]);
      expect(withTeam(teamEntry(10, "approved", [], "w1"))).toEqual([8, 2, 0, 0]);
      expect(withTeam(teamEntry(8, "submitted", [], "w1"))).toEqual([8, 0, 0, 0]);
      expect(withTeam(teamEntry(8, "approved", [], "w2"))).toEqual([8, 8, 0, 0]);
      expect(withTeam(teamEntry(8, "approved"))).toEqual([8, 8, 0, 0]);
    });
  });
});

const ORG = "11111111-1111-4111-8111-111111111111";
const get = (query: string) =>
  GET(new Request(`https://internal:3000/lt/dashboard/projects/p1/operations/report?${query}`), {
    params: Promise.resolve({ locale: "lt", id: "p1" }),
  });
const metricsOf = (day: string, hours: number) => [
  { metric_slug: "work_date", value_text: day, value_numeric: null, unit_slug: null },
  { metric_slug: "quantity", value_text: null, value_numeric: hours, unit_slug: "hours" },
];
const confirmation = (day: string) => ({
  confirmation_scope: { action: "confirm" },
  created_at: `${day}T19:00:00Z`,
  confirmer_role: "manager",
});
/** A row of the team door: a team the caller does not manage. */
const teamRow = (id: string, day: string, hours: number, approved: boolean): Row => ({
  entry_key: id,
  correction_of_key: null,
  created_at: `${day}T18:00:00Z`,
  context_key: "c",
  confirmations: approved ? [{ ...confirmation(day), by_subject: false }] : [],
  metrics: metricsOf(day, hours),
});
/** A journal entry on the project the caller reads directly: the door leaves a
 *  team the caller manages to this read. */
const entryRow = (id: string, day: string, hours: number, approved: boolean, p: Row = {}): Row => ({
  id,
  project_id: "p1",
  worker_id: "w9",
  created_at: `${day}T18:00:00Z`,
  correction_of: null,
  engagement: { organization_id: "team", profile_id: "subject" },
  subject: null,
  journal_entry_confirmations: approved ? [{ ...confirmation(day), confirmer_id: "reviewer" }] : [],
  journal_entry_metrics: metricsOf(day, hours),
  ...p,
});
async function sheetOf(res: Response): Promise<unknown[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  const out: unknown[][] = [];
  wb.worksheets[0]!.eachRow((r) => out.push((r.values as unknown[]).slice(1)));
  return out;
}

beforeEach(() => {
  manages = true;
  clients = { data: [], error: null };
  readCrewHours.mockReset().mockResolvedValue({ status: "ok", organizationName: "Statyba, UAB", rows: [row()] });
  tables = {};
  teamDoor = { data: [], error: null };
  failing = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET operations/report?format=act", () => {
  it("is behind the project's own authority; without the format it stays the CSV report", async () => {
    manages = false;
    expect((await get("format=act")).status).toBe(403);
    expect(readCrewHours).not.toHaveBeenCalled();
    manages = true;
    expect((await get("")).headers.get("content-type")).toContain("text/csv");
    expect(readCrewHours).not.toHaveBeenCalled();
  });

  it("refuses a prepared draft for another project workspace before reading any hours", async () => {
    const result = await readAcceptanceAct("p1", { start: "2026-12-01", end: "2026-12-31" }, "other-org");
    expect(result.status).toBe("other-workspace");
    expect(readCrewHours).not.toHaveBeenCalled();
  });

  it("names the recorded parties and period, no person, and leaves the signature lines empty", async () => {
    clients = { data: [{ name: "Uostas" }], error: null };
    const res = await get("format=act&from=2026-12-31&to=2026-12-01");
    expect(readCrewHours).toHaveBeenCalledWith({ start: "2026-12-01", end: "2026-12-31" }, "org");
    expect(res.headers.get("content-disposition")).toContain('filename="work-acceptance-act-krantine-2026-12-01-2026-12-31.xlsx"');
    const rows = await sheetOf(res);
    expect(rows[0]).toEqual(["act.title"]);
    expect(rows).toContainEqual(["file.columns.project", "=Krantinė"]);
    expect(rows).toContainEqual(["act.contractor", "Statyba, UAB"]);
    expect(rows).toContainEqual(["act.customer", "Uostas"]);
    expect(rows).toContainEqual(["act.period", "2026-12-01 – 2026-12-31"]);
    expect(rows).toContainEqual(["2026-12-01", "Kranto g. 5", 1, 8, ""]);
    expect(rows).toContainEqual(["act.total", "", "", 8, ""]);
    expect(rows.filter((r) => r[0] === "act.signature")).toEqual(Array(2).fill(["act.signature", expect.stringMatching(/^_+$/)]));
    expect(JSON.stringify(rows)).not.toMatch(/Žukas|w1|act\.leftOut/);
  });

  it("no customer or several: the line is left to fill in", async () => {
    for (const data of [[], [{ name: "Uostas" }, { name: "Miestas" }]]) {
      clients = { data, error: null };
      expect(await sheetOf(await get("format=act"))).toContainEqual(["act.customer", expect.stringMatching(/^_+$/)]);
    }
  });

  it("hours a team recorded in its own workspace are said, not added; unread ones are unknown", async () => {
    teamDoor.data = [teamRow("t1", "2026-12-02", 6, true), teamRow("t2", "2026-11-02", 5, true)];
    const rows = await sheetOf(await get("format=act"));
    expect(rows).toContainEqual(["act.total", "", "", 8, ""]);
    expect(rows).toContainEqual(["act.otherConfirmed", "", "", 6, ""]);
    teamDoor.data = Array.from({ length: 1000 }, (_, i) => teamRow(`t${i}`, "2026-12-02", 1, false));
    const capped = await sheetOf(await get("format=act"));
    expect(capped).toContainEqual(["act.unconfirmed", "", "", "file.unknown"]);
    expect(capped).toContainEqual(["act.withoutDuration: file.unknown"]);
  });

  it("hours of a team the caller manages, which the team door leaves to the direct read, are said too", async () => {
    tables.journal_entries = [
      entryRow("t1", "2026-12-02", 40, true),
      entryRow("t2", "2026-12-03", 3, false),
      // Approved by the person who did the work: not a confirmation.
      entryRow("t3", "2026-12-04", 2, true, { engagement: { organization_id: "team", profile_id: "reviewer" } }),
      entryRow("t4", "2026-11-30", 9, true),
      entryRow("t5", "2026-12-05", 7, true, { project_id: "p2" }),
      // A confirmed entry and its correction are one piece of work.
      entryRow("t6", "2026-12-06", 5, true),
      entryRow("t7", "2026-12-06", 1, true, { correction_of: "t6" }),
      // The organization's own entry is already in the hours file.
      entryRow("o1", "2026-12-07", 8, true, { engagement: { organization_id: "org", profile_id: "subject" } }),
    ];
    const rows = await sheetOf(await get("format=act"));
    expect(rows).toContainEqual(["act.total", "", "", 8, ""]);
    expect(rows).toContainEqual(["act.otherConfirmed", "", "", 41, ""]);
    expect(rows).toContainEqual(["act.unconfirmed", "", "", 5, ""]);
    // The project page reads the same entries.
    const page = await getProjectHoursSideBySide("p1", "2026-12-21");
    expect(page.journaled).toMatchObject({ state: "measured", hours: 63, truncated: false });
  });

  it("a team entry past the page's first thousand is still said", async () => {
    tables.journal_entries = [
      ...Array.from({ length: 1000 }, (_, i) =>
        entryRow(`o${i}`, "2026-10-01", 1, true, { engagement: { organization_id: "org", profile_id: "s" } }),
      ),
      entryRow("t1", "2026-12-02", 6, true),
    ];
    expect(await sheetOf(await get("format=act"))).toContainEqual(["act.otherConfirmed", "", "", 6, ""]);
    expect((await getProjectHoursSideBySide("p1", "2026-12-21")).journaled).toMatchObject({ entries: 1000, truncated: true });
  });

  it("a team entry the company's confirmed record points at is not listed as left out", async () => {
    readCrewHours.mockResolvedValue({ status: "ok", organizationName: "S", rows: [row({ recordIds: ["a1"] })] });
    tables.journal_entries = [entryRow("t1", "2026-12-02", 8, true)];
    tables.work_hour_allocations = [{ id: "a1", organization_id: "org", journal_entry_id: "t1", status: "recorded" }];
    expect(JSON.stringify(await sheetOf(await get("format=act")))).not.toContain("act.leftOut");
  });

  it("a readable team entry of a person and day the company recorded is not left-out work; an opaque one is said", async () => {
    tables.journal_entries = [entryRow("t1", "2026-12-01", 8, true, { worker_id: "w1" })];
    expect(JSON.stringify(await sheetOf(await get("format=act")))).not.toContain("act.leftOut");
    tables.journal_entries = [];
    teamDoor.data = [teamRow("t1", "2026-12-01", 8, true)];
    expect(await sheetOf(await get("format=act"))).toContainEqual(["act.otherConfirmed", "", "", 8, ""]);
  });

  it("the number of entries without a duration never stands in the hours column", async () => {
    readCrewHours.mockResolvedValue({
      status: "ok",
      organizationName: "S",
      rows: [row(), row({ day: "2026-12-02", hours: null })],
    });
    const line = (await sheetOf(await get("format=act"))).filter((r) => String(r[0]).startsWith("act.withoutDuration"));
    expect(line).toEqual([["act.withoutDuration: 1"]]);
  });

  it("nothing confirmed or a failed read is no act: back to the form with the period", async () => {
    const back = async () => {
      const res = await get(`format=act&org=${ORG}&from=2026-11-01&to=2026-11-30`);
      expect(res.status).toBe(303);
      expect(res.headers.get("content-disposition")).toBeNull();
      return res.headers.get("location");
    };
    const base = `/lt/dashboard/projects/p1/operations?from=2026-11-01&to=2026-11-30&org=${ORG}`;
    readCrewHours.mockResolvedValue({ status: "ok", organizationName: "S", rows: [row({ confirmation: "awaiting" })] });
    expect(await back()).toBe(`${base}&act=empty#ops-hours`);
    readCrewHours.mockResolvedValue({ status: "other-workspace" });
    expect(await back()).toBe(`${base}#ops-hours`);
    readCrewHours.mockResolvedValue({ status: "error" });
    expect(await back()).toBe(`${base}&act=error#ops-hours`);
    readCrewHours.mockResolvedValue({ status: "ok", organizationName: "S", rows: [row()] });
    teamDoor = { data: null, error: { code: "57014" } };
    expect(await back()).toBe(`${base}&act=error#ops-hours`);
    teamDoor = { data: [], error: null };
    tables.journal_entries = [entryRow("t1", "2026-11-02", 8, true)];
    for (failing of ["journal_entries", "work_hour_allocations"]) {
      expect(await back()).toBe(`${base}&act=error#ops-hours`);
    }
    failing = null;
    clients = { data: null, error: { code: "57014" } };
    expect(await back()).toBe(`${base}&act=error#ops-hours`);
  });
});

describe("only a team's hours are confirmed", () => {
  it("there is no act", async () => {
    readCrewHours.mockResolvedValue({ status: "ok", organizationName: "S", rows: [] });
    tables.journal_entries = [entryRow("t1", "2026-12-02", 40, true)];
    expect((await get("format=act")).headers.get("location")).toContain("act=empty");
  });

  // The project page shows "Confirmed: 40 h" right above this line, so it may
  // speak only of the organization's own hours and of the act.
  it.each([
    ["lt", /^Jūsų organizacija .* įtraukti į aktą\.$/],
    ["en", /^Your organization .* added to the act\.$/],
    ["de", /^Ihre Organisation .* in das Protokoll aufgenommen werden können\.$/],
    ["pl", /^Państwa organizacja .* ująć w protokole\.$/],
    ["nl", /^Uw organisatie .* in het formulier kunnen worden opgenomen\.$/],
    ["sv", /^Din organisation .* tas med i protokollet\.$/],
    ["ru", /^У вашей организации .* включить в акт\.$/],
    ["da", /^Din organisation .* medtages i protokollen\.$/],
    ["no", /^Organisasjonen din .* tas med i protokollen\.$/],
    ["et", /^Teie organisatsioonil .* akti lisada\.$/],
    ["lv", /^Jūsu organizācijai .* iekļaut aktā\.$/],
    ["uk", /^Ваша організація .* включити до акта\.$/],
  ])("the line under the form stays true: %s", (locale, sentence) => {
    const messages = JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));
    expect(messages.reports.org.hours.act.empty).toMatch(sentence);
  });
});

it("the project's hours section holds the form of the act, for the project's own organization", () => {
  const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  const page = src("app/[locale]/dashboard/projects/[id]/operations/page.tsx");
  expect(page).toMatch(/projectOrgId === employer\.organizationId \? \(\s*<div[^>]*>\s*<CrewHoursForm/);
  const form = src("components/app/reports/crew-hours-form.tsx");
  expect(form).toContain("/operations/report`");
  expect(form).toContain('value="act"');
});
