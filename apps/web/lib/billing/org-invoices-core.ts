/**
 * Organization invoices — PURE core (registry 7.20, 2026-10-23). No IO.
 *
 * The organization's billing managers see the organization's OWN Stripe
 * invoices inside LabourMarket.ai, read live from Stripe at request time
 * (lib/billing/org-invoices.ts wires the IO around this file). Nothing is
 * stored: the invoice lives in Stripe, this core only decides who may see
 * what and projects Stripe's object into a display view.
 *
 * WHO (authorization). The workspace proposes the billing subject and the
 * `manage-billing` capability decides the authority (billing-subject.ts —
 * the same check checkout, the portal and the pilot pass use). Only an
 * ORGANIZATION subject with billing authority gets a list; a member, a
 * manager without billing authority or a personal workspace gets nothing.
 *
 * WHICH invoices. A Stripe customer belongs to the PAYER (one per profile,
 * customer-store.ts), so one customer can also carry invoices for another
 * organization the same person pays for. An invoice is therefore shown only
 * when it is ATTRIBUTED to this organization:
 *   - its own metadata or its subscription's metadata snapshot names this
 *     organization (`organization_id`, stamped by metadata-core /
 *     pilot-pass-core on every object this platform creates); or
 *   - it carries no organization at all but was issued for one of this
 *     organization's own stored subscriptions.
 * An invoice naming ANOTHER organization is never shown, whatever else
 * matches. An invoice that cannot be attributed is left out (never guessed).
 *
 * HONEST STATES (SEP-7, unknown ≠ zero): billing off, no provider customer
 * yet, a failed read (UNKNOWN — never "no invoices"), an empty list, and a
 * list that may be incomplete (one of several reads failed, or Stripe has
 * more pages than one read returns).
 */

import { PILOT_PASS_PURPOSE } from "@/lib/billing/pilot-pass-core";
import { currencyExponent, minorToDecimalString } from "@/lib/finance/invoice-currency";
import { dateLocale } from "@/lib/time/display";

export type OrgInvoiceStatus = "paid" | "open" | "void" | "uncollectible";

export interface OrgInvoiceView {
  readonly id: string;
  /** Stripe's invoice number (finalized invoices always carry one). */
  readonly number: string | null;
  /** Unix seconds. */
  readonly created: number;
  readonly oneTime: boolean;
  /** Service period (unix seconds); null for a one-off or an unknown range. */
  readonly periodStart: number | null;
  readonly periodEnd: number | null;
  /** Minor units (cents). Null = Stripe did not report it (shown as unknown). */
  readonly amountExcludingTax: number | null;
  readonly tax: number | null;
  readonly total: number;
  /** ISO 4217, lower case as Stripe reports it. */
  readonly currency: string;
  readonly status: OrgInvoiceStatus;
  /** Stripe-hosted pages only (https, stripe.com); null otherwise. */
  readonly hostedInvoiceUrl: string | null;
  readonly invoicePdfUrl: string | null;
}

export type OrgInvoicesResult =
  /** Payments are not on for this workspace's organization. */
  | { readonly state: "billing_off" }
  /** Personal workspace, unauthenticated, or no billing authority: nothing. */
  | { readonly state: "not_authorized" }
  /** No provider customer is currently linked to this organization. */
  | { readonly state: "no_customer" }
  /** A read failed — the invoices are UNKNOWN, not absent. */
  | { readonly state: "unknown" }
  | {
      readonly state: "list";
      readonly invoices: readonly OrgInvoiceView[];
      /** Some invoices may be missing (a partial read, or more pages exist). */
      readonly incomplete: boolean;
    };

export type OrgInvoiceAccess =
  | { readonly ok: true; readonly organizationId: string }
  | { readonly ok: false; readonly result: OrgInvoicesResult };

/**
 * The gate. Authorization FIRST (a non-manager never learns whether billing
 * is on for the organization), then the billing state.
 */
