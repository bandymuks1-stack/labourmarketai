"use client";

import { useMemo, useSyncExternalStore } from "react";

/**
 * The page's query string, read WITHOUT `useSearchParams()` (speed P0,
 * 2026-11-12).
 *
 * `useSearchParams()` on a prerendered page makes Next leave the whole
 * component out of the server HTML. The login form read four optional
 * parameters that way, so the page arrived with no form at all: the form
 * appeared only after every script had loaded and run (6.9 s in the mobile
 * lab), and pushed the consent banner down when it did (layout shift 0.154).
 *
 * The server and first hydration render have no query snapshot yet. A real
 * browser snapshot can be empty, so keep that distinct from the pending state.
 * The form renders immediately, but query-dependent links must wait.
 */
function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

const readClient = (): string => window.location.search;
const readServer = (): null => null;

export function useUrlQuery() {
  const search = useSyncExternalStore<string | null>(subscribe, readClient, readServer);
  const searchParams = useMemo(() => new URLSearchParams(search ?? ""), [search]);
  return { searchParams, ready: search !== null };
}
