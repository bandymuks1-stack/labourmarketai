import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import type { ExecResult } from "@/lib/conversation/executor-contract";
import type {
  AllocationRecordInput,
  AllocationRecordPlan,
  AllocationRecordRefusal,
} from "@/lib/work-hours/allocations-core";
import { countedHours } from "@/lib/work-hours/allocations-model";

import { mintCapabilityConfirmation, verifyCapabilityConfirmation } from "./confirmable";
import type { CapabilityCaller, CapabilityDescriptor } from "./contract";
import { scopedCallerRefusal } from "./conversation-action-bridge";

/**
 * WORK HOURS — recording an allocation by conversation (owner order
 * 2026-12-19: the conversation performs the action, within the person's
 * rights and confirmation).
 *
 * NOT a second entry path. Both tools run the ONE core the web hours page
 * runs (`lib/work-hours/allocations-core.ts`): `checkAllocationRecord` for
 * the draft, `recordAllocation` for the confirm. So the validation, the crew
 * and site allow-lists, `entered_by` (the caller) and the row written to
 * `work_hour_allocations` are the page's own, and timesheets and every total
 * read a conversation entry exactly as they read a page entry.
 *
 *  - The caller is the verified session (`caller.userId`); the organization
 *    is the caller's ACTIVE workspace, resolved on the server at the draft
 *    and again at the confirm. Neither is ever an argument: the schemas are
 *    strict and carry no organization, no person who entered, no status.
 *  - The draft writes nothing. Its summary is built on the server from the
 *    crew row and the site row, never from text the assistant sent.
 *  - No free text is stored: this pair carries no note. The page keeps the
 *    optional note for the person who types it.
 *  - The token is bound to the caller, the exact input, the organization and
 *    what is recorded for that person on that day NOW; it is spent once. A
 *    second shift on the same day and site is a new draft, as on the page a
 *    second save is a second deliberate press.
 */

const DRAFT_ID = "work_hours.allocation.record_draft";
const CONFIRM_ID = "work_hours.allocation.record_confirm";
const CONFIRM_TOOL = CONFIRM_ID.replace(/\./g, "_");
const DRAFT_TOOL = DRAFT_ID.replace(/\./g, "_");

const draftAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const confirmAnnotations = {
  readOnlyHint: false,
  // Appends one row; nothing is overwritten or removed.
  destructiveHint: false,
  // A single-use token: a repeat is refused, never a no-op.
  idempotentHint: false,
  openWorldHint: false,
} as const;

const fields = z
  .object({
    /** The crew member (a `workerId` the choice list returns). */
    workerId: z.string().uuid().optional(),
    /** The site (a `workObjectId` the choice list returns). */
    workObjectId: z.string().uuid().optional(),
    /** The day worked. */
    workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hours: z.number(),
  })
  .strict();
const confirmFields = fields.extend({ confirmationToken: z.string().min(10) });

type Fields = z.infer<typeof fields>;
type Complete = Fields & { workerId: string; workObjectId: string };

const core = () => import("@/lib/work-hours/allocations-core");

/** The NORMALIZED shape both sides of a token hash. */
const normalized = (p: Complete) => ({
  workerId: p.workerId,
  workObjectId: p.workObjectId,
  workDate: p.workDate,
  hours: p.hours,
});

/** The tool's input as the core's input. No note is ever sent from here. */
const coreInput = (p: Complete): AllocationRecordInput => ({
  workerId: p.workerId,
  workObjectId: p.workObjectId,
  workDate: p.workDate,
  rawHours: String(p.hours),
  note: "",
});

const NOT_AUTHORIZED: ExecResult = {
  ok: false,
  code: "not_authorized",
  message:
    "The caller may not record hours for the workspace they are acting in: it takes an owner or manager of the organization (context_list / context_switch). Nothing was changed.",
};

const INVALID_FIELD: Record<"worker" | "object" | "date" | "hours" | "note", string> = {
  worker: `workerId is not on the crew of the organization the caller is acting for. ${DRAFT_TOOL} without workerId lists the crew.`,
  object: `workObjectId is not an active site of the organization the caller is acting for. ${DRAFT_TOOL} without workObjectId lists the active sites.`,
  date: "workDate is not a calendar date (YYYY-MM-DD).",
  hours: "hours must be between 0.25 and 24, in quarter-hour steps.",
  note: "The note is too long.",
};

