import { NextResponse } from "next/server";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { billingPilotPassEnabled, getBillingConfigFor } from "@/lib/billing/config";
import { getBillingProvider } from "@/lib/billing/provider";
import { testPriceIdFor } from "@/lib/billing/prices";
import { PAID_ORGANIZATION_PLAN_KEYS } from "@/lib/billing/plans";
import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { isVipOrganization } from "@/lib/billing/vip-organizations";
import { findScopedSubscription } from "@/lib/billing/subscription-store";
import { isPaidPlanOrderableNow } from "@/lib/billing/orderable-plans";
import {
  evaluatePlanChangeRequest,
  planChangeIdempotencyKey,
} from "@/lib/billing/plan-change-core";
import type { SubStatus } from "@/lib/billing/webhook-core";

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

const Schema = z.object({ planKey: z.string().min(1).max(40) }).strict();

const LIVE_STATES: readonly SubStatus[] = ["active", "trialing", "past_due", "incomplete", "unpaid"];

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

  // The organization's current paid subscription in THIS mode: the first
  // paid organization plan whose row is in a billing state. Unreadable →
  // refused (fail closed), never guessed.
  let current: { planKey: string; status: SubStatus; providerSubscriptionId: string | null } | null = null;
  if (organizationId && (config.state === "stripe_test" || config.state === "stripe_live")) {
    for (const planKey of PAID_ORGANIZATION_PLAN_KEYS) {
      const lookup = await findScopedSubscription({
        scope: { type: "organization", id: organizationId },
        planKey,
        testMode: config.testMode,
      });
      // Anything but a definite answer (store error, table not applied) → refused.
      if (lookup.status !== "found" && lookup.status !== "none") {
        return NextResponse.json({ ok: false, reason: "plan_change_unavailable", testMode: config.testMode }, { status: 503 });
      }
      if (lookup.status === "found" && LIVE_STATES.includes(lookup.row.status)) {
        current = { planKey, status: lookup.row.status, providerSubscriptionId: lookup.row.providerSubscriptionId };
        break;
      }
    }
  }

  const gate = evaluatePlanChangeRequest({
    config,
    authenticated: Boolean(user),
    orgBinding,
    targetPlanKey,
    targetOrderable: await isPaidPlanOrderableNow(targetPlanKey),
    current,
  });
  if (!gate.ok) {
    return NextResponse.json({ ok: false, reason: gate.reason, testMode: config.testMode }, { status: gate.status });
  }

  // While the owner runs the €1 pilot pass, no recurring order changes either
  // (the same switch the checkout route honours).
  if (billingPilotPassEnabled()) {
    return NextResponse.json({ ok: false, reason: "pilot_pass_active", testMode: config.testMode }, { status: 409 });
  }

  const priceId = testPriceIdFor(gate.toPlanKey);
  const providerSubscriptionId = current?.providerSubscriptionId ?? null;
  if (!priceId || !providerSubscriptionId) {
    // Defensive — the gate already covers both.
    return NextResponse.json({ ok: false, reason: "plan_not_orderable" }, { status: 400 });
  }

  const provider = await getBillingProvider();
  if (!provider.changeSubscriptionPlan) {
    return NextResponse.json({ ok: false, reason: "payments_disabled" }, { status: 400 });
  }
  const result = await provider.changeSubscriptionPlan({
    providerSubscriptionId,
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
