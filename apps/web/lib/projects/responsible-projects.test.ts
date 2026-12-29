import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ResponsibilityCards, responsibilityLabels } from "@/components/app/projects/responsibility-cards";
import { rowsInLinkedWorkspace } from "@/lib/navigation/workspace-href";
import { readProjectResponsibilities, workerResponsibilityCards } from "./responsible-projects";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/components/app/home/home-retry", () => ({ HomeRetry: () => createElement("button", null, "Retry") }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { readFileSync } = await import("node:fs");
  const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
  return { getTranslations: async (namespace: string) => createTranslator({ locale: "en", messages, namespace }) };
});

const reader = vi.hoisted(() => ({ from: vi.fn() }));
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
    expect(html).toContain('href="/dashboard/projects/p1?org=o1"');
    expect(html).toContain('dateTime="2026-02-04"');
    expect(renderToStaticMarkup(createElement(ResponsibilityCards, { ...props, assigned: new Set(["p1"]) }))).toBe("");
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
