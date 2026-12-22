import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The bounded read with a time, on synthetic rows: the same rows RLS returned,
 * nobody else's, filtered on the dates they state.
 */
const h = vi.hoisted(() => ({
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  history: [] as unknown,
  assigned: { status: "ok", rows: [] } as unknown,
  board: { data: [] as unknown, error: null },
  today: { todayIso: "2026-12-17", timeZone: null as string | null },
  employer: false,
  context: { workspaces: [] as { id: string; kind: string }[], membershipsComplete: true },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "or", "order"]) q[m] = () => q;
      q.limit = async () => h.tables[table] ?? { data: [], error: null };
      return q;
    },
  }),
}));
vi.mock("@/lib/demand/canonical-demand", () => ({ readOpenDemandForWorkersOnce: async () => h.board }));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: async () => h.context }));
vi.mock("@/lib/company/employer-company-context", () => ({ requireEmployerCompany: async () => ({ ok: h.employer }) }));
vi.mock("@/lib/journal/professional-experience-read", () => ({ readOwnExperienceRelationships: async () => h.history }));
vi.mock("@/lib/projects/worker-project-access", () => ({ listWorkerProjectsResult: async () => h.assigned }));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: async () => h.today }));
vi.mock("./signals", () => ({ getOwnMarketSignals: async () => [] }));

import { loadWorldView } from "./world-read";
import { DEFAULT_WORLD_BOUNDS, type WorldLayer } from "./world-model";
import type { WorldTime } from "./world-time";

async function view(layer: WorldLayer, time: WorldTime) {
  const r = await loadWorldView({ bounds: DEFAULT_WORLD_BOUNDS, zoom: 7, layer, time });
  if (r.kind !== "ok") throw new Error(r.kind);
  return r.view;
}
const labels = (v: Awaited<ReturnType<typeof view>>) => v.clusters.flatMap((c) => c.members.map((m) => m.label)).sort();

const project = (id: string, over: object) => ({ id, title: `Projektas ${id}`, country: "LT", city: "Vilnius", status: "live", organization_id: null, start_date: null, end_date: null, ...over });
const job = (id: string, over: object) => ({ engagementContextId: id, organizationName: null, relationship: "employee", title: `Darbas ${id}`, startedAt: null, endedAt: null, current: true, source: "engagement", countryCode: "NL", ...over });

beforeEach(() => {
  h.tables = {};
  h.history = [];
  h.assigned = { status: "ok", rows: [] };
  h.board = { data: [], error: null };
  h.today = { todayIso: "2026-12-17", timeZone: null };
  h.employer = false;
  h.context = { workspaces: [], membershipsComplete: true };
});
afterEach(() => vi.clearAllMocks());

describe("projects in time", () => {
  it("finished, running, upcoming and undated are told apart by their own dates", async () => {
    h.tables.projects = {
      error: null,
      data: [
        project("1", { start_date: "2026-01-01", end_date: "2026-02-01" }),
        project("2", { start_date: "2026-01-01" }),
        project("3", { start_date: "2027-01-01" }),
        project("4", {}),
        project("5", { start_date: "2026-03-01", status: "completed" }),
      ],
    };
    expect(labels(await view("projects", "past"))).toEqual(["Projektas 1", "Projektas 5"]);
    expect(labels(await view("projects", "now"))).toEqual(["Projektas 2"]);
    expect(labels(await view("projects", "planned"))).toEqual(["Projektas 3"]);
    expect((await view("projects", "planned")).counts.undated).toBe(1);
  });

  it("only a live project is running now; a draft or paused one keeps its dates and is not claimed", async () => {
    h.tables.projects = {
      error: null,
      data: [
        project("1", { start_date: "2026-01-01", status: "live" }),
        project("2", { start_date: "2026-01-01", status: "draft" }),
        project("3", { start_date: "2026-01-01", end_date: "2027-06-30", status: "paused" }),
        project("4", { start_date: "2027-02-01", status: "draft" }),
        project("5", { start_date: "2026-01-01", end_date: "2026-06-30", status: "paused" }),
        project("6", { start_date: "2026-01-01", status: null }),
      ],
    };
    expect(labels(await view("projects", "now"))).toEqual(["Projektas 1"]);
    expect(labels(await view("projects", "planned"))).toEqual(["Projektas 4"]);
    expect(labels(await view("projects", "past"))).toEqual(["Projektas 5"]);
    expect(labels(await view("projects", "undated"))).toEqual(["Projektas 2", "Projektas 3", "Projektas 6"]);
    expect((await view("projects", "now")).counts.undated, "said as unknown, never dropped").toBe(3);
  });
});

