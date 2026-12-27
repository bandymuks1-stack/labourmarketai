import { describe, expect, it, vi } from "vitest";

import type { DomainCaller } from "@/lib/domain/caller";

/**
 * THE JOURNAL LIST READ PAGES, AND SAYS WHEN IT STOPPED (issue #1689, lane
 * B — SEP-7: UNKNOWN ≠ ZERO).
 *
 * NEGATIVE CONTROL. On the pre-change tree `listJournalEntries` issued ONE
 * unbounded select; PostgREST answered with its `max_rows` (1000) and no
 * signal. Against the 2 500-row client below the old read returned 1 000
 * rows, `coverage` did not exist, and every figure built on the list
 * (section, CV, chat, MCP) under-counted silently. These tests fail on
 * that tree: the second and third `.range()` calls never happen, and the
 * result carries no `coverage`.
 */

vi.mock("@/lib/data/worker-core", () => ({
  readWorkerCoreRow: async () => ({ ok: true, value: { id: "w-1" } }),
}));

const { JOURNAL_LIST_MAX_PAGES, JOURNAL_LIST_PAGE_SIZE, decodeJournalCursor, listJournalEntries, listOwnJournalEntriesByIds, readAllPages } = await import(
  "./journal-list-core"
);

type Row = {
  id: string;
  worker_id?: string;
  original_text: string;
  created_at: string;
  deleted_at: string | null;
  superseded_by: string | null;
  correction_of: string | null;
  engagement_context_id: string | null;
  journal_entry_metrics: never[];
  journal_entry_confirmations: never[];
};

function rows(n: number, patch: (i: number) => Partial<Row> = () => ({})): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `e-${String(i).padStart(5, "0")}`,
    original_text: `entry ${i}`,
    created_at: new Date(Date.UTC(2026, 0, 1) + (n - i) * 60_000).toISOString(),
    deleted_at: null,
    superseded_by: null,
    correction_of: null,
    engagement_context_id: null,
    journal_entry_metrics: [],
    journal_entry_confirmations: [],
    ...patch(i),
  }));
}

/**
 * A supabase client that serves `data` through `.range()` pages exactly as
 * PostgREST does (inclusive bounds), records every page asked for, and can
 * fail a chosen page or a chosen projection.
 */
function pagedClient(
  data: Row[],
  opts: { failFrom?: number; failSelectContaining?: string; columnMissing?: boolean; missingRowsFor?: string } = {},
) {
  const ranges: [number, number][] = [];
  const limits: number[] = [];
  const selects: string[] = [];
  const orders: string[] = [];
  const client = {
    from: () => {
      let select = "";
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {};
      b.select = (s: string) => {
        select = s;
        selects.push(s);
        return b;
      };
      const predicates: Array<(row: Row) => boolean> = [];
      b.eq = (column: keyof Row, value: unknown) => {
        predicates.push((row) => (column === "worker_id" ? row.worker_id ?? "w-1" : row[column]) === value);
        return b;
      };
      b.is = b.eq;
      b.in = (column: keyof Row, values: readonly unknown[]) => {
        predicates.push((row) => values.includes(row[column]));
        return b;
      };
      b.order = (column: string, opts?: { ascending?: boolean }) => {
        orders.push(`${column}:${opts?.ascending ?? true}`);
        return b;
      };
      b.or = (filter: string) => {
        const match = /^created_at\.lt\."([^"]+)",and\(created_at\.eq\."\1",id\.lt\.([a-f0-9-]+)\)$/.exec(filter);
        if (!match) throw new Error("Unexpected journal keyset filter");
        const [, at, id] = match;
        predicates.push((row) => row.created_at < at! || (row.created_at === at && row.id < id!));
        return b;
      };
      const matching = () => data.filter((row) => predicates.every((predicate) => predicate(row)));
      b.then = (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: matching(), error: null });
      b.range = async (from: number, to: number) => {
        ranges.push([from, to]);
        if (opts.missingRowsFor && select.includes(opts.missingRowsFor)) return { data: null, error: null };
        if (opts.failSelectContaining && select.includes(opts.failSelectContaining)) {
          return { data: null, error: { code: opts.columnMissing ? "42703" : "42501", message: "column journal_entries.deleted_at is missing" } };
        }
        // fails EVERY read of the page starting at `failFrom` — whichever
        // projection asks for it
        if (opts.failFrom !== undefined && from === opts.failFrom) {
          return { data: null, error: { message: "boom" } };
        }
        return { data: matching().slice(from, to + 1), error: null };
      };
      b.limit = async (n: number) => {
        limits.push(n);
        if (opts.missingRowsFor && select.includes(opts.missingRowsFor)) return { data: null, error: null };
        if (opts.failSelectContaining && select.includes(opts.failSelectContaining)) {
          return { data: null, error: { code: opts.columnMissing ? "42703" : "42501", message: "column journal_entries.deleted_at is missing" } };
        }
        return { data: matching().slice(0, n), error: null };
      };
      return b;
    },
  };
  const caller = { supabase: client, userId: "u-1" } as unknown as DomainCaller;
  return { caller, ranges, limits, selects, orders };
}

