"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { ChevronLeft, ChevronRight, Pin, PinOff } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { LocalizedDocumentLink } from "@/components/navigation/localized-document-link";
import { NativeDocumentLink } from "@/components/navigation/native-document-link";
import { NAV_CARD_ICONS } from "@/components/navigation/nav-card-icon";
import { LinkPendingMark } from "@/components/app/nav-link-pending";
import type { NavCardIconKey } from "@/lib/navigation/nav-card-icons";
import { cn } from "@/lib/utils";
import { GOAL_CARD_GROUP_SIZE, goalCardGroups, goalCardGroupHref } from "@/lib/navigation/goal-card-groups";
import { rememberGoalOpener } from "@/lib/navigation/goal-focus";
import { createTraversalMark, currentHistoryEntry } from "@/lib/navigation/history-traversal";
import { useSignedInHint } from "@/components/layouts/nav-auth-ctas";

/**
 * Fragments stay on the page. Signed-in category entries are client
 * navigations (LocalizedDocumentLink); the signed-in HOME goal rail's are
 * document loads (`"native"`, NativeDocumentLink: production walk M-6).
 */
const CardLink = forwardRef<HTMLAnchorElement, ComponentPropsWithoutRef<"a"> & { href: string; documentLink?: boolean | "native" }>(
  function CardLink({ href, documentLink, ...rest }, ref) {
    if (href.startsWith("#")) return <a ref={ref} href={href} {...rest} />;
    if (documentLink === "native") {
      // A document load: the browser shows its own progress, and no router
      // link is around it for a pending mark to read.
      return <NativeDocumentLink ref={ref} href={href} {...rest} className={cn("relative", rest.className)} />;
    }
    // A router link shows its own pending mark, so a tap answers at once.
    const { children, className, ...props } = rest;
    const content = (
      <>
        {children}
        <LinkPendingMark />
      </>
    );
    if (documentLink) {
      return (
        <LocalizedDocumentLink ref={ref} href={href} className={cn("relative", className)} {...props}>
          {content}
        </LocalizedDocumentLink>
      );
    }
    return (
      // A signed-in destination is never prefetched from a public page.
      <Link ref={ref} href={href} prefetch={href.startsWith("/dashboard") ? false : undefined} className={cn("relative", className)} {...props}>
        {content}
      </Link>
    );
  },
);

export type RailCard = {
  readonly id: string;
  /** Locale-less internal path, or a fragment of the current page. Every
   *  card is a real link. */
  readonly href: string;
  /** Where a signed-out visitor goes instead (an account card whose first
   *  step for a newcomer is sign-up, e.g. "Create a free CV"). */
  readonly guestHref?: string;
  readonly label: string;
  /** One short line; hidden on phones in the compact size. */
  readonly description?: string;
  /** A small factual line, e.g. "Opens now". */
  readonly note?: string;
  /** The note a signed-out visitor sees instead when the card opens
   *  `guestHref` (sign-up), so it never says "sign-in required" there. */
  readonly guestNote?: string;
  readonly iconKey: NavCardIconKey;
  /**
   * A pin toggle in the card's corner (signed-in homes). It renders as a
   * SIBLING of the card's link — never inside it — so the two controls have
   * separate names, separate focus stops and separate 44px targets.
   */
  readonly pin?: {
    readonly pressed: boolean;
    /** The full accessible name, e.g. "Pin Journal" / "Unpin Journal". */
    readonly label: string;
    readonly onToggle: () => void;
  };
};

function groupIndex(raw: string | string[] | undefined, groupCount: number): number {
  if (typeof raw !== "string" || !/^[1-9]\d*$/.test(raw)) return 0;
  const page = Number(raw);
  return page <= groupCount ? page - 1 : 0;
}

const GOAL_GROUP_CHANGE = "goal-group-change";

function subscribeToGoalLocation(notify: () => void) {
  const events = ["popstate", "pageshow", GOAL_GROUP_CHANGE];
  for (const event of events) window.addEventListener(event, notify);
  return () => {
    for (const event of events) window.removeEventListener(event, notify);
  };
}

