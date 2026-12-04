import { PERSONAL_WORKSPACE_ID } from "@/lib/company/organization-switch";

/**
 * A LINK KEEPS THE WORKSPACE IT WAS MADE IN (owner 2026-12-04).
 *
 * The active workspace is one pointer per account (D-20): a switch in another
 * tab, on a phone or through the MCP door moves it for every open tab. A bare
 * `/dashboard/absences` made while organization A was active then opens B's
 * list under A's sentence. So every org-scoped link names its organization
 * with the ONE param `org`; the dashboard layout's `WorkspaceLinkGuard`
 * compares it with the active workspace and offers the existing switch when
 * they differ. The link grants nothing: the destination still reads the
 * server-resolved workspace, and the switch is membership-checked.
 *
 * Pure, client- and server-safe.
 */

/** The ONE param that names a link's workspace. */
export const WORKSPACE_PARAM = "org" as const;

/**
 * Older params whose VALUE is also the workspace the link was made in (never
 * emitted by new code), read only to compare it with the active workspace:
 * the people / quick review pages' `?organization=` and the review inbox's
 * `?outside=` (lib/journal/review-scope.ts). Their MEANING stays the page's
 * own: `org` never means `outside` ("other organizations than X") — the inbox
 * reads them apart (`inboxFocusOf`).
 */
export const WORKSPACE_PARAM_ALIASES = ["organization", "outside"] as const;

type ParamReader = { get(name: string): string | null; has(name: string): boolean };

/**
 * Pages that read the workspace param THEMSELVES and render their own answer
 * (a read-only view of the named organization, a preselected invite, or the
 * shared `WorkspaceChangedNotice`). The layout guard stays silent there, so a
 * notice is never shown twice. Keyed by the path relative to `/<locale>`; the
 * predicate says when that page answers (some answer only in one mode).
 */
export const WORKSPACE_PARAM_SELF_HANDLED: Readonly<Record<string, (params: ParamReader) => boolean>> = {
  "/dashboard/account": () => true,
  "/dashboard/company/history": () => true,
  // The people page answers in its review mode (`?view=members&review=`) and
  // for an offer notice (OfferNoticePanel → linkedWorkspaceNotice).
  "/dashboard/company/people": (params) => params.has("review") || params.has("offerNotice"),
  "/dashboard/company/partners": (params) => params.has("offerNotice"),
  // The scouting page answers for an offer or interest notice.
  "/dashboard/company/scouting": (params) => params.has("offerNotice") || params.has("interestNotice"),
  // The documents page answers for an org register entry it was opened on.
  "/dashboard/documents": (params) => params.has("orgDocument"),
  "/dashboard/inbox": () => true,
  "/dashboard/inbox/quick": () => true,
  "/dashboard/network": () => true,
  "/dashboard/start/company": () => true,
};
/** `/dashboard/company/people/<personId>` reads `?org=` too. */
const SELF_HANDLED_PATTERNS: readonly RegExp[] = [/^\/dashboard\/company\/people\/[^/]+$/];

/** An organization id worth binding: not empty, not the personal sentinel. */
function bindable(workspaceId: string | null | undefined): workspaceId is string {
  return typeof workspaceId === "string" && workspaceId.trim() !== "" && workspaceId !== PERSONAL_WORKSPACE_ID;
}

/**
 * `path` with `org=<workspaceId>` added, keeping its query and hash. A null,
 * empty or personal id leaves the path unchanged (a personal link needs no
 * binding). An `org` the path already names is kept as written.
 */
export function workspaceHref(path: string, workspaceId: string | null | undefined): string {
  if (!bindable(workspaceId)) return path;
  const hashAt = path.indexOf("#");
  const beforeHash = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  const queryAt = beforeHash.indexOf("?");
  const pathname = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const params = new URLSearchParams(queryAt === -1 ? "" : beforeHash.slice(queryAt + 1));
  if (params.has(WORKSPACE_PARAM)) return path;
  params.append(WORKSPACE_PARAM, workspaceId);
  return `${pathname}?${params.toString()}${hash}`;
}

/**
 * WHICH DESTINATIONS ARE THE ORGANIZATION'S (explicit allow-list). A link a
 * conversation or brief makes is bound only when it opens one of these;
 * everything else is the PERSON's own (their account and LMC balance
 * `/dashboard/account#lmc`, profile, CV, journal, documents, settings,
 * opportunities, listings, bookings — entity-bound and listed across every
 * organization by the bookings page…) and stays bare, so a personal link never says
 * "your workspace changed". `/dashboard/network` is the organization's only
 * for an invite (`invite=1`); its other areas are the person's network.
 * Keyed by the path relative to `/<locale>`, without query or hash.
 */
const ORGANIZATION_SCOPED_DESTINATIONS: readonly RegExp[] = [
  /^\/dashboard\/company(\/|$)/,
  /^\/dashboard\/absences$/,
  /^\/dashboard\/inbox(\/quick)?$/,
  /^\/dashboard\/learning$/,
  /^\/dashboard\/communication$/,
  /^\/dashboard\/projects(\/|$)/,
  /^\/dashboard\/planning$/,
];

export function isOrganizationScopedDestination(href: string): boolean {
  const hashAt = href.indexOf("#");
  const beforeHash = hashAt === -1 ? href : href.slice(0, hashAt);
  const queryAt = beforeHash.indexOf("?");
  const pathname = (queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt)).replace(/\/+$/, "");
  if (pathname === "/dashboard/network") {
    return new URLSearchParams(queryAt === -1 ? "" : beforeHash.slice(queryAt + 1)).get("invite") === "1";
  }
  return ORGANIZATION_SCOPED_DESTINATIONS.some((pattern) => pattern.test(pathname));
}

