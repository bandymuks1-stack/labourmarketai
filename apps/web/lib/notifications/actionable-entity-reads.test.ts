import { beforeEach, describe, expect, it, vi } from "vitest";

const { client, governs } = vi.hoisted(() => ({ client: vi.fn(), governs: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: client }));
vi.mock("@/lib/company/managed-organizations", () => ({ getGovernedOrganizations: governs }));

import { getApprovalInstance } from "@/lib/approvals/approvals";
import { getTaskAttentionCounts, listMyTasks, readLinkedWorkTask } from "@/lib/tasks/tasks";

const ID = "f02b8d6b-4f8f-494b-99c3-284af789de6c";
const ORG = "5c540af2-107b-4a3c-ad5f-b48eb713f871";
const PROFILE = "viewer";
const INSTANCE = {
  id: ID, organization_id: ORG, title: "Requested tools", status: "pending",
  context_entity_type: "work_task", requester_profile_id: "requester", current_step_order: 2,
};
const STEP = { id: "current", instance_id: ID, step_order: 2, name: "Review", approval_mode: "single", status: "active" };
const SLOT = {
  id: "slot", instance_id: ID, instance_step_id: STEP.id, approver_profile_id: PROFILE,
  delegated_to_profile_id: null, decision: null,
};

function stubRows(rows: Record<string, unknown>, errors: Record<string, { code: string; message: string }> = {}) {
  const reads: [string, string, unknown][] = [];
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: PROFILE } } }) },
    from: (table: string) => {
      const result = { data: rows[table] ?? null, error: errors[table] ?? null };
      const pending = Promise.resolve(result);
      const query = {
        select: () => query,
        eq: (column: string, value: string) => { reads.push([table, column, value]); return query; },
        in: (column: string, values: string[]) => { reads.push([table, column, values]); return query; },
        or: (filter: string) => { reads.push([table, "actor", filter]); return query; },
        order: () => query,
        limit: () => query,
        maybeSingle: async () => result,
        then: pending.then.bind(pending),
      };
      return query;
    },
  };
  client.mockResolvedValue(db);
  return { db: db as never, reads };
}

beforeEach(() => {
  client.mockReset();
  governs.mockReset().mockResolvedValue([]);
});

describe("opening an actionable notification under the viewer's session", () => {
  it("never turns invalid, missing, or hidden approval IDs into broad reads", async () => {
    const { reads } = stubRows({});
    expect(await getApprovalInstance("../request")).toEqual({ status: "unavailable" });
    expect(client).not.toHaveBeenCalled();
    expect(await getApprovalInstance(ID)).toEqual({ status: "unavailable" });
    expect(reads).toEqual([["workflow_instances", "id", ID]]);
    expect(governs).not.toHaveBeenCalled();
  });

  it("offers the current decision for the approver or delegate and keeps handled requests readable", async () => {
    const { reads } = stubRows({
      workflow_instances: INSTANCE,
      workflow_instance_steps: [STEP],
      workflow_instance_approvers: [{ ...SLOT, approver_profile_id: "original", delegated_to_profile_id: PROFILE }],
    });
    await expect(getApprovalInstance(ID)).resolves.toMatchObject({
      status: "ok", instance: { id: ID, status: "pending" }, decisionStep: { id: STEP.id },
      canWithdraw: false, canCancel: false, canDelegate: false,
    });
    expect(reads).toEqual([
      ["workflow_instances", "id", ID],
      ["workflow_instance_steps", "instance_id", [ID]],
      ["workflow_instance_approvers", "instance_id", [ID]],
      ["workflow_transitions", "instance_id", [ID]],
    ]);
    stubRows({
      workflow_instances: INSTANCE,
      workflow_instance_steps: [STEP],
      workflow_instance_approvers: [SLOT],
    });
    await expect(getApprovalInstance(ID)).resolves.toMatchObject({
      decisionStep: { id: STEP.id }, canDelegate: true,
    });
    stubRows({
      workflow_instances: { ...INSTANCE, status: "approved", requester_profile_id: PROFILE },
      workflow_instance_steps: [{ ...STEP, status: "approved" }],
      workflow_instance_approvers: [{ ...SLOT, decision: "approved" }],
    });
    await expect(getApprovalInstance(ID)).resolves.toMatchObject({
      status: "ok", instance: { id: ID, status: "approved" }, decisionStep: undefined, canWithdraw: false, canCancel: false,
    });
    expect(governs).not.toHaveBeenCalled();
  });

  it("separates the requester's withdrawal from a governing actor's cancellation", async () => {
    stubRows({ workflow_instances: { ...INSTANCE, requester_profile_id: PROFILE } });
    await expect(getApprovalInstance(ID)).resolves.toMatchObject({ canWithdraw: true, canCancel: false });
    expect(governs).not.toHaveBeenCalled();

    stubRows({ workflow_instances: INSTANCE, workflow_instance_steps: [STEP] });
    governs.mockResolvedValue([{ id: "another-organization" }]);
    await expect(getApprovalInstance(ID)).resolves.toMatchObject({ canWithdraw: false, canCancel: false });
    governs.mockResolvedValue([{ id: ORG }]);
    await expect(getApprovalInstance(ID)).resolves.toMatchObject({ canWithdraw: false, canCancel: true });
  });

  it("does not offer an action after a failed approval timeline read", async () => {
    stubRows({ workflow_instances: INSTANCE }, {
      workflow_instance_steps: { code: "unexpected", message: "synthetic read failure" },
    });
    await expect(getApprovalInstance(ID)).resolves.toEqual({ status: "error" });
    expect(governs).not.toHaveBeenCalled();
  });

  it("reads a completed task by its exact ID rather than the open or bounded list", async () => {
    const { db, reads } = stubRows({
      work_tasks: [{ id: ID, project_id: ORG, status: "done", priority: "normal", title: "Done task" }],
    });
    await expect(readLinkedWorkTask(db, ID, ORG)).resolves.toMatchObject({
      status: "ok", tasks: [{ id: ID, status: "done" }],
    });
    expect(reads).toEqual([["work_tasks", "id", ID], ["work_tasks", "project_id", ORG]]);
  });

  it("counts and displays the same caller's open overdue-or-blocked rows on the UTC day", async () => {
    const now = new Date("2026-11-29T00:01:00Z");
    vi.useFakeTimers().setSystemTime(now);
    try {
      const rows = [
        { id: "late", status: "todo", due_at: "2026-11-28T23:59:00Z" },
        { id: "both", status: "blocked", due_at: "2026-11-27T12:00:00Z" },
        { id: "blocked", status: "blocked", due_at: null },
        { id: "today", status: "todo", due_at: "2026-11-29T00:00:00Z" },
        { id: "finished", status: "done", due_at: "2026-11-27T19:00:00Z" },
      ].map((row) => ({ ...row, priority: "normal" }));
      const { reads } = stubRows({ work_tasks: rows });
      await expect(getTaskAttentionCounts()).resolves.toEqual({ overdue: 2, blocked: 2, total: 3 });
      await expect(listMyTasks(now)).resolves.toMatchObject({
        status: "ok", tasks: [{ id: "late" }, { id: "both" }, { id: "blocked" }],
      });
      expect(reads.slice(0, 2)).toEqual(reads.slice(2));
      expect(reads[0]).toEqual(["work_tasks", "actor", "assignee_profile_id.eq.viewer,created_by.eq.viewer"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
