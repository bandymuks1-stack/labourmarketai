/**
 * Billing config — PURE core (Stripe sprint PR1). No IO, no server-only, no env
 * read: safe to unit-test and to import from the guard. The server wrapper
 * (lib/billing/config.ts) feeds the validated env into resolveBillingConfig.
 *
 * Hard guarantees encoded here:
 *   - LIVE is impossible to activate implicitly: a live mode OR a live key
 *     shape (sk_live_/pk_live_/rk_live_) → `stripe_live_blocked`,
 *     paymentsEnabled=false — for every caller that passes no `liveActivation`
 *     (all of them before D3, 2026-09-02).
 *   - LIVE activates ONLY through the owner-armed path (D3): the exact
 *     activation token in env (gate G-8) AND the price table confirmed in code
 *     (PRICING_READINESS_STATE, gate G-7) AND a complete live key set AND
 *     STRIPE_MODE=live. Any missing piece keeps the historical block, with the
 *     reason named.
 *   - OFF by default: payments activate ONLY with PAYMENTS_ENABLED=true +
 *     BILLING_PROVIDER=stripe + STRIPE_MODE=test + sk_test_ + whsec_.
 *   - Never exposes a secret value — only presence flags.
 */

export type BillingProviderState =
  | "disabled"
  | "stripe_test"
  | "stripe_live"
  | "stripe_live_blocked";

export type BillingDisabledReason =
  | "ok"
  | "payments_disabled"
  | "no_provider"
  | "live_blocked"
  | "live_pricing_not_confirmed"
  | "live_keys_incomplete"
  | "missing_test_secret"
  | "missing_webhook_secret"
  | "invalid_test_secret"
  | "not_in_pilot"
  /** OI-197: person purchases are behind their own switch, default off. */
  | "person_billing_disabled";

export interface BillingConfig {
  readonly state: BillingProviderState;
  readonly paymentsEnabled: boolean;
  readonly testMode: boolean;
  readonly mode: "test" | "live";
  readonly hasTestSecret: boolean;
  readonly hasWebhookSecret: boolean;
  readonly hasPublishableKey: boolean;
  readonly reason: BillingDisabledReason;
}

export const LIVE_KEY = /^(sk|pk|rk)_live_/i;
// The live SECRET may be a full key (sk_live_) or a LIVE RESTRICTED key
// (rk_live_) — least privilege in production (owner decision 2026-09-05).
// The permissions the code needs on a restricted key:
//   Write: Checkout Sessions, Customers, Tax IDs (an organization's VAT number
//          at checkout), Customer portal, Subscriptions and Subscription
//          Schedules (plan change), Invoices (the hold of a renewal whose VAT
//          number is no longer valid);
//   Read:  Prices (the check before EVERY order and plan change), Charges and
//          Payment Intents (dispute link), Events (the missed-event repair,
//          and a scheduled move to a lower plan that was cut off).
// Person add-ons (off) also need Write: Refunds, for a consumer's withdrawal.
// A missing permission fails that call honestly, never silently; without
// "Prices: Read" no order can start, and the log names that permission
// (checkout-price-check).
const LIVE_SECRET = /^(sk|rk)_live_/;
const LIVE_PUBLISHABLE = /^pk_live_/;
const TEST_SECRET = /^sk_test_/;
const WEBHOOK_SECRET = /^whsec_/;

/**
 * The exact value STRIPE_LIVE_ACTIVATION must carry for live mode to resolve
 * to an active provider. It is not a secret — it is the owner's recorded
 * decision, set beside the live keys in the same env change (gate G-8), and
 * it does nothing unless the price table is owner-confirmed in code
 * (PRICING_READINESS_STATE) and every live key is present.
 */
export const LIVE_ACTIVATION_TOKEN = "approved-by-owner";

/**
 * Constant-time comparison of the env value with the recorded decision
 * (audit 2026-10-16, B-1). The token is a recorded owner decision rather
 * than a secret, but the comparison must not leak length or prefix through
 * timing either — this is the one place the live arm is decided. Pure: no
 * node:crypto, so the core stays importable everywhere config-core is.
 */
