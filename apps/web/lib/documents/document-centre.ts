import "server-only";

import { countedOnceTotal, readCountedRows } from "@/lib/journal/counted-once-count";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import {
  deriveCredentialValidity,
  historyEverVerified,
} from "@/lib/documents/credential-validity";
import {
  deriveDocumentStatus,
  listMyDocuments,
  type DocumentsListResult,
} from "@/lib/documents/readiness";
import {
  DOC_CENTRE_VERIFICATION_READ_LIMIT,
  deriveDocumentAttention,
  summarizeOrgDocsAggregates,
  type CentreDocumentRow,
  type DocumentAttention,
  type DocumentVerificationState,
  type OrgDocsSummary,
} from "@/lib/documents/document-centre-model";

/**
 * Document & work-proof centre — server composition (control room PR H,
 * gap map §8).
 *
 * ONE discoverable centre over the axes that ALREADY exist — composition
 * only. No data moves, no second store, no new table, no bucket, no upload:
 *
 *   - Worker documents ride the EXISTING read layer `listMyDocuments()`
 *     (lib/documents/readiness.ts) with its own disabled / needs-migration /
 *     no-worker degradation. Statuses stay that lib's derivation
 *     (valid_until 30-day window; expired → missing).
 *   - The verification axis (20260613100200) is read separately and
 *     DEGRADES INDEPENDENTLY: in an environment where the column is not
 *     applied the select fails and every row carries `verification: null` —
 *     the page then shows no verification claim at all.
 *   - Work-proof counts are caller-scoped HEAD counts on the same journal
 *     tables lib/journal/project-gallery.ts already reads (journal_entries,
 *     journal_entry_photos) — the worker's own rows under the worker's own
 *     RLS. Errors degrade to null ("counts unavailable"), never a fake zero.
 *   - Org callers get ONLY what the applied s6 consent aggregate provides:
 *     `agency_pool_docs_readiness()` (ledger s6_worker_docs_consent) —
 *     category COUNTS of consented pool workers. Not an agency owner or
 *     RPC unavailable → an honest note; NEVER a new privileged read (no
 *     admin client anywhere in this layer).
 *
 * Read-only: no insert/update/delete/upsert, no storage access, and the only
 * RPC is the already-applied consent-gated aggregate above.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

export type DocumentInventory =
  | {
      readonly kind: "ok";
      readonly documents: readonly CentreDocumentRow[];
      /** Active document type slugs (filter chips validate against these). */
      readonly typeSlugs: readonly string[];
      /** False → the verification column is not readable here; every row
       *  carries verification: null and the page claims nothing. */
      readonly verificationAvailable: boolean;
      readonly attention: DocumentAttention;
      /** The raw readiness result — the page keeps rendering the existing
       *  country-readiness section from it unchanged (no duplicate read). */
      readonly readiness: Extract<DocumentsListResult, { kind: "ok" }>;
    }
  | { readonly kind: "disabled" }
  | { readonly kind: "needs-migration" }
  | { readonly kind: "no-worker" }
  | { readonly kind: "error" };

export type WorkProofSummary = {
  /** Own journal entries (head count) — null when not readable. */
  readonly journalEntryCount: number | null;
  /** Own uploaded journal photos (head count) — null when not readable. */
  readonly journalPhotoCount: number | null;
};

export type WorkerDocumentCentre = {
  readonly inventory: DocumentInventory;
  readonly workProof: WorkProofSummary;
};

const NO_COUNTS: WorkProofSummary = {
  journalEntryCount: null,
  journalPhotoCount: null,
};

/** The caller's own worker id (same `workers` lookup readiness.ts performs);
 *  null when signed out or no worker profile exists. */
async function getOwnWorkerId(
  supabase: SupabaseClient,
  onError: "none" | "throw" = "none",
): Promise<string | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: worker, error } = await asAny(supabase)
    .from("workers")
    .select("id")
    .eq("profile_id", user.id)
    .maybeSingle();
  if (error && onError === "throw") throw error;
  return (worker?.id as string | undefined) ?? null;
}

/** Verification states per document id. null = the axis is not readable in
 *  this environment (column not applied / read failed) — degrade, don't guess. */
async function readVerificationByDocument(
  supabase: SupabaseClient,
  workerId: string,
  documentId?: string,
): Promise<ReadonlyMap<
  string,
  { verification: DocumentVerificationState; verifiedAt: string | null }
