"use client";

import { useId, useState, useTransition } from "react";

import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";

/**
 * Checkout button (Stripe sprint PR3). POSTs to the strict checkout route and
 * redirects to the Stripe session. Honest errors; never claims a real payment.
 *
 * OI-188 (owner directive 2026-12-08): two explicit checkboxes come first —
 * the Paid Services Terms (current version, linked once published) and "I
 * buy for my business". The button stays disabled until both are ticked. The
 * server check in the route is authoritative; this only spares a round trip.
 */
export interface PaidTermsConsentLabels {
  /** "I accept the Paid Services Terms (version …)." — already formatted. */
  terms: string;
  /** Link text to the terms page. */
  termsLink: string;
  /** "I am authorised to bind this organisation, which buys as a business, not as a consumer." */
  business: string;
  /** Hint shown while a box is unticked. */
  required: string;
  /** The page locale (evidence of the language shown) and the terms URL. */
  locale: string;
  /** null = the terms text is not published yet, so there is nothing to link to. */
  termsHref: string | null;
}

/**
 * The 409 `checkout_open_for_other_plan` (review of #4056 S1 / N-d) in plain
 * words: English fallback for a locale without the `openForOtherPlan` label.
 * 45 = CHECKOUT_WINDOW_MINUTES (lib/billing/checkout-operations-core.ts).
 */
export const CHECKOUT_OPEN_FOR_OTHER_PLAN_FALLBACK =
  "A payment for another plan is already open. You can finish it, or it will expire within 45 minutes; after that you can choose this plan.";

/** The 409 `checkout_open_by_colleague`: another billing manager's open payment. */
export const CHECKOUT_OPEN_BY_COLLEAGUE_FALLBACK =
  "A colleague has already opened the payment for this plan. They can finish it, or it will expire within 45 minutes; after that you can order.";

/** The sentence shown for a refusal reason, or null for the generic error line. */
export function checkoutRefusalSentence(
  reason: string | null,
  labels: { openForOtherPlan?: string; openByColleague?: string },
): string | null {
  if (reason === "checkout_open_for_other_plan") {
    return labels.openForOtherPlan ?? CHECKOUT_OPEN_FOR_OTHER_PLAN_FALLBACK;
  }
  if (reason === "checkout_open_by_colleague") {
    return labels.openByColleague ?? CHECKOUT_OPEN_BY_COLLEAGUE_FALLBACK;
  }
  return null;
}

export function TestCheckoutButton({
  planKey,
  labels,
  consent,
}: {
  planKey: string;
  labels: { start: string; starting: string; error: string; openForOtherPlan?: string; openByColleague?: string };
  consent: PaidTermsConsentLabels;
}) {
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [businessBuyer, setBusinessBuyer] = useState(false);
  const ready = termsAccepted && businessBuyer;

  function start() {
    if (!ready) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/billing/test-checkout", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            planKey,
            acceptedTermsVersion: PAID_SERVICES_TERMS.version,
            businessBuyerConfirmed: true,
            locale: consent.locale,
          }),
        });
        const data = (await res.json()) as { ok: boolean; url?: string; reason?: string };
        if (data.ok && data.url) {
          window.location.href = data.url;
          return;
        }
        setError(data.reason ?? "error");
      } catch {
        setError("error");
      }
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <PaidTermsConsentFields
        idBase={id}
        planKey={planKey}
        consent={consent}
        termsAccepted={termsAccepted}
        onTermsAccepted={setTermsAccepted}
        businessBuyer={businessBuyer}
        onBusinessBuyer={setBusinessBuyer}
      />
      <button
        type="button"
        onClick={start}
        disabled={pending || !ready}
        aria-describedby={ready ? undefined : `${id}-required`}
        className="rounded-md border border-brand-blue/50 px-3 py-1.5 text-xs font-medium text-brand-blue hover:bg-brand-blue/10 disabled:opacity-50"
        data-testid={`test-checkout-${planKey}`}
      >
        {pending ? labels.starting : labels.start}
      </button>
      {!ready ? (
        <span id={`${id}-required`} className="text-meta text-text-muted">
          {consent.required}
        </span>
      ) : null}
      {error && checkoutRefusalSentence(error, labels) ? (
        <span className="text-meta text-state-warning" role="status" data-testid={`test-checkout-refusal-${planKey}`}>
          {checkoutRefusalSentence(error, labels)}
        </span>
      ) : error ? (
        <span className="font-mono text-meta text-state-warning">
          {labels.error}: {error}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The two declarations (Paid Services Terms + business buyer), shared by every
 * paid order control: the checkout button and the plan change (terms v4 M6).
 */
export function PaidTermsConsentFields({
  idBase,
  planKey,
  consent,
  termsAccepted,
  onTermsAccepted,
  businessBuyer,
  onBusinessBuyer,
  testIdPrefix = "",
}: {
  idBase: string;
  planKey: string;
  consent: PaidTermsConsentLabels;
  termsAccepted: boolean;
  onTermsAccepted: (v: boolean) => void;
  businessBuyer: boolean;
  onBusinessBuyer: (v: boolean) => void;
  testIdPrefix?: string;
}) {
  return (
      <div className="flex flex-col gap-1.5" data-testid={`paid-terms-consent-${testIdPrefix}${planKey}`}>
        <label htmlFor={`${idBase}-terms`} className="flex items-start gap-2 text-xs text-text-secondary">
          <input
            id={`${idBase}-terms`}
            type="checkbox"
            checked={termsAccepted}
            onChange={(e) => onTermsAccepted(e.target.checked)}
            className="mt-0.5"
            data-testid={`paid-terms-accept-${testIdPrefix}${planKey}`}
          />
          <span>
            {consent.terms}
            {consent.termsHref ? (
              <>
                {" "}
                <a
                  href={consent.termsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand-blue underline underline-offset-2"
                >
                  {consent.termsLink}
                </a>
              </>
            ) : null}
          </span>
        </label>
        <label htmlFor={`${idBase}-b2b`} className="flex items-start gap-2 text-xs text-text-secondary">
          <input
            id={`${idBase}-b2b`}
            type="checkbox"
            checked={businessBuyer}
            onChange={(e) => onBusinessBuyer(e.target.checked)}
            className="mt-0.5"
            data-testid={`paid-terms-business-${testIdPrefix}${planKey}`}
          />
          <span>{consent.business}</span>
        </label>
      </div>
  );
}
