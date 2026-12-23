"use client";

import { useState, useTransition } from "react";

import {
  grantContactDisclosureAction,
  respondContactDisclosureAction,
  withdrawContactDisclosureGrantAction,
} from "@/lib/privacy/contact-disclosure-actions";
import type { ContactDisclosureStatus } from "@/lib/privacy/contact-disclosure-shared";

/**
 * Worker-side contact-detail requests (Wagon 1, shared contact/consent
 * contract) — the privacy screen card where the worker answers an employer's
 * ask in TWO DISTINCT decisions:
 *
 *   1. Accept / decline the ASK — request row only; accepting shares NOTHING;
 *   2. SEPARATELY allow the contact-detail disclosure — the applied
 *      append-only consent ledger (grant_employer_data_disclosure), offered
 *      only after an accept, with the exact versioned legal wording
 *      (interpolated with the real company name and need title) shown first.
 *
 * Honest states only; no auto-grant, no preselection, default is
 * "do nothing" — and doing nothing shares nothing.
 */

export interface ContactRequestCard {
  readonly id: string;
  readonly status: ContactDisclosureStatus;
  readonly organizationName: string;
  readonly needTitle: string;
  readonly createdAtDate: string;
  /** Localized labels of the requested fields (never raw enum values). */
  readonly fieldLabels: readonly string[];
  /** True when the company's ask itself already lists the external profile links. */
  readonly requestsExternalProfiles: boolean;
  /** Decision 2 state — the SEPARATE consent-ledger grant, read live. */
  readonly disclosureGranted: boolean;
  /** The versioned consent wording, already interpolated server-side. */
  readonly legal: {
    readonly title: string;
    readonly summary: string;
    readonly visibleData: string;
    readonly invisibleData: string;
    readonly freedom: string;
    readonly withdrawal: string;
    readonly controller: string;
  };
}

