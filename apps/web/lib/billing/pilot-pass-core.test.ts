import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import * as core from "@/lib/billing/pilot-pass-core";
import {
  PILOT_PASS_DAYS,
  PILOT_PASS_PLAN_KEY,
  PILOT_PASS_PURPOSE,
  effectivePilotPassStatus,
  invoicePlanEnded,
  isPilotPassSubscriptionId,
  parsePilotPassGrant,
  summarizePilotPassSession,
} from "@/lib/billing/pilot-pass-core";
import { ORGANIZATION_PLAN_KEY, getPlan } from "@/lib/billing/plans";
import { summarizeRecordedEvent } from "@/lib/billing/webhook-core";

/**
 * The organization pilot pass ENDED 2026-11-22 and is retired as an offer
 * (FN-7.6). These tests pin both halves: nothing can sell it any more, and
 * the history of past passes still reads correctly.
 */
const ORG = "11111111-2222-3333-4444-555555555555";

describe("a past pass: the plan and period it granted", () => {
  it("was for the one paid Organization plan, for 30 days", () => {
    expect(PILOT_PASS_DAYS).toBe(30);
    expect(PILOT_PASS_PLAN_KEY).toBe(ORGANIZATION_PLAN_KEY);
    expect(getPlan(PILOT_PASS_PLAN_KEY)).toBeTruthy();
  });
});

describe("the offer is retired: nothing in the core can start or gate a sale", () => {
  it("exports no gate, no idempotency key, no session metadata and no price", () => {
    for (const gone of [
      "evaluatePilotPass",
      "pilotPassIdempotencyKey",
      "pilotPassMetadata",
      "PILOT_PASS_AMOUNT_CENTS",
      "PILOT_PASS_CURRENCY",
      "PILOT_PASS_PRODUCT_NAME",
    ]) {
      expect(Object.keys(core), gone).not.toContain(gone);
    }
  });
});

const paidSession = {
  id: "cs_live_1",
  mode: "payment",
  payment_status: "paid",
  amount_total: 100,
  currency: "eur",
  livemode: true,
  customer: "cus_1",
  client_reference_id: "p1",
  payment_intent: "pi_1",
  metadata: { lm_purpose: PILOT_PASS_PURPOSE, plan_key: PILOT_PASS_PLAN_KEY, pilot_days: "30", organization_id: ORG, owner_id: "p1" },
};
const CREATED = Date.parse("2026-10-22T10:00:00Z") / 1000;

describe("the webhook grant", () => {
  it("a paid pass becomes the organization's plan row for exactly the pilot period, from Stripe's own clock", () => {
    expect(parsePilotPassGrant(paidSession, CREATED)).toEqual({
      providerSubscriptionId: "pilotpass_cs_live_1",
      providerCustomerId: "cus_1",
      ownerId: "p1",
      organizationId: ORG,
      planKey: PILOT_PASS_PLAN_KEY,
      periodStart: "2026-10-22T10:00:00.000Z",
      periodEnd: "2026-11-21T10:00:00.000Z",
      amountTotal: 100,
      currency: "eur",
    });
  });
  it("grants nothing for an unpaid session, a subscription session, another purpose, or a missing organization/owner/time", () => {
    expect(parsePilotPassGrant({ ...paidSession, payment_status: "unpaid" }, CREATED)).toBeNull();
    expect(parsePilotPassGrant({ ...paidSession, mode: "subscription" }, CREATED)).toBeNull();
    expect(parsePilotPassGrant({ ...paidSession, metadata: { plan_key: "company_pilot" } }, CREATED)).toBeNull();
    expect(parsePilotPassGrant({ ...paidSession, metadata: { lm_purpose: PILOT_PASS_PURPOSE } }, CREATED)).toBeNull();
    expect(parsePilotPassGrant({ ...paidSession, client_reference_id: null, metadata: { ...paidSession.metadata, owner_id: "" } }, CREATED)).toBeNull();
    expect(parsePilotPassGrant(paidSession, null)).toBeNull();
    expect(parsePilotPassGrant(null, CREATED)).toBeNull();
  });
  it("a Stripe retry grants the same window, not a later one", () => {
    expect(parsePilotPassGrant(paidSession, CREATED)).toEqual(parsePilotPassGrant(paidSession, CREATED));
  });
  it("the idempotency record carries what was paid; subscription sessions keep no summary", () => {
    expect(summarizeRecordedEvent("checkout.session.completed", paidSession)).toMatchObject({
      purpose: PILOT_PASS_PURPOSE,
      session_id: "cs_live_1",
      amount_total: 100,
      currency: "eur",
      livemode: true,
      organization_id: ORG,
      plan_key: PILOT_PASS_PLAN_KEY,
      pilot_days: "30",
    });
    expect(summarizePilotPassSession({ ...paidSession, metadata: { plan_key: "company_pilot" } })).toBeNull();
    expect(summarizeRecordedEvent("checkout.session.completed", { mode: "subscription" })).toBeNull();
  });
});

