import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * How a person stands on the SOURCE of a one-person move (defect 2026-12-18):
 * a person on the source only through a team has no individual assignment to
 * end, so the move must refuse instead of leaving them on both projects.
 */

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/projects/operations", () => ({
  readActiveAssignmentRows: vi.fn(),
  toOpsAssignmentRows: (rows: { profile: string }[]) =>
    rows.map((r) => ({ workerId: `w-${r.profile}`, workerProfileId: r.profile, name: "x", hasRealName: false, assignedAt: "" })),
}));
vi.mock("@/lib/projects/team-assignment", () => ({ getProjectTeamAssignments: vi.fn() }));

import { readActiveAssignmentRows } from "@/lib/projects/operations";
import { getProjectTeamAssignments } from "@/lib/projects/team-assignment";
import { classifyMoveSource, moveSourceRefusalCode, readMoveSourceStanding } from "./move-source-standing";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asMock = (f: unknown) => f as any;
const P = "project-a";
const PERSON = "person-1";

function team(name: string | null, members: string[]) {
  return {
    id: `ta-${name}`,
    teamOrgId: `org-${name}`,
    teamName: name,
    projectId: P,
    workObjectId: null,
    taskId: null,
    assignedAt: "2026-12-01",
    members: members.map((profileId) => ({ profileId, workerId: null, name: null })),
  };
}

function given(individual: string[], teams: ReturnType<typeof team>[]) {
  asMock(readActiveAssignmentRows).mockResolvedValue({ data: individual.map((profile) => ({ profile })), error: null });
  asMock(getProjectTeamAssignments).mockResolvedValue({ status: "ok", byProject: new Map([[P, teams]]) });
}

beforeEach(() => vi.clearAllMocks());

describe("classifyMoveSource", () => {
  it("individual only, both, team only, absent", () => {
    expect(classifyMoveSource({ individual: true, teams: [] })).toEqual({ kind: "individual" });
    expect(classifyMoveSource({ individual: true, teams: ["Brigada A"] })).toEqual({ kind: "both", teams: ["Brigada A"] });
    expect(classifyMoveSource({ individual: false, teams: ["Brigada A"] })).toEqual({ kind: "team-only", teams: ["Brigada A"] });
    expect(classifyMoveSource({ individual: false, teams: [] })).toEqual({ kind: "absent" });
  });

  it("only an individual assignment can be moved", () => {
    expect(moveSourceRefusalCode({ kind: "individual" })).toBeNull();
    expect(moveSourceRefusalCode({ kind: "both", teams: [] })).toBeNull();
    expect(moveSourceRefusalCode({ kind: "team-only", teams: ["A"] })).toBe("via_team_only");
    expect(moveSourceRefusalCode({ kind: "absent" })).toBe("not_found");
    expect(moveSourceRefusalCode({ kind: "unavailable" })).toBe("unavailable");
  });
});

describe("readMoveSourceStanding — from the roster's own two reads", () => {
  it("team only: the person is a member of an assigned team, no individual row", async () => {
    given(["someone-else"], [team("Brigada A", [PERSON, "someone-else"])]);
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "team-only", teams: ["Brigada A"] });
  });

  it("both: individual row and a team", async () => {
    given([PERSON], [team("Brigada A", [PERSON]), team("Brigada B", ["other"])]);
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "both", teams: ["Brigada A"] });
  });

  it("individual only", async () => {
    given([PERSON], [team("Brigada B", ["other"])]);
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "individual" });
  });

  it("an unnamed team stays a team (null name), never dropped", async () => {
    given([], [team(null, [PERSON])]);
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "team-only", teams: [null] });
  });

  it("a failed read is unknown, never 'no assignment'", async () => {
    asMock(readActiveAssignmentRows).mockResolvedValue({ data: null, error: { code: "XX000" } });
    asMock(getProjectTeamAssignments).mockResolvedValue({ status: "ok", byProject: new Map() });
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "unavailable" });

    asMock(readActiveAssignmentRows).mockResolvedValue({ data: [{ profile: PERSON }], error: null });
    asMock(getProjectTeamAssignments).mockResolvedValue({ status: "unavailable" });
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "unavailable" });
  });

  it("a database without team assignments has no team side", async () => {
    asMock(readActiveAssignmentRows).mockResolvedValue({ data: [{ profile: PERSON }], error: null });
    asMock(getProjectTeamAssignments).mockResolvedValue({ status: "needs_migration" });
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "individual" });
  });
});
