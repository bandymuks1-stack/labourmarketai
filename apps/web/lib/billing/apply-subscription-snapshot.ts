import "server-only";
import { parsePilotPassGrant } from "@/lib/billing/pilot-pass-core";
import {
  parseOneTimeAddOnGrant,
  parseOneTimeAddOnSession,
  type OneTimeAddOnPhase,
} from "@/lib/billing/purchase-kind-core";

import {
  parseCheckoutSessionObject,
  parseSubscriptionObject,
  type SubscriptionUpsert,
} from "@/lib/billing/webhook-core";
import {
  findOtherLivePaidOrganizationSubscription,
  upsertSubscription,
  type StoreResult,
} from "@/lib/billing/subscription-store";
import { PAID_ORGANIZATION_PLAN_KEYS } from "@/lib/billing/plans";
import { isPaidOrganizationPlanKey } from "@/lib/billing/plan-change-core";

/**
 * THE canonical subscription-apply primitive.
 *
 * Every path that moves a `billing_subscriptions` row from provider data goes
 * through here: the signed webhook today, and (stage 2) scheduled recovery /
 * the user-initiated refresh. There is ONE state machine:
 *
 *   provider data -> normalize (webhook-core parsers) -> applySubscriptionSnapshot
 *     -> upsertSubscription (ordering guard decideSubscriptionTransition,
 *        terminal rows never revived, conflict-live-subscription refusal,
 *        idempotent on (provider, provider_subscription_id))
 *     -> entitlements derive from the row (effective-entitlements) — never here.
 *
 * Nothing in this module talks to the provider or creates/changes/cancels a
 * payment. It never throws: the store returns a StoreResult.
 */

export type ApplyResult = StoreResult;

/** Evidence of WHICH observation produced the snapshot (ordering key + audit id). */
export interface SnapshotEvidence {
  /** Webhook event id, or `reconcile:<source>` for a recovery observation. */
  readonly id: string;
  /** Stripe seconds the observation is stamped with (ordering guard input). */
  readonly created: number | null;
}

/**
 * Apply a normalized subscription snapshot.
 * `deleted` is the webhook's `customer.subscription.deleted` rule: the object
 * still carries its last live status, but the event means the subscription is
 * cancelled.
 */
export async function applySubscriptionSnapshot(
  snapshot: SubscriptionUpsert,
  opts: { readonly deleted?: boolean } = {},
): Promise<ApplyResult> {
  return upsertSubscription(opts.deleted ? { ...snapshot, status: "cancelled" } : snapshot);
}

/**
 * Normalize + apply a raw Stripe subscription object (webhook event.data.object
 * or a recovery retrieval). Returns null when the object is not a subscription
 * (nothing to apply) — callers treat that as "ok, nothing to do".
 */
export async function applyRawSubscriptionObject(
  obj: Record<string, unknown> | null | undefined,
  input: { readonly testMode: boolean; readonly evidence: SnapshotEvidence; readonly deleted?: boolean },
): Promise<ApplyResult | null> {
  const sub = parseSubscriptionObject(obj, input.testMode, {
    id: input.evidence.id,
    created: input.evidence.created,
  });
  if (!sub) return null;
  return applySubscriptionSnapshot(sub, { deleted: input.deleted });
}

/**
 * checkout.session.completed is a LINK event: it knows ids, not state. On an
 * existing row it fills linkage and keeps the status a real subscription event
 * already set (never active -> incomplete). Returns null when the session
 * carries no subscription.
 */
/**
 * Organization pilot pass (pilot-pass-core): a completed, PAID one-time
 * session becomes the organization's ACTIVE plan row for the fixed period —
 * the entitlement read picks it up on the next request, no further event
 * needed. Null when the session is not a paid pilot pass.
 */
export async function applyPilotPass(
  session: Record<string, unknown> | null | undefined,
  input: { readonly testMode: boolean; readonly evidence: SnapshotEvidence },
): Promise<ApplyResult | null> {
  const grant = parsePilotPassGrant(session, input.evidence.created);
  if (!grant) return null;
  return upsertSubscription({
    providerSubscriptionId: grant.providerSubscriptionId,
    providerCustomerId: grant.providerCustomerId,
    ownerId: grant.ownerId,
    planKey: grant.planKey,
    organizationId: grant.organizationId,
    status: "active",
    currentPeriodStart: grant.periodStart,
    currentPeriodEnd: grant.periodEnd,
    // Nothing renews a pass: the account section reads "active until …".
    cancelAtPeriodEnd: true,
    testMode: input.testMode,
    eventId: input.evidence.id,
    eventCreated: input.evidence.created,
    unitAmountCents: grant.amountTotal,
    currency: grant.currency,
    // parsePilotPassGrant returns a grant only for payment_status "paid".
    lastPaymentStatus: "succeeded",
  });
}

