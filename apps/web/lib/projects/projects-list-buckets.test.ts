import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ProjectsPage from "../../app/[locale]/dashboard/projects/page";

vi.mock("server-only", () => ({}));

type Row = { id: string; title: string; status: string | null; created_at: string; organization_id?: string; responsible?: string; record_state?: "duplicate" };
let rows: Row[] = [];
/** When true, the WORKING (non-completed) bucket read fails. */
let failWorking = false;
/** When true, the FINISHED bucket read fails. */
let failFinished = false;
let failCount = false;
/** When set, getUser fails with this error name (and no user). */
let authErrorName: string | null = null;

/** Minimal PostgREST-like builder over `rows` for the filters the list uses. */
let extraRows: Row[] = [];
function builder(supplement = false) {
  let completed: boolean | null = null;
  let view: ((status: string | null) => boolean) | null = null;
  let limit = Infinity;
  let offset = 0;
  let head = false;
  let none = false;
  let noDuplicates = false;
  let org: string | null = null;
  let responsible: string | null = null;
  const sortBy: (keyof Row)[] = [];
  const q: Record<string, unknown> = {};
  const result = () => {
    if (failWorking && completed === false && !head) return { data: null, error: { code: "XX000" } };
    if (failFinished && completed === true && !head) return { data: null, error: { code: "XX000" } };
    let r = none ? [] : (supplement ? extraRows : rows).filter((x) =>
      completed === null ? true : completed ? x.status === "completed" : x.status !== "completed",
    );
    if (view) r = r.filter((x) => view!(x.status));
    if (noDuplicates) r = r.filter((x) => x.record_state !== "duplicate");
    if (responsible) r = r.filter((x) => x.responsible === responsible);
    if (org) r = r.filter((row) => (row.organization_id ?? "o1") === org);
    r = [...r].sort((a, b) => {
      for (const column of sortBy) {
        const d = String(b[column]).localeCompare(String(a[column]));
        if (d) return d;
      }
      return 0;
    });
    if (head && failCount) return { data: null, count: null, error: { code: "XX000" } };
    if (head) return { count: r.length, data: null, error: null };
    return {
      count: r.length,
      data: r.slice(offset, offset + limit).map((x) => ({
        id: x.id,
        title: x.title,
        city: null,
        country: null,
        status: x.status,
        responsible_profile_id: x.responsible ?? null,
        organization_id: x.organization_id ?? "o1",
        organizations: null,
      })),
      error: null,
    };
  };
  q.select = (_c: string, opts?: { head?: boolean }) => {
    head = !!opts?.head;
    return q;
  };
  q.eq = (col: string, v: string) => {
    if (col === "organization_id") org = v;
    if (col === "responsible_profile_id") responsible = v;
    if (col === "status" && v === "completed") completed = true;
    else if (col === "status") view = (s) => s === v;
    if (col === "record_state") none = true; // duplicate marker lookup: nothing marked
    return q;
  };
  q.in = () => q;
  q.neq = (col: string, v: string) => {
    if (col === "record_state" && v === "duplicate") noDuplicates = true;
    return q;
  };
  q.or = (expr: string) => {
    if (expr === "status.is.null,status.not.in.(draft,live,paused,completed)")
      view = (s) => s === null || !["draft", "live", "paused", "completed"].includes(s);
    else if (expr.startsWith("status.is.null")) completed = false;
    if (expr === "record_state.is.null,record_state.neq.duplicate") noDuplicates = true;
    return q;
  };
  q.order = (column: keyof Row, opts: { ascending: boolean }) => {
    expect(opts.ascending).toBe(false);
    sortBy.push(column);
    return q;
  };
  q.limit = (n: number) => {
    limit = n;
    return q;
  };
  q.range = (from: number, to: number) => {
    offset = from;
    limit = to - from + 1;
    return q;
  };
  q.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
  return q;
}

vi.mock("@/lib/organization-evidence/project-documented-period", () => ({ readProjectDocumentedPeriods: async () => ({ kind: "unavailable" }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () =>
        authErrorName
          ? { data: { user: null }, error: { name: authErrorName } }
          : { data: { user: { id: "u1" } }, error: null },
    },
    from: (name: string) => builder(name === "my_responsible_projects_v1"),
  }),
}));
vi.mock("@/lib/company/employer-company-context", () => ({
  isEmployerContextFailure: () => false,
  resolveEmployerCompanyContext: async () => ({ kind: "ok" }),
}));

