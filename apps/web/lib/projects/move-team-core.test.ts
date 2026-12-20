import { describe, expect, it, vi } from "vitest";

import type { EndTeamAssignmentResult, TeamAssignResult } from "@/lib/projects/team-assignment";

import { moveTeamCore } from "./move-team-core";

const input = { teamId: "t1", fromAssignmentId: "old", toProjectId: "p2" };
const created: TeamAssignResult = { status: "ok", outcome: "created", assignmentId: "new", memberCalendar: [] };
const ok: EndTeamAssignmentResult = { status: "ok", outcome: "ended" };
const refused: EndTeamAssignmentResult = { status: "not_authorized" };

describe("moving a team between projects", () => {
  it("assigns the destination first, then ends the source", async () => {
    const calls: string[] = [];
    const r = await moveTeamCore(input, {
      assign: vi.fn(async (t, p) => (calls.push(`assign ${t} ${p}`), created)),
      end: vi.fn(async (id) => (calls.push(`end ${id}`), ok)),
    });
    expect(calls).toEqual(["assign t1 p2", "end old"]);
    expect(r).toEqual({ ok: true, ended: true, assignmentId: "new" });
  });

  it("a refused destination writes nothing more", async () => {
    const end = vi.fn(async () => ok);
    const r = await moveTeamCore(input, { assign: async () => ({ status: "not_authorized" }), end });
    expect(r).toEqual({ ok: false, code: "not_authorized" });
    expect(end).not.toHaveBeenCalled();
  });

  it("a source that cannot be ended undoes the destination this move created", async () => {
    const end = vi.fn(async (id: string) => (id === "old" ? refused : ok));
    const r = await moveTeamCore(input, { assign: async () => created, end });
    expect(end.mock.calls.map((c) => c[0])).toEqual(["old", "new"]);
    expect(r).toEqual({ ok: false, code: "not_moved" });
  });

  it("a failed undo is reported as on both projects, never as moved", async () => {
    const r = await moveTeamCore(input, { assign: async () => created, end: async () => refused });
    expect(r).toEqual({ ok: true, ended: false, assignmentId: "new" });
  });

  it("a destination that already held the team is never ended by the undo", async () => {
    const end = vi.fn(async () => refused);
    const r = await moveTeamCore(input, {
      assign: async () => ({ ...created, outcome: "already_assigned" }),
      end,
    });
    expect(end).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ ok: true, ended: false, assignmentId: "new" });
  });
});
