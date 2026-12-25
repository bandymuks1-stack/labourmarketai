"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { chooseSide, screenInsets } from "@/lib/ui/overlay-placement";

/** Sizes in rem, as the panel is styled (`max-h-60`, `min-h-11` rows, the
 *  search row), so the placement still adds up at 200 % text. */
const LIST_MAX_REM = 15;
const ROW_REM = 2.75;
const SEARCH_ROW_REM = 3.25;
/** One row at least. The side with more room is chosen first, so the floor
 *  only matters on a very short screen, where the panel must still end on it. */
const LIST_MIN_REM = ROW_REM;

/**
 * Canonical dark listbox — the single reusable replacement for native
 * `<select>` / styled-native `<Select>` controls that open a white OS picker
 * on mobile and break the dark Industrial Intelligence UI.
 *
 * Drop-in for a controlled select: pass `value` + `onChange(value)` +
 * `options`. For a `<form>`-submitted field, also pass `name` and the
 * component renders a hidden input so FormData is unchanged (no business-logic
 * change). Closes on outside click + Escape; arrow/Enter keyboard nav; the open
 * panel is dark, scrollable, and uses large touch targets + existing tokens.
 *
 * ── SEARCHABLE (owner direction 2026-09-27, onboarding step 2)
 * A long list is not navigable by scrolling. Measured on production
 * onboarding: "Kur dabar gyveni?" offers every ISO country (249 — the
 * global-access rule, and correctly so), and the only way to reach Vokietija
 * was to scroll past ~230 others. `searchable` adds ONE filter input inside
 * the panel this component already owns — not a second select component, not
 * a second list of countries.
 *
 * The MATCH RULE stays with the caller (`filter`), because what counts as
 * finding a thing is domain knowledge: a country answers to its localized
 * name, its ISO code and its documented aliases
 * (`lib/location/country-options.ts`), and a generic listbox must not hold a
 * second, weaker copy of that. The callback takes the WHOLE list and returns
 * the whole list, so it owns the ORDER too — Enter commits the first row, so a
 * domain that knows one answer is exactly right must be able to put it there
 * (Codex P2 on #1878: "DE" matched Denmark by prefix above Germany by code).
 * The default is a plain folded substring on the label, original order.
 */
export type DarkListboxOption = {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
};

/** Case-, diacritic- and punctuation-insensitive fold for the default filter
 *  and for deciding what typed words name. A Lithuanian person types
 *  "plyteliu", not "plytelių", and a filter that ignores that finds nothing
 *  and reads as broken. Runs of spaces and punctuation (straight or curly
 *  apostrophes, hyphens, dots) compare as one space: the SAME rule as the
 *  country search's fold (`countryNameKey`), so words the search matched
 *  ("Cote d'Ivoire" for "Côte d’Ivoire") are also kept on a tap away. */
export function foldLabel(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s\-_./'’`,()]+/g, " ")
    .trim();
}

/** Default filter: folded substring on the visible label, original order. A
 *  domain with its own rule (countries) passes `filter` instead. */
function defaultFilter(
  options: readonly DarkListboxOption[],
  query: string,
): readonly DarkListboxOption[] {
  const q = foldLabel(query);
  return options.filter((o) => foldLabel(o.label).includes(q));
}

/**
 * What a filter the person TYPED and then left (a tap outside the open panel)
 * unambiguously names: the row whose LABEL is exactly the typed words (any
 * case), or, when at least TYPED_MATCH_MIN_CHARS characters were typed, the
 * ONE row the search shows. That is the same filter that produced the visible
 * rows, aliases and other-language names included: in Lithuanian, "Germany"
 * shows the single row "Vokietija", and that row is what the person saw and
 * meant, though its label does not contain the typed words. Two-letter codes
 * ("DE", "UK", "QA") are kept only by a deliberate Enter, never by a tap away
 * (two letters are a code, even when they also begin one label: "QA" is not
 * Qatar unless Enter says so), and words that several rows share are no
 * answer: a guess is never made on the person's behalf, and the form's own
 * validation asks instead.
 *
 * Why: on a phone a person typed the country into the search field and tapped
 * Finish; that tap closed the panel, cleared the words and sent no country.
 */
export const TYPED_MATCH_MIN_CHARS = 3;

