import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { readCounterpartIdentities } from "./contact-permission";

/**
 * What the thread page needs to manage participants, read under the VIEWER's
 * own session (RLS) — no service client, no profile read:
 *   - the thread's live participants;
 *   - the people the viewer may add: the counterparts of the viewer's own
 *     direct threads (people they already talk with), minus those already in;
 *   - the thread's FORMER participants (removed, row kept), so a removed
 *     person can be added again from the thread itself, even when the
 *     thread was their only conversation with the viewer (Codex P2, #3878).
 * Names come only from the safe identity reader (`readCounterpartIdentities`,
 * the same one the inbox and thread header use); a person without a permitted
 * name stays nameless (null), never invented. Whether a candidate may really
 * be added is decided again by the §8.1 gate on the server when they are.
 */
export type ParticipantRow = { profileId: string; name: string | null; isSelf: boolean; isCreator: boolean };
export type ParticipantCandidate = { profileId: string; name: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** Profile id → permitted name, from the viewer's own direct threads. */
async function directCounterparts(supabase: SupabaseClient, viewerId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const mine = await asAny(supabase)
    .from("conversation_participants")
    .select("conversation_id")
    .eq("profile_id", viewerId)
    .is("revoked_at", null)
    .limit(500);
  const myIds = ((mine.data ?? []) as { conversation_id: string }[]).map((r) => r.conversation_id);
  if (mine.error || myIds.length === 0) return out;
  const direct = await asAny(supabase).from("conversations").select("id").in("id", myIds).eq("kind", "direct").limit(200);
  const directIds = ((direct.data ?? []) as { id: string }[]).map((r) => r.id);
  if (direct.error || directIds.length === 0) return out;
  const [others, names] = await Promise.all([
    asAny(supabase)
      .from("conversation_participants")
      .select("conversation_id, profile_id")
      .in("conversation_id", directIds)
      .is("revoked_at", null)
      .neq("profile_id", viewerId),
    readCounterpartIdentities(directIds),
  ]);
  for (const r of (others.data ?? []) as { conversation_id: string; profile_id: string }[]) {
    const name = names.get(r.conversation_id);
    if (name && !out.has(r.profile_id)) out.set(r.profile_id, name);
  }
  return out;
}

export async function readConversationParticipants(
  supabase: SupabaseClient,
  viewerId: string,
  conversation: { id: string; created_by: string },
): Promise<{ participants: ParticipantRow[]; former: ParticipantRow[]; candidates: ParticipantCandidate[] }> {
  const [rows, counterparts] = await Promise.all([
    asAny(supabase)
      .from("conversation_participants")
      .select("profile_id, added_at, revoked_at")
      .eq("conversation_id", conversation.id)
      .order("added_at", { ascending: true }),
    directCounterparts(supabase, viewerId),
  ]);
  const all = (rows.data ?? []) as { profile_id: string; revoked_at: string | null }[];
  const liveIds = all.filter((r) => r.revoked_at == null).map((r) => r.profile_id);
  const participants = liveIds.map((id) => ({
    profileId: id,
    name: counterparts.get(id) ?? null,
    isSelf: id === viewerId,
    isCreator: id === conversation.created_by,
  }));
  // Re-adding goes through the same §8.1 gate as any add.
  const former = all
    .filter((r) => r.revoked_at != null && r.profile_id !== viewerId && r.profile_id !== conversation.created_by)
    .map((r) => ({ profileId: r.profile_id, name: counterparts.get(r.profile_id) ?? null, isSelf: false, isCreator: false }));
  const inThread = new Set(all.map((r) => r.profile_id));
  const candidates = [...counterparts.entries()]
    .filter(([id]) => !inThread.has(id) && id !== viewerId)
    .map(([profileId, name]) => ({ profileId, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { participants, former, candidates };
}
