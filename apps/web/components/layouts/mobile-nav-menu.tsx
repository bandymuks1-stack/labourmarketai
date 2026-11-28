"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, LogIn, Menu, MessageCircle, X } from "lucide-react";
import { Link } from "@/lib/i18n/navigation";
import { useSignedInHint } from "@/components/layouts/nav-auth-ctas";
import { cn } from "@/lib/utils";
import { PublicIntentFunctions } from "./public-intent-functions";
import { PremiumActionCard } from "@/components/ui/premium-action-card";
import { NAV_CARD_ICONS } from "@/components/navigation/nav-card-icon";
import { FUNCTION_ICONS } from "@/lib/navigation/nav-card-icons";
import { INTENT_ICONS, type NavLeadLink, type RenderedIntent } from "@/components/layouts/intent-icons";

export type MobileNavItem = {
  key: string;
  href: string;
  label: string;
  /** Needs an account: shows the same note as a goal link that does. */
  account?: boolean;
  /** The note for this link when it differs from `accountLabel` (a sign-UP
   *  door says so, not "for signed-in users"). */
  accountNote?: string;
};

/**
 * Mobile disclosure menu for the PUBLIC header (beta foundation audit M1:
 * the six marketing links lived only inside `hidden lg:flex`, so a phone
 * visitor could not reach any marketing page from the header at all).
 *
 * Same popover contract as LocaleSwitcher in the same header row: outside
 * click and Escape close it, every link click closes it (navigation may be
 * a same-page #anchor, so the Link's own onClick is the reliable close
 * signal, not a route change). The trigger is a 44×44px target (h-11 w-11)
 * per the audit's touch-target requirement; Escape returns focus to the
 * trigger so keyboard users are not dropped on a detached element.
 *
 * The link LIST is owned by the server-side SiteNav (single source of truth
 * incl. the /vision publication gate) — this component only renders what it
 * is handed and never hardcodes an href.
 *
 * Premium navigation (owner P0 2026-11-12): the panel opens with the SAME six
 * intents the desktop mega-menu shows (`lib/navigation/public-intents.ts`),
 * each a disclosure that reveals its destinations — the hierarchy is intent →
 * destination on every width, never two different menus. The panel is as wide
 * as the phone allows and scrolls inside itself when the content is taller
 * than the screen.
 */
