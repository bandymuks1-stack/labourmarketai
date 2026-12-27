import "server-only";

import { randomUUID } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  checkoutOperationIdempotencyKey,
  checkoutWindow,
  isOperationReusable,
  scopeKeyFor,
  type BillingScope,
} from "@/lib/billing/checkout-operations-core";

/**
 * Checkout OPERATIONS store (billing safety v1) — the SERVER-only writer of
 * `billing_checkout_operations` (service role; the table carries no
 * authenticated write policy by design, like every billing table).
 *
 * `openCheckoutOperation` is the concurrency seam: the INSERT of an `open`
 * row races into the partial unique index (one open row per scope + plan). The
 * loser re-reads the winner and REUSES its identity, so two concurrent
 * requests, two tabs or a double click hand Stripe the SAME idempotency key
 * (→ the same Checkout Session). An expired open row is closed and replaced.
 * Every outcome is honest: `needs-migration` when the table is not applied
 * (the route then falls back to the legacy deterministic key), `error` when
 * no identity could be established (the route fails CLOSED — no session
 * without an identity).
 */

const RELATION_ABSENT = "42P01";
const UNIQUE_VIOLATION = "23505";
/** Stripe retries an event for three days: until then a closed session may turn out paid. */
const EVENT_RETRY_MS = 3 * 24 * 60 * 60_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function admin(): any {
  return createAdminClient();
}

export interface CheckoutOperation {
  readonly id: string;
  /** Who opened it: another payer must never reuse the session identity. */
  readonly ownerId: string | null;
  readonly scopeKey: string;
  readonly planKey: string;
  readonly idempotencyKey: string;
  /** ISO — the window end AND the Checkout Session's expires_at. */
  readonly expiresAt: string;
  readonly providerSessionId: string | null;
}

export type OpenOperationResult =
  | { kind: "opened"; operation: CheckoutOperation }
  | { kind: "reused"; operation: CheckoutOperation }
  | { kind: "needs-migration" }
  | { kind: "error"; reason: string };

interface OpRow {
  id: string;
  owner_id: string | null;
  scope_key: string;
  plan_key: string;
  idempotency_key: string;
  expires_at: string;
  provider_session_id: string | null;
  status: string;
  test_mode?: boolean;
}

function toOperation(r: OpRow): CheckoutOperation {
  return {
    id: r.id,
    ownerId: r.owner_id ?? null,
    scopeKey: r.scope_key,
    planKey: r.plan_key,
    idempotencyKey: r.idempotency_key,
    expiresAt: r.expires_at,
    providerSessionId: r.provider_session_id,
  };
}

