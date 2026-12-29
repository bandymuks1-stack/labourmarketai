"use client";

import { useEffect, useState, useTransition } from "react";

import {
  translateVacancyAction,
  vacancyTranslationAvailabilityAction,
} from "@/lib/vacancy-store/vacancy-translation-action";
import type {
  TranslationAvailabilityV1,
  TranslateVacancyActionResultV1,
} from "@/lib/vacancy-store/vacancy-translation-contract";

/**
 * "TRANSLATE THIS ADVERTISEMENT" — the reader's explicit act (owner decision
 * 2026-09-22).
 *
 * THE ORIGINAL NEVER LEAVES THE PAGE. This control ADDS a rendering above
 * the publisher's words; it never replaces them, never hides them behind a
 * toggle the reader has to find, and never removes the source-language line.
 * A person who translates and a person who does not are looking at the same
 * advertisement, and the publisher's text stays the fact on screen.
 *
 * EVERY FAILURE IS NAMED IN ORDINARY WORDS. There is no provider today (the
 * egress gate refuses the task without an owner grant), so the common answer
 * is "could not be translated right now" — said plainly, with the ad still
 * fully readable underneath. No spinner that never resolves, no silent
 * no-op, no technical enum on screen.
 *
 * NO BUTTON THAT CAN ONLY FAIL (first real user's feedback, 2026-11-04). The
 * control first asks whether a translation can run at all. When none can it
 * says so in one line instead of offering the button; the button returns by
 * itself once a provider is allowed. Nothing is offered until the answer is in.
 *
 * THE ALLOWANCE IS SHOWN ONLY WHEN IT IS KNOWN AND REAL. While payments are
 * off the server counts honestly but does not enforce, so a remaining figure
 * is rendered only when the server actually returned one. An unknown count
 * renders nothing rather than a comforting number (SEP-7: UNKNOWN ≠ ZERO).
 */
export interface VacancyTranslateLabels {
  readonly translate: string;
  readonly translating: string;
  readonly machineNote: string;
  /** "{count} of {limit} left" — a TEMPLATE string, filled here. Labels
   *  cross the server→client boundary, so they must be serializable: a
   *  function prop made React throw during render and the whole public job
   *  page fell to the error screen for every signed-in reader of a
   *  foreign-language ad (P0, 2026-09-29). */
  readonly remaining: string;
  /** "all {limit} used" — a TEMPLATE string, filled here. */
  readonly exhausted: string;
  readonly unavailable: string;
  readonly signedOut: string;
}

/** Fill `{name}` placeholders in a label template (numbers only). */
export function fillTemplate(template: string, values: Readonly<Record<string, number>>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  );
}

type VacancyTranslateProps = {
  readonly vacancyId: string;
  readonly labels: VacancyTranslateLabels;
  readonly descriptionHeading: string;
};

export function VacancyTranslateControl(props: VacancyTranslateProps) {
  // A reply (or an allowance) for the previous advertisement must never
  // appear beside the next one, even if a request is still in flight.
  return <VacancyTranslation key={props.vacancyId} {...props} />;
}

function VacancyTranslation({ vacancyId, labels, descriptionHeading }: VacancyTranslateProps) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<TranslateVacancyActionResultV1 | null>(null);

  const [availability, setAvailability] = useState<TranslationAvailabilityV1 | null>(null);

  useEffect(() => {
    let live = true;
    vacancyTranslationAvailabilityAction(vacancyId)
      .then((answer) => {
        if (live) setAvailability(answer);
      })
      .catch(() => {
        if (live) setAvailability({ on: false, note: labels.unavailable });
      });
    return () => {
      live = false;
    };
  }, [vacancyId, labels.unavailable]);

  const rendering = result?.kind === "ready" ? result : null;

  function request() {
    startTransition(async () => {
      try {
        setResult(await translateVacancyAction(vacancyId));
      } catch {
        // A lost response says nothing about the remaining allowance.
        // Leave the original readable. Only another explicit click retries.
        setResult({ kind: "unavailable" });
      }
    });
  }

  if (availability === null) return null;
  if (!availability.on) {
    if (availability.note === null) return null;
    return (
      <p role="status" className="mt-2 text-meta text-text-muted" data-testid="vacancy-translate-off">
        {availability.note}
      </p>
    );
  }

  return (
    <section className="mt-6" data-testid="vacancy-translate">
      {rendering === null && (
        <button
          type="button"
          onClick={request}
          disabled={pending}
          data-testid="vacancy-translate-button"
          className="rounded-md border border-border px-3 py-2 text-sm font-medium text-text-primary hover:bg-surface-muted disabled:opacity-60"
        >
          {pending ? labels.translating : labels.translate}
        </button>
      )}

      {/* WHY NOT, in words. Each branch keeps the advertisement readable. */}
      {result && result.kind !== "ready" && (
        <p role="status" className="mt-2 text-meta text-text-muted" data-testid="vacancy-translate-note">
          {result.kind === "signed_out"
            ? labels.signedOut
            : result.kind === "over_allowance" && typeof result.limit === "number"
              ? fillTemplate(labels.exhausted, { limit: result.limit })
              : labels.unavailable}
        </p>
      )}

      {rendering && (
        <div data-testid="vacancy-translate-result">
          {rendering.title && (
            <p
              className="text-lg font-semibold tracking-tight"
              lang={rendering.targetLocale}
              data-testid="vacancy-translate-title"
            >
              {rendering.title}
            </p>
          )}
          {rendering.description && (
            <>
              <h2 className="mt-4 text-base font-medium">{descriptionHeading}</h2>
              <p
                className="mt-2 whitespace-pre-line text-sm leading-relaxed text-text-muted"
                lang={rendering.targetLocale}
                data-testid="vacancy-translate-description"
              >
                {rendering.description}
              </p>
            </>
          )}
          {/* A rendering is always named as a rendering. */}
          <p className="mt-2 text-meta text-text-muted">{labels.machineNote}</p>
        </div>
      )}

      {/* The figure, only when the server actually knew it. */}
      {result &&
        typeof result.remaining === "number" &&
        typeof result.limit === "number" &&
        result.kind !== "over_allowance" && (
          <p className="mt-2 text-meta text-text-muted" data-testid="vacancy-translate-allowance">
            {fillTemplate(labels.remaining, { count: result.remaining, limit: result.limit })}
          </p>
        )}
    </section>
  );
}

/**
 * MOVED to `lib/i18n/language-name.ts` and re-exported here so existing imports
 * keep working. It is a pure helper and three SERVER surfaces call it; defining
 * it in this `"use client"` module made it a client reference, and `next build`
 * failed prerendering `/lt` with "Attempted to call displayLanguageName() from
 * the server". Re-exported rather than removed so this is not a breaking change
 * for anything that still imports it from here.
 */
export { displayLanguageName } from "@/lib/i18n/language-name";
