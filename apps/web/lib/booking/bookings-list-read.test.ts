import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));
vi.mock("@/lib/notifications/event-emitters", () => ({
  emitBookingNotification: vi.fn(),
  emitEngagementCreatedNotification: vi.fn(),
}));
vi.mock("@/lib/billing/effective-entitlements", () => ({ hasFeature: vi.fn(async () => true) }));
vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyContext: vi.fn(async () => ({ kind: "ok" })),
}));
vi.mock("@/lib/company/stale-workspace", () => ({ refuseStaleWorkspace: vi.fn(async () => undefined) }));
vi.mock("@/lib/data/worker-core", () => ({ readWorkerCoreRow: vi.fn() }));

import { createClient } from "@/lib/supabase/server";
import { legacyBookingPairFingerprint } from "./read-booking-register";
import { readWorkerCoreRow } from "@/lib/data/worker-core";
import {
  getBookingRequestsSeenAt,
  getBookingResponsesNewCount,
  getPendingIncomingBookingCount,
  listMyBookings,
  listMyPendingIncomingBookings,
  markBookingRequestsSeen,
} from "@/lib/booking/booking-actions";

/**
 * UNKNOWN is not ZERO (row 5.13 follow-up, 2026-10-25). The bookings read
 * used to turn ANY failed read into an empty "ok" list, so the worker saw
 * "no proposals yet" while a proposal sat unreadable — a delivery failure
 * disguised as an empty inbox. A failed read is now its own kind, and the
 * bookings page renders it as a named, retryable state.
 */

type ReadAnswer = { data: unknown[] | null; error: { code?: string; message?: string } | null };

/** A Supabase client whose booking reads answer from `answers`, in order. */
function clientAnswering(...answers: ReadAnswer[]) {
  const queue = [...answers];
  const filter = vi.fn();
  const watermarkRead = vi.fn(async (): Promise<{
    data: { seen_at: string } | null;
    error: { code: string } | null;
  }> => ({ data: null, error: null }));
  // Any other table (the proposer/terms side reads) answers empty.
  const quiet = (): Record<string, unknown> => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "in", "eq"]) q[m] = () => q;
    q.order = async () => ({ data: [], error: null });
    return q;
  };
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "u-worker" } } })) },
    from: vi.fn((table: string) => {
      if (table === "booking_requests_seen") {
        return { select: () => ({ eq: () => ({ maybeSingle: watermarkRead }) }) };
      }
      if (table !== "booking_requests" && table !== "booking_register_v1") return quiet();
      const q = {
        eq: (field: string, value: string) => {
          filter(field, value);
          return q;
        },
        neq: (field: string, value: string) => {
          filter(field, value, "neq");
          return q;
        },
        or: (conditions: string) => {
          filter("or", conditions);
          return q;
        },
        // Model a caller whose policies allow colleagues' rows. Deliberately
        // return them even when asked for one worker to verify both boundaries.
        order: async () => queue.shift() ?? { data: [], error: null },
      };
      return { select: () => q };
    }),
    rpc: vi.fn(async () => ({ data: [], error: null })),
  };
  return Object.assign(client, { filter, watermarkRead });
}

