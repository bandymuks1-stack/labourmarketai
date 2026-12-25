import "server-only";

import { cache } from "react";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getSessionProfile } from "@/lib/auth/session-profile";
import { getWorkspaceContext, type WorkspaceContext } from "@/lib/company/active-organization";
import { workToolsManagerSide } from "@/lib/company/organization-authority";
import { getWorkerCoreRow, readWorkerCoreRow } from "@/lib/data/worker-core";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { createClient } from "@/lib/supabase/server";
import {
  ABSENCE_STATUSES,
  ABSENCE_TYPES,
  canReviewAbsences,
  pendingAbsenceReviews,
  type AbsenceStatus,
  type AbsenceType,
  type ManagerAbsencesData,
  type MyAbsencesData,
  type WorkerAbsence,
} from "@/lib/leave/absences-model";

/**
 * Leave & absence read models (Wagon 7 slice). RLS scopes every row to the
 * worker themselves or a real manager of that worker. Honest degradation: a
 * missing relation (owner-gated migration unapplied) returns { applied: false }.
 */

export {
  ABSENCE_STATUSES,
  ABSENCE_TYPES,
  type AbsenceStatus,
  type AbsenceType,
  type ManagerAbsencesData,
  type MyAbsencesData,
  type WorkerAbsence,
} from "@/lib/leave/absences-model";

const RELATION_NOT_FOUND = "42P01";
const UNDEFINED_COLUMN = "42703";
const MANAGER_QUEUE_LIMIT = 200;
const ADMIN_AUTHORITY_BATCH = 10;
const ADMIN_DETAILS_BATCH = 50;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

type Row = {
  id: string;
  worker_id: string;
  absence_type: string;
  start_date: string;
  end_date: string;
  half_day: boolean;
  note: string | null;
  status: string;
};

function toAbsence(r: Row, workerName: string | null): WorkerAbsence | null {
  if (!(ABSENCE_TYPES as readonly string[]).includes(r.absence_type)) return null;
  if (!(ABSENCE_STATUSES as readonly string[]).includes(r.status)) return null;
  return {
    id: r.id,
    workerId: r.worker_id,
    workerName,
    absenceType: r.absence_type as AbsenceType,
    startDate: r.start_date,
    endDate: r.end_date,
    halfDay: !!r.half_day,
    note: r.note,
    status: r.status as AbsenceStatus,
  };
}

/** The signed-in worker's own absences (+ their worker_id for the request form). */
export async function getMyAbsences(): Promise<MyAbsencesData> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { applied: false };

  const workerId = await callerWorkerId();
  if (!workerId) return { applied: true, workerId: null, absences: [] };

  const res = await asAny(supabase)
    .from("worker_absences")
    .select("id, worker_id, absence_type, start_date, end_date, half_day, note, status")
    .eq("worker_id", workerId)
    .order("start_date", { ascending: false })
    .limit(100);

  if (res.error) {
    if (res.error.code === RELATION_NOT_FOUND || res.error.code === UNDEFINED_COLUMN) {
      return { applied: false };
    }
    return { applied: true, workerId, absences: [], readFailed: true };
  }
  const absences = ((res.data ?? []) as Row[])
    .map((r) => toAbsence(r, null))
    .filter((a): a is WorkerAbsence => a !== null);
  return { applied: true, workerId, absences };
}

/** The caller's own worker row id, or null when they have none (an
 *  unanswered read included — exactly as before). It is the `id` of THE
 *  request-cached session `workers` row (`getWorkerCoreRow`, perf 2026-10-23):
 *  the bell, the company home, the opening brief and the worker surfaces read
 *  that row in the same render, so this no longer adds an id-only query. */
async function callerWorkerId(): Promise<string | null> {
  return (await getWorkerCoreRow())?.id ?? null;
}

