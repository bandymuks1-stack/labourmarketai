import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * UNKNOWN ≠ ZERO for the worker's own projects (SEP-7). The home's RUNNING
 * region names "your projects could not be read" — which needs a reader that
 * can tell a FAILED read from a successful EMPTY one. `listWorkerProjects`
 * keeps its historical lossy shape (the projects page, the chat) by
 * delegating to `listWorkerProjectsResult`.
 */

// Project lists do not load instruction details or their server-side translations.
vi.mock("@/lib/instructions/instructions", () => ({ listWorkerInstructions: vi.fn() }));

type Res = { data?: unknown; error?: unknown };

function fakeClient(opts: {
  user?: { id: string } | null;
  authError?: { name: string } | null;
  worker?: { id: string } | null;
  workerError?: unknown;
  assignments?: Res;
  projects?: Res;
  teams?: Res;
}) {
  const user = opts.user === undefined ? { id: "me" } : opts.user;
  const res = (r?: Res, fallback: unknown = []) => ({ data: r?.data ?? fallback, error: r?.error ?? null });
  return {
    auth: { getUser: async () => ({ data: { user }, error: opts.authError ?? null }) },
    rpc: async () => res(opts.teams),
    from: (table: string) => {
      if (table === "workers") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () =>
                opts.workerError
                  ? { data: null, error: opts.workerError }
                  : { data: opts.worker === undefined ? { id: "w1" } : opts.worker, error: null },
            }),
          }),
        };
      }
      if (table === "project_worker_assignments") {
        return { select: () => ({ eq: () => ({ order: async () => res(opts.assignments) }) }) };
      }
      if (table === "projects") {
        return { select: () => ({ in: async () => res(opts.projects) }) };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
}

async function load(client: unknown) {
  vi.resetModules();
  vi.doMock("server-only", () => ({}));
  vi.doMock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
  vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => client }));
  return import("./worker-project-access");
}

afterEach(() => {
  vi.resetModules();
  vi.restoreAllMocks();
});

const ASSIGNMENT = { project_id: "p1", status: "active", assigned_at: "2026-10-01T00:00:00Z" };

describe("listWorkerProjectsResult", () => {
  it("a FAILED auth call is UNAVAILABLE, not \"no projects\"", async () => {
    const m = await load(fakeClient({ user: null, authError: { name: "AuthRetryableFetchError" } }));
    expect(await m.getOwnWorkerIdResult()).toEqual({ status: "unavailable" });
  });

  it("a clean no-session answer is no own worker id", async () => {
    const m = await load(fakeClient({ user: null, authError: { name: "AuthSessionMissingError" } }));
    expect(await m.getOwnWorkerIdResult()).toEqual({ status: "ok", workerId: null });
  });

  it("an assignments-query error is UNAVAILABLE, not empty", async () => {
    const m = await load(fakeClient({ assignments: { error: { code: "42501" } } }));
    expect(await m.listWorkerProjectsResult()).toEqual({ status: "unavailable" });
  });

  it("a projects-query error is UNAVAILABLE, not empty", async () => {
    const m = await load(fakeClient({ assignments: { data: [ASSIGNMENT] }, projects: { error: { code: "XX000" } } }));
    expect(await m.listWorkerProjectsResult()).toEqual({ status: "unavailable" });
  });

  it("a worker-row read error is UNAVAILABLE, not \"no projects\"", async () => {
    const m = await load(fakeClient({ workerError: { code: "57014" } }));
    expect(await m.listWorkerProjectsResult()).toEqual({ status: "unavailable" });
    expect(await m.getOwnWorkerIdResult()).toEqual({ status: "unavailable" });
    // The historical lossy reader keeps its shape.
    expect(await m.getOwnWorkerId()).toBeNull();
  });

  it("no worker row and no assignment are successful EMPTY reads", async () => {
    expect(await (await load(fakeClient({ worker: null }))).listWorkerProjectsResult()).toEqual({ status: "ok", rows: [] });
    expect(await (await load(fakeClient({ assignments: { data: [] } }))).listWorkerProjectsResult()).toEqual({
      status: "ok",
      rows: [],
    });
  });

  it("a successful read returns the person's assignment with the readable project facts", async () => {
    const m = await load(
      fakeClient({
        assignments: { data: [ASSIGNMENT] },
        projects: { data: [{ id: "p1", title: "Site", status: "live", city: "Kaunas", country: "LT", organization_id: "o1" }] },
      }),
    );
    const r = await m.listWorkerProjectsResult();
    expect(r.status).toBe("ok");
    expect(r.status === "ok" && r.rows).toEqual([
      {
        projectId: "p1",
        title: "Site",
        status: "live",
        city: "Kaunas",
        country: "LT",
        assignmentStatus: "active",
        assignedAt: "2026-10-01T00:00:00Z",
        // The project's own organization: its link names it (PR #4014 round 9).
        organizationId: "o1",
      },
    ]);
  });

  it("keeps the project organization for a team assignment whose project row is unreadable", async () => {
    const m = await load(
      fakeClient({
        assignments: { data: [] },
        projects: { data: [] },
        teams: {
          data: [{
            assignment_id: "a1",
            team_org_id: "team-org",
            team_name: "Crew",
            project_id: "p1",
            project_title: "Site",
            project_org_id: "project-org",
            work_object_id: null,
            task_id: null,
            assigned_at: "2026-10-01T00:00:00Z",
          }],
        },
      }),
    );
    const r = await m.listWorkerProjectsResult();
    expect(r.status === "ok" && r.rows).toEqual([
      expect.objectContaining({ projectId: "p1", viaTeam: "Crew", organizationId: "project-org" }),
    ]);
  });

  it("the project's own stated dates travel with the row; a project that states none adds none", async () => {
    const m = await load(
      fakeClient({
        assignments: { data: [ASSIGNMENT] },
        projects: { data: [{ id: "p1", title: "Site", status: "live", city: null, country: null, start_date: "2027-03-01", end_date: null, organization_id: null }] },
      }),
    );
    const r = await m.listWorkerProjectsResult();
    expect(r.status === "ok" && r.rows[0]).toMatchObject({ projectId: "p1", status: "live", startDate: "2027-03-01" });
    expect(r.status === "ok" && "endDate" in r.rows[0]).toBe(false);
  });
});

describe("the historical reader keeps its lossy shape by delegating", () => {
  it("failure reads as the empty list; success is unchanged", async () => {
    const failed = await load(fakeClient({ assignments: { error: { code: "42501" } } }));
    expect(await failed.listWorkerProjects()).toEqual([]);
    const ok = await load(
      fakeClient({ assignments: { data: [ASSIGNMENT] }, projects: { data: [{ id: "p1", title: "Site" }] } }),
    );
    expect((await ok.listWorkerProjects()).map((r) => r.projectId)).toEqual(["p1"]);
  });
});
