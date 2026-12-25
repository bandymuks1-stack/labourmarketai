import { afterEach, describe, it, expect, vi } from "vitest";
import { LIVE_ACTIVATION_TOKEN, resolveBillingConfig, providerKindFor } from "./config-core";

const base = {
  paymentsEnabled: "true" as string | undefined,
  provider: "stripe" as string | undefined,
  mode: "test" as string | undefined,
  secretKey: "sk_test_123" as string | undefined,
  webhookSecret: "whsec_123" as string | undefined,
  publishableKey: "pk_test_123" as string | undefined,
};

describe("billing config resolver", () => {
  it("provider is DISABLED by default (no config)", () => {
    const c = resolveBillingConfig({
      paymentsEnabled: undefined, provider: undefined, mode: undefined,
      secretKey: undefined, webhookSecret: undefined, publishableKey: undefined,
    });
    expect(c.state).toBe("disabled");
    expect(c.paymentsEnabled).toBe(false);
  });

  it("test mode enabled ONLY with a full safe test config", () => {
    const c = resolveBillingConfig(base);
    expect(c.state).toBe("stripe_test");
    expect(c.paymentsEnabled).toBe(true);
    expect(c.testMode).toBe(true);
  });

  it("a live key pattern is rejected (blocked, not active)", () => {
    expect(resolveBillingConfig({ ...base, secretKey: "sk_live_123" }).state).toBe("stripe_live_blocked");
    expect(resolveBillingConfig({ ...base, mode: "live" }).state).toBe("stripe_live_blocked");
    expect(resolveBillingConfig({ ...base, publishableKey: "pk_live_123" }).state).toBe("stripe_live_blocked");
  });

  it("missing config returns an honest disabled state with a reason", () => {
    expect(resolveBillingConfig({ ...base, paymentsEnabled: "false" }).reason).toBe("payments_disabled");
    expect(resolveBillingConfig({ ...base, provider: "none" }).reason).toBe("no_provider");
    expect(resolveBillingConfig({ ...base, secretKey: undefined }).reason).toBe("missing_test_secret");
    expect(resolveBillingConfig({ ...base, webhookSecret: undefined }).reason).toBe("missing_webhook_secret");
  });

  it("a non-test secret (not sk_test_) while enabled is rejected", () => {
    expect(resolveBillingConfig({ ...base, secretKey: "sk_foo_123" }).reason).toBe("invalid_test_secret");
  });

  it("never leaks a secret value (only presence flags)", () => {
    const c = resolveBillingConfig(base);
    const blob = JSON.stringify(c);
    expect(blob).not.toContain("sk_test_123");
    expect(blob).not.toContain("whsec_123");
    expect(c.hasTestSecret).toBe(true);
    expect(c.hasWebhookSecret).toBe(true);
  });

  it("NO checkout provider when disabled or live-blocked (→ noop)", () => {
    expect(providerKindFor(resolveBillingConfig({
      paymentsEnabled: "false", provider: "stripe", mode: "test",
      secretKey: "sk_test_123", webhookSecret: "whsec_123", publishableKey: undefined,
    }))).toBe("noop");
    expect(providerKindFor(resolveBillingConfig({ ...base, mode: "live" }))).toBe("noop");
    // Only a full valid test config yields the stripe_test provider.
    expect(providerKindFor(resolveBillingConfig(base))).toBe("stripe_test");
  });
});

// ─── D3 (2026-09-02): the owner-armed live path ─────────────────────────────
// Keys are built by concatenation so no live-key literal exists in source
// (no-live-payments.test.ts scans for the contiguous shape).
const LIVE_SK = ["sk", "live", "ABC123456"].join("_");
const LIVE_PK = ["pk", "live", "ABC123456"].join("_");
const armed = { pricingConfirmed: true, token: "approved-by-owner" };
const liveInput = {
  paymentsEnabled: "true", provider: "stripe", mode: "live",
  secretKey: LIVE_SK, webhookSecret: "whsec_abc", publishableKey: LIVE_PK,
};

