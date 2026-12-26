/**
 * OI-197 step 9 — one shared checkout for one-time AND recurring purchases.
 *
 *   A. mode selection: plans are always "subscription"; a person add-on's
 *      catalogue `billing` decides ("one_time" -> "payment");
 *   B. ORGANIZATION REGRESSION: the organization checkout route hands the
 *      provider exactly the input it always did (no mode, no buyer type, the
 *      same metadata), and the Stripe adapter turns it into exactly the
 *      session parameters it always did;
 *   C. a one-time session: payment mode, no subscription_data, no trial,
 *      metadata on the payment and the receipt, consumer = no tax-id collection;
 *   D. per-subject customer idempotency key never replays the payer customer;
 *   E. the person add-on route branch still refuses (consumer terms not live).
 */
import { mockOrganizationTax, taxableOrder } from "@/lib/test/organization-tax-fixture";
import { beforeEach, describe, expect, it, vi } from "vitest";

const supa = vi.hoisted(() => ({ user: { id: "user-1", email: "o@example.com" } }));
vi.mock("@/lib/billing/orderable-plans", () => ({
  readPaidPlanRowActive: vi.fn(async () => true),
  isPaidPlanOrderableNow: vi.fn(async () => true),
  readOrderablePaidPlanKeys: vi.fn(async () => ["company_pilot"]),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: supa.user } }) },
    from: () => ({ select: () => ({ eq: async () => ({ data: [{ role: "company" }] }) }) }),
  })),
}));
const personCfg = vi.hoisted(() => ({ state: "disabled", reason: "person_billing_disabled", testMode: true }));
const readLivePaymentsEnabled = vi.hoisted(() => vi.fn(async () => false));
vi.mock("@/lib/commercial/live-payments-flag", () => ({ readLivePaymentsEnabled }));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" }),
  getBillingConfigFor: () => ({ state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" }),
  getPersonBillingConfig: () => personCfg,
  billingTrialEnabled: () => true,
  requireStripeSecret: () => "sk_test_dummy",
  requireStripeWebhookSecret: () => "whsec_dummy",
}));
vi.mock("@/lib/billing/prices", () => ({ personAddOnPriceIdFor: () => "price_ADDON",
  testPriceIdFor: (k: string) => (k === "company_pilot" ? "price_ORG" : k.startsWith("person_") ? "price_ADDON" : null),
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => ({ subject: { type: "organization", id: "org-1" }, payerProfileId: "user-1", billingAuthority: true, role: "owner" })),
}));
vi.mock("@/lib/billing/customer-store", () => ({ ensureBillingCustomer: vi.fn(async () => ({ ok: true, customerId: "cus_1" })), ensureSubjectBillingCustomer: vi.fn(async () => ({ ok: true, customerId: "cus_1" })) }));
vi.mock("@/lib/billing/checkout-price-check", () => ({ verifyCheckoutPrice: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: vi.fn() }));
vi.mock("@/lib/billing/paid-terms-store", () => ({ recordPaidTermsAcceptance: vi.fn(async () => ({ kind: "recorded", id: "acc-1" })) }));
vi.mock("@/lib/billing/checkout-admission", () => ({ admitCheckout: vi.fn(), readTrialHistory: vi.fn() }));
vi.mock("@/lib/billing/checkout-operations-store", () => ({
  openCheckoutOperation: vi.fn(),
  findOpenCheckoutForOtherPlan: vi.fn(async () => ({ kind: "none" })),
  closeEndedOrganizationCheckouts: vi.fn(async () => 0),
  attachProviderSession: vi.fn(async () => true),
  markCheckoutOperationFailed: vi.fn(async () => undefined),
}));

const stripeSdk = vi.hoisted(() => ({ sessionsCreate: vi.fn(), pricesRetrieve: vi.fn(), customersCreate: vi.fn() }));
vi.mock("stripe", () => ({
  default: class FakeStripe {
    checkout = { sessions: { create: stripeSdk.sessionsCreate } };
    prices = { retrieve: stripeSdk.pricesRetrieve };
    customers = { create: stripeSdk.customersCreate };
  },
}));