export function ContactDisclosureRequests({
  locale,
  requests,
  shareableLinkCount,
  labels,
}: {
  locale: string;
  requests: readonly ContactRequestCard[];
  /** The worker's own links marked "Shareable" and still connected (0 → no opt-in shown). */
  shareableLinkCount: number;
  labels: {
    /** Set only when the legal text is NOT in the reader's language (a routed
     *  locale whose consent texts are not approved yet reads the English ones). */
    legalLanguageNote?: string | null;
    empty: string;
    requestedFields: string;
    acceptNote: string;
    accept: string;
    decline: string;
    working: string;
    statusCreated: string;
    statusAccepted: string;
    statusDeclined: string;
    statusWithdrawn: string;
    statusExpired: string;
    acceptedNote: string;
    declinedNote: string;
    grantTitle: string;
    grantIntro: string;
    showDetails: string;
    grant: string;
    grantedNote: string;
    withdrawGrant: string;
    withdrawGrantNote: string;
    withdrawnNote: string;
    /** The worker's own interest in the need is withdrawn (20261210091000). */
    interestWithdrawn: string;
    /** Already formatted with the shareable link count. */
    includeLinks: string;
    includeLinksNote: string;
    error: string;
  };
}) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [answered, setAnswered] = useState<
    Record<string, "accepted" | "declined" | "interest-withdrawn" | "error">
  >({});
  const [granted, setGranted] = useState<
    Record<string, "granted" | "withdrawn" | "interest-withdrawn" | "error">
  >({});
  // The links opt-in is per request and UNCHECKED by default: doing nothing shares no link.
  const [includeLinks, setIncludeLinks] = useState<Record<string, boolean>>({});
  const [, startTransition] = useTransition();

  if (requests.length === 0) {
    return (
      <p className="mt-2 text-sm text-text-secondary" data-testid="contact-requests-empty">
        {labels.empty}
      </p>
    );
  }

  const statusLabel: Record<ContactDisclosureStatus, string> = {
    created: labels.statusCreated,
    accepted: labels.statusAccepted,
    declined: labels.statusDeclined,
    withdrawn: labels.statusWithdrawn,
    expired: labels.statusExpired,
  };

  function answer(id: string, decision: "accepted" | "declined") {
    setPendingId(id);
    startTransition(async () => {
      const res = await respondContactDisclosureAction({ locale, id, decision });
      setPendingId(null);
      if (res.kind === "ok") {
        setAnswered((prev) => ({ ...prev, [id]: res.status }));
      } else if (res.kind === "interest-withdrawn") {
        setAnswered((prev) => ({ ...prev, [id]: "interest-withdrawn" }));
      } else {
        setAnswered((prev) => ({ ...prev, [id]: "error" }));
      }
    });
  }

  function withdrawDisclosure(id: string) {
    setPendingId(id);
    startTransition(async () => {
      const res = await withdrawContactDisclosureGrantAction({ locale, id });
      setPendingId(null);
      setGranted((prev) => ({ ...prev, [id]: res.kind === "ok" ? "withdrawn" : "error" }));
      // Granting again starts from an unticked box.
      if (res.kind === "ok") setIncludeLinks((prev) => ({ ...prev, [id]: false }));
    });
  }

  function grantDisclosure(id: string) {
    setPendingId(id);
    startTransition(async () => {
      const res = await grantContactDisclosureAction({
        locale,
        id,
        includeExternalProfiles: includeLinks[id] === true,
      });
      setPendingId(null);
      setGranted((prev) => ({
        ...prev,
        [id]: res.kind === "ok" ? "granted" : res.kind === "interest-withdrawn" ? "interest-withdrawn" : "error",
      }));
    });
  }

  return (
    <ul className="mt-3 flex flex-col gap-3" data-testid="contact-requests-list">
      {requests.map((r) => {
        const local = answered[r.id];
        const status: ContactDisclosureStatus =
          local === "accepted" || local === "declined" ? local : r.status;
        // The live ledger answer, overridden only by what THIS session just
        // did: a grant, or a withdrawal of one.
        const isGranted =
          granted[r.id] === "withdrawn"
            ? false
            : r.disclosureGranted || granted[r.id] === "granted";
        const justWithdrawn = granted[r.id] === "withdrawn";
        return (
          <li
            key={r.id}
            className="flex flex-col gap-2 rounded-md border border-ink-500 px-3 py-3"
            data-testid={`contact-request-${r.id}`}
            data-status={status}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-text-primary">
                {r.organizationName} · {r.needTitle}
              </p>
              <span className="flex items-center gap-2">
                <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {r.createdAtDate}
                </span>
                <span className="rounded-sm border border-ink-500 bg-ink-800/40 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-secondary">
                  {statusLabel[status]}
                </span>
              </span>
            </div>

            <p className="text-xs text-text-secondary">
              {labels.requestedFields}: {r.fieldLabels.join(", ")}
            </p>

            {/* Decision 1: answer the ASK. Accepting shares nothing. */}
            {status === "created" ? (
              <>
                <p className="text-xs leading-relaxed text-text-secondary">
                  {labels.acceptNote}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => answer(r.id, "accepted")}
                    disabled={pendingId !== null}
                    data-testid={`contact-request-accept-${r.id}`}
                    className="min-h-11 rounded-md border border-brand-blue bg-brand-blue/10 px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-brand-blue/20 disabled:opacity-60"
                  >
                    {pendingId === r.id ? labels.working : labels.accept}
                  </button>
                  <button
                    type="button"
                    onClick={() => answer(r.id, "declined")}
                    disabled={pendingId !== null}
                    data-testid={`contact-request-decline-${r.id}`}
                    className="min-h-11 rounded-md border border-ink-500 px-4 text-sm font-medium text-text-secondary transition-colors hover:border-brand-blue/60 disabled:opacity-60"
                  >
                    {labels.decline}
                  </button>
                </div>
              </>
            ) : null}
            {local === "accepted" ? (
              <p className="text-xs text-text-secondary" data-testid={`contact-request-done-${r.id}`}>
                {labels.acceptedNote}
              </p>
            ) : null}
            {local === "declined" ? (
              <p className="text-xs text-text-secondary" data-testid={`contact-request-done-${r.id}`}>
                {labels.declinedNote}
              </p>
            ) : null}

            {/* Decision 2 (SEPARATE, shared contract): the actual contact-
                detail disclosure grant — offered only after an accept, with
                the exact versioned legal wording shown first. A withdrawal
                does not end the person's choice: the same block is offered
                again right away (it used to stay hidden until a reload). */}
            {status === "accepted" && !isGranted ? (
              <div
                className="flex flex-col gap-2 rounded-md border border-brand-blue/25 bg-brand-blue/5 px-3 py-2"
                data-testid={`contact-request-grant-block-${r.id}`}
              >
                <p className="text-xs font-semibold text-text-primary">
                  {labels.grantTitle}
                </p>
                <p className="text-xs leading-relaxed text-text-secondary">
                  {labels.grantIntro}
                </p>
                {labels.legalLanguageNote ? (
                  <p
                    className="text-xs leading-relaxed text-text-secondary"
                    data-testid="contact-disclosure-legal-language-note"
                  >
                    {labels.legalLanguageNote}
                  </p>
                ) : null}
                <p
                  className="text-xs leading-relaxed text-text-secondary"
                  lang={labels.legalLanguageNote ? "en" : undefined}
                >
                  {r.legal.summary}
                </p>
                <details className="group rounded-md border border-ink-600 bg-ink-800/40">
                  <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-text-primary marker:text-text-muted">
                    {labels.showDetails}
                  </summary>
                  <div
                    className="flex flex-col gap-2 px-3 pb-3 text-xs leading-relaxed text-text-secondary"
                    lang={labels.legalLanguageNote ? "en" : undefined}
                  >
                    <p>{r.legal.visibleData}</p>
                    <p>{r.legal.invisibleData}</p>
                    <p>{r.legal.freedom}</p>
                    <p>{r.legal.withdrawal}</p>
                    <p className="text-text-muted">{r.legal.controller}</p>
                  </div>
                </details>
                {shareableLinkCount > 0 && !r.requestsExternalProfiles ? (
                  <label
                    className="flex min-h-11 items-start gap-2 text-xs leading-relaxed text-text-secondary"
                    data-testid={`contact-request-include-links-${r.id}`}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0"
                      checked={includeLinks[r.id] === true}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        setIncludeLinks((prev) => ({ ...prev, [r.id]: checked }));
                      }}
                      disabled={pendingId !== null}
                    />
                    <span>
                      <span className="block text-text-primary">
                        {labels.includeLinks}
                      </span>
                      <span className="block text-text-muted">{labels.includeLinksNote}</span>
                    </span>
                  </label>
                ) : null}
                <button
                  type="button"
                  onClick={() => grantDisclosure(r.id)}
                  disabled={pendingId !== null}
                  data-testid={`contact-request-grant-${r.id}`}
                  className="min-h-11 w-fit rounded-md border border-brand-blue bg-brand-blue/10 px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-brand-blue/20 disabled:opacity-60"
                >
                  {pendingId === r.id ? labels.working : labels.grant}
                </button>
                {granted[r.id] === "error" ? (
                  <p className="text-xs text-state-danger">{labels.error}</p>
                ) : granted[r.id] === "interest-withdrawn" ? (
                  <p className="text-xs text-state-warning" data-testid={`contact-request-interest-withdrawn-${r.id}`}>
                    {labels.interestWithdrawn}
                  </p>
                ) : null}
              </div>
            ) : null}
            {status === "accepted" && isGranted ? (
              <div
                className="flex flex-col gap-2"
                data-testid={`contact-request-granted-${r.id}`}
              >
                <p className="text-xs text-state-success">{labels.grantedNote}</p>
                {/* WITHDRAWAL IS A FIRST-CLASS ANSWER. The consent wording
                    promises it; the ledger has supported it since day one;
                    the person must be able to reach it without asking us. */}
                <p className="text-xs leading-relaxed text-text-secondary">
                  {labels.withdrawGrantNote}
                </p>
                <button
                  type="button"
                  onClick={() => withdrawDisclosure(r.id)}
                  disabled={pendingId !== null}
                  data-testid={`contact-request-withdraw-${r.id}`}
                  className="min-h-11 w-fit rounded-md border border-ink-500 px-4 text-sm font-medium text-text-secondary transition-colors hover:border-state-warning/60 disabled:opacity-60"
                >
                  {pendingId === r.id ? labels.working : labels.withdrawGrant}
                </button>
                {granted[r.id] === "error" ? (
                  <p className="text-xs text-state-danger">{labels.error}</p>
                ) : null}
              </div>
            ) : null}
            {status === "accepted" && justWithdrawn ? (
              <p
                className="text-xs text-text-secondary"
                data-testid={`contact-request-withdrawn-${r.id}`}
              >
                {labels.withdrawnNote}
              </p>
            ) : null}

            {local === "error" ? (
              <p className="text-xs text-state-danger">{labels.error}</p>
            ) : local === "interest-withdrawn" ? (
              <p className="text-xs text-state-warning" data-testid={`contact-request-interest-withdrawn-${r.id}`}>
                {labels.interestWithdrawn}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
