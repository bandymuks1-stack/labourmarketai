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
import { subscriptionStatusEntitles } from "@/lib/billing/entitlements-v1";
import { effectivePilotPassStatus, isPilotPassSubscriptionId } from "@/lib/billing/pilot-pass-core";
import { isPersonAddOnKey } from "@/lib/billing/person-addons-core";
import type { SubStatus } from "@/lib/billing/webhook-core";

/** The `public.plans` slug a paid organization plan renders as — read from
 *  the canonical catalogue entry, never restated here. */
export function paidOrganizationPlanDbSlug(planKey: string): string | null {
  if (!isPaidOrganizationPlanKey(planKey)) return null;
  return getCatalogueEntry(planKey)?.commercial.dbSlug ?? null;
}

export type OrganizationPlanRow = {
  plan_key: string | null;
  status: SubStatus;
  provider_subscription_id: string | null;
  current_period_end?: string | null;
};

export const BILLING_OBLIGATION_STATES: readonly SubStatus[] = ["active", "trialing", "past_due", "incomplete", "unpaid"];

export function isOrganizationBillingObligation(row: OrganizationPlanRow): boolean {
  return row.provider_subscription_id?.startsWith("sub_") === true &&
    isPaidOrganizationPlanKey(row.plan_key) && BILLING_OBLIGATION_STATES.includes(row.status);
}

/** Rows are newest first, from the same authorized organization and Stripe mode. */
export function displayedOrganizationPlan<T extends OrganizationPlanRow>(rows: readonly T[], now: Date): T | undefined {
  const providerRows = rows.filter((row) =>
    !isPersonAddOnKey(row.plan_key) && !row.provider_subscription_id?.startsWith("manual_"),
  );
  const latest = providerRows[0];
  if (!latest || subscriptionStatusEntitles(effectivePilotPassStatus(latest, now))) return latest;
  // A later cancellation can update history after the current purchase. Restore
  // only an actual recurring subscription or a paid and unexpired legacy pass.
  return providerRows.find((row) =>
    (row.provider_subscription_id?.startsWith("sub_") || isPilotPassSubscriptionId(row.provider_subscription_id)) &&
    isPaidOrganizationPlanKey(row.plan_key) && subscriptionStatusEntitles(effectivePilotPassStatus(row, now)),
  ) ?? latest;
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
  | "same_plan"
  /** N3: an open (or lost, unpaid) dispute holds the organization's paid plan. */
  | "dispute_hold";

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
  /** N3: a dispute hold is active on the organization (open or lost unpaid). */
  disputeHold?: boolean;
}): PlanChangeGate {
  if (input.config.state === "stripe_live_blocked") return { ok: false, status: 403, reason: "live_blocked" };
  if (input.config.state !== "stripe_test" && input.config.state !== "stripe_live") {
    return { ok: false, status: 400, reason: "payments_disabled" };
  }
  if (!input.authenticated) return { ok: false, status: 401, reason: "not_authenticated" };
  if (input.orgBinding === "not_member") return { ok: false, status: 403, reason: "not_organization_member" };
  if (input.orgBinding !== "verified") return { ok: false, status: 400, reason: "organization_required" };
  // N3 (review of #4056): no plan change while a dispute holds the paid plan —
  // an upgrade would charge a proration for features that stay suspended.
  if (input.disputeHold) return { ok: false, status: 409, reason: "dispute_hold" };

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

// ─── S3 (review of #4056): a downgrade keeps the current phase's settings ───

type IdRef = string | { readonly id: string } | null | undefined;
const idOf = (v: IdRef): string | null => (typeof v === "string" ? v : v && typeof v.id === "string" ? v.id : null);

/** The fields of a retrieved schedule phase the downgrade must carry over. */
export interface CurrentSchedulePhase {
  readonly start_date: number;
  readonly end_date: number;
  readonly trial_end?: number | null;
  readonly automatic_tax?: {
    readonly enabled: boolean;
    readonly liability?: { readonly type: string; readonly account?: IdRef } | null;
  } | null;
  readonly default_tax_rates?: ReadonlyArray<IdRef> | null;
  readonly discounts?: ReadonlyArray<{ readonly coupon?: IdRef; readonly discount?: IdRef; readonly promotion_code?: IdRef }> | null;
  readonly billing_cycle_anchor?: "automatic" | "phase_start" | null;
}

export type DowngradePhaseCarryOver =
  | {
      readonly ok: true;
      /** Spread into the CURRENT phase sent back to Stripe. */
      readonly current: Record<string, unknown>;
      /** Spread into the NEXT (smaller plan) phase: tax settings and the
       *  discounts already applied — never a new coupon redemption. */
      readonly next: Record<string, unknown>;
    }
  | { readonly ok: false; readonly reason: "trial_carry_over_impossible" };

/**
 * Re-sending the current phase with only items / dates / metadata would end a
 * running trial now (and invoice), drop automatic tax (VAT) and drop a coupon.
 * Everything Stripe reported on the retrieved current phase goes back as it
 * was. A TRIALING subscription whose trial end cannot be established is
 * refused rather than guessed.
 */
export function downgradePhaseCarryOver(input: {
  readonly phase: CurrentSchedulePhase;
  readonly subscriptionStatus: string;
  /** The subscription's own trial_end (unix seconds), as a fallback. */
  readonly subscriptionTrialEnd: number | null;
  readonly nowSec: number;
}): DowngradePhaseCarryOver {
  const { phase } = input;
  const current: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};

  const trialEnd =
    typeof phase.trial_end === "number" ? phase.trial_end : input.subscriptionTrialEnd;
  if (input.subscriptionStatus === "trialing") {
    if (typeof trialEnd !== "number" || trialEnd <= input.nowSec) {
      return { ok: false, reason: "trial_carry_over_impossible" };
    }
    current.trial_end = trialEnd;
  } else if (typeof trialEnd === "number" && trialEnd > input.nowSec) {
    current.trial_end = trialEnd;
  }

  if (phase.automatic_tax) {
    const liability = phase.automatic_tax.liability;
    const tax: Record<string, unknown> = { enabled: phase.automatic_tax.enabled === true };
    if (liability && typeof liability.type === "string") {
      const account = idOf(liability.account);
      tax.liability = account ? { type: liability.type, account } : { type: liability.type };
    }
    current.automatic_tax = tax;
    next.automatic_tax = tax;
  }

  const rates = (phase.default_tax_rates ?? []).map(idOf).filter((v): v is string => v !== null);
  if (rates.length > 0) {
    current.default_tax_rates = rates;
    next.default_tax_rates = rates;
  }

  const discounts: Array<Record<string, string>> = [];
  const applied: Array<Record<string, string>> = [];
  for (const d of phase.discounts ?? []) {
    const discount = idOf(d.discount);
    const coupon = idOf(d.coupon);
    const promo = idOf(d.promotion_code);
    if (discount) {
      discounts.push({ discount });
      applied.push({ discount });
    } else if (coupon) discounts.push({ coupon });
    else if (promo) discounts.push({ promotion_code: promo });
  }
  if (discounts.length > 0) current.discounts = discounts;
  if (applied.length > 0) next.discounts = applied;

  if (phase.billing_cycle_anchor) current.billing_cycle_anchor = phase.billing_cycle_anchor;

  return { ok: true, current, next };
}