import { getBillingProvider } from "@/lib/billing/provider";
import { admitCheckout, readTrialHistory } from "@/lib/billing/checkout-admission";
import { openCheckoutOperation } from "@/lib/billing/checkout-operations-store";
import { expiresAtUnixFromIso } from "@/lib/billing/checkout-operations-core";
import { POST } from "@/app/api/billing/test-checkout/route";
import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";
import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import { createStripeProvider } from "@/lib/billing/providers/stripe-test";
import {
  checkoutMetadata,
  subjectCustomerIdempotencyKey,
  subjectCustomerMetadata,
} from "@/lib/billing/metadata-core";
import {
  checkoutModeFor,
  personAddOnCheckoutShape,
  purchaseKindOf,
} from "@/lib/billing/purchase-kind-core";
import { PERSON_ADDON_CATALOGUE } from "@/lib/commercial/plan-catalogue";

// -- A. mode selection ---------------------------------------------------------
describe("A. checkout mode comes from the catalogue product kind", () => {
  it("every plan is a subscription (recurring)", () => {
    expect(checkoutModeFor({ kind: "plan" })).toBe("subscription");
    expect(purchaseKindOf({ kind: "plan" })).toBe("recurring");
  });
  it("a subscription add-on is a subscription; a one-time add-on is a payment", () => {
    expect(checkoutModeFor({ kind: "addon", billing: "subscription" })).toBe("subscription");
    expect(checkoutModeFor({ kind: "addon", billing: "one_time" })).toBe("payment");
    expect(purchaseKindOf({ kind: "addon", billing: "one_time" })).toBe("one_time");
  });
  it("a person add-on checkout is a consumer purchase with its mode and marker", () => {
    expect(personAddOnCheckoutShape({ kind: "addon", billing: "one_time" })).toEqual({ mode: "payment", buyerType: "consumer", purchaseKind: "one_time" });
    expect(personAddOnCheckoutShape({ kind: "addon", billing: "subscription" })).toEqual({ mode: "subscription", buyerType: "consumer", purchaseKind: "recurring" });
  });
  it("the real catalogue stays recurring (nothing one-time is offered yet)", () => {
    for (const a of PERSON_ADDON_CATALOGUE) expect(checkoutModeFor(a), a.slug).toBe("subscription");
  });
});

