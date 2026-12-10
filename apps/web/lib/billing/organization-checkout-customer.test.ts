/**
 * The organization checkout puts the plan on the ORGANIZATION's Stripe
 * customer; the payer's is used only until 20261209210000 is applied.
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
    expect(src).toMatch(/customer\.reason === "needs-migration"\) \{\s+customer = await ensureBillingCustomer\(payer\);/);
  });
});
