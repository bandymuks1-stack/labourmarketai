"use server";

import "server-only";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { emitWorkTaskAssignedNotification } from "@/lib/notifications/event-emitters";
import { createWorkTaskCore, isStructureOutcome } from "@/lib/tasks/create-task-core";
import { setWorkTaskStatusCore, type SetWorkTaskStatusCoreResult } from "@/lib/tasks/set-task-status-core";
import { checkTaskAssignmentReservation } from "@/lib/tasks/task-reservation";
import { getTaskCollaboration, readWorkTaskAssignmentFacts } from "@/lib/tasks/tasks";
import {
  WORK_TASK_DESCRIPTION_MAX,
  WORK_TASK_TITLE_MAX,
  WORK_TASK_TITLE_MIN,
  isMigrationMissingCode,
  parseTaskReturnView,
  isValidWorkTaskPriority,
  isValidWorkTaskStatus,
  statusChangeAdvisory,
} from "@/lib/tasks/task-model";

/**
 * Work-task write actions (control room PR D; train D collaboration slice).
 *
 * The ONLY write paths are the gated SECURITY DEFINER RPCs. Train D adds the
 * v2 collaboration set (20260817151000):
 *
 *   - create_work_task_v2(…, p_object_id, p_assignee_profile_id) — returns
 *     the NEW TASK ID on success (soft failures stay outcome words);
 *   - assign_work_task_v1(p_task_id, p_assignee_profile_id) — managing
 *     roles assign any active org member / engaged worker; personal tasks
 *     stay self-assign-only;
 *   - update_work_task_v2(…, p_object_id);
 *   - set_work_task_status_v2 — forward transitions only (terminal states
 *     do not move here);
 *   - reopen_work_task_v1 — the ONE reopen path (done → in_progress,
 *     cancelled → todo), managing roles only;
 *   - add/remove_work_task_dependency_v1 — dependency edges with RPC-level
 *     CYCLE REJECTION.
 *
 * VERSION FALLBACK (the booking-actions precedent): while the LEAD has not
 * applied the v2 migration, the v2 RPCs are missing (42883/PGRST202). Plain
 * create/edit/status calls fall back to the APPLIED v1 RPCs so the live
 * surface never regresses; v2-ONLY capabilities (assign-to-other, object
 * link, dependencies) report `needs_migration` honestly instead.
 *
 * All RPCs re-check authorization server-side. After a successful
 * assign-to-other the durable work_task_assigned notification is emitted
 * FIRE-AND-FORGET with the admin client (recipient resolved from the task
 * row, never from caller input; self-assignment emits nothing).
 *
 * NATIVE-NAV forms: each action always redirects back to the tasks page
 * with an honest `?notice=` outcome — feedback is the navigation itself.
 *
 * INTERNAL ONLY: creating or updating a task sends nothing outside the
 * product — no email, no SMS, no push, no Telegram, no webhook.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

const UUID_RX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RX = /^\d{4}-\d{2}-\d{2}$/;
const LOCALE_RX = /^[a-z]{2}$/;

type Notice =
  | "created"
  | "updated"
  | "invalid"
  | "needs_migration"
  | "not_authorized"
  | "not_found"
  | "limit_reached"
  | "cycle"
  | "invalid_structure"
  | "relink_required"
  | "error";

/** Rebuild the tasks-page URL from VALIDATED parts only (never raw input). */
function tasksUrl(
  locale: string,
  notice: Notice,
  view: string | null,
  project: string | null,
  advisory: Advisory = {},
): string {
  const params = new URLSearchParams();
  if (view === "board" || view === "attention") params.set("view", view);
  if (project && UUID_RX.test(project)) params.set("project", project);
  params.set("notice", notice);
  // ADVISORY ONLY (SEP-2) — codes and counts, never names or labels: the
  // page re-derives any detail under the viewer's own session.
  if (advisory.blockersOpen && advisory.blockersOpen > 0) {
    params.set("advisory", "blockers_open");
    params.set("n", String(Math.min(advisory.blockersOpen, 99)));
  }
  if (advisory.reservation && advisory.reservationTaskId) {
    params.set("reservation", advisory.reservation);
    params.set("rtask", advisory.reservationTaskId);
  }
  return `/${locale}/dashboard/tasks?${params.toString()}`;
}

