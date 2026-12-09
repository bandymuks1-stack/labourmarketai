import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  resolveDisputeHold,
  type DisputeHold,
  type DisputeLedgerEvent,
} from "@/lib/billing/dispute-state-core";

/**
 * Dispute hold — IO half (OI-190). Reads the dispute and paid-invoice records
 * of the organization's provider customers from `payment_webhook_events` (the
 * existing, signature-verified webhook record; admin-read only, so the caller
 * passes the SERVICE-ROLE reader the organization entitlement read already
 * uses) and hands them to the pure core.
 *
 * Degrades like the rest of the entitlement read: a missing table, a failed
 * query or an unexpected shape reads as "no hold" — a page never breaks on it.
 * The projection is event type, Stripe's `created` and the ids-only summary.
 */

const LEDGER_EVENT_TYPES = ["charge.dispute.created", "charge.dispute.closed", "invoice.paid"] as const;
/** Upper bound per read: a dispute ledger of one organization is tiny. */
const MAX_ROWS = 200;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: unknown): any {
  return c;
}

function toLedgerEvent(row: unknown): DisputeLedgerEvent | null {
  if (!row || typeof row !== "object") return null;
  const r = row as { event_type?: unknown; payload?: unknown };
  if (typeof r.event_type !== "string") return null;
  const payload = r.payload && typeof r.payload === "object" ? (r.payload as Record<string, unknown>) : {};
  const created = typeof payload.created === "number" && Number.isFinite(payload.created) ? payload.created : null;
  const summary =
    payload.summary && typeof payload.summary === "object"
      ? (payload.summary as Record<string, unknown>)
      : null;
  return { eventType: r.event_type, created, summary };
}

export async function readDisputeHold(
  reader: SupabaseClient,
  providerCustomerIds: readonly string[],
  testMode: boolean,
): Promise<DisputeHold> {
  const ids = [...new Set(providerCustomerIds.filter((v) => typeof v === "string" && v.length > 0))];
  if (ids.length === 0) return { kind: "none" };
  try {
    const { data, error } = await asAny(reader)
      .from("payment_webhook_events")
      .select("event_type, payload")
      .in("event_type", [...LEDGER_EVENT_TYPES])
      .eq("test_mode", testMode)
      .in("payload->summary->>providerCustomerId", ids)
      .order("created_at", { ascending: false })
      .limit(MAX_ROWS);
    if (error || !Array.isArray(data)) return { kind: "none" };
    const events = data.map(toLedgerEvent).filter((e: DisputeLedgerEvent | null): e is DisputeLedgerEvent => e !== null);
    return resolveDisputeHold(events);
  } catch {
    return { kind: "none" };
  }
}