import {
  MANAGED_PROJECTS_BUCKET_LIMIT,
  countManagedProjects,
  countManagedProjectView,
  managedProjectPageWindow,
  listManagedProjects,
  listManagedProjectsResult,
} from "./projects";

function seed(completedN: number, activeN: number) {
  rows = [];
  // completed rows are NEWER than the active ones: the old single
  // ORDER BY created_at DESC LIMIT 100 would evict every active project.
  for (let i = 0; i < activeN; i++)
    rows.push({ id: `a${i}`, title: `A${i}`, status: i % 2 ? "live" : "draft", created_at: `2026-01-${String(i + 1).padStart(2, "0")}` });
  for (let i = 0; i < completedN; i++)
    rows.push({ id: `c${i}`, title: `C${i}`, status: "completed", created_at: `2026-09-${String((i % 28) + 1).padStart(2, "0")}-${i}` });
}

describe("managed directory page boundaries", () => {
  it("uses the exact scoped total for the final page, a missing page and a failed page", () => {
    expect(managedProjectPageWindow(2, 1, 201)).toEqual({
      total: 201, range: { from: 201, to: 201, total: 201 }, hasNext: false, unavailable: false,
    });
    expect(managedProjectPageWindow(3, 0, 201)).toEqual({
      total: 201, range: null, hasNext: false, unavailable: false,
    });
    expect(managedProjectPageWindow(1, 0, 201)).toEqual({
      total: 201, range: null, hasNext: true, unavailable: true,
    });
  });
  it("keeps a full page traversable without reporting a guessed total", () => {
    expect(managedProjectPageWindow(1, 100, undefined)).toEqual({
      total: undefined, range: null, hasNext: true, unavailable: false,
    });
    expect(managedProjectPageWindow(2, 1, 200).total).toBeUndefined();
    expect(managedProjectPageWindow(2, 0, undefined)).toEqual({
      total: undefined, range: null, hasNext: false, unavailable: true,
    });
  });
});

