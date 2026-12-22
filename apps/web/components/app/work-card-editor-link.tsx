"use client";

import type { MouseEvent, ReactNode } from "react";

import { Link } from "@/lib/i18n/navigation";
import { WORK_CARD_EDITOR_HREF, WORK_CARD_EDITOR_ID, WORK_CARD_OPEN_EDITOR_EVENT } from "@/lib/worker/work-card-anchor";

/**
 * A stated work fact (availability, place, countries, pay) as the door to the
 * ONE work-card editor: already on this screen → it opens there; otherwise the
 * profile, where the same editor lives, opens on it.
 */
export function WorkCardEditorLink({
  className,
  testid,
  children,
}: {
  readonly className: string;
  readonly testid: string;
  readonly children: ReactNode;
}) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!document.getElementById(WORK_CARD_EDITOR_ID)) return;
    event.preventDefault();
    window.dispatchEvent(new Event(WORK_CARD_OPEN_EDITOR_EVENT));
  };
  return (
    <Link
      href={WORK_CARD_EDITOR_HREF as "/dashboard"}
      onClick={onClick}
      className={className}
      data-testid={testid}
      prefetch={false}
    >
      {children}
    </Link>
  );
}