describe("exact Journal notice targets outside the diary cap", () => {
  it("finds the older owned record and excludes deleted, replaced and foreign records", async () => {
    const cap = JOURNAL_LIST_PAGE_SIZE * JOURNAL_LIST_MAX_PAGES;
    const dataset = rows(cap + 5, (i) => {
      if (i === 0) return { correction_of: `e-${cap + 3}` };
      if (i === cap + 1) return { deleted_at: "2026-01-02T00:00:00Z" };
      if (i === cap + 2) return { worker_id: "another-worker" };
      if (i === cap + 4) return { superseded_by: "replacement" };
      return {};
    });
    const { caller } = pagedClient(dataset);
    const diary = await listJournalEntries(caller, { workerId: "w-1" });
    expect(diary.ok && diary.coverage.truncated).toBe(true);
    expect(diary.ok && diary.entries.some((row) => row.id === dataset[cap].id)).toBe(false);
    const requestedIds = dataset.slice(cap).map((row) => row.id);
    const selected = await listOwnJournalEntriesByIds(caller, "w-1", requestedIds);
    expect(selected?.map((row) => row.id)).toEqual([dataset[cap].id]);
  });
});

describe("readAllPages — the one paging loop", () => {
  it("reads until a SHORT page (a full last page is followed by one more, empty, read)", async () => {
    const { caller, ranges } = pagedClient(rows(6));
    const build = () => caller.supabase.from("journal_entries").select("id").eq("worker_id", "w-1").order("id");
    const r = await readAllPages<Row>(build, { pageSize: 3, maxPages: 20 });
    expect(r.error).toBeNull();
    expect(r.rows.map((x) => x.id)).toEqual(rows(6).map((x) => x.id));
    // 6 rows / page 3 → pages [0,2] [3,5] full, then [6,8] empty → stop
    expect(ranges).toEqual([[0, 2], [3, 5], [6, 8]]);
    expect(r.truncated).toBe(false);
  });

  it("stops at the ceiling with `truncated: true` — more rows MAY exist and the caller is told", async () => {
    const { caller, ranges } = pagedClient(rows(10));
    const build = () => caller.supabase.from("journal_entries").select("id");
    const r = await readAllPages<Row>(build, { pageSize: 3, maxPages: 2 });
    expect(r.rows).toHaveLength(6);
    expect(ranges).toEqual([[0, 2], [3, 5]]);
    expect(r.truncated).toBe(true);
  });

  it("a page that fails fails the read — never a partial list posing as complete", async () => {
    const { caller } = pagedClient(rows(10), { failFrom: 3 });
    const build = () => caller.supabase.from("journal_entries").select("id");
    const r = await readAllPages<Row>(build, { pageSize: 3, maxPages: 5 });
    expect(r.error).not.toBeNull();
    expect(r.rows).toEqual([]);
  });

  it("the default page is PostgREST's own max_rows (supabase/config.toml)", () => {
    expect(JOURNAL_LIST_PAGE_SIZE).toBe(1000);
  });
});

