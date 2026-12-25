import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { activationTokenMatches, LIVE_ACTIVATION_TOKEN } from "@/lib/billing/config-core";

/**
 * Live charging needs TWO independent owner acts (MKT-7; audit 2026-10-16 B-1).
 *
 * Act one: the env token (compared in constant time). Act two: the owner-only
 * database flag `lmc_settings.live_payments_enabled`, which gates the one
 * consequential live action — opening a new live Checkout Session — and
 * fails closed when unreadable. The webhook and the portal are NOT gated by
 * act two: what Stripe already did must still be recorded and honoured.
 */
describe("act one — constant-time token comparison", () => {
  it("accepts exactly the recorded decision", () => {
    expect(activationTokenMatches(LIVE_ACTIVATION_TOKEN)).toBe(true);
  });
  it("refuses prefixes, suffixes, case changes, empty and undefined", () => {
    for (const bad of ["approved-by-owne", "approved-by-owner ", "Approved-by-owner", "", "x"]) {
      expect(activationTokenMatches(bad), bad).toBe(false);
    }
    expect(activationTokenMatches(undefined)).toBe(false);
  });
});

describe("act two — the database flag gates new live checkouts only", () => {
  const web = join(__dirname, "../..");
  const route = readFileSync(join(web, "app/api/billing/test-checkout/route.ts"), "utf8");
  const flag = readFileSync(join(web, "lib/commercial/live-payments-flag.ts"), "utf8");

  it("the checkout route refuses a live session unless the flag reads enabled", () => {
    expect(route).toContain('if (state === "stripe_live" && !(await readLivePaymentsEnabled()))');
    expect(route).toContain('reason: "live_not_enabled"');
    for (const [config, start] of [
      ["personConfig", "startPersonAddOnCheckout("],
      ["config", "verifyCheckoutPrice("],
      ["config", "openCheckoutOperation("],
      ["config", "createCheckoutSession("],
    ] as const) {
      const gate = route.indexOf('const refusal = await liveCheckoutRefusal(' + config + '.state);');
      expect(gate).toBeGreaterThan(-1);
      expect(route.indexOf(start)).toBeGreaterThan(gate);
      expect(route.slice(gate, route.indexOf(start))).toContain("if (refusal) return refusal;");
    }
  });

  it("the server can read only the owner's switch and all read failures refuse checkout", () => {
    expect(flag).toContain('import "server-only";');
    expect(flag).toMatch(/\.rpc\("lmc_flag_enabled",\s*\{\s*p_key: "live_payments_enabled",?\s*\}\)/);
    expect(flag).toContain("return !error && data === true;");
    expect(flag).toMatch(/catch \{\s*return false;/);
    expect(flag.match(/\.rpc\(/g)).toHaveLength(1);
    expect(flag).not.toMatch(/\.from\(|\.insert\(|\.update\(|\.delete\(|\.upsert\(/);
  });

  it("the webhook and the portal are not gated by act two (paid customers are honoured)", () => {
    const webhook = readFileSync(join(web, "app/api/billing/webhook/route.ts"), "utf8");
    const portal = readFileSync(join(web, "app/api/billing/portal/route.ts"), "utf8");
    expect(webhook).not.toContain("readLivePaymentsEnabled");
    expect(portal).not.toContain("readLivePaymentsEnabled");
  });

  it("the live_payments_enabled flag stays owner-only and false in code", () => {
    const flags = readFileSync(join(web, "lib/billing/lmc-flags.ts"), "utf8");
    expect(flags).toContain('live_payments_enabled: "owner_only"');
    expect(flags).toContain("export const LIVE_PAYMENTS_ENABLED = false as const;");
  });
});

describe("the owner's Stripe steps match what the code needs", () => {
  const web = join(__dirname, "../..");
  const gate = readFileSync(join(web, "../../docs/human-gates/payments-price-table-gate.md"), "utf8");

  it("step 3 subscribes the webhook to every event the code handles, and to nothing else", () => {
    const core = readFileSync(join(web, "lib/billing/webhook-core.ts"), "utf8");
    const EVENT = /["`]((?:checkout|customer|invoice|charge|refund)\.[a-z_.]+)["`]/g;
    const events = (text: string) => [...text.matchAll(EVENT)].map((m) => m[1]).sort();
    const handled = events(core.slice(core.indexOf("const HANDLED = new Set(["), core.indexOf("export function isHandledEventType")));
    expect(handled).toContain("invoice.created");
    expect(events(gate.split("\n").find((l) => l.startsWith("3. **Stripe"))!)).toEqual([...new Set(handled)]);
  });

  it("the arm script creates the one portal configuration the adapter accepts", () => {
    const arm = readFileSync(join(web, "../../ops/vps/lm-stripe-arm.sh"), "utf8");
    const adapter = readFileSync(join(web, "lib/billing/providers/stripe-test.ts"), "utf8");
    expect(adapter).toContain('c.metadata?.labourmarket_portal === "organization_vat_v1"');
    for (const setting of [
      "metadata[labourmarket_portal]=organization_vat_v1", "login_page[enabled]=false",
      "features[customer_update][enabled]=true", "features[customer_update][allowed_updates][]=email",
      "features[customer_update][allowed_updates][]=name", "features[invoice_history][enabled]=true",
      "features[payment_method_update][enabled]=true", "features[subscription_update][enabled]=false",
      "features[subscription_cancel][enabled]=true", "features[subscription_cancel][mode]=at_period_end",
      "features[subscription_cancel][proration_behavior]=none",
    ]) expect(arm, setting).toContain(`-d '${setting}'`);
    expect(arm).not.toMatch(/allowed_updates\]\[\]=(tax_id|address|shipping)/);
  });
});
