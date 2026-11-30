"use client";

import type { ReactNode } from "react";
import { Menu } from "lucide-react";
import { Link } from "@/lib/i18n/navigation";
import { usePathname } from "next/navigation";
import { isWorkerIntakePath } from "@/lib/marketing/worker-profile-door";
import { publicNavigationHref } from "@/lib/navigation/public-intents";
import { useSignedInHint } from "@/components/layouts/nav-auth-ctas";
import { PremiumActionCard } from "@/components/ui/premium-action-card";
import { FUNCTION_ICONS } from "@/lib/navigation/nav-card-icons";
import { NAV_CARD_ICONS } from "@/components/navigation/nav-card-icon";
import { INTENT_ICONS, type NavLeadLink, type RenderedIntent } from "@/components/layouts/intent-icons";
import { cn } from "@/lib/utils";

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

export function MobileNavMenu({
  items,
  openLabel,
  goalsLabel,
  placesLabel,
  className,
  directory,
  lead = [],
  authSection,
  intents = [],
  accountLabel = "",
  assistant,
}: {
  items: readonly MobileNavItem[];
  openLabel: string;
  closeLabel: string;
  backLabel: string;
  goalsLabel: string;
  placesLabel: string;
  directory?: "menu" | "more";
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
  const pathname = usePathname();
  const menuHref = publicNavigationHref("menu") + (isWorkerIntakePath(pathname) ? "?from=worker-intake" : "");
  if (!directory) return (
    <Link href={menuHref} aria-label={openLabel} title={openLabel}
      data-testid="mobile-nav-toggle"
      className={cn("inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-ink-500 text-text-secondary focus-visible:ring-2 focus-visible:ring-brand-blue", className)}>
      <Menu aria-hidden className="size-5" />
    </Link>
  );
  const shortcuts = directory === "menu" ? intents.flatMap((intent) => intent.links).filter(
    (link) => !link.account && (link.id === "jobs" || link.id === "companyNeed"),
  ) : [];
  const otherItems = items.filter((item) => item.account || !shortcuts.some((link) => link.href === item.href));
  return (
    <nav data-testid="mobile-nav-menu" aria-label={directory === "more" ? placesLabel : openLabel} className="grid gap-5">
      {directory === "menu" && <>
        {authSection}
        {lead.length > 0 && <ul data-testid="mobile-nav-lead" className="grid gap-2 sm:grid-cols-2">
          {lead.map(link => <li key={link.key}><Link href={link.href} aria-current={link.current ? "page" : undefined} className="flex min-h-11 items-center px-3 text-text-primary">{link.label}</Link></li>)}
        </ul>}
        <ul className="grid grid-cols-2 gap-2">
          {shortcuts.map((link) => (
            <li key={link.id} className="flex min-w-0">
              <PremiumActionCard href={link.href} label={link.label}
                icon={NAV_CARD_ICONS[link.id === "jobs" ? FUNCTION_ICONS.jobs : FUNCTION_ICONS.companyNeed]}
                testId={`mobile-nav-item-${link.id}`} />
            </li>
          ))}
        </ul>
        <h2 className="font-display text-lg font-semibold">{goalsLabel}</h2>
        <ul data-testid="mobile-nav-intents" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {intents.map((intent) => (
            <li key={intent.id} className="flex min-w-0">
              <PremiumActionCard size="compact" href={publicNavigationHref(intent.id)} icon={INTENT_ICONS[intent.iconKey]}
                label={intent.short} testId={`mobile-intent-toggle-${intent.id}`} />
            </li>
          ))}
        </ul>
        <h2 className="font-display text-lg font-semibold">{placesLabel}</h2>
      </>}
      <ul data-testid={directory === "more" ? "intent-more-links" : undefined} className="grid gap-1 sm:grid-cols-2">
        {assistant && <li><Link href={signedIn ? assistant.href : assistant.guestHref} prefetch={false}
          data-testid="mobile-nav-assistant" className="inline-flex min-h-11 items-center rounded-lg px-3 text-text-primary underline">{assistant.label}</Link></li>}
        {otherItems.map((item) => (
          <li key={item.key}><Link href={item.href} prefetch={item.account ? false : undefined}
            data-testid={`mobile-nav-item-${item.key}`} className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-text-primary hover:bg-ink-800 focus-visible:ring-2 focus-visible:ring-brand-blue">
            {item.label}{item.account && <span className="text-xs text-text-secondary">{item.accountNote ?? accountLabel}</span>}
          </Link></li>
        ))}
      </ul>
    </nav>
  );
}