const noGoalLocation = () => () => {};

/**
 * A history traversal (Back / Forward) inside the app. A rail card is a
 * client navigation, so Back no longer reloads the document (navigation type
 * stays the first load's) and the rail mounts again from the router. The mark,
 * set by `popstate` before the router renders, names the entry Back went to;
 * a rail mounted on that same entry was reached by Back and returns focus to
 * its opener. It is never valid for another entry (history-traversal.ts).
 */
const traversal = createTraversalMark();
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    traversal.note(currentHistoryEntry(window));
  });
}

function browserGroup(groupCount: number): number {
  if (groupCount < 2) return 0;
  const values = new URLSearchParams(window.location.search).getAll("group");
  return groupIndex(values.length === 1 ? values[0] : undefined, groupCount);
}

/**
 * THE CARD RAIL — the one horizontal rail of the navigation system (owner
 * concept 2026-11-12): goals, a goal's functions and catalogues all use it,
 * on the public site and in the signed-in app.
 *
 * A native horizontal scroller with scroll-snap, so a swipe is the browser's
 * own and the scroll position is never reset by a selection. On a phone the
 * cards are compact (icon on top, a name that wraps at word boundaries), about three
 * show, the right edge fades while there is more, and a dot indicator sits
 * under the rail (no word: decision 0032). On a wide screen the cards share the
 * row and carry their one-line description; arrow buttons appear only when
 * the content actually overflows, and never on touch widths.
 *
 * Every card is a plain link (works without JavaScript). `onSelect` lets a
 * caller take a click over for in-place navigation; modified clicks (new tab)
 * are left to the browser. ← / → on a focused card move to its neighbour.
 *
 * Motion: smooth scrolling and the hover lift are switched off under
 * prefers-reduced-motion. Nothing moves on its own. Icon tiles are a fixed
 * size (the future photo slot), so nothing shifts while loading.
 */