describe("listManagedProjects active/finished buckets", () => {
  beforeEach(() => seed(0, 0));

  it("150 completed + 10 active: all 10 active are present and listed first", async () => {
    seed(150, 10);
    const list = await listManagedProjects();
    const active = list.filter((p) => p.status !== "completed");
    expect(active).toHaveLength(10);
    expect(list.slice(0, 10).every((p) => p.status !== "completed")).toBe(true);
    expect(list.filter((p) => p.status === "completed")).toHaveLength(MANAGED_PROJECTS_BUCKET_LIMIT);
  });

  it("a project with a null status counts as working, not finished", async () => {
    seed(0, 0);
    rows.push({ id: "n1", title: "N", status: null, created_at: "2026-01-01" });
    const list = await listManagedProjects();
    expect(list.map((p) => p.id)).toEqual(["n1"]);
  });

  it("the finished bucket pages: 180 historical projects are all reachable, none twice (#history)", async () => {
    seed(180, 10);
    const first = (await listManagedProjects()).filter((p) => p.status === "completed");
    const second = (await listManagedProjects({ finishedPage: 1 })).filter((p) => p.status === "completed");
    expect(first).toHaveLength(MANAGED_PROJECTS_BUCKET_LIMIT);
    expect(second).toHaveLength(180 - MANAGED_PROJECTS_BUCKET_LIMIT);
    const ids = new Set([...first, ...second].map((p) => p.id));
    expect(ids.size).toBe(180);
    // the working bucket is never paged away
    expect((await listManagedProjects({ finishedPage: 1 })).filter((p) => p.status !== "completed")).toHaveLength(10);
  });

  it("DUPLICATE rows are filtered in the query: full pages of real projects, boundaries match the count", async () => {
    seed(150, 10);
    // 40 of the finished rows are fragments marked into a canonical project
    for (const r of rows.filter((x) => x.status === "completed").slice(0, 40)) r.record_state = "duplicate";
    const first = (await listManagedProjects()).filter((p) => p.status === "completed");
    const second = (await listManagedProjects({ finishedPage: 1 })).filter((p) => p.status === "completed");
    expect(first).toHaveLength(MANAGED_PROJECTS_BUCKET_LIMIT);
    expect(second).toHaveLength(110 - MANAGED_PROJECTS_BUCKET_LIMIT);
    expect(new Set([...first, ...second].map((p) => p.id)).size).toBe(110);
  });

  it("pages tied active rows within the named organization without advancing the finished bucket", async () => {
    seed(110, 202);
    for (const row of rows) row.created_at = "2026-01-01";
    rows[0]!.record_state = "duplicate";
    rows.push({ id: "foreign", title: "Other", status: null, created_at: "2026-12-01", organization_id: "o2" });
    rows[1]!.status = null;
    const pages = await Promise.all([0, 1, 2, 3].map((activePage) =>
      listManagedProjects({ activePage, organizationId: "o1" })));
    const working = pages.map((page) => page.filter((p) => p.status !== "completed"));
    expect(working.map((page) => page.length)).toEqual([100, 100, 1, 0]);
    const expected = rows.filter((row) => row.status !== "completed" && !row.record_state && row.organization_id !== "o2")
      .map((row) => row.id).sort((a, b) => b.localeCompare(a));
    expect(working.flat().map((p) => p.id)).toEqual(expected);
    const finished = pages[0]!.filter((p) => p.status === "completed");
    expect(finished).toHaveLength(MANAGED_PROJECTS_BUCKET_LIMIT);
    for (const page of pages) expect(page.filter((p) => p.status === "completed")).toEqual(finished);
    expect(await countManagedProjects({ organizationId: "o1" })).toEqual({ active: 201, archived: 110 });
  });

  it("reports real, uncapped counts per bucket", async () => {
    seed(180, 10);
    expect(await countManagedProjects()).toEqual({ active: 10, archived: 180 });
  });
});

describe("one report figure's projects", () => {
  it("are filtered before paging, and counted by the same filter", async () => {
    // 240 active, half live: a filter after paging would show 50 of the first 100.
    seed(30, 240);
    rows.push({ id: "null", title: "N", status: null, created_at: "2025-01-01" });
    const live = await listManagedProjects({ view: "live", organizationId: "o1" });
    expect(live).toHaveLength(100);
    expect(live.every((p) => p.status === "live")).toBe(true);
    expect(await listManagedProjects({ view: "live", activePage: 1, organizationId: "o1" })).toHaveLength(20);
    expect(await countManagedProjectView("live", "o1")).toBe(120);
    expect((await listManagedProjects({ view: "other" })).map((p) => p.id)).toEqual(["null"]);
    expect(await countManagedProjectView("other", null)).toBe(1);
  });

  it("the total holds active and finished together, each once", async () => {
    seed(130, 20);
    const pages = await Promise.all([0, 1].map((activePage) => listManagedProjects({ view: "all", activePage })));
    expect(pages.map((p) => p.length)).toEqual([100, 50]);
    expect(new Set(pages.flat().map((p) => p.id)).size).toBe(150);
    expect(await countManagedProjectView("all", null)).toBe(150);
  });
});

