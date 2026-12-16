import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { readWorkerProfileIdsOrNull } from "@/lib/visibility/discoverable-workers";

/**
 * Server-side fact loading for the canonical candidate pipeline (P4).
 *
 * Loads, for ONE demand and the candidate workers shown on the scouting page,
 * the two facts the page does not already have:
 *   - booking_requests status per (owner, request, worker) pair — the propose
 *     RPC upserts one row per pair, so one status per worker;
 *   - whether a direct in-app conversation exists between the company user
 *     and each worker (the honest "interview/Pokalbis" fact).
 *
 * DOCUMENTED LIMITATION: the conversation fact is PAIR-level, not
 * demand-level — a direct thread between this company user and the worker
 * counts regardless of which demand originally opened it. Conversations carry
 * no queryable per-demand key on the client-readable rows (the typed source
 * relation lives behind an owner-gated RPC), so pair-level is the truthful
 * fact we actually have. It is never fabricated.
 *
 * RLS: every read runs through the caller's session.
 *   - booking_requests: owner-scoped rows only (owner_id = auth.uid()).
 *   - workers.profile_id: employer-visible workers only; the profile ids are
 *     resolved SERVER-SIDE ONLY and never returned to the browser (Step 3A
 *     anonymization holds — only worker ids and booleans leave this module).
 *   - conversation_participants/conversations: participant-scoped policies
 *     (same pattern as lib/communication/direct-conversation.ts).
 *
 * Honest degradation: any absent table (owner-gated migration not applied)
 * or read error yields EMPTY facts — the derived stage simply falls to the
 * lower rungs of the ladder. Nothing is ever invented.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** Bound the pair queries (the scouting list itself is bounded upstream). */
const MAX_WORKERS = 200;

export interface DemandPipelineFacts {
  /** worker_id → booking_requests.status for THIS demand. */
  readonly bookingByWorker: ReadonlyMap<string, string>;
  /** worker_ids that share a direct conversation with the company user. */
  readonly conversationByWorker: ReadonlySet<string>;
  /** A booking or conversation read did not answer: a missing booking or
   *  conversation fact is then UNKNOWN, not "none" (decision 0022).
   *  Optional: older callers/tests omit it. */
  readonly unreadable?: boolean;
}

/** A table that is not installed yet answers "no rows" honestly. */
const FACT_TABLE_ABSENT = new Set(["42P01", "PGRST205"]);
function factReadFailed(error: { code?: string } | null | undefined): boolean {
  return Boolean(error) && !(error?.code && FACT_TABLE_ABSENT.has(error.code));
}

const EMPTY: DemandPipelineFacts = {
  bookingByWorker: new Map(),
  conversationByWorker: new Set(),
};

export async function loadDemandPipelineFacts(
  requestId: string,
  workerIds: readonly string[],
): Promise<DemandPipelineFacts> {
  if (!requestId || workerIds.length === 0) return EMPTY;
  const ids = [...new Set(workerIds)].slice(0, MAX_WORKERS);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return EMPTY;

  // The conversation door needs nothing from the booking read: both are asked
  // together. A door that throws answers as an error (the fallback below).
  const doorRead: Promise<{ data: unknown; error: unknown }> = (async () => {
    try {
      return await asAny(supabase).rpc("my_direct_conversations_with_workers_v1", {
        p_worker_ids: ids,
      });
    } catch (error) {
      return { data: null, error: error ?? true };
    }
  })();

  const bookingByWorker = new Map<string, string>();
  let unreadable = false;
  try {
    const { data, error: bookingError } = await asAny(supabase)
      .from("booking_requests")
      .select("worker_id, status")
      .eq("owner_id", user.id)
      .eq("request_id", requestId)
      .in("worker_id", ids);
    if (factReadFailed(bookingError)) unreadable = true;
    for (const r of (data ?? []) as { worker_id: string; status: string }[]) {
      // A direct and an accepted agency booking may stand side by side: the agreement wins.
      if (bookingByWorker.get(r.worker_id) !== "accepted") bookingByWorker.set(r.worker_id, r.status);
    }
  } catch {
    unreadable = true;
  }

  const conversationByWorker = new Set<string>();
  try {
    // 0) The definer door (20261018160000): the caller's own direct threads keyed by worker id —
    //    no profile id ever leaves the database. Before that migration it is absent and the
    //    relationship-scoped path below answers as before.
    const { data: door, error: doorError } = await doorRead;
    if (!doorError && Array.isArray(door)) {
      for (const r of door as { worker_id: string | null }[]) {
        if (typeof r.worker_id === "string") conversationByWorker.add(r.worker_id);
      }
      return { bookingByWorker, conversationByWorker, unreadable };
    }
    // 1) Resolve worker → profile ids server-side only (never sent to client).
    const profileToWorker = new Map<string, string>();
    const related = await readWorkerProfileIdsOrNull(supabase, ids);
    if (related === null) return { bookingByWorker, conversationByWorker, unreadable: true };
    for (const [workerId, profileId] of related) {
      profileToWorker.set(profileId, workerId);
    }
    if (profileToWorker.size === 0) {
      return { bookingByWorker, conversationByWorker, unreadable };
    }

    // 2) The caller's conversations (participant-scoped RLS).
    const { data: mine, error: mineError } = await asAny(supabase)
      .from("conversation_participants")
      .select("conversation_id")
      .eq("profile_id", user.id);
    if (factReadFailed(mineError)) return { bookingByWorker, conversationByWorker, unreadable: true };
    const myConvIds = [
      ...new Set(
        ((mine ?? []) as { conversation_id: string | null }[])
          .map((r) => r.conversation_id)
          .filter((v): v is string => typeof v === "string"),
      ),
    ];
    if (myConvIds.length === 0) {
      return { bookingByWorker, conversationByWorker, unreadable };
    }

    // 3) Shared participant rows for the candidate workers' profiles.
    const { data: shared, error: sharedError } = await asAny(supabase)
      .from("conversation_participants")
      .select("conversation_id, profile_id")
      .in("profile_id", [...profileToWorker.keys()])
      .in("conversation_id", myConvIds);
    if (factReadFailed(sharedError)) return { bookingByWorker, conversationByWorker, unreadable: true };
    const sharedRows = ((shared ?? []) as {
      conversation_id: string | null;
      profile_id: string | null;
    }[]).filter(
      (r): r is { conversation_id: string; profile_id: string } =>
        typeof r.conversation_id === "string" && typeof r.profile_id === "string",
    );
    if (sharedRows.length === 0) {
      return { bookingByWorker, conversationByWorker, unreadable };
    }

    // 4) Only DIRECT threads count as the pair conversation (the same shape
    //    the gated scouting contact flow creates).
    const { data: direct, error: directError } = await asAny(supabase)
      .from("conversations")
      .select("id")
      .in("id", [...new Set(sharedRows.map((r) => r.conversation_id))])
      .eq("kind", "direct");
    if (factReadFailed(directError)) return { bookingByWorker, conversationByWorker, unreadable: true };
    const directIds = new Set(
      ((direct ?? []) as { id: string }[]).map((r) => r.id),
    );
    for (const row of sharedRows) {
      if (!directIds.has(row.conversation_id)) continue;
      const workerId = profileToWorker.get(row.profile_id);
      if (workerId) conversationByWorker.add(workerId);
    }
  } catch {
    // A read that threw did not answer: the facts are unknown, not "none".
    unreadable = true;
  }

  return { bookingByWorker, conversationByWorker, unreadable };
}