/**
 * The ONE binding for links a conversation or the opening brief makes: an
 * organization destination names `workspaceId` ({@link workspaceHref}); a
 * personal destination is returned unchanged.
 */
export function workspaceLinkHref(href: string, workspaceId: string | null | undefined): string {
  return isOrganizationScopedDestination(href) ? workspaceHref(href, workspaceId) : href;
}

/** The workspace a destination was opened for: `org`, else an alias. */
export function linkedWorkspaceOf(params: { get(name: string): string | null }): string | null {
  for (const name of [WORKSPACE_PARAM, ...WORKSPACE_PARAM_ALIASES]) {
    const value = params.get(name)?.trim();
    if (value) return value;
  }
  return null;
}

/** `/lt/dashboard/x` → `/dashboard/x`; anything outside the dashboard → null. */
export function dashboardPathOf(pathname: string): string | null {
  const at = pathname.indexOf("/dashboard");
  if (at === -1) return null;
  const rest = pathname.slice(at).replace(/\/+$/, "");
  return rest === "" ? "/dashboard" : rest;
}

export function pageHandlesWorkspaceParam(dashboardPath: string, params: ParamReader): boolean {
  const own = WORKSPACE_PARAM_SELF_HANDLED[dashboardPath];
  if (own) return own(params);
  return SELF_HANDLED_PATTERNS.some((pattern) => pattern.test(dashboardPath));
}

export type LinkedWorkspaceState =
  | { readonly kind: "none" }
  | { readonly kind: "changed"; readonly organizationId: string; readonly name: string }
  | { readonly kind: "unavailable" };

/**
 * What a destination opened for `linked` should say, given the person's
 * workspaces and the active one: nothing (no binding, or it is the active
 * workspace), "your workspace changed, open <org>" (another of their
 * organizations), or "unavailable" (not one of their workspaces).
 */
export function linkedWorkspaceState(
  linked: string | null,
  workspaces: readonly { readonly id: string; readonly kind: string; readonly name?: string }[],
  activeWorkspaceId: string | null | undefined,
): LinkedWorkspaceState {
  if (!bindable(linked)) return { kind: "none" };
  const target = linked.toLowerCase();
  if (activeWorkspaceId && activeWorkspaceId.toLowerCase() === target) return { kind: "none" };
  const member = workspaces.find((w) => w.kind === "organization" && w.id.toLowerCase() === target);
  return member ? { kind: "changed", organizationId: member.id, name: member.name ?? "" } : { kind: "unavailable" };
}

/**
 * WHAT THE DESTINATION GUARD RENDERS (PR #4014 review round 2). A notice above
 * a page that still shows and acts on another workspace's data is not enough:
 *  - `page`: no workspace named, the page answers it itself, or the link names
 *    the active workspace → the page, unchanged. A page without `org` is
 *    never hidden.
 *  - `pending`: the link names a workspace and this navigation's read of the
 *    active one has not answered → a neutral skeleton, nothing actionable.
 *  - `replace`: the link names ANOTHER of the person's organizations → the
 *    notice and its switch INSTEAD of the page.
 *  - `unavailable`: the link names an organization that is not (or no longer)
 *    theirs → the "unavailable" notice and the way home INSTEAD of the page
 *    (round 3: the active workspace's actionable page under a link made for
 *    another organization is the same confusion as `replace`).
 */
export type WorkspaceGuardView =
  | { readonly kind: "page" }
  | { readonly kind: "pending" }
  | { readonly kind: "replace"; readonly organizationId: string }
  | { readonly kind: "unavailable" };

export function workspaceGuardView(input: {
  /** The navigation that needs a comparison (`workspaceGuardNavigation`), or null. */
  readonly navigation: string | null;
  /** The last answered read: which navigation it was for, and the active workspace. */
  readonly current: { readonly navigation: string; readonly active: string | null } | null;
  readonly linked: string | null;
  readonly workspaces: readonly { readonly id: string; readonly kind: string; readonly name?: string }[];
}): WorkspaceGuardView {
  if (!input.navigation || !bindable(input.linked)) return { kind: "page" };
  if (input.current?.navigation !== input.navigation) return { kind: "pending" };
  const state = linkedWorkspaceState(input.linked, input.workspaces, input.current.active);
  if (state.kind === "changed") return { kind: "replace", organizationId: state.organizationId };
  if (state.kind === "unavailable") return { kind: "unavailable" };
  return { kind: "page" };
}

/**
 * The navigation the guard checks: the dashboard path and its WHOLE query, or
 * null when there is nothing to check (no `org`, outside the dashboard, or a
 * page that answers the param itself). Keyed by the full URL (PR #4014 round
 * 3): the active workspace can move between two navigations of the same page
 * (a switch in another tab, a phone, MCP), so every navigation that carries a
 * workspace — a filter change included — reads it again, with the skeleton
 * until that read answers.
 */
export function workspaceGuardNavigation(pathname: string, params: ParamReader & { toString(): string }): string | null {
  const path = dashboardPathOf(pathname);
  const linked = linkedWorkspaceOf(params);
  if (!path || !bindable(linked) || pageHandlesWorkspaceParam(path, params)) return null;
  return `${path}?${params.toString()}`;
}
