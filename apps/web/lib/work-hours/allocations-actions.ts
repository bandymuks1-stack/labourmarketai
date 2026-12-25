"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import {
  ALLOCATION_ID_RX as UUID_RX,
  recordAllocation,
  type AllocationRecordResult,
} from "@/lib/work-hours/allocations-core";
import { ALLOCATION_NOTE_MAX, isValidWorkDate, parseHours } from "@/lib/work-hours/allocations-model";
import { displayedWorkspaceOf, refuseStaleWorkspace } from "@/lib/company/stale-workspace";

/**
 * WORK-HOUR ALLOCATIONS — writes.
 *
 * Recording an allocation is ONE core, `recordAllocation` in
 * `allocations-core.ts`: the hours page's action below and the assistant
 * capability pair both run it, so neither is a second entry path. The two
 * rules it holds:
 *
 * 1. `entered_by` is the ACTING profile, always, taken from the session and
 *    never from the form. An operator recording a colleague's hours stays
 *    visible as the person who recorded them, and the row never pretends the
 *    worker typed it. RLS enforces the same thing a second time
 *    (`entered_by = auth.uid()`), so a forged field is refused by the database
 *    even if this module were bypassed.
 *
 * 2. The organization comes from the server-side employer context, never from
 *    the client — the same rule `lib/objects/objects-actions.ts` follows.
 *
 * A correction NEVER overwrites. `recordCorrectionAction` writes a new row
 * carrying `correction_of` and stamps the original's `superseded_by`, so the
 * original number and the corrected one both survive with the link between
 * them. There is no delete path at all: the table grants no DELETE to any
 * client role and has no delete policy.
 */

/** The form's state: nothing submitted yet, or the core's own result. */
export type AllocationActionState = { status: "idle" } | AllocationRecordResult;

function field(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function revalidate(): void {
  revalidatePath("/", "layout");
}

/**
 * Record one allocation: this worker, this date, this object, these hours.
 *
 * The form's door to the one core. This action adds only what belongs to a
 * screen: the stale-workspace refusal before anything runs, and the refresh
 * after a save. Validation, the crew and site allow-lists, `entered_by` and
 * the insert are `recordAllocation`'s.
 */
export async function recordAllocationAction(
  _prev: AllocationActionState,
  formData: FormData,
): Promise<AllocationActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const result = await recordAllocation({
    workerId: field(formData, "worker_id"),
    workObjectId: field(formData, "work_object_id"),
    workDate: field(formData, "work_date"),
    rawHours: field(formData, "hours"),
    note: field(formData, "note"),
  });
  if (result.status === "saved") revalidate();
  return result;
}

/**
 * Correct an allocation without destroying what it said before.
 *
 * ONE database step (correct_work_hour_allocation_v1, 20261021090000): the
 * correction row is written and the original superseded in the same
 * transaction, by a manager of the organization or the worker who entered
 * the row themselves. The three separate writes this replaced could leave the
 * original AND the correction live (a failed supersede was only logged while
 * the action said "saved"). Until that migration is applied, the earlier
 * two-step path runs — unchanged.
 */
export async function recordCorrectionAction(
  _prev: AllocationActionState,
  formData: FormData,
): Promise<AllocationActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const originalId = field(formData, "original_id");
  if (!UUID_RX.test(originalId)) return { status: "invalid", field: "worker" };
  const workerId = field(formData, "worker_id");
  const workObjectId = field(formData, "work_object_id");
  const workDate = field(formData, "work_date");
  const note = field(formData, "note");
  if (!UUID_RX.test(workObjectId)) return { status: "invalid", field: "object" };
  if (!isValidWorkDate(workDate)) return { status: "invalid", field: "date" };
  if (note.length > ALLOCATION_NOTE_MAX) return { status: "invalid", field: "note" };
  const hours = parseHours(field(formData, "hours"));
  if (!hours.ok) return { status: "invalid", field: "hours", problem: hours.problem };

  const supabase = await createClient();
  const { data, error } = await (supabase as never as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: string | null; error: { code?: string; message?: string } | null }>;
  }).rpc("correct_work_hour_allocation_v1", {
    p_original_id: originalId,
    p_hours: hours.hours,
    p_work_date: workDate,
    p_work_object_id: workObjectId,
    p_note: note === "" ? null : note,
  });
  if (error && ["42883", "PGRST202"].includes(error.code ?? "")) {
    return recordCorrectionTwoStep(formData, originalId);
  }
  if (error) {
    if (error.code === "42501") return { status: "not-authorized" };
    const msg = error.message ?? "";
    if (msg.includes("invalid_object")) return { status: "invalid", field: "object" };
    if (msg.includes("invalid_hours")) return { status: "invalid", field: "hours" };
    if (msg.includes("invalid_date")) return { status: "invalid", field: "date" };
    console.error("[work-hours] correction failed:", error.code);
    return { status: "error" };
  }
  if (!data) return { status: "error" };
  revalidate();
  return { status: "saved", allocationId: data, workerId, workDate };
}

/** The pre-20261021090000 path: kept ONLY for the window before that
 *  migration is applied (the database refuses in-place edits after it). */
async function recordCorrectionTwoStep(
  formData: FormData,
  originalId: string,
): Promise<AllocationActionState> {
  const created = await recordAllocationAction({ status: "idle" }, formData);
  if (created.status !== "saved") return created;

  const supabase = await createClient();
  const link = supabase as never as {
    from: (t: string) => {
      update: (v: unknown) => {
        eq: (c: string, v: string) => Promise<{ error: { code?: string } | null }>;
      };
    };
  };

  const correctionRes = await link
    .from("work_hour_allocations")
    .update({ correction_of: originalId })
    .eq("id", created.allocationId);
  if (correctionRes.error) {
    console.error("[work-hours] correction link failed:", correctionRes.error.code);
  }

  const supersedeRes = await link
    .from("work_hour_allocations")
    .update({ superseded_by: created.allocationId })
    .eq("id", originalId);
  if (supersedeRes.error) {
    console.error("[work-hours] supersede failed:", supersedeRes.error.code);
  }

  revalidate();
  return created;
}
