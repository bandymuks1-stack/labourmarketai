import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isInterestWithdrawn } from "@/lib/scouting/candidate-actionability";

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
 *
 * Read under the caller's own session: `demand_interest_signals_demand_owner_select`
 * admits the need's creator and its organization's managers, every status
 * included (withdrawn rows are never hidden from them).
 */

/** Only a table that is not installed (42P01) answers "no rows". Anything
 *  else — including a schema-cache miss (PGRST205) on a table that does
 *  exist — is a read that did not answer, and the gate fails closed. */
const TABLE_ABSENT = new Set(["42P01"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export type NeedInterestRead =
  | { readonly kind: "ok"; readonly status: string | null }
  /** The read did not answer: the worker may have withdrawn (decision 0022). */
  | { readonly kind: "unreadable" };

export async function readWorkerInterestOnNeed(
  supabase: SupabaseClient,
  requestId: string,
  workerId: string,
): Promise<NeedInterestRead> {
  try {
    const { data, error } = await asAny(supabase)
      .from("demand_interest_signals")
      .select("status")
      .eq("request_id", requestId)
      .eq("worker_id", workerId)
      .maybeSingle();
    if (error) {
      return error.code && TABLE_ABSENT.has(error.code)
        ? { kind: "ok", status: null }
        : { kind: "unreadable" };
    }
    const status = (data as { status?: unknown } | null)?.status;
    return { kind: "ok", status: typeof status === "string" ? status : null };
  } catch {
    return { kind: "unreadable" };
  }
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