/** The core's own refusal, in the capability vocabulary. Same decision as on
 *  the page; only the words differ. */
function refusal(r: AllocationRecordRefusal | { status: "needs-migration" | "not-authorized" | "error" }): ExecResult {
  switch (r.status) {
    case "not-authorized":
      return NOT_AUTHORIZED;
    case "needs-migration":
      return { ok: false, code: "needs_migration", message: "Hours recording is not enabled on this environment. Nothing was changed." };
    case "invalid":
      return {
        ok: false,
        code: "invalid",
        message: `${INVALID_FIELD[r.field]}${r.problem ? ` (${r.problem})` : ""} Nothing was changed.`,
      };
    default:
      return { ok: false, code: "unavailable", message: "The platform could not complete this. Nothing is assumed to have changed; read it back." };
  }
}

type DayState =
  | { ok: true; fingerprint: string; hours: number; entries: number; sameSiteEntries: number }
  | { ok: false; result: ExecResult };

/**
 * What is recorded for this person on this day, from the read the hours page
 * shows for that day. The write adds a row to it, so a token bound to it is
 * stale after its own write; and the draft shows it, so a repeat is seen
 * before it is confirmed.
 */
async function workerDayState(plan: AllocationRecordPlan): Promise<DayState> {
  const { getAllocationsForDate } = await import("@/lib/work-hours/allocations");
  const day = await getAllocationsForDate(plan.workDate);
  if (day.kind === "needs-migration") return { ok: false, result: refusal({ status: "needs-migration" }) };
  // UNREADABLE IS NOT A STATE: no token is bound to a day that did not answer.
  if (day.kind !== "ok" || day.organizationId !== plan.organizationId) {
    return {
      ok: false,
      result: {
        ok: false,
        code: "unavailable",
        message: "The hours already recorded for that day could not be read, so no confirmation can be bound to them. Nothing was changed; try again.",
      },
    };
  }
  const rows = day.rows.filter((r) => r.workerId === plan.workerId);
  const digest = createHash("sha256")
    .update(rows.map((r) => r.id).sort().join(","))
    .digest("hex")
    .slice(0, 32);
  return {
    ok: true,
    fingerprint: ["work-hours-record", plan.organizationId, plan.workDate, plan.workerId, digest].join(":"),
    hours: countedHours(rows),
    entries: rows.length,
    sameSiteEntries: rows.filter((r) => r.workObjectId === plan.workObjectId).length,
  };
}

function isComplete(p: Fields): p is Complete {
  return typeof p.workerId === "string" && typeof p.workObjectId === "string";
}

const facts = (plan: AllocationRecordPlan) => ({
  actingFor: plan.organizationName,
  worker: { workerId: plan.workerId, name: plan.workerName },
  workDate: plan.workDate,
  workObject: { workObjectId: plan.workObjectId, name: plan.workObjectName },
  hours: plan.hours,
});

