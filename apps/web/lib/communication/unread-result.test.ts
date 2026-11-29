import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * UNKNOWN ≠ ZERO for the unread door (SEP-7). The lossy
 * `getUnreadConversationIds` turned every failure into "nothing unread", so
 * the home's `unread: null` branch was unreachable. `getUnreadConversationIdsResult`
 * tells a failed read from a successful empty one; the lossy reader keeps its
 * historical shape by delegating.
 */

type Row = Record<string, unknown>;

function fakeClient(opts: {
  user?: { id: string } | null;
  participants?: { data?: Row[]; error?: unknown };
  messages?: { data?: Row[]; error?: unknown };
  omitParticipantCount?: boolean;
  throws?: boolean;
}) {
  const user = opts.user === undefined ? { id: "me" } : opts.user;
  const result = (r?: { data?: Row[]; error?: unknown }) => ({ data: r?.data ?? [], error: r?.error ?? null });
  return {
    auth: { getUser: async () => ({ data: { user } }) },
    from: (table: string) => {
      if (opts.throws) throw new Error("boom");
      if (table === "conversation_participants") {
        return {
          select: () => ({
            eq: (field: string, owner: string) => ({
              is: (revokedField: string, unrevoked: null) => {
                const response = result(opts.participants);
                const rows = response.data
                  .map((row) => ({ profile_id: user?.id, revoked_at: null, ...row }) as Row)
                  .filter((row) => row[field] === owner && row[revokedField] === unrevoked);
                return { order: (column: string) => {
                  const sorted = [...rows].sort((a, b) => String(a[column]).localeCompare(String(b[column])));
                  const page = (data: Row[]) => ({ limit: (size: number) => Promise.resolve({
                    ...response, count: opts.omitParticipantCount ? null : data.length, data: data.slice(0, size),
                  }) });
                  return { ...page(sorted), gt: (key: string, cursor: string) => page(sorted.filter(row => String(row[key]) > cursor)) };
                } };
              },
            }),
          }),
        };
      }
      return {
        select: () => ({
          in: (field: string, ids: string[]) => ({
            neq: (authorField: string, author: string) => ({
              order: () => ({
                limit: async (max: number) => {
                  const response = result(opts.messages);
                  return {
                    ...response,
                    data: response.data
                      .filter((row) => ids.includes(String(row[field])) && row[authorField] !== author)
                      .slice(0, max),
                  };
                },
              }),
            }),
          }),
        }),
      };
    },
  };
}

async function load(client: unknown) {
  vi.resetModules();
  vi.doMock("server-only", () => ({}));
  vi.doMock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
  vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => client }));
  return import("./unread");
}

afterEach(() => {
  vi.resetModules();
  vi.restoreAllMocks();
});

