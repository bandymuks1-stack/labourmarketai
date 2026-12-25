import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * How a person stands on the SOURCE of a one-person move (defect 2026-12-18):
 * a person on the source only through a team has no individual assignment to
 * end, so the move must refuse instead of leaving them on both projects.
 *
 * ONE classifier (`move-source-standing-model.ts`) answers it for the
 * confirmed move AND for the move simulation, so neither can offer a move the
 * other refuses.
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
import { sourceStandingOf, staysAfterMove } from "@/lib/conversation/project-group-move-model";
import { readMoveSourceStanding } from "./move-source-standing";
import {
  classifyMoveSource,
  moveSourceRefusalCode,
  sourceTeamSide,
  staysOnSourceThroughTeam,
  teamsOf,
} from "./move-source-standing-model";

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

  it("an unread fact is unknown: an individual assignment still moves, nothing else is claimed", () => {
    // The individual assignment exists: ending it is a real change whatever
    // the teams are. Whether a team keeps the person is then not known.
    expect(classifyMoveSource({ individual: true, teams: null })).toEqual({ kind: "individual-teams-unread" });
    // Without it, unread team rows cannot tell "only through a team" from "not there".
    expect(classifyMoveSource({ individual: false, teams: null })).toEqual({ kind: "unavailable" });
    expect(classifyMoveSource({ individual: null, teams: [] })).toEqual({ kind: "unavailable" });
    expect(classifyMoveSource({ individual: null, teams: ["Brigada A"] })).toEqual({ kind: "unavailable" });
  });

  it("only an individual assignment can be moved", () => {
    expect(moveSourceRefusalCode({ kind: "individual" })).toBeNull();
    expect(moveSourceRefusalCode({ kind: "both", teams: [] })).toBeNull();
    expect(moveSourceRefusalCode({ kind: "individual-teams-unread" })).toBeNull();
    expect(moveSourceRefusalCode({ kind: "team-only", teams: ["A"] })).toBe("via_team_only");
    expect(moveSourceRefusalCode({ kind: "absent" })).toBe("not_found");
    expect(moveSourceRefusalCode({ kind: "unavailable" })).toBe("unavailable");
  });
});

describe("what stays on the source, and the team rows as the classifier takes them", () => {
  it("only a person with both assignments stays; unread team rows are not known", () => {
    expect(staysOnSourceThroughTeam({ kind: "both", teams: ["Brigada A"] })).toBe(true);
    expect(staysOnSourceThroughTeam({ kind: "individual" })).toBe(false);
    expect(staysOnSourceThroughTeam({ kind: "individual-teams-unread" })).toBeNull();
    // Nothing of theirs ends, so nothing "stays after the move".
    expect(staysOnSourceThroughTeam({ kind: "team-only", teams: ["Brigada A"] })).toBe(false);
  });

  it("names every team that brings a person; a read that did not answer is null, never empty", () => {
    const read = { status: "ok" as const, byProject: new Map([[P, [team("Brigada A", [PERSON, "other"]), team(null, [PERSON])]]]) };
    const side = sourceTeamSide(read, P);
    expect(teamsOf(side, PERSON)).toEqual(["Brigada A", null]);
    expect(teamsOf(side, "other")).toEqual(["Brigada A"]);
    expect(teamsOf(side, "nobody")).toEqual([]);
    expect(teamsOf(sourceTeamSide(read, "another-project"), PERSON)).toEqual([]);
    expect(sourceTeamSide({ status: "unavailable" }, P)).toBeNull();
    expect(sourceTeamSide({ status: "needs_migration" }, P)).toBeNull();
    expect(teamsOf(null, PERSON)).toBeNull();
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

    // No individual row and unread team rows: not "absent", not "team only".
    asMock(readActiveAssignmentRows).mockResolvedValue({ data: [], error: null });
    asMock(getProjectTeamAssignments).mockResolvedValue({ status: "unavailable" });
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "unavailable" });
    asMock(getProjectTeamAssignments).mockRejectedValue(new Error("x"));
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "unavailable" });
  });

  // One contract with the simulation (2026-12-19): these two answered
  // "unavailable" and "individual" while the simulation offered the move with
  // "not known whether a team keeps them". The individual assignment is there,
  // so the move runs; the team side is said as not known.
  it("an individual assignment with unread team rows is movable, the team side unknown", async () => {
    asMock(readActiveAssignmentRows).mockResolvedValue({ data: [{ profile: PERSON }], error: null });
    asMock(getProjectTeamAssignments).mockResolvedValue({ status: "unavailable" });
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "individual-teams-unread" });
  });

  it("a team store that is not there is unread too, never 'no teams'", async () => {
    asMock(readActiveAssignmentRows).mockResolvedValue({ data: [{ profile: PERSON }], error: null });
    asMock(getProjectTeamAssignments).mockResolvedValue({ status: "needs_migration" });
    expect(await readMoveSourceStanding(P, PERSON)).toEqual({ kind: "individual-teams-unread" });
  });
});

