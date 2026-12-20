import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { demandsOfWorkspaceFilter } from "@/lib/demand/demand-org-scope";
import { DEMAND_KIND_OR_FILTER } from "@/lib/demand/market-direction";
import { buildNeedFromRequestRow } from "@/lib/market/need-from-request";

/**
 * THE ORGANIZATION'S OWN OPEN NEEDS — the one read behind every screen that
 * sets the organization's people against its own needs (the roster-person
 * fit, the comparison of two teams beside one need).
 *
 * One scope: the workspace's rows (`demandsOfWorkspaceFilter`, the rule
 * scouting uses), under the CALLER's RLS. One assembly: every row goes
 * through `buildNeedFromRequestRow` with the curated ESCO bridge, so a need
 * means the same requirement set everywhere.
 *
 * WHAT IS NOT AN OPEN NEED IS LEFT OUT BY THE QUERY, not after it: a closed
 * need, a draft nobody submitted, a row of another market direction (the
 * closed allow-list `DEMAND_KIND_OR_FILTER`), a request to the platform
 * (privacy, help desk: the rule of `isOperatorRequestPayload`). The row bound
 * then counts open needs only, so twenty other rows can no longer hide one,
 * and the one-id existence check (`organizationHasOpenNeed`) asks about the
 * SAME rows the list reads. What the bound still cuts is said (`mayBeCut`),
 * never taken for "no more needs". A failed read is `unavailable`, never an
 * empty list.
 *
 * Whether a row STATES its requirements is read from its payload through the
 * one assembly, so it is the screen's own rule over these rows.
 */

/** Open needs read, newest first. */
export const ORGANIZATION_OPEN_NEEDS_LIMIT = 20;

/** Statuses that end a need. */
export const CLOSED_NEED_STATUSES = ["closed", "expired", "cancelled", "fulfilled"] as const;
/** Statuses of a row that is not an open need: an ended one, or a draft that
 *  was never submitted. `status` is NOT NULL (0028), so the query's NOT IN
 *  keeps every other row. */
export const NOT_OPEN_NEED_STATUSES = [...CLOSED_NEED_STATUSES, "draft"] as const;

const NOT_OPEN = new Set<string>(NOT_OPEN_NEED_STATUSES);
const NEED_COLUMNS =
  "id, title, status, need_summary, role_or_work_type, notes, country, location, language_requirement, payload, kind, created_at";

export interface OrganizationOpenNeed {
  readonly id: string;
  readonly title: string;
  readonly kind: string | null;
  readonly payload: unknown;
  /** The one need-assembly path's answer for this row. */
  readonly built: ReturnType<typeof buildNeedFromRequestRow>;
}

export type OrganizationOpenNeedsRead =
  | {
      readonly kind: "ok";
      readonly needs: readonly OrganizationOpenNeed[];
      /** More open needs exist than the bound read: the list is its newest
       *  `ORGANIZATION_OPEN_NEEDS_LIMIT`. */
      readonly mayBeCut: boolean;
    }
  | { readonly kind: "unavailable" };

export interface OrganizationNeedsScope {
  readonly userId: string;
  readonly organizationId: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db(c: SupabaseClient): any {
  return c;
}

function openNeedsOf(supabase: SupabaseClient, scope: OrganizationNeedsScope, columns: string) {
  return db(supabase)
    .from("customer_requests")
    .select(columns)
    .or(demandsOfWorkspaceFilter(scope.userId, scope.organizationId))
    .not("status", "in", `(${NOT_OPEN_NEED_STATUSES.join(",")})`)
    // Two `or` groups: PostgREST ANDs repeated `or` params, so this reads
    // "(the workspace's) AND (a demand kind)".
    .or(DEMAND_KIND_OR_FILTER)
    // A request TO THE PLATFORM is not a need.
    .is("payload->>privacy_request_type", null)
    .is("payload->>help_type", null);
}

export async function readOrganizationOpenNeeds(
  supabase: SupabaseClient,
  scope: OrganizationNeedsScope,
): Promise<OrganizationOpenNeedsRead> {
  const res = await openNeedsOf(supabase, scope, NEED_COLUMNS)
    .order("created_at", { ascending: false })
    .order("id")
    // One past the bound: a full answer is told from a cut one.
    .limit(ORGANIZATION_OPEN_NEEDS_LIMIT + 1);
  if (res.error || !Array.isArray(res.data)) return { kind: "unavailable" };
  const rows = res.data as Record<string, unknown>[];

  // The curated ESCO bridge: a need whose author picked ESCO entries is read
  // through the catalogue's own mapping.
  const escoUriToSlug = new Map<string, string>();
  const bridge = await db(supabase).from("skills").select("slug, esco_uri").not("esco_uri", "is", null);
  if (!bridge.error) {
    for (const b of (bridge.data ?? []) as { slug: string | null; esco_uri: string | null }[]) {
      if (b.slug && b.esco_uri) escoUriToSlug.set(b.esco_uri, b.slug);
    }
  }

  const needs: OrganizationOpenNeed[] = [];
  for (const r of rows.slice(0, ORGANIZATION_OPEN_NEEDS_LIMIT)) {
    // The query already left these rows out; a status in another letter
    // case is still not an open need.
    if (NOT_OPEN.has(String(r.status ?? "").trim().toLowerCase())) continue;
    needs.push({
      id: r.id as string,
      title: ((r.title as string | null) ?? "").trim(),
      kind: (r.kind as string | null) ?? null,
      payload: r.payload,
      built: buildNeedFromRequestRow(
        {
          title: (r.title as string | null) ?? null,
          need_summary: (r.need_summary as string | null) ?? null,
          role_or_work_type: (r.role_or_work_type as string | null) ?? null,
          notes: (r.notes as string | null) ?? null,
          country: (r.country as string | null) ?? null,
          location: (r.location as string | null) ?? null,
          language_requirement: (r.language_requirement as string | null) ?? null,
          payload: r.payload,
        },
        escoUriToSlug,
      ),
    });
  }
  return { kind: "ok", needs, mayBeCut: rows.length > ORGANIZATION_OPEN_NEEDS_LIMIT };
}

/**
 * Does the organization have ANY open need? One id, no payload, no catalogue
 * read: the cheap question a screen asks before it offers a way into the
 * needs, over the same rows the list reads (same statuses, same kinds).
 * `null` = the read failed (nothing is known, nothing is offered).
 */
export async function organizationHasOpenNeed(
  supabase: SupabaseClient,
  scope: OrganizationNeedsScope,
): Promise<boolean | null> {
  const res = await openNeedsOf(supabase, scope, "id").limit(1);
  if (res.error || !Array.isArray(res.data)) return null;
  return res.data.length > 0;
}
