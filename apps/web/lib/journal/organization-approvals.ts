import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { OrganizationEmployeeReview } from "@/lib/journal/organization-approvals-model";
import { isConfirmedEntry, type ConfirmationRow } from "@/lib/journal/review-status";
import { countedOnce } from "@/lib/journal/counted-once";
import { readOtherEmployeeApprovalCounts } from "@/lib/operations/org-members";

const OWN_ENTRIES_LIMIT = 200;
/** The relationships the review RPC accepts as a reviewer in the entry's organization. */
const REVIEWER_RELATIONSHIPS = new Set(["manager", "owner", "external_manager"]);

/** Explain a previously valid queue link after its reader's relationship changes. */
export async function readerReviewsOrganization(client: Awaited<ReturnType<typeof createClient>>, userId: string, organizationId: string) {
  const { data, error } = await client.from("engagement_contexts")
    .select("relationship_slug")
    .eq("organization_id", organizationId)
    .eq("profile_id", userId)
    .eq("status", "active")
    .in("relationship_slug", [...REVIEWER_RELATIONSHIPS])
    .limit(1);
  return error || !data ? null : data.length > 0;
}

/**
 * The facts beside the review queue on the organization's first screen, read under the
 * caller's own RLS, starting from one read of the organization's active engagements. A
 * failed read is null, never zero. Approvals themselves stay on the one queue
 * (`fetchQuickReviewQueue`) and the one write chain.
 */
export async function readOrganizationApprovalFacts(organizationId: string): Promise<{
  employees: OrganizationEmployeeReview | null;
  ownUnconfirmed: number | null;
  otherReviewer: boolean | null;
  /** Does the reader hold a reviewer relationship here? Null: the read failed. Optional,
   *  so a caller's own fallback without it stays valid. */
  readerReviews?: boolean | null;
}> {
  const unknown = { employees: null, ownUnconfirmed: null, otherReviewer: null, readerReviews: null };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return unknown;

  const { data, count, error } = await supabase
    .from("engagement_contexts")
    .select("id, profile_id, relationship_slug, journal_review_enabled", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("status", "active");
  if (error) return unknown;
  const rows = data ?? [];
  // A partial organization selection cannot establish who reviews or which
  // contexts belong to this reader. Ask those narrower questions under RLS.
  if (!data || count !== rows.length) {
    const [employees, own, readerReviews] = await Promise.all([
      readOtherEmployeeApprovalCounts(supabase, organizationId, user.id),
      readOwnUnconfirmedEntryIds(organizationId),
      readerReviewsOrganization(supabase, user.id, organizationId),
    ]);
    let otherReviewer: boolean | null = null;
    if (readerReviews) {
      const other = await supabase.from("engagement_contexts").select("id")
        .eq("organization_id", organizationId).eq("status", "active")
        .neq("profile_id", user.id).in("relationship_slug", [...REVIEWER_RELATIONSHIPS]).limit(1);
      if (!other.error && other.data) otherReviewer = other.data.length > 0;
    }
    return { employees, ownUnconfirmed: own?.length ?? null, readerReviews, otherReviewer };
  }
  const own = rows.filter((r) => r.profile_id === user.id);
  const others = rows.filter((r) => r.profile_id !== user.id);
  // Only a reader who manages the organization can see its other managers. For anyone
  // else, seeing none says nothing.
  const readerManages = own.some((r) => REVIEWER_RELATIONSHIPS.has(r.relationship_slug));
  const otherReviewer = readerManages ? others.some((r) => r.profile_id !== null && REVIEWER_RELATIONSHIPS.has(r.relationship_slug)) : null;

  // PostgREST can cap the returned rows. Count this selection locally only
  // when the response proves every active relationship is present.
  const employees = others.filter((row) => row.relationship_slug === "employee");
  const unconfirmed = await ownUnconfirmedIds(supabase, own.map((r) => r.id), user.id);
  return {
    employees: { total: employees.length, reviewOff: employees.filter((row) => row.journal_review_enabled !== true).length },
    ownUnconfirmed: unconfirmed?.length ?? null,
    otherReviewer,
    readerReviews: readerManages,
  };
}

/** Same set as the company notice, under the signed-in person's own active engagements. */
export async function readOwnUnconfirmedEntryIds(organizationId: string): Promise<string[] | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, count, error } = await supabase.from("engagement_contexts")
    .select("id", { count: "exact" }).eq("profile_id", user.id).eq("organization_id", organizationId).eq("status", "active");
  return error || !data || count !== data.length ? null : ownUnconfirmedIds(supabase, data.map((row) => row.id), user.id);
}

async function ownUnconfirmedIds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  contextIds: string[],
  userId: string,
): Promise<string[] | null> {
  if (contextIds.length === 0) return [];
  const { data: entries, error: entryError } = await supabase
    .from("journal_entries")
    .select("id, correction_of")
    .in("engagement_context_id", contextIds)
    .is("superseded_by", null)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(OWN_ENTRIES_LIMIT);
  if (entryError) return null;
  const entryIds = countedOnce(entries ?? []).map((e) => e.id);
  if (entryIds.length === 0) return [];
  // By the one rule: only someone else's decision confirms, and the latest one stands.
  const { data: confirmations, error: confirmationError } = await supabase
    .from("journal_entry_confirmations")
    .select("entry_id, confirmation_scope, created_at, confirmer_id")
    .in("entry_id", entryIds);
  if (confirmationError) return null;
  const byEntry = new Map<string, ConfirmationRow[]>();
  for (const c of (confirmations ?? []) as (ConfirmationRow & { entry_id: string })[]) {
    byEntry.set(c.entry_id, [...(byEntry.get(c.entry_id) ?? []), c]);
  }
  return entryIds.filter((id) => !isConfirmedEntry(byEntry.get(id), userId));
}