export async function openCheckoutOperation(input: {
  ownerId: string;
  organizationId: string | null;
  scope: BillingScope;
  planKey: string;
  /** The SERVER-resolved price id (evidence of what was sent to Stripe). */
  priceId: string;
  testMode: boolean;
  source?: string;
  now?: Date;
  /** Asks the provider: has this session ended UNPAID? Anything uncertain is false. */
  endedUnpaid: (sessionId: string) => Promise<boolean>;
}): Promise<OpenOperationResult> {
  const sb = admin();
  const scopeKey = scopeKeyFor(input.scope);
  const now = input.now ?? new Date();

  // At most two rounds: insert → (collision) read winner → reuse, or close an
  // expired winner and insert again. A third collision means the world is
  // changing faster than one request — refuse rather than guess.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const id = randomUUID();
    const window = checkoutWindow(now);
    const { error } = await sb.from("billing_checkout_operations").insert({
      id,
      owner_id: input.ownerId,
      organization_id: input.organizationId,
      scope_key: scopeKey,
      plan_key: input.planKey,
      provider: "stripe",
      provider_price_id: input.priceId,
      idempotency_key: checkoutOperationIdempotencyKey({ operationId: id, planKey: input.planKey, scope: input.scope }),
      status: "open",
      test_mode: input.testMode,
      source: input.source ?? "web",
      expires_at: window.expiresAt.toISOString(),
    });
    if (!error) {
      return {
        kind: "opened",
        operation: {
          id,
          ownerId: input.ownerId,
          scopeKey,
          planKey: input.planKey,
          idempotencyKey: checkoutOperationIdempotencyKey({ operationId: id, planKey: input.planKey, scope: input.scope }),
          expiresAt: window.expiresAt.toISOString(),
          providerSessionId: null,
        },
      };
    }
    if (error.code === RELATION_ABSENT) return { kind: "needs-migration" };
    if (error.code !== UNIQUE_VIOLATION) return { kind: "error", reason: "insert_failed" };

    // Collision: an open operation already exists for this scope + plan.
    const { data: held, error: selErr } = await sb
      .from("billing_checkout_operations")
      .select("id, owner_id, scope_key, plan_key, idempotency_key, expires_at, provider_session_id, status, test_mode")
      .eq("scope_key", scopeKey)
      .eq("plan_key", input.planKey)
      .eq("provider", "stripe")
      .eq("status", "open")
      .maybeSingle();
    if (selErr) return { kind: "error", reason: "read_failed" };
    if (held) {
      const row = held as OpRow;
      if (isOperationReusable({ status: row.status, expiresAt: row.expires_at }, now)) {
        return { kind: "reused", operation: toOperation(row) };
      }
      // Window passed. Only the provider knows whether the session was paid (the
      // webhook can be late): a second one is opened only after it says "ended
      // unpaid". Nothing to ask without a session id, for a session of the other
      // Stripe mode, or after Stripe's three-day event retries: `superseded`, not
      // `expired`, so the invoice grant (20261221231000) can tell them apart.
      const askable =
        row.provider_session_id !== null &&
        row.test_mode === input.testMode &&
        Date.parse(row.expires_at) > now.getTime() - EVENT_RETRY_MS;
      if (askable && !(await input.endedUnpaid(row.provider_session_id!))) {
        return { kind: "error", reason: "payment_unresolved" };
      }
      await sb
        .from("billing_checkout_operations")
        .update({ status: askable ? "expired" : "superseded", updated_at: now.toISOString() })
        .eq("id", row.id)
        .eq("status", "open");
    }
    // held === null: the winner closed between our insert and read → retry.
  }
  return { kind: "error", reason: "contention" };
}

export type OpenPersonAddOnOperationResult =
  | OpenOperationResult
  /** Another overlapping add-on (or the other interval) has an open session,
   *  or this key's open session is of the other mode / another price. */
  | { kind: "conflict"; planKey: string }
  /** A live purchase of this add-on or an overlapping one already exists. */
  | { kind: "subscription-exists"; planKey: string }
  /** The person's own open operation is past its local window but NOT
   *  released (its session may still be paid; the webhook can be late): the
   *  caller asks Stripe, closes it only on Stripe's "expired", and opens again. */
  | { kind: "held-expired"; operation: CheckoutOperation };

/**
 * Review of #4053 — a PERSON's add-on checkout operation, opened ATOMICALLY
 * (open_person_addon_checkout_operation_v1, 20261214120000). Under one lock per
 * person, the database refuses while a live purchase of the add-on or an
 * overlapping one exists (it may have completed after the caller's admission
 * read), refuses while an overlapping operation (a bundle and its part, the
 * month and the year of one add-on) is open, reuses the person's own open
 * operation of the same key ONLY in the same mode and for the same price, and
 * otherwise inserts. Two concurrent requests can therefore never both open a
 * payable session. Fails CLOSED: a store error or an absent function opens
 * nothing (the person checkout needs the 20261209210000 schema anyway).
 */