describe("listJournalEntries — every live row, in 1000-row pages, with coverage", () => {
  it("2 500 rows arrive as three pages and coverage says so (pre-change: 1 000 rows, silently)", async () => {
    const { caller, ranges, limits } = pagedClient(rows(2500));
    const r = await listJournalEntries(caller, { workerId: "w-1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    expect(limits).toEqual([]);
    expect(r.entries).toHaveLength(2500);
    expect(r.coverage).toEqual({ entriesRead: 2500, truncated: false });
  });

  it("exactly 1 000 live rows: one full page, one empty page, not truncated", async () => {
    const { caller, ranges } = pagedClient(rows(1000));
    const r = await listJournalEntries(caller, { workerId: "w-1" });
    expect(r.ok && r.entries.length).toBe(1000);
    expect(ranges).toEqual([[0, 999], [1000, 1999]]);
    expect(r.ok && r.coverage.truncated).toBe(false);
  });

  it("coverage counts the COUNTED entries: deleted, superseded and corrected originals are read but not in the base", async () => {
    const data = rows(1200, (i) =>
      i === 5
        ? { deleted_at: "2026-02-01T00:00:00Z" }
        : i === 6
          ? { superseded_by: "e-00007" }
          : i === 8
            ? { correction_of: "e-00009" }
            : {},
    );
    const { caller } = pagedClient(data);
    const r = await listJournalEntries(caller, { workerId: "w-1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // 1200 − deleted − superseded − the corrected original e-00009
    expect(r.entries).toHaveLength(1197);
    expect(r.correctedOriginals.map((e) => e.id)).toEqual(["e-00009"]);
    expect(r.coverage).toEqual({ entriesRead: 1197, truncated: false });
  });

  it("a RETURNED original answered by its correction is one card: the correction (walk work-verification V-4)", async () => {
    // Production walk 2026-10-25 (run 40209944686): after the worker answered
    // "changes requested" with a correction, the original's card was gone from
    // the diary. That is this rule, not a lost decision: the original keeps its
    // decision row and rides in `correctedOriginals`; the diary (built from
    // `entries`) lists the chain once, by its live correction.
    const decision = { confirmation_scope: { decision: "changes_requested" }, created_at: "2026-10-25T10:00:00Z" };
    const data = [
      { ...rows(1)[0], id: "fix", correction_of: "orig" },
      { ...rows(1)[0], id: "orig", journal_entry_confirmations: [decision] as never[] },
    ];
    const { caller } = pagedClient(data);
    const r = await listJournalEntries(caller, { workerId: "w-1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries.map((e) => e.id)).toEqual(["fix"]);
    expect(r.correctedOriginals.map((e) => e.id)).toEqual(["orig"]);
    expect(r.correctedOriginals[0].journal_entry_confirmations).toEqual([decision]);
  });

  it("the correction CARRIES its original's decision provenance — and the chain still counts once", async () => {
    // Walk work-verification 2026-10-25 / PR #2786: once answered, the
    // returned or rejected original was nowhere on screen. The list core now
    // hands the correction's card what it answered (decision, role, date,
    // real note) — from the rows it already read, without listing or
    // counting the original.
    const returned = {
      confirmation_scope: { decision: "changes_requested", note: "nurodyk kvadratus" },
      created_at: "2026-10-25T10:00:00Z",
      confirmer_role: "owner",
    };
    const rejected = {
      confirmation_scope: { decision: "rejected", note: "ne tas objektas" },
      created_at: "2026-10-25T11:00:00Z",
      confirmer_role: "owner",
    };
    const base = rows(1)[0];
    const data = [
      { ...base, id: "fix-a", correction_of: "orig-a" },
      { ...base, id: "orig-a", journal_entry_confirmations: [returned] as never[] },
      { ...base, id: "fix-b", correction_of: "orig-b" },
      { ...base, id: "orig-b", journal_entry_confirmations: [rejected] as never[] },
      { ...base, id: "plain" },
    ];
    const { caller } = pagedClient(data);
    const r = await listJournalEntries(caller, { workerId: "w-1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Count once: three cards, three counted entries — never five.
    expect(r.entries.map((e) => e.id)).toEqual(["fix-a", "fix-b", "plain"]);
    expect(r.coverage.entriesRead).toBe(3);
    expect(r.correctedOriginals.map((e) => e.id)).toEqual(["orig-a", "orig-b"]);
    // The provenance rides on the correction's id, and only there.
    expect(r.correctionProvenance).toEqual({
      "fix-a": [
        { originalId: "orig-a", result: "changes_requested", role: "owner", at: "2026-10-25T10:00:00Z", note: "nurodyk kvadratus", automatic: false },
      ],
      "fix-b": [
        { originalId: "orig-b", result: "rejected", role: "owner", at: "2026-10-25T11:00:00Z", note: "ne tas objektas", automatic: false },
      ],
    });
    expect(Object.keys(r.correctionProvenance).every((id) => r.entries.some((e) => e.id === id))).toBe(true);
    // The correction's own evidence stays its own: it inherits no decision row.
    expect(r.entries.find((e) => e.id === "fix-a")?.journal_entry_confirmations).toEqual([]);
  });

  it("the legacy projection carries no provenance (nothing it could read)", async () => {
    const { caller } = pagedClient(rows(3), { failSelectContaining: "superseded_by" });
    const r = await listJournalEntries(caller, { workerId: "w-1" });
    expect(r.ok && r.correctionProvenance).toEqual({});
  });

  it("a caller-bounded read is ONE `.limit()` page and says whether the bound was hit", async () => {
    const full = pagedClient(rows(50));
    const r1 = await listJournalEntries(full.caller, { workerId: "w-1", limit: 20 });
    expect(full.ranges).toEqual([]);
    expect(full.limits).toEqual([20]);
    expect(r1.ok && r1.entries.length).toBe(20);
    expect(r1.ok && r1.coverage).toEqual({ entriesRead: 20, truncated: true });

    const short = pagedClient(rows(5));
    const r2 = await listJournalEntries(short.caller, { workerId: "w-1", limit: 20 });
    expect(r2.ok && r2.coverage).toEqual({ entriesRead: 5, truncated: false });
  });

  it("the pre-migration fallback pages too and carries coverage", async () => {
    const { caller, selects } = pagedClient(rows(1500), { failSelectContaining: "superseded_by" });
    const r = await listJournalEntries(caller, { workerId: "w-1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(selects.some((s) => s.includes("superseded_by"))).toBe(true);
    expect(selects.some((s) => !s.includes("superseded_by"))).toBe(true);
    expect(r.entries).toHaveLength(1500);
    expect(r.coverage).toEqual({ entriesRead: 1500, truncated: false });
  });

  it("a failed later page is `unavailable` — never the first 1 000 rows as if complete", async () => {
    const { caller } = pagedClient(rows(2500), { failFrom: 1000 });
    const r = await listJournalEntries(caller, { workerId: "w-1" });
    // the v3 read failed on page 2; the legacy fallback then fails the same way
    expect(r).toEqual({ ok: false, code: "unavailable" });
  });
});


describe("the worker's cursor pages", () => {
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const at = "2026-02-28T10:11:12.123456+00:00";
  const token = (text: string) => Buffer.from(text).toString("base64url");
  const history = (n: number) => rows(n, (i) => ({ id: uuid(n - i), created_at: at }));

  it("opens only the selected live own entry beyond page five, even with identical timestamps", async () => {
    const data = history(106);
    data[101]!.worker_id = "another-worker";
    data[102]!.deleted_at = at;
    data[103]!.superseded_by = data[0]!.id;
    data[0]!.correction_of = data[104]!.id;
    const { caller, limits } = pagedClient(data);
    const target = data[100]!;
    const selected = await listJournalEntries(caller, { entryId: target.id });
    expect(selected.ok && selected.entries.map((entry) => entry.id)).toEqual([target.id]);
    expect(selected.ok && selected.nextCursor).toBeNull();
    for (const id of [...data.slice(101, 105).map((entry) => entry.id), uuid(999)]) {
      const missing = await listJournalEntries(caller, { entryId: id });
      expect(missing).toEqual({ ...selected, entries: [], coverage: { entriesRead: 0, truncated: false } });
    }
    expect(limits).toEqual([]);
  });

  it("distinguishes no live corrections from an unreadable correction lookup for the exact entry", async () => {
    const [original, replacement] = history(2) as [Row, Row];
    replacement.correction_of = original.id;
    const input = { entryId: original.id };

    const unchanged = await listJournalEntries(pagedClient([original]).caller, input);
    expect(unchanged.ok && unchanged.entries.map((row) => row.id)).toEqual([original.id]);

    const corrected = await listJournalEntries(pagedClient([original, replacement]).caller, input);
    expect(corrected.ok && corrected.entries).toEqual([]);

    const { caller } = pagedClient([original, replacement], { missingRowsFor: "id, correction_of" });
    expect(await listJournalEntries(caller, input)).toEqual({ ok: false, code: "unavailable" });
    expect(await listJournalEntries(caller, { limit: 20, cursor: null })).toEqual({ ok: false, code: "unavailable" });
  });

  it("keeps an unreadable row set distinct from an empty diary in bounded and complete reads", async () => {
    for (const options of [{ limit: 20 }, {}]) {
      const empty = await listJournalEntries(pagedClient([]).caller, options);
      expect(empty.ok && empty.entries).toEqual([]);
      const { caller, selects } = pagedClient(history(2), { missingRowsFor: "deleted_at" });
      expect(await listJournalEntries(caller, options)).toEqual({ ok: false, code: "unavailable" });
      expect(selects).toHaveLength(1);
    }
  });

  it("keeps microseconds and the descending UUID tie-breaker, including after a new insert", async () => {
    const data = history(4);
    data[3]!.created_at = "2026-02-28T10:11:12.123455+00:00";
    const { caller, orders } = pagedClient(data);
    const first = await listJournalEntries(caller, { limit: 2, cursor: null });
    expect(first.ok && first.entries.map((row) => row.id)).toEqual([uuid(4), uuid(3)]);
    if (!first.ok || !first.nextCursor) throw new Error("Missing continuation");
    expect(decodeJournalCursor(first.nextCursor)).toEqual({ created_at: at, id: uuid(3) });
    expect(orders.slice(0, 2)).toEqual(["created_at:false", "id:false"]);
    data.unshift({ ...data[0]!, id: uuid(5) });
    const last = await listJournalEntries(caller, { limit: 2, cursor: first.nextCursor });
    expect(last.ok && last.entries.map((row) => row.id)).toEqual([uuid(2), uuid(1)]);
    expect(last.ok && last.nextCursor).toBe(null);
  });

  it("skips corrected originals across pages and advances across a completely replaced page", async () => {
    const data = history(10);
    data[0]!.correction_of = uuid(8);
    data[1]!.correction_of = uuid(7);
    data[4]!.worker_id = "other";
    data[4]!.correction_of = uuid(3);
    data[5]!.deleted_at = at;
    data[5]!.correction_of = uuid(3);
    data[6]!.superseded_by = uuid(10);
    data[6]!.correction_of = uuid(3);
    const { caller } = pagedClient(data);
    const pages: string[][] = [];
    let cursor: string | null = null;
    do {
      const page = await listJournalEntries(caller, { cursor, limit: 2 });
      if (!page.ok || page.nextCursor === undefined) throw new Error("Missing page");
      pages.push(page.entries.map((row) => row.id));
      expect(pages.length).toBeLessThanOrEqual(4);
      cursor = page.nextCursor;
    } while (cursor);
    expect(pages).toEqual([[uuid(10), uuid(9)], [], [uuid(3), uuid(2)], [uuid(1)]]);
  });

  it("only falls back when the lifecycle column is missing and fails closed on a correction error", async () => {
    const legacy = pagedClient(history(3), { failSelectContaining: "deleted_at", columnMissing: true });
    const first = await listJournalEntries(legacy.caller, { limit: 2, cursor: null });
    if (!first.ok || !first.nextCursor) throw new Error("Missing legacy page");
    const last = await listJournalEntries(legacy.caller, { limit: 2, cursor: first.nextCursor });
    expect(last.ok && last.entries.map((row) => row.id)).toEqual([uuid(1)]);
    for (const failSelectContaining of ["deleted_at", "id, correction_of"]) {
      const { caller } = pagedClient(history(1), { failSelectContaining });
      expect(await listJournalEntries(caller, { cursor: null })).toEqual({ ok: false, code: "unavailable" });
    }
  });

  it("accepts only a bounded canonical token with a real timestamp and UUID", () => {
    for (const bad of [
      "", "a".repeat(150), token(at + "|" + uuid(1)) + "=", token(at + "|" + uuid(1) + "|extra"),
      token(at + "|" + uuid(1) + ",id.gt.0"), token(at.replace("02-28", "02-30") + "|" + uuid(1)),
      token(at.replace("10:11", "25:11") + "|" + uuid(1)),
      token(at.replace("+00:00", 'Z",id.gt.0') + "|" + uuid(1)),
    ]) {
      expect(decodeJournalCursor(bad)).toBeNull();
    }
  });
});
