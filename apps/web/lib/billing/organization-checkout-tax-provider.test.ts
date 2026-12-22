import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStripeProvider } from "./providers/stripe-test";
import { STRIPE_METADATA_PROJECT } from "./metadata-core";

const sdk = vi.hoisted(() => ({
  customer: vi.fn(), ids: vi.fn(), open: vi.fn(), get: vi.fn(), expire: vi.fn(), update: vi.fn(), add: vi.fn(), remove: vi.fn(),
}));
vi.mock("stripe", () => ({ default: class {
  customers = { retrieve: sdk.customer, listTaxIds: sdk.ids, update: sdk.update, createTaxId: sdk.add, deleteTaxId: sdk.remove };
  checkout = { sessions: { retrieve: sdk.get, expire: sdk.expire, list: sdk.open } };
} }));
vi.mock("./config", () => ({ getBillingConfig: () => ({ state: "stripe_test" }), requireStripeSecret: () => "unused" }));
const vies = vi.hoisted(() => vi.fn());
vi.mock("./vies-client", () => ({ createViesLookup: () => vies }));

const input = { organizationId: "org-a", customerId: "cus_a", operationId: "op-a", readOnly: false };
const metadata = { project: STRIPE_METADATA_PROJECT, organization_id: input.organizationId, billing_subject_type: "organization" };
const customer = { id: input.customerId, metadata, livemode: false, tax_exempt: "none", address: { country: "DE", line1: "Example street" } };
const session = { id: "cs_a", customer: input.customerId, mode: "subscription", livemode: false, status: "open", url: "https://example.invalid/s",
  metadata: { ...metadata, plan_key: "company_pilot", org_tax_policy: "1", billing_operation_id: input.operationId, org_tax_binding: "digest" } };
const resumeInput = { ...input, sessionId: session.id, planKey: "company_pilot", digest: "digest" };

beforeEach(() => {
  vi.resetAllMocks();
  sdk.customer.mockResolvedValue(customer);
  sdk.ids.mockResolvedValue({ data: [], has_more: false });
  sdk.open.mockResolvedValue({ data: [], has_more: false });
  sdk.get.mockResolvedValue(session);
  sdk.expire.mockResolvedValue({ id: session.id, status: "expired" });
});

