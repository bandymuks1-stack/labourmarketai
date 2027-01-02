import "server-only";

import { readWorkerCoreRow } from "@/lib/data/worker-core";
import type { DomainCaller } from "@/lib/domain/caller";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { isValidIsoDate } from "@/lib/journal/work-date";
import { countedOnce, correctedOriginalIds } from "@/lib/journal/counted-once";
import {
  deriveCorrectionProvenance,
  type CorrectionProvenanceStep,
} from "@/lib/journal/correction-provenance";

/**
 * THE canonical Work Journal LIST read (G4 bridge; audit gap G6's "journal
 * list is inline page SQL — no service function at all").
 *
 * Extracted verbatim from the journal page's own query: the v3 lifecycle
 * select (deleted_at / superseded_by, migration 0018) with the pre-migration
 * legacy fallback, newest first, live rows only on the v3 path. The page and
 * the `journal.list` capability both read THIS — one projection of the
 * caller's own append-only journal, never a second one.
 *
 * COUNTED ONCE (issue #1689, audit F1): a CONFIRMED original that a live
 * correction points at (`correction_of`, 0018) keeps `superseded_by` NULL by
 * design, so the live filter alone returned BOTH rows and every number built
 * on this list — the work-in-numbers section, the CV, the organization's
 * member view, the §13 checks, the conversation — counted an edited day
 * twice and kept calling the withdrawn figure "confirmed". `entries` now
 * carries each correction chain once, by its live correction
 * (`lib/journal/counted-once.ts`); the replaced originals ride along in
 * `correctedOriginals` for any surface that shows the audit trail.
 *
 * BOUNDED READS SAY SO (issue #1689, SEP-7: UNKNOWN ≠ ZERO). PostgREST caps
 * every select at `max_rows` (supabase/config.toml: 1000) and says nothing
 * when it does — an unbounded read here silently dropped a worker's oldest
 * entries once the journal passed a thousand rows, and every figure built on
 * this list (the section, the CV, the chat, the MCP capability) then
 * under-counted without a word. The read now PAGES with `.range()` in pages
 * of `JOURNAL_LIST_PAGE_SIZE` until a short page, under a hard ceiling of
 * `JOURNAL_LIST_MAX_PAGES`, and the result carries `coverage`: how many
 * counted entries the figures rest on and whether the ceiling was hit
 * (`truncated` — more rows MAY exist; the consumer says "from the last N
 * entries" instead of stating a total as if it were complete).
 *
 * RLS-scoped as the caller: `worker_id` is resolved from the caller's OWN
 * worker row (or passed in by a consumer that already holds it — same row,
 * not a caller-chosen id).
 */

export type JournalMetricRow = {
  metric_slug: string;
  value_text: string | null;
  value_numeric: number | null;
  unit_slug: string | null;
  /** `journal_entry_metrics.source` — the provenance of the row itself
   *  (`worker_input` | `ai_extracted` | `manager_corrected`). Carried so a
   *  derived hour can say where it came from (work-intelligence); absent on
   *  callers that project their own shape. */
  source?: string | null;
};

export type JournalConfirmationRow = {
  confirmation_scope: unknown;
  created_at?: string | null;
  confirmer_role?: string | null;
  /** WHO decided — needed so "confirmed" can exclude the subject's own
   *  decision (review-status.ts `isConfirmedEntry`). */
  confirmer_id?: string | null;
};

export type JournalEntryListRow = {
  id: string;
  original_text: string;
  created_at: string;
  deleted_at?: string | null;
  superseded_by?: string | null;
  /** The confirmed original this row corrects (0018), when it is one. */
  correction_of?: string | null;
  engagement_context_id?: string | null;
  /** The project the entry was written against (0018 attribution), when the
   *  row carries one. */
  project_id?: string | null;
  journal_entry_metrics: JournalMetricRow[] | null;
  journal_entry_confirmations: JournalConfirmationRow[] | null;
};

