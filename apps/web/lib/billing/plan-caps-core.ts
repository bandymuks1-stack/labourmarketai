/**
 * PLAN CAPS ON USERS, PEOPLE AND PROJECTS — the PURE decision (FN-7.15).
 *
 * The figures live in lib/commercial/plan-caps-ladder.ts (paid-tiers proposal
 * §1/§2/§4.2 build item 1). This file decides, for ONE organization and ONE
 * addition, whether the plan leaves room. No IO: the server gate
 * (lib/billing/plan-caps-gate.ts) resolves the entitlement context and counts,
 * then asks here.
 *
 * The same rules the open-needs gate follows (lib/billing/open-needs-gate.ts):
 *   - billing not enforced → allowed (the pilot is never retroactively locked);
 *   - a plan with NO numeric ceiling (FREE: `true`) → allowed, nothing counted,
 *     an unreadable count cannot block an unlimited plan;
 *   - a numeric ceiling with an UNREADABLE count → refused (fail closed: a
 *     limit that cannot be checked is not a limit);
 *   - the plan resolves from the organization's subscription, server-side; a
 *     permanent VIP organization is held to the TOP of the ladder.
 *
 * OVER A CAP AFTER A DOWNGRADE: nothing is ever deleted or hidden here. The
 * gate answers only "may ONE MORE be added?" — an organization already above
 * its plan's figure keeps everyone and everything it has, and only NEW
 * additions are refused until it is back under the figure or on a larger plan.
 */

import {
  HIGHEST_PLAN_CAP_TIER,
  PLAN_CAP_TIERS,
  PLAN_CAP_TIER_ORDER,
  nextPlanCapTier,
  type PlanCapKey,
  type PlanCapTier,
} from "@/lib/commercial/plan-caps-ladder";
import { entitlementAllows, type EntitlementContext } from "@/lib/billing/entitlements-v1";
import { limitFor } from "@/lib/billing/entitlements";
import { getPlan } from "@/lib/billing/plans";

export type { PlanCapKey, PlanCapTier } from "@/lib/commercial/plan-caps-ladder";

/**
 * Relationships that are PAST by their own meaning. Recording such a person
 * records professional history, which no organization plan may limit (owner
 * rule 2026-12-09): they are neither refused by the people cap nor counted.
 */
export const HISTORICAL_PEOPLE_RELATIONSHIPS = ["former_employee", "graduate"] as const;

export function isHistoricalPeopleRelationship(kind: string | null | undefined): boolean {
  return (HISTORICAL_PEOPLE_RELATIONSHIPS as readonly string[]).includes(kind ?? "");
}

export type PlanCapNext = PlanCapTier | "enterprise";

export type PlanCapGate =
  | {
      readonly allowed: true;
      readonly enforced: boolean;
      readonly cap: PlanCapKey;
      readonly limit: number | null;
      readonly used: number;
    }
  | {
      readonly allowed: false;
      readonly reason: "over_plan_cap";
      readonly cap: PlanCapKey;
      readonly limit: number;
      readonly used: number;
      /** The plan above the refusing one — what the refusal links to. */
      readonly next: PlanCapNext;
      readonly planKey: string;
    };

export interface PlanCapLimit {
  /** null = no numeric ceiling on this plan (nothing to count). */
  readonly limit: number | null;
  /** The ladder tier the ceiling belongs to; null when none matches. */
  readonly tier: PlanCapTier | null;
  /** The plan includes the capability at all (`entitlementAllows`). */
  readonly included: boolean;
}

function tierForLimit(cap: PlanCapKey, limit: number | null): PlanCapTier | null {
  if (limit === null) return null;
  return PLAN_CAP_TIER_ORDER.find((t) => PLAN_CAP_TIERS[t][cap] === limit) ?? null;
}

/**
 * The ceiling that applies to `cap` under an entitlement context.
 *   - VIP organization → the top of the ladder (the highest plan);
 *   - platform admin shortcut (not acting for an organization) → none;
 *   - otherwise the effective plan's numeric entitlement, or none.
 */
export function planCapLimit(ctx: EntitlementContext, cap: PlanCapKey): PlanCapLimit {
  if (ctx.source === "vip") {
    return { limit: PLAN_CAP_TIERS[HIGHEST_PLAN_CAP_TIER][cap], tier: HIGHEST_PLAN_CAP_TIER, included: true };
  }
  if (ctx.source === "admin") return { limit: null, tier: null, included: true };
  const plan = getPlan(ctx.effectivePlanKey);
  // The plan boundary itself — the SAME predicate `hasFeature` applies.
  const included = entitlementAllows(ctx, cap);
  const limit = plan ? limitFor(plan, cap) : null;
  return { limit, tier: tierForLimit(cap, limit), included };
}

export function decidePlanCap(input: {
  readonly enforced: boolean;
  readonly planKey: string;
  readonly cap: PlanCapKey;
  readonly limit: number | null;
  readonly tier: PlanCapTier | null;
  /** Current count; null = unreadable. */
  readonly used: number | null;
  /** How many this action adds (1 for one invite/person/project, n for an import). */
  readonly adding?: number;
  /** The plan includes the capability at all. Defaults to true. */
  readonly included?: boolean;
}): PlanCapGate {
  const { cap } = input;
  if (!input.enforced) return { allowed: true, enforced: false, cap, limit: input.limit, used: input.used ?? 0 };
  const next = nextPlanCapTier(input.tier);
  if (input.included === false) {
    return { allowed: false, reason: "over_plan_cap", cap, limit: input.limit ?? 0, used: input.used ?? 0, next, planKey: input.planKey };
  }
  if (input.limit === null) return { allowed: true, enforced: true, cap, limit: null, used: input.used ?? 0 };
  if (input.used === null) {
    return { allowed: false, reason: "over_plan_cap", cap, limit: input.limit, used: 0, next, planKey: input.planKey };
  }
  const adding = Math.max(1, Math.floor(input.adding ?? 1));
  if (input.used + adding > input.limit) {
    return { allowed: false, reason: "over_plan_cap", cap, limit: input.limit, used: input.used, next, planKey: input.planKey };
  }
  return { allowed: true, enforced: true, cap, limit: input.limit, used: input.used };
}

/** The refusal in the shape every server action returns it. */
export type PlanCapRefusal = {
  readonly code: "over_plan_cap";
  readonly cap: PlanCapKey;
  readonly limit: number;
  readonly used: number;
  readonly next: PlanCapNext;
};

export function planCapRefusal(gate: Extract<PlanCapGate, { allowed: false }>): PlanCapRefusal {
  return { code: "over_plan_cap", cap: gate.cap, limit: gate.limit, used: gate.used, next: gate.next };
}

const NOUN: Record<PlanCapKey, string> = {
  organization_users: "users",
  organization_people: "people",
  organization_projects: "open projects",
};

/**
 * The English sentence for transports that carry no locale UI (the MCP door).
 * The web forms render the translated `planCaps.*` copy instead.
 */
export function planCapMessage(r: Pick<PlanCapRefusal, "cap" | "limit" | "used">): string {
  return (
    `This organization's plan allows ${r.limit} ${NOUN[r.cap]}, and it has ${r.used}. ` +
    "Nothing was added or charged, and nothing already here was removed. " +
    "To add more, move to a larger plan on the organization's plan page."
  );
}
