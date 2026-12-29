import { describe, expect, it } from "vitest";

import { lostThreadsFilter, readMyNotificationEvents } from "./events";

/**
 * P0 CHAT PRIVACY (owner 2026-11-11), regression 5: bell rows written before a
 * person was removed from a thread leave their ACTIVE feed and unread total —
 * excluded IN the query (a full page, an exact count), never deleted or
 * re-marked — and every other notification is unchanged.
 *
 * The fake store holds the reader's rows and applies the `.or(...)` filter the
 * way Postgres would; the participant read returns only the READER's own
 * revoked rows (what `conversation_participants_select` shows a person of
 * their own grants).
 */

const READER = "11111111-1111-4111-8111-111111111111";
const LOST = "c0000000-0000-4000-8000-000000000001";
const OPEN = "c0000000-0000-4000-8000-000000000002";

type Row = {
  id: string;
  recipient_profile_id: string;
  event_type: string;
  entity_type: string;
  entity_id: string;
  created_at: string;
  read_at: string | null;
  metadata: Record<string, string>;
};

const chat = (id: string, convId: string, readAt: string | null, minute: number): Row => ({
  id,
  recipient_profile_id: READER,
  event_type: "message_received",
  entity_type: "conversation",
  entity_id: `${convId}:${minute}`,
  created_at: new Date(Date.UTC(2026, 10, 11, 12, minute)).toISOString(),
  read_at: readAt,
  metadata: { conversationId: convId },
});
const booking = (id: string, minute: number): Row => ({
  id,
  recipient_profile_id: READER,
  event_type: "booking_proposed",
  entity_type: "booking_request",
  entity_id: `br-${id}`,
  created_at: new Date(Date.UTC(2026, 10, 11, 12, minute)).toISOString(),
  read_at: null,
  metadata: {},
});

/** Postgres semantics of the PostgREST filter the reader builds. */
function passes(row: Row, filter: string | null): boolean {
  if (!filter) return true;
  const ids = /not\.in\.\(([^)]*)\)/.exec(filter)![1]!.split(",");
  const conv = row.metadata.conversationId;
  return row.entity_type !== "conversation" || conv == null || !ids.includes(conv);
}

function store(rows: Row[], ownRevoked: string[] | "error", failedFilteredRead?: "rows" | "count" | "grants") {
  const calls: string[] = [];
  const client = {
    from(table: string) {
      calls.push(table);
      if (table === "conversation_participants") {
        let exactCount = false;
        let scope: readonly string[] | undefined;
        const chain = {
          select: (_cols: string, options?: { count?: string }) => {
            exactCount = options?.count === "exact";
            return chain;
          },
          eq: () => chain,
          not: () => chain,
          in: (column: string, ids: readonly string[]) => {
            expect(column).toBe("conversation_id");
            scope = ids;
            return chain;
          },
          limit: async (n: number) => {
            if (ownRevoked === "error" || (scope && failedFilteredRead === "grants")) {
              return { data: null, error: { code: "XX000" } };
            }
            const matches = scope ? ownRevoked.filter(id => scope!.includes(id)) : ownRevoked;
            return { data: matches.slice(0, n).map(conversation_id => ({ conversation_id })),
              count: exactCount ? matches.length : null, error: null };
          },
        };
        return chain;
      }
      let filter: string | null = null;
      return {
        select: (_cols: string, o?: { head?: boolean }) => {
          const q = {
            or: (f: string) => ((filter = f), q),
            is: async () => {
              if (filter && failedFilteredRead === "count") return { count: null, error: { code: "XX000" } };
              return { count: rows.filter((r) => r.read_at === null && passes(r, filter)).length, error: null };
            },
            order: () => ({
              limit: async (n: number) => {
                if (filter && failedFilteredRead === "rows") return { data: null, error: { code: "XX000" } };
                const data = rows.filter((r) => passes(r, filter))
                  .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, n);
                return { data, error: null };
              },
            }),
          };
          void o;
          return q;
        },
        update: () => {
          calls.push("WRITE");
          return { is: async () => ({ error: null }) };
        },
      };
    },
  };
  return { client, calls };
}