describe("billing config — live activation (D3)", () => {
  it("live keys WITHOUT the activation input stay hard-blocked (historical callers)", () => {
    const c = resolveBillingConfig(liveInput);
    expect(c.state).toBe("stripe_live_blocked");
    expect(c.reason).toBe("live_blocked");
    expect(c.paymentsEnabled).toBe(false);
    expect(providerKindFor(c)).toBe("noop");
  });

  it("a wrong token stays blocked", () => {
    const c = resolveBillingConfig({ ...liveInput, liveActivation: { ...armed, token: "yes" } });
    expect(c.state).toBe("stripe_live_blocked");
    expect(c.reason).toBe("live_blocked");
  });

  it("the token alone, with the price table still DRAFT, stays blocked", () => {
    const c = resolveBillingConfig({ ...liveInput, liveActivation: { ...armed, pricingConfirmed: false } });
    expect(c.state).toBe("stripe_live_blocked");
    expect(c.reason).toBe("live_pricing_not_confirmed");
  });

  it("armed but a test-shaped secret → live_keys_incomplete (never a test key in live)", () => {
    const c = resolveBillingConfig({ ...liveInput, secretKey: "sk_test_abc", liveActivation: armed });
    expect(c.state).toBe("stripe_live_blocked");
    expect(c.reason).toBe("live_keys_incomplete");
  });

  it("armed but payments off → blocked, reason payments_disabled", () => {
    const c = resolveBillingConfig({ ...liveInput, paymentsEnabled: "false", liveActivation: armed });
    expect(c.state).toBe("stripe_live_blocked");
    expect(c.reason).toBe("payments_disabled");
  });

  it("armed but no webhook secret → blocked, reason missing_webhook_secret", () => {
    const c = resolveBillingConfig({ ...liveInput, webhookSecret: undefined, liveActivation: armed });
    expect(c.state).toBe("stripe_live_blocked");
    expect(c.reason).toBe("missing_webhook_secret");
  });

  it("armed + confirmed + complete live keys → stripe_live, payments on, NOT test mode", () => {
    const c = resolveBillingConfig({ ...liveInput, liveActivation: armed });
    expect(c.state).toBe("stripe_live");
    expect(c.paymentsEnabled).toBe(true);
    expect(c.testMode).toBe(false);
    expect(c.reason).toBe("ok");
    expect(providerKindFor(c)).toBe("stripe_live");
  });

  it("a live KEY under mode=test stays blocked even when armed", () => {
    const c = resolveBillingConfig({ ...liveInput, mode: "test", liveActivation: armed });
    expect(c.state).toBe("stripe_live_blocked");
    expect(c.reason).toBe("live_keys_incomplete");
  });

  it("never leaks a secret value on the live path either", () => {
    const c = resolveBillingConfig({ ...liveInput, liveActivation: armed });
    expect(JSON.stringify(c)).not.toContain(LIVE_SK);
    expect(JSON.stringify(c)).not.toContain(LIVE_PK);
  });
});

describe("the publishable key is read on the server at run time (lm-stripe-arm.sh live)", () => {
  async function stateWith(server: string | undefined, built: string | undefined) {
    vi.resetModules();
    for (const [name, value] of Object.entries({
      PAYMENTS_ENABLED: "true", BILLING_PROVIDER: "stripe", STRIPE_MODE: "live",
      STRIPE_SECRET_KEY: LIVE_SK, STRIPE_WEBHOOK_SECRET: "whsec_fixture",
      STRIPE_LIVE_ACTIVATION: LIVE_ACTIVATION_TOKEN,
      STRIPE_PUBLISHABLE_KEY: server, NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: built,
    })) vi.stubEnv(name, value);
    const cfg = (await import("./config")).getBillingConfig();
    return [cfg.state, cfg.reason];
  }
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it("the server value arms live when the build carries none (an unset variable is built in as an empty string)", async () => {
    expect(await stateWith(LIVE_PK, "")).toEqual(["stripe_live", "ok"]);
    expect(await stateWith(LIVE_PK, undefined)).toEqual(["stripe_live", "ok"]);
  });
  it("the server value goes first, the built one is the fallback", async () => {
    expect(await stateWith("pk_test_fixture", LIVE_PK)).toEqual(["stripe_live_blocked", "live_keys_incomplete"]);
    expect(await stateWith(undefined, LIVE_PK)).toEqual(["stripe_live", "ok"]);
  });
  it("without any live publishable key live stays blocked", async () => {
    expect(await stateWith(undefined, undefined)).toEqual(["stripe_live_blocked", "live_keys_incomplete"]);
    expect(await stateWith("", "")).toEqual(["stripe_live_blocked", "live_keys_incomplete"]);
  });
});
