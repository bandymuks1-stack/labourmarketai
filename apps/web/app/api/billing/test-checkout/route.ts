import { NextResponse } from "next/server";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import {
  billingTrialEnabled,
  getBillingConfigFor,
  getPersonBillingConfig,
} from "@/lib/billing/config";
import { organizationBillingTaxSchema, type TaxBinding } from "@/lib/billing/organization-checkout-tax";
import { checkoutSessionEndedUnpaid, getBillingProvider } from "@/lib/billing/provider";
import type { BillingProviderState } from "@/lib/billing/config-core";
import { personAddOnPriceIdFor, testPriceIdFor } from "@/lib/billing/prices";
import { startPersonAddOnCheckout } from "@/lib/billing/person-addon-checkout";
import {
  evaluateCheckoutRequest,
  evaluatePersonAddOnCheckout,
  planRequiresOrganization,
  type OrgBindingResult,
} from "@/lib/billing/checkout-core";
import { PAID_ORGANIZATION_PLAN_KEYS, getPlan } from "@/lib/billing/plans";
import { getPersonAddOn } from "@/lib/commercial/plan-catalogue";
import { readLivePaymentsEnabled } from "@/lib/commercial/live-payments-flag";
import { isPaidOrganizationPlanKey } from "@/lib/billing/plan-change-core";
import { readPaidPlanRowActive } from "@/lib/billing/orderable-plans";
import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { isVipOrganization } from "@/lib/billing/vip-organizations";
import { ensureBillingCustomer, ensureSubjectBillingCustomer } from "@/lib/billing/customer-store";
import {
  checkoutIdempotencyKey,
  checkoutMetadata,
} from "@/lib/billing/metadata-core";
import { admitCheckout, readTrialHistory } from "@/lib/billing/checkout-admission";
import { decideTrial } from "@/lib/billing/trial-core";
import { evaluatePaidTermsAcceptance, resolveCheckoutBuyerType } from "@/lib/billing/paid-terms-core";
import { paidOrdersOpen } from "@/lib/legal/paid-terms";
import { recordPaidTermsAcceptance } from "@/lib/billing/paid-terms-store";
import { isActiveLocale } from "@/lib/i18n/config";
import { verifyCheckoutPrice } from "@/lib/billing/checkout-price-check";
import {
  attachProviderSession,
  closeEndedOrganizationCheckouts,
  findOpenCheckoutForOtherPlan,
  markCheckoutOperationFailed,
  markCheckoutOperationFailedWithoutSession,
  openCheckoutOperation,
} from "@/lib/billing/checkout-operations-store";
import {
  expiresAtUnixFromIso,
  type BillingScope,
} from "@/lib/billing/checkout-operations-core";

