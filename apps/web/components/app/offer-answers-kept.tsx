"use client";

import { createContext, useActionState, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { respondToTeamOfferAction } from "@/lib/company/team-offer-actions";
import type { TeamOfferAnswerState } from "@/lib/market/team-offer-model";

export const UNANSWERED: TeamOfferAnswerState = { status: "idle" };

/** The words of an answer; null while nothing was answered. */
export function useOfferAnswerWords() {
  const t = useTranslations("teamDemandOffer");
  return (state: TeamOfferAnswerState): string | null =>
    state.status === "idle"
      ? null
      : state.status === "ok"
        ? t(`received.outcome.${state.outcome}`)
        : state.status === "terms_unread"
          ? t("received.readTermsFirst", { version: state.version })
          : t(`refusal.${state.status}`);
}

/**
 * The one status line of an answer. Always in the page, so a screen reader
 * hears the text arrive, and it takes the focus the pressed button had.
 */
export function OfferAnswerStatus({ said, ok, answer }: { said: string | null; ok: boolean; answer: unknown }) {
  const line = useRef<HTMLParagraphElement>(null);
  const has = said !== null;
  useEffect(() => {
    if (has) line.current?.focus();
    // Once per answer, never for a re-render of the same one.
  }, [has, answer]);
  return (
    <p
      ref={line}
      role="status"
      tabIndex={-1}
      className={has ? `text-xs ${ok ? "text-state-success" : "text-state-danger"}` : "sr-only"}
      data-testid="team-offer-answer-status"
    >
      {said}
    </p>
  );
}

export type KeptOfferAnswers = {
  /** The one answer form state every offer in the list posts to. */
  readonly form: readonly [TeamOfferAnswerState, (form: FormData) => void, boolean];
  /** An answer given elsewhere on the card (its terms box). */
  readonly say: (offerId: string, text: string) => void;
};
export const KeptOfferAnswersContext = createContext<KeptOfferAnswers | null>(null);

/**
 * Around a list an answered offer LEAVES (the ones waiting for an answer): its
 * card goes in the very response that answers it, so the outcome is kept and
 * said here. While the card is still in the list, the card says it.
 */
export function OfferAnswersKept({ names, children }: { names: Readonly<Record<string, string>>; children: ReactNode }) {
  const words = useOfferAnswerWords();
  const form = useActionState(respondToTeamOfferAction, UNANSWERED);
  const [state] = form;
  const [told, setTold] = useState<{ offerId: string; text: string } | null>(null);
  // The names as first shown: the answered offer's own is gone by now.
  const [firstNames] = useState(names);
  useEffect(() => setTold(null), [state]);
  const kept = useMemo<KeptOfferAnswers>(
    () => ({ form, say: (offerId, text) => setTold({ offerId, text }) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the tuple is new on every render, its parts are not
    [form[0], form[1], form[2]],
  );

  const answered = told ?? (state.offerId ? { offerId: state.offerId, text: words(state) } : null);
  const gone = answered && !(answered.offerId in names) ? answered : null;
  const name = gone ? firstNames[gone.offerId] : null;
  return (
    <KeptOfferAnswersContext.Provider value={kept}>
      <OfferAnswerStatus
        said={gone?.text ? (name ? `${name}: ${gone.text}` : gone.text) : null}
        ok={told !== null || state.status === "ok"}
        answer={told ?? state}
      />
      {children}
    </KeptOfferAnswersContext.Provider>
  );
}
