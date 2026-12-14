/**
 * OI-197 step 9 — webhook handling of one-time AND recurring purchases.
 *
 *   A. pure: a paid payment-mode session of a one-time PERSON add-on parses to
 *      the ledger row; subscription sessions, unpaid sessions, organization
 *      sessions and unknown / recurring products never do;
 *   B. pure: only a FULL refund with a payment intent ends a one-time purchase;
 *   C. route: a one-time session is stored as `onetime_<session>` kind one_time
 *      (not linked as a subscription); an organization subscription session is
 *      linked exactly as before;
 *   D. route: charge.refunded (full) ends the one-time purchase by payment
 *      intent; a partial refund changes nothing; a store failure keeps the event
 *      open; the response of a refund stays the record-only answer;
 *   E. recurring: a cancelled add-on subscription stays granted until period
 *      end and ends with customer.subscription.deleted;
 *   F. admission: a live one-time purchase refuses a second checkout locally.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const FIXTURE = vi.hoisted(() => [
  {
    slug: "person_once",
    audience: "person",
    kind: "addon",
    launch: "sellable",
    labelKey: "person_once",
    grants: ["person_addon.once"],
    priceDisplay: "vat_inclusive",
    billing: "one_time",
    price: { status: "open", decision: "test" },
    blockedBy: [],
  },
  {
    slug: "person_monthly",
    audience: "person",
    kind: "addon",
    launch: "sellable",
    labelKey: "person_monthly",
    grants: ["person_addon.monthly"],
    priceDisplay: "vat_inclusive",
    billing: "subscription",
    price: { status: "open", decision: "test" },
    blockedBy: [],
  },
]);
vi.mock("@/lib/commercial/plan-catalogue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/commercial/plan-catalogue")>();
  return {
    ...actual,
    PERSON_ADDON_CATALOGUE: FIXTURE,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getPersonAddOn: (slug: string, catalogue: any = FIXTURE) => actual.getPersonAddOn(slug, catalogue),
  };
});
vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: vi.fn() }));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: "stripe_test", testMode: true }),
  billingStripeTaxEnabled: () => false,
}));
vi.mock("@/lib/billing/subscription-store", () => ({
  recordWebhookEvent: vi.fn(),
  markWebhookProcessed: vi.fn(),
  markWebhookFailed: vi.fn(),
  upsertSubscription: vi.fn(),
  applyInvoicePayment: vi.fn(),
  recordPaymentRefund: vi.fn(),
  readSubscriptionState: vi.fn(async () => ({ status: "none" })),
  markWebhookReview: vi.fn(),
}));
// The sale record has its own tests (sale-records, sale-record-durability).
vi.mock("@/lib/billing/sale-record-apply", () => ({ recordSaleFromEvent: vi.fn(async () => ({ kind: "skipped", reason: "test" })) }));
vi.mock("@/lib/billing/checkout-operations-store", () => ({
  completeCheckoutOperationBySession: vi.fn(async () => "ok"),
  expireCheckoutOperationBySession: vi.fn(async () => "ok"),
}));
vi.mock("@/lib/billing/billing-notices", () => ({ sendBillingNotice: vi.fn(async () => ({ kind: "skipped" })) }));

import { getBillingProvider } from "@/lib/billing/provider";
import {
  recordPaymentRefund,
  markWebhookFailed,
  markWebhookProcessed,
  recordWebhookEvent,
  upsertSubscription,
} from "@/lib/billing/subscription-store";
import { completeCheckoutOperationBySession } from "@/lib/billing/checkout-operations-store";
import { POST } from "@/app/api/billing/webhook/route";
import {
  decideOneTimeRefund,
  decidePaymentRefund,
  isOneTimePurchaseId,
  oneTimeAddOnPhase,
  parseOneTimeAddOnGrant,
} from "@/lib/billing/purchase-kind-core";
import { decideSubscriptionTransition, isHandledEventType, parseSubscriptionObject } from "@/lib/billing/webhook-core";
import { recordSaleFromEvent } from "@/lib/billing/sale-record-apply";
import { resolvePersonAddOns } from "@/lib/billing/person-addons-core";
import { decideCheckoutAdmission } from "@/lib/billing/checkout-operations-core";
import type { PersonAddOnProduct } from "@/lib/commercial/plan-catalogue";

// The store answer for a function that is not deployed yet.
const NOT_DEPLOYED = ["needs", "migration"].join("-") as Awaited<ReturnType<typeof recordPaymentRefund>>;
const CATALOGUE = FIXTURE as unknown as readonly PersonAddOnProduct[];
const T0 = 1_800_000_000;
const PAID_ONE_TIME = {
  id: "cs_once",
  mode: "payment",
  payment_status: "paid",
  client_reference_id: "person-1",
  customer: "cus_person",
  payment_intent: "pi_once",
  amount_total: 990,
  currency: "eur",
  metadata: { plan_key: "person_once", canonical_plan_key: "person_once", owner_id: "person-1", purchase_kind: "one_time" },
};

// -- A ------------------------------------------------------------------------
describe("A. parseOneTimeAddOnGrant", () => {
  it("a paid one-time person add-on session -> the ledger row", () => {
    expect(parseOneTimeAddOnGrant(PAID_ONE_TIME, T0, CATALOGUE)).toEqual({
      providerSubscriptionId: "onetime_cs_once",
      providerCheckoutSessionId: "cs_once",
      providerPaymentIntentId: "pi_once",
      providerCustomerId: "cus_person",
      ownerId: "person-1",
      planKey: "person_once",
      periodStart: new Date(T0 * 1000).toISOString(),
      amountTotal: 990,
      currency: "eur",
    });
    expect(isOneTimePurchaseId("onetime_cs_once")).toBe(true);
    expect(isOneTimePurchaseId("sub_1")).toBe(false);
  });
  it("never for a subscription session, an unpaid one, a missing marker, an organization or a recurring product", () => {
    const cases: Array<Record<string, unknown>> = [
      { ...PAID_ONE_TIME, mode: "subscription", subscription: "sub_1" },
      { ...PAID_ONE_TIME, payment_status: "unpaid" },
      { ...PAID_ONE_TIME, metadata: { ...PAID_ONE_TIME.metadata, purchase_kind: undefined } },
      { ...PAID_ONE_TIME, metadata: { ...PAID_ONE_TIME.metadata, organization_id: "org-1" } },
      { ...PAID_ONE_TIME, metadata: { ...PAID_ONE_TIME.metadata, plan_key: "person_monthly", canonical_plan_key: "person_monthly" } },
      { ...PAID_ONE_TIME, metadata: { ...PAID_ONE_TIME.metadata, plan_key: "company_pilot", canonical_plan_key: "company_pilot" } },
    ];
    for (const c of cases) expect(parseOneTimeAddOnGrant(c, T0, CATALOGUE)).toBeNull();
    expect(parseOneTimeAddOnGrant(PAID_ONE_TIME, null, CATALOGUE)).toBeNull();
  });
});

// -- B ------------------------------------------------------------------------
describe("B. decideOneTimeRefund", () => {
  it("only a full refund with a payment intent ends a one-time purchase", () => {
    expect(decideOneTimeRefund({ fullyRefunded: true, paymentIntentId: "pi_1" })).toEqual({ end: true, paymentIntentId: "pi_1" });
    expect(decideOneTimeRefund({ fullyRefunded: false, paymentIntentId: "pi_1" })).toEqual({ end: false, reason: "not_full_refund" });
    expect(decideOneTimeRefund({ fullyRefunded: true, paymentIntentId: null })).toEqual({ end: false, reason: "no_payment_intent" });
    expect(decideOneTimeRefund(null)).toEqual({ end: false, reason: "not_full_refund" });
  });
});

// -- route helpers ----------------------------------------------------------------
function withEvent(event: unknown): void {
  vi.mocked(getBillingProvider).mockResolvedValue({
    id: "stripe_test",
    active: true,
    constructWebhookEvent: vi.fn().mockResolvedValue(event),
  } as never);
}
function post(): Promise<Response> {
  return POST(new Request("http://localhost/api/billing/webhook", { method: "POST", body: "{}", headers: { "stripe-signature": "t=1,v1=x" } }));
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(recordWebhookEvent).mockResolvedValue("ok");
  vi.mocked(upsertSubscription).mockResolvedValue("ok");
  vi.mocked(recordPaymentRefund).mockResolvedValue("ok");
  vi.mocked(markWebhookProcessed).mockResolvedValue();
  vi.mocked(markWebhookFailed).mockResolvedValue();
});

// -- C ------------------------------------------------------------------------
describe("C. checkout.session.completed — one-time vs subscription", () => {
  it("a paid one-time session is stored as the person's active one-time row", async () => {
    withEvent({ id: "evt_c1", type: "checkout.session.completed", testMode: true, created: T0, object: PAID_ONE_TIME });
    const res = await post();
    expect(res.status).toBe(200);
    expect(upsertSubscription).toHaveBeenCalledTimes(1);
    expect(upsertSubscription).toHaveBeenCalledWith(expect.objectContaining({
      providerSubscriptionId: "onetime_cs_once",
      ownerId: "person-1",
      organizationId: null,
      planKey: "person_once",
      status: "active",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: null,
      kind: "one_time",
      providerCheckoutSessionId: "cs_once",
      providerPaymentIntentId: "pi_once",
      lastPaymentStatus: "succeeded",
      eventId: "evt_c1",
      eventCreated: T0,
    }));
    expect(upsertSubscription).not.toHaveBeenCalledWith(expect.objectContaining({ transitionKind: "link" }));
    expect(completeCheckoutOperationBySession).toHaveBeenCalledWith({ sessionId: "cs_once", providerSubscriptionId: "onetime_cs_once" });
    expect(markWebhookProcessed).toHaveBeenCalledWith("evt_c1");
  });

  it("an organization subscription session is linked exactly as before (no one-time fields)", async () => {
    withEvent({
      id: "evt_c2", type: "checkout.session.completed", testMode: true, created: T0,
      object: {
        id: "cs_org", mode: "subscription", subscription: "sub_org", customer: "cus_1", client_reference_id: "user-1",
        metadata: { plan_key: "company_business", canonical_plan_key: "company_business", owner_id: "user-1", organization_id: "org-1" },
      },
    });
    const res = await post();
    expect(res.status).toBe(200);
    expect(upsertSubscription).toHaveBeenCalledTimes(1);
    expect(vi.mocked(upsertSubscription).mock.calls[0][0]).toStrictEqual({
      providerSubscriptionId: "sub_org",
      providerCustomerId: "cus_1",
      ownerId: "user-1",
      planKey: "company_business",
      organizationId: "org-1",
      status: "incomplete",
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      testMode: true,
      transitionKind: "link",
      eventId: "evt_c2",
      eventCreated: T0,
    });
    expect(completeCheckoutOperationBySession).toHaveBeenCalledWith({ sessionId: "cs_org", providerSubscriptionId: "sub_org" });
  });
});

// -- D ------------------------------------------------------------------------
describe("D. charge.refunded — every refund is recorded durably per payment intent", () => {
  const refund = (refunded: boolean, id = "evt_r") => ({
    id, type: "charge.refunded", testMode: true, created: T0 + 60,
    object: { id: "ch_1", payment_intent: "pi_once", amount_refunded: refunded ? 990 : 100, currency: "eur", refunded },
  });
  it("a FULL refund is recorded (the store ends the one-time purchase in the same transaction)", async () => {
    withEvent(refund(true));
    const res = await post();
    expect(res.status).toBe(200);
    expect((await res.json()).recordOnly).toBe(true);
    expect(recordPaymentRefund).toHaveBeenCalledWith({
      paymentIntentId: "pi_once", amountRefundedCents: 990, fullyRefunded: true, currency: "eur", testMode: true,
      event: { id: "evt_r", created: T0 + 60 },
    });
    expect(upsertSubscription).not.toHaveBeenCalled();
    expect(markWebhookProcessed).toHaveBeenCalledWith("evt_r");
  });
  it("a PARTIAL refund is recorded too (amount kept, entitlement kept)", async () => {
    withEvent(refund(false));
    const res = await post();
    expect(res.status).toBe(200);
    expect(recordPaymentRefund).toHaveBeenCalledWith(expect.objectContaining({ amountRefundedCents: 100, fullyRefunded: false }));
    expect(upsertSubscription).not.toHaveBeenCalled();
  });
  it("a refund with no payment intent records nothing and is acknowledged", async () => {
    withEvent({ ...refund(true), object: { id: "ch_1", amount_refunded: 990, currency: "eur", refunded: true } });
    const res = await post();
    expect(res.status).toBe(200);
    expect(recordPaymentRefund).not.toHaveBeenCalled();
  });
  it("a store failure keeps the event open for Stripe's retry", async () => {
    vi.mocked(recordPaymentRefund).mockResolvedValue("error");
    withEvent(refund(true));
    const res = await post();
    expect(res.status).toBe(500);
    expect(markWebhookFailed).toHaveBeenCalledWith("evt_r", "error");
    expect(markWebhookProcessed).not.toHaveBeenCalled();
  });
  it("the refund function not applied yet: a RETRYABLE answer, never a silent ok (Stripe redelivers)", async () => {
    vi.mocked(recordPaymentRefund).mockResolvedValue(NOT_DEPLOYED);
    withEvent(refund(true));
    const res = await post();
    expect(res.status).toBe(503);
    expect(markWebhookFailed).toHaveBeenCalledWith("evt_r", NOT_DEPLOYED);
    expect(markWebhookProcessed).not.toHaveBeenCalled();
  });
  it("decidePaymentRefund: full and partial both record; amount normalised", () => {
    expect(decidePaymentRefund({ fullyRefunded: false, paymentIntentId: "pi_1", amountRefundedCents: 50.7, currency: "EUR" })).toEqual({
      record: true, paymentIntentId: "pi_1", amountRefundedCents: 50, fullyRefunded: false, currency: "eur",
    });
    expect(decidePaymentRefund({ fullyRefunded: true, paymentIntentId: null })).toEqual({ record: false, reason: "no_payment_intent" });
    expect(decidePaymentRefund(null)).toEqual({ record: false, reason: "no_summary" });
  });
});

// -- E ------------------------------------------------------------------------
describe("E. a recurring add-on ends at period end when cancelled", () => {
  const sub = (status: string, cancelAtPeriodEnd: boolean) =>
    parseSubscriptionObject(
      {
        id: "sub_p", customer: "cus_person", status, cancel_at_period_end: cancelAtPeriodEnd,
        items: { data: [{ current_period_start: T0, current_period_end: T0 + 30 * 86400 }] },
        metadata: { plan_key: "person_monthly", owner_id: "person-1" },
      },
      true,
    )!;
  const grants = (status: string) =>
    resolvePersonAddOns({ personBillingActive: true, rows: [{ plan_key: "person_monthly", status }], catalogue: CATALOGUE }).addOns;
  it("cancel requested: still active (and granted) until the period ends", () => {
    const s = sub("active", true);
    expect(s.status).toBe("active");
    expect(s.cancelAtPeriodEnd).toBe(true);
    expect(s.currentPeriodEnd).toBe(new Date((T0 + 30 * 86400) * 1000).toISOString());
    expect(s).not.toHaveProperty("kind");
    expect(grants(s.status).has("person_monthly")).toBe(true);
  });
  it("period end: customer.subscription.deleted -> cancelled -> no longer granted", async () => {
    withEvent({ id: "evt_d", type: "customer.subscription.deleted", testMode: true, created: T0 + 30 * 86400, object: {
      id: "sub_p", customer: "cus_person", status: "active", metadata: { plan_key: "person_monthly", owner_id: "person-1" },
    } });
    await post();
    expect(upsertSubscription).toHaveBeenCalledWith(expect.objectContaining({ providerSubscriptionId: "sub_p", status: "cancelled" }));
    expect(grants("cancelled").size).toBe(0);
  });
});

// -- F ------------------------------------------------------------------------
describe("F. admission of a second purchase of the same add-on", () => {
  it("a live one-time purchase refuses locally (no provider subscription to ask)", () => {
    expect(decideCheckoutAdmission({ local: { status: "active", providerSubscriptionId: "onetime_cs_once" }, provider: null })).toEqual({
      admit: false, reason: "subscription_exists", localStatus: "active", provider: "one_time_local",
    });
  });
  it("a refunded (cancelled) one-time purchase admits a new one", () => {
    expect(decideCheckoutAdmission({ local: { status: "cancelled", providerSubscriptionId: "onetime_cs_once" }, provider: null }).admit).toBe(true);
  });
  it("an organization subscription row is decided exactly as before", () => {
    expect(decideCheckoutAdmission({ local: { status: "active", providerSubscriptionId: "sub_org" }, provider: null })).toEqual({
      admit: false, reason: "subscription_exists", localStatus: "active", provider: "unavailable",
    });
  });
});

// -- G ------------------------------------------------------------------------
// Review of #4053: asynchronous payment methods (Stripe: the session completes
// UNPAID, then checkout.session.async_payment_succeeded / _failed).
describe("G. asynchronous payment of a one-time add-on", () => {
  const UNPAID = { ...PAID_ONE_TIME, payment_status: "unpaid" };

  it("pure: the row state per event", () => {
    expect(oneTimeAddOnPhase("checkout.session.completed", PAID_ONE_TIME)).toBe("active");
    expect(oneTimeAddOnPhase("checkout.session.completed", UNPAID)).toBe("incomplete");
    expect(oneTimeAddOnPhase("checkout.session.completed", { ...PAID_ONE_TIME, payment_status: "no_payment_required" })).toBeNull();
    expect(oneTimeAddOnPhase("checkout.session.async_payment_succeeded", PAID_ONE_TIME)).toBe("active");
    expect(oneTimeAddOnPhase("checkout.session.async_payment_succeeded", UNPAID)).toBeNull();
    expect(oneTimeAddOnPhase("checkout.session.async_payment_failed", UNPAID)).toBe("expired");
    expect(isHandledEventType("checkout.session.async_payment_succeeded")).toBe(true);
    expect(isHandledEventType("checkout.session.async_payment_failed")).toBe(true);
  });

  it("completed UNPAID: the row is PENDING (incomplete, no entitlement), the operation is completed, no grant", async () => {
    withEvent({ id: "evt_g1", type: "checkout.session.completed", testMode: true, created: T0, object: UNPAID });
    expect((await post()).status).toBe(200);
    expect(upsertSubscription).toHaveBeenCalledTimes(1);
    expect(upsertSubscription).toHaveBeenCalledWith(expect.objectContaining({
      providerSubscriptionId: "onetime_cs_once", kind: "one_time", status: "incomplete", lastPaymentStatus: "pending",
      providerPaymentIntentId: "pi_once",
    }));
    expect(completeCheckoutOperationBySession).toHaveBeenCalledWith({ sessionId: "cs_once", providerSubscriptionId: "onetime_cs_once" });
    // A pending row grants nothing.
    const held = resolvePersonAddOns({ personBillingActive: true, rows: [{ plan_key: "person_once", status: "incomplete" }], catalogue: CATALOGUE }).addOns;
    expect(held).toEqual(resolvePersonAddOns({ personBillingActive: true, rows: [], catalogue: CATALOGUE }).addOns);
    // ...but it blocks a second checkout of the same add-on (pending payment).
    expect(decideCheckoutAdmission({ local: { status: "incomplete", providerSubscriptionId: "onetime_cs_once" }, provider: null })).toMatchObject({ admit: false, provider: "one_time_local" });
  });

  it("async_payment_succeeded: the same row becomes active and the sale is recorded", async () => {
    withEvent({ id: "evt_g2", type: "checkout.session.async_payment_succeeded", testMode: true, created: T0 + 3600, object: PAID_ONE_TIME });
    expect((await post()).status).toBe(200);
    expect(upsertSubscription).toHaveBeenCalledWith(expect.objectContaining({
      providerSubscriptionId: "onetime_cs_once", status: "active", lastPaymentStatus: "succeeded", eventCreated: T0 + 3600,
    }));
    expect(recordSaleFromEvent).toHaveBeenCalledTimes(1);
    expect(markWebhookProcessed).toHaveBeenCalledWith("evt_g2");
  });

  it("async_payment_failed: the row ends (expired), never granted, no sale", async () => {
    withEvent({ id: "evt_g3", type: "checkout.session.async_payment_failed", testMode: true, created: T0 + 3600, object: UNPAID });
    expect((await post()).status).toBe(200);
    expect(upsertSubscription).toHaveBeenCalledWith(expect.objectContaining({
      providerSubscriptionId: "onetime_cs_once", status: "expired", lastPaymentStatus: "failed",
    }));
    expect(recordSaleFromEvent).not.toHaveBeenCalled();
  });

  it("an async result of a SUBSCRIPTION session moves nothing", async () => {
    withEvent({
      id: "evt_g4", type: "checkout.session.async_payment_failed", testMode: true, created: T0,
      object: { id: "cs_org", mode: "subscription", subscription: "sub_org", metadata: { plan_key: "company_business", organization_id: "org-1" } },
    });
    expect((await post()).status).toBe(200);
    expect(upsertSubscription).not.toHaveBeenCalled();
  });

  it("ordering: succeeded before completed / failed before completed are kept by the store's state machine", () => {
    const at = (s: string) => ({ status: s as never, lastEventCreatedAt: new Date(T0 * 1000).toISOString() });
    // A late "completed unpaid" never moves an active row back to pending...
    expect(decideSubscriptionTransition(at("active"), { kind: "subscription", status: "incomplete", eventCreated: T0 })).toMatchObject({ apply: false });
    // ...nor revives an expired (failed) one.
    expect(decideSubscriptionTransition(at("expired"), { kind: "subscription", status: "incomplete", eventCreated: T0 + 1 })).toMatchObject({ apply: false });
    // Pending -> active applies.
    expect(decideSubscriptionTransition(at("incomplete"), { kind: "subscription", status: "active", eventCreated: T0 + 1 })).toMatchObject({ apply: true });
  });
});
