"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * WHICH TAB a URL hash belongs to — or null when the hash names nothing this
 * page splits into tabs, or the reader is already on that tab. Pure, so the
 * decision can be pinned without a browser.
 */
export function tabForHash(
  hash: string,
  tabByAnchor: Readonly<Record<string, string>>,
  current: string,
): string | null {
  if (!hash || hash.length < 2) return null;
  try {
    const anchor = decodeURIComponent(hash.slice(1));
    if (!Object.hasOwn(tabByAnchor, anchor)) return null;
    const tab = tabByAnchor[anchor];
    return tab && tab !== current ? tab : null;
  } catch {
    return null;
  }
}

/**
 * Keeps `#anchor` deep links alive on a page split into `?tab=` blocks
 * (decision 0034). A link written before the split — `/dashboard/profile#capabilities`
 * — names a section that now renders only on its own tab. On load, and on
 * every in-page hash change, this moves the reader to that tab with the same
 * query and the same hash, so the section's own opener and scroll still run.
 */
export function HashTabRedirect({
  tabByAnchor,
  current,
  param = "tab",
}: {
  tabByAnchor: Readonly<Record<string, string>>;
  current: string;
  param?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    const apply = (hash: string = window.location.hash, search: string = window.location.search) => {
      const tab = tabForHash(hash, tabByAnchor, current);
      if (!tab) return;
      const query = new URLSearchParams(search);
      query.set(param, tab);
      router.replace(`${pathname}?${query.toString()}${hash}`);
    };
    apply();
    const onHashChange = () => apply();
    // A router link to a section of the page already open changes the address
    // through `history.pushState`, which never fires `hashchange` — so the tap
    // itself is the signal, as in `DetailsHashOpener`. A link that names its
    // own tab needs no help.
    const onLinkClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || !link.hash) return;
      if (link.target && link.target !== "_self") return;
      if (link.origin !== window.location.origin || link.pathname !== window.location.pathname) return;
      if (new URLSearchParams(link.search).has(param)) return;
      apply(link.hash, link.search || window.location.search);
    };
    window.addEventListener("hashchange", onHashChange);
    document.addEventListener("click", onLinkClick);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("click", onLinkClick);
    };
  }, [router, pathname, tabByAnchor, current, param]);
  return null;
}
