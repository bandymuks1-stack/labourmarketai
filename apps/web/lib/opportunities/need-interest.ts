import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isInterestWithdrawn } from "@/lib/scouting/candidate-actionability";

/**
 * Worker hands raised on ONE need, as the NEED'S SIDE may read them (the
 * need's creator, its organization's demand managers).
 *
 * Owner decision 2026-12-07: the other side is never told that a worker
 * withdrew. The database answers this side through
 * `demand_interest_counterparty_states_v1` (20261210091000): a withdrawn
 * hand comes back as the neutral `unavailable`, every other status as
 * stored, and the table itself no longer shows that side a withdrawn row.
 * Until that migration is applied the function is absent, and this reads
 * the table under the caller's own RLS as before — mapping `withdrawn` to
 * `unavailable` itself, so every consumer receives the same neutral state
 * before and after the apply. `isInterestWithdrawn` treats both spellings
 * as the worker's step back, so every refusal stays exactly as it was.
 */

/** Only a table that is not installed (42P01) answers "no rows". Anything
 *  else — including a schema-cache miss (PGRST205) on a table that does
 *  exist — is a read that did not answer, and the gate fails closed. */
const TABLE_ABSENT = new Set(["42P01"]);
/** The counterparty function is not applied yet: read the table instead. */
const FUNCTION_ABSENT = new Set(["42883", "PGRST202"]);

/** The neutral state the need's side reads for a withdrawn hand. */
export const COUNTERPARTY_UNAVAILABLE = "unavailable";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

type ReadError = { readonly code?: string; readonly message?: string };

export interface CounterpartyInterestRead {
  /** Each hand with its state; `withdrawn` already mapped to `unavailable`. */
  readonly rows: readonly { readonly workerId: string; readonly status: string }[];
  /** The read that failed (null when it answered). */
  readonly error: ReadError | null;
}

function neutral(rows: unknown): CounterpartyInterestRead["rows"] {
  if (!Array.isArray(rows)) return [];
  const out: { workerId: string; status: string }[] = [];
  for (const r of rows as { worker_id?: unknown; status?: unknown }[]) {
    if (typeof r?.worker_id !== "string" || typeof r.status !== "string") continue;
    out.push({
      workerId: r.worker_id,
      status: isInterestWithdrawn(r.status) ? COUNTERPARTY_UNAVAILABLE : r.status,
    });
  }
  return out;
}

/**
 * The hands on `requestId` (or only `workerId`'s), as the need's side reads
 * them. Never throws: a failure comes back as `error`, for the caller's own
 * "unread" rule (decision 0022).
 */
export async function readCounterpartyInterest(
  supabase: SupabaseClient,
  requestId: string,
  workerId?: string,
): Promise<CounterpartyInterestRead> {
  try {
    const rpc = await asAny(supabase).rpc("demand_interest_counterparty_states_v1", {
      p_request_id: requestId,
      ...(workerId ? { p_worker_id: workerId } : {}),
    });
    if (!rpc.error) return { rows: neutral(rpc.data), error: null };
    if (!FUNCTION_ABSENT.has((rpc.error as ReadError).code ?? "")) {
      return { rows: [], error: rpc.error as ReadError };
    }
    // Before 20261210091000: the table, under the caller's own RLS.
    let q = asAny(supabase)
      .from("demand_interest_signals")
      .select("worker_id, status")
      .eq("request_id", requestId);
    if (workerId) q = q.eq("worker_id", workerId);
    const { data, error } = await q;
    if (error) return { rows: [], error: error as ReadError };
    return { rows: neutral(data), error: null };
  } catch {
    return { rows: [], error: { message: "interest read threw" } };
  }
}

/**
 * ONE worker's raised hand on ONE need, re-read by the server at the moment
 * an employer acts (contact, booking proposal).
 *
 * Why: the scouting page withholds contact while raised hands cannot be read
 * and hides it for a worker who withdrew — but a page can be stale and a
 * server action can be called directly. The action itself must ask again.
 *
 * The rule is not decided here: a withdrawal is `isInterestWithdrawn`, the
 * same rule `candidateActionability` applies on every surface. No row is not
 * a refusal — a scouted worker who never raised a hand is contacted under the
 * existing shortlist and availability gates, exactly as before.
 */
export type NeedInterestRead =
  | { readonly kind: "ok"; readonly status: string | null }
  /** The read did not answer: the worker may have withdrawn (decision 0022). */
  | { readonly kind: "unreadable" };

export async function readWorkerInterestOnNeed(
  supabase: SupabaseClient,
  requestId: string,
  workerId: string,
): Promise<NeedInterestRead> {
  const read = await readCounterpartyInterest(supabase, requestId, workerId);
  if (read.error) {
    return read.error.code && TABLE_ABSENT.has(read.error.code)
      ? { kind: "ok", status: null }
      : { kind: "unreadable" };
  }
  const own = read.rows.find((r) => r.workerId === workerId);
  return { kind: "ok", status: own?.status ?? null };
}

/** What an employer action on this pair may do right now. */
export type EmployerInterestGate = "allowed" | "withdrawn" | "unreadable";

/** Fail closed: an unread hand is never treated as "still raised". */
export async function interestGateForEmployerAction(
  supabase: SupabaseClient,
  requestId: string,
  workerId: string,
): Promise<EmployerInterestGate> {
  const read = await readWorkerInterestOnNeed(supabase, requestId, workerId);
  if (read.kind === "unreadable") return "unreadable";
  return isInterestWithdrawn(read.status) ? "withdrawn" : "allowed";
}
