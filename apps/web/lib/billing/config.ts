import "server-only";

import { env } from "@/lib/env";
import {
  resolveBillingConfig,
  isTestSecret,
  isLiveSecret,
  isStripeActive,
  billingConfigForSubject,
  billingConfigForPerson,
  parsePersonBillingEnabled,
  parsePilotOrganizations,
  type BillingConfig,
} from "@/lib/billing/config-core";
import { PRICING_READINESS_STATE } from "@/lib/billing/readiness";

/**
 * Billing config — server wrapper (Stripe sprint PR1). Feeds the validated,
 * injected env into the pure resolver (config-core). NEVER reads raw
 * process.env in components; NEVER returns a secret value.
 */

export type {
  BillingConfig,
  BillingProviderState,
  BillingDisabledReason,
} from "@/lib/billing/config-core";
export {
  resolveBillingConfig,
  providerKindFor,
  isStripeActive,
  LIVE_ACTIVATION_TOKEN,
} from "@/lib/billing/config-core";

/** Server-only: the resolved billing config from the validated env. */
export function getBillingConfig(): BillingConfig {
  return resolveBillingConfig({
    paymentsEnabled: env.PAYMENTS_ENABLED,
    provider: env.BILLING_PROVIDER,
    mode: env.STRIPE_MODE,
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    // The server value first; `||` because an unset GitHub variable is built in as "".
    publishableKey: env.STRIPE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    // D3: live arms ONLY with the owner token (env) + the confirmed price
    // table (code). Both are owner actions; neither alone changes anything.
    liveActivation: {
      pricingConfirmed: PRICING_READINESS_STATE === "owner_confirmed",
      token: env.STRIPE_LIVE_ACTIVATION,
    },
  });
}

/**
 * Server-only: the billing config for ONE organization, or for a person / a
 * public page (null). Under a pilot list only the listed organizations see an
 * active adapter; everyone else reads billing as off. Webhook, portal and
 * reconciliation keep `getBillingConfig()`: they act on sessions that only a
 * pilot organization could have created.
 */
export function getBillingConfigFor(organizationId: string | null): BillingConfig {
  return billingConfigForSubject(
    getBillingConfig(),
    parsePilotOrganizations(env.BILLING_PILOT_ORGANIZATION_IDS),
    organizationId,
  );
}

/**
 * Server-only: the billing config of the customer portal, which ignores the
 * pilot list: whoever still pays can always cancel. It offers no purchase.
 */
export function getPortalBillingConfig(): BillingConfig {
  return getBillingConfig();
}

/**
 * Server-only: whether a person may buy a person add-on (OI-197). OFF unless
 * `BILLING_PERSON_ENABLED` is exactly "true". Independent of the organization
 * pilot list.
 */
export function personBillingEnabled(): boolean {
  return parsePersonBillingEnabled(env.BILLING_PERSON_ENABLED);
}

/**
 * Server-only: the billing config for a PERSON's own purchase or add-on read
 * (OI-197). Same adapter as the organizations; behind the person switch only.
 */
export function getPersonBillingConfig(): BillingConfig {
  return billingConfigForPerson(getBillingConfig(), personBillingEnabled());
}

/** Server-only: whether a NEW organization subscription starts with the 14-day trial.
 *  Off unless the env says exactly "true" (owner 2026-11-29: no public trial). */
export function billingTrialEnabled(): boolean {
  return env.BILLING_TRIAL_ENABLED === "true";
}

/**
 * Server-only: whether Stripe Tax evidence is switched on (owner order
 * 2026-10-23, default OFF). On = the webhook records the tax evidence and the
 * review flags (billing_tax_evidence); off = it records none — exactly the
 * behaviour before the switch. The switch never alters a Checkout: the paid
 * plans' subscription Checkout (START €95, BUSINESS €495, PREMIUM €995) already
 * asks for automatic tax under the 2026-09-05 pricing decision
 * (checkout-tax-pins.test.ts).
 */
export function billingStripeTaxEnabled(): boolean {
  return env.BILLING_STRIPE_TAX_ENABLED === "true";
}

/** Server-only: whether billing is restricted to a pilot list (true unless ALL_ORGANIZATIONS). */
export function billingPilotActive(): boolean {
  return parsePilotOrganizations(env.BILLING_PILOT_ORGANIZATION_IDS) !== null;
}

/**
 * Server-only: the Stripe secret for whichever adapter state is active —
 * sk_test_ under `stripe_test`, sk_live_ under `stripe_live`. Throws in every
 * other state, and refuses a key whose shape disagrees with the state.
 */
export function requireStripeSecret(): string {
  const cfg = getBillingConfig();
  const key = env.STRIPE_SECRET_KEY ?? "";
  if (cfg.state === "stripe_test") {
    if (!isTestSecret(key)) throw new Error("Refusing a non-test Stripe secret key.");
    return key;
  }
  if (cfg.state === "stripe_live") {
    if (!isLiveSecret(key)) {
      throw new Error("Refusing a non-live Stripe secret key in live mode.");
    }
    return key;
  }
  throw new Error(`Stripe not active (${cfg.reason}).`);
}

/** Server-only: the validated test secret, or throw. Never a live key. */
export function requireStripeTestSecret(): string {
  const cfg = getBillingConfig();
  if (cfg.state !== "stripe_test") {
    throw new Error(`Stripe test mode not active (${cfg.reason}).`);
  }
  const key = env.STRIPE_SECRET_KEY ?? "";
  if (!isTestSecret(key)) throw new Error("Refusing a non-test Stripe secret key.");
  return key;
}

/** Server-only: the validated webhook secret for either active adapter state. */
export function requireStripeWebhookSecret(): string {
  const cfg = getBillingConfig();
  if (!isStripeActive(cfg)) {
    throw new Error(`Stripe not active (${cfg.reason}).`);
  }
  return env.STRIPE_WEBHOOK_SECRET ?? "";
}
