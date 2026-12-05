"use client";

import { MessageCircle } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { publicNavigationHref } from "@/lib/navigation/public-intents";
import { cn } from "@/lib/utils";
import { useSignedInHint } from "@/components/layouts/nav-auth-ctas";
import {
  INTENT_ICONS,
  type NavLeadLink,
  type RenderedIntent,
} from "@/components/layouts/intent-icons";

export function IntentMegaMenu({
  intents: allIntents,
  goalsOnPage = false,
  lead = [],
  navLabel,
  assistant,
  more,
  className,
}: {
  intents: readonly RenderedIntent[];
  /** True where the page itself shows the six goals (the landing): the bar
   *  then carries only "More" and the assistant, so the goals appear once. */
  goalsOnPage?: boolean;
  /** The first group: direct links shown before the goals (signed-in: home,
   *  journal, calendar, messages). Shown on every page, also where the goals
   *  are on the page itself. */
  lead?: readonly NavLeadLink[];
  /** Accessible name of the intent navigation. */
  navLabel: string;
  /** Short note beside links that live inside the signed-in product. */
  accountLabel: string;
  /** The note on an account link that opens SIGN-UP for a signed-out visitor
   *  (`guestHref`), e.g. "Create a free CV": the existing "Sign up". */
  signUpLabel?: string;
  /** The "ask the assistant" entry — the existing conversation home.
   *  `guestHref` is where a signed-out visitor goes instead: the landing's
   *  own question box, which needs no account and carries the sentence on. */
  assistant?: { readonly href: string; readonly guestHref: string; readonly label: string };
  /** The secondary links (jobs, pricing, about …) behind one "More". */
  more?: {
    readonly label: string;
    readonly links: ReadonlyArray<{
      readonly key: string;
      readonly href: string;
      readonly label: string;
      /** Needs an account: shows the same note as a goal link that does. */
      readonly account?: boolean;
      /** The note when it differs from `accountLabel` (a sign-UP door). */
      readonly accountNote?: string;
    }>;
  };
  className?: string;
}) {
  const intents = goalsOnPage ? [] : allIntents;
  const signedIn = useSignedInHint();
  return (
    <nav aria-label={navLabel} data-testid="intent-bar" className={cn(className, !goalsOnPage && "border-t border-ink-600/60")}>
      <div
        className={cn(
          "flex items-center gap-1",
          !goalsOnPage && "mx-auto max-w-container px-12",
        )}
      >
        <ul className={cn("flex min-w-0 items-center gap-1", !goalsOnPage && "flex-1")}>
          {lead.map((link, i) => (
            <li
              key={link.key}
              className={cn(
                "shrink-0",
                // A hairline closes the group before the goals / "More".
                i === lead.length - 1 && "mr-1 border-r border-ink-600 pr-2",
              )}
            >
              <Link
                href={link.href}
                aria-current={link.current ? "page" : undefined}
                data-testid={`intent-lead-${link.key}`}
                className={cn(
                  "inline-flex min-h-11 items-center whitespace-nowrap rounded-control px-2 text-sm font-medium transition-colors motion-reduce:transition-none xl:px-3",
                  link.current
                    ? "bg-ink-800 text-text-primary"
                    : "text-text-secondary hover:bg-ink-800/60 hover:text-text-primary",
                )}
              >
                {link.label}
              </Link>
            </li>
          ))}
          {intents.map((intent) => {
            const Icon = INTENT_ICONS[intent.iconKey];
            return (
              <li key={intent.id} className="min-w-0">
                <Link
                  href={publicNavigationHref(intent.id)}
                  data-testid={`intent-toggle-${intent.id}`}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-sm font-medium text-text-secondary hover:bg-ink-800 hover:text-text-primary focus-visible:ring-2 focus-visible:ring-brand-blue xl:px-3"
                >
                  <Icon aria-hidden className="h-4 w-4 shrink-0 text-brand-blue" />
                  <span className="whitespace-nowrap">{intent.short}</span>
                </Link>
              </li>
            );
          })}
          {more && more.links.length > 0 && (
            <li>
              <Link
                href={publicNavigationHref("more")}
                data-testid="intent-toggle-more"
                className="inline-flex min-h-11 min-w-11 items-center rounded-control px-2 text-sm font-medium text-text-secondary hover:bg-ink-800 hover:text-text-primary focus-visible:ring-2 focus-visible:ring-brand-blue xl:px-3"
              >
                <span className="whitespace-nowrap">{more.label}</span>
              </Link>
            </li>
          )}
        </ul>
        {assistant && (
          <Link
            href={signedIn ? assistant.href : assistant.guestHref}
            // The conversation home is behind sign-in: never prefetch it from
            // a public page (a guest would request it on every view).
            prefetch={false}
            data-testid="intent-bar-assistant"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-control px-2.5 text-sm font-medium text-text-primary transition-colors hover:text-brand-blue motion-reduce:transition-none"
          >
            <MessageCircle aria-hidden className="h-4 w-4 text-brand-blue" />
            <span className="sr-only xl:not-sr-only">{assistant.label}</span>
          </Link>
        )}
      </div>

    </nav>
  );
}
