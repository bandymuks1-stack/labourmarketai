/**
 * Paid organization plans: ORDERABILITY and PLAN CHANGE — PURE core (OI-189).
 * No IO, no env, no server-only. The server wrappers
 * (lib/billing/orderable-plans.ts, app/api/billing/change-plan) feed it.
 *
 * ORDERABLE (deny by default): a paid organization plan can be ordered, or
 * changed to, only when ALL of these hold:
 *   1. the catalogue marks it `sellable` (lib/billing/plans.ts isSellablePlan);
 *   2. its Stripe price slot is set in env (lib/billing/prices.ts);
 *   3. its `public.plans` row is active and priced (read through the
 *      anon-safe `public_plans_v1`, which returns active rows only).
 * A missing price slot, a missing / inactive / unpriced row or an unreadable
 * catalogue read is "not orderable". Nothing here infers a price.
 *
 * PLAN CHANGE between paid organization plans (START < BUSINESS < PREMIUM):
 *   - upgrade   → applied NOW on the existing Stripe subscription; proration
 *                 is Stripe's default (no `proration_behavior` is sent);
 *   - downgrade → takes effect at the END of the current period (a Stripe
 *                 subscription schedule); nothing changes before then.
 * A downgrade never deletes data: the caps (#4043, plan-caps-core) refuse only
 * NEW additions above the smaller plan's figure.
 */

import {
  PAID_ORGANIZATION_PLAN_KEYS,
  PRE_PAYMENT_PLANS,
  isSellablePlan,
} from "@/lib/billing/plans";
import { getCatalogueEntry } from "@/lib/commercial/plan-catalogue";
import type { BillingConfig } from "@/lib/billing/config-core";
import type { SubStatus } from "@/lib/billing/webhook-core";

/** The `public.plans` slug a paid organization plan renders as — read from
 *  the canonical catalogue entry, never restated here. */
export function paidOrganizationPlanDbSlug(planKey: string): string | null {
  if (!isPaidOrganizationPlanKey(planKey)) return null;
  return getCatalogueEntry(planKey)?.commercial.dbSlug ?? null;
}

/** One active `public.plans` row as `public_plans_v1` returns it. */
export interface ActivePlanRow {
  readonly slug: string;
  readonly price_eur_monthly: number | null;
}

/** Rank of a paid organization plan on the ladder (0 = START); -1 = not one. */
export function paidOrganizationPlanRank(planKey: string | null | undefined): number {
  if (!planKey) return -1;
  return (PAID_ORGANIZATION_PLAN_KEYS as readonly string[]).indexOf(planKey);
}

export function isPaidOrganizationPlanKey(planKey: string | null | undefined): boolean {
  return paidOrganizationPlanRank(planKey) >= 0;
}

/**
 * Whether the plan's `public.plans` row is active and priced. `rows` is the
 * active-row read (`null` = unreadable → not active, fail closed).
 */
export function planRowActive(planKey: string, rows: readonly ActivePlanRow[] | null): boolean {
  const dbSlug = paidOrganizationPlanDbSlug(planKey);
  if (!dbSlug || !rows) return false;
  const row = rows.find((r) => r.slug === dbSlug);
  return Boolean(row && typeof row.price_eur_monthly === "number" && row.price_eur_monthly > 0);
}

/** Deny-by-default orderability of ONE paid organization plan. */
export function isPlanOrderable(input: {
  planKey: string;
  priceConfigured: boolean;
  rowActive: boolean;
}): boolean {
  if (!isPaidOrganizationPlanKey(input.planKey)) return false;
  const plan = PRE_PAYMENT_PLANS.find((p) => p.slug === input.planKey);
  if (!plan || !isSellablePlan(plan)) return false;
  return input.priceConfigured === true && input.rowActive === true;
}

/** keep = the CURRENT plan chosen again: undo a scheduled downgrade (terms v4 M15). */
export type PlanChangeDirection = "upgrade" | "downgrade" | "keep";

export type PlanChangeRejectReason =
  | "payments_disabled"
  | "live_blocked"
  | "not_authenticated"
  | "organization_required"
  | "not_organization_member"
  | "not_a_paid_organization_plan"
  | "plan_not_orderable"
  | "no_active_subscription"
  | "same_plan";

export type PlanChangeGate =
  | { ok: true; direction: PlanChangeDirection; fromPlanKey: string; toPlanKey: string }
  | { ok: false; status: number; reason: PlanChangeRejectReason };

/**
 * The server-side verdict for "move this organization's paid subscription to
 * `targetPlanKey`". Every input is resolved by the route, never trusted from
 * the client (the client sends ONLY the target plan key).
 */
export function evaluatePlanChangeRequest(input: {
  config: Pick<BillingConfig, "state">;
  authenticated: boolean;
  orgBinding: "verified" | "missing" | "not_member";
  targetPlanKey: string;
  targetOrderable: boolean;
  /** The organization's current paid subscription in THIS mode, if any. */
  current: { planKey: string; status: SubStatus; providerSubscriptionId: string | null } | null;
}): PlanChangeGate {
  if (input.config.state === "stripe_live_blocked") return { ok: false, status: 403, reason: "live_blocked" };
  if (input.config.state !== "stripe_test" && input.config.state !== "stripe_live") {
    return { ok: false, status: 400, reason: "payments_disabled" };
  }
  if (!input.authenticated) return { ok: false, status: 401, reason: "not_authenticated" };
  if (input.orgBinding === "not_member") return { ok: false, status: 403, reason: "not_organization_member" };
  if (input.orgBinding !== "verified") return { ok: false, status: 400, reason: "organization_required" };

  const to = paidOrganizationPlanRank(input.targetPlanKey);
  if (to < 0) return { ok: false, status: 400, reason: "not_a_paid_organization_plan" };
  if (!input.targetOrderable) return { ok: false, status: 400, reason: "plan_not_orderable" };

  const cur = input.current;
  // Only a REAL provider subscription that bills now can be changed: a manual
  // admin grant or a pilot pass has no Stripe subscription to update.
  const changeable =
    cur !== null &&
    (cur.status === "active" || cur.status === "trialing") &&
    typeof cur.providerSubscriptionId === "string" &&
    cur.providerSubscriptionId.startsWith("sub_");
  if (!changeable) return { ok: false, status: 409, reason: "no_active_subscription" };

  const from = paidOrganizationPlanRank(cur.planKey);
  if (from < 0) return { ok: false, status: 409, reason: "no_active_subscription" };
  // The current plan chosen again is not a change: it releases a pending
  // downgrade schedule, if one exists (the provider answers otherwise).
  return {
    ok: true,
    direction: to === from ? "keep" : to > from ? "upgrade" : "downgrade",
    fromPlanKey: cur.planKey,
    toPlanKey: input.targetPlanKey,
  };
}

/**
 * Stripe idempotency key for one plan change. Bound to the subscription, both
 * plans and a 10-minute window: a double click or a retry replays the same
 * request, while a later, deliberate change back and forth gets its own key.
 */
export function planChangeIdempotencyKey(input: {
  providerSubscriptionId: string;
  fromPlanKey: string;
  toPlanKey: string;
  nowMs: number;
}): string {
  const window = Math.floor(input.nowMs / 600_000);
  return `lm_plan_change_${input.providerSubscriptionId}_${input.fromPlanKey}_${input.toPlanKey}_${window}`;
}
