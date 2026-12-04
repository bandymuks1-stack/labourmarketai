"use client";

import { useEffect, useState } from "react";

/**
 * The wait a "send again" control counts down, for screen readers. The visible
 * countdown changes every second and is hidden from assistive technology
 * (`aria-hidden`); this polite live region says the wait once, as it started.
 * With no wait it is empty: the "send again" button itself is on screen, and
 * repeating its label in a live region would only read it twice.
 */
export function announcedWaitSeconds(start: number, cooldown: number): number {
  if (cooldown <= 0) return 0;
  return start > 0 ? start : cooldown;
}

/** What the live region holds: nothing until it is in the page (a region
 *  whose text arrives together with it is not announced by every screen
 *  reader), nothing without a wait, otherwise the wait as it started. */
export function announcerText(
  live: boolean,
  seconds: number,
  waitText: (seconds: number) => string,
): string {
  return live && seconds > 0 ? waitText(seconds) : "";
}

/** How long the empty region is in the page before its text is set. */
export const LIVE_REGION_SETTLE_MS = 100;

export function ResendWaitAnnouncer({
  cooldown,
  waitText,
}: {
  cooldown: number;
  waitText: (seconds: number) => string;
}) {
  // The wait as it started; reset when it is over (derived state, set while
  // rendering as React allows).
  const [start, setStart] = useState(cooldown > 0 ? cooldown : 0);
  const next = announcedWaitSeconds(start, cooldown);
  if (next !== start) setStart(next);
  // Mounted empty, then given its text, so the start of the wait is a change
  // the screen reader announces.
  const [live, setLive] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setLive(true), LIVE_REGION_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <span className="sr-only" aria-live="polite" data-testid="resend-wait-announcer">
      {announcerText(live, next, waitText)}
    </span>
  );
}
