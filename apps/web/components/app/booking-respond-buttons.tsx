"use client";

import { useState, useTransition } from "react";
import { ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Link } from "@/lib/i18n/navigation";
import { bookingClashCalendarHref } from "@/lib/booking/clash-calendar-href";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { listMyBookings, respondBookingAction } from "@/lib/booking/booking-actions";
import { settledAfterFailedDecline, type SettledBookingStatus } from "@/lib/booking/decline-failure";
import { offerTermsSeen } from "@/lib/booking/offer-terms";
import { DECLINE_REASON_KINDS, REASON_NOTE_MAX } from "@/lib/booking/booking-state";
import { trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";

/**
 * Worker accept/decline for a proposed booking (Stage 6). The worker is the
 * ONLY actor who can accept — the company can never self-accept. An overlapping
 * accepted booking is blocked server-side and surfaced here honestly.
 *
 * Reason capture (P2-PR6): declining opens an OPTIONAL reason step — a closed
 * select (lifecycle-v2 vocabulary) plus a bounded note. Choosing nothing keeps
 * today's one-tap decline (v1 path, zero regression). When a reason IS chosen
 * but the v2 function is not installed yet, the decline still lands via v1 and
 * the UI says honestly that the reason was not saved (`reasonStored: false`).
 */
export function BookingRespondButtons({
  locale,
  bookingId,
  startDate,
  endDate,
  labels,
}: {
  locale: string;
  bookingId: string;
  /** The offered booking's start date: "View in calendar" opens that day. */
  startDate?: string | null;
  /** The offered booking's end date. With `startDate`, the terms this row
   *  shows: an answer is refused if the offer was rescheduled meanwhile. */
  endDate?: string | null;
  labels: {
    accept: string;
    decline: string;
    accepted: string;
    declined: string;
    conflict: string;
    error: string;
    unavailable: string;
  };
}) {
  const t = useTranslations("bookings");
  // C1 (#1097): the SAME canonical disclosure string the conversation accept
  // surface shows — one source, all 11 locales, no second wording to drift.
  const tBooking = useTranslations("conversation.booking");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [reasonKind, setReasonKind] = useState("");
  const [reasonNote, setReasonNote] = useState("");
  const [state, setState] = useState<
    | { kind: "idle" }
    | {
        kind: "done";
        status: "accepted" | "declined";
        reasonStored?: boolean;
        /** RED #5 — how many already-accepted bookings this accept knowingly
         *  overlapped. Undefined on an ordinary accept. */
        acknowledgedClashes?: number;
      }
    /** `clashFrom` — the first clashing day, when the server could read it.
     *  `failed` — a later decline from here did not land: the clash and its
     *  choices stay, with the failure said beside them. */
    | { kind: "conflict"; clashFrom?: string; clashBookingId?: string; failed?: "error" | "unavailable" }
    /** A decline failed because the offer is no longer waiting for an
     *  answer (withdrawn, lapsed, answered elsewhere): its current state,
     *  read again, replaces the clash and its buttons. */
    | { kind: "settled"; status: SettledBookingStatus }
    /** The person acknowledged the clash and the database still could not
     *  record the overlapping accept. Terminal for accepting: the
     *  acknowledgement button is NOT shown again, so it cannot loop. */
    | { kind: "overlap-not-recordable"; failed?: "error" | "unavailable" }
    | { kind: "need-closed"; failed?: "error" | "unavailable" }
    /** 3.35 review — the employer rescheduled the offer after this row was
     *  shown: nothing was answered; the row (refreshed) is reviewed again. */
    | { kind: "terms-changed" }
    | { kind: "unavailable" }
    | { kind: "error" }
  >({ kind: "idle" });

  function respond(
    decision: "accepted" | "declined",
    /** RED #5 — set ONLY by the explicit second action below, never by the
     *  ordinary accept. */
    acknowledgeClash = false,
  ) {
    // A decline from the clash (or from the other accept-ending answers) that
    // fails keeps that state: falling back to the plain row would bring the
    // ordinary accept back, which can only clash again.
    const prior =
      state.kind === "conflict" || state.kind === "overlap-not-recordable" || state.kind === "need-closed"
        ? state
        : null;
    const failWith = (failed: "error" | "unavailable") => {
      if (prior) setState({ ...prior, failed });
      else setState({ kind: failed });
    };
    /** A failed DECLINE re-reads the offer: if the employer withdrew it (or it
     *  lapsed, or was answered elsewhere) meanwhile, its current state is
     *  shown instead of the clash, whose buttons could only fail again. */
    const failDecline = async (failed: "error" | "unavailable") => {
      if (decision !== "declined") return failWith(failed);
      router.refresh();
      let settled: SettledBookingStatus | null = null;
      try {
        settled = settledAfterFailedDecline(await listMyBookings(bookingId), bookingId);
      } catch {
        settled = null;
      }
      if (settled) {
        setDeclineOpen(false);
        setState({ kind: "settled", status: settled });
      } else failWith(failed);
    };
    startTransition(async () => {
      const res = await respondBookingAction({
        locale,
        bookingId,
        decision,
        reasonKind: decision === "declined" ? reasonKind : null,
        reasonNote: decision === "declined" ? reasonNote : null,
        acknowledgeClash,
        // 3.35 review — the dates this row showed; only when the page gave
        // both, so an unknown date is never mistaken for a changed one.
        ...(startDate !== undefined && endDate !== undefined
          ? { termsSeen: offerTermsSeen(startDate, endDate) }
          : {}),
      });
      if (res.kind === "terms-changed") {
        // A stale row (a clash above all) never answers terms the person did
        // not see: the clash and its choices go, the row shows the new dates.
        setAcceptOpen(false);
        setDeclineOpen(false);
        setState({ kind: "terms-changed" });
        router.refresh();
      } else if (res.kind === "ok") {
        // Funnel: the worker acted on an offer. Fire-and-forget, bounded
        // scalars only (no booking id, no counterparty) — Worker Launch
        // Readiness v1. Does not alter the accept/decline flow (#857).
        trackFunnel(
          decision === "accepted"
            ? FUNNEL_EVENTS.bookingAccepted
            : FUNNEL_EVENTS.bookingDeclined,
          { surface: "booking", success: true },
        );
        setState({
          kind: "done",
          status: decision,
          reasonStored: res.reasonStored,
          acknowledgedClashes: res.acknowledgedClashes,
        });
        router.refresh();
      } else if (res.kind === "conflict") {
        // The dates really are taken by an already-accepted booking, and the
        // plain accept CTA stays gone — retrying it can only fail the same
        // way. What CHANGED with RED #5 is that this is no longer the end of
        // the road: the person may say they know, and accept anyway. That is
        // a separate, explicit action rendered below, never an auto-retry.
        // The accept confirmation that led here is done: a later failed
        // decline must not bring it back beside the decline form.
        setAcceptOpen(false);
        setState({ kind: "conflict", clashFrom: res.clashFrom, clashBookingId: res.clashBookingId });
        router.refresh();
      } else if (res.kind === "overlap-not-recordable") {
        // The acknowledgement was given and still could not be recorded
        // (production 2026-10-25). NOT the conflict state again — that
        // re-offered the same button, which then did visibly nothing. What is
        // left is to decline, or to leave the offer open for the company to
        // change its dates; the booking itself is still `proposed`.
        setDeclineOpen(false);
        setState({ kind: "overlap-not-recordable" });
      } else if (res.kind === "need-closed") {
        // The employer closed the need before the answer arrived; the database
        // refused the accept. Say so, keep decline, and offer no accept again:
        // it can only be refused the same way.
        setAcceptOpen(false);
        setState({ kind: "need-closed" });
        router.refresh();
      } else if (res.kind === "needs-migration") {
        await failDecline("unavailable");
      } else {
        await failDecline("error");
      }
    });
  }

  /** The ONE decline step — the reason select, the note, the confirm — shared
   *  by the ordinary row and the overlap answer, so there is no second
   *  decline wording or path. */
  function declineForm() {
    return (
      <div
        className="flex w-full flex-col gap-2 rounded-md border border-ink-500 bg-ink-800/60 p-2.5"
        data-testid="booking-decline-form"
      >
        <label className="flex flex-col gap-1 text-meta text-text-muted">
          {t("reason.optionalTitle")}
          <Select
            value={reasonKind}
            onChange={(e) => setReasonKind(e.target.value)}
            data-testid="booking-decline-reason"
            className="max-sm:text-base"
          >
            <option value="">{t("reason.none")}</option>
            {DECLINE_REASON_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`reason.decline.${kind}`)}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-meta text-text-muted">
          {t("reason.noteLabel")}
          <Input
            type="text"
            maxLength={REASON_NOTE_MAX}
            value={reasonNote}
            onChange={(e) => setReasonNote(e.target.value)}
            className="max-sm:text-base"
          />
        </label>
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
          <Button
            type="button"
            disabled={pending}
            onClick={() => respond("declined")}
            data-testid="booking-decline-confirm"
            variant="secondary"
            size="sm"
            className="min-h-11 w-full sm:w-auto"
          >
            {t("reason.confirmDecline")}
          </Button>
          <Button
            type="button"
            onClick={() => setDeclineOpen(false)}
            variant="ghost"
            size="sm"
            className="min-h-11"
          >
            {t("reason.cancel")}
          </Button>
        </div>
      </div>
    );
  }

  /** What a failed decline from an accept-ending state says, beside it. */
  function failedNotice(failed: "error" | "unavailable" | undefined) {
    if (!failed) return null;
    return failed === "unavailable" ? (
      <span className="text-meta text-text-muted" data-testid="booking-decline-failed">
        {labels.unavailable}
      </span>
    ) : (
      <span className="text-meta text-state-danger" role="alert" data-testid="booking-decline-failed">
        {labels.error}
      </span>
    );
  }

  if (state.kind === "settled") {
    return (
      <span className="text-meta font-medium text-text-muted" role="status" data-testid="booking-current-status">
        {t(`status.${state.status}`)}
      </span>
    );
  }

  if (state.kind === "done") {
    return (
      <div className="flex flex-col gap-1">
        <span
          className={`text-meta font-medium ${state.status === "accepted" ? "text-state-success" : "text-text-muted"}`}
          data-testid="booking-responded"
        >
          {state.status === "accepted" ? labels.accepted : labels.declined}
        </span>
        {state.acknowledgedClashes ? (
          // Says what was overridden, and says plainly that it was not fixed.
          // Silence here would be the same defect as erasing the clash.
          <span
            className="text-meta text-state-amber"
            data-testid="booking-clash-acknowledged"
          >
            {t("clash.acknowledged", { count: state.acknowledgedClashes })}
          </span>
        ) : null}
        {state.reasonStored === false ? (
          // Honest partial: the ANSWER landed, the reason could not be
          // stored yet (v2 not installed) — one calm sentence, no jargon.
          <span className="text-meta text-text-muted" data-testid="booking-reason-not-stored">
            {t("reason.notStored")}
          </span>
        ) : null}
      </div>
    );
  }

  if (state.kind === "overlap-not-recordable") {
    // The person said "I know it overlaps" and the database still could not
    // record it. One calm sentence says so and names what is left. There is
    // deliberately NO accept and NO accept-anyway control here: repeating
    // either can only fail the same way, which is what made the button loop.
    return (
      <div className="flex flex-col gap-1.5" data-testid="booking-overlap-not-recordable-decision">
        <span
          className="text-meta text-state-warning"
          role="status"
          data-testid="booking-overlap-not-recordable"
        >
          {t("clash.notRecordable")}
        </span>
        {failedNotice(state.failed)}
        {declineOpen ? (
          declineForm()
        ) : (
          <Button
            type="button"
            disabled={pending}
            onClick={() => setDeclineOpen(true)}
            data-testid="booking-overlap-decline-open"
            variant="secondary"
            size="sm"
            className="min-h-11 w-full sm:w-auto"
          >
            {labels.decline}
          </Button>
        )}
      </div>
    );
  }

  if (state.kind === "need-closed") {
    return (
      <div className="flex flex-col gap-1.5" data-testid="booking-need-closed-decision">
        <span className="text-meta text-state-warning" role="status" data-testid="booking-need-closed">
          {t("actions.needClosed")}
        </span>
        {failedNotice(state.failed)}
        {declineOpen ? (
          declineForm()
        ) : (
          <Button
            type="button"
            disabled={pending}
            onClick={() => setDeclineOpen(true)}
            data-testid="booking-need-closed-decline-open"
            variant="secondary"
            size="sm"
            className="min-h-11 w-full sm:w-auto"
          >
            {labels.decline}
          </Button>
        )}
      </div>
    );
  }

  if (state.kind === "conflict") {
    // The plain accept CTA stays gone — the slot really is taken. What is
    // offered instead is ONE deliberate second action, with the consequence
    // stated before it is taken: the overlap is not removed, it is recorded
    // that the person chose it. No auto-retry, no default, no pre-selection.
    return (
      <div className="flex flex-col gap-1.5" data-testid="booking-conflict-decision">
        <span
          className="text-meta text-state-warning"
          role="status"
          data-testid="booking-conflict"
        >
          {labels.conflict}
        </span>
        <span className="text-meta text-text-muted">{t("clash.stillStands")}</span>
        <Button
          type="button"
          disabled={pending}
          onClick={() => respond("accepted", true)}
          variant="secondary"
          size="sm"
          className="min-h-11 w-full sm:w-auto"
          data-testid="booking-accept-anyway"
        >
          {t("clash.acceptAnyway")}
        </Button>
        {/* 3.35 — the alternatives beside the override: the calendar where the
            clashing booking lives, and the ordinary decline step. Neither is
            chosen for the person. The calendar opens in a NEW TAB, so this
            clash and its choices stay on screen here. */}
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
          <Link
            href={bookingClashCalendarHref(startDate ?? null, state.clashFrom, state.clashBookingId)}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="booking-conflict-calendar"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-ink-500 px-3 text-xs font-medium text-text-secondary hover:bg-ink-700"
          >
            {t("actions.planning")}
            <ExternalLink aria-hidden className="h-3.5 w-3.5" />
            <span className="sr-only">{t("clash.opensInNewTab")}</span>
          </Link>
          {declineOpen ? null : (
            <Button
              type="button"
              disabled={pending}
              onClick={() => setDeclineOpen(true)}
              data-testid="booking-conflict-decline-open"
              variant="ghost"
              size="sm"
              className="min-h-11 w-full sm:w-auto"
            >
              {labels.decline}
            </Button>
          )}
        </div>
        {declineOpen ? declineForm() : null}
        {failedNotice(state.failed)}
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-1.5 sm:w-auto">
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
        {/* min-h-11 = 44px touch targets (audit PR8); w-full on phones so the
            decision buttons are unmissable one-thumb targets (P2-PR6). Accept
            is the visually PRIMARY action of an incoming proposed row.

            C1 (#1097): accept is no longer a one-tap write. It opens a confirm
            step that states the disclosure — accepting lets THIS company see
            the profile card while the engagement is active — BEFORE the
            predicate widens. The conversation surface has said this since
            #1097; a second accept door that stayed silent was the gap. */}
        <Button
          type="button"
          disabled={pending}
          onClick={() => {
            setAcceptOpen((v) => !v);
            setDeclineOpen(false);
          }}
          data-testid="booking-accept-open"
          variant="primary"
          size="sm"
          className="min-h-11 w-full sm:w-auto"
        >
          {labels.accept}
        </Button>
        <Button
          type="button"
          disabled={pending}
          onClick={() => {
            setDeclineOpen((v) => !v);
            setAcceptOpen(false);
          }}
          data-testid="booking-decline-open"
          variant="secondary"
          size="sm"
          className="min-h-11 w-full sm:w-auto"
        >
          {labels.decline}
        </Button>
      </div>
      {acceptOpen ? (
        <div
          className="flex w-full flex-col gap-2 rounded-md border border-state-success/30 bg-ink-800/60 p-2.5"
          data-testid="booking-accept-form"
        >
          <p
            className="text-meta leading-relaxed text-text-secondary"
            data-testid="booking-accept-disclosure"
          >
            {tBooking("confirmAcceptDisclosure")}
          </p>
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              type="button"
              disabled={pending}
              onClick={() => respond("accepted")}
              data-testid="booking-accept-confirm"
              variant="primary"
              size="sm"
              className="min-h-11 w-full sm:w-auto"
            >
              {labels.accept}
            </Button>
            <Button
              type="button"
              onClick={() => setAcceptOpen(false)}
              variant="ghost"
              size="sm"
              className="min-h-11"
            >
              {t("reason.cancel")}
            </Button>
          </div>
        </div>
      ) : null}
      {declineOpen ? declineForm() : null}
      {state.kind === "terms-changed" ? (
        <span className="text-meta text-state-warning" role="status" data-testid="booking-terms-changed">
          {tBooking("errorStale")}
        </span>
      ) : state.kind === "unavailable" ? (
        <span className="text-meta text-text-muted">{labels.unavailable}</span>
      ) : state.kind === "error" ? (
        <span className="text-meta text-state-danger">{labels.error}</span>
      ) : null}
    </div>
  );
}
