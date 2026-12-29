import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import type { Database } from "@/lib/supabase/types";

/** Resolve the learning item's source in the caller's session. A queue row is
 * visible to its subject as well as managers. The subject uses their own
 * journal; this inbox door is for a different person's review. */
export async function readLearningJournalSource(client: SupabaseClient<Database>, reviewId: unknown, userId: string) {
  if (!isUuid(reviewId)) return { kind: "unavailable" } as const;

  const [queue, ownWorker] = await Promise.all([
    client.from("learning_review_queue")
      .select("id, journal_entry_id, subject_worker_id, organization_id, entry:journal_entries!learning_review_queue_journal_entry_id_fkey(id, worker_id, original_text, created_at, deleted_at, superseded_by, context:engagement_contexts!journal_entries_engagement_context_id_fkey(organization_id))")
      .eq("id", reviewId)
      .maybeSingle(),
    client.from("workers").select("id").eq("profile_id", userId).maybeSingle(),
  ]);
  if (queue.error || ownWorker.error) return { kind: "read-failed" } as const;

  const item = queue.data;
  const entry = item?.entry;
  if (!item || !entry || entry.deleted_at || entry.superseded_by || item.subject_worker_id === ownWorker.data?.id
    || entry.id !== item.journal_entry_id || entry.worker_id !== item.subject_worker_id
    || entry.context?.organization_id !== item.organization_id) return { kind: "unavailable" } as const;

  return {
    kind: "ok", reviewId: item.id, organizationId: item.organization_id,
    workerId: item.subject_worker_id, entryId: entry.id, text: entry.original_text, createdAt: entry.created_at,
  } as const;
}