describe("listMyBookings: a failed read is read-failed, never an empty list", () => {
  beforeEach(() => {
    vi.mocked(createClient).mockReset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("a statement timeout is read-failed", async () => {
    vi.mocked(createClient).mockResolvedValue(
      clientAnswering({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }) as never,
    );
    await expect(listMyBookings()).resolves.toEqual({ kind: "read-failed" });
  });

  it("a missing grant (42501) is read-failed, not 'no proposals'", async () => {
    vi.mocked(createClient).mockResolvedValue(
      clientAnswering({ data: null, error: { code: "42501", message: "permission denied" } }) as never,
    );
    await expect(listMyBookings()).resolves.toEqual({ kind: "read-failed" });
  });

  it("the base-list retry failing after the deadline-column downgrade is read-failed", async () => {
    vi.mocked(createClient).mockResolvedValue(
      clientAnswering(
        { data: null, error: { code: "42703", message: "column does not exist" } },
        { data: null, error: { code: "PGRST000", message: "connection error" } },
      ) as never,
    );
    await expect(listMyBookings()).resolves.toEqual({ kind: "read-failed" });
  });

  it("an absent table stays the honest needs-migration state", async () => {
    vi.mocked(createClient).mockResolvedValue(
      clientAnswering({ data: null, error: { code: "42P01" } }, { data: null, error: { code: "42P01" } }) as never,
    );
    await expect(listMyBookings()).resolves.toEqual({ kind: "needs-migration" });
  });

  it("a successful empty read is a real zero (ok, no rows)", async () => {
    vi.mocked(createClient).mockResolvedValue(clientAnswering({ data: [], error: null }) as never);
    await expect(listMyBookings()).resolves.toEqual({ kind: "ok", incoming: [], outgoing: [] });
  });

  it("a successful read still splits incoming from outgoing", async () => {
    const row = {
      id: "b-1",
      owner_id: "u-company",
      request_id: "r-1",
      worker_id: "w-1",
      status: "proposed",
      start_date: "2026-11-21",
      created_at: "2026-10-24T08:10:54Z",
    };
    vi.mocked(createClient).mockResolvedValue(clientAnswering({ data: [row], error: null }) as never);
    vi.mocked(readWorkerCoreRow).mockResolvedValueOnce({ ok: true, value: { id: "w-1" } } as never);
    const res = await listMyBookings();
    expect(res.kind).toBe("ok");
    if (res.kind === "ok") {
      expect(res.incoming.map((r) => r.id)).toEqual(["b-1"]);
      expect(res.outgoing).toEqual([]);
    }
  });

  it("a colleague's accepted booking stays on the employer's side, never on the reader's own calendar", async () => {
    const row = { id: "b-2", owner_id: "u-company", request_id: "r-1", worker_id: "w-other", status: "accepted" };
    for (const own of [null, { id: "w-1" }]) {
      vi.mocked(createClient).mockResolvedValue(clientAnswering({ data: [row], error: null }) as never);
      vi.mocked(readWorkerCoreRow).mockResolvedValueOnce({ ok: true, value: own } as never);
      const res = await listMyBookings();
      expect(res).toMatchObject({ kind: "ok", incoming: [], outgoing: [{ id: "b-2", isOwner: false }] });
    }
  });

  it("whose booking it is stays unknown when the reader's own worker cannot be read", async () => {
    const row = { id: "b-3", owner_id: "u-company", worker_id: "w-other", status: "accepted" };
    vi.mocked(createClient).mockResolvedValue(clientAnswering({ data: [row], error: null }) as never);
    vi.mocked(readWorkerCoreRow).mockResolvedValueOnce({ ok: false } as never);
    await expect(listMyBookings()).resolves.toEqual({ kind: "read-failed" });
  });
});

describe("booking confirmation with a missing fingerprint RPC", () => {
  const empty = async () => ({ data: [], error: null });

  it.each([
    null,
    { code: "PGRST204", message: "agency_origin missing from schema cache" },
    { code: "42501", message: "permission denied" },
    { code: "42703", message: "column another_field does not exist" },
  ])("refuses an ambiguous empty pair", async (error) => {
    await expect(legacyBookingPairFingerprint(empty, async () => ({ error }))).resolves.toBeNull();
  });

  it("accepts PostgreSQL's missing origin column as a legacy-schema witness", async () => {
    await expect(legacyBookingPairFingerprint(empty, async () => ({
      error: { code: "42703", message: "column booking_requests.agency_origin does not exist" },
    }))).resolves.toBe("booking-pair:none");
  });
});

describe("booking notice records", () => {
  beforeEach(() => {
    vi.mocked(createClient).mockReset();
    vi.mocked(readWorkerCoreRow).mockReset();
  });

  it("shares the signed-in worker's pending proposals between the list and count", async () => {
    const row = { owner_id: "u-company", worker_id: "w-1", status: "proposed" };
    const rows = [
      { ...row, id: "mine" },
      { ...row, id: "colleague", worker_id: "w-managed" },
      { ...row, id: "decided", status: "accepted" },
      { ...row, id: "self-proposed", owner_id: "u-worker" },
    ];
    const success = { data: rows, error: null };
    const client = clientAnswering(
      success,
      { data: null, error: { code: "42703" } },
      success,
      success,
    );
    vi.mocked(createClient).mockResolvedValue(client as never);
    vi.mocked(readWorkerCoreRow).mockResolvedValue({ ok: true, value: { id: "w-1" } as never });

    await expect(listMyBookings()).resolves.toMatchObject({
      kind: "ok",
      incoming: [{ id: "mine" }, { id: "decided" }],
      outgoing: [{ id: "colleague" }, { id: "self-proposed" }],
    });
    expect(client.filter).not.toHaveBeenCalled();
    await expect(listMyPendingIncomingBookings()).resolves.toMatchObject({
      kind: "ok", incoming: [{ id: "mine" }], outgoing: [],
    });
    expect(readWorkerCoreRow).toHaveBeenCalledWith({ supabase: client, userId: "u-worker" });
    expect(client.filter.mock.calls).toEqual([
      ["worker_id", "w-1"], ["status", "proposed"], ["owner_id", "u-worker", "neq"],
      ["worker_id", "w-1"], ["status", "proposed"], ["owner_id", "u-worker", "neq"],
    ]);
    await expect(getPendingIncomingBookingCount()).resolves.toBe(1);
  });

  it("keeps a failed worker identity read distinct from a genuine empty result", async () => {
    const client = clientAnswering();
    vi.mocked(createClient).mockResolvedValue(client as never);
    vi.mocked(readWorkerCoreRow).mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, value: { id: "" } as never })
      .mockResolvedValueOnce({ ok: true, value: null });
    await expect(listMyPendingIncomingBookings()).resolves.toEqual({ kind: "read-failed" });
    await expect(listMyPendingIncomingBookings()).resolves.toEqual({ kind: "read-failed" });
    await expect(listMyPendingIncomingBookings()).resolves.toEqual({ kind: "ok", incoming: [], outgoing: [] });
    expect(client.from).not.toHaveBeenCalled();
  });

  it.each([
    ["u-company", "my-worker", "accepted", "incoming"],
    ["u-worker", "other-worker", "declined", "outgoing"],
  ])("opens one booking for its %s / %s party even after a decision", async (owner, worker, status, direction) => {
    const id = "32000000-0000-4000-8000-000000000001";
    const row = { id, owner_id: owner, worker_id: worker, status };
    const client = clientAnswering({ data: [row, { ...row, id, owner_id: "else", worker_id: "colleague" }, { ...row, id: "other-booking" }], error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);
    vi.mocked(readWorkerCoreRow).mockResolvedValue({ ok: true, value: { id: "my-worker" } as never });
    const result = await listMyBookings(id);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("booking read failed");
    expect([...result.incoming, ...result.outgoing].map((r) => r.id)).toEqual([id]);
    expect(direction === "incoming" ? result.incoming : result.outgoing).toHaveLength(1);
    expect(client.filter).toHaveBeenCalledWith("id", id);
    expect(client.filter).toHaveBeenCalledWith("or", "owner_id.eq.u-worker,worker_id.eq.my-worker");
  });

  it("opens a masked agency proposal for its proposer by booking id", async () => {
    const id = "32000000-0000-4000-8000-000000000001";
    const client = clientAnswering({ data: [{ id, owner_id: "u-worker", worker_id: null, status: "proposed" }], error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);
    vi.mocked(readWorkerCoreRow).mockResolvedValue({ ok: true, value: null });
    const result = await listMyBookings(id);
    expect(client.from).toHaveBeenCalledWith("booking_register_v1");
    expect(result).toMatchObject({ kind: "ok", incoming: [], outgoing: [{ id, workerId: null, status: "proposed" }] });
  });

  it.each(["42P01", "PGRST205"])("uses the legacy register only when the view is missing (%s)", async (code) => {
    const client = clientAnswering({ data: null, error: { code } }, {
      data: [{ id: "direct", owner_id: "u-worker", worker_id: "w-direct", status: "proposed" }], error: null,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    expect(await listMyBookings()).toMatchObject({ kind: "ok", outgoing: [{ id: "direct", workerId: "w-direct" }] });
    expect(client.from.mock.calls.slice(0, 2)).toEqual([["booking_register_v1"], ["booking_requests"]]);
  });

  it("counts only newer owner replies when the watermark is readable", async () => {
    const seenAt = "2026-11-21T10:00:00Z";
    const row = { owner_id: "u-worker", status: "accepted", updated_at: "2026-11-22T10:00:00Z" };
    const client = clientAnswering({ data: [
      { ...row, id: "accepted" },
      { ...row, id: "declined", status: "declined" },
      { ...row, id: "proposal", status: "proposed" },
      { ...row, id: "older", updated_at: seenAt },
      { ...row, id: "other-owner", owner_id: "u-company" },
    ], error: null });
    client.watermarkRead.mockResolvedValue({ data: { seen_at: seenAt }, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);
    await expect(getBookingRequestsSeenAt()).resolves.toEqual({ kind: "seen", seenAt });
    await expect(getBookingResponsesNewCount()).resolves.toBe(2);
    // The badge reads only the caller's own proposals (phone LCP 2026-12-02),
    // never every booking the caller may see.
    expect(client.filter).toHaveBeenCalledWith("owner_id", "u-worker");
  });

  it("keeps the fallback and receipt for a real first open, but skips both on read failure", async () => {
    const reply = {
      data: [{ id: "answered", owner_id: "u-worker", status: "accepted", updated_at: new Date().toISOString() }],
      error: null,
    };
    const client = clientAnswering(reply, reply);
    vi.mocked(createClient).mockResolvedValue(client as never);
    await expect(getBookingRequestsSeenAt()).resolves.toEqual({ kind: "first-open" });
    await expect(getBookingResponsesNewCount({ fallbackDays: 14 })).resolves.toBe(1);
    await markBookingRequestsSeen();
    expect(client.rpc).toHaveBeenCalledOnce();
    expect(client.rpc).toHaveBeenCalledWith("mark_booking_requests_seen");
    client.rpc.mockClear();

    client.watermarkRead.mockResolvedValue({ data: null, error: { code: "42501" } });
    await expect(getBookingRequestsSeenAt()).resolves.toEqual({ kind: "unavailable" });
    await expect(getBookingResponsesNewCount({ fallbackDays: 14 })).resolves.toBe(0);
    await markBookingRequestsSeen();
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("treats a malformed stored watermark as unavailable", async () => {
    const client = clientAnswering();
    client.watermarkRead.mockResolvedValue({ data: { seen_at: "invalid" }, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);
    await expect(getBookingRequestsSeenAt()).resolves.toEqual({ kind: "unavailable" });
  });
});

describe("the bookings page renders read-failed as a named, retryable state", () => {
  const page = readFileSync(
    join(__dirname, "..", "..", "app", "[locale]", "dashboard", "bookings", "page.tsx"),
    "utf8",
  );

  it("has its own branch BEFORE the list (so it never falls through to the empty sections)", () => {
    const failed = page.indexOf('result.kind === "read-failed"');
    const incomingEmpty = page.indexOf('t("incoming.empty")');
    expect(failed).toBeGreaterThan(-1);
    expect(incomingEmpty).toBeGreaterThan(-1);
    expect(failed).toBeLessThan(incomingEmpty);
  });

  it("opens focused booking notices without acknowledging the full register", () => {
    expect(page).toMatch(/incomingOnly \? listMyPendingIncomingBookings\(\) : listMyBookings\(bookingId\)/);
    expect(page).toMatch(/single \|\| incomingOnly \? null : getBookingRequestsSeenAt\(\)/);
    expect(page).toMatch(/!focused && result\.kind === "ok" && watermark && watermark\.kind !== "unavailable" && <MarkBookingsSeen \/>/);
    expect(page).toMatch(/responsesOnly && watermark\?\.kind === "unavailable"/);
    expect(page).toMatch(/responsesOnly \? watermark\?\.kind === "seen"/);
    expect(page).toMatch(/href="\/dashboard\/bookings#booking-outgoing"/);
  });

  it("names the failure and offers the existing read-again control", () => {
    expect(page).toMatch(/data-testid="bookings-read-failed"/);
    expect(page).toMatch(/t\("readFailed"\)/);
    expect(page).toMatch(/<HomeRetry[\s\S]{0,200}testid="bookings-read-failed-retry"/);
  });

  it("the copy exists, non-empty, in every catalog (6 active written, inactive keep parity)", () => {
    for (const loc of ["lt", "en", "ru", "nl", "de", "pl", "da", "et", "lv", "no", "sv"]) {
      const m = JSON.parse(readFileSync(join(__dirname, "..", "..", "messages", `${loc}.json`), "utf8")) as {
        bookings: { readFailed?: string };
      };
      expect(m.bookings.readFailed?.trim().length, loc).toBeGreaterThan(0);
      if (["lt", "ru", "nl", "de", "pl"].includes(loc)) expect(m.bookings.readFailed).not.toMatch(/^\[EN\]/);
    }
  });
});

describe("the organization calendar", () => {
  it("reads a booking's organization from the register, so a masked proposal stays on it", () => {
    const planning = readFileSync(join(__dirname, "../planning/planning.ts"), "utf8");
    const reader = planning.slice(planning.indexOf("async function readBookingOrganizations"), planning.indexOf("async function readProjectOrganizations"));
    expect(reader).toContain("readBookingRegister<");
    expect(reader).not.toContain('from("booking_requests")');
    const sql = readFileSync(
      join(__dirname, "../../../../supabase/migrations/20261210121000_agency_partnerships_commissions_v1.sql"),
      "utf8",
    );
    expect(sql).toMatch(/create view public\.booking_register_v1[\s\S]*?b\.organization_id[\s\S]*?c\.organization_id/);
  });
});
