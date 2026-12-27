import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  context: { kind: "ok", organizationId: "org" } as unknown,
  assignments: { byProject: new Map(), unread: new Set<string>() } as { byProject: Map<string, unknown[]>; unread: Set<string> },
  teams: { status: "ok", byProject: new Map() } as unknown,
  projects: { data: [] as unknown[], error: null as { message: string } | null },
  workers: (ids: string[]): { data: { id: string }[] | null; error: { message: string } | null } => ({ data: ids.map((id) => ({ id })), error: null }),
  asked: [] as number[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyContext: async () => h.context,
  isEmployerContextFailure: (reason: string) => reason === "error",
}));
vi.mock("@/lib/profile/avatar", () => ({ getAvatarForVisibleWorker: async () => null }));
vi.mock("@/lib/projects/projects", () => ({ listProjectAssignmentsForProjects: async () => h.assignments }));
vi.mock("@/lib/projects/team-assignment", () => ({ getProjectTeamAssignments: async () => h.teams }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      select: () => ({
        in: async (_: string, ids: string[]) => {
          if (table === "projects") return h.projects;
          h.asked.push(ids.length);
          return h.workers(ids);
        },
      }),
    }),
  }),
}));

import { loadProjectCrews } from "./project-crew";

const person = (n: number) => ({ workerProfileId: `p${n}`, workerId: `w${n}`, name: `n${n}` });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.context = { kind: "ok", organizationId: "org" };
  h.projects = { data: [{ id: "a", organization_id: "org", status: "active" }, { id: "b", organization_id: "other", status: "active" }], error: null };
  h.assignments = { byProject: new Map([["a", [person(1)]]]), unread: new Set() };
  h.teams = { status: "ok", byProject: new Map() };
  h.workers = (ids) => ({ data: ids.map((id) => ({ id })), error: null });
  h.asked = [];
});

describe("reading the crews of the acting organization", () => {
  it("another organization's project is neither shown nor called unread", async () => {
    const read = await loadProjectCrews(["a", "b"]);
    expect(read.crews.map((c) => c.projectId)).toEqual(["a"]);
    expect(read.unread).toEqual([]);
  });

  it("a failed read is named, never shown as nobody", async () => {
    h.context = { kind: "unavailable", reason: "error" };
    expect(await loadProjectCrews(["a"])).toEqual({ crews: [], unread: ["a"] });
    h.context = { kind: "ok", organizationId: "org" };
    h.teams = { status: "unavailable" };
    expect(await loadProjectCrews(["a"])).toEqual({ crews: [], unread: ["a"] });
    h.projects = { data: [], error: { message: "x" } };
    expect(await loadProjectCrews(["a"])).toEqual({ crews: [], unread: ["a"] });
  });

  it("someone with no company to act for gets nothing, and no error", async () => {
    h.context = { kind: "unavailable", reason: "personal-workspace" };
    expect(await loadProjectCrews(["a"])).toEqual({ crews: [], unread: [] });
  });

  it("a large crew is asked for in bounded requests", async () => {
    h.assignments = { byProject: new Map([["a", Array.from({ length: 160 }, (_, i) => person(i))]]), unread: new Set() };
    const read = await loadProjectCrews(["a"]);
    expect(h.asked).toEqual([75, 75, 10]);
    expect(read.crews[0]?.people.every((p) => p.workerId !== null)).toBe(true);
  });

  it("when it is not known whose page opens, the people stay and the links go", async () => {
    h.workers = () => ({ data: null, error: { message: "x" } });
    const read = await loadProjectCrews(["a"]);
    expect(read.crews[0]?.people).toEqual([{ profileId: "p1", workerId: null, name: "n1", avatarUrl: null }]);
  });
});
