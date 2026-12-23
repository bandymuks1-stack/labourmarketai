import "server-only";

import type { PrepareTaxInput, TaxBinding, TaxPreparation } from "./organization-checkout-tax";
import { getBillingConfig } from "@/lib/billing/config";

/**
 * Billing provider interface (Stripe sprint PR1). A single seam so the rest of
 * the app never imports Stripe directly — only `getBillingProvider()`. When the
 * config is not `stripe_test`, the NOOP provider is returned and NO checkout is
 * possible (honest disabled state). Stripe is touched ONLY by the test adapter.
 */

export interface CheckoutSessionInput {
  readonly planKey: string;
  /** Stripe TEST price id (price_…) — provided per-plan via env-mapped config. */
  readonly priceId: string;
  readonly clientReferenceId: string; // our profile/owner id
  readonly organizationTax?: { binding: TaxBinding; operationId: string };
  readonly customerEmail?: string | null;
  /** Stored provider customer id (cus_…) — reuse instead of a bare email. */
  readonly providerCustomerId?: string | null;
  /** Canonical organizations.id for company/agency plans (server-verified). */
  readonly organizationId?: string | null;
  /**
   * Canonical metadata (lib/billing/metadata-core.ts) stamped on the session
   * AND the resulting subscription (subscription_data.metadata).
   */
  readonly metadata?: Readonly<Record<string, string>>;
  /** Deterministic retry key — a retry replays the session, not a new one. */
  readonly idempotencyKey?: string;
  /**
   * Billing safety v1: the hosted session's expiry (unix seconds) — the
   * server-side checkout operation's window, so the session is unpayable the
   * moment the operation closes. Stripe accepts 30 min … 24 h from creation.
   */
  readonly expiresAt?: number;
  /**
   * Trial days for the subscription (server-decided by trial-core.decideTrial;
   * never client-supplied). Omitted = no trial. The adapter states the
   * post-trial charge on the hosted page and fails closed if it cannot read
   * the price it is about to describe.
   */
  readonly trialPeriodDays?: number;
  /**
   * OI-197 step 9: the Checkout mode, server-decided from the catalogue
   * (purchase-kind-core.checkoutModeFor). Omitted = "subscription" — every
   * organization plan omits it, so its session parameters are unchanged.
   * "payment" = a one-time purchase (no subscription, no trial).
   */
  readonly mode?: "subscription" | "payment";
  /**
   * OI-197: "consumer" (a person's add-on, B2C) turns tax-id collection off.
   * Omitted = the business checkout exactly as before.
   */
  readonly buyerType?: "business" | "consumer";
  readonly successUrl: string;
  readonly cancelUrl: string;
}

/**
 * A ONE-TIME Checkout Session (payment mode) for a server-fixed amount — the
 * organization pilot pass (lib/billing/pilot-pass-core.ts). Never a
 * subscription; the client supplies none of these fields.
 */
/** Normalized READ of one provider subscription (reconciliation / admission). */
export interface ProviderSubscriptionView {
  readonly id: string;
  readonly customerId: string | null;
  /** Stripe's raw status string (mapped by webhook-core's mapStripeStatus). */
  readonly rawStatus: string;
  readonly priceId: string | null;
  readonly unitAmountCents: number | null;
  readonly currency: string | null;
  readonly livemode: boolean;
  readonly cancelAtPeriodEnd: boolean;
}

export type RetrieveSubscriptionResult =
  | { ok: true; subscription: ProviderSubscriptionView }
  /** The provider has no such subscription (resource_missing). */
  | { ok: true; subscription: null }
  | { ok: false; reason: string };

/**
 * RAW read of one provider subscription — the Stripe object as plain data, for
 * the canonical normalizer (webhook-core parseSubscriptionObject) to parse.
 * Recovery uses this so there is NO second parser. `retryable` marks transient
 * failures (429 / 5xx / connection) the caller may retry with backoff.
 */
export type RetrieveRawSubscriptionResult =
  | { ok: true; object: Record<string, unknown>; livemode: boolean }
  | { ok: true; object: null }
  | { ok: false; reason: string; retryable: boolean };

/**
 * Normalized READ of one provider price (FN-7.15 pre-charge price check): the
 * fields a checkout must agree with the plan catalogue on BEFORE a session is
 * created. Never creates, updates or charges anything.
 */