describe("needs in time", () => {
  it("the stated start decides, from either leg; a need without one is undated", async () => {
    h.board = {
      error: null,
      data: [{ id: "a", role_text: "Suvirintojas", country: "LT", team_size: 2, location_label: "Kaunas", created_at: null, structured: { time: { start_earliest: "2027-02-01" } } }],
    };
    h.tables.customer_requests = {
      error: null,
      data: [
        // The same need through the own-rows leg, here without its dates.
        { id: "a", role_or_work_type: "Suvirintojas", country: "LT", team_size: 2, location: "Kaunas", created_at: null, kind: null, stated_time: null },
        { id: "b", role_or_work_type: "Elektrikas", country: "LT", team_size: 1, location: "Kaunas", created_at: null, kind: null, stated_time: null },
      ],
    };
    expect(labels(await view("demand", "planned"))).toEqual(["Suvirintojas"]);
    expect(labels(await view("demand", "undated"))).toEqual(["Elektrikas"]);
  });
});

describe("the person's own work places", () => {
  it("past and current jobs stand in their country; access to a workspace is not a job", async () => {
    h.history = [
      job("1", { startedAt: "2019-01-01", endedAt: "2021-01-01", current: false }),
      job("2", { startedAt: "2024-01-01" }),
      job("3", { startedAt: "2022-01-01", endedAt: "2023-01-01", countryCode: null }),
      job("4", { relationship: "manager" }),
      job("5", { source: "membership", engagementContextId: null }),
    ];
    const past = await view("work", "past");
    expect(labels(past)).toEqual(["Darbas 1"]);
    expect(past.clusters[0].provenance, "a country alone is an approximate place").toBe("derived");
    expect(past.counts.unplaced, "a job with no country is counted, not placed").toBe(1);
    expect(labels(await view("work", "now"))).toEqual(["Darbas 2"]);
    expect(labels(await view("work", "any"))).toEqual(["Darbas 1", "Darbas 2"]);
  });

  it("only projects the person is assigned to, for the time they were there", async () => {
    h.tables.projects = { error: null, data: [project("1", { start_date: "2026-01-01" }), project("2", { start_date: "2026-01-01" })] };
    h.assigned = {
      status: "ok",
      rows: [
        { projectId: "1", country: "LT", city: "Vilnius", assignmentStatus: "active", assignedAt: "2026-06-01T00:00:00Z" },
        // Ended: the project itself is no longer readable, so neither is its place.
        { projectId: "9", country: null, city: null, assignmentStatus: "ended", assignedAt: "2025-01-01T00:00:00Z", endedAt: "2025-03-01T00:00:00Z" },
      ],
    };
    const now = await view("work", "now");
    expect(labels(now)).toEqual(["Projektas 1"]);
    expect(now.clusters[0].members[0]).toMatchObject({ id: "project:1", period: { start: "2026-06-01", end: null } });
    expect(labels(await view("work", "2026-03")), "before they joined").toEqual([]);
    expect((await view("work", "past")).counts.unplaced).toBe(1);
  });

  it("an assignment to a project without a known place follows that project's dates and status", async () => {
    const assignedToday = { country: null, city: null, assignmentStatus: "active", assignedAt: "2026-12-17T07:00:00Z" };
    h.assigned = {
      status: "ok",
      rows: [
        // Assigned today; the project starts in March 2027.
        { ...assignedToday, projectId: "1", status: "live", startDate: "2027-03-01" },
        // Assigned today; the project is already completed.
        { ...assignedToday, projectId: "2", status: "completed", startDate: "2026-01-01", endDate: "2026-06-30" },
        // Assigned today; the project is running.
        { ...assignedToday, projectId: "3", status: "live", startDate: "2026-01-01" },
        // Assigned today; the project is paused, or cannot be read at all.
        { ...assignedToday, projectId: "4", status: "paused", startDate: "2026-01-01" },
        { ...assignedToday, projectId: "5", status: null },
        // No dates anywhere: a team-reached project that states none.
        { ...assignedToday, projectId: "6", status: "live", assignedAt: "" },
      ],
    };
    const counts = async (time: WorldTime) => {
      const c = (await view("work", time)).counts;
      return [c.unplaced, c.unplacedUndated];
    };
    expect(await counts("now"), "only the running project").toEqual([1, 3]);
    expect(await counts("planned"), "starts in March 2027").toEqual([1, 3]);
    expect(await counts("past"), "already completed").toEqual([1, 3]);
    expect(await counts("undated")).toEqual([3, 3]);
    expect(await counts("any")).toEqual([6, 3]);
    expect(await counts("2027-03"), "the month the project starts in").toEqual([1, 3]);
  });

  it("an assignment's instant is read as the viewer's own day", async () => {
    // 19:00 on 17 December in Los Angeles; in UTC it is already the 18th.
    h.today = { todayIso: "2026-12-17", timeZone: "America/Los_Angeles" };
    h.tables.projects = { error: null, data: [project("1", { start_date: "2026-01-01" })] };
    h.assigned = {
      status: "ok",
      rows: [{ projectId: "1", country: "LT", city: "Vilnius", status: "live", assignmentStatus: "active", assignedAt: "2026-12-18T03:00:00Z" }],
    };
    const now = await view("work", "now");
    expect(labels(now)).toEqual(["Projektas 1"]);
    expect(now.clusters[0].members[0].period).toEqual({ start: "2026-12-17", end: null });
    expect(labels(await view("work", "planned"))).toEqual([]);
  });

  it("a history that could not be read is an error, never an empty past", async () => {
    h.history = null;
    expect((await view("work", "past")).state.kind).toBe("error");
    h.history = [];
    h.assigned = { status: "unavailable" };
    expect((await view("work", "past")).state.kind).toBe("error");
  });
});

