import { describe, expect, it, vi } from "vitest";
import { organizationBillingTaxSchema } from "./organization-checkout-tax";

vi.mock("server-only", () => ({}));

describe("checkout fiscal facts do not override price or tax authority", () => {
  const address = { country: "DE", line1: "Test 1" };
  const full = { address, vatNumber: "DE000000000" };
  it("accepts bounded facts and the separate server challenge", () => {
    expect(organizationBillingTaxSchema.safeParse(full).success).toBe(true);
    expect(organizationBillingTaxSchema.safeParse({ replaceSavedTaxIds: true, priorStateToken: "a".repeat(64) }).success).toBe(true);
  });
  it.each(["amount", "price", "priceId", "currency", "discount", "tax_exempt", "automatic_tax", "verified", "vies", "customerId", "organizationId", "mode", "taxRate"])("rejects %s at every level", (key) => {
    const field = { [key]: "x" };
    for (const payload of [
      { ...full, ...field },
      { ...full, address: { ...address, ...field } },
      { replaceSavedTaxIds: true, priorStateToken: "b".repeat(64), ...field },
    ]) {
      expect(organizationBillingTaxSchema.safeParse(payload).success).toBe(false);
    }
  });
});