/** What a bounded read actually covered — carried to every consumer so a
 *  figure can name its base instead of posing as a total. */
export type JournalListCoverage = {
  /** The counted (live, counted-once) entries the figures rest on. */
  readonly entriesRead: number;
  /** True when the read stopped at its ceiling (the page ceiling, or the
   *  caller's `limit`) with a full last page — older rows MAY exist and
   *  are NOT in `entries`. False = every live row was read. */
  readonly truncated: boolean;
};

export type JournalListResult =
  | {
      ok: true;
      workerId: string;
      /** Live rows, each correction chain counted once by its live
       *  correction — the rows every number is built on. */
      entries: JournalEntryListRow[];
      /** Live originals that a row in `entries` corrects: still real,
       *  still confirmed, no longer counted. Empty on the legacy path. */
      correctedOriginals: JournalEntryListRow[];
      /** What each counted correction ANSWERED: `entry id → steps`, the
       *  latest employer decision (with its real note) of every decided
       *  original in its chain, nearest first
       *  (`lib/journal/correction-provenance.ts`). Provenance for the
       *  correction's card — never a second card, a second state or a
       *  second count. Absent key = nothing to say. Empty on the legacy
       *  path. */
      correctionProvenance: Readonly<Record<string, readonly CorrectionProvenanceStep[]>>;
      coverage: JournalListCoverage;
      /** Present for cursor pages. A null cursor means the end was observed. */
      nextCursor?: string | null;
    }
  | { ok: false; code: "no_worker" | "unavailable" };

/** One PostgREST page — the server's own `max_rows` (supabase/config.toml),
 *  so a page shorter than this is the LAST page, not a capped one. */
export const JOURNAL_LIST_PAGE_SIZE = 1000;
/** Hard ceiling on pages per read (20 000 rows) — a bound, stated as such
 *  through `coverage.truncated`, never a silent cap. */
export const JOURNAL_LIST_MAX_PAGES = 20;

const MISSING_ROW_SET = { message: "The query returned no row array." };

function rowSetError(response: { data?: unknown; error?: unknown } | null | undefined): unknown {
  return response?.error ?? (Array.isArray(response?.data) ? null : MISSING_ROW_SET);
}

/**
 * Read every page of a query until a short page or the ceiling. `build`
 * returns a FRESH filtered + ordered query each call (PostgREST builders
 * are single-use); the order must be total (a tiebreaker on `id`) so page
 * boundaries never repeat or skip a row. A failed page fails the read —
 * a partial list that reads as complete is the defect this exists to end.
 */
export async function readAllPages<T>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  build: () => any,
  opts: { pageSize?: number; maxPages?: number } = {},
): Promise<{ rows: T[]; truncated: boolean; error: unknown | null }> {
  const pageSize = opts.pageSize ?? JOURNAL_LIST_PAGE_SIZE;
  const maxPages = opts.maxPages ?? JOURNAL_LIST_MAX_PAGES;
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const res = await build().range(from, from + pageSize - 1);
    const error = rowSetError(res);
    if (error) return { rows: [], truncated: false, error };
    const batch = res.data as T[];
    rows.push(...batch);
    if (batch.length < pageSize) return { rows, truncated: false, error: null };
  }
  // Every page was full: the ceiling was hit and more rows MAY exist.
  return { rows, truncated: true, error: null };
}

/** The metric rows an entry carries, as every work-time consumer reads them
 *  (`work-time.ts` needs slug / values / unit; `source` is the row's own
 *  provenance). ONE projection — the org window report embeds the same
 *  fragment so its hours come from the rows the diary and the CV read. */