/**
 * Shared Stripe checkout route. Each buyer must satisfy their own purchase
 * gates. A new LIVE checkout also requires the owner's database flag.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// STRICT: unknown fields (a price, an org id, a subject) are REJECTED — the
// client's inputs are the plan key and the buyer's two declarations (OI-188,
// owner directive 2026-12-08): the Paid Services Terms version they accepted
// and the business-buyer confirmation, plus the page locale as evidence.
const Schema = z
  .object({
    planKey: z.string().min(1).max(40),
    // A caller can require the sandbox, never select a billing mode or price.
    requireTestMode: z.literal(true).optional(),
    acceptedTermsVersion: z.string().max(60).optional(),
    businessBuyerConfirmed: z.boolean().optional(),
    billingTax: organizationBillingTaxSchema.optional(),
    locale: z.string().max(5).optional(),
    // Person add-ons only (consumer order): the billing interval and the
    // express request to start within the 14-day consumer period.
    interval: z.enum(["month", "year"]).optional(),
    immediateStartRequested: z.boolean().optional(),
  })
  .strict();

async function liveCheckoutRefusal(state: BillingProviderState) {
  if (state === "stripe_live" && !(await readLivePaymentsEnabled())) {
    return NextResponse.json({ ok: false, reason: "live_not_enabled", testMode: false }, { status: 503 });
  }
  return null;
}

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
  const planKey = parsed.data.planKey;
  /**
   * Audit L-07: this was `new URL(req.url).origin`, i.e. derived from the Host
   * header. A spoofed Host would place an attacker-chosen origin into the
   * Stripe success/cancel redirect. Impact was limited (the redirect belongs to
   * the attacker's own checkout session), but the return URL of a payment flow
   * has no reason to be caller-controlled. The single-domain policy already
   * says there is exactly one product origin — so use it.
   */
  const origin = CANONICAL_ORIGIN;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // OI-197 PERSON ADD-ON — its own branch, decided by the server from the
  // catalogue (the client still sends only a slug). The subject is the
  // person's identity (profiles.id): no role row, no workspace and no
  // organization is consulted. Every organization plan request skips this
  // branch and runs the organization checkout below exactly as before.
  const addOn = getPersonAddOn(planKey);
  if (addOn) {
    if (parsed.data.billingTax) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
    const personConfig = getPersonBillingConfig();
    if (parsed.data.requireTestMode && personConfig.state !== "stripe_test") {
      return NextResponse.json({ ok: false, reason: "test_mode_required" }, { status: 412 });
    }
    const personGate = evaluatePersonAddOnCheckout({
      config: personConfig,
      authenticated: Boolean(user),
      addOn,
      priceConfigured: Boolean(personAddOnPriceIdFor(planKey, parsed.data.interval ?? "month")),
    });
    if (!personGate.ok) {
      return NextResponse.json(
        { ok: false, reason: personGate.reason, testMode: personConfig.testMode },
        { status: personGate.status },
      );
    }
    const refusal = await liveCheckoutRefusal(personConfig.state);
    if (refusal) return refusal;
    // A person add-on is a CONSUMER purchase: its own terms, its own customer,
    // the gross price. Refused (`consumer_checkout_not_offered`) until the
    // consumer terms are published (lib/billing/consumer-terms-core.ts).
    const order = await startPersonAddOnCheckout({
      addOn,
      user: { id: user!.id, email: user!.email },
      interval: parsed.data.interval ?? "month",
      acceptedTermsVersion: parsed.data.acceptedTermsVersion,
      immediateStartRequested: parsed.data.immediateStartRequested,
      locale: isActiveLocale(parsed.data.locale) ? parsed.data.locale! : null,
      testMode: personConfig.testMode,
    });
    if (!order.ok) {
      return NextResponse.json(
        { ok: false, reason: order.reason, testMode: personConfig.testMode },
        { status: order.status },
      );
    }
    emitServerFunnelEvent(FUNNEL_EVENTS.checkoutStarted, {
      source: "billing",
      route: "/api/billing/test-checkout",
      metadata: { entity_type: "checkout", surface: addOn.slug, success: true },
    });
    return NextResponse.json({
      ok: true,
      url: order.url,
      testMode: personConfig.testMode,
      operationId: order.operationId,
      reused: order.reused,
      trialDays: null,
    });
  }

  let userRoles: string[] = [];
  let isAdmin = false;
  if (user) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: roles } = await (supabase as any)
      .from("profile_roles")
      .select("role")
      .eq("profile_id", user.id);
    userRoles = ((roles ?? []) as { role: string }[]).map((r) => r.role);
    isAdmin = userRoles.includes("admin");
  }

  // M-P0-7 subject binding (Stripe TEST multi-subject v2): the VALIDATED
  // active workspace proposes the billing subject; the `manage-billing`
  // capability (owner/admin membership — never bare membership, never
  // engagement) decides authority. The client sends ONLY a plan key — no org
  // id, no price, no subject can be supplied.
  let orgBinding: OrgBindingResult = "not_required";
  let organizationId: string | null = null;
  // The workspace organization, authority or not — the pilot list is checked
  // against it so a non-pilot organization reads billing as off.
  let workspaceOrganizationId: string | null = null;
  const planAudience = getPlan(planKey)?.audience;
  if (user && planAudience && planRequiresOrganization(planAudience)) {
    const subject = await resolveBillingSubject();
    if (subject.subject?.type === "organization") {
      orgBinding = subject.billingAuthority ? "verified" : "not_member";
      workspaceOrganizationId = subject.subject.id;
      organizationId = subject.billingAuthority ? subject.subject.id : null;
    } else {
      orgBinding = "missing";
    }
  }

  // A permanent VIP organization already holds the highest plan at no charge
  // (owner decision 2026-11-15): no checkout, no card, no subscription for it.
  if (isVipOrganization(workspaceOrganizationId)) {
    return NextResponse.json({ ok: false, reason: "vip_organization" }, { status: 409 });
  }

  const config = getBillingConfigFor(workspaceOrganizationId);
  if (parsed.data.requireTestMode && config.state !== "stripe_test") {
    return NextResponse.json({ ok: false, reason: "test_mode_required" }, { status: 412 });
  }
  const gate = evaluateCheckoutRequest({
    config,
    authenticated: Boolean(user),
    planKey,
    userRoles,
    isAdmin,
    priceConfigured: Boolean(testPriceIdFor(planKey)),
    orgBinding,
    // OI-189: a paid organization plan is orderable only while its
    // `public.plans` row is active and priced (unreadable → not active).
    planRowActive: isPaidOrganizationPlanKey(planKey) ? await readPaidPlanRowActive(planKey) : undefined,
  });
  if (!gate.ok) {
    return NextResponse.json(
      { ok: false, reason: gate.reason, testMode: config.testMode },
      { status: gate.status },
    );
  }

  // No LIVE order while the terms text is a draft: the buyer could not read
  // what they accept (OI-192).
  if (!paidOrdersOpen(config)) {
    return NextResponse.json({ ok: false, reason: "terms_not_published", testMode: config.testMode }, { status: 503 });
  }

  // Paid Services Terms + business buyer (OI-188). The server is authoritative:
  // no session without the CURRENT terms version accepted and the B2B
  // confirmation, whatever the UI showed. The billing subject and buyer type
  // are decided here, never by the client (OI-193): an organization subject
  // when the organization binding holds, otherwise the buyer's own profile.
  const termsSubjectType = organizationId ? "organization" : "profile";
  const terms = evaluatePaidTermsAcceptance({
    acceptedTermsVersion: parsed.data.acceptedTermsVersion,
    businessBuyerConfirmed: parsed.data.businessBuyerConfirmed,
    buyerType: resolveCheckoutBuyerType({ subjectType: termsSubjectType }),
  });
  if (!terms.ok) {
    return NextResponse.json(
      { ok: false, reason: terms.reason, testMode: config.testMode },
      { status: terms.status },
    );
  }
  const acceptanceLocale = isActiveLocale(parsed.data.locale) ? parsed.data.locale : null;

  const refusal = await liveCheckoutRefusal(config.state);
  if (refusal) return refusal;

  const priceId = testPriceIdFor(planKey);
  if (!priceId || !user) {
    // Defensive — the gate already covers these.
    return NextResponse.json({ ok: false, reason: "price_not_configured" }, { status: 400 });
  }

  const provider = await getBillingProvider();

  // ── Pre-charge price check (FN-7.15) ─────────────────────────────────────
  // The configured provider price must equal the plan catalogue (figure from
  // plans.price_eur_monthly, EUR, monthly, tax-exclusive) BEFORE anything is
  // admitted, recorded or charged. A disagreement → 503 price_mismatch; an
  // unreadable figure or price → 503 checkout_unavailable (fail closed). No
  // operation row, no customer, no session on either refusal.
  const priceCheck = await verifyCheckoutPrice({ planKey, priceId, provider });
  if (!priceCheck.ok) {
    return NextResponse.json(
      { ok: false, reason: priceCheck.reason, testMode: config.testMode },
      { status: 503 },
    );
  }

  // ── Billing safety v1 (owner directive 2026-09-05) ────────────────────────
  // 1. ADMISSION — one active subscription per billing subject + plan. A local
  //    row in a billing state refuses a new checkout unless the PROVIDER (read)
  //    says that subscription is dead. Fail closed on an unreadable state.
  const scope: BillingScope = organizationId
    ? { type: "organization", id: organizationId }
    : { type: "profile", id: user.id };
  const admission = await admitCheckout({ scope, planKey, testMode: config.testMode, provider });
  if (!admission.admit) {
    return NextResponse.json(
      admission.reason === "subscription_exists"
        ? { ok: false, reason: "subscription_exists", subscriptionStatus: admission.localStatus, testMode: config.testMode }
        : { ok: false, reason: "checkout_unavailable", testMode: config.testMode },
      { status: admission.reason === "subscription_exists" ? 409 : 503 },
    );
  }
  // OI-189: ONE paid organization plan per organization. If the organization
  // already pays for ANOTHER paid organization plan (START / BUSINESS /
  // PREMIUM), a second checkout would bill twice: the existing subscription
  // is moved through /api/billing/change-plan instead. Same admission rule
  // (provider-verified, fail closed) for each other paid plan.
  if (scope.type === "organization" && isPaidOrganizationPlanKey(planKey)) {
    for (const other of PAID_ORGANIZATION_PLAN_KEYS) {
      if (other === planKey) continue;
      const held = await admitCheckout({ scope, planKey: other, testMode: config.testMode, provider });
      if (held && !held.admit) {
        return NextResponse.json(
          held.reason === "subscription_exists"
            ? { ok: false, reason: "plan_change_required", subscriptionStatus: held.localStatus, testMode: config.testMode }
            : { ok: false, reason: "checkout_unavailable", testMode: config.testMode },
          { status: held.reason === "subscription_exists" ? 409 : 503 },
        );
      }
    }
    // S1 (review of #4056): an OPEN checkout for another paid organization
    // plan of this organization (another tab, another billing manager) would
    // become a second paid subscription if both were paid. Refused until that
    // session completes or expires; the same plan's open session is reused
    // below (same identity, same Stripe session). Fail closed when unreadable.
    const endedUnpaid = (sessionId: string) => checkoutSessionEndedUnpaid(provider, sessionId);
    await closeEndedOrganizationCheckouts({ organizationId: scope.id, testMode: config.testMode, endedUnpaid });
    const otherOpen = await findOpenCheckoutForOtherPlan({
      scope,
      testMode: config.testMode,
      otherPlanKeys: PAID_ORGANIZATION_PLAN_KEYS.filter((k) => k !== planKey),
    });
    if (otherOpen.kind === "open") {
      return NextResponse.json(
        { ok: false, reason: "checkout_open_for_other_plan", testMode: config.testMode },
        { status: 409 },
      );
    }
    if (otherOpen.kind === "error") {
      return NextResponse.json({ ok: false, reason: "checkout_unavailable", testMode: config.testMode }, { status: 503 });
    }
  }

  // A business's VAT details belong exclusively to its own provider customer.
  const payer = { id: user.id, email: user.email };
  const customer = scope.type === "organization"
    ? await ensureSubjectBillingCustomer({ subject: scope, payer, testMode: config.testMode })
    : await ensureBillingCustomer(payer);
  if (scope.type === "organization" && !customer.ok) {
    return NextResponse.json({ ok: false, reason: "checkout_unavailable", testMode: config.testMode }, { status: 503 });
  }

  // 2. OPERATION IDENTITY — the server-side record every Checkout Session is
  //    derived from. Concurrent/duplicate requests collide on the one-open-
  //    per-scope index and REUSE the same identity → the same Stripe
  //    idempotency key → Stripe replays the same session. Its window is the
  //    session's expiry. Until the table is applied the deterministic legacy
  //    key (24h Stripe-side dedupe) stays in force; an unreadable store fails
  //    CLOSED — no session without an identity.
  const opened = await openCheckoutOperation({
    ownerId: user.id,
    organizationId,
    scope,
    planKey,
    priceId,
    testMode: config.testMode,
    source: "web",
    endedUnpaid: (sessionId) => checkoutSessionEndedUnpaid(provider, sessionId),
  });
  if (opened.kind === "error") {
    return NextResponse.json({ ok: false, reason: "checkout_unavailable", testMode: config.testMode }, { status: 503 });
  }
  // M1: the open session belongs to a COLLEAGUE (another billing manager). Its
  // identity carries their Stripe customer, so replaying it with ours is an
  // idempotency error, and opening a second one would allow paying twice.
  if (opened.kind === "reused" && opened.operation.ownerId !== null && opened.operation.ownerId !== user.id) {
    return NextResponse.json(
      { ok: false, reason: "checkout_open_by_colleague", testMode: config.testMode },
      { status: 409 },
    );
  }
  // The organization may have received a plan paid by invoice (or a paid
  // subscription) since the admission above. The invoice grant refuses while an
  // open operation exists (20261221231000); this read covers the other order.
  if (scope.type === "organization" && isPaidOrganizationPlanKey(planKey)) {
    const now = await Promise.all(
      PAID_ORGANIZATION_PLAN_KEYS.map((key) => admitCheckout({ scope, planKey: key, testMode: config.testMode, provider })),
    );
    const held = now.find((a) => !a.admit);
    if (held && !held.admit) {
      if (opened.kind === "opened") await markCheckoutOperationFailed(opened.operation.id, held.reason);
      return NextResponse.json(
        { ok: false, reason: held.reason, testMode: config.testMode },
        { status: held.reason === "subscription_exists" ? 409 : 503 },
      );
    }
  }
  // A REUSED operation may already have a payable session: only the request
  // that opened it may close it, else the next click mints a second one.
  const ownsOperation = opened.kind === "opened";
  const operation = opened.kind === "needs-migration" ? null : opened.operation;
  const operationKey = operation
    ? operation.idempotencyKey
    : checkoutIdempotencyKey({ ownerId: user.id, planKey, organizationId });

  // 3. TRIAL — 14 days, Organization plan only, once per organization. Decided
  //    server-side from the subject's stored history; unreadable history → no
  //    trial (fail closed), checkout itself is unaffected.
  const trial = decideTrial({
    planKey,
    subjectType: scope.type,
    history: await readTrialHistory({ scope, planKey, testMode: config.testMode }),
    enabled: billingTrialEnabled(),
  });
  // The Stripe key carries the trial terms: an open operation reused after the
  // owner's trial switch changed must not replay its key with different
  // parameters (Stripe answers an idempotency error). A trial checkout keeps
  // the operation's key unchanged; a checkout the switch made trial-less gets
  // its own (every other no-trial checkout keeps its key as before).
  const idempotencyKey =
    !trial.trial && trial.reason === "trial_switched_off" ? `${operationKey}_nt` : operationKey;

  // 4. TERMS ACCEPTANCE RECORD (OI-188) — stored BEFORE the provider session
  //    exists, with the organization, the user, the terms version + document
  //    hash and the business-buyer confirmation. No stored acceptance → no
  //    session (fail closed, also while the table is not yet applied).
  const acceptance = await recordPaidTermsAcceptance({
    subjectType: termsSubjectType,
    organizationId,
    userId: user.id,
    buyerType: terms.buyerType,
    planKey,
    locale: acceptanceLocale,
    testMode: config.testMode,
    checkoutOperationId: operation?.id ?? null,
  });
  if (acceptance.kind !== "recorded") {
    if (operation && ownsOperation) await markCheckoutOperationFailed(operation.id, "terms_acceptance_unavailable");
    return NextResponse.json(
      { ok: false, reason: "terms_acceptance_unavailable", testMode: config.testMode },
      { status: 503 },
    );
  }

  let organizationTax: { binding: TaxBinding; operationId: string } | undefined;
  if (scope.type === "organization") {
    if (!operation || !customer.ok || !provider.prepareOrganizationCheckoutTax || !provider.resumeOrganizationCheckout) {
      if (ownsOperation && operation) await markCheckoutOperationFailed(operation.id, "checkout_unavailable");
      return NextResponse.json({ ok: false, reason: "checkout_unavailable", testMode: config.testMode }, { status: 503 });
    }
    // A competing order for another plan can open between the admission read
    // and this reservation. Check again before touching the one customer's tax data.
    const competing = await findOpenCheckoutForOtherPlan({
      scope, testMode: config.testMode, otherPlanKeys: PAID_ORGANIZATION_PLAN_KEYS.filter((key) => key !== planKey),
    });
    if (competing.kind !== "none") {
      const reason = competing.kind === "open" ? "checkout_open_for_other_plan" : "checkout_unavailable";
      if (ownsOperation) await markCheckoutOperationFailed(operation.id, reason);
      return NextResponse.json({ ok: false, reason, testMode: config.testMode }, { status: competing.kind === "open" ? 409 : 503 });
    }
    const tax = await provider.prepareOrganizationCheckoutTax({
      organizationId: scope.id, customerId: customer.customerId, operationId: operation.id,
      readOnly: !ownsOperation, billingTax: parsed.data.billingTax,
      // A typed VAT number VIES did not confirm is said to the buyer first,
      // never dropped silently; they retry, or go on without it.
      stopOnUnconfirmedVat: !parsed.data.billingTax?.continueUnconfirmedVat,
    });
    if (!tax.ok && (ownsOperation || tax.reason !== "billing_tax_confirmation_required")) {
      if (ownsOperation) await markCheckoutOperationFailed(operation.id, tax.reason);
      const retry = tax.reason === "checkout_unavailable" || tax.reason === "billing_tax_verification_unavailable";
      // An inconclusive read or a request to change billing facts is not proof
      // that an already-issued session's verified facts changed.
      return NextResponse.json({ ...tax, testMode: config.testMode }, { status: retry ? 503 : 409 });
    }
    if (!ownsOperation) {
      const resumed = await provider.resumeOrganizationCheckout({
        sessionId: operation.providerSessionId, organizationId: scope.id, customerId: customer.customerId, planKey,
        operationId: operation.id, digest: tax.ok ? tax.binding.digest : null,
      });
      if (!resumed.ok) return NextResponse.json({ ok: false, reason: "checkout_unavailable" }, { status: 503 });
      if (resumed.state === "complete") return NextResponse.json({ ok: false, reason: "subscription_exists" }, { status: 409 });
      if (tax.ok && resumed.state === "open") {
        if (!operation.providerSessionId) {
          if (!resumed.sessionId) return NextResponse.json({ ok: false, reason: "checkout_unavailable" }, { status: 503 });
          // Closed meanwhile (the request that opened it failed): hand out no page.
          if (!(await attachProviderSession(operation.id, resumed.sessionId))) {
            return NextResponse.json({ ok: false, reason: "checkout_unavailable" }, { status: 503 });
          }
        }
        return NextResponse.json({ ok: true, url: resumed.url, testMode: config.testMode, operationId: operation.id,
          reused: true, trialDays: trial.trial ? trial.days : null });
      }
      if (resumed.state !== "expired") return NextResponse.json({ ok: false, reason: "checkout_unavailable" }, { status: 503 });
      await markCheckoutOperationFailed(operation.id, "billing_tax_changed");
      if (tax.ok) return NextResponse.json({ ok: false, reason: "billing_tax_changed", testMode: config.testMode }, { status: 409 });
    }
    if (!tax.ok) {
      return NextResponse.json({ ...tax, testMode: config.testMode }, { status: 409 });
    }
    organizationTax = { binding: tax.binding, operationId: operation.id };
  } else if (!ownsOperation && operation?.providerSessionId && provider.resumeCheckoutSession) {
    const resumed = await provider.resumeCheckoutSession(operation.providerSessionId);
    if (resumed.ok && resumed.state === "open") {
      return NextResponse.json({ ok: true, url: resumed.url, testMode: config.testMode, operationId: operation.id,
        reused: true, trialDays: trial.trial ? trial.days : null });
    }
    if (resumed.ok && resumed.state === "complete") {
      return NextResponse.json({ ok: false, reason: "subscription_exists", testMode: config.testMode }, { status: 409 });
    }
  }

  const result = await provider.createCheckoutSession({
    planKey,
    priceId,
    clientReferenceId: user.id,
    customerEmail: user.email ?? null,
    providerCustomerId: customer.ok ? customer.customerId : null,
    organizationId,
    organizationTax,
    metadata: checkoutMetadata({ planKey, ownerId: user.id, organizationId }),
    idempotencyKey,
    expiresAt: operation ? expiresAtUnixFromIso(operation.expiresAt) : undefined,
    ...(trial.trial ? { trialPeriodDays: trial.days } : {}),
    successUrl: `${origin}/dashboard/account?billing=${config.testMode ? "test_success" : "success"}`,
    cancelUrl: `${origin}/pricing?billing=${config.testMode ? "test_cancelled" : "cancelled"}`,
  });
  if (!result.ok) {
    // Close the identity so the next attempt gets a fresh one (an honest
    // provider refusal must not pin a dead key for 45 minutes).
    if (operation && ownsOperation) await markCheckoutOperationFailedWithoutSession(operation.id, result.reason);
    return NextResponse.json({ ok: false, reason: result.reason }, { status: 400 });
  }
  if (operation) await attachProviderSession(operation.id, result.sessionId);
  // Revenue funnel (2026-10-19): a provider session exists — the person is at
  // the payment step. Bounded metadata only: no identity, no price figures.
  emitServerFunnelEvent(FUNNEL_EVENTS.checkoutStarted, {
    source: "billing",
    route: "/api/billing/test-checkout",
    metadata: { entity_type: "checkout", surface: planKey, success: true },
  });
  return NextResponse.json({
    ok: true,
    url: result.url,
    testMode: config.testMode,
    // Evidence for support: which server-side operation this session belongs to.
    operationId: operation?.id ?? null,
    reused: opened.kind === "reused",
    trialDays: trial.trial ? trial.days : null,
  });
}
