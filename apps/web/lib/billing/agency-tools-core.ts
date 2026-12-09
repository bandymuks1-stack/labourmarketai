/**
 * AGENCY TOOLS — the PURE decision (OI-191, re-cut by coordinator decision S1
 * of 2026-12-09 after the independent review of #4056, finding B2).
 *
 * The owner's binding rule "FREE stays free, existing users get NO new limits"
 * decides the shape. Agency tools are on EVERY organization plan, limited by
 * the number of CLIENTS the agency adds:
 *   FREE      1 client        (`agency_multi_company: 1`)
 *   START     3 clients       (`agency_multi_company: 3`)
 *   BUSINESS  no client limit (`agency_multi_company: true`)
 *   PREMIUM   no client limit (`agency_multi_company: true`)
 * The figures live ONLY on the catalogue entries (lib/commercial/plan-catalogue.ts).
 *
 * GRANDFATHERING. Every organization created BEFORE the cutover
 * (`AGENCY_CLIENT_LIMIT_CUTOVER`, `organizations.created_at`) keeps the agency
 * tools it has today, unchanged and with no client limit, on every plan. An
 * organization whose creation time cannot be read is treated as existing
 * (fail open: the owner rule forbids a new limit on an existing user). So a
 * paid START organization is never reduced mid-period: an existing one is
 * grandfathered, a new one had the 3-client figure from the start.
 *
 * WHAT COUNTS AS A NEW CLIENT. Exactly two doors add a client: inviting a
 * client company (an open — pending or active — client connection) and adding
 * a record to the agency's own client list. Each door counts its own list
 * against the plan figure. Offering a worker for a client's need, drafting a
 * need for a client and linking a need to a client act on a client the agency
 * already has and are never limited. The CLIENT side (accept / decline a
 * connection, share a need, answer an offer) is never gated.
 *
 * The same rules the plan caps follow (lib/billing/plan-caps-core.ts):
 *   - billing not enforced → allowed (the pilot is never retroactively locked);
 *   - a permanent VIP organization holds the highest plan → allowed;
 *   - a platform admin acting outside an organization → allowed;
 *   - a numeric limit with an UNREADABLE count → refused (fail closed, the
 *     plan caps' rule; only organizations created after the cutover get here)
 *     with the retryable reason `agency_client_count_unavailable`, never as a
 *     plan refusal (the plan is not the problem; trying again is the way out).
 *
 * EXISTING AGENCY WORK: nothing is deleted, hidden or revoked. Connections,
 * offers, client records and placements already made stay; the agency can
 * still withdraw an offer, revoke a connection, remove a client or clear a
 * link. Only a NEW client over the plan's figure is refused, with the reason
 * and a link to the plan.
 */

import type { EntitlementContext } from "@/lib/billing/entitlements-v1";
import { planIncludes } from "@/lib/billing/entitlements";
import { getPlan } from "@/lib/billing/plans";
import {
  PLAN_CAP_TIER_ORDER,
  PLAN_CAP_TIER_PLAN_KEYS,
  type PlanCapTier,
} from "@/lib/commercial/plan-caps-ladder";

/** The catalogue entitlement that IS the agency-tools boundary (its figure
 *  is the client limit; `true` = no client limit). */
export const AGENCY_TOOLS_FEATURE = "agency_multi_company" as const;

/**
 * Organizations created before this instant keep their agency tools with no
 * client limit (coordinator decision S1, 2026-12-09). Fixed, never moved.
 */
export const AGENCY_CLIENT_LIMIT_CUTOVER = "2026-12-10T00:00:00Z" as const;

/** The agency actions the gate sees (for logs, tests and copy). */
export type AgencyToolAction =
  | "invite_client"
  | "offer_candidate"
  | "draft_client_need"
  | "save_client"
  | "link_need_to_client";

/** The two doors that ADD a client, and the list each one counts. */
export type AgencyNewClientKind = "client_connection" | "client_record";

/**
 * The plan's client limit: a number, `null` = no limit, `0` = the plan has no
 * agency tools at all (a non-organization plan, an unknown key).
 */
export function agencyClientLimit(planKey: string | null | undefined): number | null {
  const plan = planKey ? getPlan(planKey) : undefined;
  const e = plan?.entitlements[AGENCY_TOOLS_FEATURE];
  if (e === true) return null;
  if (typeof e === "number" && Number.isFinite(e) && e > 0) return Math.floor(e);
  return 0;
}

