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
 * ONE SOURCE OF TRUTH (OI-189): the figures are written ONCE, on the plan
 * entries of the canonical catalogue (./plan-catalogue.ts: START
 * `company_pilot`, BUSINESS `company_business`, PREMIUM `company_premium`).
 * This file only DERIVES the ladder from them, so a figure cannot be changed
 * in one place and left stale in the other. A permanent VIP organization,
 * which holds "the highest organization plan that exists now or later" (owner
 * decision 2026-11-15), is held to the top of this ladder.
 *
 * Pure data. No IO. No price: a cap is a count, never money.
 */

import {
  CATALOGUE_BUSINESS_KEY,
  CATALOGUE_ORGANIZATION_KEY,
  CATALOGUE_PREMIUM_KEY,
  PLAN_CATALOGUE,
} from "./plan-catalogue";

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

/** Which catalogue plan each ladder tier is. */
export const PLAN_CAP_TIER_PLAN_KEYS: Readonly<Record<PlanCapTier, string>> = {
  start: CATALOGUE_ORGANIZATION_KEY,
  business: CATALOGUE_BUSINESS_KEY,
  premium: CATALOGUE_PREMIUM_KEY,
};

function capsOf(tier: PlanCapTier): Readonly<Record<PlanCapKey, number>> {
  const planKey = PLAN_CAP_TIER_PLAN_KEYS[tier];
  const entry = PLAN_CATALOGUE.find((p) => p.slug === planKey);
  const out = {} as Record<PlanCapKey, number>;
  for (const cap of PLAN_CAP_KEYS) {
    const v = entry?.entitlements[cap];
    // A paid tier without a numeric figure is a catalogue error, never "unlimited".
    if (typeof v !== "number") throw new Error(`plan-caps-ladder: ${planKey} has no numeric ${cap}`);
    out[cap] = v;
  }
  return out;
}

/** Derived from the catalogue entries (the one home of the figures). */
export const PLAN_CAP_TIERS: Readonly<Record<PlanCapTier, Readonly<Record<PlanCapKey, number>>>> = {
  start: capsOf("start"),
  business: capsOf("business"),
  premium: capsOf("premium"),
};

/** Where the figures come from, for review and for the readiness ledger. */
export const PLAN_CAP_SOURCE =
  "docs/commercial/paid-tiers-proposal-2026-11-23.md §1 (users, people, projects rows), §2 cards, §4.2 build item 1; written on the plan entries of lib/commercial/plan-catalogue.ts";

/** The top of the ladder — what a VIP organization is held to. */
export const HIGHEST_PLAN_CAP_TIER: PlanCapTier = PLAN_CAP_TIER_ORDER[PLAN_CAP_TIER_ORDER.length - 1];

/** The tier above `tier`, or "enterprise" (by contract) above the top. */
export function nextPlanCapTier(tier: PlanCapTier | null): PlanCapTier | "enterprise" {
  if (tier === null) return PLAN_CAP_TIER_ORDER[0];
  const i = PLAN_CAP_TIER_ORDER.indexOf(tier);
  return i >= 0 && i < PLAN_CAP_TIER_ORDER.length - 1 ? PLAN_CAP_TIER_ORDER[i + 1] : "enterprise";
}
