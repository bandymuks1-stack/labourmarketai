/**
 * PLAN CAPS ON USERS, PEOPLE AND PROJECTS — the figures (FN-7.15).
 *
 * Source: docs/commercial/paid-tiers-proposal-2026-11-23.md (approved, merged
 * in #3752), §1 table rows "Users in the organization", "People managed" and
 * "Projects", repeated on the §2 plan cards and in §4.2 build item 1:
 *
 *                FREE              START   BUSINESS   PREMIUM   ENTERPRISE
 *   users        as today (none)   5       25         100       by contract
 *   people       as today (none)   50      500        2,000     by contract
 *   projects     as today (none)   10      100        1,000     by contract
 *
 * FREE gets NO new limit (proposal §1: "an organization keeps what it can do
 * today"), so FREE carries the capability as `true` (included, unmetered) and
 * never a number. ENTERPRISE has no figure ("by contract") and is not here.
 *
 * Only START exists as a plan in the catalogue today (`company_pilot`). The
 * BUSINESS and PREMIUM rows are recorded here so that (a) a plan added later
 * takes its figures from ONE place and (b) a permanent VIP organization, which
 * holds "the highest organization plan that exists now or later" (owner
 * decision 2026-11-15), is held to the top of this ladder rather than to the
 * smaller START row while START is still the only sold plan.
 *
 * Pure data. No IO. No price: a cap is a count, never money.
 */

/** The three entitlement keys a cap applies to. */
export const PLAN_CAP_KEYS = [
  "organization_users",
  "organization_people",
  "organization_projects",
] as const;
export type PlanCapKey = (typeof PLAN_CAP_KEYS)[number];

/** The paid tiers, lowest first. */
export const PLAN_CAP_TIER_ORDER = ["start", "business", "premium"] as const;
export type PlanCapTier = (typeof PLAN_CAP_TIER_ORDER)[number];

export const PLAN_CAP_TIERS: Readonly<Record<PlanCapTier, Readonly<Record<PlanCapKey, number>>>> = {
  start: { organization_users: 5, organization_people: 50, organization_projects: 10 },
  business: { organization_users: 25, organization_people: 500, organization_projects: 100 },
  premium: { organization_users: 100, organization_people: 2000, organization_projects: 1000 },
};

/** Where the figures come from, for review and for the readiness ledger. */
export const PLAN_CAP_SOURCE =
  "docs/commercial/paid-tiers-proposal-2026-11-23.md §1 (users, people, projects rows), §2 cards, §4.2 build item 1";

/** The top of the ladder — what a VIP organization is held to. */
export const HIGHEST_PLAN_CAP_TIER: PlanCapTier = PLAN_CAP_TIER_ORDER[PLAN_CAP_TIER_ORDER.length - 1];

/** The tier above `tier`, or "enterprise" (by contract) above the top. */
export function nextPlanCapTier(tier: PlanCapTier | null): PlanCapTier | "enterprise" {
  if (tier === null) return PLAN_CAP_TIER_ORDER[0];
  const i = PLAN_CAP_TIER_ORDER.indexOf(tier);
  return i >= 0 && i < PLAN_CAP_TIER_ORDER.length - 1 ? PLAN_CAP_TIER_ORDER[i + 1] : "enterprise";
}