/** Non-blocking notes riding on a SUCCESSFUL write's redirect. */
type Advisory = {
  /** Open blockers of a task just moved to in_progress / done. */
  blockersOpen?: number;
  /** Assignee's calendar verdict on the task's due day. */
  reservation?: "collides" | "unknown";
  reservationTaskId?: string;
};

type FormContext = {
  locale: string;
  view: string | null;
  project: string | null;
};

function readContext(formData: FormData): FormContext {
  const rawLocale = String(formData.get("locale") ?? "lt");
  return {
    locale: LOCALE_RX.test(rawLocale) ? rawLocale : "lt",
    view: parseTaskReturnView(formData.get("view")),
    project: String(formData.get("project") ?? "") || null,
  };
}

function noticeForRpcError(error: { code?: string }): Notice {
  if (isMigrationMissingCode(error.code)) return "needs_migration";
  if (error.code === "42501") return "not_authorized";
  return "error";
}

function noticeForOutcome(outcome: string, okNotice: Notice): Notice {
  if (outcome === "created" || outcome === "updated") return okNotice;
  if (UUID_RX.test(outcome)) return okNotice; // create v2 returns the id
  if (outcome === "not_allowed") return "not_authorized";
  if (outcome === "not_found") return "not_found";
  if (outcome === "task_limit_reached" || outcome === "limit_reached") {
    return "limit_reached";
  }
  if (outcome === "cycle") return "cycle";
  if (isStructureOutcome(outcome)) return "invalid_structure";
  // The task (or a subtask) has live journal evidence: re-staging it would
  // silently move that evidence to another stage — unlink/relink first.
  if (outcome === "evidence_linked") return "relink_required";
  return "invalid";
}

function finish(ctx: FormContext, notice: Notice, advisory: Advisory = {}): never {
  if (notice === "created" || notice === "updated") {
    revalidatePath("/", "layout");
  }
  redirect(tasksUrl(ctx.locale, notice, ctx.view, ctx.project, advisory));
}

/** Create a work task through create_work_task_v2 (v1 fallback while the
 *  train-D migration is unapplied and no v2-only field is used). */
export async function createWorkTaskAction(formData: FormData): Promise<void> {
  const ctx = readContext(formData);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) finish(ctx, "not_authorized");

  // THE ONE create (lib/tasks/create-task-core.ts): the chat's
  // `company.create-task` inserts through the same core. This action keeps
  // its form contract and its redirect-with-notice; nothing else.
  const result = await createWorkTaskCore(supabase, user!.id, {
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    priority: String(formData.get("priority") ?? "normal"),
    dueDate: String(formData.get("dueDate") ?? ""),
    projectId: String(formData.get("projectId") ?? ""),
    objectId: String(formData.get("objectId") ?? ""),
    stageId: String(formData.get("stageId") ?? ""),
    parentTaskId: String(formData.get("parentTaskId") ?? ""),
    assigneeProfileId: String(formData.get("assigneeProfileId") ?? ""),
    assignSelf: formData.get("assignSelf") === "on",
  });
  finish(ctx, result.kind === "created" ? "created" : result.kind);
}

/** Move a task along the honest forward transitions
 *  (set_work_task_status_v2; v1 fallback pre-apply). */
export async function setWorkTaskStatusAction(
  formData: FormData,
): Promise<void> {
  const ctx = readContext(formData);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) finish(ctx, "not_authorized");

  const taskId = String(formData.get("taskId") ?? "").trim();
  if (!UUID_RX.test(taskId)) finish(ctx, "invalid");
  const status = String(formData.get("status") ?? "").trim();
  if (!isValidWorkTaskStatus(status)) finish(ctx, "invalid");

  // THE ONE status write (owner contract §5.5) — shared with the chat's
  // sentence; the core carries the v2 → v1 fallback and the RPC's outcomes.
  const r = await setWorkTaskStatusCore(supabase, taskId, status);
  if (r.kind !== "updated") finish(ctx, noticeForCoreOutcome(r.kind));

  // ADVISORY (SEP-2): the RPC does not enforce dependencies and neither does
  // this. The move has happened; if open blockers remain the result says so.
  // A failed or hidden read yields no note — it never turns into a refusal.
  let blockersOpen = 0;
  try {
    const collab = await getTaskCollaboration([taskId]);
    blockersOpen =
      statusChangeAdvisory(status, collab.blockersByTask[taskId] ?? [])?.openBlockers ?? 0;
  } catch {
    blockersOpen = 0;
  }
  finish(ctx, "updated", { blockersOpen });
}

