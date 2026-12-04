"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/i18n/navigation";
import { prepareConfirmationAction, dispatchWorkerAction } from "@/lib/conversation/dispatch";
import { trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { ChatAction, ChatActionRow } from "@/components/app/conversation/chat/chat-action";
import { bookingClashCalendarHref } from "@/lib/booking/clash-calendar-href";
import { forgetClashInUrl, readClashFromUrl, rememberClashInUrl } from "@/lib/booking/clash-memory";

/** A worker's incoming booking offer, executed inline in the conversation.
 *  Declared beside the component that consumes it (it previously lived in the
 *  now-deleted `conversation-shell`, an orphaned second conversation surface). */
export type BookingOffer = {
  bookingId: string;
  title: string; // roleText (may be empty → generic offer label used)
  subtitle: string | null; // period line
  /** WHO proposes — "Siūlo: <organization>" (owner decision 2026-09-28). */
  proposerLine?: string | null;
  /** Set when the company changed an accepted booking: what was agreed before. */
  changedLine?: string | null;
  /** The offered start date: "View in calendar" on a clash opens that day. */
  startDate?: string | null;
};

export type BookingActionLabels = {
  offerFrom: string; // "Offer from {name}"
  period: string; // "{start} — {end}"
  accept: string;
  decline: string;
  confirmAcceptTitle: string;
  confirmAcceptBody: string;
  /**
   * GDPR Art. 5(1)(a) transparency — states the identity disclosure the accept
   * itself causes, BEFORE the worker accepts. Condition C1 of
   * docs/human-gates/can-view-worker-booking-engagement-gate.md; the
   * `can_view_worker` booking-engagement branch may not be applied without it.
   */
  confirmAcceptDisclosure: string;
  confirmDeclineTitle: string;
  confirmCta: string;
  cancelCta: string;
  working: string;
  acceptedResult: string;
  declinedResult: string;
  errorGeneric: string;
  errorStale: string;
  errorConflict: string;
};

type Phase =
  | { kind: "idle" }
  | {
      kind: "confirm";
      decision: "accepted" | "declined";
      token: string;
      /** RED #5 — this confirmation is for an ACKNOWLEDGED overlap. The token
       *  was minted for exactly this input, so it cannot be reused for the
       *  plain accept, nor the plain accept's token for this. */
      acknowledgeClash: boolean;
    }
  | {
      kind: "done";
      status: "accepted" | "declined";
      /** How many already-accepted bookings this knowingly overlapped. */
      acknowledgedClashes?: number | null;
    }
  /** A REAL date clash. Terminal for the PLAIN accept; the person may still
   *  take one separate, explicit decision below (RED #5). */
  | { kind: "conflict"; error?: string }
  /** The person ACKNOWLEDGED the clash and the database still could not
   *  record the overlapping accept (production 2026-10-25). Terminal for
   *  accepting: no accept and no accept-anyway control is offered again, so
   *  the acknowledgement cannot loop. Declining stays possible. */
  | { kind: "overlap-not-recordable"; error?: string }
  | { kind: "error"; message: string };

/**
 * Conversation-first booking accept/decline (Phase B). A STRONG-tier action:
 * the worker sees an offer summary, then a strong confirmation card, then the
 * action runs ONLY through the server dispatcher with a fresh one-time
 * confirmation token. The result card shows the REAL server outcome — never a
 * fabricated success (§7). Accept creates the engagement/assignment (#857).
 */
export function WorkerBookingAction({
  bookingId,
  locale,
  title,
  subtitle,
  proposerLine = null,
  changedLine = null,
  startDate = null,
  labels,
}: {
  bookingId: string;
  locale: string;
  title: string; // offer heading (company/role)
  subtitle: string | null; // period line
  proposerLine?: string | null;
  changedLine?: string | null;
  startDate?: string | null;
  labels: BookingActionLabels;
}) {
  const router = useRouter();
  // RED #5 — the SAME `bookings.clash.*` catalogue the bookings list uses,
  // already shipped in all 11 locales: one wording, two surfaces, nothing to
  // drift. Resolved HERE rather than threaded through `labels` because the
  // acknowledged line interpolates a COUNT the server cannot know — a label
  // baked at render time would have had to guess it, and guessing "1" would
  // misreport a two-booking overlap.
  const tClash = useTranslations("bookings.clash");
  const tBookingActions = useTranslations("bookings.actions");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // Once the acknowledged accept was refused, cancelling the decline step
  // returns HERE, not to the plain offer — whose accept would only walk the
  // person back through the same conflict and the same refusal.
  const [overlapRefused, setOverlapRefused] = useState(false);
  // Once the plain accept came back as a clash, cancelling a later step
  // returns to the clash and its alternatives, not to the plain offer.
  const [clashSeen, setClashSeen] = useState(false);
  // 3.35 — the first clashing day the server reported: "View in calendar"
  // opens that day rather than the offer's start day.
  const [clashFrom, setClashFrom] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // 3.35 — a clash survives "View in calendar" and a reload: it is kept in
  // this page's URL (`lib/booking/clash-memory.ts`) and restored here, so the
  // clash and its choices come back instead of the plain accept.
  useEffect(() => {
    const kept = readClashFromUrl(bookingId);
    if (!kept) return;
    setClashSeen(true);
    setClashFrom(kept.clashFrom);
    setPhase((p) => (p.kind === "idle" ? { kind: "conflict" } : p));
  }, [bookingId]);

  /** Where a cancelled step or a failure returns: once the clash was seen, the
   *  clash and its choices — never the plain offer, whose accept can only
   *  clash again. A failure is said beside them. */
  function settle(error?: string) {
    if (overlapRefused) setPhase({ kind: "overlap-not-recordable", ...(error ? { error } : {}) });
    else if (clashSeen) setPhase({ kind: "conflict", ...(error ? { error } : {}) });
    else if (error) setPhase({ kind: "error", message: error });
    else setPhase({ kind: "idle" });
  }

  function beginConfirm(
    decision: "accepted" | "declined",
    /** RED #5 — set ONLY by the explicit control in the conflict branch. */
    acknowledgeClash = false,
  ) {
    settle();
    start(async () => {
      const prep = await prepareConfirmationAction("worker.respond-booking", {
        bookingId,
        decision,
        ...(acknowledgeClash ? { acknowledgeClash: true } : {}),
      });
      if (!prep.ok) {
        settle(labels.errorGeneric);
        return;
      }
      setPhase({ kind: "confirm", decision, token: prep.token, acknowledgeClash });
    });
  }

  function confirm() {
    if (phase.kind !== "confirm") return;
    const { decision, token, acknowledgeClash } = phase;
    start(async () => {
      const res = await dispatchWorkerAction(
        "worker.respond-booking",
        // EXACTLY the input the token was minted for — `canonicalInputHash`
        // binds them, so any drift here is a stale-confirmation refusal.
        { bookingId, decision, ...(acknowledgeClash ? { acknowledgeClash: true } : {}) },
        { locale, confirmationToken: token },
      );
      if (res.ok) {
        trackFunnel(
          decision === "accepted" ? FUNNEL_EVENTS.bookingAccepted : FUNNEL_EVENTS.bookingDeclined,
          { surface: "conversation", role_context: "worker", success: true },
        );
        const data = res.data as { acknowledgedClashes?: number | null } | undefined;
        forgetClashInUrl(bookingId);
        setPhase({
          kind: "done",
          status: decision,
          acknowledgedClashes: data?.acknowledgedClashes ?? null,
        });
        router.refresh();
      } else if (res.code === "conflict") {
        // The dates really are taken by an already-accepted booking, so the
        // plain accept/decline CTAs stop being shown — retrying them can only
        // fail identically. RED #5 adds ONE separate, explicit decision below;
        // it is never taken automatically and needs its own confirmation.
        setClashSeen(true);
        setPhase({ kind: "conflict" });
        router.refresh();
        setClashFrom(res.clashFrom ?? null);
        rememberClashInUrl(bookingId, res.clashFrom ?? null);
      } else if (res.code === "overlap_not_recordable") {
        // Its own answer, never the conflict again: that re-offered the same
        // button, which then visibly did nothing.
        forgetClashInUrl(bookingId);
        setOverlapRefused(true);
        setPhase({ kind: "overlap-not-recordable" });
      } else {
        const message =
          res.code === "stale_confirmation"
            ? labels.errorStale
            : labels.errorGeneric;
        settle(message);
      }
    });
  }

  if (phase.kind === "overlap-not-recordable") {
    return (
      <div
        className="flex flex-col gap-2 rounded-card border border-state-warning/40 bg-state-warning/5 px-4 py-3"
        data-testid="conversation-booking-overlap-not-recordable-decision"
      >
        <span
          className="text-support font-semibold text-state-warning"
          role="status"
          data-testid="conversation-booking-overlap-not-recordable"
        >
          {tClash("notRecordable")}
        </span>
        {phase.error ? (
          <p role="alert" className="text-support text-state-danger" data-testid="conversation-booking-error">
            {phase.error}
          </p>
        ) : null}
        {/* Deliberately no accept and no second acknowledgement here: either
            could only fail the same way. Declining goes through its own
            confirmation. */}
        <ChatActionRow>
          <ChatAction
            tone="danger"
            disabled={pending}
            testId="conversation-booking-overlap-decline"
            onClick={() => beginConfirm("declined")}
          >
            {labels.decline}
          </ChatAction>
        </ChatActionRow>
      </div>
    );
  }

  if (phase.kind === "conflict") {
    return (
      <div
        className="flex flex-col gap-2 rounded-card border border-state-warning/40 bg-state-warning/5 px-4 py-3"
        data-testid="conversation-booking-conflict-decision"
      >
        <span
          className="text-support font-semibold text-state-warning"
          role="status"
          data-testid="conversation-booking-conflict"
        >
          {labels.errorConflict}
        </span>
        {/* The consequence is stated BEFORE the control that acts on it. */}
        <span className="text-meta text-text-muted">{tClash("stillStands")}</span>
        {/* The canonical conversation control, not a hand-rolled button: it
            carries the surface's type ladder, its 44px touch target and its
            tone set. `secondary` deliberately — overriding a clash is not the
            card's primary action, and a `ux-2-0-foundation` guard counts how
            many primaries a card renders. */}
        <ChatActionRow>
          <ChatAction
            tone="secondary"
            disabled={pending}
            testId="conversation-booking-accept-anyway"
            onClick={() => beginConfirm("accepted", true)}
          >
            {tClash("acceptAnyway")}
          </ChatAction>
          {/* 3.35 — the alternatives beside the override: see the booking it
              clashes with in the calendar, or decline (its own confirmation).
              Neither is chosen for the person. */}
          <ChatAction
            tone="secondary"
            disabled={pending}
            testId="conversation-booking-conflict-calendar"
            onClick={() => router.push(bookingClashCalendarHref(startDate, clashFrom))}
          >
            {tBookingActions("planning")}
          </ChatAction>
          <ChatAction
            tone="danger"
            disabled={pending}
            testId="conversation-booking-conflict-decline"
            onClick={() => beginConfirm("declined")}
          >
            {labels.decline}
          </ChatAction>
        </ChatActionRow>
        {phase.error ? (
          <p role="alert" className="text-support text-state-danger" data-testid="conversation-booking-error">
            {phase.error}
          </p>
        ) : null}
      </div>
    );
  }

  if (phase.kind === "done") {
    return (
      <div
        className="flex flex-col gap-1 rounded-card border border-state-success/40 bg-state-success/5 px-4 py-3"
        data-testid="conversation-booking-done"
      >
        <span className="text-support font-semibold text-state-success">
          {phase.status === "accepted" ? labels.acceptedResult : labels.declinedResult}
        </span>
        {phase.acknowledgedClashes ? (
          // Says what was overridden, and says plainly it was not fixed.
          <span
            className="text-meta text-state-amber"
            data-testid="conversation-booking-clash-acknowledged"
          >
            {tClash("acknowledged", { count: phase.acknowledgedClashes })}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-card border border-ink-600 bg-surface-1/40 px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <span className="font-display text-card-title font-semibold text-text-primary">{title}</span>
        {subtitle && (
          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
            {subtitle}
          </span>
        )}
        {proposerLine ? (
          <span className="text-meta text-text-secondary" data-testid="conversation-booking-proposer">
            {proposerLine}
          </span>
        ) : null}
        {changedLine ? (
          <span className="text-meta text-state-warning" data-testid="conversation-booking-terms-changed">
            {changedLine}
          </span>
        ) : null}
      </div>

      {phase.kind === "confirm" ? (
        <div
          className="flex flex-col gap-3 rounded-control border border-state-warning/40 bg-state-warning/5 p-3"
          data-testid="conversation-booking-confirm"
        >
          <p className="font-display text-card-title font-semibold text-text-primary">
            {phase.decision === "accepted"
              ? labels.confirmAcceptTitle
              : labels.confirmDeclineTitle}
          </p>
          {phase.decision === "accepted" && (
            <>
              <p className="text-support leading-relaxed text-text-secondary">
                {labels.confirmAcceptBody}
              </p>
              <p
                className="text-support leading-relaxed text-text-secondary"
                data-testid="conversation-booking-accept-disclosure"
              >
                {labels.confirmAcceptDisclosure}
              </p>
            </>
          )}
          <ChatActionRow>
            <ChatAction
              tone="primary"
              loading={pending}
              testId="conversation-booking-confirm-cta"
              onClick={confirm}
            >
              {pending ? labels.working : labels.confirmCta}
            </ChatAction>
            <ChatAction
              tone="secondary"
              disabled={pending}
              onClick={() => settle()}
            >
              {labels.cancelCta}
            </ChatAction>
          </ChatActionRow>
        </div>
      ) : (
        <ChatActionRow>
          {/* Accepting is the recommended path; declining is the destructive
              branch and carries the semantic danger tone — visible, but never
              dressed up as the recommendation. */}
          <ChatAction
            tone="primary"
            disabled={pending}
            testId="conversation-booking-accept"
            onClick={() => beginConfirm("accepted")}
          >
            {labels.accept}
          </ChatAction>
          <ChatAction
            tone="danger"
            disabled={pending}
            testId="conversation-booking-decline"
            onClick={() => beginConfirm("declined")}
          >
            {labels.decline}
          </ChatAction>
        </ChatActionRow>
      )}

      {phase.kind === "error" && (
        <p role="alert" className="text-support text-state-danger" data-testid="conversation-booking-error">
          {phase.message}
        </p>
      )}
    </div>
  );
}
