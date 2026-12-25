import { after, NextResponse } from "next/server";

import { getBillingProvider } from "@/lib/billing/provider";
import { billingStripeTaxEnabled, getBillingConfig } from "@/lib/billing/config";
import { applyTaxIdUpdate, captureTaxEvidence } from "@/lib/billing/tax-evidence-apply";
import {
  isHandledEventType,
  isRecordOnlyEventType,
  parseInvoiceObject,
  summarizeRecordedEvent,
  assertTestEvent,
  eventModeMatches,
} from "@/lib/billing/webhook-core";
import {
  recordWebhookEvent,
  markWebhookProcessed,
  markWebhookFailed,
  markWebhookReview,
  applyInvoicePayment,
  findScopedSubscription,
} from "@/lib/billing/subscription-store";
import {
  applyCheckoutLink,
  applyOneTimeAddOn,
  applyPilotPass,
  applyRawSubscriptionObject,
} from "@/lib/billing/apply-subscription-snapshot";
import { recordPaymentRefund } from "@/lib/billing/subscription-store";
import {
  ASYNC_PAYMENT_FAILED,
  ASYNC_PAYMENT_SUCCEEDED,
  decidePaymentRefund,
  ONE_TIME_ID_PREFIX,
  oneTimeAddOnPhase,
  parseOneTimeAddOnSession,
} from "@/lib/billing/purchase-kind-core";
import { authorisedOrganizationBillingEmail, findSubjectBillingCustomer } from "@/lib/billing/customer-store";
import { runSaleBackfill } from "@/lib/billing/sale-record-backfill";
import { queueCreditNoteReview, queueInvoiceSaleReview } from "@/lib/billing/sale-record-store";
import { recordSaleFromEvent } from "@/lib/billing/sale-record-apply";
import {
  invoiceBillingReason,
  invoiceHadPayment,
  isTrialStart,
  shouldEmitBillingFunnel,
} from "@/lib/billing/billing-funnel";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import {
  completeCheckoutOperationBySession,
  expireCheckoutOperationBySession,
} from "@/lib/billing/checkout-operations-store";
import { settleIncompleteSubscription } from "@/lib/billing/settle-incomplete-subscription";
import { isDisputeEventType, linkDisputeCustomer } from "@/lib/billing/dispute-link";
import { reopenAfterFailedRefund } from "@/lib/billing/failed-refund";
import { billingNoticeFor } from "@/lib/billing/billing-notice-core";
import { sendBillingNotice } from "@/lib/billing/billing-notices";