describe("the simulation and the confirmed move read one standing", () => {
  // The same rows, read by each surface its own way: the confirmed move asks
  // the two reads; the simulation holds the roster row (`viaTeam` = on the
  // source solely through a team) and the team read.
  const teamRead = (read: "ok" | "unavailable" | "needs_migration", members: string[]) =>
    read === "ok"
      ? { status: read, byProject: new Map([[P, members.length > 0 ? [team("Brigada A", members)] : []]]) }
      : { status: read };

  for (const individual of [true, false]) {
    for (const inTeam of [true, false]) {
      for (const read of ["ok", "unavailable", "needs_migration"] as const) {
        // The roster lists the person only when one of the two brings them.
        if (!individual && !inTeam) continue;
        it(`individual=${individual}, in a team=${inTeam}, team rows ${read}`, async () => {
          const teams = teamRead(read, inTeam ? [PERSON] : []);
          asMock(readActiveAssignmentRows).mockResolvedValue({ data: individual ? [{ profile: PERSON }] : [], error: null });
          asMock(getProjectTeamAssignments).mockResolvedValue(teams);
          const action = await readMoveSourceStanding(P, PERSON);
          const simulation = sourceStandingOf({ workerProfileId: PERSON, viaTeam: !individual }, sourceTeamSide(teams, P));

          // Offered by the simulation exactly when the action does not refuse.
          expect(moveSourceRefusalCode(simulation) === null).toBe(moveSourceRefusalCode(action) === null);
          expect(moveSourceRefusalCode(action) === null).toBe(individual);
          // And the same answer to "does a team keep them on the source".
          if (individual) {
            expect(simulation).toEqual(action);
            expect(staysOnSourceThroughTeam(action)).toBe(read === "ok" ? inTeam : null);
          }
        });
      }
    }
  }

  it("a person the roster lists through a team is not offered even where the team rows were not read here", () => {
    expect(sourceStandingOf({ workerProfileId: PERSON, viaTeam: true }, null)).toEqual({ kind: "team-only", teams: [null] });
    expect(sourceStandingOf({ workerProfileId: PERSON, viaTeam: true }, new Map())).toEqual({ kind: "team-only", teams: [null] });
  });
});

describe("after a real move", () => {
  it("whether a team keeps the person is the move's own answer, read at confirm", () => {
    // `stillViaTeams` of company.move-worker: absent = no team, a list = those
    // teams, null = the team rows were not read.
    expect(staysAfterMove({})).toBe(false);
    expect(staysAfterMove({ stillViaTeams: ["Brigada A"] })).toBe(true);
    expect(staysAfterMove({ stillViaTeams: [] })).toBe(false);
    expect(staysAfterMove({ stillViaTeams: null })).toBeNull();
    expect(staysAfterMove(undefined)).toBe(false);
  });
});
