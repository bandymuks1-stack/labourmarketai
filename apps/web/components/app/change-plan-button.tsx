"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";

import { SAVE_TIMEOUT_MS } from "@/lib/async/with-timeout";
import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";
import {
  PaidTermsConsentFields,
  type PaidTermsConsentLabels,
} from "@/components/marketing/test-checkout-button";

/**
 * Plan change button (OI-189). POSTs ONLY the target plan key to the strict
 * /api/billing/change-plan route; the server resolves the organization, the
 * subscription, the price and the direction. The answer is a notice, never a
 * grant: the plan shown on the page follows the provider-confirmed webhook,
 * so after a change the page re-reads its state.
 *
 * A move to another paid plan is a new paid order: with `consent` the two
 * declarations (Paid Services Terms + business buyer) come first, exactly as
 * at checkout, and the route records them (terms v4 M6). Without `consent`
 * (the "keep" button) nothing new is ordered.
 */
export function ChangePlanButton({
  planKey,
  labels,
  consent,
}: {
  planKey: string;
  labels: { start: string; working: string; error: string; doneNow: string; donePeriodEnd: string };
  consent?: PaidTermsConsentLabels;
}) {
  const id = useId();
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [businessBuyer, setBusinessBuyer] = useState(false);
  const ready = !consent || (termsAccepted && businessBuyer);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function start() {
    if (!ready) return;
    setError(null);
    setDone(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/billing/change-plan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            consent
              ? {
                  planKey,
                  acceptedTermsVersion: PAID_SERVICES_TERMS.version,
                  businessBuyerConfirmed: true,
                  locale: consent.locale,
                }
              : { planKey },
          ),
          // Bounded (mobile): the provider call may take a few seconds; a
          // timeout shows an error and the page re-reads the real state.
          signal: AbortSignal.timeout(SAVE_TIMEOUT_MS * 2),
        });
        const data = (await res.json()) as { ok: boolean; effective?: "now" | "period_end"; reason?: string };
        if (data.ok) {
          setDone(data.effective === "period_end" ? labels.donePeriodEnd : labels.doneNow);
          router.refresh();
          return;
        }
        setError(data.reason ?? "error");
      } catch {
        setError("error");
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-col gap-1">
      {consent ? (
        <PaidTermsConsentFields
          idBase={id}
          planKey={planKey}
          consent={consent}
          termsAccepted={termsAccepted}
          onTermsAccepted={setTermsAccepted}
          businessBuyer={businessBuyer}
          onBusinessBuyer={setBusinessBuyer}
          testIdPrefix="change-plan-"
        />
      ) : null}
      <button
        type="button"
        onClick={start}
        disabled={pending || done !== null || !ready}
        className="rounded-md border border-brand-blue/50 px-3 py-1.5 text-xs font-medium text-brand-blue hover:bg-brand-blue/10 disabled:opacity-50"
        data-testid={`change-plan-${planKey}`}
      >
        {pending ? labels.working : labels.start}
      </button>
      {done ? (
        <span className="text-meta text-text-secondary" data-testid={`change-plan-done-${planKey}`}>
          {done}
        </span>
      ) : null}
      {error ? (
        <span className="font-mono text-meta text-state-warning">
          {labels.error}: {error}
        </span>
      ) : null}
    </div>
  );
}