export function CardRail({
  label,
  cards,
  documentLinks = false,
  size = "regular",
  layout = "rail",
  mobileGroups,
  horizontalPhoneCards = false,
  rememberGoalEntry = false,
  activeId,
  onSelect,
  prevLabel,
  nextLabel,
  testId,
}: {
  /** Accessible name of the rail. */
  label: string;
  cards: readonly RailCard[];
  /** `true`: client navigations (LocalizedDocumentLink). `"native"`: plain
   *  anchors, every tap a document load (the signed-in home goal rail only). */
  documentLinks?: boolean | "native";
  /** `compact`: the phone goal card (no description below `sm`). */
  size?: "compact" | "regular";
  layout?: "rail" | "grid";
  /** Optional addressable groups in a signed-in compact grid below `sm`. */
  mobileGroups?: { href: string; requestedGroup?: string | string[] };
  horizontalPhoneCards?: boolean;
  /** The signed-in home remembers which category card opened its next entry. */
  rememberGoalEntry?: boolean;
  activeId?: string | null;
  onSelect?: (card: RailCard) => void;
  prevLabel: string;
  nextLabel: string;
  /** The rail's test id. Its parts are addressed inside it by
   *  `data-rail-part` and its cards by `data-card-id`. */
  testId: string;
}) {
  const trackRef = useRef<HTMLUListElement>(null);
  const trackId = useId();
  const groupHref = mobileGroups?.href;
  const requestedGroup = mobileGroups?.requestedGroup;
  const groups = groupHref ? goalCardGroups(cards) : [];
  const groupCount = groupHref ? groups.length : 1;
  const group = useSyncExternalStore(
    groupCount > 1 ? subscribeToGoalLocation : noGoalLocation,
    () => browserGroup(groupCount),
    () => groupIndex(requestedGroup, groupCount),
  );

  useEffect(() => {
    if (groupCount < 2) return;
    // Reading does not consume the mark: a rail that unmounted on the way
    // (Back from one grouped page to another) must not hide it from this one.
    const traversedInApp = traversal.reached(currentHistoryEntry(window));
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    // Document Back (a full load from the history) or an in-app Back that
    // mounted this rail from the router (`popstate` fired just before).
    let traversed = navigation?.type === "back_forward" || traversedInApp;
    let frame = 0;

    function restore() {
      const track = trackRef.current;
      if (!track || browserGroup(groupCount) !== group) return;
      const active = document.activeElement;
      const visible = Array.from(track.querySelectorAll<HTMLAnchorElement>("a[data-rail-card]"))
        .filter(link => link.getClientRects().length > 0);
      const state = window.history.state;
      const opener = traversed ? visible.find(link => link.dataset.cardId === state?.goalFunction) : undefined;
      if (!traversed && navigation?.type === "reload" && state?.goalFunction) consume(state.goalFunction);
      if (!opener && active !== document.body && active?.tagName !== "MAIN") return;
      (opener ?? visible[0])?.focus({ preventScroll: true });
      if (opener) {
        frame = requestAnimationFrame(() => {
          if (document.activeElement !== opener) return;
          consume(opener.dataset.cardId);
          traversal.clear();
        });
      }
    }

    function consume(cardId: string | undefined) {
      const state = window.history.state;
      if (!cardId || state?.goalFunction !== cardId) return;
      const next = { ...state };
      delete next.goalFunction;
      window.history.replaceState(next, "");
    }

    function afterPagePaint() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(restore);
      });
    }

    function onPageShow(event: PageTransitionEvent) {
      traversed ||= event.persisted;
      afterPagePaint();
    }

    // An in-app Back that keeps this rail mounted (the router re-renders the
    // same page for the previous entry). It leaves the mark alone: if this rail
    // is about to unmount, the rail of the previous entry still needs it.
    function onPopState() {
      traversed = true;
      afterPagePaint();
    }

    // The browser restores its own focus during document traversal.
    if (document.readyState === "complete") afterPagePaint();
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", onPopState);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", onPopState);
    };
  }, [group, groupCount]);

  const selectGroup = (e: MouseEvent<HTMLAnchorElement>, index: number) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    const url = new URL(window.location.href);
    if (index === 0) url.searchParams.delete("group");
    else url.searchParams.set("group", String(index + 1));
    window.history.replaceState(null, "", url);
    window.dispatchEvent(new Event(GOAL_GROUP_CHANGE));
  };
  const signedIn = useSignedInHint();
  const [edge, setEdge] = useState({ start: true, end: true, pages: 1, page: 0 });

  const measure = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const pages = Math.max(1, Math.ceil(el.scrollWidth / Math.max(1, el.clientWidth) - 0.05));
    setEdge({
      start: el.scrollLeft <= 1,
      end: el.scrollLeft >= max - 1,
      pages,
      page: max <= 0 ? 0 : Math.round((el.scrollLeft / max) * (pages - 1)),
    });
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el || layout === "grid") return;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      ro.disconnect();
    };
  }, [measure, cards.length, layout]);

  const overflows = layout === "rail" && !(edge.start && edge.end);

  const scrollByView = (dir: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: reduce ? "auto" : "smooth" });
  };

  const onKey = (e: KeyboardEvent<HTMLAnchorElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const links = Array.from(trackRef.current?.querySelectorAll<HTMLAnchorElement>("a[data-rail-card]") ?? []);
    const visible = groupCount > 1 ? links.filter(link => link.getClientRects().length > 0) : links;
    const next = visible[visible.indexOf(e.currentTarget) + (e.key === "ArrowRight" ? 1 : -1)];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  const onClick = (e: MouseEvent<HTMLAnchorElement>, card: RailCard) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (rememberGoalEntry) rememberGoalOpener(card.id, "home");
    if (groupCount > 1 && window.matchMedia("(max-width: 639.98px)").matches) {
      // The opener is remembered in THIS history entry; Back (in-app or a
      // document return) restores the addressed group, then focuses it. The
      // card's own link navigates in the app: no full page load.
      window.history.replaceState({ ...window.history.state, goalFunction: card.id }, "");
      return;
    }
    if (onSelect) {
      e.preventDefault();
      onSelect(card);
    }
  };

  if (cards.length === 0) return null;
  const compact = size === "compact";
  const arrow =
    "hidden size-11 shrink-0 items-center justify-center rounded-full border border-ink-500 text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary disabled:cursor-default disabled:opacity-40 motion-reduce:transition-none md:inline-flex";

  return (
    <div data-testid={testId} className="flex min-w-0 flex-col gap-2">
      {groupHref && groupCount > 1 && (
        <nav aria-label={label} data-rail-part="groups" className="flex flex-wrap gap-1 sm:hidden">
          {groups.map(({ page, range, firstLabel, labels }, index) => {
            const name = `${range}, ${labels}`;
            return (
              <LocalizedDocumentLink
                key={index}
                href={goalCardGroupHref(groupHref, page)}
                aria-label={name}
                aria-current={index === group ? "page" : undefined}
                aria-controls={trackId}
                title={name}
                onClick={(e) => selectGroup(e, index)}
                className={cn(
                  "inline-flex min-h-11 min-w-11 flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-center text-xs font-semibold leading-tight outline-none focus-visible:ring-2 focus-visible:ring-brand-blue",
                  index === group ? "border-brand-blue bg-brand-blue/15 text-text-primary" : "border-ink-600 text-text-secondary",
                )}
              >
                <span className="shrink-0 rounded-sm bg-ink-700/70 px-1 tabular-nums" data-rail-part="range">{range}</span>
                <span className="min-w-0 hyphens-auto [overflow-wrap:anywhere]">{firstLabel}</span>
              </LocalizedDocumentLink>
            );
          })}
        </nav>
      )}
      <div className="flex min-w-0 items-center gap-2">
        {overflows && (
          <button
            type="button"
            onClick={() => scrollByView(-1)}
            disabled={edge.start}
            aria-label={prevLabel}
            data-rail-part="prev"
            className={arrow}
          >
            <ChevronLeft aria-hidden className="size-5" />
          </button>
        )}
        <ul
          ref={trackRef}
          id={groupCount > 1 ? trackId : undefined}
          aria-label={label}
          data-rail-part="track"
          data-more={(layout === "rail" && !edge.end) || undefined}
          className={cn(
            "min-w-0 flex-1 gap-2 py-1 sm:gap-3",
            // A grouped phone directory shows a whole group without scrolling.
            groupHref && "max-sm:gap-1.5",
            layout === "grid" ? (compact
              ? "grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6"
              : "grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))]") :
              "flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            // The right edge fades while there is more to the right.
            "data-[more]:[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)]",
          )}
        >
          {cards.map((card, index) => {
            const Icon = NAV_CARD_ICONS[card.iconKey];
            const active = activeId === card.id;
            return (
              <li
                key={card.id}
                className={cn(
                  "relative shrink-0 snap-start",
                  groupCount > 1 && Math.floor(index / GOAL_CARD_GROUP_SIZE) !== group && "max-sm:hidden",
                  layout === "grid" ? "min-w-0" : compact ? "w-[6rem] min-w-min sm:w-auto sm:min-w-40 sm:flex-1" : "w-36 sm:w-44",
                )}
              >
                <CardLink
                  href={!signedIn && card.guestHref ? card.guestHref : card.href}
                  documentLink={documentLinks}
                  data-rail-card
                  data-card-id={card.id}
                  aria-current={active ? "true" : undefined}
                  onClick={(e) => onClick(e, card)}
                  onKeyDown={onKey}
                  className={cn(
                    "flex h-full gap-2 rounded-xl border p-3 outline-none transition-[transform,border-color,background-color] duration-200 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-brand-blue motion-reduce:transition-none motion-reduce:hover:translate-y-0",
                    compact && layout === "grid"
                      ? cn(
                          "items-center px-2 text-left sm:min-h-20 sm:flex-col sm:items-start sm:p-3",
                          groupHref ? "min-h-11 max-sm:gap-1.5 max-sm:py-1.5" : "min-h-14",
                          mobileGroups || horizontalPhoneCards ? "max-sm:flex-row" : "flex-col flex-row",
                        )
                      : compact
                        ? "min-h-[6.5rem] flex-col items-center text-center max-sm:px-2 sm:items-start sm:p-4 sm:text-left"
                        : horizontalPhoneCards && layout === "grid"
                        ? "min-h-16 flex-row items-center gap-3 sm:min-h-[7.5rem] sm:flex-col sm:items-start sm:gap-2 sm:p-4"
                        : "min-h-[7.5rem] flex-col sm:p-4",
                    active
                      ? "border-brand-blue bg-ink-800"
                      : "border-ink-600 bg-ink-800/50 hover:border-brand-blue/50",
                  )}
                >
                  {/* The tile is the photo slot: a fixed square, so a licensed
                      image can replace the icon later with no layout change. */}
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-10 shrink-0 items-center justify-center rounded-lg",
                      groupHref && "max-sm:size-6",
                      // The accent marks every goal (the reference's gold on dark);
                      // the chosen one is stronger.
                      active ? "bg-brand-blue/20 text-brand-blue" : "bg-brand-blue/10 text-brand-blue",
                    )}
                  >
                    <Icon className={cn("size-5", groupHref && "max-sm:size-4")} />
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    {/* Compact cards grow to fit their longest word. Keep
                        the full goal name at natural word boundaries instead
                        of splitting or clipping translated labels. */}
                    <span
                      className={cn(
                        "text-sm font-semibold leading-snug text-text-primary",
                        layout === "grid" ? "whitespace-normal hyphens-auto [overflow-wrap:anywhere]" : compact ? "whitespace-normal break-normal hyphens-none" : "line-clamp-3 hyphens-auto [overflow-wrap:anywhere]",
                      )}
                    >
                      {card.label}
                    </span>
                    {card.description && (
                      <span
                        className={cn(
                          "line-clamp-3 text-xs leading-snug text-text-muted",
                          compact && "hidden sm:[display:-webkit-box]",
                        )}
                      >
                        {card.description}
                      </span>
                    )}
                    {(() => {
                      const note = !signedIn && card.guestHref && card.guestNote ? card.guestNote : card.note;
                      return note ? <span className="text-xs leading-snug text-text-muted">{note}</span> : null;
                    })()}
                  </span>
                </CardLink>
                {card.pin && (
                  <button
                    type="button"
                    aria-pressed={card.pin.pressed}
                    aria-label={card.pin.label}
                    title={card.pin.label}
                    data-rail-pin={card.id}
                    onClick={card.pin.onToggle}
                    className={cn(
                      "absolute right-0 top-0 inline-flex size-11 items-center justify-center rounded-xl transition-colors motion-reduce:transition-none",
                      card.pin.pressed ? "text-brand-blue" : "text-text-muted hover:text-text-primary",
                    )}
                  >
                    {card.pin.pressed ? (
                      <PinOff aria-hidden className="size-4" />
                    ) : (
                      <Pin aria-hidden className="size-4" />
                    )}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {overflows && (
          <button
            type="button"
            onClick={() => scrollByView(1)}
            disabled={edge.end}
            aria-label={nextLabel}
            data-rail-part="next"
            className={arrow}
          >
            <ChevronRight aria-hidden className="size-5" />
          </button>
        )}
      </div>
      {/* Touch widths: it must be obvious there is more. */}
      {overflows && (
        <p
          aria-hidden
          data-rail-part="hint"
          className="flex items-center md:hidden"
        >
          <span className="flex items-center gap-1">
            {Array.from({ length: edge.pages }, (_, i) => (
              <span
                key={i}
                className={cn(
                  "h-1.5 rounded-full transition-[width,background-color] motion-reduce:transition-none",
                  i === edge.page ? "w-4 bg-brand-blue" : "w-1.5 bg-ink-500",
                )}
              />
            ))}
          </span>
        </p>
      )}
    </div>
  );
}
