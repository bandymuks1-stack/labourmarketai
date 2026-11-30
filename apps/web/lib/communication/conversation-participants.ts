import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { readCounterpartIdentities } from "./contact-permission";

/**
 * What the thread page needs to manage participants, read under the VIEWER's
 * own session (RLS) — no service client, no profile read:
 *   - the thread's live participants;
 *   - the people the viewer may add: the counterparts of the viewer's own
 *     direct threads (people they already talk with), minus those already in.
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
): Promise<{ participants: ParticipantRow[]; candidates: ParticipantCandidate[] }> {
  const [live, counterparts] = await Promise.all([
    asAny(supabase)
      .from("conversation_participants")
      .select("profile_id, added_at")
      .eq("conversation_id", conversation.id)
      .is("revoked_at", null)
      .order("added_at", { ascending: true }),
    directCounterparts(supabase, viewerId),
  ]);
  const liveIds = ((live.data ?? []) as { profile_id: string }[]).map((r) => r.profile_id);
  const participants = liveIds.map((id) => ({
    profileId: id,
    name: counterparts.get(id) ?? null,
    isSelf: id === viewerId,
    isCreator: id === conversation.created_by,
  }));
  const inThread = new Set(liveIds);
  const candidates = [...counterparts.entries()]
    .filter(([id]) => !inThread.has(id) && id !== viewerId)
    .map(([profileId, name]) => ({ profileId, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { participants, candidates };
}
