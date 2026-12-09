import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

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

export async function readDisputeHold(
  reader: SupabaseClient,
  scope: DisputeHoldScope,
  testMode: boolean,
): Promise<DisputeHold> {
  const subIds = uniq(scope.subscriptionIds);
  const customerIds = uniq(scope.customerIds);
  if (subIds.length === 0 && customerIds.length === 0) return { kind: "none" };
  const read = async (path: string, ids: string[]): Promise<DisputeLedgerEvent[] | null> => {
    if (ids.length === 0) return [];
    const { data, error } = await asAny(reader)
      .from("payment_webhook_events")
      .select("event_type, payload")
      .in("event_type", [...LEDGER_EVENT_TYPES])
      .eq("test_mode", testMode)
      .in(path, ids)
      .order("created_at", { ascending: false })
      .limit(MAX_ROWS);
    if (error || !Array.isArray(data)) return null;
    return data.map(toLedgerEvent).filter((e: DisputeLedgerEvent | null): e is DisputeLedgerEvent => e !== null);
  };
  try {
    const bySubscription = await read("payload->summary->>providerSubscriptionId", subIds);
    const byCustomer = await read("payload->summary->>providerCustomerId", customerIds);
    if (bySubscription === null || byCustomer === null) return { kind: "none" };
    // A record that names a subscription belongs ONLY to that subscription's
    // organization: the customer read keeps the unscoped records alone.
    const events = [...bySubscription, ...byCustomer.filter((e) => !namesSubscription(e))];
    return resolveDisputeHold(events);
  } catch {
    return { kind: "none" };
  }
}

/**
 * N3 (review of #4056): the dispute hold of ONE organization, read with the
 * service role from its own subscription rows (same scope as the entitlement
 * read). A failed read is "none", as everywhere else.
 */
export async function readOrganizationDisputeHold(organizationId: string, testMode: boolean): Promise<DisputeHold> {
  try {
    const db = createAdminClient() as unknown as SupabaseClient;
    const { data, error } = await asAny(db)
      .from("billing_subscriptions")
      .select("provider_subscription_id, provider_customer_id")
      .eq("organization_id", organizationId)
      .eq("test_mode", testMode);
    if (error || !Array.isArray(data)) return { kind: "none" };
    const rows = (data as Array<{ provider_subscription_id?: unknown; provider_customer_id?: unknown }>).filter(
      (r) => !String(r.provider_subscription_id ?? "").startsWith("manual_"),
    );
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    return await readDisputeHold(
      db,
      { subscriptionIds: rows.map((r) => str(r.provider_subscription_id)), customerIds: rows.map((r) => str(r.provider_customer_id)) },
      testMode,
    );
  } catch {
    return { kind: "none" };
  }
}