/**
 * Stripe TEST webhook (Stripe sprint PR4). Verifies the signature (via the
 * provider + the configured TEST webhook secret), REJECTS live events, is
 * idempotent by event id, and updates subscription state — all server-side with
 * the service-role store. Business logic NEVER runs without a verified
 * signature. Degrades honestly to "needs-migration" until the PR2 tables exist.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const signature = req.headers.get("stripe-signature") ?? "";
  const body = await req.text(); // RAW body — required for signature verification

  const provider = await getBillingProvider();

  let event;
  try {
    event = await provider.constructWebhookEvent(body, signature);
  } catch {
    // Invalid/forged signature, or billing disabled → never process.
    return NextResponse.json({ ok: false, reason: "invalid_signature" }, { status: 400 });
  }

  // The event's mode must match the adapter state: under `stripe_test` a
  // live event is rejected outright (assertTestEvent — the historical rule);
  // under `stripe_live` (D3, owner-armed) a TEST event is rejected, so a
  // test-mode replay can never touch a live entitlement.
  const billing = getBillingConfig();
  if (!eventModeMatches(billing.state, event)) {
    const reason =
      billing.state === "stripe_live" && assertTestEvent(event)
        ? "test_event_rejected"
        : "live_event_rejected";
    return NextResponse.json({ ok: false, reason }, { status: 400 });
  }

  // Idempotency: record first. Only a duplicate whose FIRST delivery finished
  // processing is short-circuited; an unprocessed duplicate is a Stripe retry
  // after our earlier non-2xx and MUST be reprocessed.
  // Record-only events (charge.refunded / charge.dispute.*) persist a parsed
  // summary with the record — that summary IS their processing outcome, so the
  // operator can read what was refunded/disputed without replaying Stripe.
  let summary = summarizeRecordedEvent(event.type, event.object);
  // OI-190 dispute hold: a dispute names its charge, not the customer. One
  // read-only provider call links it to the billing customer BEFORE the record
  // is written, so the record alone says whose payment is disputed. A
  // transient provider failure answers non-2xx with nothing recorded: Stripe
  // redelivers, and the link is tried again.
  if (summary && isDisputeEventType(event.type)) {
    const link = await linkDisputeCustomer(provider, summary);
    if (link.kind === "retry") {
      return NextResponse.json(
        { ok: false, received: true, processed: false, reason: "dispute_link_failed" },
        { status: 500 },
      );
    }
    if (link.kind === "unlinked") {
      console.warn("[billing/webhook] dispute not linked to a billing customer", { type: event.type });
    }
    summary = link.summary;
  }
  // Billing safety v1: Stripe's own `created` rides with the record (ordering
  // + incident forensics: which delivery moved which row, in what order).
  const created = typeof event.created === "number" ? event.created : null;
  const lean: Record<string, unknown> = { id: event.id, type: event.type };
  if (created !== null) lean.created = created;
  const recorded = await recordWebhookEvent({
    eventId: event.id,
    eventType: event.type,
    testMode: event.testMode,
    eventCreated: created,
    payload: summary ? { ...lean, summary } : lean,
  });
  const creditNote = event.type === "credit_note.created" || event.type === "credit_note.updated" || event.type === "credit_note.voided";
  if (creditNote) {
    // Capture adjustments independently of the invoice recovery window, even
    // when an older handler had already acknowledged this event as ignored.
    if (recorded === "needs-migration" || recorded === "error") {
      return NextResponse.json({ ok: false, reason: "credit_note_review_not_stored" }, { status: 503 });
    }
    try {
      await queueCreditNoteReview(event);
    } catch {
      return NextResponse.json({ ok: false, reason: "credit_note_review_not_stored" }, { status: 500 });
    }
    if (recorded !== "duplicate-processed") await markWebhookProcessed(event.id);
    return NextResponse.json({ ok: true, received: true, processed: true, recordOnly: true });
  }
  if (recorded === "duplicate-processed") {
    return NextResponse.json({ ok: true, received: true, duplicate: true });
  }
  const possibleRenewal = event.type === "invoice.created" &&
    (event.object.billing_reason === "subscription_cycle" || event.object.billing_reason == null);
  if (recorded === "needs-migration") {
    if (possibleRenewal) {
      return NextResponse.json({ ok: false, received: true, processed: false, reason: "needs-migration" }, { status: 503 });
    }
    return NextResponse.json({ ok: true, received: true, processed: false, reason: "needs-migration" });
  }
  if (recorded === "error") {
    // No idempotency record could be written or read — processing without one
    // would break replay safety. Non-2xx so Stripe retries the delivery.
    return NextResponse.json(
      { ok: false, received: true, processed: false, reason: "record_failed" },
      { status: 500 },
    );
  }
  // recorded === "ok" | "duplicate-unprocessed" → process (or reprocess).

  if (event.type === "invoice.created") {
    let outcome = "unchanged";
    if (possibleRenewal) {
      const invoiceId = event.object.id;
      const testMode = event.testMode;
      outcome = typeof invoiceId !== "string" || !provider.reviewOrganizationRenewalVat ? "retry"
        : await provider.reviewOrganizationRenewalVat({ invoiceId, testMode,
          matchesOrganization: async ({ organizationId, customerId, subscriptionId, planKey }) => {
            const scope = { type: "organization" as const, id: organizationId };
            const [customer, sub] = await Promise.all([
              findSubjectBillingCustomer({ subject: scope, testMode }),
              findScopedSubscription({ scope, planKey, testMode }),
            ]);
            return customer.status === "found" && customer.customerId === customerId && sub.status === "found"
              && sub.row.testMode === testMode && sub.row.providerSubscriptionId === subscriptionId;
          },
          queueReview: () => queueInvoiceSaleReview(event, "renewal_vat_check"),
        });
    }
    if (outcome === "retry") {
      await markWebhookFailed(event.id, "renewal_vat_unconfirmed");
      return NextResponse.json({ ok: false, received: true, processed: false, reason: "renewal_vat_unconfirmed" }, { status: 503 });
    }
    await markWebhookProcessed(event.id);
    return NextResponse.json({ ok: true, received: true, processed: true, result: outcome });
  }

  if (!isHandledEventType(event.type)) {
    await markWebhookProcessed(event.id);
    return NextResponse.json({ ok: true, received: true, ignored: true });
  }

  // FN-7.31: a refund that failed AFTER Stripe had accepted it. If a person's
  // contract was closed on it, its record opens again for an operator.
  if (event.type === "refund.failed") {
    let outcome: Awaited<ReturnType<typeof reopenAfterFailedRefund>> = "retry";
    try {
      outcome = await reopenAfterFailedRefund(event.object, event.testMode);
    } catch {
      // "retry": Stripe delivers it again.
    }
    if (outcome === "retry") {
      await markWebhookFailed(event.id, "failed_refund_not_recorded");
      return NextResponse.json({ ok: false, received: true, processed: false, reason: "failed_refund_not_recorded" }, { status: 500 });
    }
    if (outcome === "reopened") console.error("[billing/webhook] a consumer refund failed; its record is open again", { eventId: event.id });
    await markWebhookProcessed(event.id);
    return NextResponse.json({ ok: true, received: true, processed: true, result: outcome });
  }

  // Refund/dispute ingestion is RECORD-ONLY (commercial safe-prep v1): the
  // event + parsed summary are persisted above, and NO subscription state
  // transition happens here — a full refund of the latest invoice does NOT
  // auto-cancel (Stripe keeps the subscription billing unless it is cancelled
  // separately), and a dispute's effect depends on its outcome. Any warranted
  // state change arrives via the customer.subscription.* / invoice.* events
  // this route already applies conservatively. See webhook-core RECORD_ONLY.
  if (isRecordOnlyEventType(event.type)) {
    // OI-197 step 9 (+ review of #4053): every refund that names a payment
    // intent is RECORDED durably — full or partial, even when the purchase row
    // does not exist yet — and a FULL refund ends the person's ONE-TIME row
    // paid by it, in either event order, in one database transaction
    // (record_payment_refund_v1 + its trigger). Only one-time rows carry a
    // payment intent, so a refund of any subscription invoice — every
    // organization plan, every recurring add-on — changes no entitlement.
    // A store failure keeps the event open (Stripe retries; the record is
    // monotonic, so a retry or replay is a no-op).
    if (event.type === "charge.refunded") {
      const refund = decidePaymentRefund(summary);
      if (refund.record) {
        let stored: string;
        try {
          stored = await recordPaymentRefund({
            paymentIntentId: refund.paymentIntentId,
            amountRefundedCents: refund.amountRefundedCents,
            fullyRefunded: refund.fullyRefunded,
            currency: refund.currency,
            testMode: event.testMode,
            event: { id: event.id, created },
          });
        } catch (e) {
          stored = e instanceof Error ? e.message : "process_error";
        }
        if (stored !== "ok") {
          // Retryable in EVERY case, the refund store not applied yet
          // included: a 2xx would end Stripe's retries and lose the refund.
          await markWebhookFailed(event.id, stored);
          return NextResponse.json(
            { ok: false, received: true, processed: false, reason: stored },
            { status: stored === "needs-migration" ? 503 : 500 },
          );
        }
      }
    }
    // OI-190: the dispute notice (opened / won / lost) to the organization's
    // billing contact. The record above IS the hold (dispute-state reads it);
    // the e-mail never decides the outcome and never fails the event.
    const notice = billingNoticeFor(event.type, event.object, summary);
    if (notice) await sendBillingNotice(notice, { testMode: event.testMode, eventId: event.id });
    await markWebhookProcessed(event.id);
    return NextResponse.json({ ok: true, received: true, processed: true, recordOnly: true });
  }

  let result: string = "ok";
  // Funnel facts observed while processing; emitted ONLY after the store
  // reported "ok" (never on stale-event, error, throw or a duplicate).
  let funnelSubscriptionStarted = false;
  let funnelInvoicePaid: ReturnType<typeof invoiceBillingReason> | null = null;
  let funnelTrialStarted = false;
  // S1: a second paid organization subscription linked → operator review.
  let reviewNote: string | null = null;
  // A paid event no sale record could be built from → operator review.
  let saleNote: string | null = null;
  // The subscription this event is about, when it may carry a paid state.
  let settleId: string | null = null;
  try {
    if (event.type === "checkout.session.completed") {
      // Organization pilot pass (retired offer, FN-7.6): nothing sells it any
      // more, but a late event for an OLD paid pass session is still recorded
      // here (pilot-pass-core). Every other session is the subscription link.
      const pass = await applyPilotPass(event.object, {
        testMode: event.testMode,
        evidence: { id: event.id, created },
      });
      if (pass !== null) result = pass;
      // OI-197 step 9: a person's paid ONE-TIME add-on session (payment mode,
      // marked one_time, no organization). Every subscription session — every
      // organization plan — fails the PURE parse, never reaches the store, and
      // is linked below exactly as before.
      // Review of #4053: an ASYNCHRONOUS payment completes the session unpaid —
      // the row is written PENDING (incomplete: no entitlement, a second
      // checkout refused) and async_payment_succeeded / _failed settles it.
      const phase = oneTimeAddOnPhase(event.type, event.object);
      const oneTime = pass !== null || phase === null || !parseOneTimeAddOnSession(event.object, created) ? null : await applyOneTimeAddOn(event.object, {
        testMode: event.testMode,
        evidence: { id: event.id, created },
        phase,
      });
      if (oneTime !== null) {
        result = oneTime;
        const sessionId = typeof event.object.id === "string" ? event.object.id : null;
        if (sessionId && (oneTime === "ok" || oneTime === "stale-event")) {
          await completeCheckoutOperationBySession({ sessionId, providerSubscriptionId: `${ONE_TIME_ID_PREFIX}${sessionId}` });
        }
      }
      const linked = pass !== null || oneTime !== null ? null : await applyCheckoutLink(event.object, {
        testMode: event.testMode,
        evidence: { id: event.id, created },
      });
      if (linked) {
        result = linked.result;
        settleId = linked.providerSubscriptionId;
        funnelSubscriptionStarted = true;
        if (linked.review) reviewNote = linked.review;
        // Bookkeeping: the server-side checkout operation behind this session
        // is complete. Best-effort — the operation's window closes it anyway.
        const sessionId = typeof event.object.id === "string" ? event.object.id : null;
        if (sessionId && (result === "ok" || result === "stale-event")) {
          await completeCheckoutOperationBySession({
            sessionId,
            providerSubscriptionId: linked.providerSubscriptionId,
          });
        }
      }
    } else if (event.type === ASYNC_PAYMENT_SUCCEEDED || event.type === ASYNC_PAYMENT_FAILED) {
      // Review of #4053: the delayed result of an asynchronous payment of a
      // person's ONE-TIME add-on. Succeeded (paid) -> active; failed ->
      // expired (never granted). Every other session (subscriptions follow
      // their own customer.subscription.* / invoice.* events) moves nothing.
      const phase = oneTimeAddOnPhase(event.type, event.object);
      const settled = phase === null ? null : await applyOneTimeAddOn(event.object, {
        testMode: event.testMode,
        evidence: { id: event.id, created },
        phase,
      });
      if (settled !== null) result = settled;
    } else if (event.type === "checkout.session.expired") {
      // Operation bookkeeping only — no subscription state exists to change.
      const sessionId = typeof event.object.id === "string" ? event.object.id : null;
      if (sessionId) await expireCheckoutOperationBySession(sessionId);
    } else if (event.type.startsWith("customer.subscription.")) {
      const applied = await applyRawSubscriptionObject(event.object, {
        testMode: event.testMode,
        evidence: { id: event.id, created },
        deleted: event.type === "customer.subscription.deleted",
      });
      if (applied !== null) result = applied;
      if (typeof event.object.id === "string") settleId = event.object.id;
      if (isTrialStart(event.type, event.object)) funnelTrialStarted = true;
    } else if (
      event.type === "invoice.paid" ||
      event.type === "invoice.payment_succeeded" ||
      event.type === "invoice.payment_failed"
    ) {
      // invoice.paid ≡ invoice.payment_succeeded here; both may arrive for the
      // same invoice (distinct event ids) — applying "succeeded" twice is a
      // no-op on the subscription row.
      const inv = parseInvoiceObject(event.object, event.type !== "invoice.payment_failed");
      result = await applyInvoicePayment(inv.providerSubscriptionId, inv.lastPaymentStatus, {
        id: event.id,
        created,
      });
      if (event.type !== "invoice.payment_failed") settleId = inv.providerSubscriptionId;
      // Count the payment ONCE per invoice (invoice.paid only — Stripe also
      // sends invoice.payment_succeeded for the same invoice) and only when
      // money actually moved (a zero-amount trial invoice is not a payment).
      if (event.type === "invoice.paid" && invoiceHadPayment(event.object)) {
        funnelInvoicePaid = invoiceBillingReason(event.object);
      }
    } else if (event.type === "invoice.upcoming") {
      // OI-190: a renewal reminder moves no state; its notice is sent below.
    } else if (event.type === "customer.tax_id.updated") {
      // Stripe Tax: the VAT id verification result lands on the tax evidence
      // rows of that customer (only rows that exist; no subscription state).
      const verified = await applyTaxIdUpdate(event, provider);
      if (verified === "error") result = "tax-evidence-error";
    }

    // Delivery order never decides whether a paying customer is served: a row
    // still `incomplete` here takes its state from Stripe's own object.
    if (settleId && (result === "ok" || result === "stale-event")) {
      if ((await settleIncompleteSubscription(settleId, event.id)) === "retry") result = "settle-retry";
    }

    // Stripe Tax evidence (owner order 2026-10-23) — only while the switch is
    // on, and only after the event's own processing succeeded. A failed WRITE
    // keeps the event open (Stripe retries; every apply above is idempotent);
    // a table that is not applied yet never blocks a payment.
    if (billingStripeTaxEnabled() && (result === "ok" || result === "stale-event")) {
      const tax = await captureTaxEvidence(event, provider);
      if (tax === "error") result = "tax-evidence-error";
    }
  } catch (e) {
    // Keep the idempotency record OPEN (processed=false) and answer non-2xx so
    // Stripe retries; the retry reprocesses via "duplicate-unprocessed".
    await markWebhookFailed(event.id, e instanceof Error ? e.message : "process_error");
    return NextResponse.json(
      { ok: false, received: true, processed: false, reason: "process_error" },
      { status: 500 },
    );
  }

  if (result === "ok" || result === "stale-event") {
    // "stale-event" (billing safety v1): the event is OLDER than the one that
    // last moved the row, or the row is terminal — skipped ON PURPOSE and
    // acknowledged as processed, so a replay does not re-apply it either.
    // Sale record (owner decision 2026-12-09, SELLER_AND_VAT): a paid invoice
    // or a paid one-time session becomes one append-only VAT record. The plan
    // itself is already applied above. A record that could not be stored keeps
    // the event open and answers 500, so Stripe delivers it again (the apply
    // is idempotent). Until the table exists nothing fails: those sales are
    // read back from Stripe later (sale-record-backfill). A stale event is
    // still a payment that happened.
    if (event.type === "invoice.paid" || event.type === "checkout.session.completed" || event.type === ASYNC_PAYMENT_SUCCEEDED) {
      let saleFailed = false;
      try {
        const sale = await recordSaleFromEvent(event, provider);
        if (sale.kind === "recorded" && sale.result !== "ok" && sale.result !== "duplicate") {
          console.error("[billing/webhook] sale record not stored", { type: event.type, result: sale.result });
          saleFailed = sale.result === "error";
        }
        if (sale.kind === "skipped" && (sale.reason === "unparsed" || sale.reason === "unlinked")) {
          console.error("[billing/webhook] paid event without a sale record", { eventId: event.id, reason: sale.reason });
          saleNote = `sale_record_${sale.reason}`;
        }
        if (sale.kind === "recorded" && sale.ossCrossed) {
          console.warn("[billing/webhook] OSS running total crossed", { threshold: sale.ossCrossed, testMode: event.testMode });
        }
        if (sale.kind === "recorded" && sale.ossReconcile) {
          // A sale recorded after later-sold ones: its row carries the flag,
          // and the event goes to an operator to re-check the later decisions.
          console.warn("[billing/webhook] OSS decision out of sale order; reconcile", { laterSales: sale.ossReconcile, testMode: event.testMode });
          saleNote = "sale_record_oss_reconcile";
        }
        if (sale.kind === "recorded" && sale.result === "ok") {
          // Any earlier sale still without its record: after the answer.
          try {
            after(() => runSaleBackfill(provider, { testMode: event.testMode }));
          } catch {
            // Outside a request there is no "after"; the sweep does it.
          }
        }
      } catch (e) {
        saleFailed = true;
        console.error("[billing/webhook] sale record failed", { type: event.type, error: e instanceof Error ? e.message : "error" });
      }
      if (saleFailed) {
        await markWebhookFailed(event.id, "sale_record_not_stored");
        return NextResponse.json(
          { ok: false, received: true, processed: false, reason: "sale_record_not_stored" },
          { status: 500 },
        );
      }
    }
    if (shouldEmitBillingFunnel(result, event.testMode)) {
      // Fire-and-forget; a lost telemetry row never fails the webhook. No
      // ids, amounts or customer data in the payload.
      if (funnelSubscriptionStarted) {
        emitServerFunnelEvent(FUNNEL_EVENTS.subscriptionStarted, {
          source: "billing-webhook",
          route: "/api/billing/webhook",
          metadata: { surface: "billing_webhook", success: true },
        });
      }
      if (funnelTrialStarted) {
        emitServerFunnelEvent(FUNNEL_EVENTS.trialStarted, {
          source: "billing-webhook",
          route: "/api/billing/webhook",
          metadata: { surface: "billing_webhook", success: true },
        });
      }
      if (funnelInvoicePaid !== null) {
        emitServerFunnelEvent(FUNNEL_EVENTS.subscriptionInvoicePaid, {
          source: "billing-webhook",
          route: "/api/billing/webhook",
          metadata: {
            surface: "billing_webhook",
            result_kind: funnelInvoicePaid,
            success: true,
          },
        });
      }
    }
    // OI-190 billing notices: paid (with Stripe's hosted invoice), failed, and
    // upcoming renewal — only for an event whose processing just succeeded
    // (never "stale-event", never a duplicate: the event-id record is the
    // idempotency key). The send never fails the webhook.
    if (result === "ok") {
      let notice = billingNoticeFor(event.type, event.object, summary, event.previousAttributes ?? null);
      // An organization's Stripe customer must not keep the e-mail of someone
      // who no longer manages its billing: corrected before the notice goes.
      // Review of #4053: the notice (with the hosted invoice link) goes ONLY
      // to the CURRENT authorised billing contact, never to the invoice's own
      // `customer_email` snapshot; with none known, to the verified active
      // owners (billing-notices resolves them).
      if (notice && event.type.startsWith("invoice.")) {
        const contact =
          typeof event.object.customer === "string"
            ? await authorisedOrganizationBillingEmail({ customerId: event.object.customer })
            : null;
        notice = { ...notice, billingEmail: contact };
      }
      if (notice) await sendBillingNotice(notice, { testMode: event.testMode, eventId: event.id });
    }
    if (reviewNote) {
      // Recorded on the processed event (not a failure: Stripe must not
      // redeliver); an operator decides the refund. No customer data logged.
      await markWebhookProcessed(event.id);
      await markWebhookReview(event.id, reviewNote);
      console.error("[billing/webhook] second paid organization subscription linked; marked for refund review", {
        eventId: event.id,
      });
      return NextResponse.json({ ok: true, received: true, processed: true, result, review: "second_paid_organization_subscription" });
    }
    if (saleNote) {
      await markWebhookProcessed(event.id);
      await markWebhookReview(event.id, saleNote);
      return NextResponse.json({ ok: true, received: true, processed: true, result, review: saleNote });
    }
    await markWebhookProcessed(event.id);
    return NextResponse.json({ ok: true, received: true, processed: true, result });
  }
  if (result === "needs-migration") {
    // Honest degraded ack (tables not applied yet): a retry cannot succeed
    // until the migration lands, so acknowledge with 200; the record stays
    // processed=false, so a post-migration redelivery IS reprocessed.
    await markWebhookFailed(event.id, "needs-migration");
    return NextResponse.json({ ok: true, received: true, processed: false, reason: "needs-migration" });
  }
  // Store-level failure ("error" | "conflict-live-subscription"): retryable —
  // same contract as a throw. The conflict case needs an operator decision
  // (two live subscriptions collide on one owner+plan row); a retry after
  // remediation succeeds, and until then the reason stays on the event row.
  await markWebhookFailed(event.id, result);
  return NextResponse.json(
    { ok: false, received: true, processed: false, reason: result },
    { status: 500 },
  );
}
