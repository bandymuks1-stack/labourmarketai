"use server";

import "server-only";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";

import { isIsoDay } from "@/lib/journal/journal-calendar";
import { createClient } from "@/lib/supabase/server";
import {
  STAGE_STATUSES,
  actualDateParams,
  localIsoDay,
} from "@/lib/projects/stages-model";

/**
 * Project stages write actions (Wagon 6 slice 1).
 *
 * The ONLY write path is the gated SECURITY DEFINER RPCs (migration
 * 20260718140000): each re-checks can_manage_project on the server, validates
 * the status enum and bounds inputs. Direct table writes are default-denied
 * (no insert/update/delete policy). Honest degradation: while the migration is
 * unapplied the RPC is missing (42883) and the action returns needs_migration.
 */

const RPC_NOT_FOUND = "42883";
const UNDEFINED_COLUMN = "42703";
const RELATION_NOT_FOUND = "42P01";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export type StageActionResult =
  | { ok: true }
  | {
      ok: false;
      code: "needs_migration" | "invalid" | "auth" | "not_authorized" | "error";
      message?: string;
    };

function mapError(error: { code?: string; message?: string }): StageActionResult {
  if (
    error.code === RPC_NOT_FOUND ||
    error.code === UNDEFINED_COLUMN ||
    error.code === RELATION_NOT_FOUND
  ) {
    return { ok: false, code: "needs_migration" };
  }
  const msg = (error.message ?? "").toLowerCase();
  if (error.code === "42501" || msg.includes("not authorized")) {
    return { ok: false, code: "not_authorized" };
  }
  if (msg.includes("required") || msg.includes("invalid")) {
    return { ok: false, code: "invalid" };
  }
  console.error("[project-stages] write failed:", error.message);
  return { ok: false, code: "error", message: error.message };
}

export async function addStageAction(input: {
  projectId: string;
  name: string;
  plannedStart?: string;
  plannedEnd?: string;
  completionCriteria?: string;
}): Promise<StageActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const projectId = input.projectId?.trim();
  const name = (input.name ?? "").trim();
  if (!projectId || !name) return { ok: false, code: "invalid" };

  const { error } = await asAny(supabase).rpc("add_project_stage_v1", {
    p_project_id: projectId,
    p_name: name.slice(0, 160),
    p_stage_order: 0,
    p_planned_start: input.plannedStart || null,
    p_planned_end: input.plannedEnd || null,
    p_completion_criteria: (input.completionCriteria ?? "").trim().slice(0, 2000) || null,
  });
  if (error) return mapError(error);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function updateStageStatusAction(input: {
  stageId: string;
  status: string;
  blockedReason?: string;
  /** Viewer's LOCAL date "YYYY-MM-DD" (server falls back to its own). */
  today?: string;
}): Promise<StageActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const stageId = input.stageId?.trim();
  const status = (input.status ?? "").trim();
  if (!stageId || !(STAGE_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, code: "invalid" };
  }
  if (status === "blocked" && !(input.blockedReason ?? "").trim()) {
    return { ok: false, code: "invalid" };
  }

  // Record REAL actual dates on the transition. The RPC coalesces, so we read
  // the stored values first and only send a date into an empty slot.
  let dates: { p_actual_start: string | null; p_actual_end: string | null } = {
    p_actual_start: null,
    p_actual_end: null,
  };
  if (status === "in_progress" || status === "done") {
    const { data: row } = await asAny(supabase)
      .from("project_stages")
      .select("actual_start, actual_end")
      .eq("id", stageId)
      .maybeSingle();
    const today = /^\d{4}-\d{2}-\d{2}$/.test(input.today ?? "")
      ? (input.today as string)
      : localIsoDay();
    dates = actualDateParams(
      status,
      { actualStart: row?.actual_start ?? null, actualEnd: row?.actual_end ?? null },
      today,
    );
  }

  const { error } = await asAny(supabase).rpc("update_project_stage_v1", {
    p_stage_id: stageId,
    p_status: status,
    p_blocked_reason: (input.blockedReason ?? "").trim().slice(0, 500) || null,
    ...dates,
  });
  if (error) return mapError(error);
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Change a stage's name or a planned date where it is shown — the same
 * update_project_stage_v1, which re-checks can_manage_project. It keeps the
 * stored value for a null argument, so ONLY the edited facts are sent: a
 * rename never writes back dates a colleague has moved since. For the same
 * reason a recorded date can be moved but not removed: an emptied one is
 * refused here, never reported as saved.
 */
export async function updateStageDetailsAction(input: {
  stageId: string;
  name?: string;
  plannedStart?: string;
  plannedEnd?: string;
}): Promise<StageActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const stageId = input.stageId?.trim();
  if (!stageId) return { ok: false, code: "invalid" };

  const name = input.name?.trim();
  const start = input.plannedStart?.trim();
  const end = input.plannedEnd?.trim();
  if (name === "") return { ok: false, code: "invalid" };
  for (const day of [start, end]) {
    if (day !== undefined && !isIsoDay(day)) return { ok: false, code: "invalid" };
  }
  if (name === undefined && start === undefined && end === undefined) return { ok: false, code: "invalid" };

  if (start !== undefined || end !== undefined) {
    // A moved date is checked against the other one as it is stored NOW.
    const { data: row, error: readError } = await asAny(supabase)
      .from("project_stages")
      .select("planned_start, planned_end")
      .eq("id", stageId)
      .maybeSingle();
    if (readError) return mapError(readError);
    if (!row) return { ok: false, code: "not_authorized" };
    const from = start ?? row.planned_start;
    const to = end ?? row.planned_end;
    if (from && to && to < from) return { ok: false, code: "invalid" };
  }

  const { error } = await asAny(supabase).rpc("update_project_stage_v1", {
    p_stage_id: stageId,
    p_name: name?.slice(0, 160) ?? null,
    p_planned_start: start ?? null,
    p_planned_end: end ?? null,
  });
  if (error) return mapError(error);
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Name (or clear) the party responsible for a stage —
 * set_project_stage_responsible_v1 (20261002150000). The RPC re-checks
 * can_manage_project and that the engagement is ACTIVE in the project's own
 * organization. Absent RPC (42883 / PGRST202) → needs_migration, never a crash.
 */
export async function setStageResponsibleAction(input: {
  stageId: string;
  /** engagement_contexts.id, or empty/null to clear. */
  engagementId?: string | null;
}): Promise<StageActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const stageId = input.stageId?.trim();
  const engagementId = (input.engagementId ?? "").trim();
  const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!stageId || !UUID.test(stageId)) return { ok: false, code: "invalid" };
  if (engagementId && !UUID.test(engagementId)) return { ok: false, code: "invalid" };

  const { error } = await asAny(supabase).rpc("set_project_stage_responsible_v1", {
    p_stage_id: stageId,
    p_engagement_id: engagementId || null,
  });
  if (error) {
    if (error.code === "PGRST202") return { ok: false, code: "needs_migration" };
    if ((error.message ?? "").toLowerCase().includes("does not belong")) {
      return { ok: false, code: "invalid" };
    }
    return mapError(error);
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteStageAction(input: {
  stageId: string;
}): Promise<StageActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const stageId = input.stageId?.trim();
  if (!stageId) return { ok: false, code: "invalid" };

  const { error } = await asAny(supabase).rpc("delete_project_stage_v1", {
    p_stage_id: stageId,
  });
  if (error) return mapError(error);
  revalidatePath("/", "layout");
  return { ok: true };
}