function noticeForCoreOutcome(kind: SetWorkTaskStatusCoreResult["kind"]): Notice {
  switch (kind) {
    case "updated":
      return "updated";
    case "needs_migration":
      return "needs_migration";
    case "not_authorized":
      return "not_authorized";
    case "not_found":
      return "not_found";
    case "error":
      return "error";
    default:
      return "invalid";
  }
}

/** Edit bounded task fields through update_work_task_v2 (v1 fallback while
 *  unapplied and no object link is posted). */
export async function updateWorkTaskAction(formData: FormData): Promise<void> {
  const ctx = readContext(formData);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) finish(ctx, "not_authorized");

  const taskId = String(formData.get("taskId") ?? "").trim();
  if (!UUID_RX.test(taskId)) finish(ctx, "invalid");

  const title = String(formData.get("title") ?? "").trim();
  if (title.length < WORK_TASK_TITLE_MIN || title.length > WORK_TASK_TITLE_MAX) {
    finish(ctx, "invalid");
  }

  const description = String(formData.get("description") ?? "").trim();
  if (description.length > WORK_TASK_DESCRIPTION_MAX) finish(ctx, "invalid");

  const priority = String(formData.get("priority") ?? "normal");
  if (!isValidWorkTaskPriority(priority)) finish(ctx, "invalid");

  const dueDate = String(formData.get("dueDate") ?? "").trim();
  if (dueDate && !DATE_RX.test(dueDate)) finish(ctx, "invalid");

  const objectId = String(formData.get("objectId") ?? "").trim();
  if (objectId && !UUID_RX.test(objectId)) finish(ctx, "invalid");

  // Stage / parent are posted only when the edit form rendered them (the
  // structure columns are readable). Present → sent ('' clears, uuid sets);
  // absent → NOT sent, so the RPC leaves the structure untouched and the
  // call keeps the exact pre-migration argument set.
  const hasStage = formData.has("stageId");
  const hasParent = formData.has("parentTaskId");
  const stageId = String(formData.get("stageId") ?? "").trim();
  const parentTaskId = String(formData.get("parentTaskId") ?? "").trim();
  if (stageId && !UUID_RX.test(stageId)) finish(ctx, "invalid");
  if (parentTaskId && !UUID_RX.test(parentTaskId)) finish(ctx, "invalid");

  const { data, error } = await asAny(supabase).rpc("update_work_task_v2", {
    p_task_id: taskId,
    p_title: title,
    p_description: description,
    p_priority: priority,
    p_due_date: dueDate,
    p_object_id: objectId,
    // A subtask INHERITS its parent's stage: when a parent is chosen the
    // stage field is not sent (the RPC would otherwise compare it).
    ...(hasStage && !parentTaskId ? { p_stage_id: stageId } : {}),
    ...(hasParent ? { p_parent_task_id: parentTaskId } : {}),
  });
  if (error && isMigrationMissingCode(error.code)) {
    if (objectId || hasStage || hasParent) finish(ctx, "needs_migration");
    const v1 = await asAny(supabase).rpc("update_work_task_v1", {
      p_task_id: taskId,
      p_title: title,
      p_description: description,
      p_priority: priority,
      p_due_date: dueDate,
    });
    if (v1.error) finish(ctx, noticeForRpcError(v1.error));
    finish(ctx, noticeForOutcome(String(v1.data ?? ""), "updated"));
  }
  if (error) finish(ctx, noticeForRpcError(error));
  finish(ctx, noticeForOutcome(String(data ?? ""), "updated"));
}

/** Assign / unassign a task (assign_work_task_v1 — managing roles; a
 *  personal task stays self-assign-only). v2-ONLY: no v1 fallback exists,
 *  the pre-apply notice is the honest `needs_migration`. */
