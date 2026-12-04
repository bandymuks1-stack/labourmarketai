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
 * Older spellings of the same idea, read as aliases of `org` (never emitted by
 * new code): the review inbox's `?outside=` and the people / quick review
 * pages' `?organization=` (lib/journal/review-scope.ts).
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