> | null> {
  try {
    const query = asAny(supabase)
      .from("worker_documents")
      .select("id, verification, verified_at")
      .eq("worker_id", workerId);
    const { data, error } = documentId
      ? await query.eq("id", documentId).limit(1)
      : await query.limit(DOC_CENTRE_VERIFICATION_READ_LIMIT);
    if (error) return null; // 42703 column absent, or any other failure
    const map = new Map<
      string,
      { verification: DocumentVerificationState; verifiedAt: string | null }
    >();
    for (const row of (data ?? []) as {
      id: string;
      verification: string;
      verified_at?: string | null;
    }[]) {
      if (
        row.verification === "unverified" ||
        row.verification === "pending" ||
        row.verification === "verified" ||
        row.verification === "rejected"
      ) {
        map.set(row.id, {
          verification: row.verification,
          verifiedAt: typeof row.verified_at === "string" ? row.verified_at : null,
        });
      }
    }
    return map;
  } catch {
    return null;
  }
}

/** Which documents were EVER verified, read from the append-only history
 *  (`worker_document_events`, own rows via RLS, bounded). This is the only
 *  thing that tells a REVOKED credential (once verified, now refused) from a
 *  plain REJECTED one. null = history unreadable → no revocation is claimed
 *  (the row then derives as rejected, which is still true). Read-only. */
async function readEverVerifiedByDocument(
  supabase: SupabaseClient,
  documentIds: readonly string[],
): Promise<ReadonlyMap<string, boolean> | null> {
  if (documentIds.length === 0) return new Map();
  try {
    const { data, error } = await asAny(supabase)
      .from("worker_document_events")
      .select("worker_document_id, after_state")
      .in("worker_document_id", documentIds)
      .limit(DOC_CENTRE_VERIFICATION_READ_LIMIT);
    if (error) return null;
    const byDoc = new Map<string, { after_state?: unknown }[]>();
    for (const row of (data ?? []) as {
      worker_document_id: string;
      after_state?: unknown;
    }[]) {
      const list = byDoc.get(row.worker_document_id) ?? [];
      list.push({ after_state: row.after_state });
      byDoc.set(row.worker_document_id, list);
    }
    const map = new Map<string, boolean>();
    for (const id of documentIds) {
      map.set(id, historyEverVerified(byDoc.get(id)));
    }
    return map;
  } catch {
    return null;
  }
}

/** Caller-scoped work-proof HEAD counts on the same tables the project
 *  gallery lib already reads — own rows only (worker_id = own worker). */
async function readOwnJournalProofCounts(
  supabase: SupabaseClient,
  workerId: string,
): Promise<WorkProofSummary> {
  try {
    const [entriesRes, photosRes] = await Promise.all([
      readCountedRows(() =>
        asAny(supabase)
          .from("journal_entries")
          // id + correction_of so a corrected-and-resubmitted entry counts ONCE
          // (counted-once-count.ts) — a head count cannot de-duplicate.
          .select("id, correction_of")
          .eq("worker_id", workerId)
          .is("deleted_at", null)
          .is("superseded_by", null)
          .order("id", { ascending: true }),
      ),
      asAny(supabase)
        .from("journal_entry_photos")
        .select("id, journal_entries!inner(worker_id, deleted_at, superseded_by)", {
          count: "exact",
          head: true,
        })
        .eq("journal_entries.worker_id", workerId)
        .is("journal_entries.deleted_at", null)
        .is("journal_entries.superseded_by", null)
        .eq("upload_status", "uploaded"),
    ]);
    return {
      journalEntryCount: countedOnceTotal(entriesRes),
      journalPhotoCount:
        !photosRes.error && typeof photosRes.count === "number"
          ? photosRes.count
          : null,
    };
  } catch {
    return NO_COUNTS;
  }
}

/** Compose the worker view. Every source degrades independently.
 *
 *  `workProof: false` is for callers that read only the inventory (the chat's
 *  document gap, the assist attention): they skip the two journal work-proof
 *  reads and get `NO_COUNTS`, the same "unknown" a single-document view gets.
 *  The documents page and the reports hub keep the default. */
