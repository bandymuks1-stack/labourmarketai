import type { ReactNode } from "react";

import { PersonPortrait } from "@/components/app/identity/person-portrait";
import { StatedFacts, type StatedWorkFactLine } from "@/components/app/today/stated-facts";
import type { WorkCardFieldLabels } from "@/lib/worker/work-card-labels";
import type { WorkCardValues } from "@/lib/worker/work-card";
import { personMonogram } from "@/lib/visual/avatar-monogram";

/** The portrait at the home's size — the SAME frame the Living CV uses. The
 *  monogram is also the pending state, so the photo arrives inside a box that
 *  is already there. */
export function TodayPortrait({ name, url = null }: { readonly name: string | null; readonly url?: string | null }) {
  return (
    <PersonPortrait
      name={name ?? ""}
      avatarUrl={url}
      initials={personMonogram(name)}
      width="clamp(64px, 18vw, 96px)"
      testids={{ photo: "today-portrait-photo", monogram: "today-portrait-monogram" }}
    />
  );
}

/**
 * THE PERSON AT THE TOP OF THEIR OWN SPACE: who I am, then when I can work,
 * where, and what I expect. Every line opens its own fields in place. Facts
 * come from the row the home already holds, so the card's height is settled
 * at the first paint. A fact that was not stated says so quietly; the one gold
 * action stays the next step below.
 */
export function TodayIdentity({
  eyebrow,
  name,
  line,
  portrait,
  facts,
  values,
  labels,
}: {
  readonly eyebrow: string;
  readonly name: string;
  /** Profession · today's state: one line, or one under the other on a phone. */
  readonly line: ReactNode;
  readonly portrait: ReactNode;
  readonly facts: readonly StatedWorkFactLine[];
  /** The stored card and its fields' words: every fact is edited in place. */
  readonly values: WorkCardValues;
  readonly labels: WorkCardFieldLabels;
}) {
  return (
    <>
      <div className="flex items-center gap-4 p-4 sm:gap-5 sm:p-6">
        {portrait}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-support font-medium text-text-muted">{eyebrow}</p>
          <h2 className="font-display text-title font-bold tracking-tightest text-text-primary [overflow-wrap:anywhere] sm:text-title-lg">
            {name}
          </h2>
          <p className="flex flex-col gap-0.5 text-support text-text-secondary sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2">{line}</p>
        </div>
      </div>
      {facts.length > 0 ? <StatedFacts facts={facts} values={values} labels={labels} /> : null}
    </>
  );
}
