import { getLocale, getTranslations } from "next-intl/server";
import { PricingPlanOption } from "@/components/app/pricing-plan-option";
import { isOrderPlan, ORDER_PLANS } from "@/lib/staffing/request-doors";

import {
  billingStripeTaxEnabled,
  billingTrialEnabled,
  getBillingConfigFor,
  getPortalBillingConfig,
  getPersonBillingConfig,
} from "@/lib/billing/config";
import { readLatestTaxEvidence } from "@/lib/billing/tax-evidence-read";
import { createClient } from "@/lib/supabase/server";
import { getEffectiveEntitlements } from "@/lib/billing/effective-entitlements";
import { VIP_PLAN_LABEL } from "@/lib/billing/vip-organizations";
import { findBillingCustomer, findSubjectBillingCustomer } from "@/lib/billing/customer-store";
import { findOrganizationPortalCustomer, portalCustomerAccess } from "@/lib/billing/portal-customer";
import { listCancelOnlySubscriptions, type OwnCancellableSubscription } from "@/lib/billing/own-subscription-cancel";
import { CancelOwnSubscriptionButton } from "@/components/app/cancel-own-subscription-button";
import { BillingPortalButton } from "@/components/app/billing-portal-button";
import { RefreshBillingStatusButton } from "@/components/app/refresh-billing-status-button";
import { TestCheckoutButton } from "@/components/marketing/test-checkout-button";
import { paidTermsConsentLabels } from "@/lib/billing/paid-terms-labels";
import { AccountBillingInvoices } from "@/components/app/account-billing-invoices";
import { PersonAddOnSection } from "@/components/app/person-addon-section";
import { readOrganizationInvoices, readPersonInvoices } from "@/lib/billing/org-invoices";
import type { OrgInvoicesResult } from "@/lib/billing/org-invoices-core";
import { readPersonAddOnAccount, type PersonAddOnAccount } from "@/lib/billing/person-addon-account";
import { personAddOnName } from "@/lib/billing/person-addons-core";
import { getPersonAddOn } from "@/lib/commercial/plan-catalogue";
import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { getPlan, ORGANIZATION_PLAN_KEY } from "@/lib/billing/plans";
import { paidOrdersOpen } from "@/lib/legal/paid-terms";
import { readLiveOrdersOpen } from "@/lib/commercial/live-payments-flag";
import { orderablePaidPlanKeys } from "@/lib/billing/orderable-plans";
import { paidOrganizationPlanDbSlug, paidOrganizationPlanRank } from "@/lib/billing/plan-change-core";
import { getPlans } from "@/lib/marketing/plans";
import { Link } from "@/lib/i18n/navigation";
import { buttonLinkClassName } from "@/components/ui/Button";
import { ChangePlanButton } from "@/components/app/change-plan-button";
import { CHECKOUT_WINDOW_MINUTES, subscriptionBlocksCheckout } from "@/lib/billing/checkout-operations-core";
import {
  awaitingProviderSync,
  classifyCheckoutReturn,
} from "@/lib/billing/checkout-return-core";
import { Card } from "@/components/ui/Card";
import { AccountBillingTaxLine } from "@/components/app/account-billing-tax-line";
import type { OpenNeedsUsageView } from "@/lib/billing/open-needs-usage";
import { openNeedsUsageReading } from "@/lib/navigation/account-plan-view";
import { billingHoldNotice } from "@/lib/billing/billing-notice-copy";
import { dateLocale } from "@/lib/time/display";

/**
 * Account → billing/subscription state (commercial safe-prep v1; harvested
 * from draft PR #893 and reimplemented against current main's
 * effective-entitlements + customer-store APIs).
 *
 * Three holes this closes on the account page:
 *   1. the checkout return `?billing=test_success` / `test_cancelled` /
 *      `portal_return` was produced by the billing routes and read by NOBODY —
 *      a completed test checkout landed on a page that said nothing had
 *      happened;
 *   2. the real (test) subscription row was never shown to its owner;
 *   3. there was no in-product way to reach the provider portal to cancel or
 *      update a card.
 *
 * Honesty: while billing is disabled this renders the disabled statement only —
 * no status theater, no buy button, no implied paid tier (payments stay OFF;
 * plans are draft_pricing). When the TEST chain is configured, the TEST badge
 * is always visible; a test subscription is never presented as a live one. The
 * return notice states that state syncs via the provider webhook — the
 * redirect itself never activates anything (guard-pinned).
 */
