/**
 * WHICH ORGANIZATION'S REVIEW QUEUE A SURFACE SHOWS (decision 0024: one organization's
 * context never shows in another). Pure.
 *
 * `reviewable_journal_entry_ids()` returns every entry the caller may review in EVERY
 * organization where they review, with no organization filter (confirmed on production
 * 2026-11-08). That is not an access leak, since the reader may review both. It is a
 * context defect: an organization's screen counted and listed another organization's
 * hours under its own name.
 *
 * The rule, in one place:
 *  - an organization is active (the server-resolved workspace) → only its entries count
 *    and show. An entry whose organization cannot be read is not counted for it, because
 *    nothing is claimed for an organization that the row does not state;
 *  - no organization is active → every reviewable entry, each labelled by its
 *    organization, never one unlabelled pile.
 * Rows with an unknown organization are kept separate from known outside rows.
 */

import { reviewAuthorityForWorkspace } from "@/lib/company/organization-authority";
import type { WorkspaceInfo } from "@/lib/company/organization-switch";
import { normalizeWorkspaceParam } from "@/lib/navigation/workspace-id";

export type ReviewScope = { readonly kind: "organization"; readonly organizationId: string } | { readonly kind: "all" };

export const REVIEW_ACCESS_HELP = "/dashboard/communication?support=work-review" as const;
export const UNKNOWN_REVIEW_ORGANIZATION = "/dashboard/inbox?coverage=unassigned" as const;

export function ownUnconfirmedJournalHref(organizationId: string) {
  return `/dashboard/journal?ownUnconfirmed=${encodeURIComponent(organizationId)}`;
}

export function outsideOrganizationQueueHref(organizationId: string) {
  return `/dashboard/inbox?outside=${encodeURIComponent(organizationId)}`;
}

/** The People page's member review modes (`/dashboard/company/people?view=members&review=`). */
export const MEMBER_REVIEW_MODES = ["off", "recorded"] as const;
export type MemberReviewMode = (typeof MEMBER_REVIEW_MODES)[number];

/**
 * The People page's member review mode, or null: ONLY `view=members` with a
 * recognized `review` (one value each). The page answers its workspace param
 * itself exactly then (lib/navigation/workspace-href.ts), so both read here.
 */
export function memberReviewModeOf(view: unknown, review: unknown): MemberReviewMode | null {
  return view === "members" && typeof review === "string" && (MEMBER_REVIEW_MODES as readonly string[]).includes(review)
    ? (review as MemberReviewMode)
    : null;
}

/**
 * The People page's member-review list for one organization. It names the
 * organization as `org` (round 10) — the parameter the dashboard layout's
 * link recovery reads; the page itself still accepts the older
 * `organization` alias.
 */
export function membersWithoutReviewHref(organizationId: string | null, review: MemberReviewMode) {
  const params = new URLSearchParams({ view: "members", review });
  if (organizationId) params.set("org", organizationId);
  return `/dashboard/company/people?${params}#org-members`;
}

/** Keep an organization's count tied to the same workspace after a tab switch or reload. */
export function organizationQueueHref(organizationId: string | null) {
  return organizationId
    ? `/dashboard/inbox/quick?organization=${encodeURIComponent(organizationId)}`
    : "/dashboard/inbox/quick";
}

export function reviewScopeOf(activeOrganizationId: string | null | undefined): ReviewScope {
  return activeOrganizationId ? { kind: "organization", organizationId: activeOrganizationId } : { kind: "all" };
}

/** The scope's count, from each reviewable entry's organization (null: unreadable). */
export function countInScope(organizationByEntry: ReadonlyMap<string, string | null>, scope: ReviewScope): number {
  if (scope.kind === "all") return organizationByEntry.size;
  let n = 0;
  for (const organizationId of organizationByEntry.values()) if (organizationId === scope.organizationId) n += 1;
  return n;
}

/** The rows a scope shows, and how many it leaves to other organizations. */
export function rowsInScope<R extends { readonly organizationId: string | null }>(
  rows: readonly R[],
  scope: ReviewScope,
): { readonly rows: readonly R[]; readonly elsewhere: number; readonly unassigned: number } {
  if (scope.kind === "all") return { rows, elsewhere: 0, unassigned: 0 };
  const own = rows.filter((row) => row.organizationId === scope.organizationId);
  const unassigned = rows.filter((row) => row.organizationId === null).length;
  return { rows: own, elsewhere: rows.length - own.length - unassigned, unassigned };
}

export type ReviewOrganizationGroup<R> = {
  /** Null: the rows' organization could not be read. */
  readonly organizationId: string | null;
  readonly organizationName: string | null;
  readonly rows: readonly R[];
};

/**
 * Every row, grouped by organization, in queue order (oldest first) within a group.
 * Groups come in the order their first row appears; the unreadable group comes last.
 */
export function groupByOrganization<
  R extends { readonly organizationId: string | null; readonly organizationName: string | null },
>(rows: readonly R[]): readonly ReviewOrganizationGroup<R>[] {
  const groups = new Map<string | null, R[]>();
  for (const row of rows) groups.set(row.organizationId, [...(groups.get(row.organizationId) ?? []), row]);
  return [...groups]
    .sort(([a], [b]) => (a === null ? 1 : 0) - (b === null ? 1 : 0))
    .map(([organizationId, own]) => ({
      organizationId,
      organizationName: own.find((row) => row.organizationName)?.organizationName ?? null,
      rows: own,
    }));
}

