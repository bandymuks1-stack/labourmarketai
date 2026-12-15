/**
 * Work plan — pure model (FINAL COMPLETION Train F1, 2026-09-02).
 *
 * CALENDAR = PLAN, JOURNAL = FACT. A work plan entry is the organization's
 * statement "worker W is planned on project P / object O from D1 to D2". It
 * is a SOURCE OBJECT of the calendar projection (like a booking or an
 * absence), never a calendar copy: the calendar renders it and links back.
 *
 * PURE — no IO — so validation and projection are unit-testable and the
 * same on the server action, the calendar and any client.
 */
import {
  daySpanDays,
  planningMeta,
  toIsoDay,
  type PlanningItem,
} from "@/lib/planning/planning-model";
import {
  countShiftDays,
  expandShiftRuns,
  shiftPatternFromForm,
  type ShiftPattern,
} from "@/lib/planning/shift-pattern";

export const WORK_PLAN_STATUSES = ["planned", "cancelled"] as const;
export type WorkPlanStatus = (typeof WORK_PLAN_STATUSES)[number];

/** The bounded `?plan=` return vocabulary of the two write actions — never
 *  raw error text. Lives here (pure) so the page can validate the param
 *  without importing the server-action module. */
export const WORK_PLAN_OUTCOMES = [
  "planned",
  // The plan is saved AND the person already holds time on some of those days
  // (the one reservation rule). Never a block: the manager decides.
  "planned_collides",
  // The plan is saved; whether those days are free could not be confirmed.
  // UNKNOWN is not free and is never worded as free.
  "planned_unknown",
  "cancelled",
  "invalid",
  // CAL-8: the repeat fields were incomplete or out of range.
  "recurrence_invalid",
  // CAL-8: the pattern has no working day inside the chosen dates.
  "recurrence_empty",
  // CAL-8: shift patterns are not provisioned here yet (migration pending).
  "recurrence_unavailable",
  "not_allowed",
  "worker_not_in_scope",
  "project_not_in_organization",
  "work_object_not_in_organization",
  "unavailable",
  "error",
] as const;
export type WorkPlanOutcome = (typeof WORK_PLAN_OUTCOMES)[number];

export function isWorkPlanOutcome(v: string | undefined): v is WorkPlanOutcome {
  return (WORK_PLAN_OUTCOMES as readonly string[]).includes(v ?? "");
}

/** One stored row, as the read layer returns it. */
export type WorkPlanEntry = {
  readonly id: string;
  readonly organizationId: string;
  readonly workerId: string;
  readonly workerName: string | null;
  readonly projectId: string | null;
  readonly projectTitle: string | null;
  readonly workObjectId: string | null;
  readonly workObjectName: string | null;
  /** The planning organization's name — what the planned WORKER needs to
   *  know (they may not read the project row: projects RLS admits assigned
   *  workers only, and a plan is not an assignment). */
  readonly organizationName?: string | null;
  readonly startDate: string;
  readonly endDate: string;
  /** "HH:MM" or null. */
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly note: string | null;
  readonly status: WorkPlanStatus;
  readonly createdAt: string;
  /** CAL-8: the shift pattern inside the window, or null/absent for a
   *  one-off window that holds every day of it (the original behaviour). */
  readonly recurrence?: ShiftPattern | null;
};

const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RX = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const WORK_PLAN_NOTE_MAX = 500;
export const WORK_PLAN_MAX_DAYS = 366;

export type WorkPlanInput = {
  readonly organizationId: string;
  readonly workerId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly projectId: string | null;
  readonly workObjectId: string | null;
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly note: string | null;
  /** CAL-8: null = a one-off window (written through the unchanged v1 RPC). */
  readonly recurrence: ShiftPattern | null;
};

