import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getBillingConfig } from "@/lib/billing/config";
import { getBillingProvider } from "@/lib/billing/provider";
import { evaluatePortalRequest } from "@/lib/billing/portal-core";
import { findBillingCustomer } from "@/lib/billing/customer-store";
import { findOrganizationPortalCustomer, portalCustomerAccess } from "@/lib/billing/portal-customer";
import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { requestPublicOrigin } from "@/lib/mcp/public-origin";

/**
 * Customer Portal route (Stripe TEST subscriptions v1) — server-side only.
 * Opens a Customer Portal session. The request body is ignored entirely: a
 * caller can never supply a customer id — it is resolved on the server:
 *   - acting for an ORGANIZATION: the customer behind that organization's own
 *     subscription, for any member holding `manage-billing`, whoever paid;
 *   - acting personally: the caller's OWN stored customer.
 * Either way the customer is opened only when every subscription on it is the
 * caller's to manage (lib/billing/portal-customer.ts), so a former member
 * never reaches the organization they left.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  // The public origin, not req.url: behind the VPS proxy req.url is the bind host (0.0.0.0:3000).
  const origin = requestPublicOrigin(req);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const config = getBillingConfig();
  const workspace = user ? await resolveBillingSubject() : null;
  const organizationId = workspace?.subject?.type === "organization" ? workspace.subject.id : null;
  const billingOn = config.state === "stripe_test" || config.state === "stripe_live";
  if (user && billingOn && organizationId && !workspace?.billingAuthority) {
    return NextResponse.json(
      { ok: false, reason: "not_billing_manager", testMode: config.testMode },
      { status: 403 },
    );
  }
  const lookup = !user
    ? ({ status: "absent" } as const)
    : organizationId
      ? await findOrganizationPortalCustomer(organizationId, config.testMode)
      : await findBillingCustomer(user.id);
  if (billingOn && lookup.status === "error") {
    return NextResponse.json(
      { ok: false, reason: "billing_unavailable", testMode: config.testMode },
      { status: 503 },
    );
  }

  const gate = evaluatePortalRequest({
    config,
    authenticated: Boolean(user),
    customerLookup:
      lookup.status === "found"
        ? "found"
        : lookup.status === "needs-migration"
          ? "needs-migration"
          : "absent",
  });
  if (!gate.ok) {
    return NextResponse.json(
      { ok: false, reason: gate.reason, testMode: config.testMode },
      { status: gate.status },
    );
  }
  if (lookup.status !== "found" || !user) {
    // Defensive — the gate already covers these.
    return NextResponse.json({ ok: false, reason: "no_billing_customer" }, { status: 404 });
  }

  const access = await portalCustomerAccess({
    caller: { supabase, userId: user.id },
    customerId: lookup.customerId,
    testMode: config.testMode,
  });
  if (access !== "allowed") {
    return NextResponse.json(
      {
        ok: false,
        reason: access === "error" ? "billing_unavailable" : "not_billing_manager",
        testMode: config.testMode,
      },
      { status: access === "error" ? 503 : 403 },
    );
  }

  const provider = await getBillingProvider();
  const result = await provider.createPortalSession({
    customerId: lookup.customerId,
    returnUrl: `${origin}/dashboard/account?billing=portal_return`,
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, reason: result.reason }, { status: 400 });
  }
  return NextResponse.json({ ok: true, url: result.url, testMode: config.testMode });
}
