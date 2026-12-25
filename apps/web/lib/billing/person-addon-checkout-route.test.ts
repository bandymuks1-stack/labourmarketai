/**
 * OI-197 — the checkout route's person add-on branch, every collaborator
 * mocked, with a TEST-ONLY fixture add-on (the real catalogue holds only deferred add-ons).
 *
 *   - switch off (default) → 403 `person_billing_disabled`, nothing else runs;
 *   - switch on, a person with NO role row → the gate admits, the buyer type is
 *     consumer, and the route refuses `consumer_checkout_not_offered` (403):
 *     no organization lookup, no admission, no terms record, no session;
 *   - the organization checkout is untouched by the branch.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "person-1", email: "p@example.com" } as { id: string; email: string } | null,
  personOn: false,
  live: false,
}));
const readLivePaymentsEnabled = vi.hoisted(() => vi.fn(async () => false));
vi.mock("@/lib/commercial/live-payments-flag", () => ({ readLivePaymentsEnabled }));

const FIXTURE = vi.hoisted(() => ({
  slug: "test_fixture_addon",
  audience: "person",
  kind: "addon",
  launch: "sellable",
  labelKey: "test_fixture_addon",
  grants: ["person_addon.test_fixture"],
  priceDisplay: "vat_inclusive",
  billing: "subscription",
}));

vi.mock("@/lib/commercial/plan-catalogue", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/commercial/plan-catalogue")>();
  return { ...orig, getPersonAddOn: (slug: string) => (slug === FIXTURE.slug ? FIXTURE : null) };
});
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: vi.fn(() => ({ select: () => ({ eq: async () => ({ data: [] }) }) })),
  })),
}));
const ACTIVE = { state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" };
const LIVE = { ...ACTIVE, state: "stripe_live", testMode: false, mode: "live" };
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ACTIVE,
  getBillingConfigFor: () => ACTIVE,
  getPersonBillingConfig: () => {
    if (state.personOn) return state.live ? LIVE : ACTIVE;
    return { ...ACTIVE, state: "disabled", paymentsEnabled: false, testMode: false, reason: "person_billing_disabled" };
  },
  billingTrialEnabled: () => false,
}));
vi.mock("@/lib/billing/prices", () => ({
  testPriceIdFor: (k: string) => (k === "test_fixture_addon" ? "price_ADDON" : k === "company_pilot" ? "price_SERVER" : null),
  personAddOnPriceIdFor: (k: string) => (k === "test_fixture_addon" ? "price_ADDON" : null),
}));
vi.mock("@/lib/billing/orderable-plans", () => ({ readPaidPlanRowActive: vi.fn(async () => true) }));
vi.mock("@/lib/billing/billing-subject", () => ({ resolveBillingSubject: vi.fn() }));
vi.mock("@/lib/billing/customer-store", () => ({ ensureBillingCustomer: vi.fn(), ensureSubjectBillingCustomer: vi.fn() }));
vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: vi.fn() }));
vi.mock("@/lib/billing/checkout-admission", () => ({ admitCheckout: vi.fn(), readTrialHistory: vi.fn() }));
vi.mock("@/lib/billing/paid-terms-store", () => ({ recordPaidTermsAcceptance: vi.fn() }));
vi.mock("@/lib/billing/checkout-operations-store", () => ({
  openCheckoutOperation: vi.fn(),
  openPersonAddOnCheckoutOperation: vi.fn(),
  findOpenCheckoutForOtherPlan: vi.fn(async () => ({ kind: "none" })),
  closeEndedOrganizationCheckouts: vi.fn(async () => 0),
  attachProviderSession: vi.fn(),
  markCheckoutOperationFailed: vi.fn(),
  expireCheckoutOperationBySession: vi.fn(),
  markCheckoutOperationSending: vi.fn(async () => true),
  releaseUnsentCheckoutOperation: vi.fn(),
}));

import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { admitCheckout } from "@/lib/billing/checkout-admission";
import { getBillingProvider } from "@/lib/billing/provider";
import { recordPaidTermsAcceptance } from "@/lib/billing/paid-terms-store";
import { openCheckoutOperation, openPersonAddOnCheckoutOperation } from "@/lib/billing/checkout-operations-store";
import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";
import { POST } from "@/app/api/billing/test-checkout/route";

function post(body: Record<string, unknown>): Promise<Response> {
  return POST(new Request("http://localhost/api/billing/test-checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true, ...body }),
  }));
}

function nothingDownstreamRan() {
  expect(resolveBillingSubject).not.toHaveBeenCalled();
  expect(admitCheckout).not.toHaveBeenCalled();
  expect(recordPaidTermsAcceptance).not.toHaveBeenCalled();
  expect(openCheckoutOperation).not.toHaveBeenCalled();
  expect(openPersonAddOnCheckoutOperation).not.toHaveBeenCalled();
  expect(getBillingProvider).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "person-1", email: "p@example.com" };
  state.personOn = false;
  state.live = false;
});

describe("person add-on checkout branch", () => {
  it("a TEST-only request refuses a LIVE person purchase before billing", async () => {
    state.personOn = true;
    state.live = true;
    const res = await post({ planKey: FIXTURE.slug, requireTestMode: true });
    expect(res.status).toBe(412);
    expect(await res.json()).toEqual({ ok: false, reason: "test_mode_required" });
    nothingDownstreamRan();
  });

  it("switch off (default) → 403 person_billing_disabled, nothing downstream runs", async () => {
    const res = await post({ planKey: "test_fixture_addon" });
    expect(res.status).toBe(403);
    expect((await res.json()).reason).toBe("person_billing_disabled");
    expect(readLivePaymentsEnabled).not.toHaveBeenCalled();
    nothingDownstreamRan();
  });

  it("switch off refuses even a signed-out caller with the same clear code", async () => {
    state.user = null;
    const res = await post({ planKey: "test_fixture_addon" });
    expect((await res.json()).reason).toBe("person_billing_disabled");
  });

  it("switch on, a person with NO role row → consumer → 403 consumer_checkout_not_offered, no session", async () => {
    state.personOn = true;
    const res = await post({ planKey: "test_fixture_addon" });
    expect(res.status).toBe(403);
    expect((await res.json()).reason).toBe("consumer_checkout_not_offered");
    expect(readLivePaymentsEnabled).not.toHaveBeenCalled();
    nothingDownstreamRan();
  });

  it("switch on, signed out → 401 not_authenticated", async () => {
    state.personOn = true;
    state.live = true;
    state.user = null;
    const res = await post({ planKey: "test_fixture_addon" });
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe("not_authenticated");
    expect(readLivePaymentsEnabled).not.toHaveBeenCalled();
  });

  it("refuses a new LIVE person checkout before provider access or writes when the owner flag is off", async () => {
    state.personOn = true;
    state.live = true;
    const res = await post({ planKey: FIXTURE.slug });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, reason: "live_not_enabled", testMode: false });
    expect(readLivePaymentsEnabled).toHaveBeenCalledOnce();
    nothingDownstreamRan();
  });

  it("an enabled LIVE flag still requires the separate consumer terms gate", async () => {
    state.personOn = true;
    state.live = true;
    readLivePaymentsEnabled.mockResolvedValueOnce(true);
    const res = await post({ planKey: FIXTURE.slug });
    expect(res.status).toBe(403);
    expect((await res.json()).reason).toBe("consumer_checkout_not_offered");
    expect(readLivePaymentsEnabled).toHaveBeenCalledOnce();
    nothingDownstreamRan();
  });

  it("an organization plan does not enter the add-on branch (the organization subject is still resolved)", async () => {
    vi.mocked(resolveBillingSubject).mockResolvedValue({ subject: null } as never);
    const res = await post({ planKey: "company_pilot" });
    expect((await res.json()).reason).not.toBe("person_billing_disabled");
    expect(resolveBillingSubject).toHaveBeenCalled();
  });
});
