import { PERSONAL_WORKSPACE_ID } from "@/lib/company/organization-switch";
import { instructionsAddressIsPersonal } from "@/lib/instructions/instruction-destinations";
import { memberReviewModeOf } from "@/lib/journal/review-scope";
import { normalizeWorkspaceParam } from "@/lib/navigation/workspace-id";

export { normalizeWorkspaceParam };

/**
 * A LINK KEEPS THE WORKSPACE IT WAS MADE IN (owner 2026-12-04).
 *
 * The active workspace is one pointer per account (D-20): a switch in another
 * tab, on a phone or through the MCP door moves it for every open tab. A bare
 * `/dashboard/company/planning` made while organization A was active opens B's
 * list under A's sentence. So every org-scoped link names its organization
 * with the ONE param `org`; the destination page's server-side gate
 * (`workspaceLinkGate`, lib/navigation/workspace-link-gate.tsx) compares it
 * with the active workspace in the same request and offers the existing
 * switch when they differ. The link grants nothing: the destination still
 * reads the server-resolved workspace, and the switch is membership-checked.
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

type ParamReader = {
  get(name: string): string | null;
  getAll(name: string): string[];
  has(name: string): boolean;
};

/** A param's value when it is given exactly once (a page reads a repeated one as no value). */
function single(params: ParamReader, name: string): string | null {
  const all = params.getAll(name);
  return all.length === 1 ? all[0]! : null;
}

/**
 * Pages that read the workspace param THEMSELVES and render their own answer
 * (a read-only view of the named organization, a preselected invite, or the
 * shared `WorkspaceChangedNotice`). The gate stays silent there, so a notice
 * is never shown twice. Keyed by the path relative to `/<locale>`; the
 * predicate says when that page answers (some answer only in one mode).
 */
