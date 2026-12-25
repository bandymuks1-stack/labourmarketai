import "server-only";

import Stripe from "stripe";
import { createViesLookup } from "@/lib/billing/vies-client";
import { prepareOrganizationTax } from "@/lib/billing/organization-checkout-tax";
import { EU_COUNTRIES, parseEuVatNumber, SELLER_COUNTRY } from "@/lib/billing/sale-record-core";
import { STRIPE_METADATA_PROJECT } from "@/lib/billing/metadata-core";
import { isDeepStrictEqual } from "node:util";
import { PAID_ORGANIZATION_PLAN_KEYS } from "@/lib/billing/plans";
import { isPersonAddOnKey, WITHDRAWAL_REFUND_PURPOSE } from "@/lib/billing/person-addons-core";
import { testPriceIdFor } from "@/lib/billing/prices";

import {
  getBillingConfig,
  requireStripeSecret,
  requireStripeWebhookSecret,
} from "@/lib/billing/config";
import { trialConsentText } from "@/lib/billing/trial-core";
import { subscriptionIdFromInvoice } from "@/lib/billing/webhook-core";
import { downgradePhaseCarryOver, paidOrganizationPlanRank, planChangeIdempotencyKey, type CurrentSchedulePhase } from "@/lib/billing/plan-change-core";
import type {
  BillingProvider,
  ChangeSubscriptionPlanInput,
  ChangeSubscriptionPlanResult,
  BillingWebhookEvent,
  CheckoutSessionInput,
  CheckoutSessionResult,
  CreateCustomerInput,
  CreateCustomerResult,
  ListCustomerInvoicesResult,
  ListSubscriptionsResult,
  RetrieveChargeCustomerResult,
  RetrievePaymentLocationResult,
  RetrieveRawSubscriptionResult,
  RetrievePriceResult,
  PortalSessionInput,
  PortalSessionResult,
  ProviderSubscriptionView,
  RetrieveSubscriptionResult,
  TaxEvidenceSourcesResult,
} from "@/lib/billing/provider";

/**
 * The Stripe adapter — the ONLY module that imports the Stripe SDK. Since D3
 * (2026-09-02) it serves BOTH adapter states: `stripe_test` (sk_test_) and
 * `stripe_live` (sk_live_, reachable only after the owner arms live mode —
 * see config-core.ts). `requireStripeSecret` refuses any key whose shape
 * disagrees with the active state, so a live key can never be used under a
 * test config and vice versa. Created lazily by getBillingProvider() only when
 * one of the two states is active. The file keeps its historical name because
 * three guards pin it as the single SDK import site.
 */

/**
 * Explicitly pinned Stripe API version — the exact version the installed SDK's
 * types target (stripe v22 bundles `2026-05-27.dahlia`). Without an explicit
 * pin the account's dashboard default decides the webhook/event shapes, which
 * can silently disagree with the SDK types AND with our parsers. The
 * SDK's `LatestApiVersion` literal (the type of `StripeConfig["apiVersion"]`)
 * makes this a COMPILE-TIME pin: if the SDK is upgraded to a version bundling
 * a different API version, typecheck fails here and the parsers in
 * webhook-core.ts must be re-verified before it can ship. webhook-core
 * parsers accept both this (post-Basil) shape and the legacy pre-Basil shape,
 * so dashboard-default webhook deliveries stay parseable.
 */
export const STRIPE_PINNED_API_VERSION: NonNullable<
  NonNullable<ConstructorParameters<typeof Stripe>[1]>["apiVersion"]
> = "2026-05-27.dahlia";

function client(): Stripe {
  // requireStripeSecret enforces the key shape that matches the active state.
  return new Stripe(requireStripeSecret(), {
    apiVersion: STRIPE_PINNED_API_VERSION,
  });
}

function reasonFrom(e: unknown): string {
  return e instanceof Error ? e.message.slice(0, 200) : "stripe_error";
}

/** Stripe's "no such object" — a read that finds nothing is an ANSWER, not an error. */
function isResourceMissing(e: unknown): boolean {
  return Boolean(e && typeof e === "object" && (e as { code?: unknown }).code === "resource_missing");
}

/** A restricted key without the permission this call needs (HTTP 403). */
function isPermissionError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const o = e as { statusCode?: unknown; type?: unknown };
  return o.statusCode === 403 || o.type === "StripePermissionError";
}

/** The idempotency key was first used with different parameters. */
function isIdempotencyMismatch(e: unknown): boolean {
  return Boolean(e && typeof e === "object" && (e as { type?: unknown }).type === "StripeIdempotencyError");
}

/** 429 / 5xx / connection-level failures are transient; everything else is not. */
function isTransient(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const o = e as { statusCode?: unknown; type?: unknown };
  if (typeof o.statusCode === "number") return o.statusCode === 429 || o.statusCode >= 500;
  return o.type === "StripeConnectionError" || o.type === "StripeAPIError" || o.type === "StripeRateLimitError";
}

/** Normalize a Stripe subscription object into the provider-neutral read view. */
function viewOf(sub: Stripe.Subscription): ProviderSubscriptionView {
  const item = sub.items?.data?.[0];
  const price = item?.price;
  return {
    id: sub.id,
    customerId: typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null,
    rawStatus: sub.status,
    priceId: price?.id ?? null,
    unitAmountCents: typeof price?.unit_amount === "number" ? price.unit_amount : null,
    currency: price?.currency ?? null,
    livemode: sub.livemode,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
  };
}

/** The sold plan names, for the text Stripe shows the buyer. */
const PLAN_NAMES: Readonly<Record<string, string | undefined>> = {
  company_pilot: "START",
  company_business: "BUSINESS",
  company_premium: "PREMIUM",
};

/** "LabourMarket.ai START plan": which of the plans on the one Stripe product. */
function planDescription(planKey: string): string | null {
  const name = PLAN_NAMES[planKey];
  return name ? `LabourMarket.ai ${name} plan` : null;
}

function describe(planKey: string): { description?: string } {
  const description = planDescription(planKey);
  return description ? { description } : {};
}

/** One expanded read binds the subscription, item, schedule and cancellation state. */
async function readPlanChangeSubscription(stripe: Stripe, id: string, live: boolean) {
  const sub = await stripe.subscriptions.retrieve(id, { expand: ["schedule.phases.items.price"] });
  if (sub.id !== id || sub.livemode !== live || (sub.status !== "active" && sub.status !== "trialing") ||
      sub.cancel_at_period_end !== false || sub.cancel_at !== null || sub.pending_update !== null ||
      sub.items?.has_more !== false || sub.items.data.length !== 1) return null;
  const item = sub.items.data[0];
  const schedule = sub.schedule;
  if (schedule !== null && (!schedule || typeof schedule === "string" ||
      schedule.livemode !== live || schedule.status !== "active" || schedule.end_behavior !== "release" ||
      (typeof schedule.subscription === "string" ? schedule.subscription : schedule.subscription?.id) !== id)) return null;
  return { sub, item, schedule };
}

type PlanSnapshot = NonNullable<Awaited<ReturnType<typeof readPlanChangeSubscription>>>;
function upgradeTaxSubject({ sub, item }: PlanSnapshot) {
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
  const meta = sub.metadata;
  if (!customerId || !meta.organization_id || meta.project !== STRIPE_METADATA_PROJECT
    || !PAID_ORGANIZATION_PLAN_KEYS.some((key) => key === meta.canonical_plan_key)
    || !sub.automatic_tax?.enabled || sub.automatic_tax.liability?.type === "account"
    || sub.on_behalf_of || sub.invoice_settings?.issuer?.type === "account" || sub.default_tax_rates?.length || item.tax_rates?.length) return null;
  return { organizationId: meta.organization_id, customerId, subscriptionId: sub.id, currentPlanKey: meta.canonical_plan_key };
}
type SchedulePhase = Stripe.SubscriptionSchedule.Phase;

function idOfPrice(price: SchedulePhase["items"][number]["price"]): string {
  return typeof price === "string" ? price : price.id;
}

