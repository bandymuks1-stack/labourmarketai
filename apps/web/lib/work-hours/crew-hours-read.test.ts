import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The crew hours read against a fake that applies the filters it is given:
 * only the active organization's records, the whole period, a correction from
 * outside it, and no file at all when any read fails.
 */
vi.mock("server-only", () => ({}));
let active: unknown;
vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyContext: async () => active,
}));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let failing: string | null = null;

const at = (row: Row, path: string): unknown =>
  path.split(".").reduce<unknown>((v, k) => (v as Row | null | undefined)?.[k], row);

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "manager" } } }) },
    from: (table: string) => {
      const tests: ((r: Row) => boolean)[] = [];
      const q: Record<string, unknown> = {};
      const filter = (f: (r: Row) => boolean) => {
        tests.push(f);
        return q;
      };
      const all = ["select", "order", "or", "not", "neq"];
      for (const m of all) q[m] = () => q;
      q.eq = (c: string, v: unknown) => filter((r) => at(r, c) === v);
      q.is = (c: string, v: unknown) => filter((r) => (at(r, c) ?? null) === v);
      q.in = (c: string, v: unknown[]) => filter((r) => v.includes(at(r, c)));
      q.gte = (c: string, v: string) => filter((r) => String(at(r, c)) >= v);
      q.lte = (c: string, v: string) => filter((r) => String(at(r, c)) <= v);
      q.lt = (c: string, v: string) => filter((r) => String(at(r, c)) < v);
      q.range = async (from: number, to: number) =>
        failing === table
          ? { data: null, error: { code: "57014" } }
          : {
              data: (tables[table] ?? []).filter((r) => tests.every((t) => t(r))).slice(from, to + 1),
              error: null,
            };
      return q;
    },
  }),
}));

import { readCrewHours } from "./crew-hours-read";

const DEC = { start: "2026-12-01", end: "2026-12-31" };

const entry = (id: string, day: string, hours: number, p: Row = {}): Row => ({
  id,
  worker_id: "w1",
  created_at: `${day}T18:00:00.000Z`,
  correction_of: null,
  project_id: null,
  engagement_contexts: { organization_id: "org-1", profile_id: "p1", journal_review_enabled: true },
  journal_entry_metrics: [
    { metric_slug: "work_date", value_text: day, value_numeric: null, unit_slug: null },
    { metric_slug: "quantity", value_text: null, value_numeric: hours, unit_slug: "hours" },
  ],
  journal_entry_confirmations: [],
  ...p,
});
const stated = (entryId: string, day: string): Row => ({
  id: `m-${entryId}`,
  entry_id: entryId,
  metric_slug: "work_date",
  value_text: day,
});

beforeEach(() => {
  failing = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
  active = { kind: "ok", organizationId: "org-1", organizationName: "Statyba", companyId: "c1" };
  tables = {
    workers: [{ id: "w1", first_name: "Jonas", last_name: "Jonaitis" }],
    journal_entries: [entry("e1", "2026-12-02", 8)],
    journal_entry_metrics: [stated("e1", "2026-12-02")],
  };
});

const hoursOf = async () => {
  const res = await readCrewHours(DEC);
  if (res.status !== "ok") throw new Error(res.status);
  return res.rows.map((r) => [r.day, r.hours]);
};

describe("the crew hours read", () => {
  it("reads only the active organization's entries", async () => {
    tables.journal_entries!.push(
      entry("other", "2026-12-03", 8, {
        engagement_contexts: { organization_id: "org-2", profile_id: "p1", journal_review_enabled: true },
      }),
    );
    expect(await hoursOf()).toEqual([["2026-12-02", 8]]);
  });

  it("includes work of the period that was saved later, and leaves out work of another period", async () => {
    tables.journal_entries!.push(
      entry("late", "2026-12-30", 6, { created_at: "2027-01-02T08:00:00.000Z" }),
      entry("early", "2026-11-28", 5, { created_at: "2026-12-01T08:00:00.000Z" }),
    );
    tables.journal_entry_metrics!.push(stated("late", "2026-12-30"), stated("early", "2026-11-28"));
    expect(await hoursOf()).toEqual([
      ["2026-12-02", 8],
      ["2026-12-30", 6],
    ]);
  });

  it("an entry moved out of the period by its correction is gone from it", async () => {
    tables.journal_entries!.push(
      entry("fix", "2027-01-04", 8, { correction_of: "e1", created_at: "2027-01-04T08:00:00.000Z" }),
    );
    expect(await hoursOf()).toEqual([]);
  });

  const record = (p: Row): Row => ({
    id: "a1",
    organization_id: "org-1",
    worker_id: "w1",
    work_date: "2027-01-01",
    work_object_id: "o1",
    hours_numeric: 8,
    source: "manual",
    status: "recorded",
    journal_entry_id: "e1",
    superseded_by: null,
    ...p,
  });

  it("an entry the company recorded on a day of another month is not counted in both files", async () => {
    tables.work_hour_allocations = [record({})];
    const res = await readCrewHours(DEC);
    if (res.status !== "ok") throw new Error(res.status);
    expect(res.rows.map((r) => [r.day, r.hours, r.source, r.notCounted, r.recordIds])).toEqual([
      ["2026-12-02", 8, "journal", "companyRecord", ["a1"]],
    ]);
  });

  it.each([
    ["edited twice before confirmation", { v1: { superseded_by: "v2" }, v2: { superseded_by: "e1" } }, null],
    ["edited, confirmed, then corrected", { v1: { superseded_by: "v2" }, v2: { superseded_by: null } }, "v2"],
    ["corrected twice after confirmation", { v1: {}, v2: { correction_of: "v1" } }, "v2"],
  ] as const)("a record of an earlier version covers the entry it became: %s", async (_name, old, correctionOf) => {
    tables.journal_entries = [
      entry("e1", "2026-12-02", 8, { correction_of: correctionOf }),
      ...Object.entries(old).map(([id, p]) => entry(id, "2026-11-20", 8, { ...p, deleted_at: "2026-11-21" })),
    ];
    tables.work_hour_allocations = [record({ work_date: "2026-11-20", journal_entry_id: "v1" })];
    const res = await readCrewHours(DEC);
    expect(res.status === "ok" && res.rows.map((r) => [r.day, r.notCounted])).toEqual([
      ["2026-12-02", "companyRecord"],
    ]);
  });

  it.each([{ status: "rejected" }, { superseded_by: "a2" }, { organization_id: "org-2" }])(
    "a record that does not count here (%o) leaves the entry counted",
    async (p) => {
      tables.work_hour_allocations = [record(p)];
      const res = await readCrewHours(DEC);
      expect(res.status === "ok" && res.rows.map((r) => r.notCounted)).toEqual([null]);
    },
  );

  it.each(["work_hour_allocations", "journal_entries", "journal_entry_metrics", "timesheets", "workers"])(
    "a failed %s read is an error, never a shorter file",
    async (table) => {
      failing = table;
      expect(await readCrewHours(DEC)).toEqual({ status: "error" });
    },
  );

  it("no file without a company, or for another one than the form's", async () => {
    expect(await readCrewHours(DEC, "org-2")).toEqual({ status: "other-workspace" });
    expect((await readCrewHours(DEC, "org-1")).status).toBe("ok");
    active = { kind: "none", reason: "no-company" };
    expect(await readCrewHours(DEC)).toEqual({ status: "no-company" });
  });
});
