/**
 * PERSON ADD-ONS — PURE core (OI-197, owner directive 2026-12-09). No IO.
 *
 * The add-on LAYER of the effective entitlements. It sits next to the subject's
 * plan (`resolveEntitlements` in entitlements-v1.ts) as a SEPARATE axis:
 *
 *   effective entitlements = subject plan (organization plan, or the person's
 *                            free base)  +  the person's own add-ons
 *
 * Rules pinned here and by the tests:
 *   - IDENTITY, NOT ROLE OR WORKSPACE. The input is only the person's own
 *     ledger rows (`owner_id = profiles.id AND origin_organization_id IS NULL`)
 *     and the person switch. No role, no active workspace and no organization
 *     id is an input, so the same person resolves the same add-ons everywhere,
 *     and leaving an organization changes nothing.
 *   - STACK, NEVER EXTEND. An add-on grant lives in its own namespace
 *     (`person_addon.*`) and is answered only by `personHasAddOn`. It never
 *     feeds `entitlementAllows` / `hasFeature`, so it never extends an
 *     organization's plan, and an organization plan never grants an add-on.
 *   - NEVER RESTRICTS. Nothing here can take a base feature away; personal
 *     history, Living CV, journal, evidence and export never consult it
 *     (lib/guards/person-addons-never-gate-history.test.ts).
 *   - HONEST GRANTS ONLY. An add-on is granted only from an active / trialing
 *     (or past_due grace) row of a SELLABLE catalogue add-on, with the person
 *     switch on and no chargeback hold. A full refund ends it: the webhook
 *     (TODO step 9) moves the row out of a granting status, and this reader
 *     already treats every non-granting status as ended.
 *   - OFF BY DEFAULT. With the person switch off nothing is granted, whatever
 *     rows exist.
 */

import {
  PERSON_ADDON_CATALOGUE,
  getPersonAddOn,
  type PersonAddOnGrant,
  type PersonAddOnProduct,
} from "@/lib/commercial/plan-catalogue";

/** The projection of one of the person's own `billing_subscriptions` rows. */
export interface PersonAddOnRow {
  readonly plan_key: string | null;
  readonly status: string | null;
  readonly provider_subscription_id?: string | null;
  /** Always null for a person's own row; a non-null value is never a person add-on. */
  readonly origin_organization_id?: string | null;
  readonly organization_id?: string | null;
  readonly current_period_end?: string | null;
}

export interface PersonAddOns {
  /** Slugs of the add-ons the person holds right now. */
  readonly addOns: ReadonlySet<string>;
  /** The union of their grants. */
  readonly grants: ReadonlySet<PersonAddOnGrant>;
  /** Why nothing is granted, when nothing is (evidence for support surfaces). */
  readonly reason: "ok" | "person_billing_disabled" | "dispute_hold" | "none_held";
}

export const NO_PERSON_ADDONS: PersonAddOns = Object.freeze({
  addOns: new Set<string>(),
  grants: new Set<PersonAddOnGrant>(),
  reason: "none_held",
}) as PersonAddOns;

/** Stamped on the refund of a consumer's withdrawal, so that a refund which
 *  fails later finds its record (person-addon-withdrawal-record.ts). */
export const WITHDRAWAL_REFUND_PURPOSE = "consumer_withdrawal";

const GRANTING = new Set(["active", "trialing", "past_due"]);

/** Whether a slug names a person add-on (so it is never read as a subject's plan). */
export function isPersonAddOnKey(
  slug: string | null | undefined,
  catalogue: readonly PersonAddOnProduct[] = PERSON_ADDON_CATALOGUE,
): boolean {
  return typeof slug === "string" && getPersonAddOn(slug, catalogue) !== null;
}

export function resolvePersonAddOns(input: {
  /** `BILLING_PERSON_ENABLED` resolved to an active adapter for the person. */
  readonly personBillingActive: boolean;
  /** The person's OWN ledger rows (owner_id = profiles.id, no organization). */
  readonly rows: readonly PersonAddOnRow[];
  /** A chargeback hold on the person's own provider customer (applies to persons). */
  readonly disputeHold?: boolean;
  readonly catalogue?: readonly PersonAddOnProduct[];
}): PersonAddOns {
  const catalogue = input.catalogue ?? PERSON_ADDON_CATALOGUE;
  if (!input.personBillingActive) return { ...NO_PERSON_ADDONS, reason: "person_billing_disabled" };
  if (input.disputeHold) return { ...NO_PERSON_ADDONS, reason: "dispute_hold" };
  const addOns = new Set<string>();
  const grants = new Set<PersonAddOnGrant>();
  for (const row of input.rows) {
    // A row tied to an organization is never the person's own purchase.
    if (row.origin_organization_id != null || row.organization_id != null) continue;
    // A manual override is an organization pilot instrument, not a purchase.
    if (String(row.provider_subscription_id ?? "").startsWith("manual_")) continue;
    if (!GRANTING.has(String(row.status ?? ""))) continue;
    const product = row.plan_key ? getPersonAddOn(row.plan_key, catalogue) : null;
    if (!product || product.launch !== "sellable") continue;
    addOns.add(product.slug);
    for (const g of product.grants) grants.add(g);
  }
  return { addOns, grants, reason: addOns.size > 0 ? "ok" : "none_held" };
}

/** The ONLY question an add-on answers. Never a FeatureKey, never an organization feature. */
export function personHasAddOn(addOns: Pick<PersonAddOns, "grants">, grant: PersonAddOnGrant): boolean {
  return addOns.grants.has(grant);
}

/** The product name of an add-on. "AI Plus" is a name and is the same in every
 *  language; the others come from the `personAddOns.names` messages. */
export function personAddOnName(labelKey: string, t: (key: string) => string): string {
  return labelKey === "person_ai_plus" ? "AI Plus" : t(`names.${labelKey}`);
}
