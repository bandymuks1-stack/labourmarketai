import { readFileSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { createElement, type ReactElement, type ReactNode } from "react";
import { prerenderToNodeStream } from "react-dom/static";
import { createTranslator } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The journal report as its page renders it: whose entries, whose name, which links (owner order 2026-12-22). */
type Row = Record<string, unknown> & { id: string };
const db = vi.hoisted(() => ({
  locale: "en",
  tables: {} as Record<string, Row[]>,
  reviewable: [] as string[],
  projectWorkers: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children?: ReactNode; prefetch?: boolean }) =>
    createElement("a", { href, ...rest }, children),
}));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getTranslations: async (namespace: string) =>
    createTranslator({ locale: db.locale, messages: messages(db.locale) as never, namespace: namespace as never, onError: () => {} }),
}));
vi.mock("@/lib/auth/session-profile", () => ({ getSessionProfile: async () => ({ profile: { active_role: "company" } }) }));
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () => ({ ok: true, organizationId: "org-a" }),
  resolveEmployerCompanyContext: async () => ({ kind: "ok", organizationId: "org-a", organizationName: "A", role: "owner" }),
  isEmployerContextFailure: () => false,
}));
vi.mock("@/lib/reports/reports-hub", () => ({
  REPORT_PROJECT_STATUSES: [],
  getReportsView: async () => ({
    kind: "org", demand: {}, projects: {}, tasks: {}, documents: {}, finance: {},
    journal: { state: "ok", recorded: 1, awaitingReview: 1, confirmed: 1 },
  }),
}));
vi.mock("@/lib/projects/operations", () => ({
  getProjectOperations: async () => ({
    project: { title: "Bridge", organizationId: "org-a" },
    workers: db.projectWorkers.map((workerId) => ({ workerId })),
  }),
}));
vi.mock("@/components/app/premium/page-back", () => ({ PageBack: () => null }));
vi.mock("@/lib/leagues/organization-league-read", () => ({ readOrganizationLeague: async () => null }));
vi.mock("@/components/app/leagues/organization-league", () => ({ OrganizationLeagueView: () => null }));
vi.mock("@/components/app/reports/crew-hours-form", () => ({ CrewHoursForm: () => null }));
vi.mock("@/lib/work-hours/allocations", () => ({ getAllocationsForRange: async () => ({ kind: "needs-migration" }) }));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: async () => ({ todayIso: "2026-12-22", horizonIso: "2026-12-22" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) },
    rpc: async (name: string) => ({ data: name === "reviewable_journal_entry_ids" ? db.reviewable : null, error: null }),
    from: (table: string) => {
      let rows = [...(db.tables[table] ?? [])];
      const keep = (test: (r: Row) => boolean) => {
        rows = rows.filter(test);
        return query;
      };
      const query: Record<string, unknown> = {
        select: () => query,
        order: () => query,
        gte: () => query,
        lte: () => query,
        lt: () => query,
        limit: () => query,
        eq: (c: string, v: unknown) => (c.includes(".") ? query : keep((r) => r[c] === v)),
        is: (c: string, v: null) => keep((r) => (r[c] ?? null) === v),
        in: (c: string, v: readonly unknown[]) => keep((r) => v.includes(r[c])),
        range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (done: (r: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
      };
      return query;
    },
  }),
}));

import ReportsHubPage from "@/app/[locale]/dashboard/reports/page";

function messages(locale: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(__dirname, "../../messages", `${locale}.json`), "utf8"));
}
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ONA = id(1);
const PETRAS = id(2);
const PROJECT = id(9);
const NAMES: Record<string, string> = { [ONA]: "Ona", [PETRAS]: "Petras" };
const entry = (key: string, worker: string, context: string, over: Partial<Row> = {}): Row => ({
  id: key,
  worker_id: worker,
  created_at: "2026-03-05T10:00:00Z",
  project_id: PROJECT,
  engagement_context_id: context,
  correction_of: null,
  subject: { profile_id: `p-${worker}` },
  workers: { display_name: NAMES[worker] },
  journal_entry_confirmations: [],
  journal_entry_metrics: [
    { metric_slug: "work_date", value_text: "2026-03-05", value_numeric: null, unit_slug: null },
    { metric_slug: "fragment_time", value_text: "1", value_numeric: 8, unit_slug: "hours" },
  ],
  ...over,
});

