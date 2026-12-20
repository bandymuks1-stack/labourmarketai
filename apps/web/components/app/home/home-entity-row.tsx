"use client";

import type { ReactNode } from "react";

import { useWorldStateOptional } from "@/components/app/world-state/world-state-provider";
import { Link } from "@/lib/i18n/navigation";
import { sameEntity, type EntityRef } from "@/lib/world-state/world-state";

/**
 * ONE NAMED OPPORTUNITY ON THE HOME — opened in the workspace, not on a page.
 *
 * The home names up to three opportunities. Inside the workspace (the opening
 * brief renders inside World State) a row is a button that selects its entity
 * — a platform need as the worker's `job`, an imported ad as its `vacancy` —
 * and the Context Panel shows it, the address unchanged. That is the same
 * transition the find-work result's rows make.
 *
 * WITHOUT WORLD STATE (the home rendered on its own) the row is the identical
 * link it always was, never prefetched (home policy). A row with no entity of
 * its own (an ad that carries no store id) is that link too.
 */
export function HomeEntityRow({
  entity,
  href,
  className,
  testId,
  band,
  children,
}: {
  entity: EntityRef | null;
  href: string;
  className: string;
  testId: string;
  band: string;
  children: ReactNode;
}) {
  const world = useWorldStateOptional();
  if (world && entity) {
    const selected = sameEntity(world.state.activeEntity, entity);
    return (
      <button
        type="button"
        onClick={() => world.openEntity(entity)}
        aria-pressed={selected}
        data-testid={testId}
        data-band={band}
        className={`w-full text-left ${className}`}
      >
        {children}
      </button>
    );
  }
  return (
    <Link href={href as "/dashboard"} data-testid={testId} data-band={band} className={className} prefetch={false}>
      {children}
    </Link>
  );
}
