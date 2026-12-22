"use client";

import { useEffect } from "react";

const APP_PATH = /^\/[a-z]{2}\/(dashboard|cv)(\/|$)/;

/**
 * A browser writes every link into the PDF it prints. The person's own CV
 * links to their private pages, so those addresses are taken off for the
 * printed copy and put back right after.
 */
export function PrintWithoutAppLinks() {
  useEffect(() => {
    let taken: [HTMLAnchorElement, string][] = [];
    const restore = () => {
      for (const [link, href] of taken) link.setAttribute("href", href);
      taken = [];
    };
    const take = () => {
      restore();
      for (const link of document.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        const href = link.getAttribute("href");
        if (!href || href.startsWith("#") || link.origin !== window.location.origin || !APP_PATH.test(link.pathname)) continue;
        taken.push([link, href]);
        link.removeAttribute("href");
      }
    };
    window.addEventListener("beforeprint", take);
    window.addEventListener("afterprint", restore);
    return () => {
      restore();
      window.removeEventListener("beforeprint", take);
      window.removeEventListener("afterprint", restore);
    };
  }, []);
  return null;
}
