import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import ProjectStadiumPage from "../../app/[locale]/dashboard/projects/[id]/page";
import { ResponsibilityCards, responsibilityLabels } from "@/components/app/projects/responsibility-cards";
import { rowsInLinkedWorkspace } from "@/lib/navigation/workspace-href";
import { PROJECT_LIST_BACK_PARAM, carryProjectListBack, projectListHref, readProjectListBack } from "./project-list-address";
import { readProjectResponsibilities, workerResponsibilityCards } from "./responsible-projects";

vi.mock("server-only", () => ({}));
const detailWorker = vi.hoisted(() => vi.fn());
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/lib/navigation/workspace-link-gate", () => ({ workspaceLinkGate: async () => null }));
vi.mock("@/lib/projects/project-manage-authority", () => ({ callerManagesProject: async () => false }));
vi.mock("@/lib/projects/worker-project-access", () => ({ getWorkerProjectView: detailWorker }));
vi.mock("@/components/app/worker-project-panel", () => ({ WorkerProjectPanel: () => createElement("div", { "data-testid": "worker-project-view" }) }));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/components/app/home/home-retry", () => ({ HomeRetry: () => createElement("button", null, "Retry") }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { readFileSync } = await import("node:fs");
  const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
  return { setRequestLocale: () => undefined, getTranslations: async (namespace: string) => createTranslator({ locale: "en", messages, namespace }) };
});

const reader = vi.hoisted(() => ({ from: vi.fn(), auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => reader }));
const row = { id: "p1", organization_id: "o1", title: "North site", status: "live", city: "Kaunas",
  country: "LT", start_date: "2026-02-04", end_date: null };
function fixture(data: typeof row[] | null) {
  const q = { in: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data, error: data ? null : { code: "42501" } }) };
  reader.from.mockReturnValue(q);
  return q;
}