describe("old bells of a thread the reader was removed from", () => {
  it("5: leave the feed and the unread total; other threads and types stay", async () => {
    const rows = [chat("n1", LOST, null, 50), chat("n2", OPEN, null, 40), chat("n3", LOST, "x", 30), booking("b1", 20)];
    const { client, calls } = store(rows, [LOST]);
    const r = await readMyNotificationEvents(client as never);
    if (r.kind !== "ready") throw new Error(r.kind);
    expect(r.events.map((e) => e.id)).toEqual(["n2", "b1"]);
    expect(r.unreadCount).toBe(2);
    expect(r.unreadCountIsWindowOnly).toBeUndefined();
    expect(calls).not.toContain("WRITE");
  });

  it("Codex P2: a page full of a lost thread's rows still shows the visible rows behind them", async () => {
    const rows = [
      ...Array.from({ length: 25 }, (_, i) => chat(`l${i}`, LOST, null, 59 - i)),
      booking("b1", 1),
    ];
    const { client } = store(rows, [LOST]);
    const r = await readMyNotificationEvents(client as never, 20);
    if (r.kind !== "ready") throw new Error(r.kind);
    expect(r.events.map((e) => e.id)).toEqual(["b1"]);
    expect(r.unreadCount).toBe(1);
  });

  it("Codex P2: more than 200 hidden unread rows are all left out of the count, exactly", async () => {
    const rows = [...Array.from({ length: 230 }, (_, i) => chat(`l${i}`, LOST, null, i % 60)), booking("b1", 0)];
    const { client } = store(rows, [LOST]);
    const r = await readMyNotificationEvents(client as never);
    if (r.kind !== "ready") throw new Error(r.kind);
    expect(r.unreadCount).toBe(1);
    expect(r.unreadCountIsWindowOnly).toBeUndefined();
  });

  it("Codex P2: the removal check reads only the reader's own grants (no co-participant rows to truncate)", async () => {
    const rows = [chat("n2", OPEN, null, 40)];
    const { client, calls } = store(rows, []);
    const r = await readMyNotificationEvents(client as never);
    if (r.kind !== "ready") throw new Error(r.kind);
    expect(r.events.map((e) => e.id)).toEqual(["n2"]);
    // feed + count, then one own-grants read; no removal → no re-read.
    expect(calls).toEqual(["notification_events", "notification_events", "conversation_participants"]);
  });

  it("7: a live reader of the same threads keeps every row", async () => {
    const rows = [chat("n1", LOST, null, 50), chat("n2", OPEN, null, 40), booking("b1", 20)];
    const { client } = store(rows, []);
    const r = await readMyNotificationEvents(client as never);
    if (r.kind !== "ready") throw new Error(r.kind);
    expect(r.events.map((e) => e.id)).toEqual(["n1", "n2", "b1"]);
    expect(r.unreadCount).toBe(3);
  });

  it.each([true, false])("withholds the initial feed when removals cannot be read (unreadTotal=%s)", async unreadTotal => {
    const { client } = store([chat("n1", LOST, null, 50), booking("b1", 20)], "error");
    expect(await readMyNotificationEvents(client as never, 20, { unreadTotal })).toEqual({
      kind: "unexpected_error", code: "conversation_visibility_unavailable",
    });
  });

  it.each([true, false])("withholds the initial feed when the filtered read fails (unreadTotal=%s)", async unreadTotal => {
    const { client } = store([chat("n1", LOST, null, 50), booking("b1", 20)], [LOST], "rows");
    expect(await readMyNotificationEvents(client as never, 20, { unreadTotal })).toEqual({
      kind: "unexpected_error", code: "XX000",
    });
  });

  it("uses only the verified window when its filtered count is unavailable", async () => {
    const { client } = store([chat("n1", LOST, null, 50), booking("b1", 20)], [LOST], "count");
    const feed = await readMyNotificationEvents(client as never);
    if (feed.kind !== "ready") throw new Error(feed.kind);
    expect(feed.events.map(e => e.id)).toEqual(["b1"]);
    expect(feed.unreadCount).toBe(1);
    expect(feed.unreadCountIsWindowOnly).toBe(true);
  });

  describe("the removal list exceeds the filter limit", () => {
    const revoked = Array.from({ length: 200 }, (_, i) => `d0000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const removals = [...revoked, LOST];
    const rows = [chat("hidden", LOST, null, 50), chat("open", OPEN, null, 40), booking("b1", 20), booking("b2", 10)];

    it("refills the window with the permitted conversation and counts only verified unread rows", async () => {
      const { client } = store(rows, removals);
      const feed = await readMyNotificationEvents(client as never, 2);
      if (feed.kind !== "ready") throw new Error(feed.kind);
      expect(feed.events.map(e => e.id)).toEqual(["open", "b1"]);
      expect(feed.unreadCount).toBe(2);
      expect(feed.unreadCountIsWindowOnly).toBe(true);
    });

    it("refuses an unverified window when its own grant lookup fails", async () => {
      const { client } = store(rows, removals, "grants");
      expect(await readMyNotificationEvents(client as never, 2)).toEqual({
        kind: "unexpected_error", code: "conversation_visibility_unavailable",
      });
    });

    it("refuses an incomplete full refill containing another removed thread", async () => {
      const { client } = store([chat("hidden", LOST, null, 50), chat("also-hidden", revoked[0]!, null, 45), ...rows.slice(1)], removals);
      expect(await readMyNotificationEvents(client as never, 1)).toEqual({
        kind: "unexpected_error", code: "conversation_visibility_unavailable",
      });
    });

    it("keeps permitted rows from a short refill when another removal is discovered", async () => {
      const { client } = store([chat("1", LOST, null, 50), chat("2", LOST, null, 48), chat("3", LOST, null, 45),
        chat("also-hidden", revoked[0]!, null, 40), chat("open", OPEN, null, 35)], removals);
      const feed = await readMyNotificationEvents(client as never, 3);
      if (feed.kind !== "ready") throw new Error(feed.kind);
      expect(feed.events.map(e => e.id)).toEqual(["open"]);
      expect(feed.unreadCountIsWindowOnly).toBe(true);
    });
  });

  it("a feed with no chat rows costs no extra request", async () => {
    const { client, calls } = store([booking("b1", 20)], [LOST]);
    const r = await readMyNotificationEvents(client as never);
    if (r.kind !== "ready") throw new Error(r.kind);
    expect(r.events).toHaveLength(1);
    expect(calls).toEqual(["notification_events", "notification_events"]);
  });
});

describe("lostThreadsFilter", () => {
  it("keeps non-chat rows and chat rows without a thread id; drops only lost threads", () => {
    expect(lostThreadsFilter([LOST])).toBe(
      `entity_type.neq.conversation,metadata->>conversationId.is.null,metadata->>conversationId.not.in.(${LOST})`,
    );
  });

  it("only uuids reach the filter string; none = no filter", () => {
    expect(lostThreadsFilter(["x),or(id.neq.0", "nope"])).toBeNull();
    expect(lostThreadsFilter([])).toBeNull();
  });
});
