"use client";

import { usePathname, useSearchParams } from "next/navigation";

import {
  WorkspaceChangedNotice,
  type WorkspaceNoticeLabels,
} from "@/components/app/organization/workspace-changed-notice";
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
 * Layouts get no `searchParams`, hence a client component. It reads only the
 * memberships the layout already resolved; it grants nothing.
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
  if (!path || pageHandlesWorkspaceParam(path, params)) return null;
  const state = linkedWorkspaceState(linkedWorkspaceOf(params), workspaces, activeWorkspaceId);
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