describe("listManagedProjectsResult keeps a failed read apart from an empty list (Codex P2 on #3254)", () => {
  beforeEach(() => {
    seed(0, 3);
    failWorking = false;
    failFinished = false;
    authErrorName = null;
  });

  it("a readable list is ok with its rows", async () => {
    const r = await listManagedProjectsResult();
    expect(r.status).toBe("ok");
    expect(r.status === "ok" && r.rows.map((p) => p.id).sort()).toEqual(["a0", "a1", "a2"]);
  });

  it("no projects at all is ok with no rows — a real empty list", async () => {
    seed(0, 0);
    expect(await listManagedProjectsResult()).toEqual({ status: "ok", rows: [], finishedRead: true });
  });

  it("a failed working-list read is unavailable, never an empty ok", async () => {
    failWorking = true;
    expect(await listManagedProjectsResult()).toEqual({ status: "unavailable" });
    expect(await listManagedProjectsResult({ activePage: 2, organizationId: "o1" })).toEqual({ status: "unavailable" });
  });

  it("listManagedProjects keeps its page contract: unreadable shows nothing", async () => {
    failWorking = true;
    expect(await listManagedProjects()).toEqual([]);
  });

  it("a failed FINISHED read keeps the working rows and says the finished list was not read", async () => {
    seed(2, 1);
    failFinished = true;
    const r = await listManagedProjectsResult();
    expect(r.status === "ok" && r.rows.map((p) => p.id)).toEqual(["a0"]);
    expect(r.status === "ok" && r.finishedRead).toBe(false);
  });

  it("an auth failure is unavailable; a signed-out caller is ok with no rows", async () => {
    authErrorName = "AuthApiError";
    expect(await listManagedProjectsResult()).toEqual({ status: "unavailable" });
    expect(await listManagedProjects()).toEqual([]);
    authErrorName = "AuthSessionMissingError";
    expect(await listManagedProjectsResult()).toEqual({ status: "ok", rows: [], finishedRead: true });
  });
});

// Render the real directory and assignment form together. Only the unrelated
// work, staffing and gallery sections are stubbed; the project's scoped list and
// count use the PostgREST fixture above, including the actual failed-list path.
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const messages = JSON.parse(readFileSync(join(__dirname, "../../messages/en.json"), "utf8"));
  return {
    setRequestLocale: () => undefined,
    getTranslations: async (namespace: string) => createTranslator({ locale: "en", messages, namespace }),
  };
});
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/lib/navigation/workspace-link-gate", () => ({
  workspaceLinkGate: async () => null,
  linkedReadScopeOf: async (sp: Promise<{ org?: string }>) => (await sp).org,
  pageWorkspaceOf: async (sp: Promise<{ org?: string }>) => (await sp).org,
}));
vi.mock("@/lib/auth/session-profile", () => ({ getSessionProfile: async () => ({ profile: { active_role: "company" } }) }));
vi.mock("@/lib/auth/session-admin-signal", () => ({ getSessionIsAdmin: async () => false }));
vi.mock("@/lib/company/active-organization", () => ({ ACTIVE_WORKSPACE_COOKIE: "lm_ws", getWorkspaceContext: async () => ({ activeWorkspaceId: "o1", workspaces: [] }) }));
vi.mock("@/lib/company/company-section-labels", () => ({ readWorkObjectsLabels: async () => ({}), readCompanyGalleryLabels: async () => ({}) }));
vi.mock("@/lib/objects/objects", () => ({ getOrgWorkObjects: async () => ({ kind: "ok", rows: [] }) }));
vi.mock("@/lib/instructions/instructions", () => ({ listManagedWorkers: async () => [] }));
vi.mock("@/lib/projects/booking-engagement-workers", () => ({ listBookingEngagementWorkers: async () => ({ workers: [] }) }));
vi.mock("@/lib/projects/team-assignment", () => ({
  getAssignableTasks: async () => [], getAssignableTeams: async () => [],
  getProjectTeamAssignments: async () => ({ status: "ok", byProject: new Map() }),
}));
vi.mock("@/components/app/company-action-next-actions", () => ({ CompanyActionNextActions: () => null }));
vi.mock("@/components/app/organization/manager-scope-notice", () => ({ ManagerScopeNotice: () => null }));
vi.mock("@/components/app/arena/confirm-pulse", () => ({ ConfirmPulse: () => null }));
vi.mock("@/components/app/arena/project-map", () => ({ ProjectMap: () => null }));
vi.mock("@/components/app/project-team-assignments", () => ({ ProjectTeamAssignments: () => null }));
vi.mock("@/components/app/projects/project-square", () => ({ ProjectSquare: () => null }));
vi.mock("@/components/app/work-objects-section", () => ({ WorkObjectsSection: () => null }));
vi.mock("@/components/app/company-gallery-section", () => ({ CompanyGallerySection: () => null }));

async function renderDirectory(page: string, status?: string, org = "o1", responsibilityPage?: string) {
  const searchParams = Promise.resolve({ org: org || null, page, status, responsibilityPage });
  return renderToStaticMarkup(await ProjectsPage({ params: Promise.resolve({ locale: "en" }), searchParams }));
}

