"use server";

import "server-only";

import { getMyAbsences } from "@/lib/leave/absences";
import { requestAbsenceAction } from "@/lib/leave/absences-actions";
import { isAbsenceType, type AbsenceStatus, type AbsenceType } from "@/lib/leave/absences-model";
import { isSentLeave } from "@/lib/conversation/leave-statement";

/**
 * LEAVE FROM THE CONVERSATION — the read and the send the chat's leave card
 * needs, and nothing else.
 *
 * Both halves delegate. The read is `getMyAbsences` (the leave page's own
 * read: the caller's worker record and their requests, under their RLS). The
 * send is `requestAbsenceAction` — the leave page's own form action and the
 * `absence.request` MCP door's own `run`, so the chat, the page and an
 * outside assistant file leave through ONE write (`request_worker_absence_v1`,
 * which admits only the caller's own worker record and notifies the manager).
 *
 * The worker id is never taken from the browser: it is re-read here, so the
 * card can only ever ask for the signed-in person's own leave.
 *
 * READ-BACK. "Sent" is said only when the stored request is read back with
 * the exact kind and days; a write that succeeded but cannot be read back
 * yet is reported as such, never as confirmed.
 */

export type LeaveRow = {
  readonly startDate: string;
  readonly endDate: string;
  readonly status: AbsenceStatus;
  readonly absenceType: AbsenceType;
};

export type LeaveChatContext =
  | { kind: "ok"; rows: LeaveRow[] }
  /** Signed in, but there is no worker record to file leave on. */
  | { kind: "no-worker" }
  /** The leave store did not answer (or is not available). */
  | { kind: "unavailable" };

const ROW_CAP = 50;

function rowsOf(data: Awaited<ReturnType<typeof getMyAbsences>>): LeaveRow[] {
  if (!data.applied) return [];
  return data.absences.slice(0, ROW_CAP).map((a) => ({
    startDate: a.startDate,
    endDate: a.endDate,
    status: a.status,
    absenceType: a.absenceType,
  }));
}

export async function loadLeaveChatContextAction(): Promise<LeaveChatContext> {
  try {
    const data = await getMyAbsences();
    if (!data.applied) return { kind: "unavailable" };
    if (!data.workerId) return { kind: "no-worker" };
    return { kind: "ok", rows: rowsOf(data) };
  } catch {
    return { kind: "unavailable" };
  }
}

export type LeaveChatSendResult =
  | { ok: true; verified: boolean }
  | { ok: false; code: "needs_migration" | "invalid" | "auth" | "not_authorized" | "error" | "no_worker" };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function sendLeaveFromChatAction(input: {
  absenceType: string;
  startDate: string;
  endDate: string;
  halfDay: boolean;
  note?: string;
}): Promise<LeaveChatSendResult> {
  if (
    !isAbsenceType(input.absenceType) ||
    !ISO_DAY.test(input.startDate ?? "") ||
    !ISO_DAY.test(input.endDate ?? "") ||
    input.endDate < input.startDate
  ) {
    return { ok: false, code: "invalid" };
  }
  const absenceType = input.absenceType;
  let workerId: string | null = null;
  try {
    const mine = await getMyAbsences();
    if (!mine.applied) return { ok: false, code: "needs_migration" };
    workerId = mine.workerId;
  } catch {
    return { ok: false, code: "error" };
  }
  if (!workerId) return { ok: false, code: "no_worker" };

  const res = await requestAbsenceAction({
    workerId,
    absenceType,
    startDate: input.startDate,
    endDate: input.endDate,
    halfDay: !!input.halfDay,
    note: (input.note ?? "").trim() || undefined,
  });
  if (!res.ok) return { ok: false, code: res.code };

  try {
    const after = await getMyAbsences();
    const verified = (after.applied ? after.absences : []).some((r) =>
      isSentLeave(r, { absenceType, startDate: input.startDate, endDate: input.endDate }),
    );
    return { ok: true, verified };
  } catch {
    return { ok: true, verified: false };
  }
}
