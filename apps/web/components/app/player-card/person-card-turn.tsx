"use client";

import { useId, useState, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";

/**
 * THE PERSON CARD TURNS OVER — one card, two faces.
 *
 * Front: who the person is and where and when they can work (the shared
 * identity stage). Back: the professional record behind it. Both faces are
 * rendered by the server from what this viewer may already read; turning the
 * card fetches nothing and shows nothing new to the viewer.
 *
 * ACCESS. A real button (Enter / Space) whose own words name the face it
 * shows next; it carries no state attribute, because the label already
 * changes with the face. The face that is turned away is `hidden`, so neither
 * a keyboard nor a screen reader lands on it. Each face brings the page's
 * level-one heading with the person's name, so exactly one is exposed
 * whichever face is up. The face that turns in uses the shared `rise-in`
 * entrance, which `prefers-reduced-motion` switches off. Focus stays on the
 * button, which stays in place on both faces.
 */
export function PersonCardTurn({
  front,
  back,
  showRecordLabel,
  showIdentityLabel,
  testid = "person-card",
}: {
  readonly front: ReactNode;
  readonly back: ReactNode;
  readonly showRecordLabel: string;
  readonly showIdentityLabel: string;
  readonly testid?: string;
}) {
  const [turned, setTurned] = useState(false);
  const [moved, setMoved] = useState(false);
  const id = useId();
  const frontId = `${id}-front`;
  const backId = `${id}-back`;

  return (
    <div className="flex flex-col gap-3" data-testid={testid} data-side={turned ? "record" : "identity"}>
      <div id={frontId} hidden={turned} className={moved && !turned ? "rise-in" : undefined}>
        {front}
      </div>
      <div
        id={backId}
        hidden={!turned}
        className={turned ? "rise-in" : undefined}
        data-testid={`${testid}-record`}
      >
        {back}
      </div>
      <div>
        <button
          type="button"
          aria-controls={`${frontId} ${backId}`}
          onClick={() => {
            setMoved(true);
            setTurned((v) => !v);
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink-500 bg-surface-1 px-4 text-sm font-medium text-text-primary transition-colors hover:border-brand-cyan/60 hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue motion-reduce:transition-none"
          data-testid={`${testid}-turn`}
        >
          <RotateCcw className="h-4 w-4" aria-hidden />
          {turned ? showIdentityLabel : showRecordLabel}
        </button>
      </div>
    </div>
  );
}