describe("getUnreadConversationIdsResult", () => {
  it("a participants-query error is UNAVAILABLE, not empty", async () => {
    const m = await load(fakeClient({ participants: { error: { code: "42P01" } } }));
    expect(await m.getUnreadConversationIdsResult()).toEqual({ status: "unavailable" });
  });

  it("a messages-query error is UNAVAILABLE, not empty", async () => {
    const m = await load(
      fakeClient({ participants: { data: [{ conversation_id: "c1", last_read_at: null }] }, messages: { error: { code: "XX000" } } }),
    );
    expect(await m.getUnreadConversationIdsResult()).toEqual({ status: "unavailable" });
  });

  it("a thrown error and a missing user are UNAVAILABLE", async () => {
    expect(await (await load(fakeClient({ throws: true }))).getUnreadConversationIdsResult()).toEqual({ status: "unavailable" });
    expect(await (await load(fakeClient({ user: null }))).getUnreadConversationIdsResult()).toEqual({ status: "unavailable" });
  });

  it("no conversations at all is a successful EMPTY read", async () => {
    const m = await load(fakeClient({ participants: { data: [] } }));
    const r = await m.getUnreadConversationIdsResult();
    expect(r.status).toBe("ok");
    expect(r.status === "ok" && r.ids.size).toBe(0);
  });

  it("a busy thread cannot displace the only unread message in a quieter thread", async () => {
    const m = await load(fakeClient({
      participants: { data: [
        { conversation_id: "busy", last_read_at: "2026-11-27T00:00:00Z" },
        { conversation_id: "quiet", last_read_at: null },
      ] },
      messages: { data: [
        ...Array.from({ length: 501 }, () => ({ conversation_id: "busy", author_id: "other", created_at: "2026-11-26T00:00:00Z" })),
        { conversation_id: "quiet", author_id: "other", created_at: "2026-11-24T00:00:00Z" },
      ] },
    }));
    const result = await m.getUnreadConversationIdsResult();
    expect(result.status === "ok" && [...result.ids]).toEqual(["quiet"]);
  });

  it.each([false, true])("finds the unread thread past the participant cap even with count omitted=%s, excluding revoked", async (omitParticipantCount) => {
    const m = await load(fakeClient({
      omitParticipantCount,
      participants: { data: [
        ...Array.from({ length: 1001 }, (_, i) => ({ conversation_id: String(i).padStart(4, "0"), last_read_at: null })),
        { conversation_id: "revoked", last_read_at: null, revoked_at: "2026-11-20T00:00:00Z" },
      ] },
      messages: { data: [
        { conversation_id: "1000", author_id: "other", created_at: "2026-11-26T00:00:00Z" },
        { conversation_id: "revoked", author_id: "other", created_at: "2026-11-26T00:00:00Z" },
      ] },
    }));
    const result = await m.getUnreadConversationIdsResult();
    expect(result.status === "ok" && [...result.ids]).toEqual(["1000"]);
  });

  it("only shows unrevoked personal threads with someone else's newer message", async () => {
    const m = await load(
      fakeClient({
        participants: {
          data: [
            { conversation_id: "read", last_read_at: "2026-10-04T10:00:00Z" },
            { conversation_id: "unread", last_read_at: "2026-10-01T10:00:00Z" },
            { conversation_id: "never", last_read_at: null },
            { conversation_id: "sent", last_read_at: null },
            { conversation_id: "revoked", last_read_at: null, revoked_at: "2026-10-02T12:00:00Z" },
            { conversation_id: "foreign", last_read_at: null, profile_id: "other-viewer" },
          ],
        },
        messages: {
          data: [
            { conversation_id: "read", author_id: "x", created_at: "2026-10-03T10:00:00Z" },
            { conversation_id: "unread", author_id: "x", created_at: "2026-10-04T10:00:00Z" },
            { conversation_id: "never", author_id: "x", created_at: "2026-09-01T10:00:00Z" },
            { conversation_id: "sent", author_id: "me", created_at: "2026-10-04T10:00:00Z" },
            { conversation_id: "revoked", author_id: "x", created_at: "2026-10-04T10:00:00Z" },
            { conversation_id: "foreign", author_id: "x", created_at: "2026-10-04T10:00:00Z" },
          ],
        },
      }),
    );
    const r = await m.getUnreadConversationIdsResult();
    expect(r.status === "ok" && [...r.ids].sort()).toEqual(["never", "unread"]);
  });
});

describe("the historical reader keeps its lossy shape (badges) by delegating", () => {
  it("failure reads as the empty set; success is unchanged; the count still delegates", async () => {
    const failed = await load(fakeClient({ participants: { error: { code: "42P01" } } }));
    expect((await failed.getUnreadConversationIds()).size).toBe(0);
    const ok = await load(
      fakeClient({
        participants: { data: [{ conversation_id: "c", last_read_at: null }] },
        messages: { data: [{ conversation_id: "c", author_id: "x", created_at: "2026-10-01T00:00:00Z" }] },
      }),
    );
    expect([...(await ok.getUnreadConversationIds())]).toEqual(["c"]);
    expect(await ok.getUnreadConversationCount()).toBe(1);
  });
});

describe("the home's unread door uses the RESULT reader", () => {
  const src = readFileSync(join(__dirname, "..", "today", "today-server.ts"), "utf8").replace(/\r\n/g, "\n");

  it("loadTodayAttention reads through getUnreadConversationIdsResult and maps unavailable to null", () => {
    expect(src).toMatch(/getUnreadConversationIdsResult\(\)/);
    expect(src).toMatch(/res\.status === "ok"[\s\S]{0,200}: null,/);
    // NEGATIVE: the lossy reader can never report a failure, so it must not feed this door.
    expect(src).not.toMatch(/getUnreadConversationIds\(\)/);
  });
});
