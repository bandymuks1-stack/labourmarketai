"use client";

import { createContext, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";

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

/** The person is already on another control (the next offer's button). */
const isElsewhere = (line: HTMLElement) => {
  const at = document.activeElement;
  return Boolean(at?.matches("a, button:enabled, input, select, textarea, summary") && !line.closest("li")?.contains(at));
};

/**
 * The one status line of an answer. Always in the page, so a screen reader
 * hears the text arrive, and it takes the focus the pressed button had, never
 * the focus of a control the person has moved on to.
 */
export function OfferAnswerStatus({ said, ok, answer }: { said: string | null; ok: boolean; answer: unknown }) {
  const line = useRef<HTMLParagraphElement>(null);
  const has = said !== null;
  useEffect(() => {
    if (has && line.current && !isElsewhere(line.current)) line.current.focus();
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

/** What a list whose answered offers LEAVE it gives its cards. */
export type KeptOfferAnswers = {
  /** The form a press before React attaches is posted with: the browser loads
   *  the page again without that card, so the list keeps this answer. */
  readonly posted: readonly [TeamOfferAnswerState, (form: FormData) => void];
  /** This offer is being answered: its place in the list stays. */
  readonly answering: (offerId: string) => void;
  /** An answer given elsewhere on the card (its terms box). */
  readonly say: (offerId: string, ok: boolean, text: string) => void;
};
export const KeptOfferAnswersContext = createContext<KeptOfferAnswers | null>(null);

/** An answered offer that left the list; its card stays where it was. */
export type LeftOffer = {
  readonly height: number;
  readonly told: { readonly ok: boolean; readonly text: string } | null;
};
