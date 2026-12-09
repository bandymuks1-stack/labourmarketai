import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F1/F2 (counter-canonical v1): the weekly card's "confirmed" count.
 * Before: an entry counted as confirmed when it had ANY decision row - a
 * rejection and the person's own approval included - and a corrected original
 * was counted beside its correction.
 */
const SUBJECT = "profile-subject";

const entries = [
  { id: "ok", created_at: "2026-09-10T08:00:00Z", correction_of: null },
  { id: "rej", created_at: "2026-09-10T09:00:00Z", correction_of: null },
  { id: "own", created_at: "2026-09-10T10:00:00Z", correction_of: null },
  { id: "orig", created_at: "2026-09-10T11:00:00Z", correction_of: null },
  { id: "fix", created_at: "2026-09-10T12:00:00Z", correction_of: "orig" },
];
const conf = (entry_id: string, decision: string, by: string) => ({
  entry_id,
  confirmation_scope: { decision },
  created_at: "2026-09-10T13:00:00Z",
  confirmer_id: by,
});
const confirmations = [
  conf("ok", "approved", "manager"),
  conf("rej", "rejected", "manager"),
  conf("own", "approved", SUBJECT),
  conf("orig", "approved", "manager"),
  // decision 0018: a CLIENT acceptance on an entry is a separate figure
  {
    entry_id: "rej",
    confirmation_scope: { action: "client_accept", decision: "approved", authority: { basis: "counterparty" } },
    created_at: "2026-09-10T14:00:00Z",
    confirmer_id: "client-user",
  },
];

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "gte", "lt", "is", "in", "order", "limit", "range"]) b[m] = () => b;
  b.then = (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
    Promise.resolve({
      data: table === "journal_entries" ? entries : confirmations,
      error: null,
    }).then(ok, err);
  return b;
}

vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({ from: (t: string) => builder(t) })) }));
vi.mock("@/lib/data/worker-core", () => ({
  getWorkerCoreRow: vi.fn(async () => ({ id: "w1", profile_id: SUBJECT })),
  readWorkerCoreRow: vi.fn(async () => ({ ok: true, value: { id: "w1", profile_id: SUBJECT } })),
  getWorkerSkillRows: vi.fn(async () => []),
}));
vi.mock("@/lib/journal/entry-skill-link-read", () => ({
  readWorkerEntrySkillLinks: vi.fn(async () => ({ ok: true, rows: [], provenanceByEntry: new Map(), truncated: false })),
}));
vi.mock("@/lib/opportunities/recommendations", () => ({
  getWorkerJobRecommendations: vi.fn(async () => ({ kind: "none" })),
}));

import { createClient } from "@/lib/supabase/server";
import { readWorkerCoreRow } from "@/lib/data/worker-core";
import { getWorkerJobRecommendations } from "@/lib/opportunities/recommendations";
import { weeklyDigestEntityId } from "@/lib/notifications/weekly-digest-emitter";
import { getOwnWeeklyJournalDigest, getWeeklyPersonalIntelligence } from "@/lib/worker/weekly-intelligence";

describe("weekly personal intelligence - confirmed count", () => {
  it("counts independent approvals on counted-once entries only", async () => {
    const res = await getWeeklyPersonalIntelligence();
    if (res.kind !== "ready") throw new Error("expected ready");
    const active = res.intelligence.signals.find((s) => s.code === "journal_active");
    expect(active).toBeDefined();
    // 5 rows, the corrected original replaced by its correction -> 4 entries
    // (the client_accept on 'rej' adds nothing - decision 0018)
    // pre-fix: 5 entries / 4 "confirmed" (any decision row, orig counted twice)
    expect(active).toMatchObject({ entries: 4, confirmed: 1 });
  });
});