/**
 * A JOURNAL ENTRY IS LIVE WHEN IT IS NEITHER DELETED NOR SUPERSEDED.
 *
 * THE ONE PLACE THAT RULE LIVES. It was re-derived inline by every reader that
 * needed it, and on 2026-09-14 an audit measured the result: of 34 non-test
 * modules reading `journal_entries`, 23 never mentioned `superseded_by`. Two of
 * those were counting a person's evidence — `lib/profile/trust-signals.ts`
 * returned 65 entries where production held 46 live, and that number reaches
 * the Verified CV, a document that leaves the platform.
 *
 * A correction is not a second piece of work: superseding an entry replaces it,
 * so counting both is counting the same work twice. Deleting one retracts it.
 * Neither belongs in a total presented to a person as what their work adds up
 * to.
 *
 * TWO FORMS, ON PURPOSE:
 *   · `liveJournalEntriesOnly(query)` filters in the DATABASE — use it when the
 *     reader only ever wants live rows, which is the common case and the
 *     cheaper one;
 *   · `isLiveJournalEntry(row)` filters in MEMORY — use it when the reader also
 *     needs the non-live rows, as `listJournalEntries` does to build
 *     `correctedOriginals`.
 *
 * NOT EVERY READER SHOULD USE THESE. A writer, a correction-chain walker, or an
 * integrity fingerprint legitimately sees everything. The rule is for readers
 * that PRESENT a count or a history to a person.
 */
export type LiveJournalEntryFlags = {
  readonly deleted_at?: string | null;
  readonly superseded_by?: string | null;
};

export function isLiveJournalEntry(row: LiveJournalEntryFlags): boolean {
  return !row.deleted_at && !row.superseded_by;
}

/**
 * Apply the live-entry rule to a PostgREST query. Structurally typed so it
 * works with the repo's `asAny`-wrapped builders without importing a client
 * type into this pure-ish module.
 */
export function liveJournalEntriesOnly<T extends { is(column: string, value: null): T }>(
  query: T,
): T {
  return query.is("deleted_at", null).is("superseded_by", null);
}

export const JOURNAL_ENTRY_METRICS_EMBED =
  "journal_entry_metrics(metric_slug, value_text, value_numeric, unit_slug, source)";

/** The confirmation rows `deriveReviewResult` needs — the same fragment on
 *  every surface that turns them into a review result. */
export const JOURNAL_ENTRY_CONFIRMATIONS_EMBED =
  "journal_entry_confirmations(confirmation_scope, created_at, confirmer_role, confirmer_id)";

const V3_SELECT = `id, original_text, created_at, deleted_at, superseded_by, correction_of, engagement_context_id, project_id, ${JOURNAL_ENTRY_METRICS_EMBED}, ${JOURNAL_ENTRY_CONFIRMATIONS_EMBED}`;

const LEGACY_SELECT = `id, original_text, created_at, engagement_context_id, ${JOURNAL_ENTRY_METRICS_EMBED}, ${JOURNAL_ENTRY_CONFIRMATIONS_EMBED}`;

function ownJournalQuery(caller: DomainCaller, workerId: string, select: string) {
  // Lifecycle columns are runtime-present but may be missing from generated types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (caller.supabase.from("journal_entries") as any).select(select).eq("worker_id", workerId);
}

type JournalPosition = Pick<JournalEntryListRow, "created_at" | "id">;

// PostgreSQL emits up to six fractional digits. Keep the original value:
// Date.toISOString() would discard microseconds at a page boundary.
export function encodeJournalCursor(row: JournalPosition): string {
  return Buffer.from(`${row.created_at}|${row.id}`, "utf8").toString("base64url");
}