export async function AccountBillingSection({
  billingReturn,
  readOnly = false,
  openNeedsUsage = null,
}: {
  billingReturn?: string | null;
  /** The organization-scoped account view (`?org=`): the plan and its status
   *  only — no order, refresh or portal control and no tax line. It only
   *  withholds controls at render; it activates or binds nothing. */
  readOnly?: boolean;
  /** Read-only view only: the active-position use the submit gate enforces
   *  (`readOpenNeedsUsage`, read by the page). Display only. */
  openNeedsUsage?: OpenNeedsUsageView | null;
}) {
  const t = await getTranslations("accountBilling");
  // The 409 `checkout_open_for_other_plan` in plain words (review of #4056
  // N-d); absent in a locale → the button's English fallback.
  const tCheckout = await getTranslations("billingTest");
  // A refused order says it could not start, not that the portal did not open.
  const checkoutError = tCheckout("error");
  const openForOtherPlan = tCheckout.has("openForOtherPlan")
    ? tCheckout("openForOtherPlan", { minutes: CHECKOUT_WINDOW_MINUTES })
    : undefined;
  const openByColleague = tCheckout.has("openByColleague")
    ? tCheckout("openByColleague", { minutes: CHECKOUT_WINDOW_MINUTES })
    : undefined;
  // Pilot-aware (2026-10-21): the workspace's organization decides whether
  // billing is on for this section; outside a pilot list it reads as off.
  // resolveBillingSubject is request-cached (the entitlement read uses it too).
  const workspace = await resolveBillingSubject();
  const cfg = getBillingConfigFor(
    workspace.subject?.type === "organization" ? workspace.subject.id : null,
  );
  const ent = await getEffectiveEntitlements();

  const returnKind = classifyCheckoutReturn(billingReturn);
  // The success words follow the ADAPTER MODE, not the flag: `returned.success`
  // says "test-mode … no real money moved", which was rendered for a LIVE
  // success return too (measured 2026-09-22). Live gets the live sentence.
  const returnNotice =
    returnKind === "success"
      ? (cfg.testMode ? t("returned.success") : t("returned.successLive"))
      : returnKind === "cancelled"
        ? t("returned.cancelled")
        : returnKind === "portal"
          ? t("returned.portal")
          : null;

  const status = ent.subscriptionStatus ?? "none";
  const locale = await getLocale();
  // OI-190: why the paid plan is held — a payment dispute (open, or lost and
  // not yet followed by a new payment). Said in the page's language.
  // A plan paid by invoice is not held by a dispute over an old card payment.
  const disputeNotice = ent.disputeHold && ent.source !== "manual_override" ? billingHoldNotice(ent.disputeHold, locale) : null;
  const endsOnDate = formatPeriodEnd(ent.currentPeriodEnd, locale);
  const hasSubscription = ent.source === "subscription";
  // D3: the section is live for BOTH adapter states; the TEST badge only in test.
  const billingOn = cfg.state === "stripe_test" || cfg.state === "stripe_live";
  // Payments production calm v1 (owner §6, measured 2026-09-22): after a
  // paid return with NO subscription row yet (the webhook is still in
  // flight) the section used to say "No subscription" and offer the Order
  // button again. While the return says success and no row exists, the
  // button is withheld and a "syncing with the payment provider" notice
  // replaces it. UI withholding only — the flag activates nothing (P7); the
  // checkout route is untouched and still refuses a duplicate on its own.
  const syncing = awaitingProviderSync({
    billingOn,
    billingReturn,
    subscriptionStatus: ent.subscriptionStatus,
  });

  // Stripe Tax (owner order 2026-10-23): the last payment's VAT, read ONLY
  // while the switch is on, under the person's own RLS, for this workspace's
  // organization and adapter mode. Off → no read at all.
  const taxOrganizationId = workspace.subject?.type === "organization" ? workspace.subject.id : null;
  const taxEvidence =
    billingOn && taxOrganizationId && billingStripeTaxEnabled()
      ? await readLatestTaxEvidence(await createClient(), {
          organizationId: taxOrganizationId,
          testMode: cfg.testMode,
        })
      : null;

  // The portal opens ONLY for a stored billing customer — never offered
  // while payments are disabled, and never a dead button.
  // Like the route, it does not follow the pilot list: whoever still pays can
  // always cancel, also acting personally or after leaving the organization.
  const portalCfg = getPortalBillingConfig();
  const portalOn = portalCfg.state === "stripe_test" || portalCfg.state === "stripe_live";
  // The payer and profile can both have purchases. Keep their actions distinct
  // and resolve them concurrently. No personal lookup in an organization view.
  const profileCheck = portalOn && !readOnly && ent.profileId && ent.source !== "vip" &&
    workspace.subject?.type === "profile" && workspace.subject.id === ent.profileId &&
    workspace.payerProfileId === ent.profileId && workspace.billingAuthority
    ? personalPortalCustomer(ent.profileId, portalCfg.testMode)
    : null;
  // The person's own add-ons, in their personal workspace only. Nothing is on
  // sale, so today both lists are empty and nothing is rendered.
  const personAddOns = portalOn && !readOnly && ent.profileId &&
    workspace.subject?.type === "profile" && workspace.subject.id === ent.profileId
    ? await ownAddOns({ userId: ent.profileId, locale, testMode: portalCfg.testMode, justOrdered: returnKind === "success" })
    : null;
  const organizationId =
    workspace.subject?.type === "organization" && workspace.billingAuthority ? workspace.subject.id : null;
  let portalAvailable = false;
  if (portalOn && ent.profileId && !readOnly) {
    // The route's own resolution: an organization's billing manager reaches the
    // organization's customer whoever paid; anyone else only their own.
    const lookup = organizationId
      ? await findOrganizationPortalCustomer(organizationId, portalCfg.testMode)
      : await findBillingCustomer(ent.profileId);
    portalAvailable =
      lookup.status === "found" &&
      (await portalCustomerAccess({
        caller: { supabase: await createClient(), userId: ent.profileId },
        customerId: lookup.customerId,
        testMode: portalCfg.testMode,
      })) === "allowed";
  }
  // What the person started on an organization's customer and can no longer
  // manage there: cancel only, nothing else of that organization.
  let cancelOnly: readonly OwnCancellableSubscription[] = [];
  if (portalOn && ent.profileId && !readOnly) {
    const own = await listCancelOnlySubscriptions({
      supabase: await createClient(),
      userId: ent.profileId,
      testMode: portalCfg.testMode,
    });
    if (own.status === "ok") cancelOnly = own.subscriptions;
  }
  const tCancelPlan = cancelOnly.some((s) => getPlan(s.planKey)) ? await getTranslations("planBoundary") : null;
  const cancelNames = new Map<string, string>();
  for (const s of cancelOnly) {
    const addOn = getPersonAddOn(s.planKey);
    if (addOn) {
      const tAddOns = await getTranslations("personAddOns");
      cancelNames.set(s.planKey, personAddOnName(addOn.labelKey, (key) => tAddOns(key as never)));
    }
    else if (tCancelPlan && getPlan(s.planKey)) cancelNames.set(s.planKey, tCancelPlan(`plans.${s.planKey}` as never));
  }
  const personalCustomer = await profileCheck;
  const personalPortalAvailable = personalCustomer !== null;
  const portalControl = (
    <>
      {portalAvailable && !readOnly ? (
        <>
          <BillingPortalButton
            subject={organizationId ? { organizationId } : undefined}
            labels={{
              open: t("manage.open"),
              opening: t("manage.opening"),
              error: t("manage.error"),
              workspaceChanged: organizationId ? (await getTranslations("conversation.chat"))("staleContext") : undefined,
            }}
          />
          <p className="text-meta text-text-muted">{t("manage.hint")}</p>
        </>
      ) : null}
      {personalPortalAvailable ? (
        <BillingPortalButton
          subject="profile"
          labels={{
            open: t("manage.personalOpen"),
            opening: t("manage.opening"),
            error: t("manage.error"),
          }}
        />
      ) : null}
      {cancelOnly.map((s) => (
        <div key={s.id} className="flex flex-col gap-1">
          <CancelOwnSubscriptionButton
            subscriptionId={s.id}
            labels={{
              open: t("cancelOwn.open", {
                plan: cancelNames.get(s.planKey) ?? "",
              }),
              confirm: t("cancelOwn.confirm"),
              keep: t("cancelOwn.keep"),
              working: t("cancelOwn.working"),
              done: t("cancelOwn.done"),
              error: t("cancelOwn.error"),
            }}
          />
          <p className="text-meta text-text-muted">{t("cancelOwn.hint")}</p>
        </div>
      ))}
    </>
  );
  // Registry 7.20: the organization's own Stripe invoices, read live for its
  // billing managers only (org-invoices.ts resolves the organization, the
  // authority and the customers on the server; a non-manager gets nothing).
  // A person's own purchases: the invoices of the customer their portal opens.
  const personInvoices = personalCustomer
    ? await ownInvoices(personalCustomer, portalCfg.testMode)
    : null;
  const invoices = readOnly ? null : personInvoices ?? await readOrganizationInvoices();
  // Owner launch pricing 2026-09-05: the ONE paid plan (ORGANIZATION, €99 —
  // the figure lives in plans.price_eur_monthly, never here) is ordered HERE,
  // server-bound to the organization the person acts for with billing
  // authority; never from a public page, never for a person (PERSON stays
  // free). The route re-checks membership, plan and price before any session.
  const subject = billingOn ? workspace : null;
  // Billing safety v1: the order button is also withheld while the subject's
  // row sits in ANY billing state (incomplete / unpaid included) — the route
  // refuses those with `subscription_exists` regardless; this keeps the UI
  // honest about it. The Customer Portal is the path to fix or cancel.
  // No LIVE order while the paid terms are a draft (the server refuses it too).
  const termsOpen = paidOrdersOpen(cfg);
  // Nor while the owner's live switch is off (the server refuses that too).
  // Read only for a person who could order.
  const switchOn = !organizationId || (await readLiveOrdersOpen(cfg.state));
  const ordersOpen = termsOpen && switchOn;
  // The organization pays this plan by invoice: named with its end date, and no
  // card order is offered beside it.
  // While billing is off, the read-only view names it here too (showEffectivePlan needs billing on).
  const invoicePlan = ent.source === "manual_override" && (!readOnly || !billingOn);
  const canOrder =
    ordersOpen &&
    Boolean(subject && subject.subject?.type === "organization" && subject.billingAuthority) &&
    !hasSubscription &&
    ent.source !== "manual_override" &&
    !subscriptionBlocksCheckout(status) &&
    !syncing;

  // "Refresh billing status": a calm optional control, shown ONLY while the page
  // is waiting on the payment provider (redirect says paid but no row yet) or
  // the row is still incomplete, and only for a person who may act on this
  // workspace's billing. The click sends nothing; the server resolves everything
  // and the page re-reads the row afterwards. The flag stays a redirect, never
  // authority (P7).
  const showRefresh =
    billingOn &&
    Boolean(subject?.billingAuthority) &&
    (syncing || status === "incomplete");

  // Read-only organization view (a plan-limit refusal linked here): a plan
  // without a subscription is named, with its active-position use: a manual
  // override, or the free plan. The free fallback is also what a FAILED
  // subscription read yields and the resolver does not say which (OI-140,
  // owner). The booking / need gate that sent the person here already treats
  // that case as free, so this view shows the same plan as the gate until the
  // owner decides OI-140.
  const showEffectivePlan =
    readOnly && billingOn && !hasSubscription && !syncing &&
    (ent.source === "manual_override" || ent.source === "free");
  // A plan is named by its localized name only (planBoundary.plans.*), never
  // by its raw key; a key outside the plan catalogue names nothing.
  const tBoundary = (invoicePlan || (billingOn && (hasSubscription || showEffectivePlan))) && getPlan(ent.effectivePlanKey)
    ? await getTranslations("planBoundary")
    : null;
  const planName = tBoundary ? tBoundary(`plans.${ent.effectivePlanKey}` as never) : null;
  const effectivePlanName = showEffectivePlan ? planName : null;
  const invoicePlanLine = invoicePlan && planName ? (
    <>
      <p className="text-sm text-text-primary" data-testid="account-billing-invoice-plan"
        data-plan-key={ent.effectivePlanKey}>
        {t("planLabel")}: {planName}
      </p>
      {endsOnDate ? <p className="text-sm text-text-secondary">{t("validUntil", { date: endsOnDate })}</p> : null}
    </>
  ) : null;
  // OI-189: a paid plan is offered (order or plan change) ONLY while orderable
  // — price slot set AND plan row active (deny by default), START included.
  // Read only when a control could be shown at all.
  const managesBilling =
    billingOn && Boolean(subject?.subject?.type === "organization" && subject.billingAuthority);
  const mayManage = managesBilling && !readOnly;
  const planRows = managesBilling && ordersOpen ? await getPlans() : null;
  const orderablePaid = ordersOpen ? orderablePaidPlanKeys(planRows) : [];
  const orderPlans = canOrder ? orderablePaid : [];
  // A plan list that could not be read is said, never shown as "nothing to order".
  const plansUnread = canOrder && planRows === null;
  // Said in plain words instead of silently missing buttons (OI-192).
  const ordersClosed = managesBilling && !termsOpen && !syncing;
  const paymentClosed = managesBilling && termsOpen && !switchOn && !syncing &&
    !hasSubscription && ent.source !== "manual_override" && ent.source !== "unknown" && !subscriptionBlocksCheckout(status);
  // The way that is open then: the order by request, paid by invoice.
  const tOrderRequest = paymentClosed ? await getTranslations("accountPlan") : null;
  // A member who may not order is told who does, only while there is a plan to order.
  const ownerOrders =
    workspace.subject?.type === "organization" &&
    !workspace.billingAuthority &&
    (ent.source === "free" || ent.source === "billing_disabled") &&
    !subscriptionBlocksCheckout(status) &&
    !syncing;
  const ownerOrdersLine = ownerOrders ? (
    <p className="text-sm text-text-secondary" data-testid="account-billing-owner-orders">
      {t("ownerOrders")}
    </p>
  ) : null;
  // The figure lives in plans.price_eur_monthly only; without one, none is said.
  const amounts = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const withPrice = (label: string, planKey: string): string => {
    const slug = paidOrganizationPlanDbSlug(planKey);
    const monthly = planRows?.find((row) => row.slug === slug)?.price_eur_monthly;
    return monthly == null
      ? label
      : `${label} · ${t("subscribe.priceExclVat", { price: amounts.format(monthly) })}`;
  };
  // The read-only view leads to the ONE place the plan is ordered or managed
  // (design audit 2026-12-21), only for a person who may do it there.
  const planDoor = !(readOnly && managesBilling)
    ? null
    : hasSubscription || subscriptionBlocksCheckout(status)
      ? t("manage.open")
      : orderPlans.length > 0
        ? t("manage.choosePlan")
        : null;
  // Change: an active (not past-due) paid organization subscription moves to
  // any OTHER orderable paid plan (the €1 pilot pass is retired, FN-7.6).
  const currentRank = paidOrganizationPlanRank(ent.effectivePlanKey);
  const changeTargets =
    mayManage &&
    hasSubscription &&
    ent.active &&
    !ent.grace &&
    (status === "active" || status === "trialing") &&
    currentRank >= 0
      ? orderablePaid.filter((k) => k !== ent.effectivePlanKey)
      : [];
  // Every order button carries the Paid Services Terms + B2B consent (OI-188);
  // the checkout route refuses an order without it, whatever the plan.
  const consentLabels = await paidTermsConsentLabels();
  const tNames = orderPlans.length > 0 || changeTargets.length > 0 ? await getTranslations("planBoundary") : null;
  const nameOf = (k: string) => (tNames ? tNames(`plans.${k}` as never) : k);
  const option = (k: string, action: React.ReactNode) => {
    const slug = paidOrganizationPlanDbSlug(k);
    return (
      <PricingPlanOption key={k} code={isOrderPlan(slug) ? ORDER_PLANS[slug] : null} title={withPrice(nameOf(k), k)}>
        {action}
      </PricingPlanOption>
    );
  };
  // A count that could not be read is shown as nothing, never as "0 of 1".
  const usageReading = openNeedsUsage ? openNeedsUsageReading(openNeedsUsage) : null;
  const usage = usageReading?.kind === "ok" && usageReading.view.visible ? usageReading.view : null;
  const tUsage = showEffectivePlan && usage
    ? await getTranslations("auth.dashboard.wow.demand")
    : null;

  return (
    <Card compact>
      <section
        data-testid="account-billing-status"
        data-billing-state={cfg.state}
        data-subscription-status={status}
        data-test-billing-manager={cfg.state === "stripe_test" && !readOnly && organizationId ? organizationId : undefined}
      >
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("title")}
        </p>
        {cfg.testMode || (personalPortalAvailable && portalCfg.testMode) ? (
          <span className="rounded-sm border border-state-amber/50 bg-state-amber/10 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-state-amber">
            {t("testBadge")}
          </span>
        ) : null}
      </div>

      {returnNotice ? (
        <p
          className="mt-2 rounded-md border border-brand-blue/30 bg-brand-blue/5 px-3 py-2 text-sm text-text-primary"
          data-testid="account-billing-return"
          data-return={billingReturn}
        >
          {returnNotice}
        </p>
      ) : null}

      {disputeNotice ? (
        <p
          className="mt-2 rounded-md border border-state-warning/40 bg-state-warning/5 px-3 py-2 text-sm text-text-primary"
          data-testid="account-billing-dispute-hold"
          data-hold={ent.disputeHold ?? undefined}
          role="status"
        >
          {disputeNotice}
        </p>
      ) : null}

      {ent.source === "vip" ? (
        // A permanent VIP organization (owner decision 2026-11-15): the plan's
        // name only — no status, no end date, no order, card or portal.
        <p className="mt-2 text-sm text-text-primary" data-testid="account-billing-vip">
          {t("planLabel")}: {VIP_PLAN_LABEL}
        </p>
      ) : !billingOn ? (
        <div className="mt-2 flex flex-col gap-2">
          {invoicePlanLine ?? (!personalPortalAvailable && !personAddOns ? (
            <p className="text-sm leading-relaxed text-text-secondary">{t("disabled")}</p>
          ) : null)}
          {ownerOrdersLine}
          {portalControl}
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          {hasSubscription ? (
            <>
              {planName ? (
                <p className="text-sm text-text-primary" data-testid="account-billing-plan"
                  data-plan-key={ent.effectivePlanKey}>
                  {t("planLabel")}: {planName}
                </p>
              ) : null}
              <p className="text-sm text-text-secondary">
                {t("statusLabel")}: {t(`status.${status}` as never)}
              </p>
              {ent.grace ? (
                <p className="text-xs text-state-warning">{t("graceNotice")}</p>
              ) : null}
              {/* Cancelled in the portal "at period end": still entitled until then,
                  and said so, with the date the provider reported (registry 7.18). */}
              {ent.cancelAtPeriodEnd && ent.active ? (
                <p className="text-sm text-text-secondary" data-testid="account-billing-ends-on">
                  {endsOnDate ? t("endsOn", { date: endsOnDate }) : t("endsAtPeriodEnd")}
                </p>
              ) : null}
              {changeTargets.length > 0 ? (
                <div className="flex flex-col gap-2" data-testid="account-billing-change-plan">
                  <p className="text-sm font-semibold text-text-primary">{t("change.title")}</p>
                  <div className="flex flex-wrap gap-3">
                    {changeTargets.map((k) => option(k,
                      <ChangePlanButton
                        planKey={k}
                        labels={{
                          start:
                            withPrice(
                              paidOrganizationPlanRank(k) > currentRank
                                ? t("change.upgrade", { plan: nameOf(k) })
                                : t("change.downgrade", { plan: nameOf(k) }),
                              k,
                            ),
                          working: t("change.working"),
                          error: t("change.error"),
                          doneNow: t("change.doneNow"),
                          donePeriodEnd: t("change.donePeriodEnd"),
                        }}
                        consent={consentLabels}
                      />,
                    ))}
                    {/* The current plan chosen again releases a scheduled
                        downgrade (terms v4 M15); only a plan above the lowest
                        can have one. Nothing pending = the server says so. */}
                    {currentRank > 0 && ent.effectivePlanKey ? (
                      <ChangePlanButton
                        key="keep"
                        planKey={ent.effectivePlanKey}
                        labels={{
                          start: t("change.keep", { plan: nameOf(ent.effectivePlanKey) }),
                          working: t("change.working"),
                          error: t("change.error"),
                          doneNow: t("change.kept"),
                          donePeriodEnd: t("change.kept"),
                        }}
                      />
                    ) : null}
                  </div>
                  <p className="text-meta text-text-muted">{t("change.note")}</p>
                </div>
              ) : null}
            </>
          ) : (
            <>
              {syncing ? (
                <p
                  className="text-sm text-text-secondary"
                  data-testid="account-billing-syncing"
                >
                  {t("returned.syncing")}
                </p>
              ) : effectivePlanName ? (
                <>
                  <p className="text-sm text-text-primary" data-testid="account-billing-effective-plan"
                    data-plan-key={ent.effectivePlanKey}>
                    {t("planLabel")}: {effectivePlanName}
                  </p>
                  {tUsage && usage ? (
                    <p className="text-sm text-text-secondary" data-testid="account-billing-open-needs-usage">
                      {tUsage("openNeedUsage", {
                        used: usage.used,
                        limit: usage.limit,
                        remaining: usage.remaining,
                      })}
                    </p>
                  ) : null}
                </>
              ) : (
                invoicePlanLine ?? <p className="text-sm text-text-secondary">{t("none")}</p>
              )}
              {canOrder && !readOnly ? (orderPlans.length > 0 && (
                <div className="flex flex-col gap-1" data-testid="account-billing-order">
                  <div className="grid min-w-0 gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr))]">
                    {orderPlans.map((k) => option(k,
                      k === ORGANIZATION_PLAN_KEY ? (
                        <TestCheckoutButton
                          planKey={ORGANIZATION_PLAN_KEY}
                          labels={{ start: withPrice(t("subscribe.cta"), ORGANIZATION_PLAN_KEY), starting: t("manage.opening"), error: checkoutError, openForOtherPlan, openByColleague }}
                          consent={consentLabels}
                        />
                      ) : (
                        <TestCheckoutButton
                          planKey={k}
                          labels={{ start: withPrice(t("subscribe.ctaPlan", { plan: nameOf(k) }), k), starting: t("manage.opening"), error: checkoutError, openForOtherPlan, openByColleague }}
                          consent={consentLabels}
                        />
                      ),
                    ))}
                  </div>
                  <p className="text-meta text-text-muted">{t("subscribe.note")}</p>
                  {/* Paid from the first day (owner 2026-10-21): said before the
                      person leaves for Stripe, which then shows the amount due today. */}
                  {!billingTrialEnabled() && (
                    <p className="text-meta text-text-secondary" data-testid="billing-charged-today">
                      {t("subscribe.chargedToday")}
                    </p>
                  )}
                </div>
              )) : null}
            </>
          )}

          {ordersClosed ? (
            <p className="text-sm text-text-secondary" data-testid="account-billing-orders-closed">
              {t("ordersClosed")}
            </p>
          ) : null}

          {paymentClosed ? (
            <p className="text-sm text-text-secondary" data-testid="account-billing-payment-closed">
              {t("disabled")} {tOrderRequest?.("prepared")}
            </p>
          ) : null}

          {ownerOrdersLine}

          {plansUnread ? (
            <p className="text-sm text-state-warning" data-testid="account-billing-plans-unread">
              {t("refresh.tryLater")}
            </p>
          ) : null}

          {planDoor ? (
            <Link
              href="/dashboard/account#account-plan"
              className={`${buttonLinkClassName("primary", "sm")} w-fit`}
              data-testid="account-billing-open-plan"
            >
              {planDoor}
            </Link>
          ) : null}

          {/* Stripe Tax: VAT of the last payment — renders nothing unless the
              owner switched Stripe Tax on and Stripe recorded tax evidence. */}
          <AccountBillingTaxLine
            row={readOnly ? null : taxEvidence}
            locale={locale}
            labels={{
              lastPayment: t("tax.lastPayment"),
              total: t("tax.total"),
              reverseCharge: t("tax.reverseCharge"),
              vatId: t("tax.vatId"),
              invoice: t("tax.invoice"),
              vatIdStatus: {
                pending: t("tax.vatIdStatus.pending"),
                verified: t("tax.vatIdStatus.verified"),
                unverified: t("tax.vatIdStatus.unverified"),
                unavailable: t("tax.vatIdStatus.unavailable"),
                unknown: t("tax.vatIdStatus.unknown"),
              },
            }}
          />

          {showRefresh && !readOnly ? (
            <>
              <RefreshBillingStatusButton
                labels={{
                  cta: t("refresh.cta"),
                  working: t("refresh.working"),
                  updated: t("refresh.updated"),
                  alreadyCurrent: t("refresh.alreadyCurrent"),
                  notFound: t("refresh.notFound"),
                  tryLater: t("refresh.tryLater"),
                }}
              />
              <p className="text-meta text-text-muted">{t("refresh.hint")}</p>
            </>
          ) : null}

          {portalControl}
        </div>
      )}

      {personAddOns ? await PersonAddOnSection({ account: personAddOns }) : null}

      {/* Paid by invoice outside Stripe: "payments are off" and "no payment account"
          would contradict the plan above. Card invoices it already has stay listed. */}
      <AccountBillingInvoices
        result={invoicePlan && (invoices?.state === "billing_off" || invoices?.state === "no_customer") ? null : invoices}
        locale={await getLocale()}
        labels={{
          title: t("invoices.title"),
          filterStatus: t("invoices.filterStatus"),
          allStatuses: t("invoices.allStatuses"),
          billingOff: t("invoices.billingOff"),
          noCustomer: t("invoices.noCustomer"),
          unknown: t("invoices.unknown"),
          empty: t("invoices.empty"),
          // "If the payer changed …" is an organization's case.
          coverage: personInvoices ? null : t("invoices.coverage"),
          incomplete: t("invoices.incomplete"),
          number: t("invoices.number"),
          noNumber: t("invoices.noNumber"),
          date: t("invoices.date"),
          period: t("invoices.period"),
          oneTime: t("invoices.oneTime"),
          excludingVat: t("invoices.excludingVat"),
          vat: t("invoices.vat"),
          total: t("invoices.total"),
          notReported: t("invoices.notReported"),
          view: t("invoices.view"),
          pdf: t("invoices.pdf"),
          opensStripe: t("invoices.opensStripe"),
          status: {
            paid: t("invoices.status.paid"),
            open: t("invoices.status.open"),
            void: t("invoices.status.void"),
            uncollectible: t("invoices.status.uncollectible"),
          },
        }}
      />
      </section>
    </Card>
  );
}