describe("the current responsible person's projects", () => {
  it("uses only the session view, scopes detail to the link and never reads the manager roster", async () => {
    const q = fixture([row]);
    const result = await readProjectResponsibilities({ organizationId: "o1", projectId: "p1" });
    expect(reader.from).toHaveBeenLastCalledWith("my_responsible_projects_v1");
    expect(q.eq.mock.calls).toEqual([["organization_id", "o1"], ["id", "p1"]]);
    expect(q.range).toHaveBeenCalledWith(0, 0);
    expect(result).toMatchObject({ status: "ok", rows: [{ id: "p1", organizationId: "o1", startDate: "2026-02-04" }] });
    fixture([]);
    expect(await readProjectResponsibilities({ projectId: "p1" })).toMatchObject({ status: "ok", rows: [] });
  });

  it("shows a real project without an assignment and keeps its organization, without duplicating an assignment", async () => {
    fixture([row]);
    const read = await readProjectResponsibilities({});
    const props = { labels: await responsibilityLabels(), read, locale: "en", scope: null, filters: {},
      workspaces: [{ id: "o1", kind: "organization" }] };
    const html = renderToStaticMarkup(createElement(ResponsibilityCards, props));
    expect(html).toContain("My responsibility");
    expect(html).toContain("North site");
    expect(html).toContain('href="/dashboard/projects/p1?org=o1&amp;fromProjects=');
    expect(html).toContain('dateTime="2026-02-04"');
    expect(renderToStaticMarkup(createElement(ResponsibilityCards, { ...props, assigned: new Set(["p1"]) }))).toBe("");
  });

  it.each([null, "o1"])("returns from the row to both original pages in list scope %s", async (scope) => {
    fixture([row]);
    const read = await readProjectResponsibilities({ page: "3" });
    const html = renderToStaticMarkup(createElement(ResponsibilityCards, {
      labels: await responsibilityLabels(), read, locale: "en", scope, workspaces: [{ id: "o1", kind: "organization" }],
      filters: { page: "2", status: "responsible" },
    }));
    const urls = Array.from(html.matchAll(/href="([^"]+)"/g), (match) => new URL(match[1].replaceAll("&amp;", "&"), "https://example.test"));
    const [detail, previous] = urls;
    expect(detail.pathname).toBe("/dashboard/projects/p1");
    expect(detail.searchParams.get("org")).toBe("o1");
    const back = readProjectListBack(detail.searchParams.get(PROJECT_LIST_BACK_PARAM), "o1");
    expect(back).toBe(`/dashboard/projects?status=responsible&page=2&responsibilityPage=3${scope ? "&org=o1" : ""}#responsibilities`);
    expect(previous.pathname + previous.search + previous.hash)
      .toBe(`/dashboard/projects?status=responsible&page=2&responsibilityPage=2${scope ? "&org=o1" : ""}#responsibilities`);
    const area = new URL(carryProjectListBack("/en/dashboard/projects/p1?area=roof&org=o1#stadium-field", back), detail);
    expect(area.searchParams.get("area")).toBe("roof");
    expect(area.hash).toBe("#stadium-field");
    expect(readProjectListBack(area.searchParams.get(PROJECT_LIST_BACK_PARAM), "o1")).toBe(back);
  });

  it.each(["responsibility", "assignment", "unavailable"] as const)("renders the originating list on the %s detail", async (view) => {
    fixture(view === "unavailable" ? null : [row]);
    detailWorker.mockResolvedValue(view === "assignment" ? { project: null } : null);
    const list = "/dashboard/projects?status=responsible&page=2&responsibilityPage=3#responsibilities";
    const tree = await ProjectStadiumPage({
      params: Promise.resolve({ locale: "en", id: "p1" }),
      searchParams: Promise.resolve({ org: "o1", [PROJECT_LIST_BACK_PARAM]: list }),
    });
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('href="/en/dashboard/projects?status=responsible&amp;page=2&amp;responsibilityPage=3#responsibilities"');
    expect(html).toContain('data-testid="project-list-back"');
    if (view === "assignment") expect(html).toContain("worker-project-view");
  });

  it("only restores a canonical projects view, and never substitutes the row's organization", () => {
    const archived = projectListHref({ archived: "1", status: "live", page: "2", responsibilityPage: "3" }, null);
    expect(archived).toBe("/dashboard/projects?archived=1&page=2&responsibilityPage=3");
    expect(readProjectListBack(archived, "o1")).toBe(archived);
    expect(readProjectListBack("/dashboard/projects", "o1")).toBe("/dashboard/projects");
    for (const raw of [
      [archived, archived], "https://other.example/dashboard/projects", "//other.example", "/dashboard/projects/../account",
      "/dashboard/projects?org=o2", "/dashboard/projects?page=2&page=3", "/dashboard/projects?org=o1&org=o1",
      "/dashboard/projects?status=invalid", "/dashboard/projects?archived=2", "/dashboard/projects?page=0",
      "/dashboard/projects?responsibilityPage=9007199254740991", "/dashboard/projects#other",
      "/dashboard/projects?next=https%3A%2F%2Fother.example",
    ]) {
      expect(readProjectListBack(raw, "o1"), String(raw)).toBeNull();
    }
  });

  it("keeps an assigned team, its own organization and responsibility beyond the visible page", async () => {
    const team = { projectId: "p1", organizationId: null, viaTeam: "Red", title: null,
      assignmentStatus: "active" as const, assignedAt: "", city: null, country: null, status: null };
    const q = fixture([row]);
    const read = { status: "ok" as const, rows: [], total: 101, page: 2, more: false };
    const all = await workerResponsibilityCards([team], null, read);
    expect(q.in).toHaveBeenCalledWith("id", ["p1"]);
    expect(rowsInLinkedWorkspace(all.rows, "o1")).toMatchObject([
      { responsible: true, organizationId: "o1", viaTeam: "Red", title: "North site", city: "Kaunas" },
    ]);
    expect(rowsInLinkedWorkspace(all.rows, "o2")).toEqual([]);
    const filtered = await workerResponsibilityCards([team], "o1", read);
    expect(filtered.rows).toEqual(all.rows);
    expect(q.eq).toHaveBeenCalledWith("organization_id", "o1");
    fixture([]);
    const other = await workerResponsibilityCards([team], "o2", read);
    expect(rowsInLinkedWorkspace(other.rows, "o2")).toEqual([]);
  });

  it("supplements only missing rows on the manager map and distinguishes unavailable from empty", async () => {
    const q = fixture(null);
    const read = await readProjectResponsibilities({ supplementManagerMap: true, organizationId: "o1", page: "2" });
    expect(q.eq.mock.calls).toEqual([["organization_id", "o1"], ["already_visible", false]]);
    expect(q.range).toHaveBeenCalledWith(100, 200);
    expect(read.status).toBe("unavailable");
    const html = renderToStaticMarkup(createElement(ResponsibilityCards, { read, labels: await responsibilityLabels(),
      locale: "en", scope: "o1", filters: {}, workspaces: [] }));
    expect(html).toContain("Retry");
    expect(html).not.toContain("North site");
  });
});