export interface ProviderPriceView {
  readonly id: string;
  readonly unitAmountCents: number | null;
  /** Lower-case ISO currency as the provider reports it (Stripe: "eur"). */
  readonly currency: string | null;
  /** null = not a recurring price. */
  readonly interval: string | null;
  readonly intervalCount: number | null;
  /** Stripe `tax_behavior`: "exclusive" | "inclusive" | "unspecified" | null. */
  readonly taxBehavior: string | null;
  readonly active: boolean;
  readonly livemode: boolean;
}

export type RetrievePriceResult =
  | { ok: true; price: ProviderPriceView }
  /** `missingPermission`: the key is a restricted one without "Prices: Read". */
  | { ok: false; reason: string; missingPermission?: boolean };

export type ListSubscriptionsResult =
  | { ok: true; subscriptions: readonly ProviderSubscriptionView[] }
  | { ok: false; reason: string };

/**
 * READ-ONLY tax evidence sources (Stripe Tax, owner order 2026-10-23): the
 * Checkout Session re-read WITH its tax breakdown (a webhook payload never
 * carries `total_details.breakdown` — it is expand-only), and the customer's
 * tax ids with their current verification status. Either part may be null when
 * not asked for or not found.
 */
export type TaxEvidenceSourcesResult =
  | {
      ok: true;
      session: Record<string, unknown> | null;
      taxIds: readonly Record<string, unknown>[] | null;
    }
  | { ok: false; reason: string };

/**
 * READ-ONLY (OI-190 dispute hold): the provider customer a charge belongs to.
 * A dispute event names the charge, never the customer; this one read links
 * the dispute to the organization's billing customer. `retryable` marks a
 * transient failure (429 / 5xx / connection) — the webhook then answers
 * non-2xx so Stripe redelivers the event.
 */
export type RetrieveChargeCustomerResult =
  | {
      ok: true;
      customerId: string | null;
      /** S2 (review of #4056): the subscription the disputed charge paid for
       *  (charge → invoice payment → invoice → subscription); null when the
       *  charge paid no subscription invoice. */
      subscriptionId?: string | null;
    }
  | { ok: false; reason: string; retryable: boolean };

export type CheckoutSessionResult =
  | { ok: true; url: string; sessionId: string; testMode: boolean }
  /** `idempotencyMismatch`: the key was first used with other parameters; no
   *  session was created. */
  | { ok: false; reason: string; idempotencyMismatch?: boolean };

export interface CreateCustomerInput {
  readonly ownerId: string;
  readonly email?: string | null;
  readonly metadata: Readonly<Record<string, string>>;
  /**
   * OI-197 step 7: a per-SUBJECT customer needs its own Stripe idempotency key
   * (a person's own customer must never replay the payer customer created
   * under `cus1_<owner>`). Omitted = the payer key, exactly as before.
   */
  readonly idempotencyKey?: string;
}

export type CreateCustomerResult =
  | { ok: true; customerId: string; testMode: boolean }
  | { ok: false; reason: string };

export interface PortalSessionInput {
  /** Only the separately authorized personal add-on can use the personal portal. */
  readonly scope: "organization_or_legacy" | "profile";
  /** The caller's OWN stored provider customer id — never caller-supplied. */
  readonly customerId: string;
  readonly returnUrl: string;
}

export type PortalSessionResult =
  | { ok: true; url: string }
  | { ok: false; reason: string };

export type UpgradeTaxSubject = { organizationId: string; customerId: string; subscriptionId: string; currentPlanKey: string };

/** Move ONE existing subscription to another paid organization plan (OI-189). */
export interface ChangeSubscriptionPlanInput {
  /** Existing LIVE commitment confirmed by the route, rechecked before a write. */
  readonly expectedPending?: { scheduleId: string; priceId: string; effectiveAt: string; quantity: number } | null;
  readonly upgradeTax?: { subject: UpgradeTaxSubject; confirmCurrent(): Promise<boolean> };
  /** The organization's OWN stored provider subscription id — never caller-supplied. */
  readonly providerSubscriptionId: string;
  /** Server-resolved price of the current plan checked before the change. */
  readonly currentPriceId: string;
  /** Server-resolved price id of the target plan (lib/billing/prices.ts). */
  readonly priceId: string;
  readonly planKey: string;
  /** upgrade = now, Stripe-default proration; downgrade = at period end;
   *  keep = release a pending downgrade schedule (nothing pending = refused). */
  readonly direction: "upgrade" | "downgrade" | "keep";
  readonly idempotencyKey: string;
}

export type ChangeSubscriptionPlanResult =
  | { ok: true; effective: "now" | "period_end"; effectiveAt: string | null }
  | { ok: false; reason: string };