describe("historical journal digest stays in the actor's recorded week", () => {
  const DAY = "2026-09-10";
  const ID = weeklyDigestEntityId(DAY);
  let notification: { created_at: string } | null;
  let reportedEntries: number;
  let historicalEntries: typeof entries;
  let historyError: boolean;

  function mockHistory() {
    const stores: Record<string, Record<string, ReturnType<typeof vi.fn>>> = {};
    vi.mocked(createClient).mockResolvedValue({
      from: (table: string) => {
        const rows = table === "journal_entries" ? historicalEntries : confirmations;
        const builder: Record<string, ReturnType<typeof vi.fn>> = {
          select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
          gte: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: notification, error: historyError ? { code: "57014" } : null }),
          then: vi.fn((accept: (value: unknown) => void) => accept({
            data: rows, count: table === "journal_entries" ? reportedEntries : rows.length, error: null,
          })),
        };
        stores[table] = builder;
        return builder;
      },
    } as never);
    return stores;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    notification = { created_at: `${DAY}T17:25:45.000Z` };
    historicalEntries = entries;
    reportedEntries = entries.length;
    historyError = false;
    vi.mocked(readWorkerCoreRow).mockResolvedValue({ ok: true, value: { id: "w1", profile_id: SUBJECT } } as never);
  });

  it("reads the persisted UTC week with exact actor and event-family predicates", async () => {
    const stores = mockHistory();
    const result = await getOwnWeeklyJournalDigest(SUBJECT, ID);
    expect(result).toMatchObject({
      kind: "ready",
      intelligence: {
        window: { key: "week", startIso: "2026-09-03", endIso: DAY },
        journal: { available: true, entryCount: 4, confirmedCount: 1 },
        opportunities: { available: false },
      },
    });
    expect(stores.notification_events!.eq.mock.calls).toEqual([
      ["recipient_profile_id", SUBJECT], ["event_type", "weekly_digest"],
      ["entity_type", "weekly_digest"], ["entity_id", ID], ["metadata->>focus", "journal"],
    ]);
    expect(stores.journal_entries!.eq).toHaveBeenCalledWith("worker_id", "w1");
    expect(stores.journal_entries!.gte).toHaveBeenCalledWith("created_at", "2026-09-03T17:25:45.000Z");
    expect(stores.journal_entries!.lt).toHaveBeenCalledWith("created_at", "2026-09-10T17:25:45.000Z");
    expect(getWorkerJobRecommendations).not.toHaveBeenCalled();
  });

  it("keeps wrong, missing, cross-week and duplicate-param records indistinguishable", async () => {
    notification = null;
    const stores = mockHistory();
    expect(await getOwnWeeklyJournalDigest(SUBJECT, ID)).toEqual({ kind: "missing" });
    expect(stores.journal_entries).toBeUndefined();
    expect(readWorkerCoreRow).not.toHaveBeenCalled();
    notification = { created_at: "2026-09-14T00:01:00Z" };
    mockHistory();
    expect(await getOwnWeeklyJournalDigest(SUBJECT, ID)).toEqual({ kind: "missing" });
    expect(await getOwnWeeklyJournalDigest(SUBJECT, [ID, ID])).toEqual({ kind: "missing" });
  });

  it("keeps a valid entry from the prior Sunday morning in a Sunday digest", async () => {
    notification = { created_at: "2026-09-20T08:00:00.000Z" };
    historicalEntries = [{ id: "sunday-entry", created_at: "2026-09-13T09:00:00Z", correction_of: null }];
    reportedEntries = 1;
    const stores = mockHistory();
    expect(await getOwnWeeklyJournalDigest(SUBJECT, weeklyDigestEntityId("2026-09-20"))).toMatchObject({
      kind: "ready",
      bounds: { gteIso: "2026-09-13T08:00:00.000Z", ltIso: "2026-09-20T08:00:00.000Z" },
      intelligence: { journal: { entryCount: 1 } },
    });
    expect(stores.journal_entries!.gte).toHaveBeenCalledWith("created_at", "2026-09-13T08:00:00.000Z");
  });

  it("separates a failed notification read from missing access", async () => {
    historyError = true;
    mockHistory();
    expect(await getOwnWeeklyJournalDigest(SUBJECT, ID)).toEqual({ kind: "unavailable" });
    expect(readWorkerCoreRow).not.toHaveBeenCalled();
  });

  it("offers retry for an unreadable own worker, not an access refusal", async () => {
    mockHistory();
    vi.mocked(readWorkerCoreRow).mockResolvedValue({ ok: false } as never);
    expect(await getOwnWeeklyJournalDigest(SUBJECT, ID)).toEqual({ kind: "unavailable" });
    vi.mocked(readWorkerCoreRow).mockResolvedValue({ ok: true, value: null });
    expect(await getOwnWeeklyJournalDigest(SUBJECT, ID)).toEqual({ kind: "missing" });
  });

  it("does not display a journal total when the response omitted rows", async () => {
    reportedEntries += 1;
    mockHistory();
    expect(await getOwnWeeklyJournalDigest(SUBJECT, ID)).toEqual({ kind: "unavailable" });
  });
});
