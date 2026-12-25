import { describe, expect, it } from "vitest";

import {
  emitNotificationEvent,
  markAllNotificationEventsRead,
  markNotificationEventRead,
  notificationDedupeKey,
  notificationEventHref,
  NOTIFICATION_EVENT_TYPES,
  readMyNotificationEvents,
} from "./events";

describe("durable entity destinations", () => {
  const id = "f02b8d6b-4f8f-494b-99c3-284af789de6c";

  it("opens the specific task and approval from the persisted ID", () => {
    expect(notificationEventHref("work_task", {}, id.toUpperCase()))
      .toBe(`/dashboard/tasks?task=${id}#task-${id}`);
    expect(notificationEventHref("workflow_instance", {}, id))
      .toBe(`/dashboard/network?area=approvals&instance=${id}#approvals`);
  });

  it.each([undefined, "", "../x", `${id}&instance=other`])("keeps the lawful lists for an invalid ID (%s)", (invalid) => {
    expect(notificationEventHref("work_task", {}, invalid)).toBe("/dashboard/tasks");
    expect(notificationEventHref("workflow_instance", {}, invalid)).toBe("/dashboard/network?area=approvals#approvals");
  });

  it("opens the need associated with an interest signal and never treats the signal ID as a need", () => {
    const signal = "19d717bf-a45c-41af-b86d-7764a4bc796b";
    expect(notificationEventHref("demand_interest_signal", { requestId: id }, signal))
      .toBe(`/dashboard/company/scouting?interestNotice=${signal}&request=${id}#scouting-interest-notice`);
    expect(notificationEventHref("demand_interest_signal", {}, signal))
      .toBe(`/dashboard/company/scouting?interestNotice=${signal}#scouting-interest-notice`);
    expect(notificationEventHref("demand_interest_signal", { requestId: "../x" }, signal))
      .toBe(`/dashboard/company/scouting?interestNotice=${signal}#scouting-interest-notice`);
    expect(notificationEventHref("demand_interest_response", { requestId: id }, signal))
      .toBe(`/dashboard/opportunities?interestNotice=${signal}&request=${id}#worker-interest-notice`);
    expect(notificationEventHref("demand_interest_response", {}, signal))
      .toBe(`/dashboard/opportunities?interestNotice=${signal}#worker-interest-notice`);
  });

  it("opens the journal entry rather than the review decision's deduplication ID", () => {
    const decisionId = "19d717bf-a45c-41af-b86d-7764a4bc796b";
    expect(notificationEventHref("journal_entry", { journalEntryId: id }, decisionId))
      .toBe(`/dashboard/journal?entry=${id}#journal-focused-records`);
    expect(notificationEventHref("journal_entry", { decision: "approved" }, decisionId))
      .toBe(`/dashboard/journal?reviewNotice=${decisionId}&decision=approved#journal-focused-records`);
    expect(notificationEventHref("journal_entry", { journalEntryId: "../x" }, decisionId))
      .toBe(`/dashboard/journal?reviewNotice=${decisionId}#journal-focused-records`);
    expect(notificationEventHref("journal_entry", {}, "../x"))
      .toBe("/dashboard/journal?reviewNotice=unavailable#journal-focused-records");
  });

  it("opens the exact saved search or takes a historical ID to recipient-scoped recovery", () => {
    const legacy = "19d717bf-a45c-41af-b86d-7764a4bc796b";
    expect(notificationEventHref("saved_search", { savedSearchId: id.toUpperCase() }, legacy))
      .toBe(`/dashboard/opportunities?savedSearch=${id}#saved-search-results`);
    expect(notificationEventHref("saved_search", { savedSearchId: "../x" }, legacy))
      .toBe(`/dashboard/opportunities?savedSearchNotice=${legacy}#saved-search-results`);
    expect(notificationEventHref("saved_search", { savedSearchId: [id] } as never, legacy))
      .toBe(`/dashboard/opportunities?savedSearchNotice=${legacy}#saved-search-results`);
    expect(notificationEventHref("saved_search", {}, "../x"))
      .toBe("/dashboard/opportunities?savedSearchNotice=unavailable#saved-search-results");
  });
});

/**
 * Durable notification events — adapter behaviour.
 *
 * The load-bearing claims:
 *   1. an ABSENT store (owner-gated migration unapplied) is the honest
 *      `feature_unavailable`, never an error and never a fake success;
 *   2. a retried emit is a `duplicate`, not a second row (the unique
 *      constraint carries idempotency; the adapter classifies it);
 *   3. metadata is allowlisted — free-form keys never reach the row;
 *   4. mark-all-read reports `persisted` only when the store answered.
 */

