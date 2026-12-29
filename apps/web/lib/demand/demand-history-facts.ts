import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { readBookingRegister } from "@/lib/booking/read-booking-register";

import {
  buildDemandHistory,
  isDemandHistoryEventType,
  type DemandHistory,
  type DemandHistoryBookingEvent,
} from "./demand-history";

/**
 * Loads the facts of one need's history (4.30) through the CALLER'S session:
 *   - customer_requests: created_at, status, closed_outcome (visible to the
 *     creator and, by RLS, to colleagues with access to the need);
 *   - booking_requests: the caller's own proposals for this need
 *     (owner_id = auth.uid() by RLS);
 *   - booking_request_events: the events of those proposals (same
 *     visibility as the parent booking, append-only).
 *
 * No new table, column, policy or RPC. Absent columns or tables degrade to
 * fewer entries; nothing is invented. Profile ids are compared server-side
 * only and never leave this module.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

const MAX_BOOKINGS = 200;

export async function loadDemandHistory(requestId: string): Promise<DemandHistory | null> {
  if (!requestId) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // The need's own facts and its proposals are keyed by the need's id alone:
  // asked together. The proposals are used only when the need is readable.
  const needRead = (async (): Promise<{
    created_at: string;
    status: string;
    closed_outcome?: string | null;
  } | null> => {
    const withOutcome = await asAny(supabase)
      .from("customer_requests")
      .select("created_at, status, closed_outcome")
      .eq("id", requestId)
      .maybeSingle();
    if (!withOutcome.error) return withOutcome.data;
    if (withOutcome.error.code !== "42703") return null;
    // The lifecycle migration (closed_outcome) is not applied here.
    const plain = await asAny(supabase)
      .from("customer_requests")
      .select("created_at, status")
      .eq("id", requestId)
      .maybeSingle();
    return plain.error ? null : plain.data;
  })();
  // Awaited below; this only keeps a rejection from being reported as
  // unhandled while the proposals are still being read.
  needRead.catch(() => {});

  const events: DemandHistoryBookingEvent[] = [];
  try {
    const { data: bookings } = await readBookingRegister<{ id: string; worker_id: string | null }[]>((source) =>
      asAny(supabase).from(source).select("id, worker_id").eq("owner_id", user.id)
        .eq("request_id", requestId).limit(MAX_BOOKINGS),
    );
    const workerByBooking = new Map<string, string>();
    const maskedIds: string[] = [];
    for (const b of bookings ?? []) {
      if (b.worker_id) workerByBooking.set(b.id, b.worker_id);
      else maskedIds.push(b.id);
    }
    if (maskedIds.length) {
      const masked = await asAny(supabase).rpc("masked_booking_events_v1", { p_booking_ids: maskedIds });
      for (const r of (masked.data ?? []) as { event_type: string; reader_acted: boolean; created_at: string }[]) {
        if (isDemandHistoryEventType(r.event_type)) {
          events.push({ workerId: null, type: r.event_type, actorId: r.reader_acted ? user.id : null, at: r.created_at });
        }
      }
    }
    if (workerByBooking.size > 0) {
      const { data: rows } = await asAny(supabase)
        .from("booking_request_events")
        .select("booking_request_id, actor_id, event_type, created_at")
        .in("booking_request_id", [...workerByBooking.keys()])
        .order("created_at", { ascending: true });
      for (const r of (rows ?? []) as {
        booking_request_id: string;
        actor_id: string;
        event_type: string;
        created_at: string;
      }[]) {
        const workerId = workerByBooking.get(r.booking_request_id);
        if (!workerId || !isDemandHistoryEventType(r.event_type)) continue;
        events.push({ workerId, type: r.event_type, actorId: r.actor_id, at: r.created_at });
      }
    }
  } catch {
    // The booking tables are not applied here: the history keeps the need's own facts.
  }

  const need = await needRead;
  if (!need) return null;

  return buildDemandHistory({
    readerId: user.id,
    need: { createdAt: need.created_at, status: need.status, closedOutcome: need.closed_outcome },
    events,
  });
}
