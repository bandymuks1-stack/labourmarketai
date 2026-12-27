import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { completeBillingHistory } from "@/lib/billing/billing-history";
import { createAdminClient } from "@/lib/supabase/admin";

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
/** Limit the payload of each ledger request. */
const EVENT_PAGE_SIZE = 200;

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

/**
 * Whose ledger is read (S2, review of #4056 — a payer's Stripe customer can pay
 * for SEVERAL organizations, so the customer alone is not the organization):
 *   - records that name a subscription (`summary.providerSubscriptionId`:
 *     a dispute linked to its charge's invoice, a paid invoice) count ONLY when
 *     that subscription is one of THIS organization's;
 *   - records that name no subscription (a dispute on a charge that paid no
 *     subscription invoice, or recorded before the link carried it) fall back
 *     to the organization's provider customers, as before.
 */
export type DisputeHoldScope = {
  readonly subscriptionIds: readonly string[];
  readonly customerIds: readonly string[];
};

function uniq(v: readonly string[]): string[] {
  return [...new Set(v.filter((x) => typeof x === "string" && x.length > 0))];
}

function namesSubscription(e: DisputeLedgerEvent): boolean {
  const v = e.summary?.providerSubscriptionId;
  return typeof v === "string" && v.length > 0;
}

type DisputeEvidence = DisputeHold | { kind: "incomplete" } | { kind: "unavailable" };

async function readDisputeEvidence(
  reader: SupabaseClient,
  scope: DisputeHoldScope,
  testMode: boolean,
): Promise<DisputeEvidence> {
  const subIds = uniq(scope.subscriptionIds);
  const customerIds = uniq(scope.customerIds);
  if (subIds.length === 0 && customerIds.length === 0) return { kind: "none" };
  let partialLedger = false;
  const failed = (): DisputeEvidence => ({ kind: partialLedger ? "incomplete" : "unavailable" });
  const read = async (path: string, ids: string[]): Promise<DisputeLedgerEvent[] | null> => {
    const events: DisputeLedgerEvent[] = [];
    // Keep each encoded GET below the gateway's request-line limit. Combine
    // events across batches before resolving the hold and any later payment.
    for (let offset = 0; offset < ids.length;) {
      const start = offset++;
      let length = encodeURIComponent(ids[start]!).length;
      while (offset < ids.length && length + 3 + encodeURIComponent(ids[offset]!).length <= 4_000) {
        length += 3 + encodeURIComponent(ids[offset++]!).length;
      }
      // A failed batch cannot establish the remaining scope, even when the
      // earlier batch was empty.
      if (start > 0 || offset < ids.length) partialLedger = true;
      const ordered = () => asAny(reader)
        .from("payment_webhook_events")
        .select("id, event_type, payload", { count: "exact" })
        .in("event_type", [...LEDGER_EVENT_TYPES])
        .eq("test_mode", testMode)
        .in(path, ids.slice(start, offset))
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
      const first = await ordered().limit(EVENT_PAGE_SIZE);
      if (!first.error && (first.count > 0 || first.data?.length > 0)) partialLedger = true;
      const complete = await completeBillingHistory(first, (from, to) => ordered().range(from, to));
      if (!complete?.data) return null;
      for (const row of complete.data) {
        const event = toLedgerEvent(row);
        if (event) events.push(event);
      }
    }
    return events;
  };
  try {
    const bySubscription = await read("payload->summary->>providerSubscriptionId", subIds);
    const byCustomer = await read("payload->summary->>providerCustomerId", customerIds);
    if (bySubscription === null || byCustomer === null) return failed();
    // A record that names a subscription belongs ONLY to that subscription's
    // organization: the customer read keeps the unscoped records alone.
    const events = [...bySubscription, ...byCustomer.filter((e) => !namesSubscription(e))];
    return resolveDisputeHold(events);
  } catch {
    return failed();
  }
}

/** Display callers keep their existing first-read outage policy. Once records
 * have been observed, incomplete evidence cannot clear a possible hold. */
export async function readDisputeHold(
  reader: SupabaseClient,
  scope: DisputeHoldScope,
  testMode: boolean,
): Promise<DisputeHold | { kind: "incomplete" }> {
  const result = await readDisputeEvidence(reader, scope, testMode);
  return result.kind === "unavailable" ? { kind: "none" } : result;
}

/**
 * The plan-change route already holds the authorized organization's complete
 * Stripe rows. Use that same scope for disputes, including retired rows.
 */
export async function readOrganizationDisputeHold(
  rows: readonly { provider_subscription_id: string | null; provider_customer_id: string | null }[],
  testMode: boolean,
): Promise<DisputeEvidence> {
  const paid = rows.filter((row) => !row.provider_subscription_id?.startsWith("manual_"));
  return readDisputeEvidence(createAdminClient() as unknown as SupabaseClient, {
    subscriptionIds: paid.map((row) => row.provider_subscription_id ?? ""),
    customerIds: paid.map((row) => row.provider_customer_id ?? ""),
  }, testMode);
}
