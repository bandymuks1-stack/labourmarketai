/**
 * FILE STORAGE ALLOWANCE PER PLAN — the PURE decision (OI-191).
 *
 * Paid-tiers proposal §1 "File storage" row and §2 PREMIUM card ("150 GB of
 * files"); §4.2: PREMIUM goes on sale only once the storage allowance exists.
 *
 *                 FREE               START   BUSINESS   PREMIUM   ENTERPRISE
 *   storage       fair-use cap (*)   5 GB    50 GB      150 GB    by contract
 *
 * The figures live on the catalogue entries (`organization_storage_gb`,
 * lib/commercial/plan-catalogue.ts); 1 GB = 1,000,000,000 bytes.
 * (*) FREE carries no plan figure: the EXISTING per-organization fair-use cap
 * (ORG_STORAGE_CAP_BYTES, default 2 GiB, lib/storage/org-storage-quota.ts)
 * keeps applying exactly as before. The proposal's "1 GB for new
 * organizations" needs the owner's cut-off date and is not applied here.
 *
 * EXTENDS the existing quota, never a second one: the stored bytes are the
 * same count (`org_storage_used_bytes_v1`: organization document files and
 * journal photos); only the ceiling now comes from the plan. The ceiling is
 * applied to organization document uploads only: journal photos are counted
 * but never refused (OI-196, a person's own record is never plan-capped).
 *
 * Rules (the plan caps' rules, lib/billing/plan-caps-core.ts):
 *   - billing not enforced → the fair-use cap, as today (pilot unchanged),
 *     except a plan paid by invoice: its storage is part of what was bought, so
 *     the plan's figure applies (never less than the fair-use cap). An expired
 *     invoice plan never reaches this: effective-entitlements drops it;
 *   - a permanent VIP organization → the top of the ladder (PREMIUM);
 *   - a platform admin outside an organization → the fair-use cap;
 *   - a plan figure with an UNREADABLE count → refused (fail closed: a paid
 *     limit that cannot be checked is not a limit); without a plan figure the
 *     fair-use policy stays fail-open, as it was, and so does a plan paid by
 *     invoice while billing is not enforced.
 *
 * Over the allowance after a downgrade: nothing is deleted or hidden. Only a
 * NEW upload that would pass the allowance is refused.
 */

import type { EntitlementContext } from "@/lib/billing/entitlements-v1";
import { limitFor } from "@/lib/billing/entitlements";
import { getPlan } from "@/lib/billing/plans";
import {
  HIGHEST_PLAN_CAP_TIER,
  PLAN_CAP_TIER_ORDER,
  PLAN_CAP_TIER_PLAN_KEYS,
  nextPlanCapTier,
  type PlanCapTier,
} from "@/lib/commercial/plan-caps-ladder";

export const STORAGE_ALLOWANCE_FEATURE = "organization_storage_gb" as const;
export const BYTES_PER_GB = 1_000_000_000;

/** The plan's storage figure in GB, or null when the plan carries none. */
export function storageGbOfPlan(planKey: string): number | null {
  const plan = getPlan(planKey);
  return plan ? limitFor(plan, STORAGE_ALLOWANCE_FEATURE) : null;
}

/** The ladder, derived from the catalogue (START 5 / BUSINESS 50 / PREMIUM 150). */
export function storageGbOfTier(tier: PlanCapTier): number {
  const gb = storageGbOfPlan(PLAN_CAP_TIER_PLAN_KEYS[tier]);
  // A paid tier without a figure is a catalogue error, never "unlimited".
  if (gb === null) throw new Error(`storage-allowance: ${tier} has no numeric ${STORAGE_ALLOWANCE_FEATURE}`);
  return gb;
}

export interface StorageAllowance {
  /** The ceiling in bytes. */
  readonly capBytes: number;
  /** True when the ceiling is an ENFORCED plan figure: a count that cannot be read then refuses. */
  readonly fromPlan: boolean;
  /** The ladder tier the figure belongs to; null for the fair-use cap. */
  readonly tier: PlanCapTier | null;
}

export function storageAllowance(
  ctx: Pick<EntitlementContext, "enforced" | "source" | "effectivePlanKey" | "active">,
  fairUseCapBytes: number,
  /** `entitlementAllows(ctx, "organization_storage_gb")`, read by the caller. */
  includedByPlan: boolean,
): StorageAllowance {
  const fairUse: StorageAllowance = { capBytes: fairUseCapBytes, fromPlan: false, tier: null };
  const paidByInvoice = ctx.source === "manual_override" && ctx.active;
  if (!ctx.enforced && !paidByInvoice) return fairUse;
  if (ctx.source === "vip") {
    return { capBytes: storageGbOfTier(HIGHEST_PLAN_CAP_TIER) * BYTES_PER_GB, fromPlan: true, tier: HIGHEST_PLAN_CAP_TIER };
  }
  if (ctx.source === "admin" || !includedByPlan) return fairUse;
  const gb = storageGbOfPlan(ctx.effectivePlanKey);
  if (gb === null) return fairUse;
  if (!ctx.enforced && gb * BYTES_PER_GB <= fairUseCapBytes) return fairUse;
  const tier = PLAN_CAP_TIER_ORDER.find((t) => storageGbOfTier(t) === gb) ?? null;
  return { capBytes: gb * BYTES_PER_GB, fromPlan: ctx.enforced, tier };
}

export type StorageGate =
  | { readonly allowed: true; readonly capBytes: number; readonly usedBytes: number | null }
  | {
      readonly allowed: false;
      readonly reason: "storage_quota_exceeded";
      readonly capBytes: number;
      readonly usedBytes: number;
      /** The plan above (what the refusal links to). */
      readonly next: PlanCapTier | "enterprise";
    };

export function decideStorage(input: {
  readonly allowance: StorageAllowance;
  /** Stored bytes now; null = unreadable. */
  readonly usedBytes: number | null;
  readonly incomingBytes: number;
}): StorageGate {
  const { allowance } = input;
  const next = nextPlanCapTier(allowance.tier);
  if (input.usedBytes === null) {
    // Plan figure: fail closed. Fair-use cap: fail open, as it always was.
    return allowance.fromPlan
      ? { allowed: false, reason: "storage_quota_exceeded", capBytes: allowance.capBytes, usedBytes: 0, next }
      : { allowed: true, capBytes: allowance.capBytes, usedBytes: null };
  }
  const incoming = Math.max(0, Math.floor(input.incomingBytes));
  if (input.usedBytes + incoming > allowance.capBytes) {
    return { allowed: false, reason: "storage_quota_exceeded", capBytes: allowance.capBytes, usedBytes: input.usedBytes, next };
  }
  return { allowed: true, capBytes: allowance.capBytes, usedBytes: input.usedBytes };
}
