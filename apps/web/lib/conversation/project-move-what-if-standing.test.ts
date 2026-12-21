import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE ONE-PERSON WHAT-IF AND THE SOURCE STANDING. The what-if answers from the
 * standing the confirmed move refuses by: team-only is not offered, a person a
 * team keeps is still counted on the source, and unread team rows leave the
 * source's "after" not known — never "they leave". Synthetic people only.
 */
const h = vi.hoisted(() => ({
  standing: { kind: "individual" } as unknown,
  ops: {} as Record<string, unknown>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ activeWorkspaceId: "org-a" }),
}));
vi.mock("@/lib/projects/project-workspace", () => ({ loadProjectsForResult: async () => ({ kind: "empty" }) }));
vi.mock("@/lib/projects/operations", () => ({ getProjectOperations: async (id: string) => h.ops[id] ?? null }));
vi.mock("@/lib/tasks/tasks", () => ({ listProjectTasks: async () => ({ status: "ok", tasks: [], error: null }) }));
vi.mock("@/lib/projects/team-assignment", () => ({
  getProjectTeamAssignments: async () => ({ status: "ok", byProject: new Map() }),
}));
vi.mock("@/lib/company/team-brigades", () => ({ getTeamBrigadesData: async () => ({ applied: false }) }));
vi.mock("@/lib/workforce/workforce", () => ({ readWorkerSkillReadings: async () => new Map() }));
vi.mock("@/lib/planning/employer-committed-work", () => ({
  getEmployerWorkerCommitments: async () => ({ status: "ok", commitments: [], undatedProjects: [] }),
}));
vi.mock("@/lib/planning/employer-availability", () => ({
  getEmployerWorkerAvailability: async () => ({ status: "ok", unavailability: [], managedWorkerCount: 0 }),
  unavailabilityOverlaps: () => false,
}));
// The reads behind the standing are tested with it (`move-source-standing.test.ts`);
// here it arrives as its answer.
vi.mock("@/lib/projects/move-source-standing", () => ({ readMoveSourceStanding: async () => h.standing }));

const { loadProjectMoveWhatIfForChat } = await import("./project-move");

const person = (n: number) => ({
  workerId: `w${n}`,
  workerProfileId: `p${n}`,
  name: `Darbuotojas Nr. ${n}`,
  viaTeam: false,
  readinessItems: [],
});
const project = (id: string) => ({
  id,
  title: `Projektas ${id}`,
  city: null,
  country: "LT",
  startDate: "2027-03-01",
  endDate: "2027-03-31",
  status: "live",
});
const ask = () => loadProjectMoveWhatIfForChat({ workerProfileId: "p1", fromProjectId: "A", toProjectId: "B" });
const scenario = async () => {
  const r = await ask();
  if (r.kind !== "ok") throw new Error(r.kind);
  return r.whatIf;
};

beforeEach(() => {
  h.standing = { kind: "individual" };
  h.ops = {
    A: { project: project("A"), workers: [person(1), person(2), person(3)] },
    B: { project: project("B"), workers: [person(4)] },
  };
});

describe("the one-person what-if reads the standing the confirmed move refuses by", () => {
  it("an individual assignment only: the person leaves the source", async () => {
    const w = await scenario();
    expect(w.from).toMatchObject({ headcountBefore: 3, headcountAfter: 2, staysViaTeams: [] });
    expect(w.to).toMatchObject({ headcountBefore: 1, headcountAfter: 2 });
  });

  it("also through a team: still counted on the source, the teams named", async () => {
    h.standing = { kind: "both", teams: ["Brigada Nr. 1", null] };
    const w = await scenario();
    expect(w.from).toMatchObject({ headcountBefore: 3, headcountAfter: 3, staysViaTeams: ["Brigada Nr. 1", null] });
    expect(w.to).toMatchObject({ headcountBefore: 1, headcountAfter: 2 });
  });

  it("team rows unread: the move is still offered, the source's 'after' is not known", async () => {
    h.standing = { kind: "individual-teams-unread" };
    const w = await scenario();
    expect(w.from).toMatchObject({ headcountBefore: 3, headcountAfter: null, staysViaTeams: null });
    expect(w.to).toMatchObject({ headcountBefore: 1, headcountAfter: 2 });
  });

  it("only through a team: nothing is offered, the source project is named for its page", async () => {
    h.standing = { kind: "team-only", teams: ["Brigada Nr. 1"] };
    expect(await ask()).toEqual({
      kind: "via-team-only",
      workerName: "Darbuotojas Nr. 1",
      fromProjectId: "A",
      fromTitle: "Projektas A",
      teams: ["Brigada Nr. 1"],
    });
  });

  it("not on the source, or a standing that could not be read: no scenario", async () => {
    h.standing = { kind: "absent" };
    expect(await ask()).toEqual({ kind: "not-found" });
    h.standing = { kind: "unavailable" };
    expect(await ask()).toEqual({ kind: "unavailable" });
  });
});