export function evaluateOrgInvoiceAccess(input: {
  readonly subject: { readonly type: "profile" | "organization"; readonly id: string } | null;
  readonly billingAuthority: boolean;
  /** getBillingConfigFor(organizationId).state */
  readonly billingState: string;
}): OrgInvoiceAccess {
  if (!input.subject || input.subject.type !== "organization" || !input.billingAuthority) {
    return { ok: false, result: { state: "not_authorized" } };
  }
  if (input.billingState !== "stripe_test" && input.billingState !== "stripe_live") {
    return { ok: false, result: { state: "billing_off" } };
  }
  return { ok: true, organizationId: input.subject.id };
}

const STATUSES: ReadonlySet<string> = new Set(["paid", "open", "void", "uncollectible"]);

const rec = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isSafeInteger(v) ? v : null;
const idOf = (v: unknown): string | null => str(v) ?? str(rec(v)?.id);

/** Only Stripe's own hosted pages are linked — never an arbitrary URL. */
export function stripeHostedUrl(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase();
    return host === "invoice.stripe.com" || host === "pay.stripe.com" ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Is this raw Stripe invoice attributed to the organization? See the file
 * header: a named organization decides; otherwise only the organization's
 * own stored subscription does. `organizationId: null` = a PERSON's own
 * purchases: an invoice naming any organization is never theirs.
 */
export function invoiceBelongsToOrganization(
  raw: Record<string, unknown>,
  scope: { readonly organizationId: string | null; readonly subscriptionCustomers: ReadonlyMap<string, string | null> },
): boolean {
  const current = rec(rec(raw.parent)?.subscription_details);
  const legacy = rec(raw.subscription_details);
  // Both API shapes may be present. Never let one matching attribution
  // override a contradictory invoice or subscription snapshot.
  const names = [raw.metadata, current?.metadata, legacy?.metadata]
    .map((metadata) => rec(metadata)?.organization_id)
    .filter((name) => name !== undefined);
  const subscriptions = new Set(
    [current?.subscription, legacy?.subscription, raw.subscription].map(idOf).filter((id) => id !== null),
  );
  if (subscriptions.size > 1) return false;
  const [subscription] = subscriptions;
  const storedCustomer = subscription ? scope.subscriptionCustomers.get(subscription) : undefined;
  if (storedCustomer !== undefined && (!storedCustomer || storedCustomer !== idOf(raw.customer))) return false;
  if (scope.organizationId === null) return names.length === 0;
  if (names.length) return names.every((name) => name === scope.organizationId);
  return storedCustomer !== undefined;
}

/** The service period from the line items (Stripe's invoice-level period is the PREVIOUS cycle). */
function servicePeriod(raw: Record<string, unknown>): { start: number | null; end: number | null } {
  const lines = rec(raw.lines);
  const unknown = { start: null, end: null };
  if (lines?.has_more === true || !Array.isArray(lines?.data) || !lines.data.length) return unknown;
  let start = Infinity;
  let end = -Infinity;
  for (const line of lines.data) {
    const period = rec(rec(line)?.period);
    const s = int(period?.start);
    const e = int(period?.end);
    if (s === null || e === null || s < 0 || e > 8_640_000_000_000 || e <= s) return unknown;
    start = Math.min(start, s);
    end = Math.max(end, e);
  }
  return { start, end };
}

/** Sum the reported minor units exactly, including credits. Only safe integers cross the view boundary. */
function sumReportedTax(taxes: unknown[] | null): number | null {
  if (!taxes) return null;
  let total = BigInt(0);
  for (const tax of taxes) {
    const amount = int(rec(tax)?.amount);
    if (amount === null) return null;
    total += BigInt(amount);
  }
  return int(Number(total));
}

/**
 * Stripe invoice → display view. Null for a draft (no number, not issued), an
 * unknown status, a missing amount/currency, or an object from the other
 * Stripe mode than the one being read.
 */
export function normalizeInvoice(
  raw: Record<string, unknown> | null | undefined,
  expected: { readonly livemode: boolean },
): OrgInvoiceView | null {
  if (!raw) return null;
  const id = str(raw.id);
  const status = str(raw.status);
  const total = int(raw.total);
  const currency = str(raw.currency);
  const created = int(raw.created);
  if (!id || !status || !STATUSES.has(status) || total === null || !currency || created === null) return null;
  if (raw.livemode !== expected.livemode || !/^[a-z]{3}$/i.test(currency)) return null;
  if (created < 0 || created > 8_640_000_000_000) return null;

  // VAT: Stripe Tax / tax rates report `total_taxes` (post-Basil) — an empty
  // array is a real 0. Each figure is shown exactly as Stripe reports it: a
  // missing one is UNKNOWN (null), never 0 and never derived from the others.
  const taxes = Array.isArray(raw.total_taxes) ? raw.total_taxes : null;
  const tax = sumReportedTax(taxes);
  const amountExcludingTax = int(raw.total_excluding_tax);
  const period = servicePeriod(raw);

  return {
    id,
    number: str(raw.number),
    created,
    oneTime: rec(raw.metadata)?.lm_purpose === PILOT_PASS_PURPOSE &&
      !raw.subscription && !raw.subscription_details && !rec(raw.parent)?.subscription_details,
    periodStart: period.start,
    periodEnd: period.end,
    amountExcludingTax,
    tax,
    total,
    currency,
    status: status as OrgInvoiceStatus,
    hostedInvoiceUrl: stripeHostedUrl(raw.hosted_invoice_url),
    invoicePdfUrl: stripeHostedUrl(raw.invoice_pdf),
  };
}

export type CustomerInvoiceRead =
  | { readonly ok: true; readonly invoices: readonly Record<string, unknown>[]; readonly hasMore: boolean }
  | { readonly ok: false };

/**
 * The organization's list from the per-customer reads. Every read failed →
 * UNKNOWN (never "no invoices"). Some failed, or a customer has more pages →
 * the list is shown and marked incomplete. Newest first, each invoice once.
 */
export function buildOrgInvoiceList(input: {
  /** null = the person's own purchases (no organization). */
  readonly organizationId: string | null;
  readonly subscriptionCustomers: ReadonlyMap<string, string | null>;
  readonly livemode: boolean;
  readonly reads: readonly CustomerInvoiceRead[];
}): OrgInvoicesResult {
  if (input.reads.length === 0) return { state: "no_customer" };
  const ok = input.reads.filter((r): r is Extract<CustomerInvoiceRead, { ok: true }> => r.ok);
  if (ok.length === 0) return { state: "unknown" };
  const scope = { organizationId: input.organizationId, subscriptionCustomers: input.subscriptionCustomers };
  const byId = new Map<string, OrgInvoiceView>();
  let incomplete = ok.length < input.reads.length || ok.some((r) => r.hasMore);
  for (const read of ok) {
    for (const raw of read.invoices) {
      if (!invoiceBelongsToOrganization(raw, scope)) continue;
      const view = normalizeInvoice(raw, { livemode: input.livemode });
      if (!view && raw.status !== "draft") incomplete = true;
      if (view && !byId.has(view.id)) byId.set(view.id, view);
    }
  }
  const invoices = [...byId.values()].sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  return { state: "list", invoices, incomplete };
}

/** Minor units → a localized money string; null amount stays null (shown as unknown). */
export function formatInvoiceAmount(minor: number | null, currency: string, locale: string): string | null {
  if (minor === null) return null;
  if (!Number.isSafeInteger(minor)) return null;
  const code = currency.toUpperCase();
  // Provider invoice amounts use hundredths for ISK/UGX and whole units for MGA.
  // Other currencies use the same minor unit as the platform's finance records.
  const legacyHundredths = code === "ISK" || code === "UGX";
  let exponent = currencyExponent(code);
  if (legacyHundredths) exponent = 2;
  if (code === "MGA") exponent = 0;
  const decimal = minorToDecimalString(minor, code, exponent);
  try {
    // Intl accepts a decimal string without a floating-point round trip.
    return new Intl.NumberFormat(locale, {
      style: "currency", currency: code,
      minimumFractionDigits: legacyHundredths ? 0 : exponent,
      maximumFractionDigits: exponent,
    }).format(decimal as Intl.StringNumericLiteral);
  } catch {
    return `${decimal} ${code}`;
  }
}

/** Unix seconds → a calendar date in the page's language (UTC, like the plan's end date). */
export function formatInvoiceDate(unixSeconds: number, locale: string): string {
  return new Intl.DateTimeFormat(dateLocale(locale), { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(
    new Date(unixSeconds * 1000),
  );
}
