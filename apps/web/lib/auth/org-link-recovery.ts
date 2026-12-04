import { ORG_LINK_RECOVERY_PATHS, routeRequirement } from "@/lib/auth/role-gated-routes";
import { workspaceGovernsOrganization, type ActiveWorkspaceLike } from "@/lib/company/organization-authority";
import { WORKSPACE_PARAM, workspaceLinkGateApplies } from "@/lib/navigation/workspace-href";

/**
 * WORKSPACE RECOVERY FOR A COMPANY LINK (PR #4014 round 3) — the ONE rule the
 * dashboard layout gate and the company page gate share.
 *
 * A `?org=A` link to any company page, opened by a manager whose access to A
 * is a governance membership (no `profile_roles.company`) while another
 * workspace is active, used to meet the role refusal before anything could
 * say "your workspace changed, open A". It now reaches the page, whose
 * server-side gate (`workspaceLinkGate`, round 4) shows that switch INSTEAD
 * of the page, in the same request. The rule admits only when ALL
 * hold, and otherwise answers null — the refusal is then exactly as before:
 *  - the path is a company-gated route;
 *  - the request names `org` (no `org` → unchanged behaviour);
 *  - the person GOVERNS that organization in their own validated workspace
 *    list (`workspaceGovernsOrganization`) — an employee-only membership or an
 *    organization that is not theirs never qualifies;
 *  - it is not the active workspace (then the ordinary gate already decides);
 *  - something replaces the page until the switch: the page's gate compares
 *    this request (`workspaceLinkGateApplies`, not a page that answers the
 *    param itself), or the page recovers before its own gate
 *    (`ORG_LINK_RECOVERY_PATHS`).
 *
 * It opens nothing: the switch it leads to is the existing membership-checked
 * one, and the page's data is never rendered under it. Pure.
 */
export function orgLinkRecoveryOrganization(input: {
  /** Locale-stripped dashboard path (the middleware's path header). */
  readonly path: string | null | undefined;
  /** The request's query string, with or without the leading `?`. */
  readonly search: string | null | undefined;
  readonly workspace: ActiveWorkspaceLike;
}): string | null {
  const { path, search, workspace } = input;
  if (!path || !search) return null;
  const requirement = routeRequirement(path);
  if (requirement?.kind !== "role" || requirement.role !== "company") return null;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const named = params.get(WORKSPACE_PARAM)?.trim();
  if (!named) return null;
  if (!workspaceGovernsOrganization(workspace, named)) return null;
  if (named.toLowerCase() === workspace.activeWorkspaceId.toLowerCase()) return null;
  const replaced = ORG_LINK_RECOVERY_PATHS.includes(path) || workspaceLinkGateApplies(path, params);
  return replaced ? named : null;
}
