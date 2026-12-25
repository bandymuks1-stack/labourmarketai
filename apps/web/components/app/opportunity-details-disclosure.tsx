"use client";

import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { recordRecentlyViewedInStorage } from "@/lib/opportunities/recently-viewed";

type Details = { readonly open: boolean; readonly setOpen: (open: boolean) => void; readonly regionId: string };
const DetailsContext = createContext<Details | null>(null);

/**
 * One card whose title and details button open the SAME details. A link that
 * names the card (`#opp-<id>`, from a notification or a saved item) arrives
 * at it already open.
 */
export function OpportunityDetailsScope({ anchorId, children }: { anchorId: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const regionId = useId();
  useEffect(() => {
    const openIfNamed = () => {
      if (window.location.hash === `#${anchorId}`) setOpen(true);
    };
    openIfNamed();
    window.addEventListener("hashchange", openIfNamed);
    return () => window.removeEventListener("hashchange", openIfNamed);
  }, [anchorId]);
  return <DetailsContext.Provider value={{ open, setOpen, regionId }}>{children}</DetailsContext.Provider>;
}

/** The card's title: pressing it opens or closes the card's details. */
export function OpportunityDetailsTitle({
  recentlyViewedId,
  children,
}: {
  recentlyViewedId: string;
  children: ReactNode;
}) {
  const details = useContext(DetailsContext);
  if (!details) return <span className="min-w-0">{children}</span>;
  return (
    <button
      type="button"
      aria-expanded={details.open}
      aria-controls={details.regionId}
      onClick={() => {
        if (!details.open) recordRecentlyViewedInStorage(recentlyViewedId);
        details.setOpen(!details.open);
      }}
      data-testid="opportunity-title-open"
      className={`min-h-11 min-w-0 text-left [overflow-wrap:anywhere] hover:text-brand-blue ${CARD_LINK_CLASS}`}
    >
      {children}
    </button>
  );
}

/**
 * In-card progressive disclosure (Marketplace Precision PR 4). A REAL button
 * with aria-expanded/aria-controls toggling a server-rendered details region.
 * The children are always in the HTML (SSR-complete, crawl/test friendly);
 * only visibility toggles client-side. No data fetching, no fake controls.
 *
 * P2-PR5: when `recentlyViewedId` is set, OPENING the disclosure records that
 * id (plus a timestamp, nothing else) in this device's localStorage for the
 * "Recently viewed" strip — device-local only, never sent to the server.
 */
export function OpportunityDetailsDisclosure({
  showLabel,
  hideLabel,
  testId,
  recentlyViewedId,
  children,
}: {
  showLabel: string;
  hideLabel: string;
  testId?: string;
  recentlyViewedId?: string;
  children: ReactNode;
}) {
  const own = useState(false);
  const ownRegionId = useId();
  const shared = useContext(DetailsContext);
  const [open, setOpen] = shared ? [shared.open, shared.setOpen] : own;
  const regionId = shared?.regionId ?? ownRegionId;
  const onToggle = () => {
    if (!open && recentlyViewedId) recordRecentlyViewedInStorage(recentlyViewedId);
    setOpen(!open);
  };
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={onToggle}
        className="inline-flex w-fit min-h-11 items-center gap-1.5 rounded-md border border-ink-500 px-3 text-support font-medium text-text-primary transition-colors hover:border-brand-blue"
      >
        <span aria-hidden className="font-mono text-meta text-text-muted">
          {open ? "−" : "+"}
        </span>
        {open ? hideLabel : showLabel}
      </button>
      <div id={regionId} hidden={!open} className={open ? "flex flex-col gap-3" : undefined}>
        {children}
      </div>
    </div>
  );
}