/** Resolve only the record named by the notice, under the normal caller's RLS. */
export async function readAbsenceNotice(id: unknown, userId: string, isManager: boolean): Promise<
  | { kind: "own" | "review"; absence: WorkerAbsence }
  | { kind: "unavailable" | "read-failed" }
> {
  if (!isUuid(id)) return { kind: "unavailable" };
  const supabase = await createClient();
  const self = await readWorkerCoreRow({ supabase, userId });
  if (!self.ok) return { kind: "read-failed" };
  const selfWorkerId = self.value?.id ?? null;
  if (!selfWorkerId && !isManager) return { kind: "unavailable" };
  let query = asAny(supabase).from("worker_absences")
    .select("id, worker_id, requested_by, absence_type, start_date, end_date, half_day, status, workers(display_name)")
    .eq("id", id);
  if (!isManager) query = query.eq("worker_id", selfWorkerId);
  const { data, error } = await query.maybeSingle();
  if (error) return { kind: "read-failed" };
  if (!data) return { kind: "unavailable" };
  const own = data.worker_id === selfWorkerId;
  if (!own && (!isManager || data.requested_by === userId || data.status !== "requested")) return { kind: "unavailable" };
  if (!own) {
    // Operators may read more rows than they can decide. Use the mutation's own authority predicate.
    const authority = await asAny(supabase).rpc("caller_manages_worker_absence", { p_worker_id: data.worker_id });
    if (authority.error) return { kind: "read-failed" };
    if (authority.data !== true) return { kind: "unavailable" };
  }
  const absence = toAbsence({ ...data, note: null }, own ? null : data.workers?.display_name ?? null);
  if (!absence) return { kind: "read-failed" };
  return { kind: own ? "own" : "review", absence };
}

/** Pending absence requests for workers the caller manages (RLS-scoped).
 *  ONE read per server render per client (perf 2026-10-23: the bell, the
 *  company home and the opening brief each read the same list) — request
 *  deduplication only; a decision is a server action and the next render
 *  reads again. Callers treat the result as read-only. */
export async function getManagerPendingAbsences(): Promise<ManagerAbsencesData> {
  return readManagerPendingAbsencesOnce(await createClient());
}

