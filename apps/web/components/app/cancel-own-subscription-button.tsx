"use client";

import { useState } from "react";

/**
 * Ends one subscription the person started and can no longer manage in the
 * portal. Two steps (ask, confirm); sends only our own row id. Labels arrive
 * translated from the server.
 */
export function CancelOwnSubscriptionButton({
  subscriptionId,
  labels,
}: {
  subscriptionId: string;
  labels: { open: string; confirm: string; keep: string; working: string; done: string; error: string };
}) {
  const [state, setState] = useState<"idle" | "asking" | "working" | "done" | "error">("idle");

  async function cancel() {
    setState("working");
    try {
      const res = await fetch("/api/billing/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subscription: subscriptionId }),
        signal: AbortSignal.timeout(20_000),
      });
      const data = (await res.json()) as { ok: boolean };
      setState(data.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <p className="text-sm text-text-secondary" role="status">
        {labels.done}
      </p>
    );
  }
  const button =
    "min-h-11 w-fit rounded-md border border-brand-blue/50 px-3 py-1.5 text-sm font-medium text-brand-blue hover:bg-brand-blue/10 disabled:opacity-50";
  return (
    <div className="flex flex-col gap-1" data-testid="billing-cancel-own">
      {state === "asking" || state === "working" ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={state === "working"} onClick={() => void cancel()}>
            {state === "working" ? labels.working : labels.confirm}
          </button>
          <button type="button" className={button} disabled={state === "working"} onClick={() => setState("idle")}>
            {labels.keep}
          </button>
        </div>
      ) : (
        <button type="button" className={button} onClick={() => setState("asking")}>
          {labels.open}
        </button>
      )}
      {state === "error" ? (
        <span className="text-meta text-state-warning" role="alert">
          {labels.error}
        </span>
      ) : null}
    </div>
  );
}
