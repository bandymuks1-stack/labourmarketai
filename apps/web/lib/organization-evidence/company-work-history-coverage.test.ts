import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyWorkHistory } from "@/components/app/organization/company-work-history";
import { loadCompanyWorkHistory } from "./company-work-history-read";

const fixture = vi.hoisted(() => ({ projects: 0, readOnly: false, completedAt: 20_000, contexts: 0, journalQueries: 0, probes: 0, failProbe: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/company/active-organization", () => ({
  withSessionWorkspacePointer: async () => ({ userId: "member" }),
  listWorkspaceMemberships: async () => [],
}));
vi.mock("./history-read-grant", () => ({
  resolveHistoryReadOrganization: async () => ({ ok: true, organizationId: "org-1", organizationName: "Fixture", readOnly: fixture.readOnly }),
}));
vi.mock("@/lib/projects/projects", () => ({ readProjectCanonicalMap: async () => ({ canonicalOf: new Map() }) }));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: async () => ({ todayIso: "2026-01-01", horizonIso: "2026-02-01" }) }));
vi.mock("./import-core", () => ({
  CLIENT_PARTY_ROLE: "client",
  PERFORMING_PARTY_ROLES: ["performer"],
  listEvidenceRecords: async () => ({ kind: "ok", records: [] }),
  listRecordIdsAttributedTo: async () => ({ kind: "ok", recordIds: [] }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "member" } } }) },
    from: (table: string) => {
      let org: string | undefined;
      let contextIds: string[] = [];
      const query = {
        select: () => query,
        eq: (field: string, value: string) => {
          if (field === "organization_id") org = value;
          return query;
        },
        neq: () => query,
        order: () => query,
        in: (field: string, ids: string[]) => {
          if (field === "engagement_context_id") contextIds = ids;
          return query;
        },
        is: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
        limit: async () => ({ data: [], error: null }),
        range: async (from: number, to: number) => {
          if (table === "journal_entries") {
            fixture.journalQueries++;
            const entry = {
              id: "entry", worker_id: "synthetic-worker", created_at: "2025-01-01T10:00:00Z",
              engagement_context_id: "0", subject: { profile_id: "synthetic-profile" }, journal_entry_confirmations: [],
              journal_entry_metrics: [{ metric_slug: "fragment_time", value_text: "1", value_numeric: 8, unit_slug: "hours", source: "worker_input" }],
            };
            return { data: contextIds.includes("0") ? [entry] : [], error: null };
          }
          if (table !== "projects" && table !== "engagement_contexts") return { data: [], error: null };
          expect(org).toBe("org-1");
          if (from === 20_000) {
            expect(to).toBe(from);
            fixture.probes++;
            if (fixture.failProbe) return { data: null, error: { message: "probe unavailable" } };
          }
          const count = table === "projects" ? fixture.projects : fixture.contexts;
          const size = Math.max(0, Math.min(to + 1, count) - from);
          const data = Array.from({ length: size }, (_, offset) => {
            const index = from + offset;
            return table === "projects"
              ? { id: String(index), title: "Test site", city: null, status: index === fixture.completedAt ? "completed" : "live", created_at: "2025-01-01" }
              : { id: String(index) };
          });
          return { data, error: null };
        },
      };
      return query;
    },
  }),
}));

beforeEach(() => {
  fixture.projects = 0;
  fixture.readOnly = false;
  fixture.completedAt = 20_000;
  fixture.contexts = 0;
  fixture.journalQueries = 0;
  fixture.probes = 0;
  fixture.failProbe = false;
});

describe("the project total on a company history", () => {
  it("opens all statuses for the resolved company, including the completed project outside the preview", async () => {
    fixture.projects = 13;
    fixture.completedAt = 12;
    const load = await loadCompanyWorkHistory("en", "Fixture");
    expect(load).toMatchObject({ kind: "ready", projects: { running: 12, completed: 1, total: 13 } });
    const html = renderToStaticMarkup(await CompanyWorkHistory({ locale: "en", organizationId: "Fixture" }));
    expect(html).toContain('href="/dashboard/projects?status=all&amp;org=org-1"');
    expect(html).not.toContain('href="/dashboard/projects"');
    expect(html.match(/data-testid="company-work-history-project"/g)).toHaveLength(12);
    expect(html).toContain('href="/dashboard/projects/9?org=org-1"');
  });

  it("keeps the history preview without sending a read-only guest to a different project list", async () => {
    fixture.projects = 13;
    fixture.readOnly = true;
    const html = renderToStaticMarkup(await CompanyWorkHistory({ locale: "en", organizationId: "org-1" }));
    expect(html).not.toContain("company-work-history-projects-all");
    expect(html).toContain("projects.counts");
    expect(html.match(/data-testid="company-work-history-project"/g)).toHaveLength(12);
  });
});

describe("company work history at the paging ceiling", () => {
  it.each([false, true])("keeps known cards when the limit is exceeded or the probe fails (failure: %s)", async (failProbe) => {
    fixture.failProbe = failProbe;
    fixture.projects = 20_001;
    fixture.contexts = 20_001;
    const load = await loadCompanyWorkHistory("en", "org-1", { projectLimit: 200 });
    expect(load).toMatchObject({ kind: "ready", projects: { truncated: true, total: 20_000 }, journal: null });
    if (load.kind !== "ready") throw new Error("expected ready history");
    expect(load.projects?.items).toHaveLength(200);
    expect(fixture.journalQueries).toBe(0);
    expect(fixture.probes).toBe(2);
    const html = renderToStaticMarkup(await CompanyWorkHistory({ locale: "en", organizationId: "org-1" }));
    expect(html).toContain("projects.limited");
    expect(html).toContain('href="/dashboard/projects?status=all&amp;org=org-1"');
    expect(html).toContain("journal.unavailable");
    expect(html).not.toContain("projects.counts");
    expect(html).not.toContain("projects.all");
  });

  it("leaves a complete journal available when only project coverage is partial", async () => {
    fixture.projects = 20_001;
    fixture.contexts = 1;
    const load = await loadCompanyWorkHistory("en", "org-1");
    expect(load).toMatchObject({ kind: "ready", projects: { truncated: true }, journal: { entries: 1, hours: 8 } });
  });

  it("retains the exact project count and positive journal history at exactly 20,000", async () => {
    fixture.projects = 20_000;
    fixture.contexts = 20_000;
    const load = await loadCompanyWorkHistory("en", "org-1");
    expect(load).toMatchObject({
      kind: "ready", projects: { truncated: false, total: 20_000 }, journal: { entries: 1, hours: 8 },
    });
    expect(fixture.probes).toBe(2);
  });

  it("still reports complete totals below the limit", async () => {
    fixture.projects = 19_999;
    fixture.contexts = 1;
    const load = await loadCompanyWorkHistory("en", "org-1");
    expect(load).toMatchObject({ kind: "ready", projects: { truncated: false, total: 19_999 }, journal: { entries: 1, hours: 8 } });
    expect(fixture.journalQueries).toBe(1);
    expect(fixture.probes).toBe(0);
  });
});
