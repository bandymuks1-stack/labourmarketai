import "server-only";

import type { ReactElement } from "react";

import { WorkspaceChangedNotice } from "@/components/app/organization/workspace-changed-notice";
import { orgLinkRecoveryOrganization } from "@/lib/auth/org-link-recovery";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import {
  linkedWorkspaceParam,
  linkedWorkspaceState,
  pageWorkspaceParam,
  renderedWorkspaceOf,
  workspaceLinkGateApplies,
  workspaceParamOf,
} from "@/lib/navigation/workspace-href";
import { workspaceNoticeLabels } from "@/lib/navigation/workspace-notice-labels";

/** A page's `searchParams` prop as Next gives it (a promise), or already read. */
type SearchParamsInput = unknown;

function searchParamsOf(raw: unknown): URLSearchParams {
  const params = new URLSearchParams();
  if (!raw || typeof raw !== "object") return params;
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string") params.append(name, value);
    else if (Array.isArray(value)) for (const v of value) if (typeof v === "string") params.append(name, v);
  }
  return params;
}

/**
 * THE ONE DESTINATION GATE for links that name their workspace (`?org=`,
 * lib/navigation/workspace-href.ts) — PR #4014 round 4.
 *
 * Called by every organization-scoped page (`isOrganizationScopedDestination`)
 * as its FIRST await, before any data read, in the SAME request as the page's
 * own reads: it compares the link's organization with the active workspace
 * from the same request-cached `getWorkspaceContext()` the page then reads.
 * There is no second request and no layout copy that can predate a switch
 * made in another tab, on a phone or through MCP, so nothing can race.
 *
 * Answers null (render the page) when the link names nothing, names the active
 * workspace, or the page answers the param itself
 * (`WORKSPACE_PARAM_SELF_HANDLED`). Otherwise it answers the element the page
 * returns INSTEAD of itself: "your workspace changed, open <org>" (another of
 * the person's organizations; the membership-checked switch revalidates the
 * layout, so this same page re-renders under that workspace), "unavailable"
 * with the way home, or — when the membership list could not be read in full
 * (`membershipsComplete === false`) — "try again", never "unavailable".
 *
 * `roleGate` (company pages): the page's own role refusal runs BEFORE the
 * notice, except in the one admitted recovery case — a `?org=` link naming an
 * organization the person governs (`orgLinkRecoveryOrganization`, the same
 * rule the dashboard layout admits by). It grants nothing.
 */
export async function workspaceLinkGate(
  path: string,
  searchParams: SearchParamsInput,
  options?: { readonly roleGate?: () => Promise<unknown> },
): Promise<ReactElement | null> {
  const params = searchParamsOf(await searchParams);
  if (!workspaceLinkGateApplies(path, params)) return null;
  const workspace = await getWorkspaceContext();
  // ONE parse (round 14): a repeated `org` names no workspace — "unavailable",
  // never the first value over a page that would read unscoped.
  const linked = linkedWorkspaceParam(params);
  const state = linked.kind === "invalid"
    ? { kind: "unavailable" as const }
    : linkedWorkspaceState(linked.kind === "one" ? linked.id : null, workspace.workspaces,
      workspace.activeWorkspaceId, workspace.membershipsComplete);
  if (state.kind === "none") return null;
  if (options?.roleGate && orgLinkRecoveryOrganization({ path, search: params.toString(), workspace }) === null) {
    await options.roleGate();
  }
  const labels = await workspaceNoticeLabels();
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-4" data-testid="workspace-link-guard">
      {state.kind === "changed" ? (
        <WorkspaceChangedNotice state="changed" organizationId={state.organizationId} labels={labels} />
      ) : state.kind === "read-failed" ? (
        <WorkspaceChangedNotice state="read-failed" labels={labels} />
      ) : (
        <WorkspaceChangedNotice state="unavailable" labels={labels}
          unavailableDestination={{ href: "/dashboard", label: labels.home }} />
      )}
    </div>
  );
}

/**
 * A PAGE THAT READS `org` ITSELF, OPENED WITH IT REPEATED (PR #4014 round
 * 15). The destination gate stays silent on a self-handled page, so such a
 * page parses `org` itself ({@link pageWorkspaceParam}); a repeated value
 * (`?org=A&org=B`) names no workspace. The page returns this "unavailable"
 * notice INSTEAD of itself — before any read, never the active workspace's
 * data. Null when the param is absent or given once. `names`: the params the
 * page reads (default `org`).
 */
export async function repeatedWorkspaceParamNotice(
  searchParams: SearchParamsInput,
  names?: readonly string[],
): Promise<ReactElement | null> {
  if (pageWorkspaceParam(await searchParams, names).kind !== "invalid") return null;
  const labels = await workspaceNoticeLabels();
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-4" data-testid="workspace-link-guard">
      <WorkspaceChangedNotice state="unavailable" labels={labels}
        unavailableDestination={{ href: "/dashboard", label: labels.home }} />
    </div>
  );
}

/**
 * The workspace an organization page's in-page links bind to
 * (`keepWorkspaceParam`, PR #4014 round 8): the page's URL `org` (the gate
 * above already compared it with the active workspace), else the active
 * organization workspace the page rendered for — read from the SAME
 * request-cached `getWorkspaceContext()` the page's own reads use, so it is
 * the workspace of this render, never a later one. Personal binds nothing.
 */
export async function pageWorkspaceOf(searchParams: SearchParamsInput): Promise<string | null> {
  const fromUrl = workspaceParamOf(await searchParams);
  if (fromUrl) return fromUrl;
  const workspace = await getWorkspaceContext();
  return renderedWorkspaceOf(null, workspace.activeWorkspaceId);
}

/**
 * THE ORGANIZATION A PAGE'S READS ARE SCOPED TO (PR #4014 round 10): only
 * when its link NAMED one (`org`) and that is the active organization
 * workspace of this request (the gate above answered every other case) — the
 * active id, as the resolver spells it. A bare link → null: the page keeps
 * its unscoped reads (a personal calendar spans every organization).
 */
export async function linkedReadScopeOf(searchParams: SearchParamsInput): Promise<string | null> {
  const fromUrl = workspaceParamOf(await searchParams);
  if (!fromUrl) return null;
  const workspace = await getWorkspaceContext();
  const active = renderedWorkspaceOf(null, workspace.activeWorkspaceId);
  return active && active.toLowerCase() === fromUrl.toLowerCase() ? active : null;
}
