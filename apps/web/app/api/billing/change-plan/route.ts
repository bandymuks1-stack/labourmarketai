import { NextResponse } from "next/server";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { getBillingConfigFor } from "@/lib/billing/config";
import { getBillingProvider, type ChangeSubscriptionPlanInput } from "@/lib/billing/provider";
import { testPriceIdFor } from "@/lib/billing/prices";
import { verifyCheckoutPrice } from "@/lib/billing/checkout-price-check";
import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { isVipOrganization } from "@/lib/billing/vip-organizations";
import { findSubjectBillingCustomer } from "@/lib/billing/customer-store";
import { readOrganizationPlanChangeRows } from "@/lib/billing/subscription-store";
import { isPaidPlanOrderableNow } from "@/lib/billing/orderable-plans";
import {
  displayedOrganizationPlan,
  evaluatePlanChangeRequest,
  isOrganizationBillingObligation,
  planChangeIdempotencyKey,
} from "@/lib/billing/plan-change-core";
import type { SubStatus } from "@/lib/billing/webhook-core";
import { paidOrdersOpen } from "@/lib/legal/paid-terms";
import { acceptPaidTermsForOrder } from "@/lib/billing/paid-terms-store";
import { evaluatePaidTermsAcceptance } from "@/lib/billing/paid-terms-core";
import { readLivePaymentsEnabled } from "@/lib/commercial/live-payments-flag";
import { readOrganizationDisputeHold } from "@/lib/billing/dispute-state";

