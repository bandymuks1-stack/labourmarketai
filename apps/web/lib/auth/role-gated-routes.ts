import { type Role } from "@/lib/auth/actions";

/**
 * WHICH authenticated route needs WHICH held role — the one table.
 *
 * It exists because of a measured defect, not for tidiness. Every role gate
 * used to live only in the page (`requireRoleOrRedirect`) or in the admin
 * subtree layout (`requireSuperadmin`), and BOTH sit underneath
 * `app/[locale]/dashboard/loading.tsx`. A `loading.tsx` wraps everything
 * below it in a Suspense boundary, and a `redirect()` thrown inside a Suspense
 * boundary can no longer become an HTTP redirect — Next has already committed
 * the response. Measured on the local production build, worker →
 * `/lt/dashboard/company`:
 *
 *     HTTP 200, 600 627 bytes, the whole authenticated shell,
 *     NEXT_REDIRECT;replace;/lt/dashboard?notice=needs_company_role;307;
 *     serialized into the same first chunk — then ~600ms of
 *     "Application error: a client-side exception has occurred"
 *     before the browser performed the redirect itself.
 *
 * The identical `redirect()` one level UP — in the dashboard layout, which is
 * ABOVE that boundary — answers `307 location: /lt/onboarding` with no shell
 * at all. So the refusal has to be DECIDED where the layout already resolves
 * the person's roles, and the layout is handed the requested path by the
 * middleware (`x-lm-pathname`); it cannot derive it for itself.
 *
 * This table is the ONLY new thing. It is not a second permission model:
 * nothing here reads the database, and the answers still come from the same
 * `profile_roles` read the shell already performs. The page-level and
 * admin-layout gates stay exactly as they are — defence in depth, and the
 * authority on any request where the header never arrived.
 * `lib/guards/role-gated-routes.test.ts` re-derives the table from the pages
 * themselves, so a new gated route that is not listed here fails CI instead
 * of quietly reintroducing the flash.
 */

/**
 * The requested path, as the middleware hands it to the authenticated shell.
 *
 * A Next.js layout is not told which route it is wrapping, and the shell needs
 * exactly that one fact to refuse BEFORE the response is committed. The
 * middleware carries NO authorization: it copies a value it already holds onto
 * the request and makes no decision with it. The value is locale-stripped so
 * the shell never re-implements locale parsing.
 */
export const DASHBOARD_PATHNAME_HEADER = "x-lm-dashboard-path";

/**
 * The requested dashboard address WITH its query (review round 28), already
 * passed through `getSafeReturnPath` by the middleware. The shell uses it for
 * one thing only: a person with unfinished onboarding who opened a focused
 * invitation (`?invitation=<id>`) keeps that invitation in onboarding's
 * `next`, instead of landing on a bare `/onboarding` that has forgotten it.
 * No authorization rides on it; the shell sanitises it again.
 */
export const DASHBOARD_RETURN_HEADER = "x-lm-dashboard-return";

/**
 * The requested query string (`?a=b`, or empty), carried the same way and for
 * the same reason: a layout is not given `searchParams`, and the company gate's
 * workspace recovery (`lib/auth/org-link-recovery.ts`) must see whether the
 * link names an organization (`?org=`). Copied verbatim, decided nowhere in the
 * middleware; set on every dashboard GET, so an inbound value never survives.
 */
export const DASHBOARD_SEARCH_HEADER = "x-lm-dashboard-search";

/**
 * ADMIN IS NOT A WORKSPACE ROLE. `requireSuperadmin` recognises it from a DUAL
 * signal (`profiles.active_role === 'admin'` OR a `profile_roles` admin row —
 * see `lib/auth/admin-signal.ts`), which is why it cannot be expressed as one
 * of the four participation roles.
 */
export type RouteRequirement =
  | { readonly kind: "role"; readonly role: Role }
  | { readonly kind: "admin" };

type GatedPrefix = {
  /** Locale-stripped path prefix. Matches the segment and everything under it. */
  readonly prefix: string;
  readonly requirement: RouteRequirement;
};

