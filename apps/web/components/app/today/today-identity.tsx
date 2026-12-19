import { Banknote, CalendarCheck, MapPin, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { PersonPortrait } from "@/components/app/identity/person-portrait";
import { Link } from "@/lib/i18n/navigation";
import { personMonogram } from "@/lib/visual/avatar-monogram";
import type { StatedWorkFactId } from "@/lib/today/stated-work-facts";
import { WORK_CARD_EDITOR_HREF } from "@/lib/today/today-model";
import { cn } from "@/lib/utils";

/** One stated fact, already in the reader's language. */
export interface StatedWorkFactLine {
  readonly id: StatedWorkFactId;
  readonly label: string;
  readonly value: string;
  readonly stated: boolean;
}

const ICON: Record<StatedWorkFactId, LucideIcon> = {
  availability: CalendarCheck,
  location: MapPin,
  pay: Banknote,
};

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
 * where, and what I expect. Every line opens the ONE work-card editor. Facts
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
}: {
  readonly eyebrow: string;
  readonly name: string;
  /** Profession · today's state: one line, or one under the other on a phone. */
  readonly line: ReactNode;
  readonly portrait: ReactNode;
  readonly facts: readonly StatedWorkFactLine[];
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
      {facts.length > 0 ? (
        <ul
          data-testid="today-stated-facts"
          className="grid grid-cols-1 divide-y divide-ink-600/60 border-t border-ink-600/60 sm:grid-cols-3 sm:divide-x sm:divide-y-0"
        >
          {facts.map((fact) => {
            const Icon = ICON[fact.id];
            return (
              <li key={fact.id} className="min-w-0">
                <Link
                  href={WORK_CARD_EDITOR_HREF as "/dashboard"}
                  prefetch={false}
                  data-testid={`today-fact-${fact.id}`}
                  data-stated={fact.stated ? "true" : "false"}
                  className="flex h-full min-h-11 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-ink-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-blue sm:items-start sm:px-6 sm:py-4"
                >
                  <Icon aria-hidden strokeWidth={1.75} className="h-4 w-4 shrink-0 text-text-muted sm:mt-0.5" />
                  <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3 sm:flex-col sm:justify-start sm:gap-1">
                    <span className="shrink-0 text-support text-text-muted">{fact.label}</span>
                    <span
                      className={cn(
                        "min-w-0 text-right text-support [overflow-wrap:anywhere] sm:text-left sm:text-body",
                        fact.stated ? "font-semibold text-text-primary" : "text-text-muted",
                      )}
                    >
                      {fact.value}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );
}