/**
 * READ-ONLY (registry 7.20): one provider customer's invoices as raw provider
 * objects, newest first, for the pure normalizer in org-invoices-core.ts (no
 * second parser here). `hasMore` = the provider has more than one page.
 */
export type ListCustomerInvoicesResult =
  | { ok: true; invoices: readonly Record<string, unknown>[]; hasMore: boolean }
  | { ok: false; reason: string };

export interface BillingWebhookEvent {
  readonly id: string;
  readonly type: string;
  readonly testMode: boolean;
  /** Stripe's own `created` (unix seconds) — ordering evidence (billing safety v1). */
  readonly created?: number;
  /** The event.data.object payload. */
  readonly object: Record<string, unknown>;
  /** event.data.previous_attributes (update events): what changed. */
  readonly previousAttributes?: Record<string, unknown> | null;
}

/** One provider customer's contact e-mail and our own marker of who set it. */
export type CustomerContactResult =
  | { ok: true; email: string | null; metadata: Readonly<Record<string, string>> }
  | { ok: false; reason: string };

/** An existing Checkout Session: its link only while it can still be paid. */
export type ResumeCheckoutResult =
  | { ok: true; state: "open"; url: string; sessionId?: string }
  | { ok: true; state: "complete" | "expired" }
  | { ok: false; reason: string };

export interface RenewalVatInput {
  invoiceId: string;
  testMode: boolean;
  matchesOrganization(input: { organizationId: string; customerId: string; subscriptionId: string; planKey: string }): Promise<boolean>;
  queueReview(): Promise<void>;
}
export type RenewalVatResult = "unchanged" | "verified" | "held" | "review_only" | "retry";

