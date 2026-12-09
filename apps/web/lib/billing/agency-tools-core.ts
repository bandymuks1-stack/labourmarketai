/**
 * AGENCY TOOLS ON BUSINESS AND ABOVE — the PURE decision (OI-191).
 *
 * Paid-tiers proposal §1 ("Agency tools (supply workers to clients, client
 * view)": FREE —, START —, BUSINESS ✓, PREMIUM ✓, ENTERPRISE ✓) and §4.2
 * ("BUSINESS can go on sale when … agency tools are restricted to
 * BUSINESS+"). The plan boundary is the existing catalogue entitlement
 * `agency_multi_company` (lib/commercial/plan-catalogue.ts): `false` on FREE
 * and START, `true` on BUSINESS and PREMIUM. No IO here: the server gate
 * (lib/billing/agency-tools-gate.ts) resolves the organization's entitlement
 * context and asks here.
 *
 * WHAT IT COVERS (the proposal's three words, nothing wider): the AGENCY side
 * of the bridge — inviting a client company (client view), offering a worker
 * for a client's shared need and drafting a need for a client (supplying
 * workers), and the agency's own client list (adding a client, linking a need
 * to a client). The CLIENT side (accept / decline a connection, share a need,
 * answer an offer) is never gated: a client company of any plan can work with
 * an agency.
 *
 * The same rules the plan caps follow (lib/billing/plan-caps-core.ts):
 *   - billing not enforced → allowed (the pilot is never retroactively locked);
 *   - a permanent VIP organization holds the highest plan → allowed;
 *   - a platform admin acting outside an organization → allowed;
 *   - otherwise the shared predicate `entitlementAllows` decides.
 *
 * EXISTING AGENCY WORK ON A LOWER PLAN: nothing is deleted, hidden or revoked.
 * Connections, offers, client records and placements already made stay; the
 * agency can still withdraw an offer, revoke a connection, remove a client or
 * clear a link. Only a NEW agency action is refused, with the reason and a
 * link to the plan.
 */

import type { EntitlementContext } from "@/lib/billing/entitlements-v1";
import { planIncludes } from "@/lib/billing/entitlements";
import { getPlan } from "@/lib/billing/plans";
import {
  PLAN_CAP_TIER_ORDER,
  PLAN_CAP_TIER_PLAN_KEYS,
  type PlanCapTier,
} from "@/lib/commercial/plan-caps-ladder";

/** The catalogue entitlement that IS the agency-tools boundary. */
export const AGENCY_TOOLS_FEATURE = "agency_multi_company" as const;

/** The agency actions the gate refuses (for logs, tests and copy). */
export type AgencyToolAction =
  | "invite_client"
  | "offer_candidate"
  | "draft_client_need"
  | "save_client"
  | "link_need_to_client";

/** The lowest paid tier whose plan includes agency tools (BUSINESS today). */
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
      readonly reason: "agency_tools_not_in_plan";
      /** The plan the refusal links to (BUSINESS). */
      readonly next: PlanCapTier | "enterprise";
      readonly planKey: string;
    };

export function decideAgencyTools(
  ctx: Pick<EntitlementContext, "enforced" | "source" | "effectivePlanKey">,
  /** `entitlementAllows(ctx, "agency_multi_company")`, read by the caller. */
  allowedByPlan: boolean,
): AgencyToolsGate {
  if (!ctx.enforced) return { allowed: true, enforced: false };
  if (ctx.source === "vip" || ctx.source === "admin") return { allowed: true, enforced: true };
  if (allowedByPlan) return { allowed: true, enforced: true };
  return {
    allowed: false,
    reason: "agency_tools_not_in_plan",
    next: lowestAgencyToolsTier(),
    planKey: ctx.effectivePlanKey,
  };
}

/**
 * The English sentence for transports that carry no locale UI (the MCP door).
 * The web forms render the translated `agencyTools.refused` copy instead.
 */
export const AGENCY_TOOLS_MESSAGE =
  "Agency tools (inviting client companies, offering workers to clients, the client list) are part of the BUSINESS plan and above. " +
  "Nothing was sent or added, and nothing already here was removed: existing connections, offers and clients stay. " +
  "To use agency tools, move to BUSINESS on the organization's plan page.";
