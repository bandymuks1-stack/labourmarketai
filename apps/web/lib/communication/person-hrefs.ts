import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Profile id → that person's page, only for people the viewer may already
 * read: the row comes back through the `workers` select policy
 * (`can_view_worker`), the same rule the page itself applies. Anybody else is
 * simply absent, and their name stays text. Ids only; no name is read here.
 */
export async function readPersonHrefs(
  supabase: SupabaseClient,
  profileIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (profileIds.length === 0) return out;
  const { data, error } = await supabase
    .from("workers")
    .select("id, profile_id")
    .in("profile_id", [...new Set(profileIds)]);
  if (error) return out;
  for (const row of (data ?? []) as { id: string; profile_id: string | null }[]) {
    if (row.profile_id) out.set(row.profile_id, `/dashboard/people/${row.id}`);
  }
  return out;
}
