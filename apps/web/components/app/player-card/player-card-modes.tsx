"use client";

import { createContext, useCallback, useContext, useEffect, useId, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";
import { PLAYER_CARD_MODES, type PlayerCardMode } from "@/lib/player-card/card-modes";

const ChooseMode = createContext<((next: PlayerCardMode) => void) | null>(null);

/**
 * THE SAME PERSON, SEEN AS … — the Professional Player Card's modes
 * (owner command 2026-09-29 §9: IDENTITY → WORK → SKILLS → EVIDENCE →
 * HISTORY → NEXT).
 *
 * The identity stage (the `stage` slot) stays put — the person is the constant — and
 * only this body transforms. IDENTITY is the card CLOSED (owner direction
 * 2026-09-30: one central object, information opening on demand): the
 * person alone, no section competing with them. Every other mode opens the
 * sections that answer its question, with one short entrance (covered by
 * the reduced-motion block via `rise-in`).
 *
 * The mode is shareable state: it can arrive as `initialMode` (a page
 * reading `?card=`, the chat asking to "show my skills") and a choice is
 * written back to `?card=` without a navigation.
 */
export function PlayerCardModes({
  label,
  modeLabels,
  sections,
  initialMode = "identity",
  syncUrl = true,
  stage = null,
}: {
  label: string;
  modeLabels: Record<PlayerCardMode, string>;
  sections: Record<PlayerCardMode, ReactNode>;
  initialMode?: PlayerCardMode;
  /** Write the chosen mode to `?card=` (off for the public sample card). */
  syncUrl?: boolean;
  /** The identity stage (name, professions, figures). */
  stage?: ReactNode;
}) {
  const id = useId();
  const [mode, setMode] = useState<PlayerCardMode>(initialMode);
  // A new initial mode from the caller (the chat asking again) wins.
  useEffect(() => setMode(initialMode), [initialMode]);

  const choose = useCallback(
    (next: PlayerCardMode) => {
      setMode(next);
      if (!syncUrl || typeof window === "undefined") return;
      const url = new URL(window.location.href);
      if (next === "identity") url.searchParams.delete("card");
      else url.searchParams.set("card", next);
      window.history.replaceState(window.history.state, "", url);
    },
    [syncUrl],
  );

  const tabs = () => (
    <div
      role="tablist"
      aria-label={label}
      className="flex flex-wrap gap-1 rounded-card border border-ink-600 bg-ink-800/40 p-1"
      data-testid="player-card-modes"
    >
      {PLAYER_CARD_MODES.map((key) => (
        <button
          key={key}
          type="button"
          role="tab"
          id={id + "-" + key}
          aria-selected={mode === key}
          aria-controls={mode === key && sections[key] ? id + "-panel" : undefined}
          tabIndex={mode === key ? 0 : -1}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const index = PLAYER_CARD_MODES.indexOf(key);
            const last = PLAYER_CARD_MODES.length - 1;
            let target: number;
            switch (event.key) {
              case "ArrowRight": target = index === last ? 0 : index + 1; break;
              case "ArrowLeft": target = index === 0 ? last : index - 1; break;
              case "Home": target = 0; break;
              case "End": target = last; break;
              default: return;
            }
            event.preventDefault();
            const next = PLAYER_CARD_MODES[target];
            if (!next) return;
            choose(next);
            document.getElementById(id + "-" + next)?.focus();
          }}
          onClick={() => choose(key)}
          data-testid={`player-card-mode-${key}`}
          className={cn(
            "inline-flex min-h-11 min-w-0 max-w-full flex-auto items-center justify-center rounded-md border px-3 py-1 text-center text-sm font-medium leading-snug [overflow-wrap:anywhere] motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue",
            mode === key ? "border-brand-blue bg-brand-blue/10 font-semibold text-text-primary" : "border-transparent text-text-secondary hover:bg-ink-700/60 hover:text-text-primary",
          )}
        >
          {modeLabels[key]}
        </button>
      ))}
    </div>
  );

  return (
    <ChooseMode.Provider value={choose}>
      {stage}
      {tabs()}
      {/* IDENTITY is the card closed: its section slot is empty by design, so
          this renders for every other mode (and never doubles the disclosure). */}
      {sections[mode] ? (
        <div
          key={mode}
          role="tabpanel"
          id={id + "-panel"}
          aria-labelledby={id + "-" + mode}
          tabIndex={0}
          data-mode={mode}
          data-testid="player-card-mode-panel"
          className="rise-in flex flex-col gap-5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
        >
          {sections[mode]}
        </div>
      ) : null}
    </ChooseMode.Provider>
  );
}

/** Something on the stage that opens one of the card's own lenses. */
export function PlayerCardModeButton({
  mode,
  label,
  children,
}: {
  mode: PlayerCardMode;
  label: string;
  children: ReactNode;
}) {
  const choose = useContext(ChooseMode);
  return (
    <button
      type="button"
      onClick={() => choose?.(mode)}
      aria-label={label}
      data-testid={`player-card-open-${mode}`}
      className="inline-flex min-h-11 min-w-11 items-center rounded-card text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
    >
      {children}
    </button>
  );
}
