import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getEffectiveEntitlements } from "@/lib/billing/effective-entitlements";
import { entitlementAllows } from "@/lib/billing/entitlements-v1";
import { decideStorage, storageAllowance, type StorageGate } from "@/lib/billing/storage-allowance-core";
import { readOrgStorageUsedBytes, resolveOrgStorageCapBytes } from "@/lib/storage/org-storage-quota";

/**
 * FILE STORAGE ALLOWANCE PER PLAN — the SERVER gate (OI-191).
 *
 * Paid-tiers proposal §4.2: PREMIUM goes on sale only once the storage
 * allowance exists. Decision: lib/billing/storage-allowance-core.ts (pure).
 * Count: the existing `org_storage_used_bytes_v1` read
 * (lib/storage/org-storage-quota.ts) — no new SQL.
 *
 * Enforced on the server, before the bytes are stored, at the organization
 * upload door:
 *   organization document file   lib/documents/document-file-actions.ts
 *
 * NEVER on a person's own record (OI-196, owner rule 2026-12-09: no plan,
 * add-on or organization limit may restrict a person's professional history,
 * competences or Living CV). A worker's journal photo is COUNTED in the
 * stored bytes below (accounting) but never refused by this gate, also not
 * when the organization's usage cannot be read. Pinned by
 * lib/guards/personal-history-never-plan-capped.test.ts.
 *
 * KNOWN GAP (unchanged by this file): organization evidence photos
 * (`organization_evidence_media`) are not in the stored-bytes count, which
 * sums document files and journal photos only. Counting them needs the
 * counting function to change (SQL, its own reviewed migration); until then
 * their per-file cap (4 MB per upload) is their only bound.
 *
 * The plan is the ORGANIZATION's, resolved server-side for the caller and the
 * organization the caller's own gate proved — never a client value.
 */

export type StorageSubject = {
  /** The caller's own RLS-scoped client. */
  readonly supabase: SupabaseClient;
  readonly userId: string;
  /** The organization the caller's own gate proved. */
  readonly organizationId: string;
};

/** May the organization store `incomingBytes` more under its plan? */
export async function gateOrgStorage(subject: StorageSubject, incomingBytes: number): Promise<StorageGate> {
  const ctx = await getEffectiveEntitlements({
    supabase: subject.supabase,
    userId: subject.userId,
    organizationId: subject.organizationId,
  });
  // The shared predicate — the billing-readiness guard pins this file as the
  // enforcement site of `organization_storage_gb`.
  const allowance = storageAllowance(
    ctx,
    resolveOrgStorageCapBytes(),
    entitlementAllows(ctx, "organization_storage_gb"),
  );
  const usedBytes = await readOrgStorageUsedBytes(subject.supabase, subject.organizationId);
  return decideStorage({ allowance, usedBytes, incomingBytes });
}
