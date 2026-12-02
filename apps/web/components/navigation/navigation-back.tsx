"use client";

import { useEffect, useRef } from "react";
import { PageBack } from "@/components/app/premium/page-back";
import { focusWhenRendered } from "@/lib/navigation/goal-focus";
import { selectedDashboardGoalFromSearch } from "@/lib/navigation/dashboard-goal";

/** Browser history can be shared with external sites. Only return to a known local entry. */
function hasLocalPreviousPage(): boolean {
  const navigation = (window as Window & {
    navigation?: { currentEntry?: { index: number }; entries(): { index: number; url?: string }[] };
  }).navigation;
  const current = navigation?.currentEntry;
  const previous = current && navigation?.entries().find(entry => entry.index === current.index - 1);
  if (navigation) return !!previous?.url && new URL(previous.url).origin === window.location.origin;
  return history.length > 1 && !!document.referrer && new URL(document.referrer).origin === location.origin;
}

/** Next can finish replacing the page after popstate. Restore the invoking link when it is visible. */
function returnToOpener() {
  const destination = new URL(location.href);
  const category = destination.pathname.endsWith("/dashboard") && selectedDashboardGoalFromSearch(destination.searchParams);
  const categoryOpener = new URL(destination);
  if (category && category !== "menu" && category !== "organization") categoryOpener.searchParams.delete("group");
  window.addEventListener("popstate", () => {
    focusWhenRendered(() => {
      const visibleLinks = Array.from(document.links).filter(link => link.getClientRects().length);
      return visibleLinks.find(link => link.href === destination.href) ??
        visibleLinks.find(link => link.href === categoryOpener.href);
    });
  }, { once: true });
  window.history.back();
}

export function NavigationBack({ href, label, testId }: { href: string; label: string; testId?: string }) {
  const back = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const screen = back.current?.closest("[data-navigation-screen]");
    const entries = screen?.querySelectorAll<HTMLElement>('[data-testid="function-rail"] a[data-rail-card], [data-testid="intent-more-links"] a, [data-testid="mobile-nav-intents"] a, [data-testid="header-goal-choices"] a, [data-menu-pane="places"] a[data-menu-area], [data-menu-pane="company"] a[data-menu-area]');
    const entry = Array.from(entries ?? []).find(link => link.getClientRects().length > 0);
    const paged = screen?.querySelector('[data-rail-part="groups"]');
    if (!paged && entry && (document.activeElement === document.body || document.activeElement?.tagName === "MAIN")) {
      entry.focus({ preventScroll: true });
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      event.preventDefault();
      back.current?.querySelector("a")?.click();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return <span ref={back} className="inline-flex justify-self-start"><PageBack href={href} data-testid={testId} onClick={event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !hasLocalPreviousPage()) return;
    event.preventDefault();
    returnToOpener();
  }}>{label}</PageBack></span>;
}
