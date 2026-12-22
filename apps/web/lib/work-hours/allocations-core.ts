import "server-only";

import { createClient } from "@/lib/supabase/server";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { listActiveCompanyWorkers } from "@/lib/company/company-workers";
import { getOrgWorkObjects } from "@/lib/objects/objects";
import {
  ALLOCATION_NOTE_MAX,
  ALLOCATION_SOURCE_MANUAL,
  isAllocationMigrationMissingCode,
  isValidWorkDate,
  parseHours,
  type HoursProblem,
} from "@/lib/work-hours/allocations-model";

/**
 * WORK-HOUR ALLOCATIONS — the ONE write core for recording an allocation.
 *
 * The hours page's server action (`recordAllocationAction`) and the assistant
 * capability pair (`work_hours.allocation.record_draft` / `_confirm`) both run
 * this module, so a row recorded by conversation is the row the page writes:
 * same validation, same allow-lists, same `entered_by`, same table, same
 * `source`. There is no second entry path.
 *
 * Three rules it holds:
 *
 * 1. `entered_by` is the ACTING profile, always, taken from the session and
 *    never from the input. An operator recording a colleague's hours stays
 *    visible as the person who recorded them. RLS enforces the same thing a
 *    second time (`entered_by = auth.uid()`).
 *
 * 2. The organization comes from the server-side employer context (the active
 *    workspace), never from the caller's input.
 *
 * 3. Hours go only to THIS company's crew and ITS active sites — the same
 *    lists the hours page offers and the import checks (audit 2026-10-20). The
 *    insert policy checks only that the caller manages the organization, so a
 *    forged worker id put hours on an unrelated person's record (and into
 *    their CV as organization records). An unreadable list refuses.
 *
 * The caller is whoever `createClient()` answers for: the cookie session on
 * the web, the verified bearer caller inside the MCP door's scope
 * (`lib/api/bearer-caller-scope.ts`). Never a service-role client.
 */

export const ALLOCATION_ID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What one allocation is recorded from: the four values the form carries. */
export type AllocationRecordInput = {
  readonly workerId: string;
  readonly workObjectId: string;
  /** `YYYY-MM-DD`, the day worked. */
  readonly workDate: string;
  /** As entered; parsed by the one `parseHours` rule (a comma decimal passes). */
  readonly rawHours: string;
  /** Empty = no note. */
  readonly note: string;
};

export type AllocationRecordResult =
  | {
      status: "saved";
      /** So the surface can offer "add another object for this worker". */
      allocationId: string;
      workerId: string;
      workDate: string;
    }
  | { status: "needs-migration" }
  | { status: "not-authorized" }
  | { status: "invalid"; field: "worker" | "object" | "date" | "hours" | "note"; problem?: HoursProblem }
  | { status: "error" };

export type AllocationRecordRefusal = Exclude<AllocationRecordResult, { status: "saved" }>;

/** Exactly what a checked input will write, with the names a person reads. */
export type AllocationRecordPlan = {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly workerId: string;
  /** The crew row's display name; null when none is recorded. */
  readonly workerName: string | null;
  readonly workObjectId: string;
  readonly workObjectName: string;
  readonly workDate: string;
  readonly hours: number;
  readonly note: string | null;
};

export type AllocationRecordCheck =
  | { status: "ready"; plan: AllocationRecordPlan }
  | AllocationRecordRefusal;

function mapWriteError(error: { code?: string } | null): AllocationRecordRefusal | null {
  if (!error) return null;
  if (isAllocationMigrationMissingCode(error.code)) return { status: "needs-migration" };
  // 42501 = RLS refused. The caller manages neither the org nor the worker,
  // or tried to forge entered_by. Reported as refusal, never as a bug.
  if (error.code === "42501") return { status: "not-authorized" };
  console.error("[work-hours] write failed:", error.code);
  return { status: "error" };
}

/**
 * Everything that decides whether an allocation may be recorded, and nothing
 * that writes: the shape, the caller's employer context, and the two
 * allow-lists. A conversation draft shows the returned plan; the write below
 * runs the same check again before it inserts.
 */