interface Recorded {
  table: string;
  kind: "insert" | "update" | "select" | "eq" | "limit";
  payload?: unknown;
  opts?: unknown;
}

function fakeDb(options: {
  errorCode?: string | null;
  rows?: Record<string, unknown>[];
  /** What the head count of unread rows answers (`count`), when given. */
  unreadTotal?: number;
  /** The dedupe key already exists: ON CONFLICT DO NOTHING returns no row. */
  duplicate?: boolean;
} = {}) {
  const ops: Recorded[] = [];
  const result =
    options.errorCode != null
      ? { data: null, error: { code: options.errorCode } }
      : { data: options.rows ?? [], error: null, count: options.unreadTotal };
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = (...args: unknown[]) => {
    ops.push({ table: "notification_events", kind: "select", payload: args[0] });
    return chain;
  };
  chain.order = self;
  chain.limit = (value: unknown) => {
    ops.push({ table: "notification_events", kind: "limit", payload: value });
    return chain;
  };
  chain.is = self;
  chain.eq = (...args: unknown[]) => {
    ops.push({ table: "notification_events", kind: "eq", payload: args });
    return chain;
  };
  // The emit is an upsert with ON CONFLICT DO NOTHING, then `.select("id")`:
  // one returned row = written, none = the event already existed.
  chain.upsert = (payload: unknown, opts?: unknown) => {
    ops.push({ table: "notification_events", kind: "insert", payload: payload, opts });
    return {
      select: () =>
        Promise.resolve(
          options.errorCode != null
            ? { data: null, error: { code: options.errorCode } }
            : { data: options.duplicate ? [] : [{ id: "33333333-3333-4333-8333-333333333333" }], error: null },
        ),
    };
  };
  chain.update = (payload: unknown) => {
    ops.push({ table: "notification_events", kind: "update", payload });
    return chain;
  };
  chain.then = (
    ok: (v: unknown) => unknown,
    err?: (e: unknown) => unknown,
  ) => Promise.resolve(result).then(ok, err);
  return { client: { from: () => chain } as never, ops };
}

const INPUT = {
  recipientProfileId: "11111111-1111-4111-8111-111111111111",
  eventType: "booking_proposed" as const,
  entityType: "booking_request" as const,
  entityId: "22222222-2222-4222-8222-222222222222",
};

describe("emitNotificationEvent", () => {
  it("writes the row with the deterministic dedupe key", async () => {
    const { client, ops } = fakeDb();
    const outcome = await emitNotificationEvent(client, INPUT);
    expect(outcome).toEqual({ kind: "written" });
    const insert = ops.find((o) => o.kind === "insert")!.payload as Record<
      string,
      unknown
    >;
    expect(insert.dedupe_key).toBe(
      notificationDedupeKey("booking_proposed", INPUT.entityId),
    );
    expect(insert.recipient_profile_id).toBe(INPUT.recipientProfileId);
  });

  it("a repeat is skipped by ON CONFLICT DO NOTHING on the dedupe key, not answered with 409", async () => {
    const { client, ops } = fakeDb({ duplicate: true });
    expect(await emitNotificationEvent(client, INPUT)).toEqual({ kind: "duplicate" });
    expect(ops.find((o) => o.kind === "insert")!.opts).toEqual({
      onConflict: "recipient_profile_id,dedupe_key",
      ignoreDuplicates: true,
    });
  });

  it("a unique violation is a DUPLICATE — the retried action re-emitted harmlessly", async () => {
    const { client } = fakeDb({ errorCode: "23505" });
    expect(await emitNotificationEvent(client, INPUT)).toEqual({
      kind: "duplicate",
    });
  });

  it("an absent table is feature_unavailable, not an error", async () => {
    const { client } = fakeDb({ errorCode: "42P01" });
    expect(await emitNotificationEvent(client, INPUT)).toEqual({
      kind: "feature_unavailable",
    });
  });

  it("metadata is ALLOWLISTED — free-form keys never reach the row", async () => {
    const { client, ops } = fakeDb();
    await emitNotificationEvent(client, {
      ...INPUT,
      metadata: {
        country: "SE",
        note: "personal free text that must not be stored",
        recipientEmail: "x@y.z",
      } as never,
    });
    const insert = ops.find((o) => o.kind === "insert")!.payload as Record<
      string,
      unknown
    >;
    expect(insert.metadata).toEqual({ country: "SE" });
  });

  it("never throws — a thrown client is an unexpected_error outcome", async () => {
    const client = {
      from: () => {
        throw new Error("boom");
      },
    } as never;
    expect(await emitNotificationEvent(client, INPUT)).toEqual({
      kind: "unexpected_error",
      code: "thrown",
    });
  });

  it("only accepts an opaque valid search UUID from saved-search metadata", async () => {
    for (const savedSearchId of [INPUT.entityId, "../x"]) {
      const { client, ops } = fakeDb();
      await emitNotificationEvent(client, {
        ...INPUT, eventType: "saved_search_match", entityType: "saved_search",
        metadata: { savedSearchId, criteria: { country: "SE" }, matchCount: "1" } as never,
      });
      const inserted = ops.find((op) => op.kind === "insert")?.payload as Record<string, unknown>;
      expect(inserted.metadata).toEqual(savedSearchId === INPUT.entityId ? { savedSearchId } : {});
    }
  });
});

