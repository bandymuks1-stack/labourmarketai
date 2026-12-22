"use client";

import { Banknote, CalendarCheck, MapPin, type LucideIcon } from "lucide-react";
import { Fragment, useCallback, useId, useRef, useState } from "react";

import { EmployerVisibilityAsk } from "@/components/app/employer-visibility-ask";
import { WorkCardFactForm } from "@/components/app/work-card-editor";
import type { WorkCardFieldLabels } from "@/lib/worker/work-card-labels";
import type { WorkCardValues } from "@/lib/worker/work-card";
import type { StatedWorkFactId } from "@/lib/today/stated-work-facts";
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

/**
 * WHEN I CAN START · WHERE I CAN WORK · WHAT I EXPECT, each changed where it
 * is read (owner order 2026-12-22): a press opens that fact's own fields in
 * place, a save closes them on the new value. The fields, the action and the
 * stored row are the work card's own.
 */
export function StatedFacts({
  facts,
  values,
  labels,
}: {
  readonly facts: readonly StatedWorkFactLine[];
  readonly values: WorkCardValues;
  readonly labels: WorkCardFieldLabels;
}) {
  const [open, setOpen] = useState<StatedWorkFactId | null>(null);
  const [saved, setSaved] = useState(false);
  const buttons = useRef<
    Partial<Record<StatedWorkFactId, HTMLButtonElement | null>>
  >({});
  const panelId = useId();

  const close = useCallback(() => {
    if (open) buttons.current[open]?.focus();
    setOpen(null);
  }, [open]);
  const onSaved = useCallback(() => {
    setSaved(true);
    close();
  }, [close]);

  return (
    <>
    <ul
      data-testid="today-stated-facts"
      className="grid grid-cols-1 gap-px border-t border-ink-600/60 bg-ink-600/60 sm:grid-cols-3"
    >
      {facts.map((fact) => {
        const Icon = ICON[fact.id];
        const isOpen = open === fact.id;
        return (
          <Fragment key={fact.id}>
            <li className="min-w-0 bg-ink-800">
              <button
                type="button"
                ref={(el) => {
                  buttons.current[fact.id] = el;
                }}
                aria-expanded={isOpen}
                aria-controls={isOpen ? panelId : undefined}
                onClick={() => setOpen(isOpen ? null : fact.id)}
                data-testid={`today-fact-${fact.id}`}
                data-stated={fact.stated ? "true" : "false"}
                className={cn(
                  "flex h-full min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-ink-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-blue sm:items-start sm:px-6 sm:py-4",
                  isOpen && "bg-ink-700/60",
                )}
              >
                <Icon
                  aria-hidden
                  strokeWidth={1.75}
                  className="h-4 w-4 shrink-0 text-text-muted sm:mt-0.5"
                />
                <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3 sm:flex-col sm:justify-start sm:gap-1">
                  <span className="shrink-0 text-support text-text-muted">
                    {fact.label}
                  </span>
                  <span
                    className={cn(
                      "min-w-0 text-right text-support [overflow-wrap:anywhere] sm:text-left sm:text-body",
                      fact.stated
                        ? "font-semibold text-text-primary"
                        : "text-text-muted",
                    )}
                  >
                    {fact.value}
                  </span>
                </span>
              </button>
            </li>
            {/* On a phone the fields open under the pressed line; from sm up
                under the whole row. */}
            {isOpen ? (
              <li
                id={panelId}
                onKeyDown={(e) => {
                  if (e.key === "Escape") close();
                }}
                className="min-w-0 bg-ink-800 px-4 py-4 sm:order-last sm:col-span-3 sm:px-6"
              >
                {/* No key on the values: the fresh row and the action's answer
                    arrive together, and a re-mount would lose the answer. */}
                <WorkCardFactForm
                  fact={fact.id}
                  values={values}
                  labels={labels}
                  onSaved={onSaved}
                />
              </li>
            ) : null}
          </Fragment>
        );
      })}
    </ul>
    {saved ? (
      <div className="bg-ink-800 px-4 pb-4 empty:hidden sm:px-6">
        <EmployerVisibilityAsk labels={labels.visibilityAsk} />
      </div>
    ) : null}
    </>
  );
}
