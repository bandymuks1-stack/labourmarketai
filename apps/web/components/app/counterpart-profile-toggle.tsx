"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { IdCard } from "lucide-react";

import { MobileSheet } from "@/components/ui/MobileSheet";

/**
 * Opens the request initiator's professional identity from the thread header
 * (owner decision 2026-12-07: ONE feature on the existing identity layer, no
 * new popup surface). It owns only "open or closed":
 *
 *   desktop (md+)  the identity unfolds INLINE under the header row;
 *   phones         the same identity inside the existing MobileSheet.
 *
 * Nothing navigates, so the messages and an unsent draft in the composer stay
 * exactly as they are. `children` is the server-composed PersonIdentityCard;
 * this component never reads and never receives anything the server read did
 * not already limit to professional facts.
 */
const NARROW = "(max-width: 767px)";

export function CounterpartProfileToggle({
  openLabel,
  title,
  closeLabel,
  state,
  children,
}: {
  readonly openLabel: string;
  /** The MobileSheet title (phones). */
  readonly title: string;
  readonly closeLabel: string;
  readonly state: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const regionId = useId();

  useEffect(() => {
    // jsdom (the render guards) has no matchMedia: stay on the inline form.
    const mq = window.matchMedia?.(NARROW);
    if (!mq) return;
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={narrow ? undefined : regionId}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-ink-500 px-3 py-1.5 text-xs font-medium text-brand-blue transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue md:min-h-9"
        data-testid="counterpart-profile-open"
        data-state={state}
      >
        <IdCard className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {openLabel}
      </button>
      {open && !narrow ? (
        <div id={regionId} className="w-full basis-full pt-2" data-testid="counterpart-profile-inline">
          {children}
        </div>
      ) : null}
      <MobileSheet open={open && narrow} onClose={() => setOpen(false)} title={title} closeLabel={closeLabel}>
        <div data-testid="counterpart-profile-mobile">{children}</div>
      </MobileSheet>
    </>
  );
}
