"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import {
  requestContactDisclosureAction,
  withdrawContactDisclosureAction,
} from "@/lib/privacy/contact-disclosure-actions";
import type { ContactDisclosureStatus } from "@/lib/privacy/contact-disclosure-shared";
import type { SharedDetails } from "@/lib/privacy/contact-disclosure-actions";
import { useDisplayedWorkspaceId } from "@/components/app/workspace/displayed-workspace-field";
import { Button } from "@/components/ui/Button";

/**
 * Company "request contact details" on a scouting candidate (Wagon 1, shared
 * contact/consent contract).
 *
 * Sends only the safe requestId + workerId. The ask covers ONLY the data-minimised
 * default field set (name, phone, email) and the WORKER alone answers on
 * their privacy screen — in TWO separate decisions: accepting the ask, and
 * separately granting the disclosure. Honest states only:
 *   - a live/answered ask renders as a plain status line (no dead button);
 *   - `accepted` without the separate grant says so explicitly — acceptance
 *     alone never means contact data;
 *   - the draft-gated data model being unapplied renders the "prepared, not
 *     enabled" note;
 *   - a granted disclosure shows the granted state and, under it, only the
 *     values that grant covers; the server reads them live from the ledger.
 *
 * WITHDRAW (2026-09-14, owner decision 3). An OPEN ask — and only an open one —
 * can be taken back. The employer could ask for a person's contact details and
 * watch the answer arrive, and had no way to un-ask, while the worker already
 * had both a response and a revocation path. The control appears only on
 * `created`; the database refuses anything else, so an ask the worker has
 * already answered stays part of the record rather than becoming editable.
 */
