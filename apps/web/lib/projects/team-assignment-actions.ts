"use server";

import { revalidatePath } from "next/cache";

import {
  assignTeamToWork,
  callMoveTeamAssignment,
  endTeamAssignment,
  type EndTeamAssignmentResult,
  type TeamAssignResult,
} from "@/lib/projects/team-assignment";
import { moveTeamCore, type MoveTeamResult } from "@/lib/projects/move-team-core";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { isStaleWorkspaceContext } from "@/lib/conversation/dispatch-core";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";

/**
 * WRK-6 — assign a team to a project / work object / task as ONE relationship,
 * and end or replace it. Thin: shape-checks the ids and hands off to the ONE
 * composition; the database decides authority.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const optionalId = (v: string | null | undefined) => v == null || v === "" || UUID.test(v);

export async function assignTeamToWorkAction(input: {
  teamId: string;
  projectId: string;
  workObjectId?: string | null;
  taskId?: string | null;
  replaceAssignmentId?: string | null;
}): Promise<TeamAssignResult> {
  if (!UUID.test(input.teamId) || !UUID.test(input.projectId)) return { status: "error" };
  if (!optionalId(input.workObjectId) || !optionalId(input.taskId) || !optionalId(input.replaceAssignmentId)) {
    return { status: "error" };
  }
  const result = await assignTeamToWork({
    teamId: input.teamId,
    projectId: input.projectId,
    workObjectId: input.workObjectId || null,
    taskId: input.taskId || null,
    replaceAssignmentId: input.replaceAssignmentId || null,
  });
  if (result.status === "ok") {
    revalidatePath("/", "layout");
    if (result.outcome !== "already_assigned") {
      emitServerFunnelEvent(FUNNEL_EVENTS.projectAssigned, {
        source: "projects",
        metadata: { surface: "projects", role_context: "company" },
      });
    }
  }
  return result;
}

export async function endTeamAssignmentAction(input: {
  assignmentId: string;
  reason?: string | null;
}): Promise<EndTeamAssignmentResult> {
  if (!UUID.test(input.assignmentId)) return { status: "error" };
  const result = await endTeamAssignment({ assignmentId: input.assignmentId, reason: input.reason ?? null });
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}

/**
 * The project square's team move: ONE call of `move_team_assignment_v1`
 * through `moveTeamCore` (one transaction in the database; both authority
 * rules before any write; no two-write fallback). `requestId` is made once
 * per what-if on the screen and sent again on a retry: a replay writes
 * nothing and returns the recorded result. `expectedWorkspaceId` is the
 * workspace the screen was rendered for: a preview left open after a switch
 * in another tab is refused (`stale_context`) before the RPC, by the ONE
 * comparison (`isStaleWorkspaceContext`) against the ONE resolver
 * (`getWorkspaceContext`). Never authority: it can only refuse.
 */
export async function moveTeamAssignmentAction(input: {
  fromAssignmentId: string;
  toProjectId: string;
  requestId: string;
  expectedMemberIds: readonly string[];
  expectedWorkspaceId: string;
}): Promise<MoveTeamResult> {
  const members = Array.isArray(input.expectedMemberIds) ? input.expectedMemberIds : [];
  const expectedWorkspaceId = typeof input.expectedWorkspaceId === "string" ? input.expectedWorkspaceId : "";
  if (
    expectedWorkspaceId.length === 0 ||
    expectedWorkspaceId.length > 64 ||
    !UUID.test(input.fromAssignmentId) ||
    !UUID.test(input.toProjectId) ||
    !UUID.test(input.requestId) ||
    members.length === 0 ||
    members.length > 500 ||
    !members.every((m) => typeof m === "string" && UUID.test(m))
  ) {
    return { kind: "refused", code: "move_input_required" };
  }
  const result = await moveTeamCore(
    {
      fromAssignmentId: input.fromAssignmentId,
      toProjectId: input.toProjectId,
      requestId: input.requestId.toLowerCase(),
      expectedMemberIds: [...new Set(members.map((m) => m.toLowerCase()))],
    },
    (args) => callMoveTeamAssignment(args),
    {
      expected: expectedWorkspaceId,
      active: async () => (await getWorkspaceContext()).activeWorkspaceId,
      isStale: isStaleWorkspaceContext,
    },
  );
  if (result.kind === "moved" || result.kind === "already_moved" || result.kind === "unknown") {
    revalidatePath("/", "layout");
  }
  if (result.kind === "moved" && !result.replayed) {
    emitServerFunnelEvent(FUNNEL_EVENTS.projectAssigned, {
      source: "projects",
      metadata: { surface: "projects", role_context: "company" },
    });
  }
  return result;
}
