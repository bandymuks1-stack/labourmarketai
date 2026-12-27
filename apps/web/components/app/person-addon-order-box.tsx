"use client";

import { useRef, useState } from "react";

import { Checkbox, RadioGroup } from "@/components/ui/Choice";
import { Button } from "@/components/ui/Button";
import { SAVE_TIMEOUT_MS } from "@/lib/async/with-timeout";

/**
 * The order box of ONE person add-on (OI-197, FN-7.31): what Directive
 * 2011/83/EU Art. 8(2) wants right before the button — what is bought, the
 * total price with VAT, the period, the renewal, the seller, the right of
 * withdrawal — and a button that says only "order with obligation to pay".
 *
 * The server renders it only when an order is possible
 * (lib/billing/person-addon-account.ts) and the checkout route decides again.
 * `statements` are the approved texts, never words from this file.
 */
export interface PersonAddOnOrderLabels {
  readonly name: string;
  readonly period: string;
  /** One per interval sold; the price is already formatted, VAT included. */
  readonly options: readonly { readonly interval: "month" | "year"; readonly price: string }[];
  readonly renews: string;
  readonly seller: string;
  readonly sellerLines: readonly string[];
  readonly termsLink: string;
  readonly order: string;
  readonly error: string;
  readonly refusals: Readonly<Record<string, string>>;
}

export function PersonAddOnOrderBox({
  slug,
  locale,
  terms,
  statements,
  labels,
}: {
  slug: string;
  locale: string;
  terms: { readonly version: string; readonly href: string };
  statements: {
    readonly product: string;
    readonly withdrawalRight: string;
    readonly acceptTerms: string;
    readonly immediateStart: string;
  };
  labels: PersonAddOnOrderLabels;
}) {
  const [interval, setInterval] = useState<"month" | "year">(labels.options[0].interval);
  const [accepted, setAccepted] = useState(false);
  const [startNow, setStartNow] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  async function order() {
    if (busy.current || !accepted || !startNow) return;
    busy.current = true;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/test-checkout", {
        method: "POST",
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS * 2),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          planKey: slug, interval, acceptedTermsVersion: terms.version, immediateStartRequested: startNow, locale,
        }),
      });
      const data = (await res.json()) as { ok: boolean; url?: string; reason?: string };
      if (data.ok && data.url) {
        window.location.href = data.url;
        return;
      }
      setError(labels.refusals[data.reason ?? ""] ?? labels.error);
    } catch {
      setError(labels.error);
    }
    busy.current = false;
    setSending(false);
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-2 rounded-md border border-border-subtle px-3 py-3"
      data-testid={`person-addon-order-${slug}`}
      onSubmit={(e) => {
        e.preventDefault();
        void order();
      }}
    >
      <p className="text-sm font-semibold text-text-primary">{labels.name}</p>
      <p className="text-sm text-text-secondary">{statements.product}</p>
      {labels.options.length > 1 ? (
        <RadioGroup
          legend={labels.period}
          name={`interval-${slug}`}
          value={interval}
          onChange={(v) => setInterval(v === "year" ? "year" : "month")}
          options={labels.options.map((o) => ({ value: o.interval, label: o.price }))}
        />
      ) : (
        <p className="text-sm font-semibold text-text-primary">{labels.options[0].price}</p>
      )}
      <p className="text-sm text-text-secondary">{labels.renews}</p>
      <p className="text-sm text-text-secondary">{statements.withdrawalRight}</p>
      <address className="text-sm not-italic text-text-secondary">
        {labels.seller}: {labels.sellerLines.join(", ")}
      </address>
      <Checkbox
        checked={accepted}
        onChange={(e) => setAccepted(e.target.checked)}
        label={statements.acceptTerms}
      />
      <a
        href={terms.href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 w-fit items-center text-sm text-brand-blue underline underline-offset-2"
      >
        {labels.termsLink}
      </a>
      <Checkbox
        checked={startNow}
        onChange={(e) => setStartNow(e.target.checked)}
        label={statements.immediateStart}
      />
      {/* Art. 8(2): the button carries ONLY these words, also while it works. */}
      <Button type="submit" disabled={sending || !accepted || !startNow} aria-busy={sending} className="min-h-11 w-fit">
        {labels.order}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-state-warning">
          {error}
        </p>
      ) : null}
    </form>
  );
}
