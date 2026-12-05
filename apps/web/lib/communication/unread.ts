import "server-only";

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

type Participant = { conversation_id: string; last_read_at: string | null };
export const CONVERSATION_ID_BATCH = 75;
const MESSAGE_PAGE = 500;
const PARTICIPANT_PAGE = 500;

export const readActiveConversationParticipants = cache(async (supabase: SupabaseClient, profileId: string) => {
  const participants = () => asAny(supabase)
    .from("conversation_participants")
    .select("conversation_id, last_read_at", { count: "exact" })
    .eq("profile_id", profileId)
    .is("revoked_at", null);
  // A short page establishes completion even when count metadata is absent.
  // A full page continues by unique conversation ID in the same personal scope.
  const all: Participant[] = [];
  let cursor: string | undefined;
  let expected: number | undefined;
  while (true) {
    const page = participants().order("conversation_id", { ascending: true });
    const result = await (cursor ? page.gt("conversation_id", cursor) : page).limit(PARTICIPANT_PAGE);
    if (result.error) return result;
    const rows = result.data as Participant[] | null;
    if (!Array.isArray(rows)) break;
    if (Number.isSafeInteger(result.count) && result.count >= 0) {
      if (expected === undefined) expected = all.length + result.count;
      else if (expected !== all.length + result.count) break;
    }
    const last = rows.at(-1)?.conversation_id;
    if (last && cursor && last <= cursor) break;
    all.push(...rows);
    if (all.length === expected || (rows.length < PARTICIPANT_PAGE && expected === undefined)) {
      return { data: all, error: null };
    }
    if (!last || (expected !== undefined && all.length > expected)) break;
    cursor = last;
  }
  return { data: null, error: { code: "participant_list_unavailable" } };
});

/**
 * REAL unread state for the signed-in user's conversations (audit PR5).
 *
 * v1 counted only never-opened threads (`last_read_at IS NULL`), so a new
 * reply in a thread the user had opened once was invisible everywhere — the
 * exact "weak unread" gap the root-cause audit flagged. A conversation is now
 * unread when SOMEONE ELSE's message is newer than the caller's
 * `last_read_at` (or the caller never opened a thread that has counterpart
 * messages). The caller's own messages never mark a thread unread.
 *
 * Within each batch only the newest counterpart message per thread matters.
 * When a busy conversation fills a page, continue with the unresolved threads.
 *
 * TWO READERS, ONE BODY (SEP-7: UNKNOWN ≠ ZERO). `getUnreadConversationIdsResult`
 * tells a FAILED read ("unavailable") from a successful empty one
 * ("ok" with no ids); surfaces that must not render a failure as "nothing
 * unread" (the home's door) use it. `getUnreadConversationIds` keeps its
 * historical, deliberately lossy shape for badges — a badge must never crash
 * the shell, and "no badge" is its honest default — by delegating.
 */
export type UnreadConversationIdsResult =
  | { readonly status: "ok"; readonly ids: ReadonlySet<string> }
  | { readonly status: "unavailable" };

// Request-cached (P0 latency audit): the auth-shell spine and page surfaces
// need this read in the same SSR pass — one query set per request, not two.
export const getUnreadConversationIdsResult = cache(
  async (): Promise<UnreadConversationIdsResult> => {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { status: "unavailable" };

    const { data: participantsRaw, error: pErr } = await readActiveConversationParticipants(supabase, user.id);
    if (pErr) return { status: "unavailable" };
    const lastReadByConv = new Map<string, string | null>(
      ((participantsRaw ?? []) as { conversation_id: string; last_read_at: string | null }[]).map(
        (p) => [p.conversation_id, p.last_read_at],
      ),
    );
    if (lastReadByConv.size === 0) return { status: "ok", ids: new Set() };

    const unread = new Set<string>();
    const ids = [...lastReadByConv.keys()];
    for (let offset = 0; offset < ids.length; offset += CONVERSATION_ID_BATCH) {
      const pending = new Set(ids.slice(offset, offset + CONVERSATION_ID_BATCH));
      while (pending.size) {
        const { data, error } = await asAny(supabase)
          .from("conversation_messages")
          .select("conversation_id, author_id, created_at")
          .in("conversation_id", [...pending])
          .neq("author_id", user.id)
          .order("created_at", { ascending: false })
          .limit(MESSAGE_PAGE);
        if (error || !Array.isArray(data)) return { status: "unavailable" };
        const before = pending.size;
        for (const message of data) {
          if (!pending.delete(message.conversation_id)) continue;
          const lastRead = lastReadByConv.get(message.conversation_id);
          if (lastRead === null || (lastRead && Date.parse(message.created_at) > Date.parse(lastRead))) {
            unread.add(message.conversation_id);
          }
        }
        if (data.length < MESSAGE_PAGE) break;
        if (pending.size === before) return { status: "unavailable" };
      }
    }
    return { status: "ok", ids: unread };
  } catch {
    return { status: "unavailable" };
  }
  },
);

/** The historical shape: any failure reads as the empty state (badges). */
export const getUnreadConversationIds = cache(
  async (): Promise<ReadonlySet<string>> => {
    const result = await getUnreadConversationIdsResult();
    return result.status === "ok" ? result.ids : new Set();
  },
);

/**
 * Count of unread conversations — backs the Žinutės nav badge and the bell.
 * Same real semantics as getUnreadConversationIds (one source, no drift).
 */
export async function getUnreadConversationCount(): Promise<number> {
  return (await getUnreadConversationIds()).size;
}
