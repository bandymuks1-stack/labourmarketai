import type { SupabaseClient } from "@supabase/supabase-js";

import { refusalStatus, resolveApiIdentity } from "@/lib/api/api-identity";
import {
  CONVERSATION_ATTACHMENT_BUCKET,
  conversationAttachmentDisposition,
  isAllowedConversationAttachmentMime,
} from "@/lib/communication/attachment-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/communication/attachments/:attachmentId — the ONE door to a chat
 * attachment's bytes (owner condition for #3878: a removed participant loses
 * access).
 *
 * WHY NOT A SIGNED LINK. Supabase's storage CDN keeps serving a cached object
 * for a URL it has seen: a signed link keeps working after its token expires,
 * and production walk 46509628944 showed an authenticated storage read served
 * from the CDN to a REMOVED participant with no access check at all. A link
 * the browser holds can therefore outlive the person's place in the thread.
 *
 * So the browser never gets a storage URL. Every request is decided here, now,
 * with the CALLER's own client (no service role):
 *   1. the attachment row must answer under RLS — its policy admits only a
 *      live participant who may read the message (visible_from, 20261130080000)
 *      or a platform admin; anyone else gets the same 404 as a missing row;
 *   2. the bytes are read server-side with the same client and streamed back
 *      with `Cache-Control: private, no-store`, so neither the browser nor any
 *      shared cache keeps a copy to serve later.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NO_STORE = "private, no-store, max-age=0";

function refuse(status: number): Response {
  return new Response(null, { status, headers: { "Cache-Control": NO_STORE } });
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ attachmentId: string }> },
) {
  const { attachmentId } = await params;
  if (!UUID_RX.test(attachmentId)) return refuse(404);

  // Cookie session (the thread page) or bearer token, through the one resolver.
  const auth = await resolveApiIdentity(req);
  if (!auth.ok) return refuse(refusalStatus(auth.reason));
  const { supabase } = auth.identity;

  // RLS answers or it does not — one 404 for "missing" and "not yours".
  const { data, error } = await asAny(supabase)
    .from("conversation_message_attachments")
    .select("id, storage_path, mime_type, file_name")
    .eq("id", attachmentId)
    .maybeSingle();
  if (error) return refuse(error.code === "42P01" ? 404 : 500);
  const row = data as { id: string; storage_path: string; mime_type: string; file_name: string } | null;
  if (!row || !isAllowedConversationAttachmentMime(row.mime_type)) return refuse(404);

  const file = await supabase.storage.from(CONVERSATION_ATTACHMENT_BUCKET).download(row.storage_path);
  if (file.error || !file.data) return refuse(404);

  return new Response(file.data, {
    status: 200,
    headers: {
      "Content-Type": row.mime_type,
      "Content-Disposition": conversationAttachmentDisposition(row.mime_type, row.file_name),
      "Cache-Control": NO_STORE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