describe("readMyNotificationEvents", () => {
  it("maps rows and counts the real unread set", async () => {
    const { client } = fakeDb({
      rows: [
        {
          id: "a",
          event_type: "absence_approved",
          entity_type: "worker_absence",
          entity_id: "e1",
          created_at: "2026-08-10T07:00:00Z",
          read_at: null,
          metadata: {},
        },
        {
          id: "b",
          event_type: "booking_proposed",
          entity_type: "booking_request",
          entity_id: "e2",
          created_at: "2026-08-09T07:00:00Z",
          read_at: "2026-08-09T08:00:00Z",
          metadata: { country: "SE" },
        },
      ],
    });
    const feed = await readMyNotificationEvents(client);
    if (feed.kind !== "ready") throw new Error("expected ready");
    expect(feed.events).toHaveLength(2);
    expect(feed.unreadCount).toBe(1);
    expect(feed.events[1].metadata).toEqual({ country: "SE" });
  });

  it("unread is the REAL total, not the unread rows of the loaded window (F7)", async () => {
    const { client } = fakeDb({
      rows: [
        {
          id: "a",
          event_type: "absence_approved",
          entity_type: "worker_absence",
          entity_id: "e1",
          created_at: "2026-08-10T07:00:00Z",
          read_at: null,
          metadata: {},
        },
      ],
      unreadTotal: 57,
    });
    const feed = await readMyNotificationEvents(client);
    if (feed.kind !== "ready") throw new Error("expected ready");
    // pre-fix: 1 (capped to the 20-row window)
    expect(feed.unreadCount).toBe(57);
    expect(feed.unreadCountIsWindowOnly).toBeUndefined();
  });

  it("without an exact count the window figure is flagged as a lower bound", async () => {
    const { client } = fakeDb({ rows: [] });
    const feed = await readMyNotificationEvents(client);
    if (feed.kind !== "ready") throw new Error("expected ready");
    expect(feed.unreadCountIsWindowOnly).toBe(true);
  });

  it("without the total the rows are the same and the count query is not issued", async () => {
    const rows = [
      {
        id: "a",
        event_type: "absence_approved",
        entity_type: "worker_absence",
        entity_id: "e1",
        created_at: "2026-08-10T07:00:00Z",
        read_at: null,
        metadata: {},
      },
    ];
    const withTotal = fakeDb({ rows, unreadTotal: 57 });
    const without = fakeDb({ rows, unreadTotal: 57 });
    const full = await readMyNotificationEvents(withTotal.client);
    const bell = await readMyNotificationEvents(without.client, undefined, { unreadTotal: false });
    if (full.kind !== "ready" || bell.kind !== "ready") throw new Error("expected ready");
    expect(bell.events).toEqual(full.events);
    expect(bell).toMatchObject({ unreadCount: 1, unreadCountIsWindowOnly: true });
    const reads = (ops: readonly { kind: string }[]) => ops.filter((o) => o.kind === "select").length;
    expect(reads(withTotal.ops) - reads(without.ops)).toBe(1);
  });

  it("an absent store is feature_unavailable — the bell renders exactly the pre-migration product", async () => {
    const { client } = fakeDb({ errorCode: "PGRST205" });
    expect(await readMyNotificationEvents(client)).toEqual({
      kind: "feature_unavailable",
    });
  });
});

