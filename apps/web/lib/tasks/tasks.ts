import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { readMyTeamWorkContexts } from "@/lib/projects/team-work-context";
import type { WorkTaskAssignedNotificationFacts } from "@/lib/notifications/event-emitters";

/**
 * Work-task read service (control room PR D, capability gap map §3).
 *
 * Reads ONLY the new `work_tasks` table (migration proposed by the SEPARATE,
 * human-gated PR D2) with the caller's RLS-scoped client. RLS lets a row be
 * read by its creator, its assignee, admins, and — when project_id is set —
 * managers of that project (can_manage_project). This module additionally
 * narrows "my tasks" to assignee-or-creator = me so a project manager's
 * personal list never absorbs the whole project backlog.
 *
 * INTERNAL ONLY: this layer never sends anything anywhere — no email, no
 * SMS, no push, no Telegram, no webhook, no outbound call of any kind.
 *
 * Honest degradation: while the owner-gated migration is not applied the
 * reads see 42P01/42703 and report { status: "needs-migration" } — the tasks
 * page then shows the calm "not available yet" state and no task is faked.
 * The attention counts return zeros in that state so the notification spine
 * stays rollout-safe (never fabricates, never throws into the layout).
 */

import {
  OPEN_WORK_TASK_STATUSES,
  WORK_TASK_READ_LIMIT,
  ZERO_TASK_ATTENTION,
  deriveTaskAttention,
  isMigrationMissingCode,
  isValidWorkTaskEventAction,
  isValidWorkTaskPriority,
  isValidWorkTaskStatus,
  taskNeedsAttention,
  type MyTasksResult,
  type TaskAttentionCounts,
  type TaskBlocker,
  type WorkTask,
  type WorkTaskEvent,
} from "@/lib/tasks/task-model";

export type {
  MyTasksResult,
  TaskAttentionCounts,
  WorkTask,
} from "@/lib/tasks/task-model";

/** v2 columns include the train-D object pointer; while the v2 migration is
 *  unapplied the column is missing (42703) and the reads FALL BACK to the v1
 *  column set so the live surface never regresses (booking version-fallback
 *  precedent). */
/** v3 adds the stage / parent pointers (20261002150000). Absent → 42703 →
 *  the reads fall back to v2, then v1, and the structure UI is simply hidden. */
const SELECT_COLUMNS_V3 =
  "id, project_id, object_id, stage_id, parent_task_id, title, description, status, priority, assignee_profile_id, created_by, due_at, created_at, resolved_at";
const SELECT_COLUMNS_V2 =
  "id, project_id, object_id, title, description, status, priority, assignee_profile_id, created_by, due_at, created_at, resolved_at";
const SELECT_COLUMNS_V1 =
  "id, project_id, title, description, status, priority, assignee_profile_id, created_by, due_at, created_at, resolved_at";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

type Row = {
  id: string;
  project_id: string | null;
  object_id?: string | null;
  stage_id?: string | null;
  parent_task_id?: string | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  assignee_profile_id: string | null;
  created_by: string;
  due_at: string | null;
  created_at: string;
  resolved_at: string | null;
};

function toTask(r: Row): WorkTask | null {
  if (!isValidWorkTaskStatus(r.status)) return null;
  if (!isValidWorkTaskPriority(r.priority)) return null;
  return {
    id: r.id,
    projectId: r.project_id ?? null,
    objectId: r.object_id ?? null,
    stageId: r.stage_id ?? null,
    parentTaskId: r.parent_task_id ?? null,
    title: r.title,
    description: r.description ?? null,
    status: r.status,
    priority: r.priority,
    assigneeProfileId: r.assignee_profile_id ?? null,
    createdBy: r.created_by,
    dueAt: r.due_at ?? null,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at ?? null,
  };
}

const UUID_RX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const UNDEFINED_COLUMN = "42703";

/** Bounded, deterministically ordered base query: nearest due date first
 *  (nulls last), then newest created. Never more than the read limit. */