export async function checkAllocationRecord(input: AllocationRecordInput): Promise<AllocationRecordCheck> {
  const { workerId, workObjectId, workDate, note } = input;

  if (!ALLOCATION_ID_RX.test(workerId)) return { status: "invalid", field: "worker" };
  if (!ALLOCATION_ID_RX.test(workObjectId)) return { status: "invalid", field: "object" };
  if (!isValidWorkDate(workDate)) return { status: "invalid", field: "date" };
  if (note.length > ALLOCATION_NOTE_MAX) return { status: "invalid", field: "note" };

  const hours = parseHours(input.rawHours);
  if (!hours.ok) return { status: "invalid", field: "hours", problem: hours.problem };

  const ctx = await resolveEmployerCompanyContext();
  if (ctx.kind !== "ok") return { status: "not-authorized" };

  // THIS company's crew and ITS active sites only (rule 3 above).
  const [crew, objects] = await Promise.all([
    listActiveCompanyWorkers(ctx.companyId),
    getOrgWorkObjects(),
  ]);
  if (crew.kind !== "ok" || objects.kind !== "ok") return { status: "error" };
  if (!crew.rows.some((w) => w.workerId === workerId)) return { status: "invalid", field: "worker" };
  if (!objects.rows.some((o) => o.id === workObjectId && o.status === "active")) {
    return { status: "invalid", field: "object" };
  }

  const worker = crew.rows.find((w) => w.workerId === workerId);
  const object = objects.rows.find((o) => o.id === workObjectId);
  return {
    status: "ready",
    plan: {
      organizationId: ctx.organizationId,
      organizationName: ctx.organizationName,
      workerId,
      workerName: worker?.displayName?.trim() || null,
      workObjectId,
      workObjectName: object?.name ?? "",
      workDate,
      hours: hours.hours,
      note: note === "" ? null : note,
    },
  };
}

/**
 * Record one allocation: this worker, this date, this object, these hours.
 *
 * Deliberately does NOT check for an existing row on the same
 * (worker, date, object). Two allocations there are legitimate — a morning
 * and an afternoon shift — and refusing the second is precisely the
 * destructive-overwrite bug this feature was built to prevent. The surface
 * warns about a suspected accidental re-submit; the operator decides.
 */
export async function recordAllocation(input: AllocationRecordInput): Promise<AllocationRecordResult> {
  const checked = await checkAllocationRecord(input);
  if (checked.status !== "ready") return checked;
  const { plan } = checked;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "not-authorized" };

  const res = await (supabase as never as {
    from: (t: string) => {
      insert: (v: unknown) => {
        select: (c: string) => {
          single: () => Promise<{
            data: { id: string } | null;
            error: { code?: string } | null;
          }>;
        };
      };
    };
  })
    .from("work_hour_allocations")
    .insert({
      organization_id: plan.organizationId,
      worker_id: plan.workerId,
      // THE ACTING PROFILE. Never read from the input.
      entered_by: user.id,
      work_date: plan.workDate,
      work_object_id: plan.workObjectId,
      hours_numeric: plan.hours,
      note: plan.note,
      source: ALLOCATION_SOURCE_MANUAL,
    })
    .select("id")
    .single();

  const failure = mapWriteError(res.error);
  if (failure) return failure;
  if (!res.data) return { status: "error" };

  return { status: "saved", allocationId: res.data.id, workerId: plan.workerId, workDate: plan.workDate };
}

export type AllocationChoices =
  | {
      status: "ready";
      organizationName: string;
      /** The crew hours may be recorded for. No contact detail. */
      workers: readonly { readonly workerId: string; readonly name: string | null }[];
      /** The active sites hours may be recorded on. */
      workObjects: readonly { readonly workObjectId: string; readonly name: string }[];
    }
  | { status: "needs-migration" }
  | { status: "not-authorized" }
  | { status: "error" };

/**
 * The two allow-lists themselves, by name: who the caller may record hours
 * for and on which sites — the options the hours page offers in its two
 * pickers, from the same two readers. A read; writes nothing.
 */
export async function listAllocationChoices(): Promise<AllocationChoices> {
  const ctx = await resolveEmployerCompanyContext();
  if (ctx.kind !== "ok") return { status: "not-authorized" };
  const [crew, objects] = await Promise.all([
    listActiveCompanyWorkers(ctx.companyId),
    getOrgWorkObjects(),
  ]);
  if (crew.kind === "needs-migration" || objects.kind === "needs-migration") return { status: "needs-migration" };
  if (crew.kind !== "ok" || objects.kind !== "ok") return { status: "error" };
  return {
    status: "ready",
    organizationName: ctx.organizationName,
    workers: crew.rows.map((w) => ({ workerId: w.workerId, name: w.displayName?.trim() || null })),
    workObjects: objects.rows
      .filter((o) => o.status === "active")
      .map((o) => ({ workObjectId: o.id, name: o.name })),
  };
}