describe("markAllNotificationEventsRead", () => {
  it("persists — and only claims persisted when the store answered", async () => {
    const { client, ops } = fakeDb();
    const outcome = await markAllNotificationEventsRead(
      client,
      "2026-08-10T07:00:00Z",
    );
    expect(outcome).toEqual({ kind: "persisted" });
    const update = ops.find((o) => o.kind === "update")!.payload as Record<
      string,
      unknown
    >;
    expect(update.read_at).toBe("2026-08-10T07:00:00Z");
  });

  it("an absent store degrades honestly — the button behaves exactly as before the migration", async () => {
    const { client } = fakeDb({ errorCode: "42P01" });
    expect(
      await markAllNotificationEventsRead(client, "2026-08-10T07:00:00Z"),
    ).toEqual({ kind: "feature_unavailable" });
  });
});

describe("markNotificationEventRead (per-row, completion v1)", () => {
  it("stamps read_at on exactly the named row (id filter present)", async () => {
    const { client, ops } = fakeDb();
    const outcome = await markNotificationEventRead(
      client,
      "33333333-3333-4333-8333-333333333333",
      "2026-08-31T07:00:00Z",
    );
    expect(outcome).toEqual({ kind: "persisted" });
    const update = ops.find((o) => o.kind === "update")!.payload as Record<
      string,
      unknown
    >;
    expect(update.read_at).toBe("2026-08-31T07:00:00Z");
    const eq = ops.find((o) => o.kind === "eq")!.payload as unknown[];
    expect(eq).toEqual(["id", "33333333-3333-4333-8333-333333333333"]);
  });

  it("an absent store degrades honestly", async () => {
    const { client } = fakeDb({ errorCode: "PGRST205" });
    expect(
      await markNotificationEventRead(client, "x", "2026-08-31T07:00:00Z"),
    ).toEqual({ kind: "feature_unavailable" });
  });
});

describe("feed limit (completion v1)", () => {
  it("defaults to the bell's 20", async () => {
    const { client, ops } = fakeDb({ rows: [] });
    await readMyNotificationEvents(client);
    expect(ops.find((o) => o.kind === "limit")!.payload).toBe(20);
  });

  it("a caller-supplied limit is used, clamped to the 200 ceiling", async () => {
    const first = fakeDb({ rows: [] });
    await readMyNotificationEvents(first.client, 100);
    expect(first.ops.find((o) => o.kind === "limit")!.payload).toBe(100);

    const second = fakeDb({ rows: [] });
    await readMyNotificationEvents(second.client, 100000);
    expect(second.ops.find((o) => o.kind === "limit")!.payload).toBe(200);
  });
});

describe("NOTIFICATION_EVENT_TYPES (runtime list)", () => {
  it("carries every code-side type exactly once (settings-surface source)", () => {
    expect(new Set(NOTIFICATION_EVENT_TYPES).size).toBe(
      NOTIFICATION_EVENT_TYPES.length,
    );
    // Spot-pin the families; exhaustiveness is compile-time-checked in the
    // module itself (EventTypesNotListed).
    expect(NOTIFICATION_EVENT_TYPES).toContain("booking_proposed");
    expect(NOTIFICATION_EVENT_TYPES).toContain("weekly_digest");
    expect(NOTIFICATION_EVENT_TYPES).toContain("demand_interest_reviewed");
    // v7 (DEM-8): the saved-search alert.
    expect(NOTIFICATION_EVENT_TYPES).toContain("saved_search_match");
    // v8 (universal invitation/referral network): the inviter learns that
    // somebody accepted.
    expect(NOTIFICATION_EVENT_TYPES).toContain("invitation_accepted");
    // v10: a new message in a thread, and a journal review decision.
    expect(NOTIFICATION_EVENT_TYPES).toContain("message_received");
    expect(NOTIFICATION_EVENT_TYPES).toContain("journal_review_decided");
    // v11: an organization's offer to link its recorded history to the recipient.
    expect(NOTIFICATION_EVENT_TYPES).toContain("history_link_offered");
    // v12: the four B2B offer events (team / candidate, received / answered).
    for (const t of ["team_offer_received", "team_offer_answered", "candidate_offer_received", "candidate_offer_answered"]) {
      expect(NOTIFICATION_EVENT_TYPES).toContain(t);
    }
    // v13: a link between a roster record and a person ended (each side told).
    expect(NOTIFICATION_EVENT_TYPES).toContain("history_link_ended");
    expect(NOTIFICATION_EVENT_TYPES).toContain("history_link_withdrawn");
    expect(NOTIFICATION_EVENT_TYPES.length).toBe(32);
  });
});
