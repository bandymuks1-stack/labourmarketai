import { beforeEach, describe, expect, it, vi } from "vitest";
import { STRIPE_METADATA_PROJECT } from "./metadata-core";
import { createStripeProvider } from "./providers/stripe-test";
import { POST } from "@/app/api/billing/webhook/route";

const m = vi.hoisted(() => ({ invoice: vi.fn(), update: vi.fn(), ids: vi.fn(), vies: vi.fn(),
  getProvider: vi.fn(), record: vi.fn(), done: vi.fn(), failed: vi.fn(), sub: vi.fn(), customer: vi.fn(), queue: vi.fn(), entitlement: vi.fn() }));
vi.mock("stripe", () => ({ default: class {
  invoices = { retrieve: m.invoice, update: m.update }; customers = { listTaxIds: m.ids };
} }));
vi.mock("./config", () => ({ getBillingConfig: () => ({ state: "stripe_test", testMode: true }), requireStripeSecret: () => "unused" }));
vi.mock("./vies-client", () => ({ createViesLookup: () => m.vies }));
vi.mock("./provider", () => ({ getBillingProvider: m.getProvider }));
vi.mock("./subscription-store", () => ({ recordWebhookEvent: m.record, markWebhookFailed: m.failed, markWebhookProcessed: m.done,
  findScopedSubscription: m.sub, applyInvoicePayment: m.entitlement }));
vi.mock("./customer-store", () => ({ findSubjectBillingCustomer: m.customer }));
vi.mock("./sale-record-store", () => ({ queueInvoiceSaleReview: m.queue }));
const meta = { project: STRIPE_METADATA_PROJECT, organization_id: "org-a",
  canonical_plan_key: "company_pilot", org_tax_treatment: "reverse_charge" };
const event = { id: "evt_test_renewal", type: "invoice.created", testMode: true,
  object: { id: "inv-a", billing_reason: "subscription_cycle" } };
