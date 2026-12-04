"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import {
  WorkspaceChangedNotice,
  type WorkspaceNoticeLabels,
} from "@/components/app/organization/workspace-changed-notice";
import { readActiveWorkspaceIdAction } from "@/lib/company/active-workspace-read-action";
import {
  dashboardPathOf,
  linkedWorkspaceOf,
  linkedWorkspaceState,
  pageHandlesWorkspaceParam,
} from "@/lib/navigation/workspace-href";

/**
 * THE ONE DESTINATION GUARD for links that name their workspace (`?org=`,
 * lib/navigation/workspace-href.ts). Rendered once by the dashboard layout,
 * above every page: a link made while organization A was active, opened after
 * a switch to B (another tab, a phone, the MCP door), says so and offers to
 * open A instead of silently showing B's data under A's words. A link naming
 * an organization that is not one of the person's workspaces says it is
 * unavailable. Pages that answer the param themselves are skipped, so the
 * notice never shows twice.
 *
 * Layouts get no `searchParams`, hence a client component. The layout is
 * KEPT across client navigation, so its `activeWorkspaceId` can predate a
 * switch made elsewhere: the guard reads the active workspace again for each
 * navigation that carries a workspace (`readActiveWorkspaceIdAction`, the one
 * resolver) and compares with that. The layout's copy is only the fallback
 * when that read fails. It grants nothing.
 */
export function WorkspaceLinkGuard({
  workspaces,
  activeWorkspaceId,
  labels,
}: {
  readonly workspaces: readonly { readonly id: string; readonly kind: string; readonly name?: string }[];
  readonly activeWorkspaceId: string | null;
  readonly labels: WorkspaceNoticeLabels;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const path = dashboardPathOf(pathname ?? "");
  const linked = linkedWorkspaceOf(params);
  // One key per navigation that needs the comparison; null = nothing to check.
  const navigation = path && linked && !pageHandlesWorkspaceParam(path, params)
    ? `${pathname}?${params.toString()}`
    : null;
  const [current, setCurrent] = useState<{ readonly navigation: string; readonly active: string | null } | null>(null);

  useEffect(() => {
    if (!navigation) return;
    let live = true;
    readActiveWorkspaceIdAction().then(
      (read) => {
        if (live) setCurrent({ navigation, active: read.ok ? read.activeWorkspaceId : activeWorkspaceId });
      },
      () => {
        if (live) setCurrent({ navigation, active: activeWorkspaceId });
      },
    );
    return () => {
      live = false;
    };
  }, [navigation, activeWorkspaceId]);

  // Until this navigation's read answers, say nothing rather than compare
  // with a layout value that may be stale.
  if (!navigation || current?.navigation !== navigation) return null;
  const state = linkedWorkspaceState(linked, workspaces, current.active);
  if (state.kind === "none") return null;
  return (
    <div className="mb-4" data-testid="workspace-link-guard">
      <WorkspaceChangedNotice
        state={state.kind}
        organizationId={state.kind === "changed" ? state.organizationId : undefined}
        labels={labels}
      />
    </div>
  );
}