/** The domain's own answer to "which ONE row are these words exactly the name
 *  of", beyond the visible label: a name in another language or a documented
 *  alias (countries: `exactCountryOption`). Null when the words are no row's
 *  exact name; "ambiguous" when the domain knows they name several rows
 *  (whatever the visible labels say), so no row is taken on a tap away. */
export type DarkListboxExactMatch = (
  options: readonly DarkListboxOption[],
  query: string,
) => DarkListboxOption | "ambiguous" | null;

export function typedChoice(
  options: readonly DarkListboxOption[],
  query: string,
  filter: (options: readonly DarkListboxOption[], query: string) => readonly DarkListboxOption[] = defaultFilter,
  exactMatch?: DarkListboxExactMatch,
): DarkListboxOption | null {
  const q = query.trim();
  if (!q) return null;
  const hits = filter(options, q).filter((o) => !o.disabled);
  const key = foldLabel(q);
  const exact = hits.filter((o) => foldLabel(o.label) === key);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  if (key.length < TYPED_MATCH_MIN_CHARS) return null;
  // The words are exactly the name or alias of one row (in Lithuanian, "Niger"
  // is Niger's English name though "Nigerija" also starts with it): that row,
  // even when other rows match by prefix. Only when it is the ONE row the
  // words name: when another visible row carries the same words as whole
  // words of its name (in English, "Congo" is an alias of Congo - Brazzaville
  // and also the name in Congo - Kinshasa), the words name two countries and
  // no guess is made (Codex P2 on #3997). The domain answers that from ALL
  // its names, not the visible labels ("ambiguous"): in Lithuanian only one
  // label contains "Congo", and that one row is still no answer.
  const named = exactMatch?.(options, q);
  if (named === "ambiguous") return null;
  if (named && !named.disabled && hits.some((o) => o.value === named.value)) {
    const shared = hits.some((o) => o.value !== named.value && hasWholeWords(foldLabel(o.label), key));
    return shared ? null : named;
  }
  return hits.length === 1 ? hits[0] : null;
}

/** Whether folded `label` contains folded `words` as whole words. */
function hasWholeWords(label: string, words: string): boolean {
  return ` ${label} `.includes(` ${words} `);
}

/**
 * Whether a blur means the person left the list by keyboard (Tab to the next
 * field or to Finish): focus moved to an element outside the list. A blur
 * with no new focus target is a pointer press (a tap on a row does not focus
 * it on every browser), which the outside-press handler owns; treating it as
 * leaving would close the panel under the tapped row.
 */
export function focusLeftList(
  root: { contains(node: Node | null): boolean } | null,
  nextFocus: EventTarget | null,
): boolean {
  if (!root || !nextFocus) return false;
  return !root.contains(nextFocus as Node);
}

/**
 * The row Enter commits: the arrowed-to row, or, with words in the filter, the
 * first match (the filter owns the order, so a typed country code ranks its
 * country first). Nothing when neither applies.
 */
export function enterTarget(
  visible: readonly DarkListboxOption[],
  activeIndex: number,
  query: string,
): DarkListboxOption | undefined {
  if (activeIndex >= 0) return visible[activeIndex];
  return query.trim().length > 0 ? visible[0] : undefined;
}

/**
 * The value a searchable list should hold once the panel closes with words
 * still in its filter. `null` = leave the value as it is.
 *
 * - The words name a row: that row.
 * - The words name nothing, and the earlier choice is not the row they rank
 *   first (a code or alias of ANOTHER row, e.g. "DE" over Denmark, ranks that
 *   row first): the earlier choice is cleared, so the form's own validation
 *   asks again instead of silently sending a value the person was typing over.
 * - The words rank the earlier choice first ("Den" over Denmark): it stays.
 */
export function valueAfterTypedFilter(
  options: readonly DarkListboxOption[],
  query: string,
  value: string,
  filter: (options: readonly DarkListboxOption[], query: string) => readonly DarkListboxOption[] = defaultFilter,
  exactMatch?: DarkListboxExactMatch,
): string | null {
  const q = query.trim();
  if (!q) return null;
  const typed = typedChoice(options, q, filter, exactMatch);
  if (typed) return typed.value === value ? null : typed.value;
  if (!value) return null;
  const top = filter(options, q).find((o) => !o.disabled);
  return top?.value === value ? null : "";
}

