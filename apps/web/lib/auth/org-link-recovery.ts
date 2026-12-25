import { ORG_LINK_RECOVERY_PATHS, routeRequirement } from "@/lib/auth/role-gated-routes";
import { workspaceGovernsOrganization, type ActiveWorkspaceLike } from "@/lib/company/organization-authority";
import { memberReviewModeOf } from "@/lib/journal/review-scope";
import { WORKSPACE_PARAM, workspaceIdByLegacyName, workspaceLinkGateApplies } from "@/lib/navigation/workspace-href";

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
 *    (`ORG_LINK_RECOVERY_PATHS`, or People in its member review mode,
 *    `pageRecoversBeforeRoleGate`).
 *
 * It opens nothing: the switch it leads to is the existing membership-checked
 * one, and the page's data is never rendered under it. Pure.
 *
 * UNKNOWN IS NOT A NO (PR #4014 round 6, decision 0022): when the membership
 * list could not be read in full (`membershipsComplete === false`) and the
 * named organization is not in it, governance is unknown — the layout must
 * not refuse before the page's gate can say "try again". Such a request is
 * admitted to the same replacing gate, which renders the read-failed notice
 * and nothing of the page. A COMPLETE list that does not show the person
 * governing the organization is refused exactly as before, and an
 * organization listed with an employee-only membership never qualifies.
 */
export function linkedOrganizationAdmissible(
  workspace: ActiveWorkspaceLike & { readonly membershipsComplete?: boolean },
  named: string,
): boolean {
  if (workspaceGovernsOrganization(workspace, named)) return true;
  if (workspace.membershipsComplete !== false) return false;
  const wanted = named.toLowerCase();
  return !workspace.workspaces.some((w) => w.kind === "organization" && w.id.toLowerCase() === wanted);
}

/** The history page: older bookmarks name the organization by NAME (round
 *  10), so its `org` is resolved the way the page resolves it. */
const HISTORY_PATH = "/dashboard/company/history";

/**
 * The organization a link's `org` names, as the destination reads it: the
 * history page resolves a legacy NAME among the person's own workspaces
 * (`workspaceIdByLegacyName`, exact and unambiguous only); every other value
 * is taken as written. Pure.
 */
export function linkedOrganizationOf(
  path: string,
  raw: string,
  workspace: ActiveWorkspaceLike,
): string {
  return (path === HISTORY_PATH ? workspaceIdByLegacyName(raw, workspace.workspaces) : null) ?? raw;
}

/**
 * A link that names an organization the person governs (or whose governance
 * is unknown) other than the active workspace — the recovery case, the same
 * test the layout admits by. Pure.
 */
export function orgLinkRecoveryApplies(
  workspace: ActiveWorkspaceLike & { readonly membershipsComplete?: boolean },
  named: string | null | undefined,
): boolean {
  if (!named) return false;
  if (!linkedOrganizationAdmissible(workspace, named)) return false;
  return named.toLowerCase() !== workspace.activeWorkspaceId.toLowerCase();
}

/** `/dashboard/company/people/<personId>` — the historical person card. */
const HISTORICAL_PERSON_CARD = /^\/dashboard\/company\/people\/[^/]+$/;

/** Company pages whose offer notice recovers before the role gate (round 14). */
export const OFFER_NOTICE_RECOVERY_PATHS: readonly string[] = ["/dashboard/company/people", "/dashboard/company/partners"];

/** A param given exactly once (a repeated one reads as no value, as the page reads it). */
function single(params: URLSearchParams, name: string): string | null {
  const all = params.getAll(name);
  return all.length === 1 ? all[0]! : null;
}

/**
 * Company pages that answer a `?org=` link THEMSELVES, before their own role
 * gate: the paths that do so in every mode (`ORG_LINK_RECOVERY_PATHS`), and
 * People in EXACTLY its member review mode (PR #4014 round 8) — the mode the
 * destination gate skips (`WORKSPACE_PARAM_SELF_HANDLED`), whose own
 * `ReviewWorkspaceRecovery` runs before `requireRoleOrRedirect` under this
 * same rule. Pure.
 */
export function pageRecoversBeforeRoleGate(path: string, params: URLSearchParams): boolean {
  if (ORG_LINK_RECOVERY_PATHS.includes(path)) return true;
  // The historical person card (round 12) answers its own `?org=` the way
  // the history page does: its access gate admits the same link as
  // "recovery" and renders ONLY the switch, never the card.
  if (HISTORICAL_PERSON_CARD.test(path)) return true;
  // People and Partners answer an OFFER NOTICE link themselves (round 14):
  // `offerNoticeWorkspaceRecovery` runs before their role gate and renders
  // only the switch, keeping the offer link for after it.
  if (OFFER_NOTICE_RECOVERY_PATHS.includes(path) && params.has("offerNotice")) return true;
  return path === "/dashboard/company/people"
    && memberReviewModeOf(single(params, "view"), single(params, "review")) !== null;
}

export function orgLinkRecoveryOrganization(input: {
  /** Locale-stripped dashboard path (the middleware's path header). */
  readonly path: string | null | undefined;
  /** The request's query string, with or without the leading `?`. */
  readonly search: string | null | undefined;
  readonly workspace: ActiveWorkspaceLike & { readonly membershipsComplete?: boolean };
}): string | null {
  const { path, search, workspace } = input;
  if (!path || !search) return null;
  const requirement = routeRequirement(path);
  if (requirement?.kind !== "role" || requirement.role !== "company") return null;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  // One `org` value only (round 14): a repeated one names nothing, and the
  // role refusal stays exactly as before.
  const raw = single(params, WORKSPACE_PARAM)?.trim();
  if (!raw) return null;
  const named = linkedOrganizationOf(path, raw, workspace);
  if (!orgLinkRecoveryApplies(workspace, named)) return null;
  const replaced = pageRecoversBeforeRoleGate(path, params) || workspaceLinkGateApplies(path, params);
  return replaced ? named : null;
}
