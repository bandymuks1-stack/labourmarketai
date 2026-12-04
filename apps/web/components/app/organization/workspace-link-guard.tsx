"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import {
  WorkspaceChangedNotice,
  type WorkspaceNoticeLabels,
} from "@/components/app/organization/workspace-changed-notice";
import { readActiveWorkspaceIdAction } from "@/lib/company/active-workspace-read-action";
import {
  linkedWorkspaceOf,
  workspaceGuardNavigation,
  workspaceGuardView,
} from "@/lib/navigation/workspace-href";

/**
 * THE ONE DESTINATION GUARD for links that name their workspace (`?org=`,
 * lib/navigation/workspace-href.ts). Rendered once by the dashboard layout,
 * AROUND every page: a link made while organization A was active, opened
 * after a switch to B (another tab, a phone, the MCP door), shows the
 * "your workspace changed, open A" notice INSTEAD of the page, so B's data
 * and controls never render under A's link. A link naming an organization
 * that is not (or no longer) one of the person's workspaces says it is
 * unavailable, with the way home, also INSTEAD of the page. No `org`, or a
 * page that answers the param itself → the page as is.
 *
 * Layouts get no `searchParams`, hence a client component. The layout is
 * KEPT across client navigation, so its `activeWorkspaceId` can predate a
 * switch made elsewhere: the guard reads the active workspace again for EVERY
 * navigation that carries a workspace, keyed by the full URL so a filter
 * change re-reads too (`readActiveWorkspaceIdAction`, the one resolver), and
 * compares with that; until it answers, `pending` (a neutral skeleton)
 * renders, nothing actionable. The layout's copy is only the fallback when
 * that read fails. It grants nothing.
 */
export function WorkspaceLinkGuard({
  workspaces,
  activeWorkspaceId,
  labels,
  pending,
  children,
}: {
  readonly workspaces: readonly { readonly id: string; readonly kind: string; readonly name?: string }[];
  readonly activeWorkspaceId: string | null;
  readonly labels: WorkspaceNoticeLabels;
  /** The neutral skeleton shown while this navigation's read is pending. */
  readonly pending: ReactNode;
  readonly children: ReactNode;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const linked = linkedWorkspaceOf(params);
  // One key per full URL (path + query) that needs the comparison; null = nothing to check.
  const navigation = workspaceGuardNavigation(pathname ?? "", params);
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

  const view = workspaceGuardView({ navigation, current, linked, workspaces });
  if (view.kind === "page") return <>{children}</>;
  if (view.kind === "pending") return <>{pending}</>;
  if (view.kind === "replace") {
    return (
      <div data-testid="workspace-link-guard">
        <WorkspaceChangedNotice state="changed" organizationId={view.organizationId} labels={labels} />
      </div>
    );
  }
  return (
    <div data-testid="workspace-link-guard">
      <WorkspaceChangedNotice state="unavailable" labels={labels}
        unavailableDestination={{ href: "/dashboard", label: labels.home }} />
    </div>
  );
}