const recordDraft: CapabilityDescriptor = {
  id: DRAFT_ID,
  kind: "draft",
  title: "Prepare: Record hours worked",
  description:
    "Records the hours one person worked on one day on one site (work object) of the organization the caller is acting for: the same entry as the web hours page, by the same rules. " +
    "The person must be on that organization's crew, the site must be one of its active sites, and hours run in quarter-hour steps from 0.25 to 24. " +
    "PREPARE step: checks all of that and returns exactly what will be written (who, which day, which site, how many hours), what is already recorded for that person on that day, and a one-time token. NOTHING is written. " +
    "Called without workerId or workObjectId it returns the crew and the active sites to choose from, and no token. " +
    "The organization is always the caller's active workspace (context_list, context_switch), and the entry is recorded as entered by the caller. " +
    `Show the person what will be written, then call ${CONFIRM_TOOL} with the same input plus confirmationToken.`,
  exposed: true,
  annotations: draftAnnotations,
  inputSchema: fields,
  run: async (caller: CapabilityCaller, raw): Promise<ExecResult> => {
    const refused = await scopedCallerRefusal(caller);
    if (refused) return refused;
    const input = fields.parse(raw);
    const { checkAllocationRecord, listAllocationChoices } = await core();

    if (!isComplete(input)) {
      const choices = await listAllocationChoices();
      if (choices.status !== "ready") return refusal(choices);
      return {
        ok: true,
        data: {
          status: "allocation_choice_required",
          missing: [...(input.workerId ? [] : ["workerId"]), ...(input.workObjectId ? [] : ["workObjectId"])],
          actingFor: choices.organizationName,
          workers: choices.workers,
          workObjects: choices.workObjects,
          note: `Nothing was written. Call ${DRAFT_TOOL} again with the chosen workerId and workObjectId.`,
        },
      };
    }

    const checked = await checkAllocationRecord(coreInput(input));
    if (checked.status !== "ready") return refusal(checked);
    const day = await workerDayState(checked.plan);
    if (!day.ok) return day.result;

    const token = mintCapabilityConfirmation({
      actionId: CONFIRM_ID,
      input: normalized(input),
      userId: caller.userId,
      stateFingerprint: day.fingerprint,
    });
    return {
      ok: true,
      data: {
        preview: {
          ...facts(checked.plan),
          // The caller: the acting profile the row will name as its recorder.
          enteredByUserId: caller.userId,
          alreadyRecordedThatDay: { hours: day.hours, entries: day.entries, sameSiteEntries: day.sameSiteEntries },
        },
        confirmationToken: token,
        confirmWith: CONFIRM_TOOL,
        note: `Nothing was written. Confirming requires ${CONFIRM_TOOL} with this exact input and token.`,
      },
    };
  },
};

const recordConfirm: CapabilityDescriptor = {
  id: CONFIRM_ID,
  kind: "confirm",
  title: "Confirm: Record hours worked",
  description:
    `Carries out "Record hours worked" after its prepare step: verifies the token against the caller, the exact input, the organization the caller is acting for and what is recorded for that person on that day NOW, ` +
    "then writes ONE hours entry through the same core the web hours page uses, entered by the caller. " +
    "A token works once. A second entry for the same person, day and site (a second shift) needs a new prepare step.",
  exposed: true,
  annotations: confirmAnnotations,
  inputSchema: confirmFields,
  run: async (caller: CapabilityCaller, raw): Promise<ExecResult> => {
    const refused = await scopedCallerRefusal(caller);
    if (refused) return refused;
    const { confirmationToken, ...rest } = confirmFields.parse(raw);
    const input = fields.parse(rest);
    if (!isComplete(input)) {
      return {
        ok: false,
        code: "invalid",
        message: `workerId and workObjectId are required to confirm. Prepare with ${DRAFT_TOOL} first. Nothing was changed.`,
      };
    }
    const { checkAllocationRecord, recordAllocation } = await core();

    // The same check as the draft, against the organization the caller is
    // acting for NOW. A refusal here spends no token.
    const checked = await checkAllocationRecord(coreInput(input));
    if (checked.status !== "ready") return refusal(checked);
    const day = await workerDayState(checked.plan);
    if (!day.ok) return day.result;

    const verdict = await verifyCapabilityConfirmation({
      actionId: CONFIRM_ID,
      token: confirmationToken,
      input: normalized(input),
      userId: caller.userId,
      currentStateFingerprint: day.fingerprint,
    });
    if (!verdict.ok) {
      return {
        ok: false,
        code: "confirmation_rejected",
        message: `Confirmation token rejected (${verdict.reason}): the hours recorded for that day changed, it was already used, or the input differs. Prepare again. Nothing was changed.`,
      };
    }

    // THE ONE WRITE: the page's own core. It checks again and inserts once.
    const result = await recordAllocation(coreInput(input));
    if (result.status !== "saved") return refusal(result);
    return {
      ok: true,
      data: {
        status: "recorded",
        // `id` names the written row on the audit receipt.
        id: result.allocationId,
        ...facts(checked.plan),
        structuredDestination: `/dashboard/hours?d=${checked.plan.workDate}`,
      },
    };
  },
};

export const WORK_HOURS_CAPABILITIES: readonly CapabilityDescriptor[] = [recordDraft, recordConfirm];