// -- B. organization regression -----------------------------------------------
const ORG_META = {
  project: "labourmarket.ai",
  environment: "test",
  schema_version: "1",
  canonical_plan_key: "company_pilot",
  plan_key: "company_pilot",
  owner_id: "user-1",
  organization_id: "org-1",
};
const EXPIRES_ISO = "2026-09-05T10:45:00.000Z";
const createSession = vi.fn();
function post(body: Record<string, unknown>): Promise<Response> {
  return POST(new Request("http://localhost/api/billing/test-checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getBillingProvider).mockResolvedValue({ id: "stripe_test", active: true, ...mockOrganizationTax, createCheckoutSession: createSession } as never);
  createSession.mockResolvedValue({ ok: true, url: "https://checkout.stripe.com/c/x", sessionId: "cs_1", testMode: true });
  vi.mocked(admitCheckout).mockResolvedValue({ admit: true, reason: "no_local_subscription" });
  vi.mocked(readTrialHistory).mockResolvedValue("has_history");
  vi.mocked(openCheckoutOperation).mockResolvedValue({
    kind: "opened",
    operation: { id: "op-1", scopeKey: "organization:org-1", planKey: "company_pilot", idempotencyKey: "k", expiresAt: EXPIRES_ISO, providerSessionId: null },
  } as never);
  stripeSdk.sessionsCreate.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.com/c/x" });
  stripeSdk.customersCreate.mockResolvedValue({ id: "cus_new" });
});

describe("B. organization plan checkout is unchanged (regression)", () => {
  it("the route hands the provider exactly the organization input it always did", async () => {
    const res = await post({ planKey: "company_pilot", acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true });
    expect(res.status).toBe(200);
    expect(readLivePaymentsEnabled).not.toHaveBeenCalled();
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(createSession.mock.calls[0][0]).toStrictEqual({
      planKey: "company_pilot",
      priceId: "price_ORG",
      clientReferenceId: "user-1",
      customerEmail: "o@example.com",
      providerCustomerId: "cus_1",
      organizationTax: taxableOrder,
      organizationId: "org-1",
      metadata: ORG_META,
      idempotencyKey: "k",
      expiresAt: expiresAtUnixFromIso(EXPIRES_ISO),
      successUrl: `${CANONICAL_ORIGIN}/dashboard/account?billing=test_success`,
      cancelUrl: `${CANONICAL_ORIGIN}/pricing?billing=test_cancelled`,
    });
  });

  it("organization metadata carries no purchase marker", () => {
    expect(checkoutMetadata({ planKey: "company_pilot", ownerId: "user-1", organizationId: "org-1" })).toStrictEqual(ORG_META);
  });

  it("the adapter builds exactly the subscription session it always did", async () => {
    const r = await createStripeProvider().createCheckoutSession({
      planKey: "company_pilot",
      priceId: "price_ORG",
      clientReferenceId: "user-1",
      customerEmail: "o@example.com",
      providerCustomerId: "cus_1",
      organizationTax: taxableOrder,
      organizationId: "org-1",
      metadata: ORG_META,
      idempotencyKey: "k",
      expiresAt: 1_800_000_000,
      successUrl: "https://x/s",
      cancelUrl: "https://x/c",
    });
    expect(r).toEqual({ ok: true, url: "https://checkout.stripe.com/c/x", sessionId: "cs_1", testMode: true });
    const stamped = { ...ORG_META, environment: "test", test_mode: "true", org_tax_policy: "1", org_tax_binding: taxableOrder.binding.digest,
      billing_operation_id: taxableOrder.operationId, org_tax_treatment: "taxable" };
    expect(stripeSdk.sessionsCreate).toHaveBeenCalledWith(
      {
        mode: "subscription",
        line_items: [{ price: "price_ORG", quantity: 1 }],
        client_reference_id: "user-1",
        customer: "cus_1",
        customer_email: undefined,
        success_url: "https://x/s",
        cancel_url: "https://x/c",
        automatic_tax: { enabled: true },
        billing_address_collection: "required",
        tax_id_collection: { enabled: false },
        // Terms v4 5.5: the company name is required at payment.
        name_collection: { business: { enabled: true, optional: false } },
        customer_update: { address: "auto", name: "auto" },
        custom_text: { submit: { message: "LabourMarket.ai START plan" } },
        metadata: stamped,
        subscription_data: { metadata: stamped, description: "LabourMarket.ai START plan" },
        expires_at: 1_800_000_000,
      },
      { idempotencyKey: "k" },
    );
    // toHaveBeenCalledWith ignores key order but not extra keys; pin both.
    expect(Object.keys(stripeSdk.sessionsCreate.mock.calls[0][0]).sort()).toEqual([
      "automatic_tax", "billing_address_collection", "cancel_url", "client_reference_id", "custom_text", "customer",
      "customer_email", "customer_update", "expires_at", "line_items", "metadata", "mode", "name_collection",
      "subscription_data", "success_url", "tax_id_collection",
    ]);
  });

  it("the payer customer keeps its historical idempotency key", async () => {
    await createStripeProvider().createCustomer({ ownerId: "user-1", email: "o@example.com", metadata: { a: "b" } });
    expect(stripeSdk.customersCreate.mock.calls[0][1]).toEqual({ idempotencyKey: "cus1_user-1" });
  });
});

// -- C. one-time session --------------------------------------------------------
describe("C. a one-time purchase is a payment-mode session", () => {
  const meta = checkoutMetadata({ planKey: "person_x", ownerId: "user-1", purchaseKind: "one_time" });
  const input = {
    planKey: "person_x",
    priceId: "price_ADDON",
    clientReferenceId: "user-1",
    providerCustomerId: "cus_person",
    metadata: meta,
    idempotencyKey: "k1",
    successUrl: "https://x/s",
    cancelUrl: "https://x/c",
    mode: "payment" as const,
    buyerType: "consumer" as const,
  };
  it("payment mode, no subscription data, metadata on payment + receipt, no VAT id for a consumer", async () => {
    const r = await createStripeProvider().createCheckoutSession(input);
    expect(r.ok).toBe(true);
    const params = stripeSdk.sessionsCreate.mock.calls[0][0];
    expect(params.mode).toBe("payment");
    expect(params).not.toHaveProperty("subscription_data");
    expect(params).not.toHaveProperty("tax_id_collection");
    expect(params.metadata).toEqual(expect.objectContaining({ purchase_kind: "one_time", plan_key: "person_x" }));
    expect(params.payment_intent_data.metadata).toEqual(params.metadata);
    expect(params.invoice_creation).toEqual({ enabled: true, invoice_data: { metadata: params.metadata } });
    expect(params.customer).toBe("cus_person");
    expect(params).not.toHaveProperty("customer_creation");
    expect(stripeSdk.sessionsCreate.mock.calls[0][1]).toEqual({ idempotencyKey: "k1" });
  });
  it("without a stored customer Stripe is told to create one (refunds must link)", async () => {
    await createStripeProvider().createCheckoutSession({ ...input, providerCustomerId: null, customerEmail: "p@example.com" });
    const params = stripeSdk.sessionsCreate.mock.calls[0][0];
    expect(params.customer_creation).toBe("always");
    expect(params.customer_email).toBe("p@example.com");
  });
  it("a trial is refused for a one-time payment (no session)", async () => {
    const r = await createStripeProvider().createCheckoutSession({ ...input, trialPeriodDays: 14 });
    expect(r).toEqual({ ok: false, reason: "trial_not_allowed_for_one_time" });
    expect(stripeSdk.sessionsCreate).not.toHaveBeenCalled();
  });
  it("a consumer SUBSCRIPTION add-on keeps subscription mode without tax-id collection", async () => {
    await createStripeProvider().createCheckoutSession({ ...input, mode: "subscription" });
    const params = stripeSdk.sessionsCreate.mock.calls[0][0];
    expect(params.mode).toBe("subscription");
    expect(params).not.toHaveProperty("name_collection"); // a person has no company name
    expect(params).not.toHaveProperty("tax_id_collection");
    expect(params.subscription_data).toEqual({ metadata: params.metadata });
  });
});

// -- D. per-subject customer ------------------------------------------------------
describe("D. a per-subject customer never replays the payer customer", () => {
  it("person and organization customers have their own keys, distinct from cus1_", () => {
    const person = subjectCustomerIdempotencyKey({ type: "profile", id: "user-1" });
    const org = subjectCustomerIdempotencyKey({ type: "organization", id: "org-1" });
    expect(person).toBe("cus2_profile_user-1");
    expect(org).toBe("cus2_org_org-1");
    expect(new Set([person, org, "cus1_user-1"]).size).toBe(3);
  });
  it("subject metadata names the subject", () => {
    expect(subjectCustomerMetadata({ subject: { type: "profile", id: "user-1" }, ownerId: "user-1" })).toEqual(
      expect.objectContaining({ owner_id: "user-1", billing_subject_type: "profile" }),
    );
    expect(subjectCustomerMetadata({ subject: { type: "profile", id: "user-1" }, ownerId: "user-1" })).not.toHaveProperty("organization_id");
    expect(subjectCustomerMetadata({ subject: { type: "organization", id: "org-1" }, ownerId: "user-1" })).toEqual(
      expect.objectContaining({ billing_subject_type: "organization", organization_id: "org-1" }),
    );
  });
  it("the adapter uses the given key", async () => {
    await createStripeProvider().createCustomer({ ownerId: "user-1", metadata: {}, idempotencyKey: "cus2_profile_user-1" });
    expect(stripeSdk.customersCreate.mock.calls[0][1]).toEqual({ idempotencyKey: "cus2_profile_user-1" });
  });
});

// -- E. consumer checkout still refused -----------------------------------------
describe("E. the person add-on route branch still refuses", () => {
  it("person switch off -> person_billing_disabled, nothing reaches the provider", async () => {
    const res = await post({ planKey: "person_ai_plus" });
    expect(res.status).toBe(403);
    expect((await res.json()).reason).toBe("person_billing_disabled");
    expect(createSession).not.toHaveBeenCalled();
  });
});
