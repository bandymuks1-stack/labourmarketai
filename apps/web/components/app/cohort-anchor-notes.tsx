"use client";

import { useSyncExternalStore } from "react";

/**
 * Lines the programmes view shows only to someone who arrived through a link
 * to ONE group's join requests (`#cohort-join-requests-<id>`, the brief's
 * door). The fragment never reaches the server, so the page cannot decide
 * this while rendering; these read it in the browser.
 */
export const COHORT_JOIN_REQUESTS_ANCHOR_PREFIX = "cohort-join-requests-";

function fragmentId(hash: string): string | null {
  if (hash.length < 2) return null;
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return null;
  }
}

/** The URL fragment names exactly this anchor. */
export function hashTargets(hash: string, anchorId: string): boolean {
  return fragmentId(hash) === anchorId;
}

/** The URL fragment names a group's request list that this view does not render (archived, or gone). */
export function hashTargetsMissingCohort(hash: string, renderedAnchorIds: readonly string[]): boolean {
  const id = fragmentId(hash);
  return id !== null && id.startsWith(COHORT_JOIN_REQUESTS_ANCHOR_PREFIX) && !renderedAnchorIds.includes(id);
}

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/** The URL fragment, "" while rendering on the server. */
function useLocationHash(): string {
  return useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash,
    () => "",
  );
}

/** "No join requests are waiting" on the one group the link named, and nowhere else. */
export function TargetedCohortNote({
  anchorId,
  text,
  testId,
}: {
  readonly anchorId: string;
  readonly text: string;
  readonly testId: string;
}) {
  const hash = useLocationHash();
  if (!hashTargets(hash, anchorId)) return null;
  return (
    <p className="text-meta text-text-muted" data-testid={testId}>
      {text}
    </p>
  );
}

/** The link named a group this view no longer shows: said once, above the list. */
export function MissingCohortNote({
  renderedAnchorIds,
  text,
}: {
  readonly renderedAnchorIds: readonly string[];
  readonly text: string;
}) {
  const hash = useLocationHash();
  if (!hashTargetsMissingCohort(hash, renderedAnchorIds)) return null;
  return (
    <p className="text-xs leading-relaxed text-text-muted" data-testid="institution-programs-group-unavailable">
      {text}
    </p>
  );
}
