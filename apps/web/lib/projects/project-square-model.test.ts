import { describe, expect, it } from "vitest";

import type { TeamAssignmentRow } from "@/lib/projects/team-assignment-model";

import {
  buildSquareColumns,
  sameProfileSet,
  squareCardMovable,
  squareMayMove,
  squareMoveRefusal,
  squareMoveTargets,
  squareTeamMoveOutcome,
  type SquareCard,
} from "./project-square-model";

/** Synthetic rows only. */
const team = (over: Partial<TeamAssignmentRow> & Pick<TeamAssignmentRow, "id" | "projectId" | "teamOrgId">): TeamAssignmentRow => ({
  teamName: "Crew",
  workObjectId: null,
  taskId: null,
  assignedAt: "2026-12-01T00:00:00Z",
  members: [],
  ...over,
});

const projects = [
  { id: "p1", title: "North", city: "Vilnius", status: "active" },
  { id: "p2", title: "South", city: null, status: "active" },
  { id: "p3", title: null, status: "active" },
  { id: "p4", title: "Done", status: "completed" },
];

const assignments = new Map([
  ["p1", [{ workerProfileId: "a", name: "Ana", avatarUrl: "https://x/a.jpg" }, { workerProfileId: "b", name: "Ben" }]],
  ["p2", [{ workerProfileId: "c", name: "Cid" }]],
]);

const teams = new Map<string, TeamAssignmentRow[]>([
  [
    "p1",
    [
      team({
        id: "ta1",
        projectId: "p1",
        teamOrgId: "t1",
        members: [
          { profileId: "b", workerId: "wb", name: "Ben" },
          { profileId: "d", workerId: "wd", name: "Dan" },
        ],
      }),
      team({ id: "ta2", projectId: "p1", teamOrgId: "t2", taskId: "task-1", members: [{ profileId: "e", workerId: null, name: null }] }),
    ],
  ],
  ["p2", [team({ id: "ta3", projectId: "p2", teamOrgId: "t3", members: [] })]],
]);

const build = (teamRows: ReadonlyMap<string, readonly TeamAssignmentRow[]> | null = teams) =>
  buildSquareColumns({
    projects,
    assignments,
    teams: teamRows,
    memberAvatars: new Map([["d", "https://x/d.jpg"]]),
    untitled: "Untitled",
  });

const card = (cols: ReturnType<typeof build>, key: string): SquareCard => {
  const found = cols.flatMap((c) => c.cards).find((c) => c.key === key);
  if (!found) throw new Error(key);
  return found;
};

describe("project square columns", () => {
  it("one column per unfinished project, untitled named, completed left out", () => {
    const cols = build();
    expect(cols.map((c) => c.projectId)).toEqual(["p1", "p2", "p3"]);
    expect(cols[2]!.title).toBe("Untitled");
  });

  it("person and team cards from the read rows; each person counted once", () => {
    const [p1] = build();
    expect(p1!.cards.map((c) => c.key)).toEqual(["t:p1:ta1", "t:p1:ta2", "p:p1:a", "p:p1:b"]);
    // a, b (individual and in a team), d, e
    expect(p1!.headcount).toBe(4);
    const crew = card(build(), "t:p1:ta1");
    expect(crew.kind === "team" && crew.members.map((m) => m.avatarUrl)).toEqual([null, "https://x/d.jpg"]);
    expect(card(build(), "p:p1:a")).toMatchObject({ kind: "person", avatarUrl: "https://x/a.jpg" });
  });

  it("unread team rows leave the head-count unknown, never a number", () => {
    const cols = build(null);
    expect(cols.every((c) => c.headcount === null)).toBe(true);
    expect(cols[0]!.cards.every((c) => c.kind === "person")).toBe(true);
  });

  it("unread person rows leave that project's head-count unknown, never a number", () => {
    const cols = buildSquareColumns({
      projects,
      assignments,
      teams,
      unreadAssignments: new Set(["p2"]),
      untitled: "Untitled",
    });
    expect(cols.map((c) => c.headcount)).toEqual([4, null, 0]);
  });

  it("an empty project counts zero people when the rows were read", () => {
    expect(build()[2]!.headcount).toBe(0);
  });
});

