import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Work done after a relationship ended never lands on it (principle P5): a
 * form left open from before the end is refused by the ONE write core. A day
 * up to its last one happened there and may still be written down late, as the
 * database allows (20261118164500), and the retry of an entry saved before the
 * end is still that entry.
 */
const saved: { rows: unknown[]; metrics: unknown } = { rows: [], metrics: null };
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { createJournalEntryCore } from "./journal-write-core";

async function create(context: { data: unknown; error: unknown }, project: string, workDate = "2026-09-10") {
  const rpcs: string[] = [];
  const from = (table: string) => {
    const answer =
      table === "workers"
        ? { data: { id: "w-1" }, error: null }
        : table === "engagement_contexts"
          ? context
          : table === "journal_entries"
            ? { data: saved.rows, error: null }
            : { data: null, error: null };
    const chain: unknown = new Proxy(function () {}, {
      get: (_t, prop) =>
        prop === "then"
          ? (resolve: (v: unknown) => unknown) => resolve(answer)
          : () => chain,
    });
    return chain;
  };
  const supabase = {
    from,
    rpc: async (name: string, params?: { p_metrics?: unknown }) => {
      rpcs.push(name);
      if (params?.p_metrics) saved.metrics = params.p_metrics;
      return { data: null, error: { code: "XX000", message: "stop here" } };
    },
  };
  const form = new FormData();
  form.set("locale", "en");
  form.set("engagement_context_id", "ctx-1");
  form.set("notes", "Laid roof tiles");
  form.set("work_date", workDate);
  form.set("project_id", project);
  const result = await createJournalEntryCore(
    { supabase, userId: "u-1", t: ((k: string) => k) } as never,
    form,
  );
  return { result, wrote: rpcs.includes("create_journal_entry_full") };
}
const context = (status: string, ended_at: string | null = null) => ({
  data: { organization_id: null, relationship_slug: "employee", status, ended_at },
  error: null,
});
const today = new Date().toISOString().slice(0, 10);

beforeEach(() => {
  saved.rows = [];
});

describe("a new entry and an ended relationship", () => {
  it.each([
    ["a day after the end", context("ended", "2026-09-09"), "2026-09-10"],
    ["no day named, ended earlier", context("ended", "2026-09-09"), ""],
    ["an end without a date", context("ended"), "2026-09-10"],
  ])("%s: refused before any write, and told that the job has ended", async (_what, ctx, day) => {
    expect(await create(ctx, "none", day)).toMatchObject({
      result: { ok: false, code: "engagement_required", message: "engagementEnded" },
      wrote: false,
    });
  });

  it.each([
    ["a day before the end", "2026-09-30", "2026-09-10"],
    ["the last day itself", "2026-09-10", "2026-09-10"],
    ["no day named, ended today", today, ""],
  ])("%s, written down late, reaches the write", async (_what, endedAt, day) => {
    expect((await create(context("ended", endedAt), "none", day)).wrote).toBe(true);
  });

  it("the retry of an entry already saved is that entry, not a refusal", async () => {
    await create(context("active"), "none");
    saved.rows = [{ id: "entry-1", project_id: null, journal_entry_metrics: saved.metrics }];
    const { result, wrote } = await create(context("ended", "2026-09-09"), "none");
    expect(result).toMatchObject({ ok: true, entryId: "entry-1" });
    expect(wrote).toBe(false);
  });

  it("an active or paused relationship reaches the write", async () => {
    expect((await create(context("active"), "none")).wrote).toBe(true);
    expect((await create(context("paused"), "none")).wrote).toBe(true);
  });

  it("an unread relationship is refused and said, not written", async () => {
    expect(await create({ data: null, error: { code: "57014" } }, "none")).toMatchObject({
      result: { ok: false, code: "projects_unreadable" },
      wrote: false,
    });
  });
});
