import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { readBookingRegister } from "@/lib/booking/read-booking-register";

import { summarizeNeedProgress, type NeedProgress, type NeedProgressFact } from "./need-progress";

/**
 * Loads the progress facts of the caller's needs for the needs list: the
 * caller's own shortlist decisions (`demand_shortlist`) and booking proposals
 * (`booking_requests`) for the given needs — the SAME owner-scoped rows the
 * scouting page reads for one need (lib/scouting/scouting.ts
 * `readShortlistForDemand`, lib/pipeline/candidate-pipeline-facts.ts), so a
 * count here is what the need's own page shows.
 *
 * Through the caller's session (RLS); no admin client, no new table, column,
 * policy or RPC. Only counts leave this module — no worker id reaches the
 * browser.
 *
 * UNKNOWN ≠ ZERO (decision 0022): a read that did not answer makes the whole
 * answer `unreadable`, and the list then says so once instead of showing
 * every need as untouched. A table that is not installed answers "no rows".
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** Needs per request: a longer list is read in parts. The server
 *  answers at most 1000 rows per request: a full answer may be cut, so it is
 *  treated as unread rather than counted short. */
const MAX_NEEDS = 200;
const MAX_ROWS = 1000;

const TABLE_ABSENT = new Set(["42P01", "PGRST205"]);
function readFailed(error: { code?: string } | null | undefined): boolean {
  return Boolean(error) && !(error?.code && TABLE_ABSENT.has(error.code));
}

export type NeedProgressRead =
  | { readonly kind: "ok"; readonly byNeed: ReadonlyMap<string, NeedProgress> }
  | { readonly kind: "unreadable" };

export async function loadNeedProgress(requestIds: readonly string[]): Promise<NeedProgressRead> {
  const ids = [...new Set(requestIds.filter(Boolean))];
  if (ids.length > MAX_NEEDS) {
    const parts: NeedProgressRead[] = await Promise.all(
      Array.from({ length: Math.ceil(ids.length / MAX_NEEDS) }, (_, i) =>
        loadNeedProgress(ids.slice(i * MAX_NEEDS, (i + 1) * MAX_NEEDS)),
      ),
    );
    const byNeed = new Map<string, NeedProgress>();
    for (const part of parts) {
      if (part.kind !== "ok") return { kind: "unreadable" };
      for (const [id, progress] of part.byNeed) byNeed.set(id, progress);
    }
    return { kind: "ok", byNeed };
  }
  if (ids.length === 0) return { kind: "ok", byNeed: new Map() };
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { kind: "unreadable" };

    const [shortlist, bookings] = await Promise.all([
      asAny(supabase)
        .from("demand_shortlist")
        .select("request_id, worker_id, status")
        .eq("owner_id", user.id)
        .in("request_id", ids)
        .limit(MAX_ROWS),
      readBookingRegister<{ id: string; request_id: string; worker_id: string | null; status: string }[]>((source) =>
        asAny(supabase).from(source).select("id, request_id, worker_id, status")
          .eq("owner_id", user.id).in("request_id", ids).limit(MAX_ROWS),
      ),
    ]);
    if (readFailed(shortlist.error) || readFailed(bookings.error)) return { kind: "unreadable" };
    if ((shortlist.data?.length ?? 0) >= MAX_ROWS || (bookings.data?.length ?? 0) >= MAX_ROWS) {
      return { kind: "unreadable" };
    }

    type Row = { request_id: string | null; worker_id: string | null; status: string | null };
    const facts: NeedProgressFact[] = [];
    for (const r of (shortlist.data ?? []) as Row[]) {
      if (r.request_id && r.worker_id) {
        facts.push({ requestId: r.request_id, workerId: r.worker_id, shortlistStatus: r.status, bookingStatus: null });
      }
    }
    for (const r of bookings.data ?? []) {
      if (r.request_id) {
        facts.push({ requestId: r.request_id, workerId: r.worker_id, bookingId: r.id, shortlistStatus: null, bookingStatus: r.status });
      }
    }
    return { kind: "ok", byNeed: summarizeNeedProgress(facts) };
  } catch {
    return { kind: "unreadable" };
  }
}
