import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("the test passes its own client");
  },
}));

import {
  purgeConversationAttachmentCdn,
  readConversationAttachmentPaths,
  type ConversationAttachmentPaths,
} from "./attachment-cdn-purge";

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

/** The removal's flow: the caller's session reads, the service client purges. */
async function run(opts?: { retryDelayMs?: number; deadlineMs?: number }) {
  const read = await readConversationAttachmentPaths(client(), CONV);
  if (!read) return { status: "error" as const, purged: 0, failed: 0 };
  return purgeConversationAttachmentCdn(CONV, read, client(), opts);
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
    const r = await run();
    expect(r).toEqual({ status: "ok", purged: 3, failed: 0 });
    expect([...purged].sort()).toEqual([p(1), p(2), p(3)]);
    expect(new Set(buckets)).toEqual(new Set(["conversation-attachments"]));
    expect(filters).toEqual([["conversation_id", CONV]]);
  });

  it("never copies, moves, deletes or writes anything (files, rows and messages stay)", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }];
    await run();
    expect(writes).toBe(0);
  });

  it("ignores a path outside the thread's own folder and empty paths", async () => {
    rows = [{ storage_path: p(1, OTHER) }, { storage_path: null }, { storage_path: p(4) }];
    const r = await run();
    expect(purged).toEqual([p(4)]);
    expect(r.purged).toBe(1);
  });

  it("a thread without files purges nothing", async () => {
    expect(await run()).toEqual({ status: "none", purged: 0, failed: 0 });
    expect(purged).toEqual([]);
  });

  it("retries a failed purge once; a second failure is reported as partial, counts only", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }, { storage_path: p(3) }];
    failing.set(p(1), 1); // recovers on retry
    failing.set(p(2), 5); // stays failed through both passes
    const r = await run({ retryDelayMs: 0 });
    expect(r).toEqual({ status: "partial", purged: 2, failed: 1 });
    const logged = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.flat().join(" ");
    expect(logged).toContain("1 of 3 not purged");
    expect(logged).not.toContain(CONV);
  });

  it("a path that fails both attempts is retried in a second, delayed pass", async () => {
    rows = [{ storage_path: p(1) }];
    failing.set(p(1), 2); // both first-pass attempts fail, the retry pass succeeds
    const r = await run({ retryDelayMs: 0 });
    expect(r).toEqual({ status: "ok", purged: 1, failed: 0 });
    expect(purged.filter((x) => x === p(1)).length).toBe(3);
  });

  it("every purge call carries its own abort signal (a hung CDN cannot stall it)", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }];
    await run();
    expect(signals.length).toBe(2);
    for (const sig of signals) expect(sig).toBeInstanceOf(AbortSignal);
  });

  it("past the deadline it starts no new call and reports the rest as not purged", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }];
    const r = await run({ deadlineMs: -1 });
    expect(r).toEqual({ status: "partial", purged: 0, failed: 2 });
    expect(purged).toEqual([]);
  });

  it("a thread at the object cap is reported partial, never ok", async () => {
    rows = Array.from({ length: 2000 }, (_, i) => ({ storage_path: p(i) }));
    const r = await run();
    expect(r.status).toBe("partial");
    expect(r.purged).toBe(2000);
  });

  it("a failed path read returns null (code logged), never a throw", async () => {
    readError = { code: "42501" };
    expect(await readConversationAttachmentPaths(client(), CONV)).toBeNull();
    const logged = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.flat().join(" ");
    expect(logged).toContain("42501");
  });

  it("a read that throws returns null, never a throw", async () => {
    const throwing = { from: () => { throw new Error("boom"); } } as never;
    expect(await readConversationAttachmentPaths(throwing, CONV)).toBeNull();
  });

  it("is idempotent: a second run purges the same set again", async () => {
    rows = [{ storage_path: p(1) }, { storage_path: p(2) }];
    await run();
    await run();
    expect(purged.length).toBe(4);
  });
});

/**
 * Contract with the REAL client. The tests above stub `purgeCache`, so they
 * cannot see what goes over the wire. These run the installed supabase-js /
 * storage-js against a recording fetch: no network, no key.
 */
describe("purge over the wire — the installed storage-js, the documented endpoint", () => {
  const URL_ = "https://project-ref.supabase.co";
  const KEY = "test-service-key-not-real";
  const sent: { method: string; url: string; apikey: string | null }[] = [];
  const realClient = () =>
    createClient(URL_, KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      // CI runs Node 20, which has no native WebSocket: the realtime client
      // refuses to construct without a transport. Storage never uses it, so a
      // never-opened stand-in is enough.
      realtime: { transport: class {} as never },
      global: {
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const h = new Headers(init?.headers);
          sent.push({ method: init?.method ?? "GET", url: String(input), apikey: h.get("apikey") });
          return new Response(JSON.stringify({ message: "success" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }) as typeof fetch,
      },
    });

  beforeEach(() => {
    sent.length = 0;
  });

  it("the installed file API has purgeCache (a missing method would be swallowed as a failed purge)", () => {
    expect(typeof realClient().storage.from("conversation-attachments").purgeCache).toBe("function");
  });

  it("each path becomes one DELETE /storage/v1/cdn/conversation-attachments/<path> with the service key", async () => {
    const read: ConversationAttachmentPaths = { paths: [p(1), p(2)], truncated: false };
    const r = await purgeConversationAttachmentCdn(CONV, read, realClient() as never);
    expect(r).toEqual({ status: "ok", purged: 2, failed: 0 });
    expect(sent.map((s) => [s.method, s.url]).sort()).toEqual(
      [p(1), p(2)].map((x) => ["DELETE", `${URL_}/storage/v1/cdn/conversation-attachments/${x}`]).sort(),
    );
    for (const s of sent) expect(s.apikey).toBe(KEY);
  });
});

/**
 * The production defect (2026-12-01): the paths were read through the service
 * client, which holds no grant on this table, so PostgREST answered 42501 and no
 * purge request was ever made. The read must stay on the caller's session for as
 * long as the migrations grant the table to `authenticated` only.
 */
describe("who may read the attachment table (static, migrations)", () => {
  const dir = join(__dirname, "..", "..", "..", "..", "supabase", "migrations");
  const sql = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => readFileSync(join(dir, f), "utf8").replace(/--[^\n]*/g, ""))
    .join("\n");
  const src = readFileSync(join(__dirname, "attachment-cdn-purge.ts"), "utf8");
  const core = readFileSync(join(__dirname, "communication-core.ts"), "utf8");

  it("service_role holds no grant on conversation_message_attachments", () => {
    expect(sql).not.toMatch(/grant[^;]*on\s+(table\s+)?public\.conversation_message_attachments[^;]*service_role/i);
  });

  it("so the module never reads it through the admin client, and the core reads with the caller's session", () => {
    const read = src.slice(src.indexOf("export async function readConversationAttachmentPaths"));
    expect(read.slice(0, read.indexOf("export async function purgeConversationAttachmentCdn"))).not.toMatch(
      /createAdminClient/,
    );
    expect(core).toMatch(/readConversationAttachmentPaths\(caller\.supabase,/);
  });
});