export const WORKSPACE_PARAM_SELF_HANDLED: Readonly<Record<string, (params: ParamReader) => boolean>> = {
  "/dashboard/account": () => true,
  "/dashboard/company/history": () => true,
  // The education door answers its own `?org=` (governed → switch, not the
  // person's to govern → unavailable, before its role gate; #3928).
  "/dashboard/company/education": () => true,
  // The people page answers EXACTLY in its member review mode (`view=members`
  // with a recognized `review`, round 7 — the page's own `memberReviewModeOf`)
  // and for an offer notice (OfferNoticePanel → linkedWorkspaceNotice). Any
  // other `review` combination is the ordinary page, so the gate compares.
  "/dashboard/company/people": (params) =>
    memberReviewModeOf(single(params, "view"), single(params, "review")) !== null || params.has("offerNotice"),
  "/dashboard/company/partners": (params) => params.has("offerNotice"),
  // The scouting page answers for an offer or interest notice.
  "/dashboard/company/scouting": (params) => params.has("offerNotice") || params.has("interestNotice"),
  // The documents page answers for an org register entry it was opened on.
  "/dashboard/documents": (params) => params.has("orgDocument"),
  "/dashboard/inbox": () => true,
  // Only a return from one journal item is bound. The general queue spans memberships.
  "/dashboard/learning": (params) => params.has("learningReview"),
  "/dashboard/inbox/quick": () => true,
  // The review report narrows itself to `org` (the `org` inbox's report, round 8).
  "/dashboard/inbox/report": () => true,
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
 * organization by the bookings page…) and stays bare, so a personal link
 * never says "your workspace changed". The ACCOUNT-WIDE queues stay bare too
 * (PR #4014 round 4): the review inbox and quick review, client review and
 * absences each list every item the person may decide, across organizations,
 * so `org` would claim a scope they were not read in. `/dashboard/network` is the organization's only
 * for an invite (`invite=1`); its other areas are the person's network.
 * THE RULE (PR #4014 round 5): a destination is listed ONLY when its page
 * shows data of exactly one organization. Participation-scoped pages stay
 * bare: the Messages inbox lists every conversation the person takes part
 * in, and the learning review lists every suggestion their RLS shows, across
 * organizations.
 * Keyed by the path relative to `/<locale>`, without query or hash.
 */
const ORGANIZATION_SCOPED_DESTINATIONS: readonly RegExp[] = [
  /^\/dashboard\/company(\/|$)/,
  /^\/dashboard\/projects(\/|$)/,
  /^\/dashboard\/planning$/,
  // The registry shows the active organization's assets only (FN-3.26), so a
  // project's asset row names the organization whose registry holds it.
  /^\/dashboard\/assets$/,
];

/**
 * `/dashboard/services` is the PERSON's own offerings page (rows by
 * `provider_id`), so a bare link stays bare. It is the ORGANIZATION's only
 * when it opens the organization's open-needs board (`board=1`, the needs
 * page and company home door) or one need on it (`need=`, the company home's
 * "Offer our company"): the offer form there acts for exactly one
 * organization, so such a link names it and the page's gate compares it with
 * the active workspace (PR #4077: a switch in another tab must not make the
 * form act for B when the person started from A).
 */
export const SERVICES_BOARD_PARAM = "board" as const;

function servicesOpensOrganizationBoard(params: URLSearchParams): boolean {
  return params.get(SERVICES_BOARD_PARAM) === "1" || params.has("need");
}

export function isOrganizationScopedDestination(href: string): boolean {
  const hashAt = href.indexOf("#");
  const beforeHash = hashAt === -1 ? href : href.slice(0, hashAt);
  const queryAt = beforeHash.indexOf("?");
  const pathname = (queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt)).replace(/\/+$/, "");
  // An act is prepared for one project in one company. Its success link
  // returns to that project's records. The general finance register stays personal.
  if (pathname === "/dashboard/finance") {
    const params = new URLSearchParams(queryAt === -1 ? "" : beforeHash.slice(queryAt + 1));
    return params.has("actProject") || (params.has("project") && params.has(WORKSPACE_PARAM));
  }
  if (pathname === "/dashboard/network") {
    return new URLSearchParams(queryAt === -1 ? "" : beforeHash.slice(queryAt + 1)).get("invite") === "1";
  }
  if (pathname === "/dashboard/services") {
    return servicesOpensOrganizationBoard(new URLSearchParams(queryAt === -1 ? "" : beforeHash.slice(queryAt + 1)));
  }
  // The purchases tab shows one organization's purchases (the active one's)
  // beside the person's own, so a link made for an organization names it.
  if (pathname === "/dashboard/listings") {
    return new URLSearchParams(queryAt === -1 ? "" : beforeHash.slice(queryAt + 1)).get("tab") === "purchases";
  }
  // The composer is the active organization's (FN-3.26); the person's own
  // received instructions, under the same path, are not.
  if (pathname === "/dashboard/instructions") {
    return !instructionsAddressIsPersonal(new URLSearchParams(queryAt === -1 ? "" : beforeHash.slice(queryAt + 1)));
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

/**
 * The `org` a page's own `searchParams` carry (one non-empty value), or null.
 * Read only to keep it on the page's in-page links ({@link keepWorkspaceParam});
 * the page's gate has already compared it with the active workspace.
 */
export function workspaceParamOf(searchParams: unknown): string | null {
  if (!searchParams || typeof searchParams !== "object") return null;
  return normalizeWorkspaceParam((searchParams as Record<string, unknown>)[WORKSPACE_PARAM]);
}

/**
 * IN-PAGE NAVIGATION KEEPS THE WORKSPACE (PR #4014 round 7). A gated
 * organization page opened with `?org=X` renders only when X is the active
 * workspace (its gate answered otherwise), so its own links to organization
 * destinations — the roster timeline's Next / Previous, a door to People, a
 * back link — carry the SAME `org=X` and stay bound after a switch made in
 * another tab. A page opened without `org` keeps its links bare; a personal
 * destination stays bare ({@link workspaceLinkHref}).
 *
 * `currentOrg` is the page's own `searchParams.org` (a repeated or empty
 * value binds nothing). The result is the same route with one more query
 * param, so it keeps the caller's route type.
 */
export function keepWorkspaceParam<T extends string>(href: T, currentOrg: string | readonly string[] | null | undefined): T {
  const org = typeof currentOrg === "string" ? currentOrg.trim() : "";
  if (org === "") return href;
  // A locale-prefixed href (`/lt/dashboard/x`) is classified by its dashboard path.
  const queryOrHashAt = href.search(/[?#]/);
  const pathname = queryOrHashAt === -1 ? href : href.slice(0, queryOrHashAt);
  const dashboardPath = dashboardPathOf(pathname);
  if (dashboardPath === null) return href;
  const destination = dashboardPath + href.slice(pathname.length);
  return (isOrganizationScopedDestination(destination) ? workspaceHref(href, org) : href) as T;
}

/**
 * THE WORKSPACE A PAGE RENDERED FOR (PR #4014 round 8). A gated organization
 * page opened WITHOUT `org` (a bare menu link) still rendered one
 * organization's data: the active workspace of that same request. Its in-page
 * links must name that organization too, or a switch made in another tab
 * between the render and the click opens the next page for another
 * organization. So the page's binding is its URL `org` (already compared with
 * the active workspace by the gate), else the request's active organization
 * workspace; the personal workspace binds nothing. Pure: the server helper
 * `pageWorkspaceOf` (workspace-link-gate.tsx) supplies the active id.
 */
export function renderedWorkspaceOf(urlOrg: string | null | undefined, activeWorkspaceId: string | null | undefined): string | null {
  const fromUrl = typeof urlOrg === "string" ? urlOrg.trim() : "";
  if (fromUrl !== "") return fromUrl;
  return bindable(activeWorkspaceId) ? activeWorkspaceId : null;
}

/**
 * A ROW'S OWN ORGANIZATION (PR #4014 round 9). A list that spans
 * organizations (the worker's projects, read across every assignment) binds
 * each link to the organization of ITS row, never to the active workspace.
 * Only an organization that is one of the person's workspaces binds: a
 * project of an organization they are not a member of (reached through an
 * agency or a team) stays bare, because the destination gate would answer
 * "unavailable" for a link the person can open. No organization → null.
 */
export function rowWorkspaceOf(
  organizationId: string | null | undefined,
  workspaces: readonly { readonly id: string; readonly kind: string }[],
): string | null {
  if (!bindable(organizationId)) return null;
  const target = organizationId.toLowerCase();
  const member = workspaces.find((w) => w.kind === "organization" && w.id.toLowerCase() === target);
  return member ? member.id : null;
}

/**
 * AN ORGANIZATION-SCOPED LIST SHOWS THAT ORGANIZATION ONLY (PR #4014 round
 * 16). A list that spans organizations (the worker's projects) opened through
 * a link that NAMED one (`?org=A`, A active: `linkedReadScopeOf`) keeps only
 * A's rows; a row without a readable organization is not claimed for A. No
 * scope (a bare link) → every row, each still bound by {@link rowWorkspaceOf}.
 */
export function rowsInLinkedWorkspace<T extends { readonly organizationId?: string | null }>(
  rows: readonly T[],
  scope: string | null | undefined,
): T[] {
  if (!bindable(scope)) return [...rows];
  const target = scope.toLowerCase();
  return rows.filter((r) => typeof r.organizationId === "string" && r.organizationId.toLowerCase() === target);
}

/**
 * THE ONE PARSE OF A LINK'S WORKSPACE (PR #4014 round 14): `org`, else an
 * older alias. A param given MORE THAN ONCE (`?org=A&org=B`, or `org=A&org=`)
 * is `invalid` — never its first value: the page's own scope read
 * ({@link workspaceParamOf}) reads a repeated value as no value, so a gate
 * that took the first one would pass `A` while the page read unscoped. The
 * destination gate answers `invalid` with "unavailable" and renders nothing.
 */
export type LinkedWorkspaceParam =
  | { readonly kind: "none" }
  | { readonly kind: "one"; readonly id: string }
  | { readonly kind: "invalid" };

export function linkedWorkspaceParam(params: { getAll(name: string): string[] }): LinkedWorkspaceParam {
  for (const name of [WORKSPACE_PARAM, ...WORKSPACE_PARAM_ALIASES]) {
    const all = params.getAll(name);
    if (all.length > 1) return { kind: "invalid" };
    const value = normalizeWorkspaceParam(all[0]);
    if (value) return { kind: "one", id: value };
  }
  return { kind: "none" };
}

/**
 * THE SAME PARSE FOR A PAGE THAT READS `org` ITSELF (PR #4014 round 15). A
 * self-handled page (`WORKSPACE_PARAM_SELF_HANDLED`) reads its own `org`
 * from its `searchParams` record, where a repeated value arrives as an array.
 * Read as "no value", the page fell back to the ACTIVE workspace's data for a
 * link that named another: `?org=A&org=B` must be `invalid` there too.
 * `names` are the params that page reads (`org`, and on some pages the older
 * `organization`); any of them given more than once is `invalid`. Pure.
 */
export function pageWorkspaceParam(
  searchParams: unknown,
  names: readonly string[] = [WORKSPACE_PARAM],
): LinkedWorkspaceParam {
  const record = searchParams && typeof searchParams === "object" ? (searchParams as Record<string, unknown>) : {};
  let found: LinkedWorkspaceParam = { kind: "none" };
  for (const name of names) {
    const raw = record[name];
    const all = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
    if (all.length > 1) return { kind: "invalid" };
    const value = normalizeWorkspaceParam(all[0]);
    if (value && found.kind === "none") found = { kind: "one", id: value };
  }
  return found;
}

/** The workspace a destination was opened for: `org`, else an alias (one
 *  value only — a repeated one names nothing, {@link linkedWorkspaceParam}). */
export function linkedWorkspaceOf(params: { getAll(name: string): string[] }): string | null {
  const parsed = linkedWorkspaceParam(params);
  return parsed.kind === "one" ? parsed.id : null;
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
  | { readonly kind: "unavailable" }
  /** Not in the list, but the list itself is incomplete (a membership source
   *  failed): the check is UNKNOWN, so "try again", never "unavailable". */
  | { readonly kind: "read-failed" };

/**
 * What a destination opened for `linked` should say, given the person's
 * workspaces and the active one: nothing (no binding, or it is the active
 * workspace), "your workspace changed, open <org>" (another of their
 * organizations), "unavailable" (not one of their workspaces), or
 * "read-failed" (not in a list that is known to be incomplete,
 * `membershipsComplete === false`: decision 0022, an unknown is never a no).
 */
export function linkedWorkspaceState(
  linked: string | null,
  workspaces: readonly { readonly id: string; readonly kind: string; readonly name?: string }[],
  activeWorkspaceId: string | null | undefined,
  membershipsComplete?: boolean,
): LinkedWorkspaceState {
  if (!bindable(linked)) return { kind: "none" };
  const target = linked.toLowerCase();
  if (activeWorkspaceId && activeWorkspaceId.toLowerCase() === target) return { kind: "none" };
  const member = workspaces.find((w) => w.kind === "organization" && w.id.toLowerCase() === target);
  if (member) return { kind: "changed", organizationId: member.id, name: member.name ?? "" };
  return membershipsComplete === false ? { kind: "read-failed" } : { kind: "unavailable" };
}

/**
 * WHEN THE DESTINATION GATE COMPARES (`workspaceLinkGate`, PR #4014 round 4):
 * the link names a workspace (`org`, or an older alias), the path is an
 * organization destination (the allow-list above), and the page does not
 * answer the param itself. `path` may carry the locale (`/lt/dashboard/x`).
 * The company gate's recovery rule (lib/auth/org-link-recovery.ts) admits
 * exactly the requests this answers true for, so a page it admits always
 * renders the notice instead of itself. Pure.
 */
export function workspaceLinkGateApplies(pathname: string, params: ParamReader): boolean {
  const path = dashboardPathOf(pathname);
  if (!path) return false;
  const linked = linkedWorkspaceParam(params);
  // A repeated param is invalid and still gated: the page shows "unavailable".
  if (linked.kind === "none" || (linked.kind === "one" && !bindable(linked.id))) return false;
  // Classified by path AND query: `/dashboard/network?invite=1` and the
  // services board (`board=1` / `need=`) are the organization's only by
  // their query (PR #4077), and the instructions page is the person's own by
  // its `view` / `instruction` (FN-3.26), and listings are an organization's
  // on their purchases `tab` only.
  const query = new URLSearchParams();
  for (const name of ["invite", SERVICES_BOARD_PARAM, "need", "view", "instruction", "tab", "actProject", "project", WORKSPACE_PARAM]) for (const v of params.getAll(name)) query.append(name, v);
  const search = query.toString();
  return isOrganizationScopedDestination(search ? `${path}?${search}` : path) && !pageHandlesWorkspaceParam(path, params);
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A LEGACY BOOKMARK THAT NAMES THE ORGANIZATION (PR #4014 round 10). Older
 * history links carried the organization's NAME in `org`. Such a value is
 * resolved ONLY among the viewer's own organization workspaces, by an exact
 * (trimmed, case-insensitive) name that exactly one of them carries; the id is
 * returned and the page then compares it like any other. A UUID-shaped value,
 * no match, or an ambiguous name → null (the caller keeps what it had). Pure.
 */
export function workspaceIdByLegacyName(
  value: string | null | undefined,
  workspaces: readonly { readonly id: string; readonly kind: string; readonly name?: string | null }[],
): string | null {
  const needle = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (needle === "" || UUID_SHAPE.test(needle)) return null;
  const matches = workspaces.filter((w) => w.kind === "organization" && (w.name ?? "").trim().toLowerCase() === needle);
  return matches.length === 1 ? matches[0]!.id : null;
}