describe("the project directory's assignment form", () => {
  beforeEach(() => {
    seed(0, 201);
    failCount = false;
    failWorking = false;
    failFinished = false;
    authErrorName = null;
  });

  it("keeps the creation form but never calls an out-of-range active page an empty workspace", async () => {
    const html = await renderDirectory("4");
    expect(html).toContain("There are no projects on this page.");
    expect(html).toContain('href="/dashboard/projects?page=3&amp;org=o1"');
    expect(html).toContain('data-testid="project-create"');
    expect(html).not.toContain("Create your first one above.");
  });

  it("shows a failed in-range read beside the creation form without a create-first claim", async () => {
    failWorking = true;
    const html = await renderDirectory("2");
    expect(html).toContain("Your projects could not be read just now.");
    expect(html).toContain('data-testid="project-create"');
    expect(html).not.toContain("Create your first one above.");
  });

  it("withholds the invitation when the count is unread or finished work exists", async () => {
    seed(0, 0);
    failCount = true;
    const unread = await renderDirectory("1");
    expect(unread).toContain("Your projects could not be read just now.");
    expect(unread).not.toContain("Create your first one above.");
    failCount = false;
    seed(1, 0);
    failFinished = true;
    expect(await renderDirectory("1")).not.toContain("Create your first one above.");
  });

  it("retains the invitation for a workspace with verified zero active and finished projects", async () => {
    seed(0, 0);
    const html = await renderDirectory("1");
    expect(html).toContain("Create your first one above.");
    expect(html).toContain('data-testid="project-create"');
  });

  it("ranges and page links of a figure are that figure's own", async () => {
    seed(30, 240);
    const html = await renderDirectory("2", "live");
    expect(html).toContain("Showing 101–120 of 120.");
    expect(html).toContain('href="/dashboard/projects?status=live&amp;page=1&amp;org=o1"');
    expect(html).not.toContain("projects-active-next");
    const withResponsibilities = await renderDirectory("2", "live", "o1", "3");
    expect(withResponsibilities).toContain('href="/dashboard/projects?status=live&amp;page=1&amp;responsibilityPage=3&amp;org=o1"');
    expect(await renderDirectory("1", "all")).toContain("Showing 1–100 of 270.");
  });

  it("counts a responsibility outside the managed roster without an empty-map message", async () => {
    seed(0, 0);
    extraRows = [{ id: "p2", title: "Second site", created_at: "2026-02-01", status: "paused", organization_id: "o2" }];
    try {
      const both = await renderDirectory("1", "responsible", "");
      expect(both).toContain("Second site");
      expect(both).toMatch(/data-testid="projects-view-responsible"[^>]*>[^<]*<[^>]*>[\s\S]{0,180}?<span[^>]*>1<\/span>/);
      expect(both).not.toContain("There are no projects on this page.");
      const scoped = await renderDirectory("1", "responsible");
      expect(scoped).not.toContain("Second site");
      expect(scoped).toContain("There are no projects on this page.");
    } finally {
      extraRows = [];
    }
  });

  it("the projects that name the caller responsible are one view, active and finished together (3.41)", async () => {
    seed(3, 4);
    // Nobody named: the switch offers no empty view.
    expect(await renderDirectory("1")).not.toContain("projects-view-responsible");
    rows[0]!.responsible = "u1";
    rows[1]!.responsible = "someone-else";
    rows[4]!.responsible = "u1";
    expect(await countManagedProjectView("responsible", "o1")).toBe(2);
    expect((await listManagedProjects({ view: "responsible" })).map((p) => p.id).sort()).toEqual(["a0", "c0"]);
    const offered = await renderDirectory("1");
    expect(offered).toContain('href="/dashboard/projects?status=responsible&amp;org=o1"');
    const open = await renderDirectory("1", "responsible");
    expect(open).toMatch(/aria-current="page"[^>]*data-testid="projects-view-responsible"/);
    expect(open).not.toMatch(/aria-current="page"[^>]*data-testid="projects-view-active"/);
    expect(open).not.toContain("projects-status-filter");
  });
});
