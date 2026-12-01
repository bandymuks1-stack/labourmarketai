import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { conversationAttachmentHref } from "@/lib/communication/attachment-model";

/**
 * Conversation message attachments — server read layer (user-journey
 * repair v1): RLS-scoped metadata reads. The bytes are served only by the
 * app's own door (`app/api/communication/attachments/[attachmentId]`), which
 * re-checks access on every request: no storage URL, signed or public, ever
 * reaches the browser (a cached storage URL outlived a removal in production
 * walk 46509628944). No service_role; graceful degradation while the
 * owner-gated migration 20260712130000 is not applied.
 */

export type ConversationMessageAttachment = {
  id: string;
  conversationId: string;
  messageId: string;
  uploaderId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storagePath: string;
  createdAt: string;
  /** The app's attachment door for this file (access re-checked per request). */
  href: string;
};

export type ConversationAttachmentsRead =
  | { status: "ok"; byMessage: Map<string, ConversationMessageAttachment[]> }
  | { status: "needs-migration" }
  | { status: "error" };

// Generated DB types don't include the draft table yet (regenerated after
// the owner applies the migration). RLS still enforces access at runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase as unknown;
}

/** Read every attachment of a conversation the caller may see (RLS: live
 *  participants, from the moment they were added) and link each to the app's
 *  door. One query, bounded by the thread page's own message limit. */
export async function listConversationAttachments(
  conversationId: string,
): Promise<ConversationAttachmentsRead> {
  const supabase = await createClient();
  const { data, error } = await asAny(supabase)
    .from("conversation_message_attachments")
    .select(
      "id, conversation_id, message_id, uploader_id, file_name, mime_type, file_size_bytes, storage_path, created_at",
    )
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .limit(500);

  if (error) {
    // 42P01 = relation missing → the draft migration is not applied yet.
    if (error.code === "42P01" || /conversation_message_attachments/.test(error.message ?? "")) {
      return { status: "needs-migration" };
    }
    console.error("[communication] attachment read failed:", error.code ?? "unknown");
    return { status: "error" };
  }

  const rows = (data ?? []) as Array<{
    id: string;
    conversation_id: string;
    message_id: string;
    uploader_id: string;
    file_name: string;
    mime_type: string;
    file_size_bytes: number;
    storage_path: string;
    created_at: string;
  }>;

  const byMessage = new Map<string, ConversationMessageAttachment[]>();
  for (const row of rows) {
    const item: ConversationMessageAttachment = {
      id: row.id,
      conversationId: row.conversation_id,
      messageId: row.message_id,
      uploaderId: row.uploader_id,
      fileName: row.file_name,
      mimeType: row.mime_type,
      fileSizeBytes: row.file_size_bytes,
      storagePath: row.storage_path,
      createdAt: row.created_at,
      href: conversationAttachmentHref(row.id),
    };
    const list = byMessage.get(row.message_id);
    if (list) list.push(item);
    else byMessage.set(row.message_id, [item]);
  }
  return { status: "ok", byMessage };
}