export function activationTokenMatches(token: string | undefined): boolean {
  if (typeof token !== "string") return false;
  const expected = LIVE_ACTIVATION_TOKEN;
  const n = Math.max(token.length, expected.length);
  let diff = token.length ^ expected.length;
  for (let i = 0; i < n; i++) {
    // charCodeAt past the end is NaN → 0; the loop length never depends on
    // which string is shorter.
    diff |= (token.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export interface LiveActivationInput {
  /** `PRICING_READINESS_STATE === "owner_confirmed"` (code constant, gate G-7). */
  readonly pricingConfirmed: boolean;
  /** `STRIPE_LIVE_ACTIVATION` env value (gate G-8). */
  readonly token: string | undefined;
}

function anyLiveKey(values: Array<string | undefined>): boolean {
  return values.some((v) => typeof v === "string" && LIVE_KEY.test(v));
}

export interface BillingConfigInput {
  paymentsEnabled: string | boolean | undefined;
  provider: string | undefined;
  mode: string | undefined;
  secretKey: string | undefined;
  webhookSecret: string | undefined;
  publishableKey: string | undefined;
  /**
   * Absent (the historical callers, every test that predates D3) means "not
   * armed": any live signal resolves to `stripe_live_blocked` exactly as
   * before. Present AND complete is the only way live mode activates.
   */
  liveActivation?: LiveActivationInput;
}

export function resolveBillingConfig(input: BillingConfigInput): BillingConfig {
  const mode: "test" | "live" = input.mode === "live" ? "live" : "test";
  const hasTestSecret = TEST_SECRET.test(input.secretKey ?? "");
  const hasWebhookSecret = WEBHOOK_SECRET.test(input.webhookSecret ?? "");
  const hasPublishableKey = Boolean(input.publishableKey);
  const enabled =
    input.paymentsEnabled === true || input.paymentsEnabled === "true";

  const off = (reason: BillingDisabledReason): BillingConfig => ({
    state: "disabled",
    paymentsEnabled: false,
    testMode: false,
    mode,
    hasTestSecret,
    hasWebhookSecret,
    hasPublishableKey,
    reason,
  });

  // 1. LIVE signal (mode or key shape) — highest priority. Blocked unless the
  //    owner ARMED it: the exact activation token + the price table confirmed
  //    in code + a complete live key set. Every earlier caller passes no
  //    `liveActivation` and therefore keeps the historical hard block.
  if (mode === "live" || anyLiveKey([input.secretKey, input.publishableKey])) {
    const blocked = (reason: BillingDisabledReason): BillingConfig => ({
      state: "stripe_live_blocked",
      paymentsEnabled: false,
      testMode: false,
      mode: "live",
      hasTestSecret,
      hasWebhookSecret,
      hasPublishableKey,
      reason,
    });
    const act = input.liveActivation;
    if (!act || !activationTokenMatches(act.token)) return blocked("live_blocked");
    if (!act.pricingConfirmed) return blocked("live_pricing_not_confirmed");
    if (!enabled) return blocked("payments_disabled");
    if (input.provider !== "stripe") return blocked("no_provider");
    const hasLiveSecret = LIVE_SECRET.test(input.secretKey ?? "");
    const hasLivePublishable = LIVE_PUBLISHABLE.test(input.publishableKey ?? "");
    if (mode !== "live" || !hasLiveSecret || !hasLivePublishable) {
      return blocked("live_keys_incomplete");
    }
    if (!hasWebhookSecret) return blocked("missing_webhook_secret");
    return {
      state: "stripe_live",
      paymentsEnabled: true,
      testMode: false,
      mode: "live",
      hasTestSecret,
      hasWebhookSecret,
      hasPublishableKey,
      reason: "ok",
    };
  }

  // 2. Off by default.
  if (!enabled) return off("payments_disabled");
  if (input.provider !== "stripe") return off("no_provider");

  // 3. Test mode requires a real test secret + webhook secret.
  if ((input.secretKey ?? "").length > 0 && !hasTestSecret) {
    return off("invalid_test_secret");
  }
  if (!hasTestSecret) return off("missing_test_secret");
  if (!hasWebhookSecret) return off("missing_webhook_secret");

  return {
    state: "stripe_test",
    paymentsEnabled: true,
    testMode: true,
    mode: "test",
    hasTestSecret,
    hasWebhookSecret,
    hasPublishableKey,
    reason: "ok",
  };
}

/** Pure provider selection — disabled/blocked → noop (no checkout possible). */
export function providerKindFor(
  cfg: BillingConfig,
): "noop" | "stripe_test" | "stripe_live" {
  if (cfg.state === "stripe_test") return "stripe_test";
  if (cfg.state === "stripe_live") return "stripe_live";
  return "noop";
}

/** Either Stripe adapter state — the two in which the SDK may be constructed. */
export function isStripeActive(cfg: Pick<BillingConfig, "state">): boolean {
  return cfg.state === "stripe_test" || cfg.state === "stripe_live";
}

export function isTestSecret(v: string | undefined): boolean {
  return TEST_SECRET.test(v ?? "");
}

export function isLiveSecret(v: string | undefined): boolean {
  return LIVE_SECRET.test(v ?? "");
}

// ── Pilot organizations (owner 2026-10-21, payments launch) ──────────────────
// Billing can be switched on for named organizations only, so a test-mode pass
// and the first live payment happen on production without opening checkout, the
// order button or plan limits to every organization and every public page.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The exact value that lifts the pilot for the public launch. It is a separate,
 * deliberate owner act: nothing else (unset, blank, "*", "all") opens billing to
 * every organization.
 */
export const PILOT_ALL_ORGANIZATIONS = "ALL_ORGANIZATIONS";

/**
 * The pilot list from `BILLING_PILOT_ORGANIZATION_IDS` — DENY BY DEFAULT (owner
 * 2026-10-21). Unset, blank, or anything that is not a list of uuids admits
 * NOBODY: even with every Stripe key in place, no organization, person or public
 * page sees billing. Only the listed organizations do. `null` (no restriction)
 * is returned for exactly `ALL_ORGANIZATIONS` — the public launch.
 */
export function parsePilotOrganizations(raw: string | undefined): ReadonlySet<string> | null {
  if (raw !== undefined && raw.trim() === PILOT_ALL_ORGANIZATIONS) return null;
  if (raw === undefined || raw.trim() === "") return new Set();
  const ids = raw.split(",").map((v) => v.trim()).filter((v) => v.length > 0);
  if (ids.length === 0 || ids.some((v) => !UUID.test(v))) return new Set();
  return new Set(ids.map((v) => v.toLowerCase()));
}

/** Whether billing applies to this organization (null = a person or a public page). */
export function pilotAdmits(pilot: ReadonlySet<string> | null, organizationId: string | null): boolean {
  if (pilot === null) return true;
  return organizationId !== null && pilot.has(organizationId.toLowerCase());
}

/**
 * The billing config as seen by one organization (or by a person / public page
 * when `organizationId` is null): outside the pilot an active adapter reads as
 * disabled (`not_in_pilot`), so every caller's existing "billing off" path runs.
 */
export function billingConfigForSubject(
  cfg: BillingConfig,
  pilot: ReadonlySet<string> | null,
  organizationId: string | null,
): BillingConfig {
  if (!isStripeActive(cfg) || pilotAdmits(pilot, organizationId)) return cfg;
  return { ...cfg, state: "disabled", paymentsEnabled: false, testMode: false, reason: "not_in_pilot" };
}

// ── Person purchases (OI-197, coordinator decision 2026-12-09) ───────────────
// A person buys an add-on for themself through the SAME adapter (same keys, same
// mode, same webhook), behind a SEPARATE switch, `BILLING_PERSON_ENABLED`. It is
// independent of the organization pilot list in BOTH directions: listing an
// organization never opens person purchases, and the person switch never opens
// billing for an organization (`billingConfigForSubject` is not consulted).

/** Only the exact string "true" turns person purchases on. Unset/blank/other = off. */
export function parsePersonBillingEnabled(raw: string | undefined): boolean {
  return raw === "true";
}

/**
 * The billing config for a PERSON's own purchase (add-on): the adapter as
 * resolved when the person switch is on, otherwise disabled with the explicit
 * reason `person_billing_disabled`. An adapter that is itself off or blocked
 * stays exactly as it is (a blocked live adapter is never reported as "off").
 */
export function billingConfigForPerson(cfg: BillingConfig, personEnabled: boolean): BillingConfig {
  if (!isStripeActive(cfg) || personEnabled) return cfg;
  return { ...cfg, state: "disabled", paymentsEnabled: false, testMode: false, reason: "person_billing_disabled" };
}
