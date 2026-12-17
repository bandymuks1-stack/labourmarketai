import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * SEVERAL PEOPLE BETWEEN TWO PROJECTS (owner vision, chapter X): both projects
 * before and after, from rows; unknown stays unknown; nothing is written; no
 * project outside the acting organization. Synthetic people only.
 */
const h = vi.hoisted(() => ({
  projects: { kind: "projects", projects: [] } as unknown,
  ops: {} as Record<string, unknown>,
  tasks: {} as Record<string, unknown>,
  teams: { status: "ok", byProject: new Map() } as unknown,
  brigades: { applied: false } as unknown,
  skills: { state: { status: "ok", count: 0 }, byWorker: new Map() } as unknown,
  commitments: { status: "ok", commitments: [], undatedProjects: [] } as unknown,
  availability: { status: "ok", unavailability: [], managedWorkerCount: 0 } as unknown,
  opsReads: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/projects/project-workspace", () => ({ loadProjectsForResult: async () => h.projects }));
vi.mock("@/lib/projects/operations", () => ({
  getProjectOperations: async (id: string) => {
    h.opsReads.push(id);
    return h.ops[id] ?? null;
  },
}));
vi.mock("@/lib/tasks/tasks", () => ({ listProjectTasks: async (id: string) => h.tasks[id] }));
vi.mock("@/lib/projects/team-assignment", () => ({ getProjectTeamAssignments: async () => h.teams }));
vi.mock("@/lib/company/team-brigades", () => ({ getTeamBrigadesData: async () => h.brigades }));
vi.mock("@/lib/workforce/workforce", () => ({
  readWorkerSkills: async () => h.skills,
  sourceComplete: (s: { status: string; truncated?: boolean }) => s.status === "ok" && s.truncated !== true,
}));
vi.mock("@/lib/planning/employer-committed-work", () => ({ getEmployerWorkerCommitments: async () => h.commitments }));
vi.mock("@/lib/planning/employer-availability", () => ({
  getEmployerWorkerAvailability: async () => h.availability,
  unavailabilityOverlaps: () => false,
}));

const { loadGroupMovePeople, loadGroupMoveProjects, loadProjectGroupMoveWhatIf } = await import("./project-move");

const person = (n: number, over: Record<string, unknown> = {}) => ({
  workerId: `w${n}`,
  workerProfileId: `p${n}`,
  name: `Darbuotojas Nr. ${n}`,
  viaTeam: false,
  readinessItems: [],
  ...over,
});
const project = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Projektas ${id}`,
  city: null,
  country: "LT",
  startDate: "2027-03-01",
  endDate: "2027-03-31",
  status: "live",
  ...over,
});
const task = (title: string, assigneeProfileId: string | null, status = "todo") => ({ title, assigneeProfileId, status });
const ok = (tasks: unknown[]) => ({ status: "ok", tasks, error: null });
const run = (ids: string[], to = "B") =>
  loadProjectGroupMoveWhatIf({ workerProfileIds: ids, fromProjectId: "A", toProjectId: to });
const scenario = async (ids: string[]) => {
  const r = await run(ids);
  if (r.kind !== "ok") throw new Error(r.kind);
  return r.whatIf;
};

beforeEach(() => {
  h.opsReads.length = 0;
  h.projects = {
    kind: "projects",
    projects: ["A", "B"]
      .map((projectId) => ({ projectId, title: projectId, status: "live", city: null, orgName: null }))
      .concat([{ projectId: "DONE", title: "DONE", status: "completed", city: null, orgName: null }]),
  };
  h.ops = {
    A: {
      project: project("A"),
      workers: [
        person(1, { readinessItems: [{ itemKey: "x", label: "x", status: "checked", note: null }] }),
        person(2, { viaTeam: true }),
        person(3),
      ],
    },
    B: { project: project("B"), workers: [person(4)] },
    FOREIGN: { project: project("FOREIGN"), workers: [] },
  };
  h.tasks = {
    A: ok([task("Klijuoti", "p1"), task("Baigta", "p1", "done"), task("Kita", "p3")]),
    B: ok([task("Laukia", null), task("Paskirta", "p4")]),
  };
  h.teams = { status: "ok", byProject: new Map([["A", [{ teamOrgId: "T", teamName: "Pirma", members: [{ profileId: "p2" }] }]]]) };
  h.brigades = { applied: true, teams: [{ id: "S", name: "Antra", members: [{ profileId: "p1" }, { profileId: "p3" }, { profileId: "p9" }] }, { id: "N", name: "Kitur", members: [{ profileId: "p9" }] }] };
  h.skills = { state: { status: "ok", count: 4 }, byWorker: new Map([["w1", ["tiling", "welding"]], ["w3", ["welding"]], ["w4", ["painting"]]]) };
  h.commitments = { status: "ok", commitments: [], undatedProjects: [] };
  h.availability = { status: "ok", unavailability: [], managedWorkerCount: 3 };
});

describe("what can be picked", () => {
  it("offers the acting organization's projects that are not completed", async () => {
    const r = await loadGroupMoveProjects();
    expect(r.kind === "ok" && r.projects.map((p) => p.projectId)).toEqual(["A", "B"]);
  });

  it("offers assigned teams and own teams, each with the members who are there", async () => {
    const r = await loadGroupMovePeople({ fromProjectId: "A" });
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.people).toHaveLength(3);
    expect(r.teams).toEqual([
      { teamId: "T", name: "Pirma", memberIds: ["p2"] },
      { teamId: "S", name: "Antra", memberIds: ["p1", "p3"] },
    ]);
  });

  it("a project outside the acting organization is refused before it is read", async () => {
    expect((await loadGroupMovePeople({ fromProjectId: "FOREIGN" })).kind).toBe("not-found");
    expect((await run(["p1"], "FOREIGN")).kind).toBe("not-found");
    expect((await run(["p1"], "DONE")).kind).toBe("not-found");
    expect(h.opsReads).toEqual([]);
  });
});

describe("both projects before and after", () => {
  it("counts people, tasks, checklist rows and recorded skills from rows", async () => {
    const w = await scenario(["p1", "p2"]);
    expect(w.from).toMatchObject({
      headcountBefore: 3,
      headcountAfter: 1,
      openTasksLeft: 1,
      readinessChecked: 1,
      readinessTotal: 1,
      skillsLost: ["tiling"],
      stayingWithoutSkills: 0,
    });
    expect(w.to).toMatchObject({
      headcountBefore: 1,
      headcountAfter: 3,
      unassignedTasks: 1,
      skillsGained: ["tiling", "welding"],
    });
    expect(w.people.map((p) => [p.name, p.through, p.dates])).toEqual([
      ["Darbuotojas Nr. 1", "person", "clear"],
      ["Darbuotojas Nr. 2", "team", "clear"],
    ]);
    expect(w.people[0].openTasks).toEqual(["Klijuoti"]);
  });

  it("a person already on the destination is not counted as arriving twice", async () => {
    (h.ops.B as { workers: unknown[] }).workers.push(person(1));
    const w = await scenario(["p1", "p3"]);
    expect(w.to).toMatchObject({ headcountBefore: 2, headcountAfter: 3 });
    expect(w.people[0].alreadyThere).toBe(true);
  });

  it("names a clash on the destination's dates, and ignores the two projects themselves", async () => {
    const c = { kind: "project", startDate: "2027-03-10", endDate: "2027-04-10" };
    h.commitments = {
      status: "ok",
      undatedProjects: [],
      commitments: [
        { ...c, workerId: "w1", sourceId: "C", label: "Projektas C" },
        { ...c, workerId: "w3", sourceId: "A", label: "Projektas A" },
      ],
    };
    const w = await scenario(["p1", "p3"]);
    expect(w.people[0]).toMatchObject({
      dates: "clash",
      clashes: [{ source: "project", label: "Projektas C", start: "2027-03-10", end: "2027-03-31" }],
    });
    expect(w.people[1].dates).toBe("clear");
  });

  it("refuses a scenario whose people are no longer all on the source", async () => {
    expect((await run(["p1", "p4"])).kind).toBe("not-found");
    expect((await run([])).kind).toBe("not-found");
    expect((await run(["p1"], "A")).kind).toBe("not-found");
  });
});

describe("unknown is never shown as none", () => {
  it("failed or cut reads answer null, and unread calendars answer unknown", async () => {
    h.tasks = { A: { status: "ok", tasks: [], error: "x" }, B: ok(Array.from({ length: 200 }, () => task("t", null))) };
    h.skills = { state: { status: "ok", count: 1, truncated: true }, byWorker: new Map() };
    h.availability = { status: "error" };
    h.teams = { status: "unavailable" };
    const w = await scenario(["p1"]);
    expect(w.from).toMatchObject({ openTasksLeft: null, skillsLost: null, stayingWithoutSkills: null });
    expect(w.to).toMatchObject({ unassignedTasks: null, skillsGained: null });
    expect(w.people[0]).toMatchObject({ openTasks: null, through: null, dates: "unknown" });
  });

  it("a destination without dates, a missing country and a person without a worker record", async () => {
    h.ops.B = { project: project("B", { startDate: null, endDate: null, country: null }), workers: [] };
    const undated = await scenario(["p1"]);
    expect(undated.people[0].dates).toBe("unknown");
    expect(undated.countryChanges).toBeNull();
    h.ops.B = { project: project("B"), workers: [] };
    h.ops.A = { project: project("A"), workers: [person(5, { workerId: "p5", viaTeam: true })] };
    expect((await scenario(["p5"])).people[0].dates).toBe("unknown");
  });
});

describe("the screen", () => {
  const read = (rel: string) => readFileSync(join(__dirname, "..", "..", rel), "utf8");
  const UI = read("components/app/move-simulation.tsx");

  it("is on the workforce planning page in both of its states", () => {
    expect(read("app/[locale]/dashboard/company/planning/page.tsx").split("<MoveSimulation ").length - 1).toBe(2);
  });

  it("writes only through the existing confirmed one-person move", () => {
    expect(UI.match(/dispatchWorkerAction\("([^"]+)"/g)).toEqual(['dispatchWorkerAction("company.move-worker"']);
    expect(UI.indexOf('prepareConfirmationAction("company.move-worker"')).toBeLessThan(UI.indexOf('dispatchWorkerAction("company.move-worker"'));
    expect(UI).toContain("expectedWorkspaceId: workspaceId ?? undefined");
    expect(UI).toContain('person.through === "person" && !person.alreadyThere && person.dates !== "clash"');
  });
});
