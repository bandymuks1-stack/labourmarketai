import "server-only";

import type { ReactElement, ReactNode } from "react";

import { WorkspaceChangedNotice } from "@/components/app/organization/workspace-changed-notice";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { linkedWorkspaceState } from "@/lib/navigation/workspace-href";
import { workspaceNoticeLabels } from "@/lib/navigation/workspace-notice-labels";

/**
 * A record a link pointed at could not be read in the ACTIVE workspace. When
 * the link named its organization (`?org=`) and that is another of the
 * person's workspaces, the honest answer is "your workspace changed, open
 * <org>" — never "this feature is not enabled" (audit 2026-12-04 P2). Null
 * when the link named nothing, or named the active workspace: the caller's
 * own answer stands.
 */
export async function linkedWorkspaceNotice(
  rawOrganizationId: unknown,
  options?: { readonly title?: ReactNode; readonly testId?: string },
): Promise<ReactElement | null> {
  const linked = typeof rawOrganizationId === "string" ? rawOrganizationId : null;
  if (!linked) return null;
  const workspace = await getWorkspaceContext();
  const state = linkedWorkspaceState(linked, workspace.workspaces, workspace.activeWorkspaceId,
    workspace.membershipsComplete);
  if (state.kind === "none") return null;
  return (
    <WorkspaceChangedNotice state={state.kind}
      organizationId={state.kind === "changed" ? state.organizationId : undefined}
      labels={await workspaceNoticeLabels()} title={options?.title} testId={options?.testId} />
  );
}