export function DarkListbox({
  value,
  onChange,
  options,
  name,
  disabled = false,
  placeholder,
  ariaLabel,
  className,
  testId,
  searchable = false,
  searchPlaceholder,
  searchEmptyLabel,
  filter = defaultFilter,
  exactMatch,
  invalid = false,
  describedBy,
  buttonId,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly DarkListboxOption[];
  name?: string;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  testId?: string;
  /** Show a filter input inside the open panel (long lists). */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Shown when the filter matches nothing — never an empty panel. */
  searchEmptyLabel?: string;
  /** Domain rule for what a query shows, and in what order; defaults to a
   *  folded label substring in the original order. */
  filter?: (
    options: readonly DarkListboxOption[],
    query: string,
  ) => readonly DarkListboxOption[];
  /** Domain rule for which ONE row typed words are exactly the name or alias
   *  of (beyond its label), so a tap away keeps it; see `typedChoice`. */
  exactMatch?: DarkListboxExactMatch;
  /** The field failed validation: the toggle carries the danger border and
   *  (with `describedBy`) points at the message right under it, so the error
   *  is AT the field. `aria-invalid` is not a supported state of the `button`
   *  role this trigger has (jsx-a11y/role-supports-aria-props), so the
   *  message is linked through `aria-describedby` and announced by its own
   *  `role="alert"`. */
  invalid?: boolean;
  /** id(s) of the message that explains the field (e.g. its error). */
  describedBy?: string;
  /** id for the toggle button, so a form can move focus to it. */
  buttonId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Where the open panel fits (responsive sweep 2026-11-21): a field near the
  // bottom of the screen, or just above a fixed bar (the onboarding Finish
  // bar), opened its list off the screen. It now opens on the side with room
  // and is never taller than that room.
  const [place, setPlace] = useState<{ side: "below" | "above"; listMax?: number }>({
    side: "below",
  });
  const listboxId = useId();

  const selected = options.find((o) => o.value === value) ?? null;
  const buttonLabel = selected?.label ?? placeholder ?? "";
  // What the panel actually lists. Only a searchable listbox filters, so every
  // existing consumer keeps the exact list it passed in.
  const q = query.trim();
  const visible = searchable && q.length > 0 ? filter(options, q) : options;

  /** Opens the panel on the side of the field with room. Measured BEFORE the
   *  panel renders, so its first frame is already in place: the search field
   *  takes focus on that frame, and a page that keeps focused fields clear of
   *  a fixed bar (onboarding) would otherwise scroll to a panel still placed
   *  under the bar. */
  function openPanel() {
    const b = buttonRef.current?.getBoundingClientRect();
    if (b) {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const listMaxPx = LIST_MAX_REM * rem;
      const searchH = searchable ? SEARCH_ROW_REM * rem : 0;
      const want = searchH + Math.min(listMaxPx, options.length * ROW_REM * rem + 8) + 10;
      const insets = screenInsets(rootRef.current, b.left + b.width / 2);
      const { side, room } = chooseSide(b, want, window.innerHeight, insets.top, insets.bottom, 4, 8);
      setPlace({ side, listMax: Math.max(LIST_MIN_REM * rem, Math.min(listMaxPx, room - searchH - 10)) });
    }
    setOpen(true);
  }

  /** Closes the panel the person left (a press outside, or Tab out of it).
   *  Words typed into the filter and left are kept when they name exactly one
   *  row, and never leave an earlier, different choice standing (see
   *  `valueAfterTypedFilter`); the result is shown on the field. */
  function leavePanel() {
    const next = searchable ? valueAfterTypedFilter(options, query, value, filter, exactMatch) : null;
    if (next !== null) onChange(next);
    setOpen(false);
  }

  // Close on outside click + Escape (mobile-portrait friendly).
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        const next = searchable ? valueAfterTypedFilter(options, query, value, filter, exactMatch) : null;
        if (next !== null) onChange(next);
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, searchable, options, query, filter, exactMatch, value, onChange]);

  // A fresh open starts from the whole list, and the filter is reachable
  // without a second click: the person types straight away (the owner's
  // production complaint was having to scroll at all).
  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    setActiveIndex(-1);
    if (searchable) searchRef.current?.focus({ preventScroll: true });
  }, [open, searchable]);

  function commit(next: string) {
    onChange(next);
    setOpen(false);
  }

  /** Arrow/Enter over the VISIBLE rows — shared by the button and the filter
   *  input, so keyboard use survives the focus moving into the search field. */
  function onNavKeyDown(e: React.KeyboardEvent) {
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        openPanel();
        return;
      }
      const dir = e.key === "ArrowDown" ? 1 : -1;
      const from =
        activeIndex < 0
          ? visible.findIndex((o) => o.value === value)
          : activeIndex;
      setActiveIndex(Math.max(0, Math.min(visible.length - 1, from + dir)));
    } else if (e.key === "Enter" || e.key === " ") {
      // A space is a character while typing a filter ("United Arab…"), never a
      // commit — only Enter commits from inside the search field.
      if (searchable && open && e.key === " ") return;
      if (open) {
        // Enter on a filtered list takes the one row the person is looking at:
        // the arrowed-to row, or — having typed "Vok" and seen one answer —
        // the first match, so the choice costs no extra keystroke.
        const target = enterTarget(visible, activeIndex, q);
        if (target && !target.disabled) {
          e.preventDefault();
          commit(target.value);
        }
      } else {
        e.preventDefault();
        openPanel();
      }
    }
  }

  return (
    <div
      ref={rootRef}
      className={cn("relative", className)}
      // Tab out of the open list (to the next field or to Finish) applies the
      // typed words exactly as a press outside does.
      onBlur={(e) => {
        if (open && focusLeftList(rootRef.current, e.relatedTarget)) leavePanel();
      }}
    >
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        data-invalid={invalid ? "true" : undefined}
        id={buttonId}
        data-testid={testId}
        onClick={() => {
          if (disabled) return;
          if (open) setOpen(false);
          else openPanel();
        }}
        onKeyDown={onNavKeyDown}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-md border bg-ink-700 px-4 py-3 text-left text-sm text-text-primary outline-none transition-colors focus:border-brand-blue disabled:opacity-50",
          invalid ? "border-state-danger" : "border-ink-500",
        )}
      >
        <span className={cn("truncate", !selected && "text-text-muted")}>
          {buttonLabel}
        </span>
        <span aria-hidden className="shrink-0 text-text-muted">
          ▾
        </span>
      </button>
      {open && (
        // `left-0 right-0` keeps the panel exactly as wide as the field, so on
        // a phone it can never reach past the screen edge; the list scrolls
        // inside it instead of growing the page.
        <div
          data-listbox-side={place.side}
          className={cn(
            "absolute left-0 right-0 z-50 rounded-md border border-ink-500 bg-ink-900 p-1 shadow-card",
            place.side === "above" ? "bottom-full mb-1" : "mt-1",
          )}
        >
          {searchable && (
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(-1);
              }}
              onKeyDown={onNavKeyDown}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder ?? ariaLabel}
              data-testid={testId ? `${testId}-search` : undefined}
              className="mb-1 min-h-11 w-full rounded-sm border border-ink-500 bg-ink-700 px-3 py-2 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-brand-blue"
            />
          )}
          {searchable && visible.length === 0 ? (
            <p className="px-3 py-2.5 text-sm text-text-muted">
              {searchEmptyLabel ?? ""}
            </p>
          ) : null}
          <ul
            role="listbox"
            id={listboxId}
            aria-label={ariaLabel}
            // overscroll-contain: reaching the end of the list must not chain
            // into the page — on a phone that chain is pull-to-refresh, which
            // reloaded the onboarding wizard mid-choice (audit 2026-10-26).
            className="max-h-60 overflow-auto overscroll-contain"
            style={{ maxHeight: place.listMax }}
          >
            {visible.map((o, i) => {
              const isSelected = o.value === value;
              const isActive = i === activeIndex;
              return (
                <li
                  key={o.value || `opt-${i}`}
                  role="option"
                  aria-selected={isSelected}
                >
                  <button
                    type="button"
                    disabled={o.disabled}
                    onClick={() => !o.disabled && commit(o.value)}
                    onMouseEnter={() => setActiveIndex(i)}
                    className={cn(
                      "flex min-h-11 w-full items-center justify-between gap-2 rounded-sm px-3 py-2.5 text-left text-sm",
                      isSelected ? "text-brand-blue" : "text-text-primary",
                      isActive && !o.disabled && "bg-ink-700",
                      o.disabled && "cursor-not-allowed text-text-muted",
                    )}
                  >
                    <span className="truncate">{o.label}</span>
                    {isSelected ? (
                      <span aria-hidden className="shrink-0 text-brand-blue">
                        ✓
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
