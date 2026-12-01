import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { CONVERSATION_ATTACHMENT_BUCKET } from "@/lib/communication/attachment-model";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * After a person is removed from a thread: purge Supabase's storage CDN copy
 * of every file of that thread.
 *
 * WHY. The private bucket's access check (`can_read_conversation_attachment_path`)
 * refuses a removed participant at once, and the app's door
 * (`app/api/communication/attachments/[attachmentId]`) re-checks every request.
 * But Storage's Smart CDN keeps an edge copy of an object it has served, and a
 * removed participant who calls `/storage/v1/object/authenticated/...` directly
 * with their own session was still served that copy (cf-cache-status HIT, no
 * origin access check logged; production walk prod-chat-revocation, KNOWN
 * LIMIT). Supabase documents a per-object CDN purge for exactly this
 * (https://supabase.com/docs/guides/storage/cdn/purge-cdn-cache, up to 60 s to
 * propagate). Purging changes nothing stored: no copy, no move, no delete, so
 * the files, the attachment rows and the messages (work and communication
 * evidence) stay exactly as they are, and the remaining participants keep
 * reading the same objects (their next read is one origin fetch).
 *
 * WHEN. Only after the caller's own `revoke_conversation_participant` call
 * succeeded (the database decided the authority), and also on
 * `already_revoked`, so repeating the removal retries the purge. The purge is
 * idempotent and order-free: a concurrent re-add or a second removal only
 * causes another origin fetch, never an inconsistency, so it needs no lock.
 * The caller does not wait for it: the removal answers as soon as the
 * database accepted it, and the purge finishes in the background within
 * DEADLINE_MS (each call has its own timeout, failed paths get one delayed
 * retry pass).
 *
 * WHO. The purge endpoint accepts only the service key (documented), so this
 * runs on the server with the admin client, scoped to the one thread whose
 * removal just succeeded. Object paths never leave the server and are never
 * logged; failures log counts only. A failed purge never fails the removal
 * (the grant is already gone); the result (`partial` / `error`, with
 * counts) is logged by the caller.
 */

export type AttachmentCdnPurgeResult = {
  status: "ok" | "none" | "partial" | "error";
  purged: number;
  failed: number;
};

/** Upper bound of objects one removal purges (a thread page reads 500). */
export const CDN_PURGE_MAX_OBJECTS = 2000;
const READ_PAGE = 1000;
const CONCURRENCY = 4;
const ATTEMPTS = 2;
/** One purge call's timeout. */
export const CDN_PURGE_CALL_TIMEOUT_MS = 5_000;
/** The whole purge stops starting new calls after this. */
export const CDN_PURGE_DEADLINE_MS = 60_000;
/** Pause before the one retry pass over failed paths. */
export const CDN_PURGE_RETRY_DELAY_MS = 3_000;

type PurgeClient = Pick<SupabaseClient, "from" | "storage">;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: PurgeClient): any {
  return c;
}

async function purgeOne(client: PurgeClient, path: string): Promise<boolean> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const { error } = await asAny(client)
        .storage.from(CONVERSATION_ATTACHMENT_BUCKET)
        .purgeCache(path, undefined, { signal: AbortSignal.timeout(CDN_PURGE_CALL_TIMEOUT_MS) });
      if (!error) return true;
    } catch {
      // network error: retry once, then report
    }
  }
  return false;
}

export async function purgeConversationAttachmentCdn(
  conversationId: string,
  client: PurgeClient = createAdminClient() as unknown as PurgeClient,
  opts: { retryDelayMs?: number; deadlineMs?: number } = {},
): Promise<AttachmentCdnPurgeResult> {
  const deadline = Date.now() + (opts.deadlineMs ?? CDN_PURGE_DEADLINE_MS);
  const retryDelayMs = opts.retryDelayMs ?? CDN_PURGE_RETRY_DELAY_MS;
  // Paged under the server's 1000-row cap (row-cap-1000 guard), in id order so
  // pages neither skip nor repeat a row.
  const rows: { storage_path?: string | null }[] = [];
  let truncated = false;
  for (let from = 0; from < CDN_PURGE_MAX_OBJECTS; from += READ_PAGE) {
    const to = Math.min(from + READ_PAGE, CDN_PURGE_MAX_OBJECTS) - 1;
    const { data, error } = await asAny(client)
      .from("conversation_message_attachments")
      .select("storage_path")
      .eq("conversation_id", conversationId)
      .order("id")
      .range(from, to)
      .abortSignal(AbortSignal.timeout(CDN_PURGE_CALL_TIMEOUT_MS));
    if (error) {
      console.error("[communication] attachment CDN purge: path read failed:", error.code ?? "unknown");
      return { status: "error", purged: 0, failed: 0 };
    }
    const page = (data ?? []) as { storage_path?: string | null }[];
    rows.push(...page);
    if (page.length < to - from + 1) break;
    // A full last page at the cap: there may be more rows than one removal
    // purges. Report it; never claim "ok".
    if (to + 1 >= CDN_PURGE_MAX_OBJECTS) truncated = true;
  }
  const paths = [
    ...new Set(
      rows
        .map((r) => r.storage_path)
        .filter((p): p is string => typeof p === "string" && p.startsWith(`${conversationId}/`)),
    ),
  ];
  if (paths.length === 0) return { status: "none", purged: 0, failed: 0 };

  const runPass = async (list: string[]): Promise<string[]> => {
    const failedPaths: string[] = [];
    for (let i = 0; i < list.length; i += CONCURRENCY) {
      const batch = list.slice(i, i + CONCURRENCY);
      if (Date.now() > deadline) {
        failedPaths.push(...list.slice(i));
        break;
      }
      const results = await Promise.all(batch.map((p) => purgeOne(client, p)));
      results.forEach((ok, k) => {
        if (!ok) failedPaths.push(batch[k]);
      });
    }
    return failedPaths;
  };

  let failedPaths = await runPass(paths);
  if (failedPaths.length > 0 && Date.now() + retryDelayMs < deadline) {
    await new Promise((r) => setTimeout(r, retryDelayMs));
    failedPaths = await runPass(failedPaths);
  }
  const failed = failedPaths.length;
  const purged = paths.length - failed;
  if (failed > 0) {
    console.error(`[communication] attachment CDN purge: ${failed} of ${paths.length} not purged`);
  }
  if (truncated) {
    console.error(`[communication] attachment CDN purge: thread has more than ${CDN_PURGE_MAX_OBJECTS} files; the rest were not purged`);
  }
  return { status: failed === 0 && !truncated ? "ok" : "partial", purged, failed };
}
