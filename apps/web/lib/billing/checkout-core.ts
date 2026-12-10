/**
 * Test-checkout request gate — PURE core (Stripe sprint PR3). No IO. The route
 * (app/api/billing/test-checkout) wires auth + the provider around this. Every
 * rejection is honest and specific; checkout is possible ONLY in a valid Stripe
 * test config, for a known PAID plan, by an eligible user, with a configured
 * test price.
 */

import { PRE_PAYMENT_PLANS, isSellablePlan, type PlanAudience } from "@/lib/billing/plans";
import type { BillingConfig } from "@/lib/billing/config-core";
import type { PersonAddOnProduct } from "@/lib/commercial/plan-catalogue";

export type CheckoutRejectReason =
  | "payments_disabled"
  | "live_blocked"
  | "unknown_plan"
  | "not_a_paid_plan"
  | "plan_deferred"
  | "not_eligible"
  | "price_not_configured"
  /** The plan's `public.plans` row is not active / priced (OI-189, deny by default). */
  | "plan_not_active"
  /** The organization already pays for another paid organization plan: the
   *  plan-change path (/api/billing/change-plan) moves it, never a 2nd checkout. */
  | "plan_change_required"
  /** S1: a checkout for ANOTHER paid organization plan of the same
   *  organization is still open; finishing both would bill twice. */
  | "checkout_open_for_other_plan"
  | "not_authenticated"
  | "organization_required"
  | "not_organization_member";

/**
 * Server-side verdict of resolving the organization for a company/agency plan:
 *   - "not_required"  — a personal plan (worker audience); no org involved;
 *   - "verified"      — the caller is owner/manager of the resolved org;
 *   - "missing"       — an org is required but none could be resolved
 *                       (none supplied and no single owned org to default to);
 *   - "not_member"    — an org was supplied but the caller has no active
 *                       owner/manager membership in it.
 */
export type OrgBindingResult =
  | "not_required"
  | "verified"
  | "missing"
  | "not_member";

/** Audiences whose paid plan MUST be bound to a canonical organization. */
export function planRequiresOrganization(audience: PlanAudience): boolean {
  return audience === "company" || audience === "agency";
}

export type CheckoutGateResult =
  | { ok: true; planKey: string; audience: PlanAudience }
  | { ok: false; status: number; reason: CheckoutRejectReason };

/** The plans a user can start a TEST checkout for (the paid pilot tiers). */
export function isPaidPlanKey(planKey: string): boolean {
  const p = PRE_PAYMENT_PLANS.find((x) => x.slug === planKey);
  return Boolean(p && isSellablePlan(p));
}

export function evaluateCheckoutRequest(input: {
  config: Pick<BillingConfig, "state" | "reason">;
  authenticated: boolean;
  planKey: string;
  userRoles: readonly string[];
  isAdmin: boolean;
  priceConfigured: boolean;
  /**
   * Org binding verdict for company/agency plans (server-resolved, never
   * trusted from the client). Personal plans pass "not_required". Callers
   * that predate org binding may omit it ONLY for worker-audience plans.
   */
  orgBinding?: OrgBindingResult;
  /**
   * The plan's `public.plans` row is active and priced (OI-189). The route
   * always resolves it (an unreadable read is `false`); `false` refuses.
   */
  planRowActive?: boolean;
}): CheckoutGateResult {
  // Billing must be in an active Stripe state (test, or owner-armed live).
  if (input.config.state === "stripe_live_blocked") {
    return { ok: false, status: 403, reason: "live_blocked" };
  }
  if (input.config.state !== "stripe_test" && input.config.state !== "stripe_live") {
    return { ok: false, status: 400, reason: "payments_disabled" };
  }
  if (!input.authenticated) {
    return { ok: false, status: 401, reason: "not_authenticated" };
  }

  const plan = PRE_PAYMENT_PLANS.find((p) => p.slug === input.planKey);
  if (!plan) return { ok: false, status: 400, reason: "unknown_plan" };
  if (plan.accessState !== "payment_not_enabled") {
    return { ok: false, status: 400, reason: "not_a_paid_plan" };
  }
  // Owner launch pricing 2026-09-05: only the sellable launch plan reaches
  // checkout; deferred plans (ai_plus / vip_media successors, agency tiers)
  // are refused here even if a price id were configured for them.
  if (!isSellablePlan(plan)) {
    return { ok: false, status: 400, reason: "plan_deferred" };
  }

  // Eligibility: the plan's audience role, or an admin (for internal testing) -
  // or, for an ORGANIZATION plan, the verified manage-billing authority over
  // the organization itself. The organization's capability and the caller's
  // proven owner/admin membership are the canonical authority; the legacy
  // `profile_roles` row is a derived label that an invited owner/admin, or a
  // legacy-`agency`-only profile, may not carry. Requiring it refused those
  // callers with `not_eligible` although they hold the authority. Anyone
  // without verified authority is still refused (below and here, fail closed).
  const orgAuthorityVerified =
    planRequiresOrganization(plan.audience) && input.orgBinding === "verified";
  const eligible =
    input.isAdmin || input.userRoles.includes(plan.audience) || orgAuthorityVerified;
  if (!eligible) return { ok: false, status: 403, reason: "not_eligible" };

  // Company/agency plans are bound to a canonical organization with a
  // verified active owner/manager membership — fail closed on anything else.
  if (planRequiresOrganization(plan.audience)) {
    const binding = input.orgBinding ?? "missing";
    if (binding === "not_member") {
      return { ok: false, status: 403, reason: "not_organization_member" };
    }
    if (binding !== "verified") {
      return { ok: false, status: 400, reason: "organization_required" };
    }
  }

  if (!input.priceConfigured) {
    return { ok: false, status: 400, reason: "price_not_configured" };
  }
  // A plan is orderable only with its price slot set AND its plan row active.
  if (input.planRowActive === false) {
    return { ok: false, status: 400, reason: "plan_not_active" };
  }

  return { ok: true, planKey: plan.slug, audience: plan.audience };
}

