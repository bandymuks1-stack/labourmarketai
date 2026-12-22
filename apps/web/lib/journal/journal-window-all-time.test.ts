import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown> & { id: string };
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  failRange: null as string | null,
  ledgerReads: 0,
  /** Rows answered twice, as when an entry is written between two pages. */
  shift: 0,
}));

vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () => ({ ok: true, organizationId: "org" }),
}));
vi.mock("@/lib/work-hours/allocations", () => ({
  getAllocationsForRange: async () => {
    db.ledgerReads += 1;
    return { kind: "needs-migration" };
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      let rows = [...(db.tables[table] ?? [])];
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          rows = rows.filter((r) => r[column] === value);
          return query;
        },
        is: (column: string, value: null) => {
          rows = rows.filter((r) => (r[column] ?? null) === value);
          return query;
        },
        in: (column: string, values: readonly unknown[]) => {
          rows = rows.filter((r) => values.includes(r[column]));
          return query;
        },
        order: () => {
          rows.sort((a, b) => a.id.localeCompare(b.id));
          return query;
        },
        range: async (from: number, to: number) =>
          db.failRange === table ? { data: null, error: { message: "no" } } : { data: rows.slice(Math.max(0, from - db.shift), Math.max(0, from - db.shift) + to - from + 1), error: null },
      };
      return query;
    },
  }),
}));

import { ALL_TIME_START_ISO, getJournalWindowReport } from "./journal-window-report";
import { journalReportHref } from "./journal-report-href";
import { summarizeOrganizationJournal, type OrganizationJournalRow } from "@/lib/organization-evidence/organization-journal";

/**
 * Owner order 2026-12-22: a figure opens the records it is made of. The
 * organization's all-time hours and a project's evidence counts open the
 * journal report over all time, one project or one person.
 */
const TODAY = "2026-12-22";
const entry = (
  id: string,
  over: { worker?: string; day?: string; hours?: number; project?: string; context?: string; approved?: boolean; corrects?: string } = {},
): Row => ({
  id,
  worker_id: over.worker ?? "w1",
  created_at: `${over.day ?? "2024-03-05"}T10:00:00Z`,
  project_id: over.project ?? null,
  engagement_context_id: over.context ?? "ctx-1",
  correction_of: over.corrects ?? null,
  superseded_by: null,
  deleted_at: null,
  subject: { profile_id: "p1", display_name: "Ona" },
  workers: { profile_id: "p1", display_name: "Ona" },
  journal_entry_confirmations: over.approved
    ? [{ confirmation_scope: { decision: "approved" }, created_at: "2024-03-06T10:00:00Z", confirmer_role: "manager", confirmer_id: "boss" }]
    : [],
  journal_entry_metrics: [
    { metric_slug: "work_date", value_text: over.day ?? "2024-03-05", value_numeric: null, unit_slug: null, source: "worker_input" },
    ...(over.hours === undefined
      ? []
      : [{ metric_slug: "fragment_time", value_text: "1", value_numeric: over.hours, unit_slug: "hours", source: "worker_input" }]),
  ],
});

const read = (opts: Parameters<typeof getJournalWindowReport>[2] = {}) =>
  getJournalWindowReport("all", TODAY, { workTime: true, ...opts });
async function applied(opts: Parameters<typeof getJournalWindowReport>[2] = {}) {
  const report = await read(opts);
  if (!report.applied) throw new Error("expected a report");
  return report;
}

beforeEach(() => {
  db.failRange = null;
  db.ledgerReads = 0;
  db.shift = 0;
  db.tables = {
    engagement_contexts: [
      { id: "ctx-1", organization_id: "org", journal_review_enabled: true },
      { id: "ctx-off", organization_id: "org", journal_review_enabled: false },
      { id: "ctx-else", organization_id: "other", journal_review_enabled: true },
    ],
    journal_entries: [
      entry("e1", { hours: 8, day: "2019-05-02", project: "prj", approved: true }),
      entry("e2", { hours: 4, day: "2024-03-05", project: "prj", worker: "w2" }),
      entry("e3", { hours: 6, day: "2024-03-07" }),
      entry("e4", { day: "2024-04-01", context: "ctx-off" }),
      entry("e5", { hours: 5, day: "2024-03-07", corrects: "e3" }),
      entry("x1", { hours: 100, context: "ctx-else" }),
    ],
  };
});

