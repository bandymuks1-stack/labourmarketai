import "server-only";

import type { ReactElement, ReactNode } from "react";

import { WorkspaceChangedNotice } from "@/components/app/organization/workspace-changed-notice";
import { orgLinkRecoveryApplies } from "@/lib/auth/org-link-recovery";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { linkedWorkspaceState } from "@/lib/navigation/workspace-href";
import { normalizeWorkspaceParam } from "@/lib/navigation/workspace-id";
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

/**
 * OFFER NOTICE RECOVERY BEFORE THE ROLE GATE (PR #4014 round 14) — People
 * and Partners. An offer notice link (`?offerNotice=…&org=A`) skips the
 * destination gate (the page answers `org` itself), so a manager whose access
 * to A is a governance membership (no `profile_roles.company`) while another
 * workspace is active met the role refusal before anything said "open A".
 * Now, ONLY when the link names (once) an organization the person governs —
 * or whose governance is unknown because the membership list is incomplete —
 * and it is not the active workspace (`orgLinkRecoveryApplies`, the rule the
 * dashboard layout admits by), the page renders this switch instead of
 * itself; the switch revalidates the same URL, so the offer link is kept.
 * Null otherwise: the caller's role gate then runs exactly as before. It
 * grants nothing.
 */
export async function offerNoticeWorkspaceRecovery(
  rawOrganizationId: unknown,
  options?: { readonly title?: ReactNode; readonly testId?: string },
): Promise<ReactElement | null> {
  const named = normalizeWorkspaceParam(rawOrganizationId);
  if (!named) return null;
  const workspace = await getWorkspaceContext();
  if (!orgLinkRecoveryApplies(workspace, named)) return null;
  return linkedWorkspaceNotice(named, options);
}
