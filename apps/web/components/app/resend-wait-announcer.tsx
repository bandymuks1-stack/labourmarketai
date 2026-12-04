"use client";

import { useState } from "react";

/**
 * The wait a "send again" control counts down, for screen readers. The visible
 * countdown changes every second and is hidden from assistive technology
 * (`aria-hidden`); this polite live region changes only twice: the wait as it
 * started, and the moment another link can be requested.
 */
export function announcedWaitSeconds(start: number, cooldown: number): number {
  if (cooldown <= 0) return 0;
  return start > 0 ? start : cooldown;
}

export function ResendWaitAnnouncer({
  cooldown,
  waitText,
  readyText,
}: {
  cooldown: number;
  waitText: (seconds: number) => string;
  readyText: string;
}) {
  // The wait as it started; reset when it is over (derived state, set while
  // rendering as React allows).
  const [start, setStart] = useState(cooldown > 0 ? cooldown : 0);
  const next = announcedWaitSeconds(start, cooldown);
  if (next !== start) setStart(next);
  return (
    <span className="sr-only" aria-live="polite" data-testid="resend-wait-announcer">
      {next > 0 ? waitText(next) : readyText}
    </span>
  );
}