describe("scoped Stripe checkout VAT", () => {
  it.each([{ ...customer, metadata: { ...metadata, organization_id: "org-b" } },
    { ...customer, metadata: { ...metadata, billing_subject_type: "payer" } }, { ...customer, livemode: true }])(
    "refuses a shared, foreign or wrong-environment customer before reading tax IDs", async (row) => {
      sdk.customer.mockResolvedValue(row);
      expect(await createStripeProvider().prepareOrganizationCheckoutTax!(input)).toEqual({ ok: false, reason: "checkout_unavailable" });
      expect(sdk.ids).not.toHaveBeenCalled();
      expect(sdk.open).not.toHaveBeenCalled();
    });
  it("does not mutate a customer underneath another payable session", async () => {
    sdk.open.mockResolvedValue({ data: [session], has_more: false });
    expect(await createStripeProvider().prepareOrganizationCheckoutTax!(input)).toEqual({ ok: false, reason: "checkout_unavailable" });
    expect(sdk.open).toHaveBeenCalledWith({ customer: input.customerId, status: "open", limit: 1 });
    expect(sdk.update).not.toHaveBeenCalled();
    expect(sdk.remove).not.toHaveBeenCalled();
    expect(vies).not.toHaveBeenCalled();
  });
  it("considers every ID on the owned customer and fails safely on partial reads", async () => {
    sdk.ids.mockResolvedValue({ data: [], has_more: true });
    expect((await createStripeProvider().prepareOrganizationCheckoutTax!(input)).ok).toBe(false);
    sdk.ids.mockResolvedValue({ data: [{ id: "tax-a", type: "eu_vat", customer: "cus_other", livemode: false }], has_more: false });
    expect((await createStripeProvider().prepareOrganizationCheckoutTax!(input)).ok).toBe(false);
    expect(sdk.remove).not.toHaveBeenCalled();
  });
  it("rechecks a saved cross-border VAT ID directly before offering the same bound session", async () => {
    sdk.ids.mockResolvedValue({ data: [{ id: "tax-a", value: "DETESTONLY", type: "eu_vat", owner: { customer: input.customerId },
      livemode: false, verification: { status: "pending" } }], has_more: false });
    vies.mockResolvedValue("valid");
    const result = await createStripeProvider().prepareOrganizationCheckoutTax!({ ...input, readOnly: true });
    expect(result).toMatchObject({ ok: true, binding: { treatment: "reverse_charge", useSavedAddress: true } });
    expect(sdk.open).not.toHaveBeenCalled();
    expect(sdk.update).not.toHaveBeenCalled();
    expect(vies).toHaveBeenCalledWith({ countryCode: "DE", number: "TESTONLY" });
  });
  it("a session ended unpaid only when Stripe says 'expired'; anything unknown is no answer", async () => {
    const ask = createStripeProvider().resumeCheckoutSession!;
    for (const [fields, answer] of [
      [{ status: "expired", url: null }, { ok: true, state: "expired" }],
      [{ status: "complete", url: null }, { ok: true, state: "complete" }],
      [{ status: "open", url: null }, { ok: false, reason: "session_state_unknown" }],
      [{ status: null, url: null }, { ok: false, reason: "session_state_unknown" }],
    ] as const) {
      sdk.get.mockResolvedValue({ ...session, ...fields });
      expect(await ask(session.id)).toEqual(answer);
    }
  });
  it("reuses only a session bound to the same org, order, customer and current decision", async () => {
    const resume = createStripeProvider().resumeOrganizationCheckout!;
    expect(await resume(resumeInput)).toEqual({ ok: true, state: "open", url: session.url, sessionId: session.id });
    expect(sdk.expire).not.toHaveBeenCalled();
    for (const fields of [{ metadata: { ...session.metadata, org_tax_policy: "" } },
      { metadata: { ...session.metadata, billing_operation_id: "stale" } }, { metadata: { ...session.metadata, org_tax_binding: "old" } }]) {
      sdk.get.mockResolvedValue({ ...session, ...fields });
      expect(await resume(resumeInput)).toEqual({ ok: true, state: "expired" });
    }
    expect(sdk.expire).toHaveBeenCalledTimes(3);
    sdk.get.mockResolvedValue({ ...session, customer: "cus_other" });
    expect((await resume(resumeInput)).ok).toBe(false);
    sdk.get.mockResolvedValue({ ...session, metadata: { ...session.metadata, organization_id: "org-b" } });
    expect((await resume(resumeInput)).ok).toBe(false);
    expect(sdk.expire).toHaveBeenCalledTimes(3);
  });
  it("recovers a missing attachment only for one exact payable order after rechecking its digest", async () => {
    const resume = createStripeProvider().resumeOrganizationCheckout!;
    const lost = { ...resumeInput, sessionId: null };
    expect((await resume(lost)).ok).toBe(false);
    sdk.open.mockResolvedValue({ data: [session, session], has_more: false });
    expect((await resume(lost)).ok).toBe(false);
    sdk.open.mockResolvedValue({ data: [{ ...session, metadata: { ...session.metadata, billing_operation_id: "another" } }], has_more: false });
    expect((await resume(lost)).ok).toBe(false);
    expect(sdk.get).not.toHaveBeenCalled();
    sdk.open.mockResolvedValue({ data: [session], has_more: false });
    expect(await resume(lost)).toMatchObject({ ok: true, state: "open", sessionId: session.id, url: session.url });
    expect(sdk.expire).not.toHaveBeenCalled();
  });
  it("keeps local reservations if provider expiration is unconfirmed", async () => {
    sdk.expire.mockRejectedValue(new Error("provider details"));
    expect(await createStripeProvider().resumeOrganizationCheckout!({ ...resumeInput, digest: null }))
      .toEqual({ ok: false, reason: "checkout_unavailable" });
  });
});
