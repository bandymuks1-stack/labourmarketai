/**
 * The organization checkout puts the plan on the ORGANIZATION's Stripe
 * customer. A missing organization mapping cannot back a VAT decision.
 * Static: the behaviour itself runs in test-mode-chain.integration.test.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("organization checkout — whose customer", () => {
  it("an organization scope uses the subject customer; only a profile scope uses the payer's", () => {
    const src = readFileSync(join(__dirname, "../../app/api/billing/test-checkout/route.ts"), "utf8");
    expect(src).toMatch(
      /scope\.type === "organization"\s+\? await ensureSubjectBillingCustomer\(\{ subject: scope, payer, testMode: config\.testMode \}\)\s+: await ensureBillingCustomer\(payer\)/,
    );
    expect(src).toContain('scope.type === "organization" && !customer.ok');
    expect(src).not.toContain("customer = await ensureBillingCustomer(payer);");
  });
});
