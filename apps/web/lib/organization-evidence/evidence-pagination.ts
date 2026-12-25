import "server-only";

import type { DomainCaller } from "@/lib/domain/caller";
import {
  listEvidenceRecords,
  type EvidenceImportResult,
  type EvidenceRecordView,
} from "./import-core";

/**
 * EVERY RECORD, NOT THE FIRST THOUSAND.
 *
 * The server answers at most 1000 rows per request, and `listEvidenceRecords`
 * clamps `limit` to the same number. Two company surfaces asked for 1000 and
 * rendered what came back as the organization's whole history — production
 * holds 2,944 records, so every total on them was silently short, and nothing
 * on the page said so.
 *
 * This pages with `offset` (the list is totally ordered, so pages neither
 * repeat nor skip) until a page comes back short. A SAFETY CEILING bounds the
 * work; when it is reached the result says `truncated: true` and the caller
 * MUST disclose it — a cap that is hit is a statement, not a silent drop.
 * A failed page is the failure itself (never a shorter "ok"): unknown is not
 * "that is all there is".
 */

export const EVIDENCE_PAGE_SIZE = 1000;
/** Upper bound on records read in one request. Far above any organization's
 *  history today; hitting it is disclosed, never hidden. */
export const EVIDENCE_READ_CEILING = 20000;
/** Pages requested together AFTER the first one came back full. The first
 *  page is always read alone, so a short history (most organizations, every
 *  person-scoped read) stays one request; bounded, so a large history never
 *  fans out into dozens of simultaneous 1000-row reads. */
export const EVIDENCE_PAGE_WINDOW = 2;

type Filter = Parameters<typeof listEvidenceRecords>[1];
type ListFn = typeof listEvidenceRecords;

export async function listAllEvidenceRecords(
  caller: DomainCaller,
  filter: Omit<NonNullable<Filter>, "limit" | "offset"> = {},
  opts: { readonly ceiling?: number; readonly list?: ListFn } = {},
): Promise<
  EvidenceImportResult<{
    records: readonly EvidenceRecordView[];
    /** The ceiling was reached and more records exist than were read. */
    truncated: boolean;
  }>
> {
  const list = opts.list ?? listEvidenceRecords;
  const ceiling = Math.max(opts.ceiling ?? EVIDENCE_READ_CEILING, EVIDENCE_PAGE_SIZE);
  // Pages are read RAW (superseded originals included) so a short page means
  // the end of the data: `listEvidenceRecords` drops superseded rows after the
  // fetch, and a page with one corrected original would otherwise come back
  // short and end the loop early, silently. The caller's choice is applied
  // once, after the last page.
  const keepSuperseded = filter.includeSuperseded === true;
  const done = (records: EvidenceRecordView[], truncated: boolean) => ({
    kind: "ok" as const,
    records: keepSuperseded ? records : records.filter((r) => !r.superseded),
    truncated,
  });
  const all: EvidenceRecordView[] = [];
  let offset = 0;
  for (;;) {
    // The first page alone; after a FULL page, a window of pages at once
    // (2026-10-19 perf: the projects map waited ~1.8 s on three 1000-row pages
    // read one after another). Pages are consumed strictly in offset order with
    // the same rules as before — the first short page ends the read, the first
    // failed page is the result — so a later page in the window is never looked
    // at past the end.
    const width = offset === 0 ? 1 : EVIDENCE_PAGE_WINDOW;
    const offsets: number[] = [];
    for (let i = 0; i < width && offset + i * EVIDENCE_PAGE_SIZE < ceiling; i++) {
      offsets.push(offset + i * EVIDENCE_PAGE_SIZE);
    }
    const pages = await Promise.all(
      offsets.map((o) => list(caller, { ...filter, includeSuperseded: true, limit: EVIDENCE_PAGE_SIZE, offset: o })),
    );
    for (const page of pages) {
      if (page.kind !== "ok") return page;
      all.push(...page.records);
      if (page.records.length < EVIDENCE_PAGE_SIZE) return done(all, false);
    }
    offset += offsets.length * EVIDENCE_PAGE_SIZE;
    if (all.length >= ceiling) {
      // Exactly at the ceiling is not truncation: peek for one more row.
      const peek = await list(caller, { ...filter, includeSuperseded: true, limit: 1, offset });
      if (peek.kind !== "ok") return peek;
      return done(all, peek.records.length > 0);
    }
  }
}

/**
 * Pages any `.range(from, to)` read to the end (small tables the company
 * history reads beside the records — work objects, roster rows — used a bare
 * `.limit(500)` that was just as silent). Returns the rows, or `null` for a
 * failed page.
 */
export async function readAllPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  opts: {
    readonly pageSize?: number;
    readonly ceiling?: number;
    /** Confirm exact coverage with one row only when the last permitted page was full. */
    readonly probeAtCeiling?: boolean;
  } = {},
): Promise<{ rows: T[]; truncated: boolean } | null> {
  const size = opts.pageSize ?? EVIDENCE_PAGE_SIZE;
  const ceiling = opts.ceiling ?? EVIDENCE_READ_CEILING;
  const rows: T[] = [];
  for (let from = 0; ; from += size) {
    const res = await page(from, from + size - 1);
    if (res.error) return null;
    const got = res.data ?? [];
    rows.push(...got);
    if (got.length < size) return { rows, truncated: false };
    if (rows.length >= ceiling) {
      if (opts.probeAtCeiling) {
        try {
          const next = await page(rows.length, rows.length);
          if (!next.error && next.data?.length === 0) return { rows, truncated: false };
        } catch {
          // A failed probe cannot establish an exact total. Keep the known rows.
        }
      }
      return { rows, truncated: true };
    }
  }
}
