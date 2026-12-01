import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("the test passes its own client");
  },
}));

import { purgeConversationAttachmentCdn } from "./attachment-cdn-purge";

const CONV = "c0000000-0000-4000-8000-000000000001";
const OTHER = "c0000000-0000-4000-8000-000000000002";
const p = (n: number, conv = CONV) => `${conv}/u/a${n}/file${n}.pdf`;

let rows: { storage_path: string | null }[];
let readError: { code?: string } | null;
let failing: Map<string, number>; // path -> remaining failures
const purged: string[] = [];
const filters: [string, unknown][] = [];
const buckets: string[] = [];
const signals: unknown[] = [];
let writes = 0;

function client() {
  const chain = {
    select: () => chain,
    eq: (col: string, v: unknown) => {
      filters.push([col, v]);
      return chain;
    },
    order: () => chain,
    range: (from: number, to: number) => ({
      abortSignal: async () => ({ data: readError ? null : rows.slice(from, to + 1), error: readError }),
    }),
    insert: () => {
      writes++;
    },
    update: () => {
      writes++;
    },
    delete: () => {
      writes++;
    },
  };
  return {
    from: (table: string) => {
      expect(table).toBe("conversation_message_attachments");
      return chain;
    },
    storage: {
      from: (bucket: string) => {
        buckets.push(bucket);
        return {
          purgeCache: async (path: string, _opts?: unknown, params?: { signal?: unknown }) => {
            purged.push(path);
            signals.push(params?.signal);
            const left = failing.get(path) ?? 0;
            if (left > 0) {
              failing.set(path, left - 1);
              return { data: null, error: { message: "temporary" } };
            }
            return { data: { message: "success" }, error: null };
          },
          remove: () => {
            writes++;
          },
          copy: () => {
            writes++;
          },
          move: () => {
            writes++;
          },
        };
      },
    },
  } as never;
}

beforeEach(() => {
  rows = [];
  readError = null;
  failing = new Map();
  purged.length = 0;
  filters.length = 0;
  buckets.length = 0;
  signals.length = 0;
  writes = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("purgeConversationAttachmentCdn — purge the edge copy, change nothing stored", () => {
  it("purges every file of the thread once, in the private bucket, scoped to that thread", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }, { storage_path: p(1) }, { storage_path: p(3) }];
    const r = await purgeConversationAttachmentCdn(CONV, client());
    expect(r).toEqual({ status: "ok", purged: 3, failed: 0 });
    expect([...purged].sort()).toEqual([p(1), p(2), p(3)]);
    expect(new Set(buckets)).toEqual(new Set(["conversation-attachments"]));
    expect(filters).toEqual([["conversation_id", CONV]]);
  });

  it("never copies, moves, deletes or writes anything (files, rows and messages stay)", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }];
    await purgeConversationAttachmentCdn(CONV, client());
    expect(writes).toBe(0);
  });

  it("ignores a path outside the thread's own folder and empty paths", async () => {
    rows = [{ storage_path: p(1, OTHER) }, { storage_path: null }, { storage_path: p(4) }];
    const r = await purgeConversationAttachmentCdn(CONV, client());
    expect(purged).toEqual([p(4)]);
    expect(r.purged).toBe(1);
  });

  it("a thread without files purges nothing", async () => {
    expect(await purgeConversationAttachmentCdn(CONV, client())).toEqual({ status: "none", purged: 0, failed: 0 });
    expect(purged).toEqual([]);
  });

  it("retries a failed purge once; a second failure is reported as partial, counts only", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }, { storage_path: p(3) }];
    failing.set(p(1), 1); // recovers on retry
    failing.set(p(2), 5); // stays failed through both passes
    const r = await purgeConversationAttachmentCdn(CONV, client(), { retryDelayMs: 0 });
    expect(r).toEqual({ status: "partial", purged: 2, failed: 1 });
    const logged = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.flat().join(" ");
    expect(logged).toContain("1 of 3 not purged");
    expect(logged).not.toContain(CONV);
  });

  it("a path that fails both attempts is retried in a second, delayed pass", async () => {
    rows = [{ storage_path: p(1) }];
    failing.set(p(1), 2); // both first-pass attempts fail, the retry pass succeeds
    const r = await purgeConversationAttachmentCdn(CONV, client(), { retryDelayMs: 0 });
    expect(r).toEqual({ status: "ok", purged: 1, failed: 0 });
    expect(purged.filter((x) => x === p(1)).length).toBe(3);
  });

  it("every purge call carries its own abort signal (a hung CDN cannot stall it)", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }];
    await purgeConversationAttachmentCdn(CONV, client());
    expect(signals.length).toBe(2);
    for (const sig of signals) expect(sig).toBeInstanceOf(AbortSignal);
  });

  it("past the deadline it starts no new call and reports the rest as not purged", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }];
    const r = await purgeConversationAttachmentCdn(CONV, client(), { deadlineMs: -1 });
    expect(r).toEqual({ status: "partial", purged: 0, failed: 2 });
    expect(purged).toEqual([]);
  });

  it("a thread at the object cap is reported partial, never ok", async () => {
    rows = Array.from({ length: 2000 }, (_, i) => ({ storage_path: p(i) }));
    const r = await purgeConversationAttachmentCdn(CONV, client());
    expect(r.status).toBe("partial");
    expect(r.purged).toBe(2000);
  });

  it("a failed path read is an error result, never a throw", async () => {
    readError = { code: "XX000" };
    expect(await purgeConversationAttachmentCdn(CONV, client())).toEqual({ status: "error", purged: 0, failed: 0 });
  });

  it("is idempotent: a second run purges the same set again", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }];
    await purgeConversationAttachmentCdn(CONV, client());
    await purgeConversationAttachmentCdn(CONV, client());
    expect(purged.length).toBe(4);
  });
});
