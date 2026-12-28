import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { produceReviewQueueFromSignals } from "./signal-queue-producer";

import {
  entrySkillKey,
  planReviewQueueInserts,
  type QueueEntryFacts,
  type QueueSignalRow,
} from "./signal-queue-plan";
import { buildSkillFeedbackSignal } from "./skill-feedback-signal";

const W = "11111111-1111-4111-8111-111111111111";
const ORG = "33333333-3333-4333-8333-333333333333";
const OTHER_ORG = "44444444-4444-4444-8444-444444444444";
const E1 = "22222222-2222-4222-8222-222222222221";
const SK = "55555555-5555-4555-8555-555555555555";

const signal = (over: Partial<QueueSignalRow> = {}): QueueSignalRow => ({
  id: "66666666-6666-4666-8666-666666666661",
  subject_worker_id: W,
  subject_skill_id: SK,
  organization_id: ORG,
  source: "skill_claim",
  source_object_type: "journal_entry",
  source_object_id: E1,
  signal_kind: "skill_candidate",
  proposed_outcome: { slug: "bricklaying" },
  ...over,
});
const entry = (over: Partial<QueueEntryFacts> = {}): QueueEntryFacts => ({
  workerId: W,
  organizationId: ORG,
  reviewEnabled: true,
  stale: false,
  ...over,
});
const plan = (
  signals: QueueSignalRow[],
  entries: Record<string, QueueEntryFacts>,
  already: string[] = [],
) => planReviewQueueInserts(signals, new Map(Object.entries(entries)), new Set(already));

describe("EDU-5 planReviewQueueInserts — signal to pending suggestion, nothing more", () => {
  it("an accepted skill on a review-enabled entry becomes ONE pending confirm_skill item", () => {
    const rows = plan([signal()], { [E1]: entry() });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organization_id: ORG,
      journal_entry_id: E1,
      subject_skill_id: SK,
      suggestion_kind: "confirm_skill",
      status: "pending",
    });
    expect(rows[0].proposed_action.slug).toBe("bricklaying");
  });

  it("never produces anything but a pending item (no confirmation, no auto status)", () => {
    for (const r of plan([signal()], { [E1]: entry() })) {
      expect(r.status).toBe("pending");
    }
  });

  it("a rejection is not a manager matter", () => {
    expect(plan([signal({ signal_kind: "correction" })], { [E1]: entry() })).toEqual([]);
  });

  it("a signal naming a foreign organisation is dropped (the claim is re-derived from the entry)", () => {
    expect(plan([signal({ organization_id: OTHER_ORG })], { [E1]: entry() })).toEqual([]);
  });

  it("drops: no skill, no entry facts, review off, stale entry, other worker's entry", () => {
    expect(plan([signal({ subject_skill_id: null })], { [E1]: entry() })).toEqual([]);
    expect(plan([signal()], {})).toEqual([]);
    expect(plan([signal()], { [E1]: entry({ reviewEnabled: false }) })).toEqual([]);
    expect(plan([signal()], { [E1]: entry({ stale: true }) })).toEqual([]);
    expect(plan([signal()], { [E1]: entry({ workerId: "other" }) })).toEqual([]);
  });

  it("is idempotent: an existing item (any status) and duplicate signals collapse", () => {
    expect(plan([signal()], { [E1]: entry() }, [entrySkillKey(E1, SK)])).toEqual([]);
    const dup = [signal(), signal({ id: "66666666-6666-4666-8666-666666666662" })];
    expect(plan(dup, { [E1]: entry() })).toHaveLength(1);
  });
});