function orderedTaskQuery(
  supabase: SupabaseClient,
  columns: string,
  batch?: { readonly rowCap: number },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any {
  if (batch) {
    // A MANY-project read (the company home's project scan): the same order,
    // an exact count so the caller can prove the batch is complete, and the
    // API's row cap instead of the one-project limit.
    return asAny(supabase)
      .from("work_tasks")
      .select(columns, { count: "exact" })
      .order("due_at", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(batch.rowCap);
  }
  return asAny(supabase)
    .from("work_tasks")
    .select(columns)
    .order("due_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(WORK_TASK_READ_LIMIT);
}

/** Run one bounded task query with the v2 columns, falling back to the v1
 *  columns when ONLY the new object column is missing (42703). */
async function runTaskQuery(
  supabase: SupabaseClient,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  refine: (q: any) => any,
  batch?: { readonly rowCap: number },
): Promise<{
  error: { code?: string; message: string } | null;
  data: unknown;
  structure: boolean;
  count?: number | null;
}> {
  const v3 = await refine(orderedTaskQuery(supabase, SELECT_COLUMNS_V3, batch));
  if (!v3.error) return { ...v3, structure: true };
  if (v3.error.code !== UNDEFINED_COLUMN) return { ...v3, structure: false };
  const v2 = await refine(orderedTaskQuery(supabase, SELECT_COLUMNS_V2, batch));
  if (v2.error && v2.error.code === UNDEFINED_COLUMN) {
    const v1 = await refine(orderedTaskQuery(supabase, SELECT_COLUMNS_V1, batch));
    return { ...v1, structure: false };
  }
  return { ...v2, structure: false };
}

function mapResult(res: {
  error: { code?: string; message: string } | null;
  data: unknown;
  structure: boolean;
}): MyTasksResult {
  if (res.error) {
    if (isMigrationMissingCode(res.error.code)) {
      return { status: "needs-migration" };
    }
    return { status: "ok", tasks: [], error: res.error.message, structure: false };
  }
  const tasks = ((res.data ?? []) as Row[])
    .map(toTask)
    .filter((t): t is WorkTask => t !== null);
  return { status: "ok", tasks, error: null, structure: res.structure };
}

/**
 * The facts the assignment bell rides on (2026-09-23): the task's STORED
 * assignee and due date, read under the ACTOR's own session right after
 * `assign_work_task_v1` / `create_work_task_v2` returned. `wt_select` admits
 * the creator and any manager of the linked project — exactly who may
 * assign. The emitter used to read this row with the admin client, which
 * holds no grant on `work_tasks` in production, so no assignee was ever
 * told a task landed on them (event-emitters.ts, SERVICE_ROLE GRANT TRUTH).
 * Read-only, one row by primary key; never throws (null facts → the emitter
 * reports `recipient_unresolved`). Lives here because this module is the
 * ONE RLS-scoped work_tasks reader; the two write paths share it.
 */
export async function readWorkTaskAssignmentFacts(
  supabase: SupabaseClient,
  taskId: string,
  actorProfileId: string,
): Promise<WorkTaskAssignedNotificationFacts> {
  try {
    const { data } = await asAny(supabase)
      .from("work_tasks")
      .select("assignee_profile_id, due_at")
      .eq("id", taskId)
      .maybeSingle();
    const row = (data ?? null) as {
      assignee_profile_id?: string | null;
      due_at?: string | null;
    } | null;
    return {
      taskId,
      assigneeProfileId: row?.assignee_profile_id ?? null,
      actorProfileId,
      dueAt: row?.due_at ?? null,
    };
  } catch {
    return { taskId, assigneeProfileId: null, actorProfileId, dueAt: null };
  }
}

/**
 * The three facts the assignment reservation check needs — assignee, due
 * timestamp, owning project — read under the caller's own session. Lives here
 * because this module is the ONE RLS-scoped work_tasks reader. Null on any
 * failure (the caller then reports "not applicable", never "clear").
 */
export async function readWorkTaskReservationFacts(
  supabase: SupabaseClient,
  taskId: string,
): Promise<{
  assigneeProfileId: string | null;
  dueAt: string | null;
  projectId: string | null;
} | null> {
  try {
    const { data } = await asAny(supabase)
      .from("work_tasks")
      .select("assignee_profile_id, due_at, project_id")
      .eq("id", taskId)
      .maybeSingle();
    if (!data) return null;
    return {
      assigneeProfileId: (data.assignee_profile_id as string | null) ?? null,
      dueAt: (data.due_at as string | null) ?? null,
      projectId: (data.project_id as string | null) ?? null,
    };
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function taskAttentionCandidates(query: any, profileId: string) {
  return query
    .or(`assignee_profile_id.eq.${profileId},created_by.eq.${profileId}`)
    .in("status", [...OPEN_WORK_TASK_STATUSES])
    .order("id", { ascending: true });
}

/** Tasks where I am the assignee OR the creator — the "my tasks" view. */
export async function listMyTasks(attentionAt?: Date): Promise<MyTasksResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };

  const result = mapResult(await runTaskQuery(supabase, (query) => attentionAt
    ? taskAttentionCandidates(query, user.id)
    : query.or(`assignee_profile_id.eq.${user.id},created_by.eq.${user.id}`)));
  return attentionAt && result.status === "ok"
    ? { ...result, tasks: result.tasks.filter((task) => taskNeedsAttention(task, attentionAt)) }
    : result;
}

/** A task link is independent of the current list's read limit and status. */
export async function readLinkedWorkTask(
  supabase: SupabaseClient,
  taskId: string,
  projectId: string | null,
): Promise<MyTasksResult> {
  if (!UUID_RX.test(taskId)) return { status: "ok", tasks: [], error: null };
  return mapResult(await runTaskQuery(supabase, (query) => {
    const exact = query.eq("id", taskId);
    return projectId ? exact.eq("project_id", projectId) : exact;
  }));
}

/**
 * Tasks the caller can work on because a team they belong to is ACTIVELY
 * assigned to the TASK, or to the WORK OBJECT the task sits in (20261003150700).
 * A project-wide team assignment does not list every task of the project - the
 * same as a person on the project roster, who is not the assignee of every
 * task. Runs under the caller's own RLS (`wt_select` admits exactly these
 * rows), so a member who left or an ended assignment simply reads nothing.
 * `viaTeamByTask` carries the team name(s) for the visible "via team ..." label.
 */
export async function listMyTeamTasks(): Promise<{
  tasks: readonly WorkTask[];
  viaTeamByTask: Map<string, string>;
}> {
  const none = { tasks: [] as WorkTask[], viaTeamByTask: new Map<string, string>() };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return none;

  const contexts = await readMyTeamWorkContexts(supabase);
  const taskIds = [
    ...new Set(contexts.map((c) => c.task_id).filter((x): x is string => !!x)),
  ].filter((x) => UUID_RX.test(x));
  const objectIds = [
    ...new Set(contexts.map((c) => c.work_object_id).filter((x): x is string => !!x)),
  ].filter((x) => UUID_RX.test(x));
  const parts = [
    ...(taskIds.length ? [`id.in.(${taskIds.join(",")})`] : []),
    ...(objectIds.length ? [`object_id.in.(${objectIds.join(",")})`] : []),
  ];
  if (parts.length === 0) return none;

  const res = mapResult(await runTaskQuery(supabase, (q) => q.or(parts.join(","))));
  if (res.status !== "ok") return none;

  const namesFor = (taskId: string, objectId: string | null): string | null => {
    const names = new Set<string>();
    for (const c of contexts) {
      if (c.task_id === taskId || (objectId && c.work_object_id === objectId)) {
        const n = c.team_name?.trim();
        if (n) names.add(n);
      }
    }
    return names.size ? [...names].sort((a, b) => a.localeCompare(b)).join(", ") : null;
  };
  const viaTeamByTask = new Map<string, string>();
  for (const task of res.tasks) {
    const v = namesFor(task.id, task.objectId);
    if (v) viaTeamByTask.set(task.id, v);
  }
  return { tasks: res.tasks, viaTeamByTask };
}

/** Tasks linked to one project. RLS scopes rows to the project's managers
 *  (plus each row's creator/assignee) — a non-manager simply reads less. */
export async function listProjectTasks(
  projectId: string,
): Promise<MyTasksResult> {
  if (!UUID_RX.test(projectId)) {
    return { status: "ok", tasks: [], error: null };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authed" };

  const res = await runTaskQuery(supabase, (q) => q.eq("project_id", projectId));
  return mapResult(res);
}

/** The API's row cap for one batched read (`max_rows`). */
const TASK_BATCH_ROW_CAP = 1000;

/**
 * `listProjectTasks` for MANY projects in one read (the company home's
 * project scan — perf 2026-10-22: one task read per scanned project). Each
 * project's answer is exactly what `listProjectTasks` returns for it:
 *   - the same columns (with the same v3 → v2 → v1 fallback), RLS and order,
 *     and at most WORK_TASK_READ_LIMIT tasks per project — the per-project
 *     order is the global order restricted to that project;
 *   - a failed read is every project's failed read (mapped by the same
 *     `mapResult`: needs-migration stays needs-migration);
 *   - the batch is used only when it is provably COMPLETE (rows read = exact
 *     count, under the row cap); otherwise each project is read on its own.
 */
export async function listProjectTasksForProjects(
  projectIds: readonly string[],
): Promise<Map<string, MyTasksResult>> {
  const out = new Map<string, MyTasksResult>();
  const valid = [...new Set(projectIds)].filter((id) => UUID_RX.test(id));
  for (const id of projectIds) {
    if (!UUID_RX.test(id)) out.set(id, { status: "ok", tasks: [], error: null });
  }
  if (valid.length === 0) return out;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    for (const id of valid) out.set(id, { status: "not-authed" });
    return out;
  }

  const res = await runTaskQuery(supabase, (q) => q.in("project_id", valid), {
    rowCap: TASK_BATCH_ROW_CAP,
  });
  if (res.error) {
    const mapped = mapResult(res);
    for (const id of valid) out.set(id, mapped);
    return out;
  }
  const rows = Array.isArray(res.data) ? (res.data as Row[]) : null;
  if (rows && typeof res.count === "number" && rows.length === res.count) {
    const byProject = new Map<string, Row[]>(valid.map((id) => [id, []]));
    for (const r of rows) {
      const list = r.project_id ? byProject.get(r.project_id) : undefined;
      if (list && list.length < WORK_TASK_READ_LIMIT) list.push(r);
    }
    for (const id of valid) {
      out.set(id, mapResult({ error: null, data: byProject.get(id) ?? [], structure: res.structure }));
    }
    return out;
  }
  // Incomplete batch: each project its own bounded read, as before.
  const single = await Promise.all(valid.map((id) => listProjectTasks(id)));
  valid.forEach((id, i) => out.set(id, single[i]));
  return out;
}

/**
 * Attention counts for the caller's open tasks (assignee or creator = me):
 * overdue + blocked, distinct total. Zeros on ANY missing-data state — this
 * feeds the notification spine, which must never fabricate and never throw.
 */
export async function getTaskAttentionCounts(): Promise<TaskAttentionCounts> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return ZERO_TASK_ATTENTION;

  const res = await taskAttentionCandidates(orderedTaskQuery(supabase, "status, due_at"), user.id);

  if (res.error) return ZERO_TASK_ATTENTION;

  type SlimRow = { status: string; due_at: string | null };
  const rows = ((res.data ?? []) as SlimRow[])
    .filter((r) => isValidWorkTaskStatus(r.status))
    .map((r) => ({
      status: r.status as WorkTask["status"],
      dueAt: r.due_at ?? null,
    }));
  return deriveTaskAttention(rows, new Date());
}

/* ── Train D: collaboration reads (v2 migration; honest degradation) ─────── */

/**
 * Dependencies + append-only history for a bounded set of listed tasks —
 * ONE query per store, never per task. While the v2 collaboration migration
 * is unapplied the stores are absent (42P01/PGRST205) and `available` is
 * false — the page then simply omits the history/dependency sections
 * (nothing faked, nothing broken).
 */
export type TaskCollaborationRead = {
  readonly available: boolean;
  /** blocked task id → its blocker edges (title/status null when the
   *  blocker row is not visible to the caller under RLS). */
  readonly blockersByTask: Readonly<Record<string, readonly TaskBlocker[]>>;
  /** task id → newest-first bounded history rows. */
  readonly eventsByTask: Readonly<Record<string, readonly WorkTaskEvent[]>>;
};

const EMPTY_COLLABORATION: TaskCollaborationRead = {
  available: false,
  blockersByTask: {},
  eventsByTask: {},
};

const COLLABORATION_EVENT_LIMIT = 400;
const COLLABORATION_EVENTS_PER_TASK = 10;

export async function getTaskCollaboration(
  taskIds: readonly string[],
): Promise<TaskCollaborationRead> {
  const ids = taskIds.filter((id) => UUID_RX.test(id)).slice(0, WORK_TASK_READ_LIMIT);
  if (ids.length === 0) {
    return { available: true, blockersByTask: {}, eventsByTask: {} };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return EMPTY_COLLABORATION;

  const [depsRes, eventsRes] = await Promise.all([
    asAny(supabase)
      .from("task_dependencies")
      .select("id, blocker_task_id, blocked_task_id")
      .in("blocked_task_id", ids)
      .limit(WORK_TASK_READ_LIMIT * 2),
    asAny(supabase)
      .from("work_task_events")
      .select("id, task_id, actor_profile_id, action, created_at")
      .in("task_id", ids)
      .order("created_at", { ascending: false })
      .limit(COLLABORATION_EVENT_LIMIT),
  ]);

  if (depsRes.error || eventsRes.error) {
    const code = depsRes.error?.code ?? eventsRes.error?.code;
    if (isMigrationMissingCode(code) || code === "PGRST205") {
      return EMPTY_COLLABORATION;
    }
    return EMPTY_COLLABORATION;
  }

  type DepRow = { id: string; blocker_task_id: string; blocked_task_id: string };
  const depRows = (depsRes.data ?? []) as DepRow[];

  // Blocker titles/statuses in ONE bounded read; rows RLS hides stay null.
  const blockerIds = [...new Set(depRows.map((d) => d.blocker_task_id))].slice(
    0,
    WORK_TASK_READ_LIMIT,
  );
  const blockerMeta = new Map<
    string,
    { title: string; status: WorkTask["status"]; dueAt: string | null }
  >();
  if (blockerIds.length > 0) {
    const blockersRes = await asAny(supabase)
      .from("work_tasks")
      .select("id, title, status, due_at")
      .in("id", blockerIds)
      .limit(WORK_TASK_READ_LIMIT);
    if (!blockersRes.error) {
      type SlimRow = {
        id: string;
        title: string;
        status: string;
        due_at: string | null;
      };
      for (const r of (blockersRes.data ?? []) as SlimRow[]) {
        if (isValidWorkTaskStatus(r.status)) {
          blockerMeta.set(r.id, {
            title: r.title,
            status: r.status,
            dueAt: r.due_at ?? null,
          });
        }
      }
    }
  }

  const blockersByTask: Record<string, TaskBlocker[]> = {};
  for (const d of depRows) {
    const meta = blockerMeta.get(d.blocker_task_id) ?? null;
    (blockersByTask[d.blocked_task_id] ??= []).push({
      blockerTaskId: d.blocker_task_id,
      title: meta?.title ?? null,
      status: meta?.status ?? null,
      dueAt: meta?.dueAt ?? null,
    });
  }

  type EventRow = {
    id: string;
    task_id: string;
    actor_profile_id: string | null;
    action: string;
    created_at: string;
  };
  const eventsByTask: Record<string, WorkTaskEvent[]> = {};
  for (const r of (eventsRes.data ?? []) as EventRow[]) {
    if (!isValidWorkTaskEventAction(r.action)) continue;
    const list = (eventsByTask[r.task_id] ??= []);
    if (list.length >= COLLABORATION_EVENTS_PER_TASK) continue;
    list.push({
      id: r.id,
      taskId: r.task_id,
      actorProfileId: r.actor_profile_id ?? null,
      action: r.action,
      createdAt: r.created_at,
    });
  }

  return { available: true, blockersByTask, eventsByTask };
}