describe("all time", () => {
  it("holds every counted entry of the organization, however old, and nobody else's", async () => {
    const report = await applied();
    expect(report.window).toEqual({ key: "all", startIso: ALL_TIME_START_ISO, endIso: TODAY });
    expect(report.totals.entries).toBe(4);
    expect(report.totals.work?.hours).toBe(17);
    expect(report.records).toBeUndefined();
    expect(db.ledgerReads).toBe(0);
  });

  it("adds up to the figure it was opened from", async () => {
    const own = db.tables.journal_entries!.filter((r) => r.engagement_context_id !== "ctx-else");
    const figure = summarizeOrganizationJournal(own as unknown as OrganizationJournalRow[], TODAY);
    const { totals } = await applied();
    expect(totals).toMatchObject({ entries: figure.entries, workers: figure.people });
    expect(totals.work?.hours).toBe(figure.hours);
    expect(figure.confirmedHours).toBe(8);
    expect(totals.work?.confirmedHours).toBe(8);
    const confirmed = await applied({ confirmedOnly: true });
    expect(confirmed.totals).toMatchObject({ entries: 1, confirmed: 1 });
    expect(confirmed.totals.work?.hours).toBe(8);
  });

  it("is read to the end, not to the first page", async () => {
    db.tables.journal_entries = Array.from({ length: 1201 }, (_, i) => entry(`n${String(i).padStart(5, "0")}`, { hours: 1 }));
    expect((await applied()).totals.entries).toBe(1201);
  });

  it("an entry answered on two pages is counted once", async () => {
    db.tables.journal_entries = Array.from({ length: 1500 }, (_, i) => entry(`n${String(i).padStart(5, "0")}`, { hours: 1 }));
    db.shift = 1;
    expect((await applied()).totals.entries).toBe(1500);
    expect((await applied({ workerId: "w1" })).records).toHaveLength(1500);
  });

  it("has one ceiling for the whole read, not one per group of engagements", async () => {
    db.tables.engagement_contexts = Array.from({ length: 101 }, (_, i) => ({ id: `ctx-${String(i).padStart(3, "0")}`, organization_id: "org", journal_review_enabled: true }));
    const light = (i: number, context: string) => ({ id: `n${i}`, worker_id: "w1", created_at: "2024-03-05T10:00:00Z", engagement_context_id: context, journal_entry_metrics: [], journal_entry_confirmations: [] });
    db.tables.journal_entries = Array.from({ length: 20_500 }, (_, i) => light(i, i < 10_500 ? "ctx-000" : "ctx-100"));
    expect(await read()).toEqual({ applied: false, reason: "error" });
  });

  it.each(["journal_entries", "engagement_contexts"])("says it could not be read when %s fails, never a smaller total", async (table) => {
    db.failRange = table;
    expect(await read()).toEqual({ applied: false, reason: "error" });
  });
});

describe("one project, one person", () => {
  it("the project's own entries only", async () => {
    const report = await applied({ recordedOnProjectId: "prj" });
    expect(report.workers.map((w) => [w.workerId, w.entries])).toEqual(expect.arrayContaining([["w1", 1], ["w2", 1]]));
    expect(report.totals).toMatchObject({ entries: 2 });
    expect(report.totals.work?.hours).toBe(12);
  });

  it("another organization's people on the same project stay out, whoever manages both", async () => {
    db.tables.journal_entries!.push(entry("x2", { hours: 7, project: "prj", context: "ctx-else", worker: "w9" }));
    const report = await applied({ recordedOnProjectId: "prj" });
    expect(report.workers.map((w) => w.workerId).sort()).toEqual(["w1", "w2"]);
    expect(report.totals.work?.hours).toBe(12);
    db.tables.engagement_contexts = [];
    expect((await applied({ recordedOnProjectId: "prj" })).totals.entries).toBe(0);
  });

  it("one person's entries line by line, newest first, with what was decided and never the text", async () => {
    const report = await applied({ workerId: "w1" });
    expect(report.records?.map((r) => [r.id, r.day, r.work.hours, r.review])).toEqual([
      ["e4", "2024-04-01", 0, "not_enabled"],
      ["e5", "2024-03-07", 5, "awaiting"],
      ["e1", "2019-05-02", 8, "confirmed"],
    ]);
    expect(report.records).toHaveLength(report.totals.entries);
    expect(Object.keys(report.records![0]!).sort()).toEqual(["day", "id", "review", "work"]);
  });
});