type InboxParam = string | string[] | undefined;

/** A single inbox param through the ONE workspace-id parse (round 13); a
 *  repeated or absent one is kept as it came (the page reads it as before). */
function normalizeOnce(value: InboxParam): InboxParam {
  return typeof value === "string" ? normalizeWorkspaceParam(value) ?? value.trim() : value;
}

/**
 * How the detailed inbox reads its address (owner 2026-12-04):
 *  - `?outside=X`: the entries from organizations OTHER than X (X active);
 *  - `?org=X`: THIS organization's inbox — the one workspace param
 *    (lib/navigation/workspace-href.ts). It only binds the link to X; it never
 *    narrows the list to "other organizations";
 *  - `?coverage=unassigned`: entries whose organization cannot be read.
 * `bound` is the workspace the link was made in (both `outside` and `org`
 * were made while it was active), compared with the active one on arrival.
 */
export function inboxFocusOf(filters: { org?: InboxParam; outside?: InboxParam; coverage?: string } | undefined): {
  readonly outside: InboxParam;
  readonly bound: InboxParam;
  readonly unassignedOnly: boolean;
  readonly focused: boolean;
} {
  // Parsed once (round 13): a UUID lowercased, so an uppercase `?org=` that
  // passed the access check is the same id the entry filter compares.
  const outside = normalizeOnce(filters?.outside);
  const bound = outside ?? normalizeOnce(filters?.org);
  const unassignedOnly = filters?.coverage === "unassigned" && outside === undefined;
  return { outside, bound, unassignedOnly, focused: unassignedOnly || outside !== undefined };
}

/**
 * MAY THE CALLER REVIEW FOR THE ORGANIZATION A LINK NAMED (PR #4014 round 9).
 * The ONE check the `org` inbox and its report both run: the named
 * organization must be one of the caller's organization workspaces AND the
 * active one (the review authority and the RLS reads act for the active
 * workspace). Another of their organizations → "your workspace changed, open
 * it"; not in a membership list known to be incomplete → unknown, try again
 * (decision 0022); otherwise → unavailable.
 *
 * MEMBERSHIP IS NOT REVIEW AUTHORITY (round 10). The employer review basis
 * (`journal_entry_review_authority_v1` → `profile_manages_organization_v1`)
 * admits only the roles that manage the organization — the same set
 * `authorityForWorkspace(...).canOperate` answers (owner, admin, manager,
 * external_manager). A plain member or an employee-only relationship gets
 * "no-review-access" — the "you have no approval rights here" answer, never
 * an empty queue that reads as "nothing waiting" — and no switch is offered,
 * because switching would not give them the right. Pure.
 */
export type ReviewOrganizationAccess =
  | { readonly kind: "active" }
  | { readonly kind: "changed"; readonly organizationId: string }
  | { readonly kind: "no-review-access" }
  | { readonly kind: "read-failed" }
  | { readonly kind: "unavailable" };

export function reviewOrganizationAccess(
  bound: unknown,
  workspace: {
    readonly workspaces: readonly Pick<WorkspaceInfo, "id" | "kind" | "relationship" | "governanceRole" | "engagementManages">[];
    readonly activeWorkspaceId: string | null | undefined;
    readonly membershipsComplete?: boolean;
  },
): ReviewOrganizationAccess {
  const named = typeof bound === "string" ? bound.trim().toLowerCase() : "";
  const target = named === ""
    ? undefined
    : workspace.workspaces.find((w) => w.kind === "organization" && w.id.toLowerCase() === named);
  // The review RPC's own rule (round 15): a governance role that operates OR
  // a managing engagement — a member who also manages by engagement reviews.
  if (target && !reviewAuthorityForWorkspace(target)) return { kind: "no-review-access" };
  if (target && target.id.toLowerCase() === (workspace.activeWorkspaceId ?? "").toLowerCase()) return { kind: "active" };
  if (target) return { kind: "changed", organizationId: target.id };
  return workspace.membershipsComplete === false ? { kind: "read-failed" } : { kind: "unavailable" };
}

/**
 * Whether the detailed inbox keeps an entry of organization `orgId` (null:
 * unreadable) for its address (PR #4014 review round 2). The `org` inbox is
 * THIS organization's queue: only its entries, the inverse of `outside`.
 *  - `?coverage=unassigned` → only entries whose organization is unreadable;
 *  - `?outside=X` → only entries of a known organization other than X;
 *  - `?org=X` → only X's entries (an unreadable one is not claimed for X);
 *  - nothing → every reviewable entry.
 */
export function inboxKeepsEntry(
  filters: { org?: InboxParam; outside?: InboxParam; coverage?: string } | undefined,
  orgId: string | null,
): boolean {
  const { outside, unassignedOnly, focused } = inboxFocusOf(filters);
  if (unassignedOnly) return orgId === null;
  if (focused) return orgId !== null && orgId.toLowerCase() !== outside;
  const own = normalizeOnce(filters?.org);
  if (typeof own === "string" && own !== "") return orgId !== null && orgId.toLowerCase() === own;
  return true;
}
