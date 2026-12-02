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
 * The caller waits only for the path read (one query under its own session,
 * while its request is still live); the purge then finishes in the background within
 * DEADLINE_MS (each call has its own timeout, failed paths get one delayed
 * retry pass).
 *
 * WHO. Two clients, two jobs. The file paths are read with the CALLER's own
 * session (`readConversationAttachmentPaths`): `service_role` holds no grant on
 * `conversation_message_attachments` (only `authenticated` SELECT, under RLS),
 * so a service-client read is refused with 42501 and nothing gets purged
 * (production, 2026-12-01: the read 403'd and no `/storage/v1/cdn/` request was
 * ever made). The caller can read every file of the thread after the revoke:
 * the database lets only the thread's creator (never revocable) or a platform
 * admin (`is_admin()` in the SELECT policy) remove someone. The purge itself
 * (`DELETE /storage/v1/cdn/{bucket}/{path}`) accepts only the service key
 * (documented), so it runs on the server with the admin client, scoped to the
 * paths of the one thread whose removal just succeeded. Object paths never
 * leave the server and are never logged; failures log counts only. A failed
 * purge never fails the removal (the grant is already gone); the result
 * (`partial` / `error`, with counts) is logged by the caller.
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

type PathReader = Pick<SupabaseClient, "from">;
type PurgeClient = Pick<SupabaseClient, "storage">;

/** The thread's file paths, as the caller's own session reads them. */
export type ConversationAttachmentPaths = { paths: string[]; truncated: boolean };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: unknown): any {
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

/**
 * Read the storage paths of every file of a thread with the CALLER's own
 * RLS-scoped client (see WHY above: the service role has no grant on this
 * table). Returns null when the read failed (logged, code only); never throws.
 */
export async function readConversationAttachmentPaths(
  reader: PathReader,
  conversationId: string,
): Promise<ConversationAttachmentPaths | null> {
  // Paged under the server's 1000-row cap (row-cap-1000 guard), in id order so
  // pages neither skip nor repeat a row.
  const rows: { storage_path?: string | null }[] = [];
  let truncated = false;
  try {
    for (let from = 0; from < CDN_PURGE_MAX_OBJECTS; from += READ_PAGE) {
      const to = Math.min(from + READ_PAGE, CDN_PURGE_MAX_OBJECTS) - 1;
      const { data, error } = await asAny(reader)
        .from("conversation_message_attachments")
        .select("storage_path")
        .eq("conversation_id", conversationId)
        .order("id")
        .range(from, to)
        .abortSignal(AbortSignal.timeout(CDN_PURGE_CALL_TIMEOUT_MS));
      if (error) {
        console.error("[communication] attachment CDN purge: path read failed:", error.code ?? "unknown");
        return null;
      }
      const page = (data ?? []) as { storage_path?: string | null }[];
      rows.push(...page);
      if (page.length < to - from + 1) break;
      // A full last page at the cap: there may be more rows than one removal
      // purges. Report it; never claim "ok".
      if (to + 1 >= CDN_PURGE_MAX_OBJECTS) truncated = true;
    }
  } catch {
    console.error("[communication] attachment CDN purge: path read failed: exception");
    return null;
  }
  const paths = [
    ...new Set(rows.map((r) => r.storage_path).filter((p): p is string => typeof p === "string" && p.length > 0)),
  ];
  return { paths, truncated };
}

export async function purgeConversationAttachmentCdn(
  conversationId: string,
  read: ConversationAttachmentPaths,
  client: PurgeClient = createAdminClient() as unknown as PurgeClient,
  opts: { retryDelayMs?: number; deadlineMs?: number } = {},
): Promise<AttachmentCdnPurgeResult> {
  const deadline = Date.now() + (opts.deadlineMs ?? CDN_PURGE_DEADLINE_MS);
  const retryDelayMs = opts.retryDelayMs ?? CDN_PURGE_RETRY_DELAY_MS;
  const truncated = read.truncated;
  // The service key may purge only this thread's own folder.
  const paths = [...new Set(read.paths.filter((p) => typeof p === "string" && p.startsWith(`${conversationId}/`)))];
  if (paths.length === 0) return { status: truncated ? "partial" : "none", purged: 0, failed: 0 };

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
