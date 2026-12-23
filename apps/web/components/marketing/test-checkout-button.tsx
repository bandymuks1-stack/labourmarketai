"use client";

import { useId, useRef, useState, useTransition } from "react";
import { SAVE_TIMEOUT_MS } from "@/lib/async/with-timeout";
import type { CountryOption } from "@/lib/location/country-options";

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
  countries: readonly CountryOption[];
  addVat: string;
  billingAddress: string;
  country: string;
  street: string;
  city: string;
  postCode: string;
  vatNumber: string;
  vatHint: string;
  vatError: string;
  replaceVat: string;
  checkoutError: string;
  changeError: string;
  vatUnavailable: string;
  vatCorrection: string;
  pendingDowngrade: string;
  scheduleUnknown: string;
  vatUnconfirmed: string;
  vatContinue: string;
  /** Refusals with their own sentence (checkoutRefusalSentence). */
  refusals: Readonly<Partial<Record<string, string>>>;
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
  labels: { openForOtherPlan?: string; openByColleague?: string; refusals?: PaidTermsConsentLabels["refusals"] },
): string | null {
  if (reason === "checkout_open_for_other_plan") {
    return labels.openForOtherPlan ?? CHECKOUT_OPEN_FOR_OTHER_PLAN_FALLBACK;
  }
  if (reason === "checkout_open_by_colleague") {
    return labels.openByColleague ?? CHECKOUT_OPEN_BY_COLLEAGUE_FALLBACK;
  }
  return (reason && labels.refusals?.[reason]) || null;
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
  const [includeVat, setIncludeVat] = useState(false);
  const [priorState, setPriorState] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const sending = useRef(false);
  const ready = termsAccepted && businessBuyer && (!priorState || replace);
  const refusal = checkoutRefusalSentence(error, { ...labels, refusals: consent.refusals });
  function invalidate() {
    setError(null);
    setPriorState(null);
    setReplace(false);
  }

  function start(form: HTMLFormElement | null, continueUnconfirmedVat = false) {
    if (!form) return;
    if (pending || sending.current || !ready || !form.reportValidity()) return;
    const values = new FormData(form);
    const field = (name: string) => String(values.get(name) ?? "").trim();
    const confirmedRemoval = priorState && replace ? { priorStateToken: priorState, replaceSavedTaxIds: true } : undefined;
    const billingTax = includeVat ? {
      address: {
        country: field("country"),
        line1: field("line1"),
        city: field("city") || undefined,
        postalCode: field("postalCode") || undefined,
      },
      vatNumber: field("vatNumber"),
      ...confirmedRemoval,
      ...(continueUnconfirmedVat ? { continueUnconfirmedVat: true } : {}),
    } : confirmedRemoval;
    if (includeVat && billingTax && "address" in billingTax && (!billingTax.address.line1 || !billingTax.address.country || !billingTax.vatNumber)) {
      setError("billing_tax_invalid");
      return;
    }
    sending.current = true;
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/billing/test-checkout", {
          method: "POST",
          signal: AbortSignal.timeout(SAVE_TIMEOUT_MS * 2),
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            planKey,
            acceptedTermsVersion: PAID_SERVICES_TERMS.version,
            businessBuyerConfirmed: true,
            locale: consent.locale,
            ...(billingTax ? { billingTax } : {}),
          }),
        });
        const data = (await res.json()) as { ok: boolean; url?: string; reason?: string; priorStateToken?: unknown };
        if (res.status === 409 && data.reason === "billing_tax_confirmation_required" &&
          typeof data.priorStateToken === "string" && /^[a-f0-9]{64}$/.test(data.priorStateToken)) {
          setPriorState(data.priorStateToken);
          setReplace(false);
          return;
        }
        if (data.ok && data.url) {
          window.location.href = data.url;
          return;
        }
        invalidate();
        setError(data.reason ?? "error");
      } catch {
        invalidate();
        setError("error");
      } finally {
        sending.current = false;
      }
    });
  }

  return (
    <form
      method="post"
      className="flex min-w-0 flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        start(event.currentTarget);
      }}
    >
      <fieldset className="grid min-w-0 gap-2 text-sm text-text-secondary" disabled={pending}>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={includeVat} aria-expanded={includeVat}
            onChange={(e) => { invalidate(); setIncludeVat(e.target.checked); }}
            data-testid={`checkout-vat-toggle-${planKey}`} />
          {consent.addVat}
        </label>
        {includeVat ? (
          <fieldset className="grid min-w-0 gap-2" onChange={invalidate}>
            <legend className="pb-2 font-semibold">{consent.billingAddress}</legend>
            <label className="grid min-w-0 gap-1">{consent.country}
              <select name="country" required autoComplete="billing country" defaultValue=""
                className="min-h-11 w-full rounded-md border border-current bg-transparent px-2 text-base">
                <option value="" disabled>—</option>
                {consent.countries.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {([
              ["line1", consent.street, "billing address-line1", 200],
              ["city", consent.city, "billing address-level2", 100],
              ["postalCode", consent.postCode, "billing postal-code", 32],
              ["vatNumber", consent.vatNumber, "off", 32],
            ] as const).map(([name, label, autoComplete, maxLength]) => (
              <label key={name} className="grid min-w-0 gap-1">{label}
                <input name={name} type="text" autoComplete={autoComplete} maxLength={maxLength}
                  required={name === "line1" || name === "vatNumber"}
                  className="min-h-11 w-full rounded-md border border-current bg-transparent px-2 text-base"
                  aria-describedby={name === "vatNumber" ? id + "-tax-hint" : undefined} />
              </label>
            ))}
            <p id={id + "-tax-hint"} className="text-sm">{consent.vatHint}</p>
          </fieldset>
        ) : null}
        {priorState && (
          <div role="alert">
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              <span>{consent.replaceVat}</span>
            </label>
          </div>
        )}
      </fieldset>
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
        type="submit"
        disabled={pending || !ready}
        aria-describedby={ready ? undefined : `${id}-required`}
        className="min-h-11 rounded-md border border-brand-blue/50 px-3 py-1.5 text-sm font-medium text-brand-blue hover:bg-brand-blue/10 disabled:opacity-50"
        data-testid={`test-checkout-${planKey}`}
      >
        {pending ? labels.starting : labels.start}
      </button>
      {!ready ? (
        <span id={`${id}-required`} className="text-meta text-text-muted">
          {consent.required}
        </span>
      ) : null}
      {error === "billing_tax_vat_unconfirmed" ? (
        // Nothing was opened yet: the order button checks the number again.
        <div role="alert" className="grid gap-2 text-sm text-state-warning" data-testid={`checkout-vat-unconfirmed-${planKey}`}>
          {consent.vatUnconfirmed}
          <button
            type="button"
            disabled={pending || !ready}
            onClick={(event) => start(event.currentTarget.form, true)}
            className="min-h-11 rounded-md border border-current px-3 py-1.5 font-medium disabled:opacity-50"
            data-testid={`checkout-vat-continue-${planKey}`}
          >
            {consent.vatContinue}
          </button>
        </div>
      ) : refusal ? (
        <span className="text-meta text-state-warning" role="status" data-testid={`test-checkout-refusal-${planKey}`}>
          {refusal}
        </span>
      ) : error ? (
        <span role="alert" className="text-sm text-state-warning">
          {error === "billing_tax_verification_unavailable" ? consent.vatUnavailable :
            (error === "billing_tax_correction_required" || error === "billing_tax_profile_review") ? (
              <>{consent.vatCorrection} <a className="underline" href="mailto:info@labourmarket.ai">info@labourmarket.ai</a></>
            ) : error.startsWith("billing_tax_") && error !== "billing_tax_changed" ? consent.vatError : consent.checkoutError}
        </span>
      ) : null}
    </form>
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