function baseInvoice() {
  const customer = { id: "cus-a", livemode: false, tax_exempt: "none", address: { country: "DE" },
    metadata: { ...meta, billing_subject_type: "organization" } };
  return { id: "inv-a", livemode: false, status: "draft", auto_advance: true, collection_method: "charge_automatically",
    issuer: { type: "self" }, on_behalf_of: null, customer_account: null,
    customer, customer_address: customer.address, customer_tax_exempt: "none",
    customer_tax_ids: [{ type: "eu_vat", value: "DETESTONLY" }], automatic_tax: { enabled: true, status: "complete" },
    lines: { data: [{ id: "il-plan", amount: 9500 }] },
    amount_due: 9500, amount_remaining: 9500, total: 9500, billing_reason: "subscription_cycle",
    total_taxes: [{ amount: 0, taxability_reason: "reverse_charge" }],
    parent: { subscription_details: { subscription: { id: "sub-a", customer: customer.id, livemode: false, metadata: { ...meta } } } } };
}
let invoice = baseInvoice();
async function send() {
  return POST(new Request("http://localhost/api/billing/webhook", { method: "POST", body: "{}", headers: { "stripe-signature": "fixture" } }));
}
beforeEach(() => {
  vi.resetAllMocks(); invoice = baseInvoice();
  m.invoice.mockImplementation(async () => structuredClone(invoice));
  m.update.mockImplementation(async () => { invoice.auto_advance = false; return structuredClone(invoice); });
  m.ids.mockResolvedValue({ data: [{ id: "tax-a", type: "eu_vat", value: "DETESTONLY", customer: "cus-a", livemode: false }], has_more: false });
  m.customer.mockResolvedValue({ status: "found", customerId: "cus-a" });
  m.sub.mockResolvedValue({ status: "found", row: { providerSubscriptionId: "sub-a", testMode: true } });
  m.record.mockResolvedValue("ok"); m.vies.mockResolvedValue("valid");
  m.getProvider.mockResolvedValue({ ...createStripeProvider(), constructWebhookEvent: async () => event });
});
describe("organization renewal before automatic invoice finalization", () => {
  it.each(["invalid", "unavailable"])("holds only the draft invoice for a formerly verified ID now %s, with durable operator recovery", async verdict => {
    m.vies.mockResolvedValue(verdict);
    expect(await (await send()).json()).toMatchObject({ processed: true, result: "held" });
    expect(m.vies).toHaveBeenCalledWith({ countryCode: "DE", number: "TESTONLY" });
    expect(m.customer).toHaveBeenCalledWith({ subject: { type: "organization", id: "org-a" }, testMode: true });
    expect(m.sub).toHaveBeenCalledWith({ scope: { type: "organization", id: "org-a" }, planKey: "company_pilot", testMode: true });
    expect(m.queue).toHaveBeenCalledWith(event, "renewal_vat_check");
    expect(m.queue.mock.invocationCallOrder[0]).toBeLessThan(m.update.mock.invocationCallOrder[0]);
    expect(m.update).toHaveBeenCalledWith("inv-a", { auto_advance: false, collection_method: "charge_automatically" }, { idempotencyKey: "renewal-vat-hold-inv-a" });
    m.record.mockResolvedValue("duplicate-processed");
    expect(await (await send()).json()).toMatchObject({ duplicate: true });
    expect(m.update).toHaveBeenCalledTimes(1); expect(m.entitlement).not.toHaveBeenCalled();
  });
  it("preserves an eligible automatic renewal, reading the actual tax ID and customer", async () => {
    expect(await (await send()).json()).toMatchObject({ result: "verified" });
    expect(m.queue).not.toHaveBeenCalled(); expect(m.update).not.toHaveBeenCalled();
  });
  it.each(["operator", "manual", "personal", "zero", "taxed", "other issuer"])("leaves %s invoices alone", async kind => {
    if (kind === "operator") invoice.auto_advance = false;
    if (kind === "other issuer") invoice.issuer.type = "account";
    if (kind === "manual") invoice.collection_method = "send_invoice";
    if (kind === "personal") invoice.parent.subscription_details.subscription.metadata.organization_id = "";
    if (kind === "zero") invoice.amount_due = 0;
    if (kind === "taxed") invoice.total_taxes = [{ amount: 1995, taxability_reason: "standard_rated" }];
    expect(await (await send()).json()).toMatchObject({ result: "unchanged" });
    expect(m.update).not.toHaveBeenCalled(); expect(m.queue).not.toHaveBeenCalled(); expect(m.vies).not.toHaveBeenCalled();
  });
  it.each(["org", "sub", "provider", "tax_id", "mode"])("cannot mutate an unresolved or foreign %s", async kind => {
    if (kind === "org") m.customer.mockResolvedValue({ status: "found", customerId: "other" });
    if (kind === "sub") m.sub.mockResolvedValue({ status: "found", row: { providerSubscriptionId: "other", testMode: true } });
    if (kind === "provider") invoice.customer.metadata.organization_id = "other";
    if (kind === "tax_id") m.ids.mockResolvedValue({ data: [{ type: "eu_vat", value: "DETESTONLY", customer: "other", livemode: false }], has_more: false });
    if (kind === "mode") invoice.livemode = true;
    expect((await send()).status).toBe(503);
    expect(m.update).not.toHaveBeenCalled(); expect(m.done).not.toHaveBeenCalled(); expect(m.vies).not.toHaveBeenCalled();
  });
  it("routes an invalid late invoice to review without claiming a preventive hold", async () => {
    invoice.status = "paid"; invoice.amount_remaining = 0; m.vies.mockResolvedValue("invalid");
    expect(await (await send()).json()).toMatchObject({ result: "review_only" });
    expect(m.queue).toHaveBeenCalledOnce(); expect(m.update).not.toHaveBeenCalled();
  });

  function addTaxedSupply() {
    invoice.lines.data.push({ id: "il-other-supply", amount: 100 });
    invoice.total_taxes.push({ amount: 10, taxability_reason: "standard_rated" });
    invoice.total += 110;
    invoice.amount_due += 110;
    invoice.amount_remaining += 110;
  }

  async function expectConfirmedInvoiceHold() {
    const lines = structuredClone(invoice.lines);
    const taxes = structuredClone(invoice.total_taxes);
    const res = await send();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ processed: true, result: "held" });
    expect(m.queue).toHaveBeenCalledWith(event, "renewal_vat_check");
    expect(m.queue.mock.invocationCallOrder[0]).toBeLessThan(m.update.mock.invocationCallOrder[0]);
    expect(m.update).toHaveBeenCalledTimes(1);
    expect(m.update).toHaveBeenCalledWith(invoice.id, { auto_advance: false, collection_method: "charge_automatically" }, {
      idempotencyKey: "renewal-vat-hold-" + invoice.id,
    });
    expect(m.invoice).toHaveBeenLastCalledWith(invoice.id);
    expect(m.update.mock.invocationCallOrder[0]).toBeLessThan(m.invoice.mock.invocationCallOrder.at(-1)!);
    expect(m.invoice.mock.invocationCallOrder.at(-1)!).toBeLessThan(m.done.mock.invocationCallOrder[0]);
    expect(invoice.auto_advance).toBe(false);
    expect(invoice.lines).toEqual(lines);
    expect(invoice.total_taxes).toEqual(taxes);
    expect(m.entitlement).not.toHaveBeenCalled();
  }

  it.each(["LT", "US"])("holds a reverse-charge draft with an ineligible invoice destination %s", async country => {
    invoice.customer_address = { country };
    expect(invoice.customer.address.country).toBe("DE");
    await expectConfirmedInvoiceHold();
    expect(m.vies).not.toHaveBeenCalled();
  });

  it("holds a domestic reverse-charge draft even when customer, invoice and VAT countries all equal LT", async () => {
    invoice.customer_address = { country: "LT" };
    invoice.customer.address.country = "LT";
    invoice.customer_tax_ids[0].value = "LTTESTONLY";
    m.ids.mockResolvedValue({ data: [{ id: "tax-a", type: "eu_vat", value: "LTTESTONLY", customer: "cus-a", livemode: false }], has_more: false });
    await expectConfirmedInvoiceHold();
    expect(m.vies).not.toHaveBeenCalled();
  });

  it.each(["invalid", "unavailable"])("holds a mixed draft when VIES is %s for its reverse-charge component", async verdict => {
    addTaxedSupply();
    m.vies.mockResolvedValue(verdict);
    await expectConfirmedInvoiceHold();
    expect(m.vies).toHaveBeenCalledWith({ countryCode: "DE", number: "TESTONLY" });
  });

  it("allows a mixed draft with verified, eligible reverse-charge and separately taxed supplies", async () => {
    addTaxedSupply();
    expect(await (await send()).json()).toMatchObject({ result: "verified" });
    expect(m.vies).toHaveBeenCalledOnce();
    expect(m.queue).not.toHaveBeenCalled(); expect(m.update).not.toHaveBeenCalled();
    expect(invoice.auto_advance).toBe(true);
  });

  it.each(["LT", "US", "DE"])("leaves a fully taxed invoice at %s with no reverse-charge component unchanged", async country => {
    invoice.customer_address = { country };
    invoice.total_taxes = [
      { amount: 1995, taxability_reason: "standard_rated" }, { amount: 10, taxability_reason: "reduced_rated" },
    ];
    expect(await (await send()).json()).toMatchObject({ processed: true, result: "unchanged" });
    expect(m.vies).not.toHaveBeenCalled(); expect(m.queue).not.toHaveBeenCalled(); expect(m.update).not.toHaveBeenCalled();
  });

  it.each(["ineligible destination", "unverified mixed tax"])("retries instead of acknowledging an unconfirmed hold for %s", async kind => {
    if (kind === "ineligible destination") invoice.customer_address = { country: "LT" };
    else { addTaxedSupply(); m.vies.mockResolvedValue("invalid"); }
    m.update.mockResolvedValue({ ...invoice, auto_advance: false });
    expect((await send()).status).toBe(503);
    expect(m.queue).toHaveBeenCalledOnce(); expect(m.done).not.toHaveBeenCalled();
    expect(invoice.auto_advance).toBe(true);
  });

  it("leaves a finalized mixed invoice with a valid VAT decision unchanged", async () => {
    addTaxedSupply(); invoice.status = "open";
    expect(await (await send()).json()).toMatchObject({ result: "unchanged" });
    expect(m.update).not.toHaveBeenCalled(); expect(m.queue).not.toHaveBeenCalled();
  });

  it("queues a finalized mixed invoice with invalid VAT for review without claiming a preventive hold", async () => {
    addTaxedSupply(); invoice.status = "open"; m.vies.mockResolvedValue("invalid");
    expect(await (await send()).json()).toMatchObject({ result: "review_only" });
    expect(m.update).not.toHaveBeenCalled(); expect(m.queue).toHaveBeenCalledOnce();
  });
  it("preserves a concurrently changed invoice and retries after a failed review write", async () => {
    m.vies.mockImplementationOnce(async () => { invoice.auto_advance = false; return "invalid"; });
    expect((await send()).status).toBe(503); expect(m.update).not.toHaveBeenCalled();
    invoice.auto_advance = true; m.vies.mockResolvedValue("invalid"); m.queue.mockRejectedValueOnce(Error("temporary"));
    expect((await send()).status).toBe(503); expect(m.update).not.toHaveBeenCalled();
    m.record.mockResolvedValue("duplicate-unprocessed");
    expect(await (await send()).json()).toMatchObject({ result: "held" });
    expect(m.entitlement).not.toHaveBeenCalled();
  });
  it("keeps a durable review when the provider applied the hold but its answer was lost", async () => {
    m.vies.mockResolvedValue("unavailable");
    m.update.mockImplementationOnce(async () => { invoice.auto_advance = false; throw Error("opaque"); });
    expect((await send()).status).toBe(503); expect(m.done).not.toHaveBeenCalled(); expect(m.queue).toHaveBeenCalledOnce();
    m.record.mockResolvedValue("duplicate-unprocessed");
    expect(await (await send()).json()).toMatchObject({ result: "unchanged" });
    expect(m.update).toHaveBeenCalledTimes(1); expect(m.entitlement).not.toHaveBeenCalled();
  });
  it("cannot report a hold that the follow-up invoice read does not confirm", async () => {
    m.vies.mockResolvedValue("invalid");
    m.update.mockResolvedValue({ ...invoice, auto_advance: false });
    expect((await send()).status).toBe(503); expect(m.done).not.toHaveBeenCalled();
  });
});
