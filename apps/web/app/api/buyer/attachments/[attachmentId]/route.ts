import type { SupabaseClient } from "@supabase/supabase-js";

import { refusalStatus, resolveApiIdentity } from "@/lib/api/api-identity";
import { ATTACHMENTS_BUCKET, isAllowedMimeType } from "@/lib/buyer/customer-request-attachments";
import { conversationAttachmentDisposition } from "@/lib/communication/attachment-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/buyer/attachments/:attachmentId — opens a file attached to a buyer
 * request. The files could be uploaded, listed and counted since 0029, but the
 * helper that opened them never had a caller: neither the buyer nor the
 * reviewing admin could read one.
 *
 * Same shape as the chat attachment door: the CALLER's own client decides
 * (row RLS and bucket policies of 0029 — the owner or a platform admin), one
 * 404 for "missing" and "not yours", and the bytes are streamed with no-store
 * so no storage link exists that could outlive a removal.
 *
 * An admin opening someone else's file leaves an `audit_logs` row (0001: admin
 * insert, append-only). No record, no bytes.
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

  const auth = await resolveApiIdentity(req);
  if (!auth.ok) return refuse(refusalStatus(auth.reason));
  const { supabase, userId } = auth.identity;

  const { data, error } = await asAny(supabase)
    .from("customer_request_attachments")
    .select("id, profile_id, storage_path, mime_type, file_name")
    .eq("id", attachmentId)
    .maybeSingle();
  if (error) return refuse(error.code === "42P01" ? 404 : 500);
  const row = data as {
    profile_id: string;
    storage_path: string;
    mime_type: string;
    file_name: string;
  } | null;
  if (!row || !isAllowedMimeType(row.mime_type)) return refuse(404);

  const file = await supabase.storage.from(ATTACHMENTS_BUCKET).download(row.storage_path);
  if (file.error || !file.data) return refuse(404);

  // RLS returns another person's row to a platform admin only.
  if (row.profile_id !== userId) {
    const logged = await asAny(supabase).from("audit_logs").insert({
      actor_id: userId,
      action: "admin_open_request_attachment",
      entity: "customer_request_attachments",
      entity_id: attachmentId,
    });
    if (logged.error) {
      console.error("[buyer-attachment] admin opening not recorded", logged.error.code);
      return refuse(503);
    }
  }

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
