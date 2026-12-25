import { createClient } from "@/lib/supabase/client";

/**
 * Work-report photo upload (free tier: ONE photo per journal entry).
 *
 * Browser-side helper used by the journal composer AFTER the entry has been
 * saved. The blob goes straight to the private 'journal-entry-photos' bucket
 * (owner-scoped storage RLS), then the metadata row is registered through
 * the SECURITY DEFINER RPC, which re-checks ownership, MIME, size and the
 * server-enforced 1-photo free limit (migration 20260612091000).
 *
 * Honest degradation: when the storage bucket / RPC is not provisioned yet
 * the caller gets "not-ready" and shows the truthful "not available yet"
 * note — the entry itself stays saved either way.
 *
 * A PERSON'S RECORD IS NEVER CAPPED BY AN ORGANIZATION (OI-196, owner rule
 * 2026-12-09: no plan, add-on or organization limit may restrict a person's
 * right to their own professional history, competences or Living CV). A
 * journal photo is the worker's own work evidence, so this path never asks an
 * organization's storage cap, plan or entitlements — not even for an entry
 * made in an organization's engagement context, and not when that
 * organization's usage cannot be read. The photo may still be COUNTED in the
 * organization's stored-bytes total (`org_storage_used_bytes_v1`, accounting
 * only); it is never refused because of it. The abuse bounds that do not
 * depend on any plan stay: MIME allow-list + 5 MB per file (here and in the
 * register RPC), one photo per entry (server-enforced), owner-scoped storage
 * RLS. Pinned by lib/guards/personal-history-never-plan-capped.test.ts.
 */

export const JOURNAL_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const JOURNAL_PHOTO_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
/** Free tier allows exactly one photo per entry (more = future VIP/Pro). */
export const JOURNAL_PHOTO_FREE_LIMIT = 1;

export type JournalPhotoUploadResult =
  | "uploaded"
  | "invalid"
  | "limit"
  /** No longer produced (OI-196: no organization cap on a person's photo).
   *  Kept so the composer's outcome copy stays one stable vocabulary. */
  | "quota"
  | "not-ready"
  | "failed";

export function isValidJournalPhoto(file: File): boolean {
  return (
    (JOURNAL_PHOTO_MIME_TYPES as readonly string[]).includes(file.type) &&
    file.size > 0 &&
    file.size <= JOURNAL_PHOTO_MAX_BYTES
  );
}

export async function uploadJournalEntryPhoto(
  entryId: string,
  file: File,
): Promise<JournalPhotoUploadResult> {
  if (!isValidJournalPhoto(file)) return "invalid";

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return "failed";

  const photoId = crypto.randomUUID();
  const safeName =
    file.name.replace(/[^\w.\-]+/g, "_").slice(-100) || "photo.jpg";
  // Path contract pinned by the RPC + storage policies:
  //   <profile_id>/<entry_id>/<photo_id>/<filename>
  const path = `${user.id}/${entryId}/${photoId}/${safeName}`;

  const uploaded = await supabase.storage
    .from("journal-entry-photos")
    .upload(path, file, { contentType: file.type });
  if (uploaded.error) {
    const msg = uploaded.error.message?.toLowerCase() ?? "";
    if (msg.includes("bucket") && msg.includes("not")) return "not-ready";
    console.error("[journal-photo] storage upload failed:", uploaded.error);
    return "failed";
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).rpc("register_journal_entry_photo", {
    p_photo_id: photoId,
    p_entry_id: entryId,
    p_file_name: safeName,
    p_mime_type: file.type,
    p_file_size: file.size,
    p_storage_path: path,
  });
  if (error) {
    // Best-effort cleanup so an unregistered blob doesn't linger.
    await supabase.storage.from("journal-entry-photos").remove([path]);
    if (error.code === "42883" || error.code === "42P01") return "not-ready";
    if (error.message?.includes("photo_limit_reached")) return "limit";
    console.error("[journal-photo] register RPC failed:", error);
    return "failed";
  }
  return "uploaded";
}