export async function assignWorkTaskAction(formData: FormData): Promise<void> {
  const ctx = readContext(formData);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) finish(ctx, "not_authorized");

  const taskId = String(formData.get("taskId") ?? "").trim();
  if (!UUID_RX.test(taskId)) finish(ctx, "invalid");
  const assignee = String(formData.get("assigneeProfileId") ?? "").trim();
  if (assignee && !UUID_RX.test(assignee)) finish(ctx, "invalid");

  const { data, error } = await asAny(supabase).rpc("assign_work_task_v1", {
    p_task_id: taskId,
    p_assignee_profile_id: assignee,
  });
  if (error) finish(ctx, noticeForRpcError(error));

  const outcome = String(data ?? "");
  if (outcome === "updated" && assignee && assignee !== user!.id) {
    // AWAITED — survives the serverless freeze; never throws. The recipient
    // is the STORED assignee, read back under the actor's own session.
    await emitWorkTaskAssignedNotification(
      await readWorkTaskAssignmentFacts(supabase, taskId, user!.id),
    );
  }
  const notice = noticeForOutcome(outcome, "updated");
  if (outcome !== "updated" || !assignee || notice !== "updated") finish(ctx, notice);

  // ADVISORY (SEP-2): is the new assignee already committed on the due day?
  // Asked AFTER the write, never throws, records nothing. `clear` and "not
  // applicable" say nothing; `unknown` is surfaced as unknown, never as clear.
  const verdict = await checkTaskAssignmentReservation(supabase, taskId);
  finish(
    ctx,
    "updated",
    verdict && verdict.state !== "clear"
      ? { reservation: verdict.state, reservationTaskId: taskId }
      : {},
  );
}

/** Reopen finished work (reopen_work_task_v1 — managing roles; done →
 *  in_progress, cancelled → todo). Pre-apply the v1 status RPC still
 *  honours the same request so the existing control never dies. */
export async function reopenWorkTaskAction(formData: FormData): Promise<void> {
  const ctx = readContext(formData);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) finish(ctx, "not_authorized");

  const taskId = String(formData.get("taskId") ?? "").trim();
  if (!UUID_RX.test(taskId)) finish(ctx, "invalid");

  const { data, error } = await asAny(supabase).rpc("reopen_work_task_v1", {
    p_task_id: taskId,
  });
  if (error && isMigrationMissingCode(error.code)) {
    // Pre-apply fallback: the applied v1 status RPC performs the same
    // transition under its (looser) v1 authority — the behaviour the page
    // shipped with. Once v2 applies, the gated path above takes over.
    const v1 = await asAny(supabase).rpc("set_work_task_status_v1", {
      p_task_id: taskId,
      p_status: "todo",
    });
    if (v1.error) finish(ctx, noticeForRpcError(v1.error));
    finish(ctx, noticeForOutcome(String(v1.data ?? ""), "updated"));
  }
  if (error) finish(ctx, noticeForRpcError(error));
  finish(ctx, noticeForOutcome(String(data ?? ""), "updated"));
}

/** Add one dependency edge (add_work_task_dependency_v1 — cycle-rejecting).
 *  v2-ONLY: pre-apply reports `needs_migration`. */
export async function addTaskDependencyAction(
  formData: FormData,
): Promise<void> {
  const ctx = readContext(formData);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) finish(ctx, "not_authorized");

  const blockedTaskId = String(formData.get("taskId") ?? "").trim();
  const blockerTaskId = String(formData.get("blockerTaskId") ?? "").trim();
  if (!UUID_RX.test(blockedTaskId) || !UUID_RX.test(blockerTaskId)) {
    finish(ctx, "invalid");
  }

  const { data, error } = await asAny(supabase).rpc(
    "add_work_task_dependency_v1",
    {
      p_blocker_task_id: blockerTaskId,
      p_blocked_task_id: blockedTaskId,
    },
  );
  if (error) finish(ctx, noticeForRpcError(error));
  finish(ctx, noticeForOutcome(String(data ?? ""), "updated"));
}

/** Remove one dependency edge. v2-ONLY: pre-apply reports `needs_migration`. */
export async function removeTaskDependencyAction(
  formData: FormData,
): Promise<void> {
  const ctx = readContext(formData);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) finish(ctx, "not_authorized");

  const blockedTaskId = String(formData.get("taskId") ?? "").trim();
  const blockerTaskId = String(formData.get("blockerTaskId") ?? "").trim();
  if (!UUID_RX.test(blockedTaskId) || !UUID_RX.test(blockerTaskId)) {
    finish(ctx, "invalid");
  }

  const { data, error } = await asAny(supabase).rpc(
    "remove_work_task_dependency_v1",
    {
      p_blocker_task_id: blockerTaskId,
      p_blocked_task_id: blockedTaskId,
    },
  );
  if (error) finish(ctx, noticeForRpcError(error));
  finish(ctx, noticeForOutcome(String(data ?? ""), "updated"));
}