/**
 * PLAN CHANGE between paid organization plans (OI-189): START ⇄ BUSINESS ⇄
 * PREMIUM on the organization's ONE existing Stripe subscription.
 *
 *   upgrade   → now; proration is Stripe's default;
 *   keep      → the current plan chosen again: releases a pending downgrade
 *               (terms v4 M15); with nothing pending the answer is same_plan;
 *   downgrade → at the end of the current period; nothing is deleted, the
 *               caps (#4043) refuse only NEW additions above the smaller plan.
 *
 * The client sends ONLY the target plan key. Organization, authority,
 * subscription, price and direction are resolved on the server. The local row
 * is NOT written here: the signed customer.subscription.updated event moves
 * `plan_key` (webhook-core reads the canonical metadata the change carries), so
 * a response or a redirect never grants a plan. Deny by default: a target
 * plan without its price slot or without an active plan row is refused.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The Paid Services Terms + business-buyer declarations ride with a plan
// change exactly as with a checkout (terms v4 M6); the server decides.
const Schema = z
  .object({
    planKey: z.string().min(1).max(40),
    acceptedTermsVersion: z.string().max(60).optional(),
    businessBuyerConfirmed: z.boolean().optional(),
    locale: z.string().max(5).optional(),
  })
  .strict();

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
  }
  const parsed = Schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
  }
  const targetPlanKey = parsed.data.planKey;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let orgBinding: "verified" | "missing" | "not_member" = "missing";
  let organizationId: string | null = null;
  let workspaceOrganizationId: string | null = null;
  if (user) {
    const subject = await resolveBillingSubject();
    if (subject.subject?.type === "organization") {
      workspaceOrganizationId = subject.subject.id;
      orgBinding = subject.billingAuthority ? "verified" : "not_member";
      organizationId = subject.billingAuthority ? subject.subject.id : null;
    }
  }

  // A permanent VIP organization already holds the highest plan at no charge.
  if (isVipOrganization(workspaceOrganizationId)) {
    return NextResponse.json({ ok: false, reason: "vip_organization" }, { status: 409 });
  }

  const config = getBillingConfigFor(workspaceOrganizationId);

  let disputeHold = false;
  let recordedCustomerId: string | null = null;
  let current: { planKey: string; status: SubStatus; providerSubscriptionId: string | null } | null = null;
  if (organizationId && (config.state === "stripe_test" || config.state === "stripe_live")) {
    // All tiers in one snapshot. A partial read cannot establish that the
    // displayed plan is the organization's only recurring billing obligation.
    const unavailable = () => NextResponse.json(
      { ok: false, reason: "plan_change_unavailable", testMode: config.testMode }, { status: 503 },
    );
    try {
      const rows = await readOrganizationPlanChangeRows(organizationId, config.testMode);
      if (!rows) return unavailable();
      const displayed = displayedOrganizationPlan(rows, new Date());
      const billingIds = new Set(rows.filter(isOrganizationBillingObligation).map((row) => row.provider_subscription_id));
      if (billingIds.size > 1) {
        return NextResponse.json({ ok: false, reason: "plan_change_unavailable", testMode: config.testMode }, { status: 409 });
      }
      if (displayed?.plan_key && billingIds.has(displayed.provider_subscription_id)) {
        const hold = await readOrganizationDisputeHold(rows, config.testMode);
        if (hold.kind === "incomplete" || hold.kind === "unavailable") return unavailable();
        disputeHold = hold.kind !== "none";
        recordedCustomerId = displayed.provider_customer_id;
        current = { planKey: displayed.plan_key, status: displayed.status, providerSubscriptionId: displayed.provider_subscription_id };
      }
    } catch {
      return unavailable();
    }
  }

  const gate = evaluatePlanChangeRequest({
    config,
    authenticated: Boolean(user),
    orgBinding,
    targetPlanKey,
    targetOrderable: await isPaidPlanOrderableNow(targetPlanKey),
    current,
    // N3 (review of #4056): the organization's own dispute hold (S2 scope).
    disputeHold,
  });
  if (!gate.ok) {
    return NextResponse.json({ ok: false, reason: gate.reason, testMode: config.testMode }, { status: gate.status });
  }

  // No LIVE move to another paid plan while the terms text is a draft
  // (OI-192). "keep" orders nothing.
  if (gate.direction !== "keep" && !paidOrdersOpen(config)) {
    return NextResponse.json({ ok: false, reason: "terms_not_published", testMode: config.testMode }, { status: 503 });
  }

  const currentPriceId = testPriceIdFor(gate.fromPlanKey);
  const priceId = testPriceIdFor(gate.toPlanKey);
  const providerSubscriptionId = current?.providerSubscriptionId ?? null;
  if (!currentPriceId || !priceId || !providerSubscriptionId) {
    // Defensive — the gate already covers both.
    return NextResponse.json({ ok: false, reason: "plan_not_orderable" }, { status: 400 });
  }

  const provider = await getBillingProvider();
  if (!provider.changeSubscriptionPlan) {
    return NextResponse.json({ ok: false, reason: "payments_disabled" }, { status: 400 });
  }

  if (provider.id !== config.state) {
    return NextResponse.json({ ok: false, reason: "plan_change_unavailable", testMode: config.testMode }, { status: 503 });
  }

  let expectedPending: ChangeSubscriptionPlanInput["expectedPending"];
  let upgradeSubject: NonNullable<ChangeSubscriptionPlanInput["upgradeTax"]>["subject"] | null | undefined;
  if (config.state === "stripe_live" || provider.readCommittedPlanChange) {
    const ordersOpen = config.state === "stripe_test" || await readLivePaymentsEnabled();
    const committed = provider.readCommittedPlanChange && (ordersOpen || gate.direction !== "upgrade")
      ? await provider.readCommittedPlanChange({
          providerSubscriptionId, currentPriceId, priceId, planKey: gate.toPlanKey, direction: gate.direction, allowRecovery: ordersOpen,
        })
      : { kind: "unverified" as const };
    if (committed.kind === "same_plan") {
      return NextResponse.json({ ok: false, reason: "same_plan", testMode: config.testMode }, { status: 409 });
    }
    if (committed.kind === "scheduled") {
      return NextResponse.json({
        ok: true, direction: gate.direction, effective: "period_end", effectiveAt: committed.effectiveAt, testMode: config.testMode,
      });
    }
    // A different future paid plan is a new order (Paid Services Terms §4.6),
    // including selection of a cheaper tier. Leave existing commitments alone.
    if (!ordersOpen) {
      return NextResponse.json({ ok: false, reason: "live_not_enabled", testMode: config.testMode }, { status: 503 });
    }
    if (committed.kind === "pending_downgrade_requires_keep" || committed.kind === "plan_schedule_unrecognized") {
      return NextResponse.json({ ok: false, reason: committed.kind, testMode: config.testMode }, { status: 409 });
    }
    if (committed.kind !== "changeable") {
      return NextResponse.json({ ok: false, reason: "plan_change_unavailable", testMode: config.testMode }, { status: 409 });
    }
    expectedPending = committed.pending;
    upgradeSubject = committed.upgradeSubject;
  }

  // FN-7.15 (runbook gap G-1): the target plan's configured Stripe price must
  // equal the published figure (EUR, monthly, excluding VAT) before anything
  // is recorded or changed; unreadable → refused. "keep" moves to no price.
  if (gate.direction !== "keep") {
    const priceCheck = await verifyCheckoutPrice({ planKey: gate.toPlanKey, priceId, provider });
    if (!priceCheck.ok) {
      return NextResponse.json(
        { ok: false, reason: priceCheck.reason, testMode: config.testMode },
        { status: 503 },
      );
    }
  }

  let upgradeTax: ChangeSubscriptionPlanInput["upgradeTax"];
  if (gate.direction === "upgrade") {
    const consent = evaluatePaidTermsAcceptance(parsed.data);
    if (!consent.ok) return NextResponse.json({ ok: false, reason: consent.reason, testMode: config.testMode }, { status: consent.status });
    const defer = (retry: boolean) => NextResponse.json({ ok: false, testMode: config.testMode,
      reason: retry ? "billing_tax_verification_unavailable" : "billing_tax_correction_required",
    }, { status: retry ? 503 : 409 });
    if (!organizationId || !upgradeSubject || upgradeSubject.organizationId !== organizationId
      || upgradeSubject.subscriptionId !== providerSubscriptionId || upgradeSubject.currentPlanKey !== gate.fromPlanKey) return defer(false);
    if (!provider.prepareOrganizationCheckoutTax) return defer(true);
    try {
      const scoped = { subject: { type: "organization" as const, id: organizationId }, testMode: config.testMode };
      const owned = await findSubjectBillingCustomer(scoped);
      if (owned.status !== "found") return defer(true);
      if (owned.customerId !== upgradeSubject.customerId || (recordedCustomerId && owned.customerId !== recordedCustomerId)) return defer(false);
      const tax = await provider.prepareOrganizationCheckoutTax({ customerId: owned.customerId, organizationId,
        operationId: providerSubscriptionId, readOnly: true, forUpgrade: true });
      if (!tax.ok) return defer(tax.reason === "checkout_unavailable" || tax.reason === "billing_tax_verification_unavailable");
      if (!tax.binding.useSavedAddress || !tax.confirmCurrent) return defer(false);
      const confirmCurrent = tax.confirmCurrent;
      upgradeTax = { subject: upgradeSubject, confirmCurrent: async () => {
        const latest = await findSubjectBillingCustomer(scoped);
        return latest.status === "found" && latest.customerId === owned.customerId && await confirmCurrent();
      } };
    } catch {
      return defer(true);
    }
  }

  // A move to ANOTHER paid plan is a new paid order: the current Paid Services
  // Terms are accepted and recorded first (terms v4 M6; the same helper and
  // table as the checkout). "keep" orders nothing new: it only cancels a
  // scheduled downgrade, so it needs no new acceptance.
  if (gate.direction !== "keep" && user) {
    const terms = await acceptPaidTermsForOrder({
      acceptedTermsVersion: parsed.data.acceptedTermsVersion,
      businessBuyerConfirmed: parsed.data.businessBuyerConfirmed,
      locale: parsed.data.locale,
      organizationId,
      userId: user.id,
      planKey: gate.toPlanKey,
      testMode: config.testMode,
      source: "plan_change",
    });
    if (!terms.ok) {
      return NextResponse.json({ ok: false, reason: terms.reason, testMode: config.testMode }, { status: terms.status });
    }
  }

  const result = await provider.changeSubscriptionPlan({
    expectedPending, ...(upgradeTax ? { upgradeTax } : {}),
    providerSubscriptionId,
    currentPriceId,
    priceId,
    planKey: gate.toPlanKey,
    direction: gate.direction,
    idempotencyKey: planChangeIdempotencyKey({
      providerSubscriptionId,
      fromPlanKey: gate.fromPlanKey,
      toPlanKey: gate.toPlanKey,
      nowMs: Date.now(),
    }),
  });
  if (!result.ok && (result.reason === "pending_downgrade_requires_keep" || result.reason === "plan_schedule_unrecognized")) {
    return NextResponse.json({ ok: false, reason: result.reason, testMode: config.testMode }, { status: 409 });
  }
  if (!result.ok && (result.reason === "billing_tax_correction_required" || result.reason === "billing_tax_verification_unavailable")) {
    return NextResponse.json({ ok: false, reason: result.reason, testMode: config.testMode }, { status: result.reason === "billing_tax_verification_unavailable" ? 503 : 409 });
  }
  if (!result.ok && result.reason === "plan_change_conflict") {
    return NextResponse.json({ ok: false, reason: "plan_change_unavailable", testMode: config.testMode }, { status: 409 });
  }
  if (!result.ok && result.reason === "no_pending_change") {
    return NextResponse.json({ ok: false, reason: "same_plan", testMode: config.testMode }, { status: 409 });
  }
  if (!result.ok) {
    return NextResponse.json({ ok: false, reason: "plan_change_failed", testMode: config.testMode }, { status: 502 });
  }
  return NextResponse.json({
    ok: true,
    direction: gate.direction,
    effective: result.effective,
    effectiveAt: result.effectiveAt,
    testMode: config.testMode,
  });
}