export async function openPersonAddOnCheckoutOperation(input: {
  ownerId: string;
  planKey: string;
  /** Operation keys that must not be open at the same time (overlaps + the other interval). */
  conflictingPlanKeys: readonly string[];
  /** Ledger plan keys (add-on slugs) whose LIVE purchase refuses this one. */
  productKeys: readonly string[];
  priceId: string;
  testMode: boolean;
  source?: string;
  now?: Date;
}): Promise<OpenPersonAddOnOperationResult> {
  const scope: BillingScope = { type: "profile", id: input.ownerId };
  const id = randomUUID();
  const window = checkoutWindow(input.now ?? new Date());
  const { data, error } = await admin().rpc("open_person_addon_checkout_operation_v1", {
    p_owner_id: input.ownerId,
    p_plan_key: input.planKey,
    p_conflicting_keys: [...input.conflictingPlanKeys],
    p_product_keys: [...input.productKeys],
    p_price_id: input.priceId,
    p_test_mode: input.testMode,
    p_source: input.source ?? "web",
    p_operation_id: id,
    p_idempotency_key: checkoutOperationIdempotencyKey({ operationId: id, planKey: input.planKey, scope }),
    p_expires_at: window.expiresAt.toISOString(),
  });
  if (error) {
    if (error.code === RELATION_ABSENT || error.code === "42883" || error.code === "PGRST202") {
      return { kind: "needs-migration" };
    }
    return { kind: "error", reason: "open_failed" };
  }
  const d = (data ?? {}) as { outcome?: unknown; plan_key?: unknown; operation?: unknown };
  const planKey = typeof d.plan_key === "string" ? d.plan_key : input.planKey;
  if (d.outcome === "conflict") return { kind: "conflict", planKey };
  if (d.outcome === "subscription_exists") return { kind: "subscription-exists", planKey };
  if ((d.outcome === "opened" || d.outcome === "reused" || d.outcome === "held_expired") && d.operation && typeof d.operation === "object") {
    const row = d.operation as OpRow;
    if (typeof row.id !== "string" || typeof row.idempotency_key !== "string") return { kind: "error", reason: "open_failed" };
    if (d.outcome === "held_expired") return { kind: "held-expired", operation: toOperation(row) };
    return { kind: d.outcome, operation: toOperation(row) };
  }
  return { kind: "error", reason: "open_failed" };
}

/**
 * S1 (review of #4056, 2026-12-09) — is an OPEN checkout operation
 * held for ANOTHER plan in the same billing scope? The one-open index is per
 * (scope, plan), so a START session and a BUSINESS session could both be open
 * and both be paid (two subscriptions, double charge). The route refuses a
 * new checkout while one exists. Read-only. Unreadable → "error" (the route
 * fails closed); table absent → "needs-migration" (legacy path, no identity
 * table to read).
 */
export async function findOpenCheckoutForOtherPlan(input: {
  scope: BillingScope;
  /** The plans that collide with this checkout (every OTHER paid org plan). */
  otherPlanKeys: readonly string[];
  testMode: boolean;
  now?: Date;
}): Promise<{ kind: "none" } | { kind: "open"; planKey: string } | { kind: "needs-migration" } | { kind: "error" }> {
  if (input.otherPlanKeys.length === 0) return { kind: "none" };
  const now = (input.now ?? new Date()).getTime();
  const { data, error } = await admin()
    .from("billing_checkout_operations")
    .select("plan_key, expires_at, provider_session_id")
    .eq("scope_key", scopeKeyFor(input.scope))
    .eq("provider", "stripe")
    .eq("status", "open")
    .eq("test_mode", input.testMode)
    .in("plan_key", [...input.otherPlanKeys])
    .gt("expires_at", new Date(now - EVENT_RETRY_MS).toISOString())
    .limit(20);
  if (error) return error.code === RELATION_ABSENT ? { kind: "needs-migration" } : { kind: "error" };
  // Payable now, or its session closed and was perhaps paid (the event can be
  // late; the route first closes the ones Stripe says ended unpaid).
  const row = ((data ?? []) as { plan_key: string; expires_at: string; provider_session_id: string | null }[]).find(
    (r) => Date.parse(r.expires_at) > now || r.provider_session_id !== null,
  );
  return row ? { kind: "open", planKey: row.plan_key } : { kind: "none" };
}

/** Record the Stripe session an OPEN operation produced. False: it is no longer
 *  open (or could not be written), so nothing guards that session's payment. */
export async function attachProviderSession(operationId: string, sessionId: string): Promise<boolean> {
  const { data, error } = await admin()
    .from("billing_checkout_operations")
    .update({ provider_session_id: sessionId, updated_at: new Date().toISOString() })
    .eq("id", operationId)
    .eq("status", "open")
    .select("id");
  return !error && Array.isArray(data) && data.length === 1;
}

/** The provider refused to create the session: close the operation so the next click gets a fresh identity. */
export async function markCheckoutOperationFailed(operationId: string, reason: string): Promise<void> {
  await admin()
    .from("billing_checkout_operations")
    .update({ status: "failed", failure_reason: reason.slice(0, 200), updated_at: new Date().toISOString() })
    .eq("id", operationId)
    .eq("status", "open");
}