const page = async (query: Record<string, string>) => {
  const element = (await ReportsHubPage({
    params: Promise.resolve({ locale: db.locale }),
    searchParams: Promise.resolve({ view: "journal", journalWindow: "all", ...query }),
  })) as ReactElement;
  const { prelude } = await prerenderToNodeStream(element);
  return (await text(prelude)).replaceAll("&amp;", "&").replaceAll("<!-- -->", "");
};
const part = (html: string, testId: string) => new RegExp(`<(\\w+)[^>]*data-testid="${testId}"[^>]*>.*?</\\1>`, "s").exec(html)?.[0] ?? "";

beforeEach(() => {
  db.locale = "en";
  db.reviewable = ["e1"];
  db.projectWorkers = [ONA];
  db.tables = {
    engagement_contexts: [
      { id: "ctx-ona", organization_id: "org-a", journal_review_enabled: true, profile_id: `p-${ONA}` },
      { id: "ctx-petras", organization_id: "org-a", journal_review_enabled: true, profile_id: `p-${PETRAS}` },
    ],
    workers: [ONA, PETRAS].map((w) => ({ id: w, profile_id: `p-${w}`, display_name: NAMES[w] })),
    journal_entries: [entry("e1", ONA, "ctx-ona"), entry("e2", ONA, "ctx-ona")],
  };
});

describe("one person's entries", () => {
  it("an entry waiting for review is a link only when this reader's inbox holds it", async () => {
    const html = await page({ person: ONA });
    expect(html.match(/data-testid="journal-window-record"/g)).toHaveLength(2);
    expect(html).toContain('href="/dashboard/inbox?org=org-a#inbox-entry-e1"');
    expect(html).not.toContain("inbox-entry-e2");
    expect(html.match(/>Awaiting review<\/(a|span)>/g)).toHaveLength(2);
  });

  it("a person outside the chosen project has no entries listed under 'none'", async () => {
    db.projectWorkers = [PETRAS];
    const html = await page({ project: PROJECT, person: ONA });
    expect(html).toContain('data-testid="journal-window-empty"');
    expect(html).not.toContain('data-testid="journal-window-record"');
    db.projectWorkers = [ONA];
    expect(await page({ project: PROJECT, person: ONA })).toContain('data-testid="journal-window-record"');
  });

  it("someone with nothing recorded keeps their name; somebody else's person is not named", async () => {
    expect(part(await page({ person: PETRAS }), "journal-window-narrowed")).toContain("Petras");
    db.tables.engagement_contexts!.pop();
    expect(part(await page({ person: PETRAS }), "journal-window-narrowed")).not.toContain("Petras");
  });

  it("is reached from the name cell on a narrow screen, not only from a column that scrolls away", async () => {
    const html = await page({});
    const link = new RegExp(`<a[^>]*data-testid="journal-window-entries-narrow-${ONA}"[^>]*>`).exec(html)?.[0] ?? "";
    expect(link).toContain(`person=${ONA}`);
    expect(link).toContain("lg:hidden");
    const firstCell = html.slice(html.indexOf(`data-testid="journal-window-worker-${ONA}"`)).split("</td>")[0]!;
    expect(firstCell).toContain(link);
  });
});

it("every link of the report names the organization it was read for", async () => {
  const links = [...(await page({ person: ONA, project: PROJECT })).matchAll(/href="([^"]*journalWindow=[^"]*)"/g)].map((m) => m[1]!);
  expect(links.length).toBeGreaterThan(5);
  expect(links.filter((l) => !l.includes("org=org-a"))).toEqual([]);
});

it.each(["da", "de", "en", "lt", "nl", "pl", "ru", "sv", "uk"])("%s: an all-time list is not headed by a week or a fixed window", async (locale) => {
  db.locale = locale;
  const { reports } = messages(locale) as { reports: { org: { journal: Record<string, string> }; journalWindow: { intro: string; window: Record<string, string> } } };
  const week = reports.journalWindow.window.week!.toLocaleLowerCase(locale);
  const html = await page({});
  const heading = /<h1[^>]*>(.*?)<\/h1>/.exec(html)![1]!;
  expect(heading).toBe(reports.org.journal.title);
  expect(heading.toLocaleLowerCase(locale)).not.toContain(week);
  // The seven-day figures above the list say so themselves.
  for (const key of ["recorded", "confirmed"]) expect(reports.org.journal[key]!.toLocaleLowerCase(locale)).toContain(week);
  expect(reports.journalWindow.intro).not.toMatch(/fixed calendar|festes kalender|fast kalender|vast kalender|kalendorinį langą|oknie|календарн/i);
});