export async function getWorkerDocumentCentre(
  documentId?: string,
  options: { readonly workProof?: boolean } = {},
): Promise<WorkerDocumentCentre> {
  const supabase = await createClient();
  const [readiness, workerId] = await Promise.all([
    documentId ? listMyDocuments(documentId) : listMyDocuments(),
    getOwnWorkerId(supabase),
  ]);

  // Independent of the verification reads below, so it runs beside them
  // instead of before them. readOwnJournalProofCounts never rejects.
  const workProofRead: Promise<WorkProofSummary> =
    workerId && !documentId && options.workProof !== false
      ? readOwnJournalProofCounts(supabase, workerId)
      : Promise.resolve(NO_COUNTS);

  if (readiness.kind !== "ok") {
    return {
      inventory:
        readiness.kind === "error" ? { kind: "error" } : { kind: readiness.kind },
      workProof: await workProofRead,
    };
  }

  const verification =
    workerId !== null
      ? await readVerificationByDocument(supabase, workerId, documentId)
      : null;

  // History (append-only events) is read ONLY to tell revoked from rejected;
  // it is never written or reshaped here (Train E1: history ≠ current state).
  const everVerified =
    verification !== null
      ? await readEverVerifiedByDocument(
          supabase,
          readiness.documents.map((d) => d.id),
        )
      : null;

  const now = new Date();
  const documents: CentreDocumentRow[] = readiness.documents.map((d) => {
    // A row missing from the (bounded) verification read carries null —
    // "no claim" — never a defaulted state.
    const v = verification?.get(d.id) ?? null;
    return {
      id: d.id,
      documentTypeSlug: d.documentTypeSlug,
      country: d.country,
      validUntil: d.validUntil,
      storedStatus: d.storedStatus,
      derivedStatus: deriveDocumentStatus(d, now),
      verification: v?.verification ?? null,
      verifiedAt: v?.verifiedAt ?? null,
      validity:
        v === null
          ? null
          : deriveCredentialValidity(
              {
                verification: v.verification,
                validUntil: d.validUntil,
                verifiedAt: v.verifiedAt,
                everVerified: everVerified?.get(d.id) ?? false,
              },
              now,
            ),
    };
  });

  return {
    inventory: {
      kind: "ok",
      documents,
      typeSlugs: readiness.typeSlugs,
      verificationAvailable: verification !== null,
      attention: deriveDocumentAttention(documents),
      readiness,
    },
    workProof: await workProofRead,
  };
}

export type OwnDocumentFields = {
  readonly id: string;
  readonly typeSlug: string;
  readonly country: string;
  readonly status: string;
  readonly validFrom: string;
  readonly validUntil: string;
  readonly note: string;
};

/** The stored fields of ONE of the caller's own documents, for the editor.
 *  Null = not theirs, gone or unreadable: the editor must then not open on it,
 *  because saving blanks over stored values would lose them. */
export async function readOwnDocumentFields(documentId: string): Promise<OwnDocumentFields | null> {
  try {
    const supabase = await createClient();
    const workerId = await getOwnWorkerId(supabase);
    if (!workerId) return null;
    const { data, error } = await asAny(supabase)
      .from("worker_documents")
      .select("id, document_type_slug, country, status, valid_from, valid_until, note")
      .eq("worker_id", workerId)
      .eq("id", documentId)
      .maybeSingle();
    if (error || !data) return null;
    return {
      id: data.id,
      typeSlug: data.document_type_slug,
      country: data.country ?? "",
      status: data.status,
      validFrom: data.valid_from ?? "",
      validUntil: data.valid_until ?? "",
      note: data.note ?? "",
    };
  } catch {
    return null;
  }
}

/** Whether the caller already holds a document of this type and country (the
 *  key `upsert_worker_document` replaces by). Null = could not be read. */
export async function ownDocumentHeld(typeSlug: string, country: string): Promise<boolean | null> {
  try {
    const supabase = await createClient();
    const workerId = await getOwnWorkerId(supabase, "throw");
    if (!workerId) return false; // no worker row holds nothing; the RPC names it
    const query = asAny(supabase)
      .from("worker_documents")
      .select("id")
      .eq("worker_id", workerId)
      .eq("document_type_slug", typeSlug);
    const { data, error } = await (country ? query.eq("country", country) : query.is("country", null)).limit(1);
    return error ? null : (data ?? []).length > 0;
  } catch {
    return null;
  }
}

export type OrgDocumentCentre =
  | { readonly kind: "ok"; readonly summary: OrgDocsSummary }
  /** RPC not applied / failed — the honest managers note renders instead. */
  | { readonly kind: "unavailable" };

/**
 * Org caller view — ONLY the applied consent-gated aggregate RPC
 * (`agency_pool_docs_readiness`, s6): category counts of consented pool
 * workers. A non-agency org owner gets an empty set from the RPC itself
 * (its own gate) → summary with 0 workers → the page's honest note.
 */
export async function getOrgDocumentCentre(): Promise<OrgDocumentCentre> {
  try {
    const supabase = await createClient();
    const { data, error } = await asAny(supabase).rpc(
      "agency_pool_docs_readiness",
    );
    if (error || !Array.isArray(data)) return { kind: "unavailable" };
    const rows = (data as {
      worker_id: string;
      docs_total: number;
      docs_valid: number;
      docs_expiring: number;
      docs_attention: number;
    }[]).map((r) => ({
      workerId: r.worker_id,
      docsTotal: r.docs_total ?? 0,
      docsValid: r.docs_valid ?? 0,
      docsExpiring: r.docs_expiring ?? 0,
      docsAttention: r.docs_attention ?? 0,
    }));
    return { kind: "ok", summary: summarizeOrgDocsAggregates(rows) };
  } catch {
    return { kind: "unavailable" };
  }
}