/** These settings are not emitted or carried over by the plan-change writer. */
function hasCustomPhaseSettings(phase: SchedulePhase): boolean {
  const item = phase.items[0];
  const invoice = phase.invoice_settings;
  return phase.items.length !== 1 || !Array.isArray(phase.add_invoice_items) || phase.add_invoice_items.length !== 0 ||
    !Array.isArray(phase.discounts) || !Array.isArray(item.discounts) ||
    phase.application_fee_percent != null || phase.billing_thresholds != null || phase.transfer_data != null ||
    phase.on_behalf_of != null || phase.default_payment_method != null || invoice?.days_until_due != null ||
    !!invoice?.account_tax_ids?.length || (invoice?.issuer != null && invoice.issuer.type !== "self") ||
    (phase.collection_method != null && phase.collection_method !== "charge_automatically") ||
    phase.proration_behavior !== "create_prorations" ||
    phase.currency !== "eur" ||
    item.billing_thresholds != null || !!item.discounts?.length || !!item.tax_rates?.length ||
    Object.keys(item.metadata ?? {}).length > 0;
}

/** Stripe returns a calendar month; a short month may have clipped the billing anchor. */
function oneMonthlyPhase(start: number, end: number, anchor: number): boolean {
  const first = new Date(start * 1000);
  const last = new Date(end * 1000);
  const monthEnd = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 2, 0));
  const anchorDay = new Date(anchor * 1000).getUTCDate();
  const possibleDays = [first.getUTCDate(), anchorDay].map((day) => Math.min(day, monthEnd.getUTCDate()));
  return last.getUTCFullYear() === monthEnd.getUTCFullYear() && last.getUTCMonth() === monthEnd.getUTCMonth() &&
    possibleDays.includes(last.getUTCDate()) && end % 86400 === start % 86400;
}

function monthlyNetPrice(price: SchedulePhase["items"][number]["price"], live: boolean): number | null {
  if (typeof price === "string" || !("unit_amount" in price) || price.livemode !== live ||
      price.currency !== "eur" || price.tax_behavior !== "exclusive" || price.recurring?.interval !== "month" ||
      price.recurring.interval_count !== 1 || price.billing_scheme !== "per_unit" ||
      price.recurring.usage_type !== "licensed" || price.transform_quantity != null ||
      !Number.isSafeInteger(price.unit_amount) || (price.unit_amount ?? 0) <= 0 ||
      (price.unit_amount_decimal != null && Number(price.unit_amount_decimal) !== price.unit_amount)) return null;
  return price.unit_amount;
}

/** Migrating from a subscription inherits its billing defaults. A schedule
 * with independent payment, tax or collection instructions is not ours to undo. */
function inheritsBillingDefaults(sub: Stripe.Subscription, defaults: Stripe.SubscriptionSchedule.DefaultSettings) {
  if (!defaults || defaults.billing_cycle_anchor !== "automatic") return false;
  const id = (v: string | { id: string } | null) => typeof v === "string" ? v : v?.id;
  return (defaults.application_fee_percent == null || defaults.application_fee_percent === sub.application_fee_percent) &&
    (defaults.collection_method == null || defaults.collection_method === sub.collection_method) &&
    (defaults.default_payment_method == null || id(defaults.default_payment_method) === id(sub.default_payment_method)) &&
    (defaults.on_behalf_of == null || id(defaults.on_behalf_of) === id(sub.on_behalf_of)) &&
    (defaults.description == null || defaults.description === sub.description) &&
    (defaults.billing_thresholds == null || isDeepStrictEqual(defaults.billing_thresholds, sub.billing_thresholds)) &&
    (defaults.transfer_data == null || isDeepStrictEqual(defaults.transfer_data, sub.transfer_data)) &&
    (defaults.automatic_tax == null || (defaults.automatic_tax.enabled === sub.automatic_tax?.enabled &&
      isDeepStrictEqual(defaults.automatic_tax.liability ?? null, sub.automatic_tax?.liability ?? null))) &&
    (!defaults.invoice_settings?.account_tax_ids?.length ||
      isDeepStrictEqual(defaults.invoice_settings.account_tax_ids, sub.invoice_settings?.account_tax_ids)) &&
    (defaults.invoice_settings?.days_until_due == null || defaults.invoice_settings.days_until_due === sub.days_until_due) &&
    (defaults.invoice_settings?.issuer?.type !== "account" ||
      isDeepStrictEqual(defaults.invoice_settings.issuer, sub.invoice_settings?.issuer));
}

/** Recognize only the current + one cheaper phase that this adapter writes. */
function canonicalPendingDowngrade({ sub, item, schedule }: PlanSnapshot) {
  if (!schedule || !inheritsBillingDefaults(sub, schedule.default_settings)) return null;
  const phase = schedule.current_phase;
  const now = Math.floor(Date.now() / 1000);
  if (!phase || !Number.isSafeInteger(phase.start_date) || !Number.isSafeInteger(phase.end_date) ||
      phase.start_date > now || phase.end_date <= now || phase.end_date !== item.current_period_end ||
      Object.keys(schedule.metadata ?? {}).length > 0) return null;
  const remaining = schedule.phases.filter((p) => p.end_date > now);
  const [current, next] = remaining;
  if (remaining.length !== 2 || current.start_date !== phase.start_date || current.end_date !== phase.end_date ||
      next.start_date !== phase.end_date || !oneMonthlyPhase(next.start_date, next.end_date, sub.billing_cycle_anchor) ||
      hasCustomPhaseSettings(current) || hasCustomPhaseSettings(next)) return null;
  const currentPrice = current.items[0].price;
  const nextPrice = next.items[0].price;
  const qty = item.quantity ?? 1;
  const from = PAID_ORGANIZATION_PLAN_KEYS.filter((k) => testPriceIdFor(k) === item.price.id);
  const to = next.metadata?.canonical_plan_key;
  const toRank = paidOrganizationPlanRank(to);
  if (from.length !== 1 || !to || toRank < 0 || toRank >= paidOrganizationPlanRank(from[0]) ||
      testPriceIdFor(to) !== idOfPrice(nextPrice) || idOfPrice(currentPrice) !== item.price.id ||
      (current.items[0].quantity ?? 1) !== qty || (next.items[0].quantity ?? 1) !== qty ||
      !isDeepStrictEqual(current.metadata ?? {}, sub.metadata ?? {}) ||
      !isDeepStrictEqual(next.metadata, { ...sub.metadata, canonical_plan_key: to, plan_key: to }) ||
      next.description !== planDescription(to) || (current.description != null && current.description !== planDescription(from[0]))) return null;
  const currentAmount = monthlyNetPrice(item.price, sub.livemode);
  const nextAmount = monthlyNetPrice(nextPrice, sub.livemode);
  if (currentAmount === null || nextAmount === null || nextAmount >= currentAmount ||
      typeof nextPrice === "string" || !("product" in nextPrice)) return null;
  const productId = (price: Stripe.Price) => typeof price.product === "string" ? price.product : price.product.id;
  if (!productId(item.price) || productId(item.price) !== productId(nextPrice)) return null;
  if ((sub.metadata.canonical_plan_key && sub.metadata.canonical_plan_key !== from[0]) ||
      (sub.metadata.plan_key && sub.metadata.plan_key !== from[0])) return null;

  // A future coupon, tax override or trial is its own commitment. The writer
  // only carries the current applied discounts and tax settings to the next tier.
  const carry = (p: SchedulePhase) => downgradePhaseCarryOver({
    phase: p as unknown as CurrentSchedulePhase, subscriptionStatus: "active", subscriptionTrialEnd: null, nowSec: now,
  });
  const a = carry(current), b = carry(next);
  if (!a.ok || !b.ok || next.trial_end != null ||
      (next.billing_cycle_anchor != null && next.billing_cycle_anchor !== "automatic")) return null;
  const nextSettings = { ...b.current };
  delete nextSettings.billing_cycle_anchor;
  if (!isDeepStrictEqual(a.next, nextSettings)) return null;
  return { planKey: to, priceId: idOfPrice(nextPrice), effectiveAt: new Date(next.start_date * 1000).toISOString() };
}

