"use client";

import { useState, useTransition } from "react";

import { InlineConfirm } from "@/components/ui/InlineConfirm";
import { buttonLinkClassName } from "@/components/ui/Button";
import { recordRequestOutcome } from "@/lib/marketplace/service-requests";
import {
  OUTCOME_REASON_LIMIT,
  availableOutcomeActions,
  type OutcomeAction,
  type RequestOutcome,
  type RequestSide,
} from "@/lib/marketplace/service-requests-shared";

/** An accepted service request after the acceptance (FN-6.23): what each side
 *  stated, and what this side can still do. One pair for both sides' rows. */

export type RequestOutcomeLabels = Record<
  | RequestSide
  | "cancelled"
  | "completed"
  | "cancelledBy"
  | "completedBy"
  | "problemBy"
  | "complete"
  | "completeConfirm"
  | "cancel"
  | "cancelReason"
  | "problem"
  | "problemReason"
  | "close"
  | "changed",
  string
>;

const SIDES: readonly RequestSide[] = ["buyer", "provider"];

export function RequestOutcomeFacts({ outcome, labels }: { outcome: RequestOutcome; labels: RequestOutcomeLabels }) {
  const facts: { key: string; label: string; side: RequestSide; at: string; words: string | null }[] = [];
  for (const side of SIDES) {
    const at = outcome.completedAt[side];
    if (at) facts.push({ key: `completed-${side}`, label: labels.completedBy, side, at, words: null });
  }
  if (outcome.cancelledAt && outcome.cancelledBy) {
    facts.push({
      key: "cancelled",
      label: labels.cancelledBy,
      side: outcome.cancelledBy,
      at: outcome.cancelledAt,
      words: outcome.cancelReason,
    });
  }
  for (const side of SIDES) {
    const at = outcome.problemAt[side];
    if (at) facts.push({ key: `problem-${side}`, label: labels.problemBy, side, at, words: outcome.problem[side] });
  }
  return facts.map((f) => (
    <p
      key={f.key}
      data-testid={`service-request-${f.key}`}
      className="whitespace-pre-line text-xs text-text-muted [overflow-wrap:anywhere]"
    >
      <span className="text-text-secondary">
        {f.label}: {labels[f.side]}, <span className="tabular-nums">{f.at.slice(0, 10)}</span>
      </span>
      {f.words ? `\n${f.words}` : null}
    </p>
  ));
}

export function RequestOutcomeActions({
  requestId,
  side,
  outcome,
  labels,
  errorLabel,
  onChanged,
}: {
  requestId: string;
  side: RequestSide;
  outcome: RequestOutcome | null;
  labels: RequestOutcomeLabels;
  errorLabel: string;
  onChanged: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState<"cancel" | "report_problem" | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const actions = availableOutcomeActions(outcome, side);
  const quiet = buttonLinkClassName("secondary", "sm");

  function act(action: OutcomeAction) {
    setError(null);
    startTransition(async () => {
      const res = await recordRequestOutcome(requestId, action, action === "complete" ? null : reason);
      if (res.kind === "error") {
        setError(errorLabel);
        return;
      }
      setOpen(null);
      setReason("");
      // The other side acted first: say so and show where the order stands now.
      if (res.kind === "changed") setError(labels.changed);
      onChanged();
    });
  }

  if (actions.length === 0 && !error) return null;
  const form = open && actions.includes(open) ? open : null;
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid={`service-request-outcome-${side}`}>
      {form ? (
        <div className="flex w-full min-w-0 max-w-sm flex-col gap-2" data-testid={`service-request-${form}-form`}>
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            {form === "cancel" ? labels.cancelReason : labels.problemReason}
            <textarea
              value={reason}
              rows={3}
              maxLength={OUTCOME_REASON_LIMIT}
              autoFocus
              onChange={(e) => setReason(e.target.value)}
              data-testid={`service-request-${form}-reason`}
              className="rounded-md border border-ink-500 bg-ink-900 px-2 py-1 text-sm text-text-primary"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pending || (form === "report_problem" && !reason.trim())}
              onClick={() => act(form)}
              data-testid={`service-request-${form}-yes`}
              className={quiet}
            >
              {form === "cancel" ? labels.cancel : labels.problem}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setOpen(null);
                setReason("");
                setError(null);
              }}
              className={buttonLinkClassName("ghost", "sm")}
            >
              {labels.close}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {actions.map((action) =>
            action === "complete" ? (
              <InlineConfirm
                key={action}
                touch
                label={labels.complete}
                question={labels.completeConfirm}
                confirmLabel={labels.complete}
                cancelLabel={labels.close}
                disabled={pending}
                onConfirm={() => act("complete")}
                className={quiet}
                testId="service-request-complete"
              />
            ) : (
              <button
                key={action}
                type="button"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  setOpen(action);
                }}
                data-testid={`service-request-${action}`}
                className={quiet}
              >
                {action === "cancel" ? labels.cancel : labels.problem}
              </button>
            ),
          )}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm text-state-warning" data-testid="service-request-outcome-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