const readManagerPendingAbsencesOnce = cache(async function readManagerPendingAbsences(
  supabase: SupabaseClient,
): Promise<ManagerAbsencesData> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError) return { applied: false, readFailed: true };
  if (!user) return { applied: false };

  try {
    const [self, admin] = await Promise.all([
      readWorkerCoreRow({ supabase, userId: user.id }),
      supabase.rpc("is_admin"),
    ]);
    if (!self.ok || (self.value && !self.value.id) || admin.error || typeof admin.data !== "boolean") {
      return { applied: false, readFailed: true };
    }
    const selfWorkerId = self.value?.id ?? null;
    const request = (columns: string) => {
      const query = asAny(supabase).from("worker_absences").select(columns)
        .eq("status", "requested").neq("requested_by", user.id);
      return selfWorkerId ? query.neq("worker_id", selfWorkerId) : query;
    };
    const ordered = (columns: string) => request(columns)
      .order("start_date", { ascending: true }).order("id", { ascending: true });
    const detailColumns = "id, worker_id, requested_by, absence_type, start_date, end_date, half_day, note, status, workers(display_name)";
    type Candidate = { id: string; worker_id: string; requested_by: string };
    type Detail = Row & Candidate & { workers?: { display_name?: string | null } };
    const otherWorker = (row: Candidate) => row.worker_id !== selfWorkerId && row.requested_by !== user.id;
    const rows: Detail[] = [];

    if (!admin.data) {
      const result = await ordered(detailColumns).limit(MANAGER_QUEUE_LIMIT);
      if (result.error) return managerQueueReadError(result.error.code);
      rows.push(...(result.data as Detail[]));
    } else {
      // The administrator's SELECT policy is broader than the review RPC.
      // Load no names, reasons, or notes until the workers are authorized.
      const result = await ordered("id, worker_id, requested_by").limit(MANAGER_QUEUE_LIMIT + 1);
      if (result.error) return managerQueueReadError(result.error.code);
      const candidates = (result.data as Candidate[]).filter(otherWorker);
      if (result.data.length > MANAGER_QUEUE_LIMIT) return { applied: false, readFailed: true };
      const workerIds = [...new Set(candidates.map((row) => row.worker_id))];
      const managed = new Set<string>();
      for (let start = 0; start < workerIds.length; start += ADMIN_AUTHORITY_BATCH) {
        const ids = workerIds.slice(start, start + ADMIN_AUTHORITY_BATCH);
        const checks = await Promise.all(ids.map((id) => asAny(supabase)
          .rpc("caller_manages_worker_absence", { p_worker_id: id })));
        for (const [index, check] of checks.entries()) {
          if (check.error || typeof check.data !== "boolean") return { applied: false, readFailed: true };
          if (check.data) managed.add(ids[index]!);
        }
      }
      const admitted = new Map(candidates.filter((row) => managed.has(row.worker_id))
        .map((row) => [row.id, row.worker_id]));
      const ids = [...admitted.keys()];
      for (let start = 0; start < ids.length; start += ADMIN_DETAILS_BATCH) {
        const details = await request(detailColumns).in("id", ids.slice(start, start + ADMIN_DETAILS_BATCH));
        if (details.error) return managerQueueReadError(details.error.code);
        rows.push(...(details.data as Detail[]).filter((row) => admitted.get(row.id) === row.worker_id));
      }
      const order = new Map(ids.map((id, index) => [id, index]));
      rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    }

    const pending = rows.filter(otherWorker)
      .map((r) => toAbsence(r, r.workers?.display_name ?? null))
      .filter((a): a is WorkerAbsence => a !== null);
    return { applied: true, pending: pendingAbsenceReviews(pending, selfWorkerId) };
  } catch {
    return { applied: false, readFailed: true };
  }
});

function managerQueueReadError(code?: string): ManagerAbsencesData {
  if (code === RELATION_NOT_FOUND || code === "PGRST205" || code === UNDEFINED_COLUMN) {
    return { applied: false };
  }
  return { applied: false, readFailed: true };
}

/**
 * How many absence requests are waiting on THIS person — the notification
 * spine's count.
 *
 * Carries its own gate on purpose. The absences PAGE shows the review queue
 * only on the manager side, but the spine loads every count for every role in
 * one pass, so without this gate a worker's bell would carry a review row the
 * page would never show them. The gate is THE page's own predicate
 * (`workToolsManagerSide(...).reviewsLeave`): a company / agency role, or a
 * person who manages any organization in their list, whichever workspace is
 * active. The queue is account-wide, so its gate is too: gated on the active
 * workspace, a manager standing in their personal workspace had a bell that
 * stayed at zero while a request waited for them.
 *
 * A missing count does not produce a badge. Keep unreadable distinct from
 * the genuine zero for a person who never reviews: a workspace that could not
 * be resolved, or a membership list that did not fully answer, is unknown.
 */
export async function getPendingAbsenceReviewCount(): Promise<number | null> {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error) return null;
  if (!user) return 0;

  const { profile, profileRead } = await getSessionProfile();
  if (profileRead === "failed") return null;
  // The stored role answers alone; only a person without it needs the
  // (request-cached) workspace the layout already resolved.
  if (!canReviewAbsences(profile?.active_role)) {
    let workspace: WorkspaceContext;
    try {
      workspace = await getWorkspaceContext();
    } catch {
      return null;
    }
    if (!workToolsManagerSide(profile?.active_role, workspace).reviewsLeave) {
      return workspace.membershipsComplete === false ? null : 0;
    }
  }

  const data = await getManagerPendingAbsences();
  return data.applied ? data.pending.length : null;
}
