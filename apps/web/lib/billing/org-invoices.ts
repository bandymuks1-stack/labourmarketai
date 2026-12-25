import "server-only";

import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { getBillingConfigFor } from "@/lib/billing/config";
import { getBillingProvider } from "@/lib/billing/provider";
import { readOrganizationBillingLinks } from "@/lib/billing/subscription-store";
import {
  buildOrgInvoiceList,
  evaluateOrgInvoiceAccess,
  type CustomerInvoiceRead,
  type OrgInvoicesResult,
} from "@/lib/billing/org-invoices-core";

/**
 * The organization's Stripe invoices for the account billing section
 * (registry 7.20) — read LIVE from Stripe at request time, server-side, through
 * the one provider seam (getBillingProvider → the Stripe adapter). Nothing is
 * stored and nothing is written.
 *
 * Every key is resolved on the server, in this order:
 *   1. WHO: `resolveBillingSubject()` — the workspace's organization and the
 *      `manage-billing` authority, proven from the caller's own membership
 *      (the same check checkout, the portal and the pilot pass use). Takes no
 *      argument: a client can name neither the organization nor a customer.
 *   2. WHETHER: the organization's billing config (pilot-aware).
 *   3. WHICH customers: the organization's own stored subscription rows
 *      (`readOrganizationBillingLinks`) — org-keyed, so every billing manager
 *      sees the same list, whoever paid.
 *   4. WHICH invoices: per customer, filtered to the ones attributed to this
 *      organization (org-invoices-core) — a payer's invoices for another
 *      organization never show here.
 */
export async function readOrganizationInvoices(): Promise<OrgInvoicesResult> {
  const workspace = await resolveBillingSubject();
  const organizationId = workspace.subject?.type === "organization" ? workspace.subject.id : null;
  const cfg = getBillingConfigFor(organizationId);
  const access = evaluateOrgInvoiceAccess({
    subject: workspace.subject,
    billingAuthority: workspace.billingAuthority,
    billingState: cfg.state,
  });
  if (!access.ok) return access.result;

  const links = await readOrganizationBillingLinks({
    organizationId: access.organizationId,
    testMode: cfg.testMode,
  });
  if (links.status !== "ok") return { state: "unknown" };
  if (links.customerIds.length === 0) {
    return { state: links.truncated || links.subscriptionCustomers.size > 0 ? "unknown" : "no_customer" };
  }

  // Unreadable links may hide a former payer even when another customer
  // returned a valid (possibly empty) page.
  const partialLinks = links.truncated === true || [...links.subscriptionCustomers.values()].includes(null);
  const provider = await getBillingProvider();
  if (!provider.active || provider.id !== cfg.state || !provider.listCustomerInvoices) return { state: "unknown" };
  const list = provider.listCustomerInvoices.bind(provider);

  const reads: CustomerInvoiceRead[] = await Promise.all(
    links.customerIds.map(async (customerId): Promise<CustomerInvoiceRead> => {
      try {
        const r = await list(customerId);
        if (!r.ok) return { ok: false };
        // The list endpoint returns an unexpanded customer ID. Reject any
        // response that does not belong to the customer we actually queried.
        if (r.invoices.some((invoice) => invoice.customer !== customerId)) return { ok: false };
        return { ok: true, invoices: r.invoices, hasMore: r.hasMore || partialLinks };
      } catch {
        return { ok: false };
      }
    }),
  );

  return buildOrgInvoiceList({
    organizationId: access.organizationId,
    subscriptionCustomers: links.subscriptionCustomers,
    livemode: !cfg.testMode,
    reads,
  });
}

/**
 * A PERSON's invoices for their own purchases (OI-197, FN-7.31): the same read
 * and the same list as above, on the person's OWN Stripe customer. The caller
 * passes only a customer the server resolved for the signed-in person and
 * authorised (`findSubjectBillingCustomer` + `portalCustomerAccess` with
 * `profileOnly`); an invoice naming an organization is left out.
 */
export async function readPersonInvoices(input: {
  readonly customerId: string;
  readonly testMode: boolean;
}): Promise<OrgInvoicesResult> {
  const provider = await getBillingProvider();
  if (!provider.active || provider.id !== (input.testMode ? "stripe_test" : "stripe_live") || !provider.listCustomerInvoices) {
    return { state: "unknown" };
  }
  let read: CustomerInvoiceRead = { ok: false };
  try {
    const r = await provider.listCustomerInvoices(input.customerId);
    if (r.ok && r.invoices.every((invoice) => invoice.customer === input.customerId)) {
      read = { ok: true, invoices: r.invoices, hasMore: r.hasMore };
    }
  } catch {
    // Unknown, never "no invoices".
  }
  return buildOrgInvoiceList({
    organizationId: null,
    subscriptionCustomers: new Map(),
    livemode: !input.testMode,
    reads: [read],
  });
}