describe("the figures lead there", () => {
  const src = (p: string) => readFileSync(join(__dirname, "../..", p), "utf8");

  it("one address for every door", () => {
    expect(journalReportHref({ organizationId: null, window: "all" })).toBe("/dashboard/reports?view=journal&journalWindow=all#journal");
    expect(journalReportHref({ organizationId: "org", window: "all", recordedOn: "p", personId: "w", confirmed: true })).toBe(
      "/dashboard/reports?view=journal&journalWindow=all&recordedOn=p&person=w&entries=confirmed&org=org#journal",
    );
  });

  it("a project's evidence and hours, for the organization whose entries the report lists", () => {
    const page = src("app/[locale]/dashboard/projects/[id]/operations/page.tsx");
    expect(page).toMatch(
      /const entriesListed =\s*employer\?\.ok === true &&\s*projectOrgId === employer\.organizationId &&\s*evidence\.entriesOrganizationId === employer\.organizationId;/,
    );
    expect(page).toMatch(/\{entriesListed && evidence\.entryCount > 0 \? \(\s*<Link href=\{entriesHref\(\)/);
    expect(page).toContain('data-testid="ops-centre-hours-journaled-open"');
    expect(page).toContain("<Link href={entriesHref(true)");
    const card = src("components/app/workspace/project-result.tsx");
    expect(card).toContain('pulse.evidenceListedIn && pulse.evidenceEntries > 0 ? journalReportHref({ organizationId: pulse.evidenceListedIn, window: "all", recordedOn: projectId })');
    expect(src("lib/projects/project-workspace.ts")).toMatch(
      /stadium\.ops\.project\.organizationId === ctx\.organizationId && gallery\.entriesOrganizationId === ctx\.organizationId\s*\? ctx\.organizationId\s*: null/,
    );
    expect(card).toContain("`${projectRoute(projectId)}#project-gallery`");
  });

  it("a project's evidence figure names the one organization whose entries it holds, or none", async () => {
    const { getProjectGallerySummary } = await import("./project-gallery");
    const recorded = (id: string, organization: string | null): Row => ({
      id, project_id: "prj", correction_of: null, context: organization === null ? null : { organization_id: organization },
    });
    db.tables.journal_entries = [recorded("a", "org"), recorded("b", "org")];
    expect(await getProjectGallerySummary("prj")).toMatchObject({ entryCount: 2, entriesOrganizationId: "org" });
    for (const other of ["other", null]) {
      db.tables.journal_entries = [recorded("a", "org"), recorded("b", other)];
      expect(await getProjectGallerySummary("prj")).toMatchObject({ entryCount: 2, entriesOrganizationId: null });
    }
  });

  it("the report shows another organization's project as unreadable, never as everybody's", () => {
    expect(src("app/[locale]/dashboard/reports/page.tsx")).toMatch(
      /recordedOn\s*\? project && project\.project\.organizationId === currentOrg\s*\? windowReport\s*: \{ applied: false, reason: "error" \}/,
    );
  });

  it("the organization's own hours, only while it is the active one", () => {
    const history = src("components/app/organization/company-work-history.tsx");
    expect(history).toContain("(await isActiveOrganization(load.organizationId))");
    expect(history).toContain('const entriesHref = listedIn ? journalReportHref({ organizationId: listedIn, window: "all" }) : undefined;');
  });
});
