"use client";

import { useState } from "react";

import { InlineConfirm } from "@/components/ui/InlineConfirm";
import { SAVE_TIMEOUT_MS } from "@/lib/async/with-timeout";
import { firstWithdrawalView, nextWithdrawalView } from "@/lib/billing/withdrawal-view";

/**
 * The online withdrawal function (Directive 2011/83/EU Art. 11a): one labelled
 * control, then one confirmation that names the contract and where the receipt
 * goes. A withdrawal already stated only offers to finish it. Sends only our
 * own row id. Labels arrive translated from the server.
 */
export function PersonAddOnWithdraw({
  contractId,
  locale,
  waiting,
  labels,
}: {
  contractId: string;
  locale: string;
  /** A withdrawal already stated that still waits for its money or its receipt. */
  waiting: "money" | "receipt" | null;
  labels: {
    readonly open: string;
    readonly question: string;
    readonly confirm: string;
    readonly keep: string;
    readonly retry: string;
    readonly done: string;
    readonly doneNoCharge: string;
    readonly pending: string;
    readonly receiptMissing: string;
    readonly over: string;
    readonly error: string;
  };
}) {
  const [working, setWorking] = useState(false);
  const [view, setView] = useState(() => firstWithdrawalView(waiting));

  async function withdraw() {
    setWorking(true);
    let answer: Record<string, unknown> | null = null;
    try {
      const res = await fetch("/api/billing/withdraw", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subscription: contractId, locale }),
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS * 2),
      });
      answer = (await res.json()) as Record<string, unknown>;
    } catch {
      // No answer: nothing new is claimed.
    }
    setView((before) => nextWithdrawalView(before, answer));
    setWorking(false);
  }

  const { stated, outcome, receiptMissing } = view;
  const good = outcome === "done" || outcome === "doneNoCharge";
  const finished = outcome === "over" || (good && !receiptMissing);
  const control = "min-h-11 w-fit rounded-md border border-brand-blue/50 px-3 py-1.5 text-sm font-medium text-brand-blue hover:bg-brand-blue/10 disabled:opacity-50";
  return (
    <div className="flex flex-col gap-1" data-testid="person-addon-withdraw">
      {outcome ? (
        <p role={good ? "status" : "alert"} className={`text-sm ${good ? "text-text-secondary" : "text-state-warning"}`}>
          {labels[outcome]}
        </p>
      ) : null}
      {receiptMissing ? <p role="alert" className="text-sm text-state-warning">{labels.receiptMissing}</p> : null}
      {finished ? null : stated ? (
        <button type="button" disabled={working} onClick={() => void withdraw()} className={control} data-testid="person-addon-withdraw-retry">
          {labels.retry}
        </button>
      ) : (
        <InlineConfirm
          touch
          label={labels.open}
          question={labels.question}
          confirmLabel={labels.confirm}
          cancelLabel={labels.keep}
          tier="strong_irreversible"
          disabled={working}
          onConfirm={() => void withdraw()}
          className={control}
          testId="person-addon-withdraw-open"
        />
      )}
    </div>
  );
}
