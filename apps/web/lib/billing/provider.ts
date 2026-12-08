import "server-only";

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
  readonly successUrl: string;
  readonly cancelUrl: string;
}

/**
 * A ONE-TIME Checkout Session (payment mode) for a server-fixed amount — the
 * organization pilot pass (lib/billing/pilot-pass-core.ts). Never a
 * subscription; the client supplies none of these fields.
 */
export interface OneTimeCheckoutInput {
  readonly amountCents: number;
  readonly currency: string;
  readonly productName: string;
  readonly clientReferenceId: string;
  readonly customerEmail?: string | null;
  /** The payer's stored customer (cus_…): the payment joins their history and portal. */
  readonly providerCustomerId?: string | null;
  readonly metadata: Readonly<Record<string, string>>;
  readonly idempotencyKey: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
}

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
  | { ok: false; reason: string };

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

export type CheckoutSessionResult =
  | { ok: true; url: string; sessionId: string; testMode: boolean }
  | { ok: false; reason: string };

export interface CreateCustomerInput {
  readonly ownerId: string;
  readonly email?: string | null;
  readonly metadata: Readonly<Record<string, string>>;
}

export type CreateCustomerResult =
  | { ok: true; customerId: string; testMode: boolean }
  | { ok: false; reason: string };

export interface PortalSessionInput {
  /** The caller's OWN stored provider customer id — never caller-supplied. */
  readonly customerId: string;
  readonly returnUrl: string;
}

export type PortalSessionResult =
  | { ok: true; url: string }
  | { ok: false; reason: string };

export interface BillingWebhookEvent {
  readonly id: string;
  readonly type: string;
  readonly testMode: boolean;
  /** Stripe's own `created` (unix seconds) — ordering evidence (billing safety v1). */
  readonly created?: number;
  /** The event.data.object payload. */
  readonly object: Record<string, unknown>;
}

export interface BillingProvider {
  readonly id: "noop" | "stripe_test" | "stripe_live";
  readonly active: boolean;
  createCheckoutSession(
    input: CheckoutSessionInput,
  ): Promise<CheckoutSessionResult>;
  /** One-time payment session (the organization pilot pass). */
  createOneTimeCheckoutSession?(
    input: OneTimeCheckoutInput,
  ): Promise<CheckoutSessionResult>;
  /** Create a provider TEST customer for a profile (canonical metadata). */
  createCustomer(input: CreateCustomerInput): Promise<CreateCustomerResult>;
  /** Create a Customer Portal session for the caller's OWN customer. */
  createPortalSession(input: PortalSessionInput): Promise<PortalSessionResult>;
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