export function RequestContactDetailsButton({
  locale,
  requestId,
  workerId,
  requestRowId,
  currentStatus,
  disclosureGranted,
  shared = null,
  modelApplied,
  labels,
}: {
  locale: string;
  requestId: string;
  workerId: string;
  /** The ask ROW's id — null when no ask exists yet. Needed to withdraw one. */
  requestRowId: string | null;
  /** The newest ask status for this (demand, worker), if any. */
  currentStatus: ContactDisclosureStatus | null;
  /** The SEPARATE consent-ledger grant state (live-verified server-side). */
  disclosureGranted: boolean;
  /** What the worker granted this organization for this need, re-checked against the
   *  consent ledger on every server render. */
  shared?: SharedDetails | null;
  /** False while the draft migration is not applied — show the honest note. */
  modelApplied: boolean;
  labels: {
    button: string;
    sending: string;
    pending: string;
    accepted: string;
    granted: string;
    declined: string;
    expired: string;
    unavailable: string;
    rateLimited: string;
    noOrganization: string;
    fieldsNote: string;
    error: string;
    withdraw: string;
    withdrawing: string;
    withdrawn: string;
    withdrawNotOpen: string;
    withdrawError: string;
  };
}) {
  const [pending, startTransition] = useTransition();
  const expectedWorkspaceId = useDisplayedWorkspaceId();
  const tRecheck = useTranslations("candidatePipeline.recheck");
  const [state, setState] = useState<
    | "idle"
    | "sent"
    | "rate_limited"
    | "no_organization"
    | "unavailable"
    | "worker_unavailable"
    | "interest_unreadable"
    | "error"
  >("idle");
  const [withdrawState, setWithdrawState] = useState<
    "idle" | "done" | "not_open" | "error"
  >("idle");

  if (!modelApplied) {
    return (
      <p
        className="text-meta text-text-muted"
        data-testid={`contact-request-unavailable-${workerId}`}
      >
        {labels.unavailable}
      </p>
    );
  }

  const effectiveStatus: ContactDisclosureStatus | null =
    state === "sent" ? "created" : currentStatus;

  // A live or positively-answered ask → status line, never a second button
  // for the same ask (declined / withdrawn / expired may be re-asked below).
  function withdraw() {
    if (!requestRowId) return;
    startTransition(async () => {
      const res = await withdrawContactDisclosureAction({
        locale,
        id: requestRowId,
      });
      if (res.kind === "ok") setWithdrawState("done");
      else if (res.kind === "not-open") setWithdrawState("not_open");
      else setWithdrawState("error");
    });
  }

  if (effectiveStatus === "created" && withdrawState !== "done") {
    return (
      <div className="flex flex-col gap-1">
        <p
          className="text-meta text-text-secondary"
          data-testid={`contact-request-status-${workerId}`}
          data-status="created"
        >
          {labels.pending}
        </p>
        {/* Only an OPEN ask can be taken back, and only when we actually know
            which row it is. `state === "sent"` means the ask was just created
            in this render pass and its id has not come back from the server
            yet — offering a control we cannot address would be a dead button. */}
        {requestRowId && state !== "sent" ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={withdraw}
            disabled={pending}
            data-testid={`contact-request-withdraw-${workerId}`}
            className="min-h-11 w-fit"
          >
            {pending ? labels.withdrawing : labels.withdraw}
          </Button>
        ) : null}
        {withdrawState === "not_open" ? (
          <p className="text-meta text-text-muted">{labels.withdrawNotOpen}</p>
        ) : null}
        {withdrawState === "error" ? (
          <p className="text-meta text-state-danger">{labels.withdrawError}</p>
        ) : null}
      </div>
    );
  }
  if (withdrawState === "done") {
    return (
      <p
        className="text-meta text-text-muted"
        data-testid={`contact-request-status-${workerId}`}
        data-status="withdrawn"
      >
        {labels.withdrawn}
      </p>
    );
  }
  if (effectiveStatus === "accepted") {
    const details = disclosureGranted ? shared : null;
    const link =
      "block min-h-11 truncate py-3 text-meta text-brand-blue underline-offset-2 hover:underline";
    return (
      <div className="flex min-w-0 flex-col">
        <p
          className={`text-meta font-medium ${
            disclosureGranted ? "text-state-success" : "text-text-secondary"
          }`}
          data-testid={`contact-request-status-${workerId}`}
          data-status="accepted"
          data-disclosure-granted={disclosureGranted ? "true" : "false"}
        >
          {disclosureGranted ? labels.granted : labels.accepted}
        </p>
        {details ? (
          <div className="min-w-0" data-testid={`contact-request-shared-${workerId}`}>
            {details.fullName ? (
              <p className="mt-1 text-sm font-medium text-text-primary">{details.fullName}</p>
            ) : null}
            {details.phone ? (
              <a href={`tel:${details.phone.replace(/[^\d+]/g, "")}`} className={link}>
                {details.phone}
              </a>
            ) : null}
            {details.email ? (
              <a href={`mailto:${details.email}`} className={link}>
                {details.email}
              </a>
            ) : null}
            {details.links.map((l) => (
              <a
                key={l.id}
                href={l.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className={link}
              >
                {l.url.replace(/^https:\/\//, "")}
              </a>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  function send() {
    startTransition(async () => {
      const res = await requestContactDisclosureAction({
        locale,
        requestId,
        workerId,
        expectedWorkspaceId,
      });
      if (res.kind === "ok" || res.kind === "already-accepted") setState("sent");
      else if (res.kind === "rate-limited") setState("rate_limited");
      else if (res.kind === "no-organization") setState("no_organization");
      else if (res.kind === "needs-migration") setState("unavailable");
      else if (res.kind === "worker-unavailable") setState("worker_unavailable");
      else if (res.kind === "interest-unreadable") setState("interest_unreadable");
      else setState("error");
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={send}
          disabled={pending}
          data-testid={`contact-request-open-${workerId}`}
          className="min-h-11 w-fit"
        >
          {pending ? labels.sending : labels.button}
        </Button>
        {effectiveStatus === "declined" ? (
          <span className="text-meta text-text-muted" data-status="declined">
            {labels.declined}
          </span>
        ) : null}
        {effectiveStatus === "expired" ? (
          <span className="text-meta text-text-muted" data-status="expired">
            {labels.expired}
          </span>
        ) : null}
      </div>
      {/* What the ask covers — stated before sending, no hidden scope. */}
      <p className="text-meta leading-relaxed text-text-muted">
        {labels.fieldsNote}
      </p>
      {state === "rate_limited" ? (
        <p className="text-meta text-state-warning" data-testid={`contact-request-limit-${workerId}`}>
          {labels.rateLimited}
        </p>
      ) : null}
      {state === "no_organization" ? (
        <p className="text-meta text-state-warning">{labels.noOrganization}</p>
      ) : null}
      {state === "unavailable" ? (
        <p className="text-meta text-text-muted">{labels.unavailable}</p>
      ) : null}
      {state === "worker_unavailable" || state === "interest_unreadable" ? (
        <p className="text-meta text-state-warning" data-testid={`contact-request-refused-${workerId}`}>
          {tRecheck(state === "worker_unavailable" ? "notAvailable" : "interestUnread")}
        </p>
      ) : null}
      {state === "error" ? (
        <p className="text-meta text-state-danger" data-testid={`contact-request-error-${workerId}`}>
          {labels.error}
        </p>
      ) : null}
    </div>
  );
}