describe("what a place on the map holds opens (owner order 2026-12-22)", () => {
  const hrefs = (v: Awaited<ReturnType<typeof view>>) => v.clusters.flatMap((c) => c.members.map((m) => m.href)).sort();

  it("a need from the worker board opens on that board; the viewer's own need opens where they manage it", async () => {
    h.board = { data: [{ id: "need-1", role_text: "Tiler", country: "LT", team_size: 2, location_label: "Vilnius", created_at: null }] as unknown, error: null };
    h.tables.customer_requests = {
      error: null,
      data: [{ id: "need-2", role_or_work_type: "Welder", country: "LT", team_size: 1, location: "Vilnius", created_at: null, kind: null, stated_time: null }],
    };
    expect(hrefs(await view("demand", "any"))).toEqual(["/dashboard/buyer", "/dashboard/opportunities?view=all#opp-need-1"]);
  });

  it("the person's own job opens their work history", async () => {
    h.history = [job("1", {})];
    expect(hrefs(await view("work", "any"))).toEqual(["/cv?tab=experience#cv-work-history"]);
  });
});

describe("the viewer's own needs across organizations", () => {
  const need = (id: string, organization_id: string | null) => ({
    id, organization_id, role_or_work_type: `Need ${id}`, country: "LT", team_size: 1, location: "Vilnius", created_at: "2026-12-01", kind: null, stated_time: null,
  });
  const hrefs = async () =>
    Object.fromEntries((await view("demand", "undated")).clusters.flatMap((c) => c.members.map((m) => [m.label, m.href])));

  beforeEach(() => {
    h.employer = true;
    h.context = { workspaces: [{ id: "org-a", kind: "organization" }, { id: "org-b", kind: "organization" }], membershipsComplete: true };
    h.tables.customer_requests = { error: null, data: [need("1", "org-a"), need("2", "org-b"), need("3", null), need("4", "org-client")] };
  });

  it("each need opens in its own organization, whichever one is active", async () => {
    expect(await hrefs()).toEqual({
      "Need 1": "/dashboard/company/scouting?request=1&org=org-a",
      "Need 2": "/dashboard/company/scouting?request=2&org=org-b",
      "Need 3": "/dashboard/company/scouting?request=3",
      // Shared by a client: the agency's own page opens it, no workspace to name.
      "Need 4": "/dashboard/company/scouting?request=4",
    });
  });

  it("an incomplete workspace list links nothing rather than the wrong place", async () => {
    h.context = { workspaces: [], membershipsComplete: false };
    const incomplete = await view("demand", "undated");
    expect(incomplete.clusters).toEqual([]);
    expect(JSON.stringify(incomplete)).toContain("workspaces_read_incomplete");
  });

  it("without an active employer workspace the same need opens the same page", async () => {
    h.employer = false;
    expect(await hrefs()).toEqual({
      "Need 1": "/dashboard/company/scouting?request=1&org=org-a",
      "Need 2": "/dashboard/company/scouting?request=2&org=org-b",
      "Need 3": "/dashboard/buyer",
      "Need 4": "/dashboard/buyer",
    });
  });
});
