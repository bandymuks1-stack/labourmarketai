import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getBillingConfig, getPersonBillingConfig } from "@/lib/billing/config";
import { getBillingProvider } from "@/lib/billing/provider";
import { evaluatePortalRequest } from "@/lib/billing/portal-core";
import { findBillingCustomer, findSubjectBillingCustomer, syncOrganizationCustomerEmail } from "@/lib/billing/customer-store";
import { findOrganizationPortalCustomer, portalCustomerAccess } from "@/lib/billing/portal-customer";
import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { requestPublicOrigin } from "@/lib/mcp/public-origin";

/**
 * Customer Portal route (Stripe TEST subscriptions v1) — server-side only.
 * Opens a Customer Portal session. The request body is ignored entirely: a
 * caller can never supply a customer id — it is resolved on the server:
 *   - explicit ?subject=profile: only the signed-in person's add-on customer
 *     in their personal workspace, never the legacy payer or an organization;
 *   - acting for an ORGANIZATION: the customer behind that organization's own
 *     subscription, for any member holding `manage-billing`, whoever paid;
 *   - otherwise: the caller's OWN stored customer. What they started on an
 *     organization's customer they can only cancel (/api/billing/cancel).
 * Either way the customer is opened only when every subscription on it is the
 * caller's to manage, or it is the caller's own customer
 * (lib/billing/portal-customer.ts).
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

  // Only an intent may be selected. All identities come from the server.
  const subjects = new URL(req.url).searchParams.getAll("subject");
  if (subjects.length > 1 || (subjects.length === 1 && subjects[0] !== "profile")) {
    return NextResponse.json({ ok: false, reason: "invalid_subject" }, { status: 400 });
  }
  const profileOnly = subjects[0] === "profile";
  const config = profileOnly ? getPersonBillingConfig() : getBillingConfig();
  const workspace = user ? await resolveBillingSubject() : null;
  const organizationId = workspace?.subject?.type === "organization" ? workspace.subject.id : null;
  const billingOn = config.state === "stripe_test" || config.state === "stripe_live";
  // A member without billing authority reaches at most their OWN customer (the
  // payer who lost the role can still cancel what they pay for).
  const manages = organizationId !== null && Boolean(workspace?.billingAuthority);
  if (profileOnly && billingOn && user && (
    workspace?.subject?.type !== "profile" || workspace.subject.id !== user.id ||
    workspace.payerProfileId !== user.id || !workspace.billingAuthority
  )) {
    return NextResponse.json({ ok: false, reason: "not_billing_manager", testMode: config.testMode }, { status: 403 });
  }
  const lookup = !user || !billingOn
    ? ({ status: "absent" } as const)
    : profileOnly
      ? await findSubjectBillingCustomer({ subject: { type: "profile", id: user.id }, testMode: config.testMode })
      : organizationId && manages
        ? await findOrganizationPortalCustomer(organizationId, config.testMode)
        : await findBillingCustomer(user.id);
  if (billingOn && lookup.status === "error") {
    return NextResponse.json(
      { ok: false, reason: "billing_unavailable", testMode: config.testMode },
      { status: 503 },
    );
  }

  if (user && billingOn && organizationId && !manages && lookup.status !== "found") {
    return NextResponse.json(
      { ok: false, reason: "not_billing_manager", testMode: config.testMode },
      { status: 403 },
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
    profileOnly,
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

  if (manages) await syncOrganizationCustomerEmail({ customerId: lookup.customerId, actorId: user.id });
  const provider = await getBillingProvider();
  const result = await provider.createPortalSession({
    scope: profileOnly ? "profile" : "organization_or_legacy",
    customerId: lookup.customerId,
    returnUrl: `${origin}/dashboard/account?billing=portal_return`,
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, reason: result.reason }, { status: 400 });
  }
  return NextResponse.json({ ok: true, url: result.url, testMode: config.testMode });
}
