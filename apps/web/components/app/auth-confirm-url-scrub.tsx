"use client";

import { useEffect } from "react";

/**
 * The confirm page's address bar carries the mailed one-time `token_hash`.
 * The server already rendered every param into the form's hidden fields, so
 * on the first client render the query is dropped from the URL
 * (`history.replaceState`, no navigation): it no longer sits in the history
 * entry, a copied address or anything that reads `location` later. The page
 * also sends no Referer at all (`Referrer-Policy: no-referrer`), which covers
 * the requests made before this runs. Renders nothing.
 */
export function AuthConfirmUrlScrub() {
  useEffect(() => {
    try {
      if (window.location.search) {
        window.history.replaceState(window.history.state, "", window.location.pathname);
      }
    } catch {
      /* a browser that refuses replaceState keeps the URL; the form still works */
    }
  }, []);
  return null;
}