function inspectPlanChange(observed: PlanSnapshot, input: Pick<ChangeSubscriptionPlanInput, "direction" | "planKey" | "priceId">) {
  if (!observed.schedule) {
    return input.direction === "keep" ? { kind: "same_plan" } as const : { kind: "changeable", pending: null } as const;
  }
  const pending = canonicalPendingDowngrade(observed);
  if (!pending) return { kind: "plan_schedule_unrecognized" } as const;
  if (input.direction === "upgrade") return { kind: "pending_downgrade_requires_keep" } as const;
  if (input.planKey === pending.planKey && input.priceId === pending.priceId) {
    return { kind: "scheduled", effectiveAt: pending.effectiveAt } as const;
  }
  return { kind: "changeable", pending: {
    scheduleId: observed.schedule.id, priceId: pending.priceId, effectiveAt: pending.effectiveAt,
    quantity: observed.item.quantity ?? 1,
  } } as const;
}

function isMigratedCurrentPhase({ schedule, sub, item }: PlanSnapshot): boolean {
  if (!schedule || schedule.phases.length !== 1 || !inheritsBillingDefaults(sub, schedule.default_settings)) return false;
  const [phase] = schedule.phases;
  const now = Math.floor(Date.now() / 1000);
  return phase.start_date === schedule.current_phase?.start_date && phase.start_date <= now &&
    phase.end_date === schedule.current_phase?.end_date && phase.end_date === item.current_period_end && phase.end_date > now &&
    !hasCustomPhaseSettings(phase) && idOfPrice(phase.items[0].price) === item.price.id &&
    (phase.items[0].quantity ?? 1) === (item.quantity ?? 1);
}

/** The subscription read expands only phase-item prices. Compare the entire
 * schedule with its creation event after normalizing that one expansion. */
function unexpandedSchedule(schedule: Stripe.SubscriptionSchedule) {
  return { ...schedule, phases: schedule.phases.map((p) => ({
    ...p, items: p.items.map((item) => ({ ...item, price: idOfPrice(item.price) })),
  })) };
}

async function resolvePlanChange(stripe: Stripe, observed: PlanSnapshot,
  input: Pick<ChangeSubscriptionPlanInput, "direction" | "planKey" | "priceId">, allowRecovery: boolean) {
  const inspected = inspectPlanChange(observed, input);
  const ordinary = { observed, inspected };
  const schedule = observed.schedule;
  if (!allowRecovery || inspected.kind !== "plan_schedule_unrecognized" || input.direction !== "downgrade" ||
      !schedule || !isMigratedCurrentPhase(observed)) return ordinary;

  // A single phase proves no ownership. Only the provider's original create
  // request can identify the interrupted order. An unrelated schedule, missing
  // permission or incomplete receipt never authorizes a write.
  const now = Math.floor(Date.now() / 1000);
  const from = PAID_ORGANIZATION_PLAN_KEYS.filter((key) => testPriceIdFor(key) === observed.item.price.id);
  if (from.length !== 1 || !Number.isSafeInteger(schedule.created) || schedule.created <= 0 || schedule.created > now) return ordinary;
  // Request and provider creation timestamps can straddle a billing bucket.
  // Both allowed keys still bind the same subscription, current tier and target;
  // the event itself must identify this exact schedule and its unchanged state.
  const creationKeys = [schedule.created, schedule.created - 600].map((second) =>
    planChangeIdempotencyKey({
      providerSubscriptionId: observed.sub.id, fromPlanKey: from[0], toPlanKey: input.planKey, nowMs: second * 1000,
    }) + "_schedule");
  const windowEnd = Math.min(now, schedule.created + 600);
  try {
    const page = await stripe.events.list({
      type: "subscription_schedule.created", created: { gte: schedule.created, lte: windowEnd }, limit: 100,
    }, { timeout: 8000, maxNetworkRetries: 1 });
    const creation = page.data.find((event) =>
      event.type === "subscription_schedule.created" && event.livemode === observed.sub.livemode &&
      event.created >= schedule.created && event.created <= windowEnd &&
      !!event.request?.id && creationKeys.includes(event.request.idempotency_key ?? "") &&
      event.data.object.id === schedule.id && event.data.object.object === "subscription_schedule");
    if (creation?.type !== "subscription_schedule.created" ||
        !isDeepStrictEqual(unexpandedSchedule(creation.data.object), unexpandedSchedule(schedule))) return ordinary;

    const latest = await readPlanChangeSubscription(stripe, observed.sub.id, observed.sub.livemode);
    if (!latest?.schedule || !unchangedPlanItem(observed.item, latest.item) || !isMigratedCurrentPhase(latest) ||
        !isDeepStrictEqual(unexpandedSchedule(creation.data.object), unexpandedSchedule(latest.schedule))) return ordinary;
    return { observed: latest, inspected: { kind: "changeable" as const, pending: {
      scheduleId: latest.schedule.id, priceId: latest.item.price.id,
      effectiveAt: new Date(latest.item.current_period_end * 1000).toISOString(), quantity: latest.item.quantity ?? 1,
    } } };
  } catch {
    return ordinary;
  }
}

function unchangedPlanItem(before: Stripe.SubscriptionItem, after: Stripe.SubscriptionItem): boolean {
  return after.id === before.id && after.price.id === before.price.id && after.quantity === before.quantity &&
    after.current_period_end === before.current_period_end;
}

/** Read Stripe's current invoice rather than the webhook's creation snapshot. */
async function readRenewalVat(stripe: Stripe, invoiceId: string, live: boolean) {
  const invoice = await stripe.invoices.retrieve(invoiceId, { expand: ["customer", "parent.subscription_details.subscription"] });
  if (invoice.id !== invoiceId || invoice.livemode !== live) return { kind: "retry" } as const;
  if (invoice.billing_reason !== "subscription_cycle" || invoice.collection_method !== "charge_automatically"
    || invoice.amount_due <= 0 || invoice.total <= 0 || (invoice.status === "draft" && invoice.amount_remaining === 0) || invoice.status === "void" || invoice.status === "uncollectible"
    || (invoice.status === "draft" && invoice.auto_advance === false)) return { kind: "unchanged" } as const;
  if (invoice.status === "draft" && invoice.auto_advance !== true) return { kind: "retry" } as const;
  if (!invoice.status || !Number.isSafeInteger(invoice.amount_due) || !Number.isSafeInteger(invoice.total)) return { kind: "retry" } as const;
  if (!invoice.issuer) return { kind: "retry" } as const;
  if (invoice.issuer.type !== "self" || invoice.on_behalf_of || invoice.customer_account) return { kind: "unchanged" } as const;
  const sub = invoice.parent?.subscription_details?.subscription;
  if (!sub || typeof sub === "string") return { kind: "retry" } as const;
  const meta = sub.metadata;
  if (meta.project !== STRIPE_METADATA_PROJECT || !meta.organization_id ||
    !PAID_ORGANIZATION_PLAN_KEYS.some((key) => key === meta.canonical_plan_key)) return { kind: "unchanged" } as const;
  const customer = invoice.customer;
  if (!customer || typeof customer === "string" || customer.deleted || customer.livemode !== live || sub.livemode !== live
    || (typeof sub.customer === "string" ? sub.customer : sub.customer.id) !== customer.id
    || customer.metadata.project !== STRIPE_METADATA_PROJECT || customer.metadata.billing_subject_type !== "organization"
    || customer.metadata.organization_id !== meta.organization_id) return { kind: "retry" } as const;
  const country = invoice.customer_shipping?.address?.country ?? invoice.customer_address?.country;
  if (!invoice.total_taxes?.some((tax) => tax.taxability_reason === "reverse_charge")) {
    if ((meta.org_tax_treatment === "reverse_charge" || invoice.customer_tax_ids?.some((id) => id.type === "eu_vat"))
      && (!invoice.total_taxes?.length || invoice.automatic_tax.status !== "complete")) {
      return { kind: "retry" } as const;
    }
    return { kind: "unchanged" } as const;
  }
  const ids = invoice.customer_tax_ids;
  const vat = ids?.length === 1 && ids[0].type === "eu_vat" ? parseEuVatNumber(ids[0].value) : null;
  const actualCountry = vat?.countryCode === "EL" ? "GR" : vat?.countryCode;
  const shipping = invoice.customer_shipping?.address?.country;
  // A reverse-charge component still needs review when its destination
  // is domestic or outside the EU, even if a saved VAT number is valid.
  const comparable = !!vat && !!country && country !== SELLER_COUNTRY && EU_COUNTRIES.has(country)
    && actualCountry === country && country === customer.address?.country
    && (!shipping || shipping === country) && invoice.customer_tax_exempt === "none"
    && customer.tax_exempt === "none" && invoice.automatic_tax.enabled && invoice.automatic_tax.status === "complete";
  return { kind: "candidate", status: invoice.status, mixedTax: invoice.total_taxes.some((tax) => tax.amount > 0),
    scope: { organizationId: meta.organization_id, customerId: customer.id, subscriptionId: sub.id, planKey: meta.canonical_plan_key },
    country, vat: comparable ? vat : null } as const;
}