describe("which moves the board offers", () => {
  const cols = build();

  it("read-only without the right: no card is movable", () => {
    for (const c of cols.flatMap((x) => x.cards)) {
      expect(squareCardMovable(c, cols, false)).toBe(false);
      expect(squareMoveRefusal(c, "p3", cols, false)).toBe("read-only");
    }
  });

  it("a person moves to every other column they are not already individually on", () => {
    expect(squareMoveTargets(card(cols, "p:p1:a"), cols, true).map((c) => c.projectId)).toEqual(["p2", "p3"]);
    expect(squareMoveRefusal(card(cols, "p:p1:a"), "p1", cols, true)).toBe("same-column");
  });

  it("a team assigned to a task or work object is not moved between projects", () => {
    const scoped = card(cols, "t:p1:ta2");
    expect(squareMoveRefusal(scoped, "p2", cols, true)).toBe("scoped-team");
    expect(squareCardMovable(scoped, cols, true)).toBe(false);
  });

  it("a project-level team moves as a team, never onto a project it already holds", () => {
    expect(squareMoveTargets(card(cols, "t:p1:ta1"), cols, true).map((c) => c.projectId)).toEqual(["p2", "p3"]);
    const withT1OnP2 = buildSquareColumns({
      projects,
      assignments,
      teams: new Map([...teams, ["p2", [team({ id: "ta9", projectId: "p2", teamOrgId: "t1" })]]]),
      untitled: "Untitled",
    });
    expect(squareMoveRefusal(card(withT1OnP2, "t:p1:ta1"), "p2", withT1OnP2, true)).toBe("already-there");
  });

  it("a person already on the target is not offered it", () => {
    const both = buildSquareColumns({
      projects,
      assignments: new Map([...assignments, ["p2", [{ workerProfileId: "a", name: "Ana" }]]]),
      teams,
      untitled: "Untitled",
    });
    expect(squareMoveRefusal(card(both, "p:p1:a"), "p2", both, true)).toBe("already-there");
    expect(squareMoveRefusal(card(both, "p:p1:a"), "zz", both, true)).toBe("unknown-column");
  });
});

describe("who may move", () => {
  it("needs both the company role gate and the roster write", () => {
    expect(squareMayMove({ holdsCompanyRole: true, rosterAssignable: true })).toBe(true);
    expect(squareMayMove({ holdsCompanyRole: true, rosterAssignable: false })).toBe(false);
    expect(squareMayMove({ holdsCompanyRole: false, rosterAssignable: true })).toBe(false);
  });
});

describe("the square after a team Move", () => {
  it("shows a state word per outcome; nothing unprovable reads as moved", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(squareTeamMoveOutcome({ kind: "moved", assignmentId: id, replayed: false })).toBe("moved");
    expect(squareTeamMoveOutcome({ kind: "moved", assignmentId: id, replayed: true })).toBe("moved");
    expect(squareTeamMoveOutcome({ kind: "already_moved" })).toBe("changed");
    expect(squareTeamMoveOutcome({ kind: "not_authorized" })).toBe("failed");
    expect(squareTeamMoveOutcome({ kind: "refused", code: "request_reused" })).toBe("failed");
    expect(squareTeamMoveOutcome({ kind: "refused", code: "project_completed" })).toBe("failed");
    // The team's people are not the previewed ones: preview again.
    expect(squareTeamMoveOutcome({ kind: "refused", code: "member_set_changed" })).toBe("changed");
    expect(squareTeamMoveOutcome({ kind: "unavailable" })).toBe("unavailable");
    expect(squareTeamMoveOutcome({ kind: "unknown" })).toBe("unknown");
    // The workspace changed in another tab: nothing was sent.
    expect(squareTeamMoveOutcome({ kind: "stale_context" })).toBe("stale");
  });
});

describe("the same people", () => {
  it("compares sets of profile ids, never counts", () => {
    expect(sameProfileSet(["p", "q"], ["q", "p"])).toBe(true);
    expect(sameProfileSet(["p", "q", "q"], ["q", "p"])).toBe(true);
    expect(sameProfileSet(["P"], ["p"])).toBe(true);
    // T1 was [p, q], is [q] now, p still on the project through T2.
    expect(sameProfileSet(["p", "q"], ["q"])).toBe(false);
    // Same count, other people.
    expect(sameProfileSet(["p", "q"], ["q", "r"])).toBe(false);
    expect(sameProfileSet(["p", "", null], ["p"])).toBe(true);
    expect(sameProfileSet([], ["p"])).toBe(false);
  });
});
