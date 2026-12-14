import "server-only";

import Stripe from "stripe";

import {
  getBillingConfig,
  requireStripeSecret,
  requireStripeWebhookSecret,
} from "@/lib/billing/config";
import { trialConsentText } from "@/lib/billing/trial-core";
import { subscriptionIdFromInvoice } from "@/lib/billing/webhook-core";
import { downgradePhaseCarryOver, type CurrentSchedulePhase } from "@/lib/billing/plan-change-core";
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
        const metadata: Record<string, string> = {
          ...(input.metadata ?? { plan_key: input.planKey }),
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
            ...(input.buyerType === "consumer" ? {} : { tax_id_collection: { enabled: true } }),
            ...(input.providerCustomerId
              ? { customer_update: { address: "auto", name: "auto" } }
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

    async resumeCheckoutSession(sessionId: string) {
      try {
        const session = await client().checkout.sessions.retrieve(sessionId, {}, { timeout: 8000, maxNetworkRetries: 1 });
        if (session.status === "open" && session.url) return { ok: true as const, state: "open" as const, url: session.url };
        return { ok: true as const, state: session.status === "complete" ? ("complete" as const) : ("expired" as const) };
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
        const session = await client().billingPortal.sessions.create({
          customer: input.customerId,
          return_url: input.returnUrl,
        });
        if (!session.url) return { ok: false, reason: "no_session_url" };
        return { ok: true, url: session.url };
      } catch (e) {
        return { ok: false, reason: reasonFrom(e) };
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

    // PLAN CHANGE (OI-189) between paid organization plans, on the ONE
    // existing subscription — never a second subscription. The canonical
    // metadata moves with the price, so the signed customer.subscription.updated
    // event re-points the local row's plan_key (webhook-core); this call
    // writes nothing locally and grants nothing by itself.
    //   upgrade   → subscriptions.update now; proration = Stripe's default
    //               (no proration_behavior is sent). A pending downgrade
    //               schedule is released first.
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
        const sub = await stripe.subscriptions.retrieve(input.providerSubscriptionId);
        const items = sub.items?.data ?? [];
        if (items.length !== 1) return { ok: false, reason: "subscription_shape_unsupported" };
        const item = items[0];
        const quantity = item.quantity ?? 1;
        const currentMeta: Record<string, string> = { ...(sub.metadata ?? {}) };
        const nextMeta: Record<string, string> = {
          ...currentMeta,
          canonical_plan_key: input.planKey,
          plan_key: input.planKey,
        };
        const scheduleId =
          typeof sub.schedule === "string" ? sub.schedule : (sub.schedule?.id ?? null);

        if (input.direction === "keep") {
          if (!scheduleId) return { ok: false, reason: "no_pending_change" };
          await stripe.subscriptionSchedules.release(scheduleId, {}, {
            idempotencyKey: `${input.idempotencyKey}_release`,
          });
          return { ok: true, effective: "now", effectiveAt: null };
        }

        if (input.direction === "upgrade") {
          if (scheduleId) {
            await stripe.subscriptionSchedules.release(scheduleId, {}, {
              idempotencyKey: `${input.idempotencyKey}_release`,
            });
          }
          await stripe.subscriptions.update(
            sub.id,
            { items: [{ id: item.id, price: input.priceId }], metadata: nextMeta, ...describe(input.planKey) },
            { idempotencyKey: input.idempotencyKey },
          );
          return { ok: true, effective: "now", effectiveAt: null };
        }

        const schedule = scheduleId
          ? await stripe.subscriptionSchedules.retrieve(scheduleId)
          : await stripe.subscriptionSchedules.create(
              { from_subscription: sub.id },
              { idempotencyKey: `${input.idempotencyKey}_schedule` },
            );
        const phase = schedule.current_phase ?? null;
        const currentPhase = (schedule.phases ?? []).find(
          (p) => phase !== null && p.start_date === phase.start_date,
        );
        if (!phase || !currentPhase) return { ok: false, reason: "schedule_without_current_phase" };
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
            end_behavior: "release",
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
        const paidAtUnix = typeof charge?.created === "number" ? charge.created : null;
        return { ok: true, chargeId, cardCountry: cardCountry ? cardCountry.toUpperCase() : null, paidAtUnix };
      } catch (e) {
        if (isResourceMissing(e)) return { ok: true, chargeId: null, cardCountry: null, paidAtUnix: null };
        return { ok: false, reason: reasonFrom(e) };
      }
    },
  };
}

/** Historical name (Stripe sprint PR1); the adapter is mode-aware since D3. */
export function createStripeTestProvider(): BillingProvider {
  return createStripeProvider();
}
