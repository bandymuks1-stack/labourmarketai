import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/planning/worker-reservation", () => ({ checkWorkerReservation: vi.fn() }));

import { createClient } from "@/lib/supabase/server";
import { getEmployerWorkerCommitments } from "@/lib/planning/employer-committed-work";
import { getProjectTeamAssignments } from "./team-assignment";

// Reproduce the actual SQL slice and the REST row ceiling independently.
function seed(size: number, options: { rows?: number; failAt?: number; missing?: boolean; changedAnchor?: boolean } = {}) {
  const assignments = Array.from({ length: size }, (_, i) => ({
    id: "assignment-" + i, team_org_id: "team-" + i, project_id: "project",
    task_id: null, work_object_id: null, assigned_at: "2026-01-01",
  }));
  const batches: string[][] = [];
  const names: string[][] = [];
  const client = {
    from(table: string) {
      const rows = table === "team_assignments" ? assignments : table === "projects"
        ? [{ id: "project", title: "Test", start_date: "2027-01-01", end_date: "2027-01-07" }] : [];
      let take = rows.length;
      const q = {
        select: () => q, in: () => q, is: () => q, order: () => q, eq: () => q,
        limit: (n: number) => { take = n; return q; },
        then: (resolve: (v: unknown) => void) => resolve({ data: rows.slice(0, take), error: null }),
      };
      return q;
    },
    rpc(fn: string, args: { p_assignment_ids: string[] }) {
      const ids = args.p_assignment_ids;
      if (fn === "list_team_assignment_names_v1") {
        names.push(ids);
        return Promise.resolve({ data: ids.map(id => ({ assignment_id: id, team_name: "Name " + id })), error: null });
      }
      if (fn !== "list_team_assignment_members_v1") throw Error("unexpected RPC");
      batches.push(ids);
      const n = batches.length;
      const rows = ids.slice(0, 100).flatMap(id =>
        Array.from({ length: options.rows ?? 1 }, (_, i) => ({
          assignment_id: id, profile_id: "profile-" + id + "-" + i, worker_id: "worker-" + id + "-" + i, full_name: null,
        })),
      );
      const reply = (lo = 0, hi = 999) => {
        if (options.failAt === n) return { data: null, error: { code: options.missing ? "42883" : "57014" } };
        if (lo > 0 && lo >= rows.length) return { data: null, error: { code: "PGRST103" }, status: 416 };
        const data = rows.slice(lo, Math.min(hi + 1, lo + 1000));
        if (options.changedAnchor && lo > 0 && data[0]) data[0].profile_id = "changed";
        return { data, error: null };
      };
      return { range: (lo: number, hi: number) => Promise.resolve(reply(lo, hi)),
        then: (resolve: (v: unknown) => void) => resolve(reply()) };
    },
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return { batches, names };
}

describe("the project crew and its commitments use the same member scope", () => {
  it("keeps the 101st assignment attached to its own team with a single names read", async () => {
    const { batches, names } = seed(101);
    const result = await getProjectTeamAssignments(["project"]);
    if (result.status !== "ok") throw Error(result.status);
    expect(result.byProject.get("project")?.[100]).toMatchObject({
      teamOrgId: "team-100", teamName: "Name assignment-100",
      members: [{ profileId: "profile-assignment-100-0" }],
    });
    expect(batches.map(batch => batch.length)).toEqual([100, 1]);
    expect(names.map(batch => batch.length)).toEqual([101]);
  });

  it("does not claim coverage beyond the project or assignment read budget", async () => {
    seed(200);
    const exact = await getProjectTeamAssignments(Array(201).fill("project"));
    if (exact.status !== "ok") throw Error(exact.status);
    expect(exact.byProject.get("project")).toHaveLength(200);
    const { names, batches } = seed(201);
    expect((await getProjectTeamAssignments(["project"])).status).toBe("unavailable");
    seed(1);
    const distinct = Array.from({ length: 201 }, (_, i) => "p" + i);
    expect((await getProjectTeamAssignments(distinct)).status).toBe("unavailable");
    expect([names, batches]).toEqual([[], []]);
  });

  it("counts a worker in the last planning batch without inventing a free slot", async () => {
    const { batches } = seed(500);
    const workerId = "worker-assignment-499-0";
    const result = await getEmployerWorkerCommitments([workerId]);
    if (result.status !== "ok") throw Error(result.status);
    expect(result.commitments).toEqual([expect.objectContaining({ workerId, kind: "project" })]);
    expect(batches.map(batch => batch.length)).toEqual([100, 100, 100, 100, 100]);
  });

  it("distinguishes an exact REST page from overflow and a failed probe", async () => {
    seed(1, { rows: 1000 });
    const exact = await getProjectTeamAssignments(["project"]);
    if (exact.status !== "ok") throw Error(exact.status);
    expect(exact.byProject.get("project")?.[0]?.members).toHaveLength(1000);
    seed(1, { rows: 1001 });
    expect((await getProjectTeamAssignments(["project"])).status).toBe("unavailable");
    seed(1, { rows: 1000, failAt: 2 });
    expect((await getProjectTeamAssignments(["project"])).status).toBe("unavailable");
    seed(1, { rows: 1000, changedAnchor: true });
    expect((await getProjectTeamAssignments(["project"])).status).toBe("unavailable");
    seed(101, { rows: 10 });
    expect((await getProjectTeamAssignments(["project"])).status).toBe("unavailable");
  });

  it("never presents a failed later batch as a whole roster or a clear calendar", async () => {
    seed(101, { failAt: 2 });
    expect((await getProjectTeamAssignments(["project"])).status).toBe("unavailable");
    seed(101, { failAt: 2 });
    expect((await getEmployerWorkerCommitments(["worker-assignment-100-0"])).status).toBe("unavailable");
    seed(1, { failAt: 1, missing: true });
    expect((await getProjectTeamAssignments(["project"])).status).toBe("needs_migration");
  });
});
