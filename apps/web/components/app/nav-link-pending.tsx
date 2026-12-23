"use client";

import { useLinkStatus } from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/**
 * Navigation pending indicator (production-trust-bugs-p0, issue E).
 *
 * Owner production finding: tapping a nav item sometimes "feels slow or like
 * nothing happened" because there was no feedback during the route transition.
 * This renders a small spinner ONLY while the parent `<Link>`'s navigation is
 * actually in flight (`useLinkStatus().pending`), so the feedback is honest —
 * it is never shown for an instant/cached transition. It must be rendered as a
 * descendant of a `next/link` `<Link>` (next-intl's `Link` wraps it), which all
 * dashboard nav items are.
 */
export function NavLinkPending({ className }: { className?: string }) {
  const { pending } = useLinkStatus();
  // The status is announced to screen readers in the reader's language —
  // a phone user on /lt heard "Loading" in English on every tab tap.
  const t = useTranslations("common");
  if (!pending) return null;
  return (
    <span
      role="status"
      aria-label={t("loading")}
      data-testid="nav-link-pending"
      className={cn(
        "inline-block h-3 w-3 animate-spin motion-reduce:animate-none rounded-full border-2 border-current border-r-transparent align-middle",
        className,
      )}
    />
  );
}

/**
 * The same honest `useLinkStatus()` signal for CARD links (the dashboard
 * menu's category cards, the card rail and the premium action cards): a
 * small spinner in the card's top-right corner while ITS navigation is in
 * flight, so a tap answers at once even though signed-in links are never
 * prefetched. Purely visual (`aria-hidden`): the route's loading skeleton and
 * `NavLinkPending` in the header announce the wait. It reads no messages, so
 * it renders under any provider. The card link carries `relative`.
 */
export function LinkPendingMark() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span
      aria-hidden
      data-testid="link-pending-mark"
      className="pointer-events-none absolute right-2 top-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-r-transparent text-brand-blue motion-reduce:animate-none"
    />
  );
}