// ── Person add-on checkout (OI-197, owner directive 2026-12-09) ──────────────
// A person buys an add-on for THEMSELF: the billing subject is their identity
// (profiles.id), whatever workspace or role is active. Therefore:
//   - NO role row is required (no `userRoles` input exists here) — a person
//     holding only `company`, `customer` or no role at all is eligible;
//   - NO organization is involved, and no organization binding is consulted;
//   - it sits behind its own switch, `BILLING_PERSON_ENABLED` (default OFF),
//     independent of the organization pilot list: off → `person_billing_disabled`.
// The organization checkout above (`evaluateCheckoutRequest`) is unchanged.
// After this gate the route decides the buyer type (a person add-on is a
// CONSUMER purchase) and the terms verdict refuses it with
// `consumer_checkout_not_offered` until the B2C terms exist.

export type PersonAddOnCheckoutRejectReason =
  | "person_billing_disabled"
  | "payments_disabled"
  | "live_blocked"
  | "not_authenticated"
  | "unknown_addon"
  | "addon_deferred"
  | "price_not_configured";

export type PersonAddOnCheckoutGateResult =
  | { ok: true; addOnKey: string; audience: "person" }
  | { ok: false; status: number; reason: PersonAddOnCheckoutRejectReason };

export function evaluatePersonAddOnCheckout(input: {
  /** The PERSON billing config (`getPersonBillingConfig`): the adapter behind the person switch. */
  config: Pick<BillingConfig, "state" | "reason">;
  authenticated: boolean;
  /** The catalogue entry for the requested slug (null = not a person add-on). */
  addOn: Pick<PersonAddOnProduct, "slug" | "launch"> | null;
  priceConfigured: boolean;
}): PersonAddOnCheckoutGateResult {
  // The person switch is checked FIRST, so while it is off every person
  // checkout gets the one clear code, whatever else is true.
  if (input.config.reason === "person_billing_disabled") {
    return { ok: false, status: 403, reason: "person_billing_disabled" };
  }
  if (input.config.state === "stripe_live_blocked") {
    return { ok: false, status: 403, reason: "live_blocked" };
  }
  if (input.config.state !== "stripe_test" && input.config.state !== "stripe_live") {
    return { ok: false, status: 400, reason: "payments_disabled" };
  }
  if (!input.authenticated) return { ok: false, status: 401, reason: "not_authenticated" };
  if (!input.addOn) return { ok: false, status: 400, reason: "unknown_addon" };
  if (input.addOn.launch !== "sellable") return { ok: false, status: 400, reason: "addon_deferred" };
  if (!input.priceConfigured) return { ok: false, status: 400, reason: "price_not_configured" };
  return { ok: true, addOnKey: input.addOn.slug, audience: "person" };
}