export const ROLE_GATED_PREFIXES: readonly GatedPrefix[] = [
  { prefix: "/dashboard/company", requirement: { kind: "role", role: "company" } },
  { prefix: "/dashboard/opportunities", requirement: { kind: "role", role: "worker" } },
  { prefix: "/dashboard/buyer", requirement: { kind: "role", role: "customer" } },
  { prefix: "/dashboard/admin", requirement: { kind: "admin" } },
  // Operator-only, and it does NOT live under /dashboard/admin — found by the
  // guard rather than by reading the tree, which is the whole argument for
  // deriving this table from the pages instead of maintaining it by hand.
  { prefix: "/dashboard/talent", requirement: { kind: "admin" } },
] as const;

/**
 * Company pages that answer a `?org=` link naming a governed organization
 * THEMSELVES, before their own role gate and in every mode (scouting: its
 * offer and interest notices too; history: its own access gate admits the
 * same link and renders only the switch — PR #4014 round 11; education: its
 * own workspace gate, #3928). Every other
 * company page answers through its server-side `workspaceLinkGate` instead;
 * both are admitted only through the one rule in
 * `lib/auth/org-link-recovery.ts`.
 */
export const ORG_LINK_RECOVERY_PATHS: readonly string[] = ["/dashboard/company/scouting", "/dashboard/company/history", "/dashboard/company/education"];

/**
 * The education door. A `?org=` link to it may reach the page's own workspace
 * gate for a person who governs the named organization while another workspace
 * is active (see the dashboard layout and the page); every other company route
 * keeps the active-workspace rule.
 */
export const EDUCATION_DOOR_PATH = "/dashboard/company/education";

/**
 * Whether the dashboard request carries an `org` query parameter ("1" or "0"),
 * set by the middleware next to the path. A layout cannot read the query; this
 * one fact lets the shell keep its early refusal for a plain education URL and
 * leave only a `?org=` link to the page's workspace gate. Like the path, it is
 * a copied fact, never an authorization: the page gates stay the authority.
 */
export const DASHBOARD_ORG_LINK_HEADER = "x-lm-dashboard-org-link";

/** `/lt/dashboard/company/people` → `/dashboard/company/people`. */
export function stripLocaleSegment(
  pathname: string,
  locales: readonly string[],
): string {
  const parts = pathname.split("/");
  if (parts.length > 1 && locales.includes(parts[1])) {
    return "/" + parts.slice(2).join("/");
  }
  return pathname;
}

/** True for any path the authenticated dashboard shell renders. */
export function isDashboardPath(pathWithoutLocale: string): boolean {
  return (
    pathWithoutLocale === "/dashboard" ||
    pathWithoutLocale.startsWith("/dashboard/")
  );
}

/**
 * What the given locale-stripped path requires, or `null` when it is open to
 * every authenticated person. LONGEST prefix wins, so a future
 * `/dashboard/company/<something-stricter>` can be added without the broader
 * `/dashboard/company` row silently answering first.
 */
export function routeRequirement(
  pathWithoutLocale: string,
): RouteRequirement | null {
  let best: GatedPrefix | null = null;
  for (const row of ROLE_GATED_PREFIXES) {
    const matches =
      pathWithoutLocale === row.prefix ||
      pathWithoutLocale.startsWith(row.prefix + "/");
    if (matches && (best === null || row.prefix.length > best.prefix.length)) {
      best = row;
    }
  }
  return best?.requirement ?? null;
}

/**
 * The operator refusal's reason token. Distinct from the role tokens because
 * admin is not a participation role and nobody can "add" it — the sentence it
 * produces therefore offers no setup route, only the fact.
 *
 * It DOES say an internal view exists, which is a disclosure the silent bounce
 * did not make. Judged acceptable: the person reached this only by opening an
 * operator URL they already knew, and being teleported home with no words is
 * the very defect this work exists to remove. No capability, count, name or
 * console contents are revealed.
 */
export const OPERATOR_ACCESS_NOTICE = "needs_operator_access";

/**
 * THE refusal destination — the one canonical home, carrying the reason.
 *
 * The role reason travels as `?notice=needs_<role>_role` because that is the
 * value `requireRoleOrRedirect` has always emitted and existing guards pin it.
 * Every token here is INTERNAL: `lib/auth/access-notice.ts` turns it into a
 * sentence, and the token itself must never reach the screen (doctrine §23).
 */
export function refusalDestination(
  locale: string,
  requirement: RouteRequirement,
): string {
  if (requirement.kind === "admin") {
    return `/${locale}/dashboard?notice=${OPERATOR_ACCESS_NOTICE}`;
  }
  return `/${locale}/dashboard?notice=needs_${requirement.role}_role`;
}