export function MobileNavMenu({
  items,
  openLabel,
  closeLabel,
  backLabel,
  goalsLabel,
  placesLabel,
  className,
  authSection,
  intents = [],
  lead = [],
  accountLabel = "",
  signUpLabel,
  assistant,
}: {
  items: readonly MobileNavItem[];
  openLabel: string;
  closeLabel: string;
  backLabel: string;
  goalsLabel: string;
  placesLabel: string;
  className?: string;
  /** Server-rendered auth CTAs shown below `sm`, where the header row has no
   *  room for them. Passed in (not built here) so the destinations stay
   *  defined once, in SiteNav. */
  authSection?: ReactNode;
  /** The six public intents, labels resolved on the server. */
  intents?: readonly RenderedIntent[];
  /** The first group (signed-in: home, journal, calendar, messages): direct
   *  links at the top of the menu, before the goals. */
  lead?: readonly NavLeadLink[];
  /** Short note beside links that live inside the signed-in product. */
  accountLabel?: string;
  /** The note on an account link that opens SIGN-UP for a signed-out visitor
   *  (`guestHref`), e.g. "Create a free CV": the existing "Sign up". */
  signUpLabel?: string;
  /** The "ask the assistant" entry — the existing conversation home;
   *  `guestHref` is where a signed-out visitor goes instead (the landing's own
   *  question box, which needs no account), as on the desktop bar. */
  assistant?: { readonly href: string; readonly guestHref: string; readonly label: string };
}) {
  const signedIn = useSignedInHint();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const label = open ? closeLabel : openLabel;
  const shortcuts = intents.flatMap((intent) => intent.links).filter(
    (link) => !link.account && (link.id === "jobs" || link.id === "companyNeed"),
  );
  const otherItems = items.filter((item) => item.account || !shortcuts.some((link) => link.href === item.href));

  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => { setExpanded(null); setOpen((v) => !v); }}
        data-testid="mobile-nav-toggle"
        aria-expanded={open}
        aria-controls="mobile-nav-menu"
        aria-label={label}
        title={label}
        className="inline-flex h-11 w-11 items-center justify-center rounded-control border border-ink-500 text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary"
      >
        {open ? (
          <X className="h-5 w-5" aria-hidden />
        ) : (
          <Menu className="h-5 w-5" aria-hidden />
        )}
      </button>

      {open && (
        <nav
          id="mobile-nav-menu"
          data-testid="mobile-nav-menu"
          aria-label={openLabel}
          className="absolute right-0 z-50 mt-2 max-h-[calc(100dvh-5.5rem)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-xl border border-ink-600 bg-ink-900/95 p-1.5 shadow-xl backdrop-blur-md"
        >
          {/* Rendered verbatim, container and breakpoint included: which
              widths the panel owns the auth CTAs at is SiteNav's decision,
              and duplicating that `sm` here would be a second place to keep
              in sync with the header.

              No onClick close either: AuthCtaLink is a plain <a>, so
              following it is a FULL document navigation that unmounts this
              menu with the rest of the page. A handler would be dead code
              pretending to do work the browser already does.

              It sits ABOVE the secondary links (first-visitor finding
              2026-11-12): on a 360px phone sign in / sign up were below the
              fold of the panel, after five links nobody came for. */}
          {!expanded && authSection}
          {!expanded && shortcuts.length > 0 && (
            <ul className="mb-2 grid grid-cols-2 gap-2">
              {shortcuts.map((link) => (
                <li key={link.id} className="flex min-w-0">
                  <PremiumActionCard
                    href={link.href}
                    label={link.label}
                    icon={NAV_CARD_ICONS[link.id === "jobs" ? FUNCTION_ICONS.jobs : FUNCTION_ICONS.companyNeed]}
                    size="compact"
                    testId={`mobile-nav-item-${link.id}`}
                    onNavigate={() => setOpen(false)}
                  />
                </li>
              ))}
            </ul>
          )}
          {!expanded && lead.length > 0 && (
            <ul data-testid="mobile-nav-lead" className="mb-1.5 border-b border-ink-600 pb-1.5">
              {lead.map((link) => (
                <li key={link.key}>
                  <Link
                    href={link.href}
                    aria-current={link.current ? "page" : undefined}
                    onClick={() => setOpen(false)}
                    className={cn(
                      "flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-ink-800 hover:text-text-primary motion-reduce:transition-none",
                      link.current ? "bg-ink-800 text-text-primary" : "text-text-secondary",
                    )}
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {!expanded && intents.length > 0 && (
            <p className="px-2 py-2 text-sm font-semibold text-text-primary">{goalsLabel}</p>
          )}
          {intents.length > 0 && (
            <ul data-testid="mobile-nav-intents" className={cn("mb-1.5 grid gap-2 border-b border-ink-600 pb-2", expanded ? "grid-cols-1" : "grid-cols-2")}>
              {intents.filter((intent) => !expanded || intent.id === expanded).map((intent) => {
                const Icon = INTENT_ICONS[intent.iconKey];
                const isOpen = expanded === intent.id;
                const regionId = `mobile-intent-${intent.id}`;
                return (
                  <li key={intent.id}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={regionId}
                      data-testid={`mobile-intent-toggle-${intent.id}`}
                      onClick={() => setExpanded(isOpen ? null : intent.id)}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-ink-600 bg-ink-800 px-3 py-3 text-left text-sm font-medium text-text-primary motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                    >
                      {isOpen ? <ArrowLeft aria-hidden className="size-4 shrink-0" /> : <Icon aria-hidden className="size-4 shrink-0 text-brand-blue" />}
                      <span className="min-w-0 flex-1">{isOpen ? backLabel : intent.short}</span>
                      {!isOpen && <ChevronRight aria-hidden className="size-4 shrink-0 text-text-muted" />}
                    </button>
                    {isOpen && (
                      <div id={regionId} className="pt-2">
                        <p className="px-2 pb-2 text-sm font-semibold text-text-primary">{intent.title}</p>
                        <PublicIntentFunctions
                          intent={intent}
                          signedIn={signedIn}
                          accountLabel={accountLabel}
                          signUpLabel={signUpLabel}
                          testIdPrefix="mobile-intent-link"
                          onNavigate={() => setOpen(false)}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {!expanded && otherItems.length > 0 && <p className="px-2 py-2 text-sm font-semibold text-text-primary">{placesLabel}</p>}
          {!expanded && assistant && (
            <Link
              href={signedIn ? assistant.href : assistant.guestHref}
              prefetch={false}
              onClick={() => setOpen(false)}
              data-testid="mobile-nav-assistant"
              className="mb-1.5 flex min-h-11 items-center gap-3 rounded-lg border-b border-ink-600 px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-ink-800"
            >
              <MessageCircle aria-hidden className="h-4 w-4 shrink-0 text-brand-blue" />
              <span className="min-w-0 flex-1">{assistant.label}</span>
            </Link>
          )}
          {!expanded && otherItems.map((item) => (
            <Link
              key={item.key}
              href={item.href}
              prefetch={item.account ? false : undefined}
              onClick={() => setOpen(false)}
              data-testid={`mobile-nav-item-${item.key}`}
              className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-ink-800 hover:text-text-primary"
            >
              {item.label}
              {item.account && (
                <span className="inline-flex shrink-0 items-center gap-1 font-mono text-meta uppercase tracking-label text-text-muted">
                  <LogIn aria-hidden className="h-3.5 w-3.5" />
                  {item.accountNote ?? accountLabel}
                </span>
              )}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