describe("EDU-5 manager queue reads before insert", () => {
  const otherSkill = "55555555-5555-4555-8555-555555555556";
  const queueId = (n: number) => "77777777-7777-4777-8777-" + String(n).padStart(12, "0");
  const known = { id: queueId(1001), journal_entry_id: E1, subject_skill_id: SK };
  const existing = { data: [known], count: 1, error: null };
  const empty = { data: [], count: 0, error: null };
  const failed = { data: null, count: null, error: { code: "timeout" } };

  async function produce(...reads: unknown[]) {
    const insert = vi.fn().mockResolvedValue({ error: null });
    type PageRequest = { columns: string; count?: string; order?: string; ascending?: boolean; after?: string };
    const readQueue = vi.fn(async (page: PageRequest) => {
      const result = reads.shift() as { count?: number } | undefined;
      return page.count === "exact" ? result : { ...result, count: null };
    });
    const signals = {
      select: () => signals, eq: () => signals, not: () => signals, order: () => signals,
      limit: async () => ({ data: [signal(), signal({ id: "other", subject_skill_id: otherSkill })] }),
    };
    const tables = {
      learning_signals: signals,
      journal_entries: { select: () => ({ in: async () => ({ data: [{
        id: E1, worker_id: W, engagement_contexts: { organization_id: ORG, journal_review_enabled: true },
      }] }) }) },
      learning_review_queue: {
        select: (columns: string, opts?: { count: string }) => {
          const page: PageRequest = { columns, count: opts?.count };
          const query = {
            in(field: string, ids: string[]) {
              expect([field, ids]).toEqual(["journal_entry_id", [E1]]);
              return query;
            },
            order(field: string, { ascending }: { ascending: boolean }) {
              page.order = field;
              page.ascending = ascending;
              return query;
            },
            gt(field: string, value: string) {
              expect(field).toBe("id");
              page.after = value;
              return query;
            },
            then(resolve: (result: unknown) => void, reject: (error: unknown) => void) {
              return readQueue(page).then(resolve, reject);
            },
          };
          return query;
        },
        insert,
      },
    };
    const client = { from: (name: keyof typeof tables) => tables[name] };
    const result = await produceReviewQueueFromSignals(
      client as unknown as Parameters<typeof produceReviewQueueFromSignals>[0],
    );
    return { insert, readQueue, result };
  }

  it("does not requeue an earlier decision when either read fails or the result is incomplete", async () => {
    for (const pair of [
      [existing, failed], [failed, empty], [existing, { ...empty, data: null }],
      [existing, { ...empty, count: 1 }], [existing, { ...empty, count: null }],
    ]) {
      const { result, insert } = await produce(...pair);
      expect(insert).not.toHaveBeenCalled();
      expect(result.inserted).toBe(0);
    }
  });

  const firstPage = {
    data: Array.from({ length: 1000 }, (_, i) => ({
      id: queueId(i + 1), journal_entry_id: E1, subject_skill_id: queueId(i + 1),
    })),
    count: 1001,
    error: null,
  };
  const lastPage = { data: [{ ...known, status: "rejected" }], count: 1, error: null };

  it("follows the ordered id cursor on both reads and remembers a rejection on page two of either", async () => {
    const paged = [firstPage, lastPage];
    for (const [first, second] of [[paged, [empty]], [[empty], paged], [paged, paged]] as const) {
      const { result, insert, readQueue } = await produce(...first, ...second);
      expect(insert).toHaveBeenCalledWith([expect.objectContaining({ subject_skill_id: otherSkill })]);
      expect(result.inserted).toBe(1);
      const pages = readQueue.mock.calls.map(([page]) => page);
      expect(pages.map((page) => page.after)).toEqual([
        undefined, ...(first.length === 2 ? [queueId(1000)] : []),
        undefined, ...(second.length === 2 ? [queueId(1000)] : []),
      ]);
      for (const page of pages) {
        expect(page).toMatchObject({ count: "exact", order: "id", ascending: true });
        expect(page.columns.split(/,\s*/)).toContain("id");
      }
    }
  });

  it("does not fetch an extra page when the exact total equals the service limit", async () => {
    const full = { ...firstPage, count: firstPage.data.length };
    const { result, readQueue } = await produce(full, full);
    expect(result.inserted).toBe(2);
    expect(readQueue).toHaveBeenCalledTimes(2);
  });

  it("inserts nothing after an unreadable or non-advancing continuation on either read", async () => {
    const repeated = { ...lastPage, data: [{ ...known, id: queueId(1000) }] };
    for (const incomplete of [failed, repeated, { ...lastPage, data: [] }, { ...lastPage, count: 2 }]) {
      for (const prefix of [[], [empty]]) {
        const { result, insert, readQueue } = await produce(...prefix, firstPage, incomplete);
        expect(result.inserted).toBe(0);
        expect(insert).not.toHaveBeenCalled();
        expect(readQueue).toHaveBeenCalledTimes(prefix.length + 2);
      }
    }
  });

  it("preserves decisions from either snapshot while allowing a genuinely new skill", async () => {
    for (const pair of [[empty, existing], [existing, empty]]) {
      const { result, insert, readQueue } = await produce(...pair);
      expect(readQueue).toHaveBeenCalledTimes(2);
      expect(insert).toHaveBeenCalledWith([expect.objectContaining({ subject_skill_id: otherSkill })]);
      expect(result.inserted).toBe(1);
    }
    expect((await produce(empty, empty)).result.inserted).toBe(2);
  });
});

describe("EDU-5 wiring is pinned", () => {
  const APP = join(__dirname, "..", "..");
  const read = (rel: string) => readFileSync(join(APP, rel), "utf8");

  it("the signal builder carries the derived organisation, or null", () => {
    const base = { workerId: W, entryId: E1, slug: "x", decision: "confirmed" as const };
    expect(buildSkillFeedbackSignal(base, SK, ORG).organization_id).toBe(ORG);
    expect(buildSkillFeedbackSignal(base, SK).organization_id).toBeNull();
  });

  it("the writer derives the organisation behind the journal_review_enabled gate", () => {
    const src = read("lib/learning/skill-feedback-signal.ts");
    expect(src).toMatch(/journal_review_enabled/);
    expect(src).toMatch(/deriveEntryReviewOrganization\(supabase, input\.entryId\)/);
  });

  it("the producer runs under the caller's own RLS: no service role, no RPC, no verified write", () => {
    const src = read("lib/learning/signal-queue-producer.ts");
    expect(src).not.toMatch(/service[-_]?role|createAdminClient|\.rpc\(/i);
    expect(src).not.toMatch(/verified/);
    expect(src).toMatch(/learning_review_queue/);
  });

  it("the manager brief links the review page ONLY in the N>0 branch", () => {
    const src = read("lib/conversation/opening-brief.ts");
    const at = src.indexOf("briefEmployerLearningReview");
    expect(at).toBeGreaterThan(0);
    const branch = src.slice(src.lastIndexOf("if (waiting > 0)", at), at + 400);
    expect(branch).toMatch(/link:\/dashboard\/learning/);
    // exactly one occurrence: the door cannot exist outside that branch
    expect(src.match(/link:\/dashboard\/learning/g)).toHaveLength(1);
  });

  it("no static navigation surface or catalogue links the review page (zero-state has no door)", () => {
    for (const rel of ["lib/config/navigation.ts", "lib/config/feature-availability.ts"]) {
      expect(read(rel)).not.toMatch(/dashboard\/learning/);
    }
  });

  it("the producer re-reads the queue right before inserting (duplicate window)", () => {
    const src = read("lib/learning/signal-queue-producer.ts");
    expect(src.match(/readQueuedKeys\(\)/g)!.length).toBeGreaterThanOrEqual(2);
  });
});
