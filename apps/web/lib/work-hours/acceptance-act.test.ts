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
const readTeamHourRows = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "manager" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ limit: async () => clients }) }) }),
  }),
}));
vi.mock("@/lib/projects/project-manage-authority", () => ({ callerManagesProject: async () => manages }));
vi.mock("@/lib/projects/operations", () => ({
  getProjectOperations: async (id: string) => ({ project: { id, title: "=Krantinė" }, workers: [] }),
}));
vi.mock("@/lib/projects/responsible", () => ({ getProjectManageFacts: async () => ({ organizationId: "org" }) }));
vi.mock("@/lib/projects/project-hours", () => ({
  TEAM_HOUR_ROWS_LIMIT: 3,
  readTeamHourRows: () => readTeamHourRows(),
}));
vi.mock("@/lib/work-hours/crew-hours-read", () => ({ readCrewHours: (...a: unknown[]) => readCrewHours(...a) }));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: async () => ({ todayIso: "2026-12-21" }) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k }));

import { GET } from "@/app/[locale]/dashboard/projects/[id]/operations/report/route";
import { buildAcceptanceAct } from "@/lib/work-hours/acceptance-act";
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
  ...p,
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
});

const ORG = "11111111-1111-4111-8111-111111111111";
const get = (query: string) =>
  GET(new Request(`https://internal:3000/lt/dashboard/projects/p1/operations/report?${query}`), {
    params: Promise.resolve({ locale: "lt", id: "p1" }),
  });
const teamRow = (id: string, day: string, hours: number, approved: boolean) => ({
  id,
  worker_id: null,
  created_at: `${day}T18:00:00Z`,
  correction_of: null,
  subject: { profile_id: "subject" },
  journal_entry_confirmations: approved
    ? [{ confirmation_scope: { action: "confirm" }, created_at: `${day}T19:00:00Z`, confirmer_role: "manager", confirmer_id: "reviewer" }]
    : [],
  journal_entry_metrics: [
    { metric_slug: "work_date", value_text: day, value_numeric: null, unit_slug: null },
    { metric_slug: "quantity", value_text: null, value_numeric: hours, unit_slug: "hours" },
  ],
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
  readTeamHourRows.mockReset().mockResolvedValue([]);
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
    readTeamHourRows.mockResolvedValue([
      teamRow("t1", "2026-12-02", 6, true),
      teamRow("t2", "2026-11-02", 5, true),
    ]);
    const rows = await sheetOf(await get("format=act"));
    expect(rows).toContainEqual(["act.total", "", "", 8, ""]);
    expect(rows).toContainEqual(["act.otherConfirmed", "", "", 6, ""]);
    readTeamHourRows.mockResolvedValue(["2026-12-02", "2026-12-03", "2026-12-04"].map((d, i) => teamRow(`t${i}`, d, 1, false)));
    expect(await sheetOf(await get("format=act"))).toContainEqual(["act.unconfirmed", "", "", "file.unknown"]);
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
    readTeamHourRows.mockResolvedValue(null);
    expect(await back()).toBe(`${base}&act=error#ops-hours`);
    readTeamHourRows.mockResolvedValue([]);
    clients = { data: null, error: { code: "57014" } };
    expect(await back()).toBe(`${base}&act=error#ops-hours`);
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