/** The customer behind the self-only portal that the POST route will re-authorize; null = no portal. */
async function personalPortalCustomer(profileId: string, testMode: boolean): Promise<string | null> {
  const config = getPersonBillingConfig();
  if ((config.state !== "stripe_test" && config.state !== "stripe_live") || config.testMode !== testMode) {
    return null;
  }
  try {
    const lookup = await findSubjectBillingCustomer({ subject: { type: "profile", id: profileId }, testMode });
    if (lookup.status !== "found") return null;
    const access = await portalCustomerAccess({
      caller: { supabase: await createClient(), userId: profileId },
      customerId: lookup.customerId,
      testMode,
      profileOnly: true,
    });
    return access === "allowed" ? lookup.customerId : null;
  } catch {
    // An unavailable personal mapping must not remove access to the payer's portal.
    return null;
  }
}

/** null = nothing to order and nothing to withdraw from. Never breaks the page. */
async function ownAddOns(input: {
  userId: string;
  locale: string;
  testMode: boolean;
  justOrdered: boolean;
}): Promise<PersonAddOnAccount | null> {
  try {
    const account = await readPersonAddOnAccount({ supabase: await createClient(), ...input });
    return account.offers.length > 0 || account.withdrawable.length > 0 ? account : null;
  } catch {
    return null;
  }
}

/** null = no invoice to show; an unreadable list says so in the invoice block. */
async function ownInvoices(customerId: string, testMode: boolean): Promise<OrgInvoicesResult | null> {
  try {
    const result = await readPersonInvoices({ customerId, testMode });
    return result.state === "list" && result.invoices.length === 0 && !result.incomplete ? null : result;
  } catch {
    return { state: "unknown" };
  }
}

/** The provider's period end as a calendar date in the page's language; null if absent or unparsable. */
export function formatPeriodEnd(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(locale), { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(at);
}
