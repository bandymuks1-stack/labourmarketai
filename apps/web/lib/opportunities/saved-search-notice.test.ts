import { beforeEach, describe, expect, it, vi } from "vitest";

import { deterministicEntityId } from "@/lib/notifications/deterministic-entity-id";
import { getMySavedSearches, readMySavedSearchNotice } from "./saved-searches";
import { savedSearchMatchEntityId } from "./saved-search-alert-id";

const db = vi.hoisted(() => ({
  worker: vi.fn(), from: vi.fn(), event: vi.fn(), candidates: vi.fn(), search: vi.fn(), history: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: userId } } }) }, from: db.from,
}) }));
vi.mock("@/lib/data/worker-core", () => ({ readWorkerCoreRow: db.worker }));
vi.mock("@/lib/notifications/event-emitters", () => ({ emitSavedSearchMatchNotification: vi.fn() }));

const userId = "826f5a21-819f-46bb-bbda-386a0bb80e85";
const workerId = "7d04cf57-cd2f-4da3-919c-da00aac7b700";
const searchId = "3e640d83-fed5-4ac2-a239-e5ef76d0c693";
const differentSearch = "a7f92d2d-16f0-4de0-83ac-d0d2559ce07a";
const search = { id: searchId, label: "Private saved question", criteria: { country: "SE" }, notify: true, last_seen_at: null };
const error = { data: null, error: { code: "57014" } };

beforeEach(() => {
  vi.resetAllMocks();
  db.worker.mockResolvedValue({ ok: true, value: { id: workerId } });
  db.event.mockResolvedValue({ data: { created_at: "2027-01-04T00:00:01.000Z" }, error: null });
  db.candidates.mockResolvedValue({ data: [{ id: differentSearch }, { id: searchId }], error: null });
  db.search.mockResolvedValue({ data: search, error: null });
  db.from.mockImplementation((table: string) => ({
    select(columns: string) {
      const filters: [string, string][] = [];
      const query = {
        eq(field: string, value: string) {
          filters.push([field, value]);
          return query;
        },
        order() { return query; },
        limit(limit: number) {
          return table === "notification_events" ? db.history(columns, filters, limit) : db.candidates(columns, filters, limit);
        },
        maybeSingle() {
          if (table === "workers") return Promise.resolve({ data: { id: workerId }, error: null });
          return table === "notification_events" ? db.event(columns, filters) : db.search(columns, filters);
        },
      };
      return query;
    },
  }));
});

describe("saved search notifications on the person's rules list", () => {
  it("reads one bounded recipient-only window and associates current and historical events with owned rules", async () => {
    db.candidates.mockResolvedValue({ data: [search], error: null });
    const recorded = "2027-01-11T09:00:00Z";
    const monday = "2027-01-04T00:00:01.000Z";
    db.history.mockResolvedValue({ error: null, data: [
      { entity_id: savedSearchMatchEntityId(searchId, "2027-01-11"), created_at: recorded, search_id: searchId.toUpperCase() },
      { entity_id: savedSearchMatchEntityId(searchId, "2027-01-03"), created_at: monday, search_id: null },
      { entity_id: differentSearch, created_at: monday, search_id: differentSearch },
      { entity_id: savedSearchMatchEntityId(differentSearch, "2027-01-03"), created_at: monday, search_id: null },
    ] });
    const result = await getMySavedSearches({ withMatchHistory: true });
    expect(result.matchDates).toEqual(new Map([[searchId, [recorded, monday]]]));
    expect(db.candidates).toHaveBeenCalledWith(expect.any(String), [["worker_id", workerId]], 50);
    expect(db.history).toHaveBeenCalledExactlyOnceWith("entity_id,created_at,search_id:metadata->>savedSearchId", [
      ["recipient_profile_id", userId], ["event_type", "saved_search_match"], ["entity_type", "saved_search"],
    ], 50);
  });

  it("keeps the rules page usable when the saved search list fails or is malformed", async () => {
    db.candidates.mockRejectedValueOnce(new Error("interrupted")).mockResolvedValueOnce({ data: null, error: null });
    for (const withMatchHistory of [true, false]) {
      await expect(getMySavedSearches({ withMatchHistory })).resolves.toEqual({ searches: [], available: false, readFailed: true });
    }
    expect(db.history).not.toHaveBeenCalled();
  });

  it("keeps an unreadable history distinct from an empty one and skips it outside the rules list", async () => {
    db.candidates.mockResolvedValue({ data: [search], error: null });
    expect((await getMySavedSearches()).matchDates).toBeUndefined();
    db.candidates.mockResolvedValueOnce({ data: [], error: null });
    expect((await getMySavedSearches({ withMatchHistory: true })).matchDates).toEqual(new Map());
    expect(db.history).not.toHaveBeenCalled();
    db.history.mockResolvedValue(error);
    const failed = await getMySavedSearches({ withMatchHistory: true });
    expect(failed.searches.map(s => s.id)).toEqual([searchId]);
    expect(failed.matchDates).toBeNull();
  });
});

