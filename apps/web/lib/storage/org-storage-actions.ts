"use server";

import { gateOrgStorage } from "@/lib/billing/storage-allowance-gate";
import { createClient } from "@/lib/supabase/server";
import { resolveJournalEntryOrganizationId } from "@/lib/storage/org-storage-quota";

/**
 * Journal photo: may this entry's organization store `bytes` more? (OI-191)
 *
 * The composer uploads the photo browser-direct (owner-scoped storage RLS), so
 * it asks here first. The organization is the one the ENTRY belongs to,
 * resolved server-side for the entry's own worker
 * (`org_storage_journal_entry_org_v1`); a personal entry belongs to no
 * organization and is never counted. The ceiling is that organization's plan
 * allowance (lib/billing/storage-allowance-gate.ts), the same one the document
 * door applies. As before, this is a pre-check, not a tamper-proof gate: a
 * hard gate needs `register_journal_entry_photo` to read the allowance (SQL).
 */
export async function journalPhotoStorageRefusedAction(entryId: string, bytes: number): Promise<boolean> {
  if (typeof entryId !== "string" || entryId.length === 0 || entryId.length > 64) return false;
  const size = Number(bytes);
  if (!Number.isFinite(size) || size <= 0) return false;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;
    const organizationId = await resolveJournalEntryOrganizationId(supabase, entryId);
    if (!organizationId) return false;
    const room = await gateOrgStorage({ supabase, userId: user.id, organizationId }, size);
    return !room.allowed;
  } catch {
    // Pre-check only: an unreadable answer never blocks a worker's photo (the
    // fair-use policy this replaces was fail-open too).
    return false;
  }
}