export type WorkPlanValidation =
  | { readonly ok: true; readonly value: WorkPlanInput }
  | {
      readonly ok: false;
      readonly code:
        | "organization"
        | "worker"
        | "start_date"
        | "end_date"
        | "window_order"
        | "window_too_long"
        | "time"
        | "time_order"
        | "note_too_long"
        | "project"
        | "work_object"
        | "recurrence"
        | "recurrence_empty";
    };

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** A real UTC calendar day: shape AND existence (2026-02-30 is not a day). */
function isRealDay(value: string): boolean {
  if (!DAY_RX.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

function optionalId(v: unknown): string | null | undefined {
  const s = str(v);
  if (s === "") return null;
  return UUID_RX.test(s) ? s : undefined;
}

/** Validate raw form values into a WorkPlanInput. Mirrors the database
 *  checks (window ordered, bounded, times ordered, note ≤ 500) so a person
 *  sees the reason before the round trip, and the RPC stays the authority. */
export function validateWorkPlanInput(raw: {
  organizationId?: unknown;
  workerId?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  projectId?: unknown;
  workObjectId?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  note?: unknown;
  /** CAL-8 repeat fields — all optional; absent = a one-off window. */
  repeat?: unknown;
  weekdays?: readonly unknown[];
  cycleOn?: unknown;
  cycleOff?: unknown;
  cycleOffset?: unknown;
}): WorkPlanValidation {
  const organizationId = str(raw.organizationId);
  if (!UUID_RX.test(organizationId)) return { ok: false, code: "organization" };
  const workerId = str(raw.workerId);
  if (!UUID_RX.test(workerId)) return { ok: false, code: "worker" };
  const startDate = str(raw.startDate);
  if (!isRealDay(startDate)) return { ok: false, code: "start_date" };
  const endDateRaw = str(raw.endDate);
  const endDate = endDateRaw === "" ? startDate : endDateRaw;
  if (!isRealDay(endDate)) return { ok: false, code: "end_date" };
  if (endDate < startDate) return { ok: false, code: "window_order" };
  const span = Number(daySpanDays(startDate, endDate) ?? "1");
  if (span > WORK_PLAN_MAX_DAYS) return { ok: false, code: "window_too_long" };
  const startTime = str(raw.startTime) || null;
  const endTime = str(raw.endTime) || null;
  if ((startTime && !TIME_RX.test(startTime)) || (endTime && !TIME_RX.test(endTime))) {
    return { ok: false, code: "time" };
  }
  if (startTime && endTime && endTime <= startTime) return { ok: false, code: "time_order" };
  const note = str(raw.note) || null;
  if (note && note.length > WORK_PLAN_NOTE_MAX) return { ok: false, code: "note_too_long" };
  const projectId = optionalId(raw.projectId);
  if (projectId === undefined) return { ok: false, code: "project" };
  const workObjectId = optionalId(raw.workObjectId);
  if (workObjectId === undefined) return { ok: false, code: "work_object" };
  const repeat = shiftPatternFromForm({
    repeat: raw.repeat,
    weekdays: raw.weekdays,
    cycleOn: raw.cycleOn,
    cycleOff: raw.cycleOff,
    cycleOffset: raw.cycleOffset,
  });
  if (!repeat.ok) return { ok: false, code: "recurrence" };
  // A pattern whose window holds no working day plans nothing — say so
  // before the round trip (the RPC refuses it too).
  if (repeat.pattern && countShiftDays(repeat.pattern, startDate, endDate) === 0) {
    return { ok: false, code: "recurrence_empty" };
  }
  return {
    ok: true,
    value: {
      organizationId,
      workerId,
      startDate,
      endDate,
      projectId,
      workObjectId,
      startTime,
      endTime,
      note,
      recurrence: repeat.pattern,
    },
  };
}

/** Project a stored entry onto the calendar. Cancelled windows are not a
 *  plan any more and are not projected (they stay readable as history in
 *  the plan list). */
export function projectWorkPlanItem(
  entry: WorkPlanEntry,
  roleContext: PlanningItem["roleContext"],
): PlanningItem | null {
  if (entry.status !== "planned") return null;
  const start = toIsoDay(entry.startDate);
  if (!start) return null;
  const end = toIsoDay(entry.endDate) ?? start;
  return projectPlanBand(entry, roleContext, start, end, `plan:${entry.id}`);
}

/**
 * CAL-8: project a stored entry as the bands it actually holds. A one-off
 * window is one band (exactly `projectWorkPlanItem`); a shift pattern is one
 * band per run of consecutive shift days, computed here from the rule and
 * never stored. `range` clips to the calendar range being drawn so a
 * year-long rota does not project a year of bands into a week view.
 */
export function projectWorkPlanItems(
  entry: WorkPlanEntry,
  roleContext: PlanningItem["roleContext"],
  range?: { readonly startDate: string; readonly endDate: string },
): PlanningItem[] {
  if (entry.status !== "planned") return [];
  const start = toIsoDay(entry.startDate);
  if (!start) return [];
  const end = toIsoDay(entry.endDate) ?? start;
  if (!entry.recurrence) {
    const item = projectWorkPlanItem(entry, roleContext);
    return item ? [item] : [];
  }
  return expandShiftRuns(entry.recurrence, start, end, range).map((run) =>
    projectPlanBand(entry, roleContext, run.startDate, run.endDate, `plan:${entry.id}:${run.startDate}`),
  );
}

function projectPlanBand(
  entry: WorkPlanEntry,
  roleContext: PlanningItem["roleContext"],
  start: string,
  end: string,
  id: string,
): PlanningItem {
  return {
    id,
    sourceType: "plan",
    sourceId: entry.id,
    // The worker's own calendar never names the worker back to them (walk
    // 2026-10-11: "Mateusz Kowalski → 16 paź" told Mateusz nothing); it names
    // where and for whom. The managing side keeps the worker as the detail.
    label:
      roleContext === "assigned"
        ? (entry.projectTitle ?? entry.workObjectName ?? entry.organizationName ?? null)
        : (entry.projectTitle ?? entry.workObjectName ?? entry.workerName ?? null),
    detail:
      roleContext === "assigned" ? (entry.organizationName ?? null) : (entry.workerName ?? null),
    startDate: start,
    endDate: end,
    status: entry.status,
    statusKey: `planning.planStatus.${entry.status}`,
    href: `/dashboard/planning?view=day&date=${start}`,
    roleContext,
    // The plan's own organization and project (PR #4014 round 12): a calendar
    // scoped to one organization keeps only that organization's plans.
    organizationId: entry.organizationId,
    projectId: entry.projectId ?? null,
    ...planningMeta({
      startTime: entry.startTime ?? undefined,
      duration: daySpanDays(start, end) ?? undefined,
      project: entry.projectTitle ?? undefined,
      place: entry.workObjectName ?? undefined,
      counterpart:
        (roleContext === "assigned" ? entry.organizationName : entry.workerName) ?? undefined,
    }),
  };
}
