import { describe, expect, it, vi } from "vitest";

import { moveTeamCore, moveTeamOutcome } from "./move-team-core";

const NEW = "11111111-1111-4111-8111-111111111111";
const input = { fromAssignmentId: "old", toProjectId: "p2", requestId: "r1", expectedMemberIds: ["m1", "m2"] };
const err = (code: string, message = "") => ({ data: null, error: { code, message } });

describe("moving a team between projects", () => {
  it("is one call of the one RPC with the source, the target and the request", async () => {
    const call = vi.fn(async () => ({ data: { outcome: "moved", assignment_id: NEW, target_active: true }, error: null }));
    const r = await moveTeamCore(input, call);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith({
      sourceAssignmentId: "old",
      targetProjectId: "p2",
      requestId: "r1",
      expectedMemberIds: ["m1", "m2"],
    });
    expect(r).toEqual({ kind: "moved", assignmentId: NEW, replayed: false });
  });

  it("a replay of the same request is the recorded move, never a second one", () => {
    expect(moveTeamOutcome({ data: { outcome: "replayed", assignment_id: NEW, target_active: true }, error: null })).toEqual({
      kind: "moved",
      assignmentId: NEW,
      replayed: true,
    });
  });

  it("a late replay whose target has ended since is not a move", () => {
    expect(moveTeamOutcome({ data: { outcome: "replayed", assignment_id: NEW, target_active: false }, error: null })).toEqual({
      kind: "already_moved",
    });
  });

  it("an ended source is already moved", () => {
    expect(moveTeamOutcome(err("22023", "source_not_active"))).toEqual({ kind: "already_moved" });
  });

  it("authority refused: not_authorized, whichever rule failed", () => {
    expect(moveTeamOutcome(err("42501", "Not authorized to move this team assignment"))).toEqual({ kind: "not_authorized" });
    expect(moveTeamOutcome(err("42501", "Not authenticated"))).toEqual({ kind: "not_authorized" });
  });

  it("named refusals are refused with their word", () => {
    for (const word of [
      "request_reused",
      "one_scope_only",
      "same_project",
      "not_a_team",
      "project_completed",
      "team_has_no_members",
      "member_set_changed",
      "already_on_target",
      "move_input_required",
    ] as const) {
      expect(moveTeamOutcome(err("22023", word))).toEqual({ kind: "refused", code: word });
    }
    // The request id taken by a concurrent move of another row.
    expect(moveTeamOutcome(err("23505", "duplicate key"))).toEqual({ kind: "refused", code: "request_reused" });
  });

  it("an RPC not in the database is unavailable, never a two-write fallback", async () => {
    expect(moveTeamOutcome(err("42883"))).toEqual({ kind: "unavailable" });
    expect(moveTeamOutcome(err("PGRST202"))).toEqual({ kind: "unavailable" });
    const call = vi.fn(async () => err("PGRST202"));
    expect(await moveTeamCore(input, call)).toEqual({ kind: "unavailable" });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("no answer, an unknown word or a malformed answer is unknown, never moved", async () => {
    expect(await moveTeamCore(input, async () => Promise.reject(new Error("socket hang up")))).toEqual({ kind: "unknown" });
    expect(moveTeamOutcome(err("08006"))).toEqual({ kind: "unknown" });
    expect(moveTeamOutcome(err("22023", "something_else"))).toEqual({ kind: "unknown" });
    expect(moveTeamOutcome({ data: null, error: null })).toEqual({ kind: "unknown" });
    expect(moveTeamOutcome({ data: { outcome: "moved", assignment_id: "x" }, error: null })).toEqual({ kind: "unknown" });
    expect(moveTeamOutcome({ data: { outcome: "created", assignment_id: NEW }, error: null })).toEqual({ kind: "unknown" });
    expect(moveTeamOutcome({ data: { outcome: "replayed", assignment_id: NEW }, error: null })).toEqual({ kind: "unknown" });
  });

  it("a screen rendered for another workspace is refused before the call", async () => {
    const call = vi.fn(async () => ({ data: { outcome: "moved", assignment_id: NEW, target_active: true }, error: null }));
    const isStale = (e: string, a: string) => e.toLowerCase() !== a.toLowerCase();
    const r = await moveTeamCore(input, call, { expected: "org-a", active: async () => "org-b", isStale });
    expect(r).toEqual({ kind: "stale_context" });
    expect(call).not.toHaveBeenCalled();
    const same = await moveTeamCore(input, call, { expected: "ORG-A", active: async () => "org-a", isStale });
    expect(same).toEqual({ kind: "moved", assignmentId: NEW, replayed: false });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("a workspace that cannot be read is no answer, never a call", async () => {
    const call = vi.fn(async () => ({ data: null, error: null }));
    const r = await moveTeamCore(input, call, {
      expected: "org-a",
      active: async () => {
        throw new Error("no session");
      },
      isStale: () => false,
    });
    expect(r).toEqual({ kind: "unknown" });
    expect(call).not.toHaveBeenCalled();
  });
});