/** Created before the cutover — or creation time unknown (fail open). */
export function isGrandfatheredOrganization(createdAt: string | null | undefined): boolean {
  if (!createdAt) return true;
  const t = Date.parse(createdAt);
  if (!Number.isFinite(t)) return true;
  return t < Date.parse(AGENCY_CLIENT_LIMIT_CUTOVER);
}

/** The lowest tier whose client limit is above `limit` (or has none). */
export function nextAgencyClientTier(limit: number): PlanCapTier | "enterprise" {
  for (const tier of PLAN_CAP_TIER_ORDER) {
    const tierLimit = agencyClientLimit(PLAN_CAP_TIER_PLAN_KEYS[tier]);
    if (tierLimit === null || tierLimit > limit) return tier;
  }
  return "enterprise";
}

/** The lowest paid tier whose plan includes agency tools at all. */
export function lowestAgencyToolsTier(): PlanCapTier | "enterprise" {
  for (const tier of PLAN_CAP_TIER_ORDER) {
    const plan = getPlan(PLAN_CAP_TIER_PLAN_KEYS[tier]);
    if (plan && planIncludes(plan, AGENCY_TOOLS_FEATURE)) return tier;
  }
  return "enterprise";
}

export type AgencyToolsGate =
  | { readonly allowed: true; readonly enforced: boolean }
  | {
      readonly allowed: false;
      readonly reason: "agency_tools_not_in_plan" | "agency_client_limit_reached";
      /** The plan the refusal links to. */
      readonly next: PlanCapTier | "enterprise";
      readonly planKey: string;
      /** The plan's client limit (limit refusals only). */
      readonly limit?: number;
    }
  | {
      /** A NEW organization adds a client and its open clients could not be
       *  counted: refused, but not a plan refusal: nothing is wrong with the
       *  plan, the same action can simply be tried again. */
      readonly allowed: false;
      readonly reason: "agency_client_count_unavailable";
      readonly retryable: true;
    };

export type AgencyToolsFacts = {
  /** The organization was created before the cutover (or that is unknown). */
  readonly grandfathered?: boolean;
  /** Set only on a door that ADDS a client: the open clients on that door's
   *  list now; null = the count could not be read. */
  readonly newClient?: { readonly used: number | null };
};

export function decideAgencyTools(
  ctx: Pick<EntitlementContext, "enforced" | "source" | "effectivePlanKey">,
  /** `entitlementAllows(ctx, "agency_multi_company")`, read by the caller. */
  allowedByPlan: boolean,
  facts: AgencyToolsFacts = {},
): AgencyToolsGate {
  if (!ctx.enforced) return { allowed: true, enforced: false };
  if (ctx.source === "vip" || ctx.source === "admin") return { allowed: true, enforced: true };
  // Existing organizations keep what they have today (owner rule).
  if (facts.grandfathered) return { allowed: true, enforced: true };
  if (!allowedByPlan) {
    return {
      allowed: false,
      reason: "agency_tools_not_in_plan",
      next: lowestAgencyToolsTier(),
      planKey: ctx.effectivePlanKey,
    };
  }
  if (!facts.newClient) return { allowed: true, enforced: true };
  const limit = agencyClientLimit(ctx.effectivePlanKey);
  if (limit === null) return { allowed: true, enforced: true };
  const used = facts.newClient.used;
  // Unreadable count (fail closed for a NEW organization), said as what it is.
  if (used === null) return { allowed: false, reason: "agency_client_count_unavailable", retryable: true };
  if (used < limit) return { allowed: true, enforced: true };
  return {
    allowed: false,
    reason: "agency_client_limit_reached",
    next: nextAgencyClientTier(limit),
    planKey: ctx.effectivePlanKey,
    limit,
  };
}

/**
 * The English sentence for transports that carry no locale UI (the MCP door).
 * The web forms render the translated `agencyTools.refused` copy instead.
 */
export const AGENCY_TOOLS_MESSAGE =
  "Your plan's agency tools cover a set number of clients (Free: 1 client, START: 3 clients, BUSINESS and above: no limit), and that number is reached. " +
  "Nothing was sent or added, and nothing already here was removed: existing connections, offers and clients stay. " +
  "To add more clients, choose a larger plan on the organization's plan page.";