export interface BillingProvider {
  reviewOrganizationRenewalVat?(input: RenewalVatInput): Promise<RenewalVatResult>;
  readonly id: "noop" | "stripe_test" | "stripe_live";
  readonly active: boolean;
  createCheckoutSession(
    input: CheckoutSessionInput,
  ): Promise<CheckoutSessionResult>;
  /** Create a provider TEST customer for a profile (canonical metadata). */
  createCustomer(input: CreateCustomerInput): Promise<CreateCustomerResult>;
  /** READ-ONLY: the session an open checkout operation already produced. */
  resumeCheckoutSession?(sessionId: string): Promise<ResumeCheckoutResult>;
  prepareOrganizationCheckoutTax?(input: PrepareTaxInput): Promise<TaxPreparation>;
  resumeOrganizationCheckout?(input: {
    sessionId: string | null; organizationId: string; customerId: string; planKey: string; operationId: string; digest: string | null;
  }): Promise<ResumeCheckoutResult>;
  /** End ONE subscription at the end of its paid period (never now, never a
   *  refund), ONCE: after a manager resumed it, `already_cancelled_once`. */
  cancelSubscriptionAtPeriodEnd?(providerSubscriptionId: string): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** A consumer's WITHDRAWAL from their own add-on subscription (Directive
   *  2011/83/EU Art. 9, 13): settles EVERY invoice of that subscription, then
   *  ends it now. A paid invoice is refunded in full; one that nobody paid and
   *  nobody is paying is voided. `refunded` = money went back; false = it is
   *  proven that nothing was or will be charged. Anything still moving (a
   *  payment being processed, a refund not through yet) or unreadable is not
   *  ok. Safe to repeat: what is refunded, voided or ended stays so. */
  withdrawConsumerSubscription?(input: {
    /** Both from the person's own ledger row — never caller-supplied. */
    readonly providerSubscriptionId: string;
    readonly customerId: string;
    readonly ownerId: string;
  }): Promise<{ ok: true; refunded: boolean } | { ok: false; reason: string }>;
  /** READ-ONLY: a customer's contact e-mail. */
  retrieveCustomerContact?(customerId: string): Promise<CustomerContactResult>;
  /** Set a customer's contact e-mail and whose it is. */
  updateCustomerContact?(input: { customerId: string; email: string; contactId: string }): Promise<{ ok: boolean }>;
  /** READ-ONLY (sale records): paid invoices created since, newest first, one page. */
  listPaidInvoices?(input: { createdSinceUnix: number; startingAfter?: string }): Promise<ListCustomerInvoicesResult>;
  /** Create a Customer Portal session for the caller's OWN customer. */
  createPortalSession(input: PortalSessionInput): Promise<PortalSessionResult>;
  /** Read an already committed result without creating, changing or releasing a schedule. */
  readCommittedPlanChange?(input: {
    allowRecovery: boolean;
    providerSubscriptionId: string;
    currentPriceId: string;
    priceId: string;
    planKey: string;
    direction: ChangeSubscriptionPlanInput["direction"];
  }): Promise<{ kind: "same_plan" | "unverified" | "plan_schedule_unrecognized" | "pending_downgrade_requires_keep" }
    | { kind: "changeable"; pending: NonNullable<ChangeSubscriptionPlanInput["expectedPending"]> | null; upgradeSubject?: UpgradeTaxSubject | null }
    | { kind: "scheduled"; effectiveAt: string }>;

  /**
   * Plan change between paid organization plans (OI-189). Optional — the noop
   * provider refuses. Never creates a second subscription and never charges
   * outside Stripe's own proration of an upgrade.
   */
  changeSubscriptionPlan?(input: ChangeSubscriptionPlanInput): Promise<ChangeSubscriptionPlanResult>;
  /**
   * READ-ONLY (registry 7.20): the invoices of one provider customer the
   * SERVER resolved for an organization — never a caller-supplied id. Never
   * creates, finalizes, pays or voids anything. Optional: the noop provider
   * answers payments_disabled.
   */
  listCustomerInvoices?(providerCustomerId: string): Promise<ListCustomerInvoicesResult>;
  /** Verify signature + parse. Throws on an invalid/forged signature. */
  constructWebhookEvent(
    payload: string,
    signature: string,
  ): Promise<BillingWebhookEvent>;
  /**
   * READ-ONLY (billing safety v1): the provider's current view of one
   * subscription — the authority checkout admission and reconciliation
   * consult. Never creates, updates or charges anything.
   */
  retrieveSubscription(providerSubscriptionId: string): Promise<RetrieveSubscriptionResult>;
  /** READ-ONLY: the raw provider subscription object (recovery / refresh). */
  retrieveSubscriptionRaw(providerSubscriptionId: string): Promise<RetrieveRawSubscriptionResult>;
  /**
   * READ-ONLY (FN-7.15): the configured price a checkout is about to bill, so
   * the route can refuse BEFORE the charge when it disagrees with the plan
   * catalogue. A failed read is a refusal (fail closed), never a pass.
   */
  retrievePrice(priceId: string): Promise<RetrievePriceResult>;
  /** READ-ONLY: every subscription (any status) of one provider customer. */
  listCustomerSubscriptions(providerCustomerId: string): Promise<ListSubscriptionsResult>;
  /**
   * READ-ONLY (Stripe Tax): the session with its tax breakdown and the
   * customer's tax ids. Optional — the noop provider has none; never creates,
   * updates or charges anything.
   */
  retrieveTaxEvidenceSources?(input: {
    readonly sessionId?: string | null;
    readonly customerId?: string | null;
  }): Promise<TaxEvidenceSourcesResult>;
  /**
   * READ-ONLY (OI-190): the customer of one charge. Optional — the noop
   * provider has none; never creates, updates or charges anything.
   */
  retrieveChargeCustomer?(chargeId: string): Promise<RetrieveChargeCustomerResult>;
  /**
   * READ-ONLY (sale records, owner decision 2026-12-09): the second location
   * proof of a payment — the card issuer country of its latest charge.
   * Optional — the noop provider has none; never creates or charges anything.
   */
  retrievePaymentLocation?(paymentIntentId: string): Promise<RetrievePaymentLocationResult>;
}

export type RetrievePaymentLocationResult =
  | { ok: true; chargeId: string | null; cardCountry: string | null }
  | { ok: false; reason: string };

/** Has this Checkout Session ended UNPAID, by the provider's own answer? */
export async function checkoutSessionEndedUnpaid(provider: BillingProvider, sessionId: string): Promise<boolean> {
  const session = await provider.resumeCheckoutSession?.(sessionId);
  return session?.ok === true && session.state === "expired";
}

/**
 * Returns the active provider. `stripe_test` → the Stripe adapter in test
 * mode, `stripe_live` → the same adapter with the live secret (lazily imported
 * so the SDK never loads in the disabled path); anything else → NOOP. Live is
 * reachable ONLY once the owner armed it (config-core: token + confirmed price
 * table + complete live keys); until then config blocks it before this point.
 */
export async function getBillingProvider(): Promise<BillingProvider> {
  const cfg = getBillingConfig();
  if (cfg.state === "stripe_test" || cfg.state === "stripe_live") {
    const { createStripeProvider } = await import(
      "@/lib/billing/providers/stripe-test"
    );
    return createStripeProvider();
  }
  const { noopProvider } = await import("@/lib/billing/providers/noop");
  return noopProvider();
}