/**
 * The provider's create call failed. A concurrent request may have found and
 * attached the session meanwhile (it can be paid): then the operation stays open.
 */
export async function markCheckoutOperationFailedWithoutSession(operationId: string, reason: string): Promise<void> {
  await admin()
    .from("billing_checkout_operations")
    .update({ status: "failed", failure_reason: reason.slice(0, 200), updated_at: new Date().toISOString() })
    .eq("id", operationId)
    .eq("status", "open")
    .is("provider_session_id", null);
}

/**
 * An organization's operations past their window whose sessions the
 * provider says ended unpaid are closed (the expired event may never arrive).
 * Returns how many; an unreadable store or provider closes nothing.
 */
export async function closeEndedOrganizationCheckouts(input: {
  organizationId: string;
  testMode: boolean;
  endedUnpaid: (sessionId: string) => Promise<boolean>;
}): Promise<number> {
  const { data, error } = await admin()
    .from("billing_checkout_operations")
    .select("provider_session_id")
    .eq("scope_key", scopeKeyFor({ type: "organization", id: input.organizationId }))
    .eq("test_mode", input.testMode)
    .eq("status", "open")
    .lt("expires_at", new Date().toISOString())
    .limit(10);
  if (error || !Array.isArray(data)) return 0;
  let closed = 0;
  for (const { provider_session_id: sessionId } of data as Array<{ provider_session_id: string | null }>) {
    if (!sessionId || !(await input.endedUnpaid(sessionId))) continue;
    if ((await expireCheckoutOperationBySession(sessionId)) === "ok") closed += 1;
  }
  return closed;
}

export type OperationBookkeepingResult = "ok" | "needs-migration" | "error";

/**
 * Review of #4053 — stamp a person add-on operation as POSSIBLY SENT, right
 * before the Checkout Session request leaves (20261214120000,
 * provider_request_started_at). Conditional on the operation still being
 * open: a request that loses that race (the operation was released as never
 * sent) gets false and must NOT call Stripe.
 */
export async function markCheckoutOperationSending(operationId: string): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await admin()
    .from("billing_checkout_operations")
    .update({ provider_request_started_at: now, updated_at: now })
    .eq("id", operationId)
    .eq("status", "open")
    .select("id");
  if (error) return false;
  return Array.isArray(data) && data.length === 1;
}

/**
 * Review of #4053 — release an operation that was provably NEVER sent to
 * Stripe (no session id, no request stamp), in ONE conditional statement: if
 * a concurrent request has stamped it meanwhile, nothing is released.
 */
export async function releaseUnsentCheckoutOperation(operationId: string, reason: string): Promise<void> {
  await admin()
    .from("billing_checkout_operations")
    .update({ status: "failed", failure_reason: reason.slice(0, 200), updated_at: new Date().toISOString() })
    .eq("id", operationId)
    .eq("status", "open")
    .is("provider_session_id", null)
    .is("provider_request_started_at", null);
}

/** Webhook checkout.session.completed → the operation is complete (idempotent). */
export async function completeCheckoutOperationBySession(input: {
  sessionId: string;
  providerSubscriptionId: string | null;
}): Promise<OperationBookkeepingResult> {
  const now = new Date().toISOString();
  const { error } = await admin()
    .from("billing_checkout_operations")
    .update({
      status: "completed",
      provider_subscription_id: input.providerSubscriptionId,
      completed_at: now,
      updated_at: now,
    })
    .eq("provider", "stripe")
    .eq("provider_session_id", input.sessionId);
  if (!error) return "ok";
  if (error.code === RELATION_ABSENT) return "needs-migration";
  return "error";
}

/** Webhook checkout.session.expired → close the operation early (idempotent). */
export async function expireCheckoutOperationBySession(sessionId: string): Promise<OperationBookkeepingResult> {
  const { error } = await admin()
    .from("billing_checkout_operations")
    .update({ status: "expired", updated_at: new Date().toISOString() })
    .eq("provider", "stripe")
    .eq("provider_session_id", sessionId)
    .eq("status", "open");
  if (!error) return "ok";
  if (error.code === RELATION_ABSENT) return "needs-migration";
  return "error";
}