describe("saved search notice recovery", () => {
  it("reads one saved search under the viewer's worker ID without scanning the store", async () => {
    await expect(readMySavedSearchNotice({ userId, searchId: searchId.toUpperCase() })).resolves.toMatchObject({
      kind: "ready", search: { id: searchId, label: search.label, criteria: { country: "SE" } },
    });
    expect(db.worker).toHaveBeenCalledWith({ supabase: expect.anything(), userId });
    expect(db.search).toHaveBeenCalledWith("id, label, criteria, notify, last_seen_at", [
      ["worker_id", workerId], ["id", searchId],
    ]);
    expect(db.event).not.toHaveBeenCalled();
    expect(db.candidates).not.toHaveBeenCalled();
  });

  it("uses the stored receipt's week and the same legacy hash across the ISO-year boundary", async () => {
    const noticeId = deterministicEntityId(`saved_search:${searchId}:2026-W53`);
    expect(savedSearchMatchEntityId(searchId, "2027-01-03")).toBe(noticeId);
    await expect(readMySavedSearchNotice({ userId, noticeId })).resolves.toMatchObject({ kind: "ready", search: { id: searchId } });
    expect(db.event).toHaveBeenCalledWith("created_at", [
      ["recipient_profile_id", userId], ["event_type", "saved_search_match"],
      ["entity_type", "saved_search"], ["entity_id", noticeId],
    ]);
    expect(db.candidates).toHaveBeenCalledWith("id", [["worker_id", workerId]], 51);
    expect(db.search).toHaveBeenCalledWith(expect.any(String), [["worker_id", workerId], ["id", searchId]]);
  });

  it("does not use a URL hash as a search ID or recover a notice belonging to someone else", async () => {
    db.event.mockResolvedValue({ data: null, error: null });
    await expect(readMySavedSearchNotice({ userId, noticeId: searchId })).resolves.toEqual({ kind: "missing" });
    expect(db.candidates).not.toHaveBeenCalled();
    expect(db.search).not.toHaveBeenCalled();
  });

  it("keeps a deleted search distinct from an unreadable one and never substitutes another", async () => {
    const noticeId = savedSearchMatchEntityId(searchId, "2027-01-04");
    db.candidates.mockResolvedValue({ data: [{ id: differentSearch }], error: null });
    await expect(readMySavedSearchNotice({ userId, noticeId })).resolves.toEqual({ kind: "missing" });
    expect(db.search).not.toHaveBeenCalled();
    db.candidates.mockResolvedValue(error);
    await expect(readMySavedSearchNotice({ userId, noticeId })).resolves.toEqual({ kind: "unavailable" });
    expect(db.search).not.toHaveBeenCalled();
  });

  it("tells an absent exact search apart from a failed read or invalid saved filters", async () => {
    db.search
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce(error)
      .mockResolvedValueOnce({ data: { ...search, criteria: {} }, error: null });
    await expect(readMySavedSearchNotice({ userId, searchId })).resolves.toEqual({ kind: "missing" });
    await expect(readMySavedSearchNotice({ userId, searchId })).resolves.toEqual({ kind: "unavailable" });
    await expect(readMySavedSearchNotice({ userId, searchId })).resolves.toEqual({ kind: "unavailable" });
  });

  it("does not query the store for malformed, ambiguous, or unreadable identities", async () => {
    await expect(readMySavedSearchNotice({ userId, searchId: [searchId] })).resolves.toEqual({ kind: "missing" });
    await expect(readMySavedSearchNotice({ userId, searchId, noticeId: searchId })).resolves.toEqual({ kind: "missing" });
    db.worker.mockResolvedValue({ ok: false });
    await expect(readMySavedSearchNotice({ userId, searchId })).resolves.toEqual({ kind: "unavailable" });
    expect(db.from).not.toHaveBeenCalled();
  });
});