export function createStripeProvider(): BillingProvider {
  const cfg = getBillingConfig();
  const live = cfg.state === "stripe_live";
  const testMode = !live;
  // Billing safety v1 (evidence): every object this adapter creates says which
  // Stripe environment it belongs to. metadata-core's constant predates live
  // mode and always said "test"; the adapter is the one place that KNOWS the
  // mode, so it stamps the truth (a live customer/session/subscription is
  // never labelled test).
  const environmentStamp = { environment: live ? "live" : "test", test_mode: String(testMode) };
  return {
    id: live ? "stripe_live" : "stripe_test",
    active: true,

    async createCheckoutSession(
      input: CheckoutSessionInput,
    ): Promise<CheckoutSessionResult> {
      try {
        const orgTax = input.organizationTax;
        if (PAID_ORGANIZATION_PLAN_KEYS.some((key) => key === input.planKey)
          && (!orgTax || !input.providerCustomerId || !input.organizationId || input.mode === "payment")) {
          return { ok: false, reason: "checkout_unavailable" };
        }
        const metadata: Record<string, string> = {
          ...(input.metadata ?? { plan_key: input.planKey }),
          ...(orgTax ? {
            org_tax_policy: "1", org_tax_binding: orgTax.binding.digest, billing_operation_id: orgTax.operationId,
            org_tax_treatment: orgTax.binding.treatment,
            ...(orgTax.binding.checkedAt ? { org_vies_checked_at: orgTax.binding.checkedAt } : {}),
          } : {}),
          ...environmentStamp,
        };
        // OI-197 step 9: a ONE-TIME purchase (a person's add-on whose catalogue
        // billing is "one_time"). Its own parameter set; the subscription
        // session below is untouched and stays the default for every caller
        // that sends no mode (every organization plan).
        if (input.mode === "payment") {
          // A one-time payment has no subscription and therefore no trial.
          if (typeof input.trialPeriodDays === "number" && input.trialPeriodDays > 0) {
            return { ok: false, reason: "trial_not_allowed_for_one_time" };
          }
          const session = await client().checkout.sessions.create(
            {
              mode: "payment",
              line_items: [{ price: input.priceId, quantity: 1 }],
              client_reference_id: input.clientReferenceId,
              customer: input.providerCustomerId ?? undefined,
              customer_email: input.providerCustomerId
                ? undefined
                : (input.customerEmail ?? undefined),
              // Without a stored customer, Stripe must still create one so the
              // refund / dispute of this payment links to a customer.
              ...(input.providerCustomerId ? {} : { customer_creation: "always" as const }),
              success_url: input.successUrl,
              cancel_url: input.cancelUrl,
              automatic_tax: { enabled: true },
              billing_address_collection: "required",
              ...(input.buyerType === "consumer" ? {} : { tax_id_collection: { enabled: true } }),
              ...(input.providerCustomerId
                ? { customer_update: { address: "auto", name: "auto" } }
                : {}),
              metadata,
              // The same canonical metadata on the payment (refund / dispute
              // forensics) and on the post-payment invoice (the receipt).
              payment_intent_data: { metadata },
              invoice_creation: { enabled: true, invoice_data: { metadata } },
              ...(input.expiresAt ? { expires_at: input.expiresAt } : {}),
            },
            input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined,
          );
          if (!session.url) return { ok: false, reason: "no_session_url" };
          return { ok: true, url: session.url, sessionId: session.id, testMode };
        }
        // 14-day trial (owner decision): the hosted page must say that the card
        // is charged the price after the trial. The figure is READ from the
        // Stripe price that will bill — if it cannot be read, no trial session
        // is created (fail closed), never a trial with an unstated charge.
        const trialDays = input.trialPeriodDays;
        // One Stripe product carries all three prices (owner decision), so the
        // product name alone does not say which plan is bought: the plan is
        // named beside the pay button and on the subscription.
        const planLine = planDescription(input.planKey);
        const submitMessages: string[] = planLine ? [planLine] : [];
        let trialFields: Partial<Stripe.Checkout.SessionCreateParams> = {};
        let trialSubscriptionData: Stripe.Checkout.SessionCreateParams.SubscriptionData = {};
        if (typeof trialDays === "number" && trialDays > 0) {
          const price = await client().prices.retrieve(input.priceId);
          if (typeof price.unit_amount !== "number" || !price.currency) {
            return { ok: false, reason: "trial_price_unreadable" };
          }
          trialFields = {
            payment_method_collection: "always",
          };
          submitMessages.push(
            trialConsentText({
              days: trialDays,
              unitAmountCents: price.unit_amount,
              currency: price.currency,
              interval: price.recurring?.interval ?? null,
            }),
          );
          trialSubscriptionData = {
            trial_period_days: trialDays,
            // No card on file at trial end → the subscription ends; it never
            // silently continues unpaid.
            trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
          };
        }
        const session = await client().checkout.sessions.create(
          {
            mode: "subscription",
            line_items: [{ price: input.priceId, quantity: 1 }],
            client_reference_id: input.clientReferenceId,
            // Reuse the stored customer when we have one; fall back to
            // email prefill for first-time checkouts without a mapping.
            customer: input.providerCustomerId ?? undefined,
            customer_email: input.providerCustomerId
              ? undefined
              : (input.customerEmail ?? undefined),
            success_url: input.successUrl,
            cancel_url: input.cancelUrl,
            // VAT (owner decision 2026-09-05: price is tax-EXCLUSIVE, Stripe Tax
            // computes it by the customer's country — EU B2B reverse charge via
            // the collected VAT id). Without `automatic_tax` the dashboard's
            // Tax setting is inert for Checkout. Address is required for the
            // computation; a reused customer must allow Stripe to store it.
            automatic_tax: { enabled: true },
            billing_address_collection: "required",
            // OI-197: a consumer (B2C) has no VAT id to collect; every
            // business checkout (no buyerType) keeps collecting it.
            ...(orgTax ? { tax_id_collection: { enabled: false } }
              : input.buyerType === "consumer" ? {} : { tax_id_collection: { enabled: true } }),
            // Terms v4 5.5: an organization gives its company name at payment.
            // Required (`optional` stays false), so the invoice names the company.
            // Hosted page only; saved to the customer through customer_update.name.
            ...(orgTax ? { name_collection: { business: { enabled: true, optional: false } } } : {}),
            ...(input.providerCustomerId
              ? { customer_update: { address: orgTax?.binding.useSavedAddress ? "never" : "auto", name: "auto" } }
              : {}),
            metadata,
            // The SAME canonical metadata rides on the subscription object, so
            // customer.subscription.* events carry owner/plan/org linkage even
            // when they arrive before (or without) the session event.
            subscription_data: {
              metadata,
              ...(planLine ? { description: planLine } : {}),
              ...trialSubscriptionData,
            },
            ...trialFields,
            ...(submitMessages.length > 0
              ? { custom_text: { submit: { message: submitMessages.join(". ") } } }
              : {}),
            // Billing safety v1: the hosted session dies with the server-side
            // checkout operation's window — at most one payable session per
            // subject + plan at any instant.
            ...(input.expiresAt ? { expires_at: input.expiresAt } : {}),
          },
          input.idempotencyKey
            ? { idempotencyKey: input.idempotencyKey }
            : undefined,
        );
        if (!session.url) return { ok: false, reason: "no_session_url" };
        return { ok: true, url: session.url, sessionId: session.id, testMode };
      } catch (e) {
        return { ok: false, reason: reasonFrom(e), ...(isIdempotencyMismatch(e) ? { idempotencyMismatch: true } : {}) };
      }
    },

    async reviewOrganizationRenewalVat(input) {
      if (input.testMode !== testMode) return "retry";
      try {
        const stripe = client();
        const read = () => readRenewalVat(stripe, input.invoiceId, live);
        const first = await read();
        if (first.kind !== "candidate") return first.kind;
        if (!await input.matchesOrganization(first.scope)) return "retry";

        // On drafts the invoice's tax IDs mirror the customer's. Reconcile
        // the one exact, mode-bound saved ID before asking VIES about it.
        const ids = await stripe.customers.listTaxIds(first.scope.customerId, { limit: 2 });
        const id = ids.data[0];
        if (ids.has_more || ids.data.some((taxId) => {
          const owner = taxId.customer ?? taxId.owner?.customer;
          return taxId.livemode !== live || (typeof owner === "string" ? owner : owner?.id) !== first.scope.customerId;
        })) return "retry";
        const saved = id?.type === "eu_vat" ? parseEuVatNumber(id.value) : null;
        const sameId = ids.data.length === 1 && first.vat && saved?.countryCode === first.vat.countryCode && saved?.number === first.vat.number;
        const valid = sameId && first.vat && await createViesLookup()(first.vat) === "valid";
        const current = await read();
        if (!isDeepStrictEqual(current, first)) return "retry";
        if (valid) return first.status === "draft" ? "verified" : "unchanged";

        // Write the existing operator review BEFORE a hold. If a Stripe
        // response is lost, the invoice still has a durable recovery path.
        await input.queueReview();
        // A separately taxed supply does not validate the reverse-charge
        // component. Leave all invoice lines intact and pause only this draft.
        if (first.status !== "draft") return "review_only";
        const beforeHold = await read();
        if (!isDeepStrictEqual(beforeHold, first)) return "retry";
        // collection_method can only be updated on a draft (pinned Stripe SDK).
        // Repeat its proven value in the same request as the invoice-only hold.
        const updated = await stripe.invoices.update(input.invoiceId, {
          auto_advance: false, collection_method: "charge_automatically",
        }, {
          idempotencyKey: "renewal-vat-hold-" + input.invoiceId,
        });
        if (updated.id !== input.invoiceId || updated.livemode !== live || updated.status !== "draft" || updated.auto_advance !== false) return "retry";
        const confirmed = await stripe.invoices.retrieve(input.invoiceId);
        return confirmed.id === input.invoiceId && confirmed.livemode === live && confirmed.status === "draft"
          && confirmed.auto_advance === false ? "held" : "retry";
      } catch {
        return "retry";
      }
    },

    async prepareOrganizationCheckoutTax(input) {
      try {
        const stripe = client();
        const customerId = input.customerId;
        let checkedOpenSessions = input.readOnly;
        return await prepareOrganizationTax(input, {
          read: async () => {
            const customer = await stripe.customers.retrieve(customerId);
            if (customer.id !== customerId || customer.deleted || customer.livemode !== live || customer.metadata.project !== STRIPE_METADATA_PROJECT
              || customer.metadata.organization_id !== input.organizationId || customer.metadata.billing_subject_type !== "organization") {
              throw new Error("unbound billing customer");
            }
            if (!checkedOpenSessions) {
              // An open hosted URL can still pay using this customer's saved
              // tax profile. A fresh operation cannot change it underneath it.
              const open = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 1 });
              if (open.has_more || open.data.length) throw new Error("customer has an open checkout");
              checkedOpenSessions = true;
            }
            const list = await stripe.customers.listTaxIds(customerId, { limit: 100 });
            if (list.has_more || list.data.some((id) => {
              const owner = id.customer ?? id.owner?.customer;
              return (typeof owner === "string" ? owner : owner?.id) !== customerId || id.livemode !== live;
            })) {
              throw new Error("incomplete customer tax profile");
            }
            return { address: customer.address ?? null, shipping: customer.shipping?.address ?? null, exemption: customer.tax_exempt ?? null,
              taxIds: list.data.map((id) => ({ id: id.id, type: id.type, value: id.value, status: id.verification?.status ?? null })) };
          },
          saveAddress: async (address) => {
            await stripe.customers.update(customerId, { address: {
              country: address.country!, line1: address.line1!,
              ...(address.line2 !== undefined && { line2: address.line2 ?? "" }),
              ...(address.city !== undefined && { city: address.city ?? "" }),
              ...(address.postal_code !== undefined && { postal_code: address.postal_code ?? "" }),
              ...(address.state !== undefined && { state: address.state ?? "" }),
            }, tax: { validate_location: "immediately" } });
          },
          attachVat: async (value) => {
            await stripe.customers.createTaxId(customerId, { type: "eu_vat", value },
              { idempotencyKey: "org-vat-" + input.operationId });
          },
          removeVat: async (id) => { await stripe.customers.deleteTaxId(customerId, id); },
        }, createViesLookup());
      } catch {
        // Provider errors can contain the address or VAT number.
        return { ok: false, reason: "checkout_unavailable" };
      }
    },

    async resumeOrganizationCheckout(input) {
      try {
        const sessions = client().checkout.sessions;
        let sessionId = input.sessionId;
        if (!sessionId) {
          // The provider may have created the session before its local ID was
          // attached. Never guess from a customer's latest order.
          const open = await sessions.list({ customer: input.customerId, status: "open", limit: 2 });
          const candidate = open.data[0];
          if (open.has_more || open.data.length !== 1 || candidate?.metadata?.org_tax_policy !== "1"
            || candidate.metadata.billing_operation_id !== input.operationId) return { ok: false, reason: "checkout_unavailable" };
          sessionId = candidate.id;
        }
        const session = await sessions.retrieve(sessionId);
        if (session.id !== sessionId || session.customer !== input.customerId || session.mode !== "subscription"
          || session.livemode !== live || session.metadata?.project !== STRIPE_METADATA_PROJECT
          || session.metadata.organization_id !== input.organizationId || session.metadata.plan_key !== input.planKey) {
          return { ok: false, reason: "checkout_unavailable" };
        }
        if (!input.sessionId && (session.metadata.org_tax_policy !== "1" || session.metadata.billing_operation_id !== input.operationId)) {
          return { ok: false, reason: "checkout_unavailable" };
        }
        if (session.status === "complete") return { ok: true, state: "complete" };
        if (session.status === "expired") return { ok: true, state: "expired" };
        if (session.status !== "open" || !session.url) return { ok: false, reason: "checkout_unavailable" };
        if (input.digest && session.metadata.org_tax_policy === "1"
          && session.metadata.billing_operation_id === input.operationId && session.metadata.org_tax_binding === input.digest) {
          return { ok: true, state: "open", url: session.url, sessionId: session.id };
        }
        // A bookmarked old URL must also stop working. Release the local
        // operation only after Stripe confirms that this scoped Session expired.
        const expired = await sessions.expire(session.id);
        return expired.id === session.id && expired.status === "expired"
          ? { ok: true, state: "expired" } : { ok: false, reason: "checkout_unavailable" };
      } catch {
        return { ok: false, reason: "checkout_unavailable" };
      }
    },

    async resumeCheckoutSession(sessionId: string) {
      try {
        const session = await client().checkout.sessions.retrieve(sessionId, {}, { timeout: 8000, maxNetworkRetries: 1 });
        if (session.status === "open" && session.url) return { ok: true as const, state: "open" as const, url: session.url };
        // "expired" releases a double-payment guard: only Stripe's own word counts.
        if (session.status !== "complete" && session.status !== "expired") return { ok: false as const, reason: "session_state_unknown" };
        return { ok: true as const, state: session.status };
      } catch (e) {
        return { ok: false as const, reason: reasonFrom(e) };
      }
    },

    async cancelSubscriptionAtPeriodEnd(providerSubscriptionId: string) {
      try {
        const stripe = client();
        const sub = await stripe.subscriptions.retrieve(providerSubscriptionId);
        if (sub.status === "canceled" || sub.cancel_at_period_end) return { ok: true as const };
        // Once per subscription: what a manager resumed afterwards stays theirs.
        if (sub.metadata?.starter_cancelled === "1") return { ok: false as const, reason: "already_cancelled_once" };
        // A scheduled downgrade owns the subscription's end: release it first.
        const scheduleId = typeof sub.schedule === "string" ? sub.schedule : (sub.schedule?.id ?? null);
        if (scheduleId) await stripe.subscriptionSchedules.release(scheduleId);
        await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true, metadata: { starter_cancelled: "1" } });
        return { ok: true as const };
      } catch (e) {
        return { ok: false as const, reason: reasonFrom(e) };
      }
    },

    // FN-7.31: money first, end second. If anything fails, the subscription is
    // still there and the person can press again. Success needs proof for EVERY
    // invoice: paid money went back, or nobody paid and nobody still can.
    // No fixed idempotency key: it would replay a refusal for a day.
    async withdrawConsumerSubscription(input) {
      const not = (reason: string) => ({ ok: false as const, reason });
      try {
        const stripe = client();
        const sub = await stripe.subscriptions.retrieve(input.providerSubscriptionId);
        const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
        if (sub.livemode !== live || customerId !== input.customerId || sub.metadata?.owner_id !== input.ownerId ||
          sub.metadata?.organization_id || !isPersonAddOnKey(sub.metadata?.canonical_plan_key)) {
          return not("not_a_person_purchase");
        }
        // Every status: an unpaid invoice may still be paid after today.
        const invoices = await stripe.invoices.list({ subscription: sub.id, limit: 100 });
        if (invoices.has_more) return not("too_many_invoices");
        // Stripe makes an invoice with the subscription: none proves nothing.
        if (invoices.data.length === 0) return not("no_invoice");

        const intentsOf = async (invoiceId: string, status?: "paid") => {
          const list = await stripe.invoicePayments.list({ invoice: invoiceId, ...(status ? { status } : {}), limit: 100 });
          const ids = list.data.map((p) =>
            typeof p.payment.payment_intent === "string" ? p.payment.payment_intent : p.payment.payment_intent?.id);
          return list.has_more || ids.some((id) => !id) ? null : (ids as string[]);
        };
        const refundsOf = async (paymentIntentId: string) => {
          const list = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
          const sum = (status: string) => list.data.reduce((n, r) => n + (r.status === status ? r.amount : 0), 0);
          return { done: sum("succeeded"), moving: sum("pending") };
        };

        let refunded = false;
        let refundMoving = false;
        // The first thing that is not settled. The rest is still refunded.
        let left: string | null = null;
        for (const invoice of invoices.data) {
          if (invoice.total <= 0 && invoice.amount_paid <= 0) continue;

          if (invoice.status === "open" || invoice.status === "uncollectible" || invoice.status === "void") {
            const intents = await intentsOf(invoice.id);
            let unpaid = intents !== null && invoice.amount_paid <= 0;
            for (const id of intents ?? []) {
              // Only these states prove that nothing was and nothing is being
              // taken; processing, held or just paid do not.
              const { status } = await stripe.paymentIntents.retrieve(id);
              unpaid &&= status === "canceled" || status === "requires_payment_method" ||
                status === "requires_confirmation" || status === "requires_action";
            }
            // Voided, it can never be charged. Stripe refuses if it was just paid.
            if (!unpaid) left ??= "payment_not_settled";
            else if (invoice.status !== "void" && (await stripe.invoices.voidInvoice(invoice.id)).status !== "void") left ??= "invoice_not_voided";
            continue;
          }
          // A draft is charged later; anything else is not understood.
          if (invoice.status !== "paid") {
            left ??= "invoice_not_final";
            continue;
          }

          // Paid, but not all of it by a payment we can trace (a credit
          // balance, a payment outside Stripe): an operator's case.
          const intents = await intentsOf(invoice.id, "paid");
          if (!intents || intents.length === 0 || invoice.amount_paid < invoice.total) {
            left ??= "payment_not_found";
            continue;
          }
          for (const id of intents) {
            const intent = await stripe.paymentIntents.retrieve(id, { expand: ["latest_charge"] });
            const charge = intent.latest_charge;
            if (!charge || typeof charge === "string" || charge.amount_captured <= 0) {
              left ??= "payment_not_found";
              continue;
            }
            let back = await refundsOf(id);
            if (back.done + back.moving < charge.amount_captured) {
              // No amount = everything not refunded yet, to the card that paid.
              await stripe.refunds.create({
                payment_intent: id, reason: "requested_by_customer",
                metadata: { lm_purpose: WITHDRAWAL_REFUND_PURPOSE, lm_subscription_id: sub.id },
              }).catch((e: unknown) => {
                // Two presses at once: the other one made it. Counted below.
                if ((e as { code?: unknown } | null)?.code !== "charge_already_refunded") throw e;
              });
              back = await refundsOf(id);
            }
            if (back.done + back.moving < charge.amount_captured) left ??= "refund_not_accepted";
            refundMoving ||= back.moving > 0;
            refunded = true;
          }
        }
        if (left) return not(left);
        // Read again: voiding the first invoice can already have ended it.
        const { status } = await stripe.subscriptions.retrieve(sub.id);
        if (status !== "canceled" && status !== "incomplete_expired") {
          await stripe.subscriptions.cancel(sub.id, { invoice_now: false, prorate: false });
        }
        return refundMoving ? not("refund_processing") : { ok: true, refunded };
      } catch (e) {
        return not(reasonFrom(e));
      }
    },

    async retrieveCustomerContact(customerId: string) {
      try {
        const c = await client().customers.retrieve(customerId, {}, { timeout: 8000, maxNetworkRetries: 1 });
        if (c.deleted) return { ok: false as const, reason: "customer_deleted" };
        return { ok: true as const, email: c.email ?? null, metadata: { ...(c.metadata ?? {}) } };
      } catch (e) {
        return { ok: false as const, reason: reasonFrom(e) };
      }
    },

    async updateCustomerContact(input: { customerId: string; email: string; contactId: string }) {
      try {
        await client().customers.update(
          input.customerId,
          {
            email: input.email,
            metadata: { billing_contact_id: input.contactId, billing_contact_email: input.email },
          },
          { timeout: 8000, maxNetworkRetries: 1 },
        );
        return { ok: true };
      } catch {
        return { ok: false };
      }
    },

    async listPaidInvoices(input: { createdSinceUnix: number; startingAfter?: string }): Promise<ListCustomerInvoicesResult> {
      try {
        const page = await client().invoices.list(
          {
            status: "paid",
            created: { gte: input.createdSinceUnix },
            limit: 100,
            ...(input.startingAfter ? { starting_after: input.startingAfter } : {}),
          },
          { timeout: 15000, maxNetworkRetries: 1 },
        );
        return {
          ok: true,
          invoices: page.data.map((inv) => inv as unknown as Record<string, unknown>),
          hasMore: page.has_more === true,
        };
      } catch (e) {
        return { ok: false, reason: reasonFrom(e) };
      }
    },

    async createCustomer(
      input: CreateCustomerInput,
    ): Promise<CreateCustomerResult> {
      try {
        const customer = await client().customers.create(
          {
            email: input.email ?? undefined,
            metadata: { ...input.metadata, ...environmentStamp },
          },
          // One customer per profile — a retry must not mint a second one.
          // A per-subject customer (OI-197 step 7) brings its own key.
          { idempotencyKey: input.idempotencyKey ?? `cus1_${input.ownerId}` },
        );
        return { ok: true, customerId: customer.id, testMode };
      } catch (e) {
        return { ok: false, reason: reasonFrom(e) };
      }
    },

    async createPortalSession(
      input: PortalSessionInput,
    ): Promise<PortalSessionResult> {
      try {
        const stripe = client();
        // Keep account management independent of the new-sales switch.
        // Changes to verified fiscal details follow the correction path (§6.4).
        const organization = input.scope !== "profile";
        let configuration: string | undefined;
        if (organization) {
          const page = await stripe.billingPortal.configurations.list(
            { active: true, limit: 100 }, { timeout: 5000, maxNetworkRetries: 1 },
          );
          const scoped = page.data.filter(c => c.metadata?.labourmarket_portal === "organization_vat_v1");
          // Never use an ambiguous config, an editable default or a public login link.
          if (page.has_more !== false || scoped.length !== 1 || page.data.some(c => c.login_page?.enabled !== false)) {
            return { ok: false, reason: "portal_configuration_unavailable" };
          }
          const eligible = scoped[0];
          const f = eligible?.features;
          const edits = f?.customer_update;
          const pause = (f as { subscription_pause?: { enabled: boolean } } | undefined)?.subscription_pause;
          if (!eligible?.id || eligible.active !== true || eligible.is_default !== false ||
            eligible.livemode !== live || eligible.application !== null ||
            !edits?.enabled || !Array.isArray(edits.allowed_updates) ||
            !edits.allowed_updates.includes("email") || !edits.allowed_updates.includes("name") ||
            edits.allowed_updates.some(x => !["email", "name", "phone"].includes(x)) ||
            f?.subscription_update?.enabled !== false || (pause && pause.enabled !== false) ||
            f?.subscription_cancel?.enabled !== true ||
            f.subscription_cancel.mode !== "at_period_end" ||
            f.subscription_cancel.proration_behavior !== "none" ||
            f.invoice_history?.enabled !== true || f.payment_method_update?.enabled !== true) {
            return { ok: false, reason: "portal_configuration_unavailable" };
          }
          configuration = eligible.id;
        }
        const session = await stripe.billingPortal.sessions.create({
          customer: input.customerId,
          return_url: input.returnUrl,
          ...(configuration ? { configuration } : {}),
        });
        if (!session.url) return { ok: false, reason: "no_session_url" };
        const issued = typeof session.configuration === "string" ? session.configuration : session.configuration?.id;
        if (session.customer !== input.customerId || session.livemode !== live || (organization && issued !== configuration)) {
          return { ok: false, reason: "portal_session_mismatch" };
        }
        return { ok: true, url: session.url };
      } catch {
        return { ok: false, reason: "portal_unavailable" };
      }
    },

    // READ-ONLY (registry 7.20): the invoices the account billing section
    // lists for an organization's billing managers. Bounded (one page, a
    // short timeout, one retry) because it runs while the account page
    // renders; a failure is reported, never turned into an empty list.
    async listCustomerInvoices(
      providerCustomerId: string,
    ): Promise<ListCustomerInvoicesResult> {
      try {
        const page = await client().invoices.list(
          { customer: providerCustomerId, limit: 100 },
          { timeout: 8000, maxNetworkRetries: 1 },
        );
        return {
          ok: true,
          invoices: page.data.map((inv) => inv as unknown as Record<string, unknown>),
          hasMore: page.has_more === true,
        };
      } catch (e) {
        // A missing linked customer leaves its invoice history unknown.
        return { ok: false, reason: reasonFrom(e) };
      }
    },

    async readCommittedPlanChange(input) {
      try {
        const stripe = client();
        const observed = await readPlanChangeSubscription(stripe, input.providerSubscriptionId, live);
        if (!observed || observed.item.price.id !== input.currentPriceId) return { kind: "unverified" };
        const committed = (await resolvePlanChange(stripe, observed, input, input.allowRecovery)).inspected;
        return input.direction === "upgrade" && committed.kind === "changeable"
          ? { ...committed, upgradeSubject: upgradeTaxSubject(observed) } : committed;
      } catch {
        return { kind: "unverified" };
      }
    },

    // PLAN CHANGE (OI-189) between paid organization plans, on the ONE
    // existing subscription — never a second subscription. The canonical
    // metadata moves with the price, so the signed customer.subscription.updated
    // event re-points the local row's plan_key (webhook-core); this call
    // writes nothing locally and grants nothing by itself.
    //   upgrade   → subscriptions.update now; proration = Stripe's default
    //               (no proration_behavior is sent). A previously scheduled downgrade
    //               must be undone explicitly, before an upgrade can be requested.
    //   downgrade → a subscription schedule: the current phase keeps today's
    //               price to the period end, the next phase carries the
    //               smaller plan (and its metadata); then the schedule
    //               releases and the subscription simply continues.
    //   keep      → the current plan chosen again: a pending downgrade
    //               schedule is released, so the subscription continues on
    //               today's plan; with nothing pending → no_pending_change.
    async changeSubscriptionPlan(
      input: ChangeSubscriptionPlanInput,
    ): Promise<ChangeSubscriptionPlanResult> {
      try {
        const stripe = client();
        // Re-read after the route's terms preflight and directly before any
        // change. An attached cancellation or pending payment belongs to the buyer.
        const initial = await readPlanChangeSubscription(stripe, input.providerSubscriptionId, live);
        if (!initial || initial.item.price.id !== input.currentPriceId) {
          return { ok: false, reason: "plan_change_conflict" };
        }
        const { observed, inspected } = await resolvePlanChange(stripe, initial, input, true);
        const { sub, item } = observed;
        let schedule = observed.schedule;
        const quantity = item.quantity ?? 1;
        const currentMeta: Record<string, string> = { ...(sub.metadata ?? {}) };
        const nextMeta: Record<string, string> = {
          ...currentMeta,
          canonical_plan_key: input.planKey,
          plan_key: input.planKey,
        };
        if (inspected.kind === "plan_schedule_unrecognized" || inspected.kind === "pending_downgrade_requires_keep") {
          return { ok: false, reason: inspected.kind };
        }
        if (input.expectedPending !== undefined && inspected.kind === "changeable" &&
            !isDeepStrictEqual(input.expectedPending, inspected.pending)) return { ok: false, reason: "plan_change_conflict" };
        if (inspected.kind === "scheduled") {
          return { ok: true, effective: "period_end", effectiveAt: inspected.effectiveAt };
        }
        if (input.direction === "keep") {
          if (!schedule) return { ok: false, reason: "no_pending_change" };
          await stripe.subscriptionSchedules.release(schedule.id, { preserve_cancel_date: true }, {
            idempotencyKey: `${input.idempotencyKey}_release`,
          });
          return { ok: true, effective: "now", effectiveAt: null };
        }

        if (input.direction === "upgrade") {
          if (!input.upgradeTax || !isDeepStrictEqual(upgradeTaxSubject(observed), input.upgradeTax.subject)) {
            return { ok: false, reason: "billing_tax_correction_required" };
          }
          try {
            if (!await input.upgradeTax.confirmCurrent()) return { ok: false, reason: "billing_tax_verification_unavailable" };
          } catch {
            return { ok: false, reason: "billing_tax_verification_unavailable" };
          }
          await stripe.subscriptions.update(
            sub.id,
            { items: [{ id: item.id, price: input.priceId }], metadata: nextMeta, ...describe(input.planKey) },
            { idempotencyKey: input.idempotencyKey },
          );
          return { ok: true, effective: "now", effectiveAt: null };
        }

        if (!schedule) {
          const created = await stripe.subscriptionSchedules.create(
            { from_subscription: sub.id },
            { idempotencyKey: `${input.idempotencyKey}_schedule` },
          );
          // Stripe requires separate create/update calls for an existing
          // subscription. Confirm the new schedule still owns this period.
          const latest = await readPlanChangeSubscription(stripe, sub.id, live);
          if (!latest || latest.schedule?.id !== created.id || !unchangedPlanItem(item, latest.item)) {
            return { ok: false, reason: "plan_change_conflict" };
          }
          // A freshly attached schedule contains the migrated current phase
          // only. Never replace a future phase installed by another writer.
          if (!isMigratedCurrentPhase(latest)) {
            return { ok: false, reason: "plan_schedule_unrecognized" };
          }
          schedule = latest.schedule;
        }
        const phase = schedule.current_phase ?? null;
        const currentPhase = (schedule.phases ?? []).find(
          (p) => phase !== null && p.start_date === phase.start_date,
        );
        if (!phase || !currentPhase || phase.end_date !== item.current_period_end ||
            currentPhase.end_date !== item.current_period_end || phase.end_date <= Math.floor(Date.now() / 1000)) {
          return { ok: false, reason: "plan_change_conflict" };
        }
        // S3 (review of #4056): the current phase goes back with its trial,
        // automatic tax, tax rates, discounts and billing-cycle anchor; a
        // trialing subscription whose trial end is unknown is refused.
        const carry = downgradePhaseCarryOver({
          phase: currentPhase as unknown as CurrentSchedulePhase,
          subscriptionStatus: sub.status,
          subscriptionTrialEnd: typeof sub.trial_end === "number" ? sub.trial_end : null,
          nowSec: Math.floor(Date.now() / 1000),
        });
        if (!carry.ok) return { ok: false, reason: carry.reason };
        await stripe.subscriptionSchedules.update(
          schedule.id,
          {
            // Preserve the schedule termination behavior even if another writer changes it.
            phases: [
              {
                items: [{ price: typeof item.price === "string" ? item.price : item.price.id, quantity }],
                start_date: currentPhase.start_date,
                end_date: currentPhase.end_date,
                metadata: currentMeta,
                ...carry.current,
              },
              {
                items: [{ price: input.priceId, quantity }],
                duration: { interval: "month", interval_count: 1 },
                metadata: nextMeta,
                ...describe(input.planKey),
                ...carry.next,
              },
            ],
          } as Stripe.SubscriptionScheduleUpdateParams,
          { idempotencyKey: input.idempotencyKey },
        );
        return {
          ok: true,
          effective: "period_end",
          effectiveAt: new Date(currentPhase.end_date * 1000).toISOString(),
        };
      } catch (e) {
        return { ok: false, reason: reasonFrom(e) };
      }
    },

    async constructWebhookEvent(
      payload: string,
      signature: string,
    ): Promise<BillingWebhookEvent> {
      // Throws on an invalid/forged signature — business logic never runs
      // without a verified webhook secret.
      const event = client().webhooks.constructEvent(
        payload,
        signature,
        requireStripeWebhookSecret(),
      );
      return {
        id: event.id,
        type: event.type,
        testMode: event.livemode === false,
        created: event.created,
        object: (event.data?.object ?? {}) as unknown as Record<string, unknown>,
        previousAttributes:
          (event.data as { previous_attributes?: Record<string, unknown> } | undefined)?.previous_attributes ?? null,
      };
    },

    // ── READ-ONLY provider views (billing safety v1) ──────────────────────
    // Consulted by checkout admission (is the local "blocking" row still live
    // in Stripe?) and by reconciliation. Neither creates, updates, cancels or
    // charges anything — a missing object is an answer, not a failure.
    async retrieveSubscription(
      providerSubscriptionId: string,
    ): Promise<RetrieveSubscriptionResult> {
      try {
        const sub = await client().subscriptions.retrieve(providerSubscriptionId);
        return { ok: true, subscription: viewOf(sub) };
      } catch (e) {
        if (isResourceMissing(e)) return { ok: true, subscription: null };
        return { ok: false, reason: reasonFrom(e) };
      }
    },

    async retrieveSubscriptionRaw(
      providerSubscriptionId: string,
    ): Promise<RetrieveRawSubscriptionResult> {
      try {
        const sub = await client().subscriptions.retrieve(providerSubscriptionId);
        return {
          ok: true,
          object: sub as unknown as Record<string, unknown>,
          livemode: sub.livemode === true,
        };
      } catch (e) {
        if (isResourceMissing(e)) return { ok: true, object: null };
        return { ok: false, reason: reasonFrom(e), retryable: isTransient(e) };
      }
    },

    // FN-7.15: the configured price, read BEFORE a checkout session exists so
    // the route can refuse a price that disagrees with the plan catalogue.
    async retrievePrice(priceId: string): Promise<RetrievePriceResult> {
      try {
        const price = await client().prices.retrieve(priceId, {}, { timeout: 8000, maxNetworkRetries: 1 });
        return {
          ok: true,
          price: {
            id: price.id,
            unitAmountCents: typeof price.unit_amount === "number" ? price.unit_amount : null,
            currency: price.currency ?? null,
            interval: price.recurring?.interval ?? null,
            intervalCount: typeof price.recurring?.interval_count === "number" ? price.recurring.interval_count : null,
            taxBehavior: price.tax_behavior ?? null,
            active: price.active === true,
            livemode: price.livemode === true,
          },
        };
      } catch (e) {
        return { ok: false, reason: reasonFrom(e), ...(isPermissionError(e) ? { missingPermission: true } : {}) };
      }
    },

    async listCustomerSubscriptions(
      providerCustomerId: string,
    ): Promise<ListSubscriptionsResult> {
      try {
        const page = await client().subscriptions.list({
          customer: providerCustomerId,
          status: "all",
          limit: 100,
        });
        return { ok: true, subscriptions: page.data.map(viewOf) };
      } catch (e) {
        if (isResourceMissing(e)) return { ok: true, subscriptions: [] };
        return { ok: false, reason: reasonFrom(e) };
      }
    },

    // READ-ONLY (Stripe Tax evidence): a webhook payload never carries the
    // expand-only `total_details.breakdown`, nor the VAT id's verification —
    // both are read here. Never creates, updates or charges anything.
    async retrieveTaxEvidenceSources(input): Promise<TaxEvidenceSourcesResult> {
      try {
        let session: Record<string, unknown> | null = null;
        if (input.sessionId) {
          try {
            const s = await client().checkout.sessions.retrieve(input.sessionId, {
              expand: ["total_details.breakdown", "invoice"],
            });
            session = s as unknown as Record<string, unknown>;
          } catch (e) {
            if (!isResourceMissing(e)) throw e;
          }
        }
        let taxIds: Record<string, unknown>[] | null = null;
        if (input.customerId) {
          try {
            const page = await client().customers.listTaxIds(input.customerId, { limit: 100 });
            taxIds = page.data as unknown as Record<string, unknown>[];
          } catch (e) {
            if (!isResourceMissing(e)) throw e;
          }
        }
        return { ok: true, session, taxIds };
      } catch (e) {
        return { ok: false, reason: reasonFrom(e) };
      }
    },

    // READ-ONLY (OI-190 dispute hold): a dispute names its charge, not the
    // customer — this read links the two. A missing charge is an answer.
    async retrieveChargeCustomer(chargeId: string): Promise<RetrieveChargeCustomerResult> {
      try {
        const stripe = client();
        const charge = await stripe.charges.retrieve(chargeId);
        const c = charge.customer;
        const customerId = typeof c === "string" ? c : c && typeof c === "object" ? c.id : null;
        // S2 (review of #4056): the dispute hold is scoped to the disputed
        // charge's OWN subscription. Charge → its payment intent → the invoice
        // payment that paid an invoice (post-Basil: charges carry no invoice)
        // → that invoice's subscription. Read-only.
        const pi = charge.payment_intent;
        const paymentIntentId = typeof pi === "string" ? pi : pi && typeof pi === "object" ? pi.id : null;
        let subscriptionId: string | null = null;
        if (paymentIntentId) {
          const payments = await stripe.invoicePayments.list({
            payment: { type: "payment_intent", payment_intent: paymentIntentId },
            limit: 1,
            expand: ["data.invoice"],
          });
          const inv = payments.data[0]?.invoice;
          if (inv && typeof inv === "object") {
            subscriptionId = subscriptionIdFromInvoice(inv as unknown as Record<string, unknown>);
          } else if (typeof inv === "string") {
            const full = await stripe.invoices.retrieve(inv);
            subscriptionId = subscriptionIdFromInvoice(full as unknown as Record<string, unknown>);
          }
        }
        return { ok: true, customerId: customerId ?? null, subscriptionId };
      } catch (e) {
        if (isResourceMissing(e)) return { ok: true, customerId: null };
        return { ok: false, reason: reasonFrom(e), retryable: isTransient(e) };
      }
    },

    // READ-ONLY (sale records): the card issuer country of the payment's
    // latest charge — the second location proof next to the billing address.
    async retrievePaymentLocation(paymentIntentId: string): Promise<RetrievePaymentLocationResult> {
      try {
        const pi = await client().paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge"] });
        const charge = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
        const cardCountry = charge?.payment_method_details?.card?.country ?? null;
        const chargeId = typeof pi.latest_charge === "string" ? pi.latest_charge : charge?.id ?? null;
        return { ok: true, chargeId, cardCountry: cardCountry ? cardCountry.toUpperCase() : null };
      } catch (e) {
        if (isResourceMissing(e)) return { ok: true, chargeId: null, cardCountry: null };
        return { ok: false, reason: reasonFrom(e) };
      }
    },
  };
}

/** Historical name (Stripe sprint PR1); the adapter is mode-aware since D3. */
export function createStripeTestProvider(): BillingProvider {
  return createStripeProvider();
}