/**
 * OI-197 step 9 — a completed, PAID one-time session of a PERSON add-on
 * (purchase-kind-core.parseOneTimeAddOnGrant) becomes the person's ACTIVE
 * ledger row `onetime_<session>`, kind one_time. Nothing renews it
 * (cancel_at_period_end = true, no period end: it lasts until a full refund
 * ends it). Null for every other session — every organization plan session is
 * a subscription session and never matches.
 */
export async function applyOneTimeAddOn(
  session: Record<string, unknown> | null | undefined,
  input: {
    readonly testMode: boolean;
    readonly evidence: SnapshotEvidence;
    /**
     * Review of #4053 (async payments): "incomplete" = completed but not paid
     * yet (pending, no entitlement); "expired" = the async payment failed.
     * Default "active" = a paid session.
     */
    readonly phase?: OneTimeAddOnPhase;
  },
): Promise<ApplyResult | null> {
  const phase = input.phase ?? "active";
  const grant =
    phase === "active"
      ? parseOneTimeAddOnGrant(session, input.evidence.created)
      : parseOneTimeAddOnSession(session, input.evidence.created);
  if (!grant) return null;
  return upsertSubscription({
    providerSubscriptionId: grant.providerSubscriptionId,
    providerCustomerId: grant.providerCustomerId,
    ownerId: grant.ownerId,
    planKey: grant.planKey,
    organizationId: null,
    status: phase,
    currentPeriodStart: grant.periodStart,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: true,
    testMode: input.testMode,
    eventId: input.evidence.id,
    eventCreated: input.evidence.created,
    unitAmountCents: grant.amountTotal,
    currency: grant.currency,
    lastPaymentStatus: phase === "active" ? "succeeded" : phase === "incomplete" ? "pending" : "failed",
    kind: "one_time",
    providerCheckoutSessionId: grant.providerCheckoutSessionId,
    providerPaymentIntentId: grant.providerPaymentIntentId,
  });
}

export async function applyCheckoutLink(
  session: Record<string, unknown> | null | undefined,
  input: { readonly testMode: boolean; readonly evidence: SnapshotEvidence },
): Promise<{ result: ApplyResult; providerSubscriptionId: string; review?: string } | null> {
  const link = parseCheckoutSessionObject(session, input.testMode);
  if (!link) return null;
  const result = await upsertSubscription({
    providerSubscriptionId: link.providerSubscriptionId,
    providerCustomerId: link.providerCustomerId,
    ownerId: link.ownerId,
    planKey: link.planKey,
    organizationId: link.organizationId,
    status: "incomplete",
    currentPeriodStart: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    testMode: link.testMode,
    transitionKind: "link",
    eventId: input.evidence.id,
    eventCreated: input.evidence.created,
  });
  // S1 (review of #4056): a SECOND paid organization plan for the same
  // organization still linked (two sessions opened before admission could
  // see each other). The link stays recorded — the payment is real — and the
  // entitlement remains ONE plan (the newest row); the event is marked for an
  // operator refund/review decision instead of passing silently.
  if (result === "ok" && link.organizationId && isPaidOrganizationPlanKey(link.planKey)) {
    let other: Awaited<ReturnType<typeof findOtherLivePaidOrganizationSubscription>>;
    try {
      other = await findOtherLivePaidOrganizationSubscription({
        organizationId: link.organizationId,
        providerSubscriptionId: link.providerSubscriptionId,
        planKeys: PAID_ORGANIZATION_PLAN_KEYS,
        testMode: link.testMode,
      });
    } catch {
      other = { kind: "error" };
    }
    // The link itself succeeded; an unreadable check is logged, never fatal.
    if (other.kind === "error") {
      console.warn("[billing/webhook] second paid organization subscription check unavailable", {
        eventId: input.evidence.id,
      });
    }
    if (other.kind === "found") {
      return {
        result,
        providerSubscriptionId: link.providerSubscriptionId,
        review: `review:second_paid_organization_subscription:${other.providerSubscriptionId}:${other.planKey}`,
      };
    }
  }
  return { result, providerSubscriptionId: link.providerSubscriptionId };
}