export function decodeJournalCursor(raw: string): JournalPosition | null {
  if (raw.length > 128 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const decoded = Buffer.from(raw, "base64url").toString("utf8");
  const [created_at, id, ...extra] = decoded.split("|");
  if (!created_at || !id || extra.length || !isUuid(id) || id.length !== 36) return null;
  const timestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;
  if (!timestamp.test(created_at) || !isValidIsoDate(created_at.slice(0, 10))) return null;
  const position = { created_at, id };
  return encodeJournalCursor(position) === raw ? position : null;
}

/** One bounded group of candidate ids. Corrections can live on either side
 * of a page boundary; the candidate's worker scope still applies to them. */
async function readReplacedIds(caller: DomainCaller, workerId: string, ids: readonly string[]) {
  if (!ids.length) return new Set<string>();
  const corrections = await readAllPages<Pick<JournalEntryListRow, "id" | "correction_of">>(() =>
    liveJournalEntriesOnly(ownJournalQuery(caller, workerId, "id, correction_of"))
      .in("correction_of", ids)
      .order("id"),
  );
  return corrections.error || corrections.truncated ? null : correctedOriginalIds(corrections.rows);
}

/** A bounded diary may omit an older, live notice target. The worker was
 * already resolved from the caller's session before requesting these IDs. */
export async function listOwnJournalEntriesByIds(
  caller: DomainCaller,
  workerId: string,
  entryIds: readonly string[],
): Promise<JournalEntryListRow[] | null> {
  const entries: JournalEntryListRow[] = [];
  // UUID batches stay below the PostgREST URL limit.
  for (let offset = 0; offset < entryIds.length; offset += 75) {
    const ids = entryIds.slice(offset, offset + 75);
    const [targetRows, corrections] = await Promise.all([
      liveJournalEntriesOnly(ownJournalQuery(caller, workerId, V3_SELECT)).in("id", ids),
      readReplacedIds(caller, workerId, ids),
    ]);
    if (targetRows.error || !Array.isArray(targetRows.data) || !corrections) return null;
    entries.push(...(targetRows.data as JournalEntryListRow[]).filter((row) => !corrections.has(row.id)));
  }
  return entries;
}

export async function listJournalEntries(
  caller: DomainCaller,
  opts: {
    /** The caller's own worker id when the consumer already resolved it —
     *  skips the second workers read. Never a caller-CHOSEN id: RLS scopes
     *  the entries query to the caller's own rows regardless. */
    workerId?: string;
    /** Bounds the read. NOTE: the live filter (deleted/superseded) applies
     *  AFTER the limit, so a bounded page can carry fewer live rows than the
     *  limit even when more exist — honest pagination, never padded. */
    limit?: number;
    /** null starts keyset pagination. Omitted keeps the original read, used
     * by full-diary, totals and bounded context callers. */
    cursor?: string | null;
    /** Only the entries attributed to this project (`journal_entries.project_id`).
     *  Narrows the caller's own rows; it never widens what RLS returns. */
    projectId?: string;
  } | { entryId: string } = {},
): Promise<JournalListResult> {
  let workerId = "entryId" in opts ? null : opts.workerId ?? null;
  if (!workerId) {
    const workerRead = await readWorkerCoreRow(caller);
    if (!workerRead.ok) return { ok: false, code: "unavailable" };
    if (!workerRead.value) return { ok: false, code: "no_worker" };
    workerId = workerRead.value.id;
  }

  if ("entryId" in opts) {
    if (!isUuid(opts.entryId)) return { ok: false, code: "unavailable" };
    const entries = await listOwnJournalEntriesByIds(caller, workerId, [opts.entryId]);
    if (!entries) return { ok: false, code: "unavailable" };
    return {
      ok: true, workerId, entries, correctedOriginals: [], correctionProvenance: {},
      coverage: { entriesRead: entries.length, truncated: false }, nextCursor: null,
    };
  }

  // The v3 columns exist after migration 0018; cast through `any` because
  // they are runtime-present but absent from some generated type snapshots —
  // the same pattern the page used inline. Newest first, `id` as the total-
  // order tiebreaker so `.range()` pages never repeat or skip a row.
  const build = (select: string) => () => {
    let q = ownJournalQuery(caller, workerId, select);
    if (opts.projectId) q = q.eq("project_id", opts.projectId);
    return q.order("created_at", { ascending: false }).order("id", { ascending: false });
  };
  if (opts.cursor !== undefined) {
    const after = opts.cursor === null ? null : decodeJournalCursor(opts.cursor);
    const limit = opts.limit ?? 20;
    if ((opts.cursor !== null && !after) || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      return { ok: false, code: "unavailable" };
    }
    const page = (select: string) => {
      let q = build(select)();
      if (select === V3_SELECT) q = liveJournalEntriesOnly(q);
      if (after) {
        const at = `"${after.created_at}"`;
        q = q.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${after.id})`);
      }
      return q.limit(limit + 1);
    };
    let res = await page(V3_SELECT);
    // Preserve the actual pre-0018 fallback only when the lifecycle column
    // is absent. A timeout or denied read must not retry without live filters.
    const legacy = (res.error?.code === "42703" || res.error?.code === "PGRST204")
      && /\bdeleted_at\b/i.test(res.error.message);
    if (legacy) res = await page(LEGACY_SELECT);
    if (res.error || !Array.isArray(res.data)) return { ok: false, code: "unavailable" };
    const rows = res.data as JournalEntryListRow[];
    const batch = rows.slice(0, limit);
    const live = legacy ? batch : batch.filter(isLiveJournalEntry);
    const replaced = legacy ? new Set<string>() : await readReplacedIds(caller, workerId, live.map((row) => row.id));
    if (!replaced) return { ok: false, code: "unavailable" };
    const entries = live.filter((row) => !replaced.has(row.id));
    const correctedOriginals = live.filter((row) => replaced.has(row.id));
    // Advance past every scanned candidate, including corrected originals.
    // Even an entirely replaced batch can lead to older, counted entries.
    return {
      ok: true, workerId, entries, correctedOriginals,
      correctionProvenance: deriveCorrectionProvenance(entries, correctedOriginals),
      coverage: { entriesRead: entries.length, truncated: rows.length > limit },
      nextCursor: rows.length > limit ? encodeJournalCursor(batch[limit - 1]!) : null,
    };
  }
  // A caller-bounded read is ONE page of `limit`; an unbounded one pages to
  // the end (or the ceiling) and says which.
  const read = async (
    select: string,
  ): Promise<{ rows: JournalEntryListRow[]; truncated: boolean; error: unknown | null }> => {
    if (opts.limit) {
      const res = await build(select)().limit(opts.limit);
      const error = rowSetError(res);
      if (error) return { rows: [], truncated: false, error };
      const rows = res.data as JournalEntryListRow[];
      return { rows, truncated: rows.length >= opts.limit, error: null };
    }
    return readAllPages<JournalEntryListRow>(build(select));
  };

  const v3 = await read(V3_SELECT);
  if (!v3.error) {
    // In memory, not in the query: `correctedOriginals` below needs the rows
    // this drops, so the read must fetch them.
    const live = v3.rows.filter(isLiveJournalEntry);
    const entries = countedOnce(live);
    const counted = new Set(entries.map((e) => e.id));
    const correctedOriginals = live.filter((e) => !counted.has(e.id));
    return {
      ok: true,
      workerId,
      entries,
      correctedOriginals,
      correctionProvenance: deriveCorrectionProvenance(entries, correctedOriginals),
      coverage: { entriesRead: entries.length, truncated: v3.truncated },
    };
  }

  // A missing result does not establish that the lifecycle columns are absent.
  if (v3.error === MISSING_ROW_SET) return { ok: false, code: "unavailable" };

  // Pre-migration fallback — the legacy projection keeps the page renderable
  // on older DBs, exactly as the inline query did.
  const legacy = await read(LEGACY_SELECT);
  if (legacy.error) return { ok: false, code: "unavailable" };
  const entries = legacy.rows as unknown as JournalEntryListRow[];
  return {
    ok: true,
    workerId,
    entries,
    correctedOriginals: [],
    correctionProvenance: {},
    coverage: { entriesRead: entries.length, truncated: legacy.truncated },
  };
}
