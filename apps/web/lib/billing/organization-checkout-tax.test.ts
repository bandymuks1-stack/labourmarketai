import { describe, expect, it, vi } from "vitest";
import { organizationBillingTaxSchema, prepareOrganizationTax,
  type BillingTaxInput, type CustomerTaxState, type PrepareTaxInput, type TaxGateway } from "./organization-checkout-tax";

const addr = { country: "DE", line1: "Example street" };
const input: PrepareTaxInput = { organizationId: "org-a", customerId: "customer-a", operationId: "order-a", readOnly: false };
const vat = "DETESTONLY";
function fixture(state: CustomerTaxState = { address: addr, shipping: null, exemption: "none", taxIds: [] }) {
  const events: string[] = [];
  const gateway: TaxGateway = {
    read: async () => structuredClone(state),
    saveAddress: async (address) => { events.push("address"); state.address = address; },
    attachVat: async (value) => { events.push("attach"); state.taxIds = [{ type: "eu_vat", value, id: "txi-a", status: "pending" }]; },
    removeVat: async (id) => { events.push("remove:" + id); state.taxIds = state.taxIds.filter((v) => v.id !== id); },
  };
  return { state, gateway, events };
}
const savedId = { type: "eu_vat", value: vat, id: "txi-a", status: "pending" };
describe("organization tax before hosted checkout", () => {
  it("binds a newly verified EU ID to the owned customer, address and existing checkout operation", async () => {
    const { gateway, events, state } = fixture();
    const lookup = vi.fn(async () => "valid" as const);
    const order = { ...input, billingTax: { address: addr, vatNumber: vat } };
    const first = await prepareOrganizationTax(order, gateway, lookup);
    expect(lookup).toHaveBeenCalledWith({ countryCode: "DE", number: "TESTONLY" });
    expect(events).toEqual(["attach"]);
    expect(first).toMatchObject({ ok: true, binding: { treatment: "reverse_charge", useSavedAddress: true } });
    if (!first.ok) throw Error("missing tax binding");
    expect(JSON.stringify(first)).not.toContain(vat);
    state.taxIds = [{ ...savedId, status: "verified" }];
    const resumed = await prepareOrganizationTax({ ...order, readOnly: true }, gateway, lookup);
    expect(resumed).toMatchObject({ ok: true, binding: { digest: first.binding.digest } });
    const savedOnly = await prepareOrganizationTax({ ...order, billingTax: { address: addr } }, gateway, lookup);
    expect(savedOnly).toMatchObject({ ok: true, binding: { digest: first.binding.digest } });
    const moved = await prepareOrganizationTax({ ...order, readOnly: true, billingTax: { ...order.billingTax, address: { ...addr, city: "Elsewhere" } } }, gateway, lookup);
    expect(moved).toEqual({ ok: false, reason: "billing_tax_payment_open" });
    expect(events).toEqual(["attach"]);
  });
  it.each(["invalid", "unavailable"] as const)("keeps %s VAT checks taxable without attaching the unqualified ID", async (verdict) => {
    const { gateway, events } = fixture();
    const result = await prepareOrganizationTax({ ...input, billingTax: { address: addr, vatNumber: vat } }, gateway, async () => verdict);
    expect(result).toMatchObject({ ok: true, binding: { treatment: "taxable", checkedAt: null } });
    expect(events).toEqual([]);
  });
  it.each(["invalid", "unavailable"] as const)("at checkout a typed number VIES answers %s stops before any write; the buyer may go on without it", async (verdict) => {
    const moved = { ...addr, line1: "New street" };
    const { gateway, events } = fixture();
    const order = { ...input, stopOnUnconfirmedVat: true, billingTax: { address: moved, vatNumber: vat } };
    expect(await prepareOrganizationTax(order, gateway, async () => verdict)).toEqual({ ok: false, reason: "billing_tax_vat_unconfirmed" });
    expect(events).toEqual([]);
    expect(await prepareOrganizationTax({ ...order, stopOnUnconfirmedVat: false }, gateway, async () => verdict))
      .toMatchObject({ ok: true, binding: { treatment: "taxable" } });
    expect(events).toEqual(["address"]);
  });
  it("a confirmed, domestic or absent number is never stopped", async () => {
    const lookup = vi.fn(async () => "valid" as const);
    const stop = { ...input, stopOnUnconfirmedVat: true };
    expect((await prepareOrganizationTax({ ...stop, billingTax: { address: addr, vatNumber: vat } }, fixture().gateway, lookup)).ok).toBe(true);
    expect((await prepareOrganizationTax({ ...stop, billingTax: { address: { ...addr, country: "LT" }, vatNumber: "LTTESTONLY" } }, fixture({ address: null, shipping: null, exemption: "none", taxIds: [] }).gateway, async () => "unavailable")).ok).toBe(true);
    expect((await prepareOrganizationTax(stop, fixture().gateway, lookup)).ok).toBe(true);
    expect(organizationBillingTaxSchema.safeParse({ address: addr, vatNumber: vat, continueUnconfirmedVat: true }).success).toBe(true);
    expect(organizationBillingTaxSchema.safeParse({ address: addr, vatNumber: vat, continueUnconfirmedVat: false }).success).toBe(false);
  });
  it("keeps the normal no-ID hosted taxable order and preserves a domestic invoice ID", async () => {
    const plain = fixture({ address: null, exemption: "none", shipping: null, taxIds: [] });
    const lookup = vi.fn();
    expect(await prepareOrganizationTax(input, plain.gateway, lookup)).toMatchObject({ ok: true,
      binding: { treatment: "taxable", useSavedAddress: false } });
    const domestic = fixture({ address: { ...addr, country: "LT" }, exemption: "none", shipping: null,
      taxIds: [{ ...savedId, value: "LTTESTONLY" }] });
    expect(await prepareOrganizationTax(input, domestic.gateway, lookup)).toMatchObject({ ok: true,
      binding: { treatment: "taxable", useSavedAddress: true } });
    expect(domestic.events).toEqual([]);
    expect(lookup).not.toHaveBeenCalled();
  });
  it("requires confirmation for exactly one saved EU ID; stale consent and read-only resumes never delete", async () => {
    const { gateway, events, state } = fixture({ address: addr, exemption: "none", shipping: null, taxIds: [savedId] });
    const billingTax: BillingTaxInput = { address: addr, vatNumber: vat };
    const check = () => Promise.resolve("invalid" as const);
    const first = await prepareOrganizationTax({ ...input, billingTax }, gateway, check);
    if (first.ok || first.reason !== "billing_tax_confirmation_required") throw Error("missing confirmation");
    const consent = { ...billingTax, replaceSavedTaxIds: true as const, priorStateToken: first.priorStateToken };
    expect(await prepareOrganizationTax({ ...input, readOnly: true, billingTax: consent }, gateway, check)).toMatchObject({ ok: false });
    state.taxIds = [{ ...savedId, id: "txi-new" }];
    expect(await prepareOrganizationTax({ ...input, billingTax: consent }, gateway, check)).toMatchObject({
      ok: false, reason: "billing_tax_confirmation_required" });
    expect(events).toEqual([]);
    state.taxIds = [savedId];
    expect(await prepareOrganizationTax({ ...input, billingTax: consent }, gateway, async () => "unavailable")).toEqual({ ok: false, reason: "billing_tax_verification_unavailable" });
    expect(events).toEqual([]);
    expect(await prepareOrganizationTax({ ...input, billingTax: consent }, gateway, check)).toMatchObject({ ok: true,
      binding: { treatment: "taxable" } });
    expect(events).toEqual(["remove:txi-a"]);
  });
  it("accepts explicit confirmation without making the buyer reenter the saved address", async () => {
    const { gateway, events } = fixture({ address: addr, exemption: "none", shipping: null, taxIds: [savedId] });
    const first = await prepareOrganizationTax(input, gateway, async () => "invalid");
    if (first.ok || first.reason !== "billing_tax_confirmation_required") throw Error("missing challenge");
    const billingTax = organizationBillingTaxSchema.parse({ replaceSavedTaxIds: true, priorStateToken: first.priorStateToken });
    expect(await prepareOrganizationTax({ ...input, billingTax }, gateway, async () => "invalid")).toMatchObject({ ok: true, binding: { treatment: "taxable" } });
    expect(events).toEqual(["remove:txi-a"]);
    expect(organizationBillingTaxSchema.safeParse({ priorStateToken: first.priorStateToken }).success).toBe(false);
  });
  it.each(["valid", "invalid", "unavailable"] as const)("preserves an existing ID on a different same-country %s candidate", async (result) => {
    const { gateway, events, state } = fixture({ address: addr, exemption: "none", shipping: null, taxIds: [{ ...savedId, status: "verified" }] });
    const lookup = vi.fn(async () => result);
    const billingTax = { address: addr, vatNumber: "DEOTHERTEST", replaceSavedTaxIds: true as const, priorStateToken: "a".repeat(64) };
    expect(await prepareOrganizationTax({ ...input, billingTax }, gateway, lookup)).toEqual({ ok: false, reason: result === "valid"
      ? "billing_tax_correction_required" : result === "invalid" ? "billing_tax_profile_review" : "billing_tax_verification_unavailable" });
    expect(lookup).toHaveBeenCalledWith({ countryCode: "DE", number: "OTHERTEST" });
    expect(state.taxIds[0].value).toBe(vat);
    expect(events).toEqual([]);
  });
  it("validates the submitted address before deleting an invalid ID; omitted address details survive", async () => {
    const original = { ...addr, state: "Region", line2: "Unit B", postal_code: "TEST" };
    const f = fixture({ address: original, exemption: "none", shipping: null, taxIds: [savedId] });
    const form = { address: { ...addr, line1: "Different street" } };
    const first = await prepareOrganizationTax({ ...input, billingTax: form }, f.gateway, async () => "invalid");
    if (first.ok || first.reason !== "billing_tax_confirmation_required") throw Error("missing challenge");
    const order = { ...input, billingTax: { ...form, replaceSavedTaxIds: true as const, priorStateToken: first.priorStateToken } };
    const save = vi.fn(async () => { throw Error("invalid address"); });
    await expect(prepareOrganizationTax(order, { ...f.gateway, saveAddress: save }, async () => "invalid")).rejects.toThrow("invalid address");
    expect(f.events).toEqual([]);
    const patch = vi.fn(async (fields) => { f.state.address = { ...f.state.address, ...fields }; });
    expect(await prepareOrganizationTax(order, { ...f.gateway, saveAddress: patch }, async () => "invalid")).toMatchObject({ ok: true });
    expect(patch).toHaveBeenCalledWith(form.address);
    expect(f.state.address).toEqual({ ...original, line1: form.address.line1 });
    expect(f.events).toEqual(["remove:txi-a"]);
  });
  it("never deletes another jurisdiction's ID, multiple IDs, or overrides a saved exemption or shipping address", async () => {
    for (const fields of [
      { taxIds: [{ ...savedId, value: "FRTESTONLY" }] }, { taxIds: [savedId, { ...savedId, id: "txi-b" }] },
      { exemption: "reverse" }, { shipping: { ...addr, country: "FR" } },
    ]) {
      const { gateway, events } = fixture({ address: addr, shipping: null, exemption: "none", taxIds: [], ...fields });
      const result = await prepareOrganizationTax({ ...input, billingTax: { address: addr, vatNumber: vat,
        replaceSavedTaxIds: true, priorStateToken: "a".repeat(64) } }, gateway, vi.fn());
      expect(result.ok).toBe(false);
      expect(events).toEqual([]);
    }
  });
  it("rejects client-set verification or exemption and limits the submitted facts", () => {
    expect(organizationBillingTaxSchema.safeParse({ address: addr, verified: true }).success).toBe(false);
    expect(organizationBillingTaxSchema.safeParse({ address: { ...addr, country: "XX" } }).success).toBe(false);
    expect(organizationBillingTaxSchema.safeParse({ address: addr, vatNumber: "x".repeat(33) }).success).toBe(false);
  });
});
