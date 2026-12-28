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
 *   - explicit organization: a billing manager of the same workspace the UI
 *     displayed can open the customer behind its subscription, whoever paid;
 *   - explicit payer: the caller's own stored customer, in any workspace;
 *   - legacy (no subject): the managed organization or the caller's own
 *     stored customer, as before. What the caller started on an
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
  const params = new URL(req.url).searchParams;
  const subjects = params.getAll("subject");
  const subject = subjects[0];
  const expectedOrganizations = params.getAll("expectedOrganizationId");
  if (subjects.length > 1 || (subject !== undefined && !["organization", "payer", "profile"].includes(subject)) ||
      (subject === "organization"
        ? expectedOrganizations.length !== 1 || !expectedOrganizations[0]
        : expectedOrganizations.length !== 0)) {
    return NextResponse.json({ ok: false, reason: "invalid_subject" }, { status: 400 });
  }
  const profileOnly = subject === "profile";
  const config = profileOnly ? getPersonBillingConfig() : getBillingConfig();
  const workspace = user ? await resolveBillingSubject() : null;
  const organizationId = workspace?.subject?.type === "organization" ? workspace.subject.id : null;
  const billingOn = config.state === "stripe_test" || config.state === "stripe_live";
  // A member without billing authority reaches at most their OWN customer (the
  // payer who lost the role can still cancel what they pay for).
  const manages = organizationId !== null && Boolean(workspace?.billingAuthority);
  if (subject === "organization" && billingOn && user) {
    // The displayed ID can only veto an action. Lookups always use the ID resolved from the session.
    if (expectedOrganizations[0] !== organizationId) {
      return NextResponse.json({ ok: false, reason: "workspace_changed", testMode: config.testMode }, { status: 409 });
    }
    if (!manages || workspace?.payerProfileId !== user.id) {
      return NextResponse.json({ ok: false, reason: "not_billing_manager", testMode: config.testMode }, { status: 403 });
    }
  }
  if (profileOnly && billingOn && user && (
    workspace?.subject?.type !== "profile" || workspace.subject.id !== user.id ||
    workspace.payerProfileId !== user.id || !workspace.billingAuthority
  )) {
    return NextResponse.json({ ok: false, reason: "not_billing_manager", testMode: config.testMode }, { status: 403 });
  }
  const organizationPortal = (subject === "organization" || subject === undefined) && manages;
  const lookup = !user || !billingOn
    ? ({ status: "absent" } as const)
    : profileOnly
      ? await findSubjectBillingCustomer({ subject: { type: "profile", id: user.id }, testMode: config.testMode })
      : organizationId && organizationPortal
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

  if (organizationPortal) await syncOrganizationCustomerEmail({ customerId: lookup.customerId, actorId: user.id });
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
