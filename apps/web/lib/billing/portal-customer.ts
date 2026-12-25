import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { resolveEmployerCompanyCore } from "@/lib/company/employer-company-context";
import { hasOrganizationCapability } from "@/lib/company/role-capabilities";
import type { DomainCaller } from "@/lib/domain/caller";
import { findBillingCustomer, type CustomerLookup } from "@/lib/billing/customer-store";

/**
 * WHOSE customer the portal may open.
 *
 * The plan belongs to the ORGANIZATION, so any of its billing managers must
 * reach its subscription (cancel, card, invoices), whoever paid; a former
 * member who does not pay must not. A new plan sits on the organization's OWN
 * Stripe customer; an older one sits on its PAYER's, which may carry several
 * organizations' subscriptions. A customer is opened only when EVERY stored
 * subscription on it is one the caller may manage, or when it is the caller's
 * OWN customer and they pay every one of them. Whoever started a subscription
 * on an organization's customer and has left may only cancel it
 * (own-subscription-cancel.ts).
 *
 * Every id is server-resolved; nothing here comes from a request. Read-only,
 * and an unreadable answer is never a permission.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function admin(): any {
  return createAdminClient();
}

const CUSTOMER_ID = /^cus_[a-zA-Z0-9]+$/;
/** Statuses that bill or may still bill: the subscription there is to manage. */
const LIVE = new Set(["active", "trialing", "past_due", "unpaid", "incomplete"]);

/** The customer behind the organization's own subscription: a live one first, else the newest. */
export async function findOrganizationPortalCustomer(
  organizationId: string,
  testMode: boolean,
): Promise<CustomerLookup | { status: "error" }> {
  try {
    const { data, error } = await admin()
      .from("billing_subscriptions")
      .select("provider_customer_id, provider_subscription_id, status")
      .eq("provider", "stripe")
      .eq("organization_id", organizationId)
      .eq("test_mode", testMode)
      .order("updated_at", { ascending: false })
      .limit(50);
    if (error) return { status: "error" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = ((data ?? []) as any[]).filter(
      (r) => CUSTOMER_ID.test(String(r.provider_customer_id ?? "")) && String(r.provider_subscription_id ?? "").startsWith("sub_"),
    );
    const row = rows.find((r) => LIVE.has(String(r.status))) ?? rows[0];
    return row ? { status: "found", customerId: String(row.provider_customer_id) } : { status: "absent" };
  } catch {
    return { status: "error" };
  }
}

export type PortalCustomerAccess = "allowed" | "refused" | "error";

export async function portalCustomerAccess(input: {
  caller: DomainCaller;
  customerId: string;
  testMode: boolean;
  /** Strictly personal add-on customer, already resolved by profile and mode. */
  profileOnly?: boolean;
}): Promise<PortalCustomerAccess> {
  try {
    const { data, error } = await admin()
      .from("billing_subscriptions")
      .select("owner_id, organization_id, origin_organization_id")
      .eq("provider", "stripe")
      .eq("provider_customer_id", input.customerId)
      .eq("test_mode", input.testMode)
      .limit(201);
    if (error) return "error";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = (data ?? []) as any[];
    if (rows.length > 200) return "error";
    if (input.profileOnly) {
      // No legacy payer exception or manager permissions on a personal portal.
      // One-time purchases and subscriptions both live in this same ledger.
      return CUSTOMER_ID.test(input.customerId) && rows.length > 0 && rows.every((r) =>
        r.owner_id === input.caller.userId && r.organization_id === null && r.origin_organization_id === null
      ) ? "allowed" : "refused";
    }
    if (rows.length > 0 && rows.every((r) => r.owner_id === input.caller.userId)) {
      // The caller's OWN customer only: an organization's customer also shows
      // its cards, billing data and everybody's invoices, and `owner_id` says
      // who once started the checkout, not who may see that.
      const own = await findBillingCustomer(input.caller.userId);
      if (own.status === "found" && own.customerId === input.customerId) return "allowed";
    }
    const organizations = new Set<string>();
    for (const r of rows) {
      const org = r.organization_id ?? r.origin_organization_id;
      if (org) organizations.add(String(org));
      else if (r.owner_id !== input.caller.userId) return "refused";
    }
    if (organizations.size === 0) return "allowed";
    const workspace = await getWorkspaceContext();
    for (const id of organizations) {
      const ctx = await resolveEmployerCompanyCore(input.caller, { ...workspace, activeWorkspaceId: id });
      if (ctx.kind !== "ok" || ctx.organizationId !== id || !hasOrganizationCapability(ctx.role, "manage-billing")) {
        return "refused";
      }
    }
    return "allowed";
  } catch {
    return "error";
  }
}