describe("the pass ends by itself", () => {
  const row = { provider_subscription_id: "pilotpass_cs_live_1", status: "active", current_period_end: "2026-11-21T10:00:00.000Z" };
  it("is active until its end and expired from that moment on", () => {
    expect(effectivePilotPassStatus(row, new Date("2026-11-21T09:59:59Z"))).toBe("active");
    expect(effectivePilotPassStatus(row, new Date("2026-11-21T10:00:00Z"))).toBe("expired");
    expect(effectivePilotPassStatus({ ...row, current_period_end: null }, new Date())).toBe("expired");
  });
  it("a plan paid by invoice is over from its end date on; a card plan is never judged by its date", () => {
    const invoice = { ...row, provider_subscription_id: "manual_1" };
    expect(invoicePlanEnded(invoice, new Date("2026-11-21T09:59:59Z"))).toBe(false);
    expect(invoicePlanEnded(invoice, new Date("2026-11-21T10:00:00Z"))).toBe(true);
    expect(invoicePlanEnded({ ...invoice, current_period_end: null }, new Date())).toBe(false);
    expect(invoicePlanEnded({ ...row, provider_subscription_id: "sub_1" }, new Date("2027-01-01T00:00:00Z"))).toBe(false);
  });
  it("leaves every other plan row exactly as stored", () => {
    const sub = { provider_subscription_id: "sub_1", status: "active", current_period_end: "2020-01-01T00:00:00Z" };
    expect(effectivePilotPassStatus(sub, new Date())).toBe("active");
    expect(isPilotPassSubscriptionId("manual_x")).toBe(false);
    expect(isPilotPassSubscriptionId("pilotpass_cs_1")).toBe(true);
  });
});

describe("source pins", () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, ...p), "utf8");
  const WEB = join(__dirname, "..", "..");
  const sources = (dir: string): string[] =>
    readdirSync(join(WEB, dir)).flatMap((name) => {
      const rel = `${dir}/${name}`;
      if (statSync(join(WEB, rel)).isDirectory()) return sources(rel);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [rel] : [];
    });
  const product = () => [...sources("lib"), ...sources("app"), ...sources("components")];

  it("the billing provider has no one-time payment session any more", () => {
    for (const f of ["provider.ts", "providers/stripe-test.ts", "providers/noop.ts"]) {
      const src = read(...f.split("/"));
      expect(src, f).not.toContain("createOneTimeCheckoutSession");
      expect(src, f).not.toContain("OneTimeCheckoutInput");
      // OI-197 (owner 2026-12-09): ONE payment-mode branch exists again in the
      // adapter, for catalogue one-time PERSON add-ons only (checkoutModeFor);
      // the pass method and input type above stay gone.
      expect((src.match(/mode: "payment"/g) ?? []).length, f).toBe(f === "providers/stripe-test.ts" ? 1 : 0);
    }
  });
  it("the route answers 410 offer_ended and reads no request, user, database or provider", () => {
    const route = read("..", "..", "app", "api", "billing", "pilot-pass", "route.ts");
    expect(route).toContain('{ ok: false, reason: "offer_ended" }, { status: 410 }');
    expect(route).not.toMatch(/req\.(json|formData|text)\(|createClient|getBillingProvider|Session\(|redirect\(/);
  });
  // One pass over every product source (lib, app, components): a whole-tree
  // read is slow on a cold disk, so it gets its own timeout.
  it("the switch and every surface are gone: no source reads the switch, offers the pass or posts to the route", () => {
    const offenders: string[] = [];
    for (const f of product()) {
      const src = readFileSync(join(WEB, f), "utf8");
      if (/BILLING_PILOT_PASS_ENABLED|billingPilotPassEnabled|pilot_pass_active/.test(src)) offenders.push(`switch: ${f}`);
      if (/PilotPassInvite|PilotPassSection|readPilotPassOffer|action="\/api\/billing\/pilot-pass"/.test(src)) offenders.push(`offer: ${f}`);
    }
    expect(offenders).toEqual([]);
  }, 120_000);
  it("the webhook still records a late event for an old pass before the subscription link, and the entitlement read expires it", () => {
    const hook = read("..", "..", "app", "api", "billing", "webhook", "route.ts");
    expect(hook.indexOf("applyPilotPass(")).toBeGreaterThan(0);
    expect(hook.indexOf("applyPilotPass(")).toBeLessThan(hook.indexOf("applyCheckoutLink(event.object"));
    expect(read("effective-entitlements.ts")).toContain("effectivePilotPassStatus(real, new Date())");
    expect(read("apply-subscription-snapshot.ts")).toMatch(/status: "active",[\s\S]*cancelAtPeriodEnd: true/);
  });
  it("the account page keeps the plan fold as it was", () => {
    const page = read("..", "..", "app", "[locale]", "dashboard", "account", "page.tsx");
    expect(page).toContain('testId="account-plan-fold" defaultOpen={billingLive}');
    // "everything is free" only while billing is off
    expect(page.indexOf('accountPlan.freePilot')).toBeGreaterThan(page.indexOf("{!billingLive && ("));
  });
  it("a pass is never treated as a provider subscription by admission, replacement or reconciliation", () => {
    expect(read("checkout-operations-core.ts")).toContain('startsWith("pilotpass_")');
    expect(read("subscription-store.ts")).toContain('heldSubId.startsWith("pilotpass_")');
    expect(read("reconcile-core.ts")).toContain('startsWith("pilotpass_")');
    expect(read("reconcile.ts")).toContain('startsWith("pilotpass_")');
  });
});
