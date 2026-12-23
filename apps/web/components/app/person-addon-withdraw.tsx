"use client";

import { useState } from "react";

import { InlineConfirm } from "@/components/ui/InlineConfirm";
import { SAVE_TIMEOUT_MS } from "@/lib/async/with-timeout";

/**
 * The online withdrawal function (Directive 2011/83/EU Art. 11a): one labelled
 * control, then one confirmation that names the contract and where the receipt
 * goes. Sends only our own row id. Labels arrive translated from the server.
 */
export function PersonAddOnWithdraw({
  contractId,
  locale,
  labels,
}: {
  contractId: string;
  locale: string;
  labels: {
    readonly open: string;
    readonly question: string;
    readonly confirm: string;
    readonly keep: string;
    readonly done: string;
    readonly pending: string;
    readonly over: string;
    readonly error: string;
  };
}) {
  const [working, setWorking] = useState(false);
  const [outcome, setOutcome] = useState<"done" | "pending" | "over" | "error" | null>(null);

  async function withdraw() {
    setWorking(true);
    setOutcome(null);
    try {
      const res = await fetch("/api/billing/withdraw", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subscription: contractId, locale }),
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS * 2),
      });
      const data = (await res.json()) as { ok: boolean; reason?: string };
      setOutcome(
        data.ok ? "done"
          : data.reason === "refund_pending" ? "pending"
          : data.reason === "withdrawal_period_over" ? "over"
          : "error",
      );
    } catch {
      setOutcome("error");
    }
    setWorking(false);
  }

  return (
    <div className="flex flex-col gap-1" data-testid="person-addon-withdraw">
      {outcome === "done" || outcome === "over" ? null : (
        <InlineConfirm
          touch
          label={labels.open}
          question={labels.question}
          confirmLabel={labels.confirm}
          cancelLabel={labels.keep}
          tier="strong_irreversible"
          disabled={working}
          onConfirm={() => void withdraw()}
          className="min-h-11 w-fit rounded-md border border-brand-blue/50 px-3 py-1.5 text-sm font-medium text-brand-blue hover:bg-brand-blue/10 disabled:opacity-50"
          testId="person-addon-withdraw-open"
        />
      )}
      {outcome ? (
        <p role={outcome === "done" ? "status" : "alert"} className={`text-sm ${outcome === "done" ? "text-text-secondary" : "text-state-warning"}`}>
          {labels[outcome]}
        </p>
      ) : null}
    </div>
  );
}
