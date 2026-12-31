import { beforeEach, describe, expect, it, vi } from "vitest";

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

import { createClient } from "@/lib/supabase/server";
import { mapKind } from "@/lib/conversation/executor-contract";
import { proposeBookingAction, respondBookingAction } from "./booking-actions";

/** A register that is not there yet answers a GET with its code; a HEAD answer carries none. */
function client(
  register: "present" | "absent",
  rpc: ReturnType<typeof vi.fn>,
  pair: { status: string }[] = [],
  counts: { open: number | null; day: number | "denied" } = { open: 0, day: 0 },
) {
  const from = vi.fn((table: string) => {
    let head = false;
    let daily = false;
    const q: Record<string, unknown> = {};
    q.select = (_c: string, o?: { head?: boolean }) => {
      head = !!o?.head;
      return q;
    };
    for (const m of ["eq", "gt", "gte", "in", "neq", "order", "limit"]) q[m] = () => q;
    q.gt = () => { daily = true; return q; };
    q.maybeSingle = async () => ({ data: null, error: null });
    q.then = (done: (v: unknown) => unknown) =>
      Promise.resolve(
        table === "booking_register_v1" && register === "absent"
          ? { data: null, count: null, error: head ? { message: "" } : { code: "PGRST205", message: "not found" } }
          : daily && counts.day === "denied"
            ? { data: null, count: null, error: { code: "42501" } }
            : { data: table === "booking_requests" ? pair : [], count: daily ? counts.day : counts.open, error: null },
      ).then(done);
    return q;
  });
  return { auth: { getUser: async () => ({ data: { user: { id: "u-1" } } }) }, from, rpc };
}

describe("proposing again on an agency booking whose worker is withheld", () => {
  beforeEach(() => vi.mocked(createClient).mockReset());

  it.each([
    { open: null, day: 0, kind: "counts-unavailable" },
    { open: 0, day: "denied" as const, kind: "counts-unavailable" },
    { open: 10, day: 0, kind: "rate-limited" },
    { open: 0, day: 30, kind: "rate-limited" },
  ])("both proposal paths stop before writing at $open open and $day today: $kind", async ({ open, day, kind }) => {
    const rpc = vi.fn();
    const db = client("present", rpc, [], { open, day });
    vi.mocked(createClient).mockResolvedValue(db as never);
    for (const target of [{ workerId: "w-1" }, { workerId: null, agencyBookingId: "b-1" }]) {
      await expect(proposeBookingAction({ locale: "lt", requestId: "r-1", ...target }))
        .resolves.toEqual({ kind });
    }
    expect(db.from.mock.calls.map(([source]) => source)).toEqual(Array(4).fill("booking_register_v1"));
    expect(rpc).not.toHaveBeenCalled();
  });

  it("goes by the booking and names no worker", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    vi.mocked(createClient).mockResolvedValue(client("present", rpc) as never);
    const res = await proposeBookingAction({
      locale: "lt", requestId: "r-1", workerId: null, agencyBookingId: "b-1", startDate: "2027-02-01", role: "mason",
    });
    expect(res).toEqual({ kind: "ok", status: "proposed" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("repropose_agency_booking_v1", {
      p_booking_id: "b-1", p_start_date: "2027-02-01", p_expected_end_date: "", p_location_country: "",
      p_role_text: "mason", p_note: "",
    });
  });

  it("without a worker or a booking nothing is proposed", async () => {
    const rpc = vi.fn();
    vi.mocked(createClient).mockResolvedValue(client("present", rpc) as never);
    await expect(proposeBookingAction({ locale: "lt", requestId: "r-1", workerId: null, role: "mason" }))
      .resolves.toEqual({ kind: "refused", reason: "worker-not-reachable" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a direct proposal still works while the booking register is not applied yet", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    vi.mocked(createClient).mockResolvedValue(client("absent", rpc) as never);
    const res = await proposeBookingAction({ locale: "lt", requestId: "r-1", workerId: "w-1", role: "mason" });
    expect(res).toEqual({ kind: "ok", status: "proposed" });
    expect(rpc).toHaveBeenCalledWith("propose_booking_request_v3", expect.objectContaining({ p_worker_id: "w-1" }));
  });

  it.each([
    [[{ status: "withdrawn" }, { status: "accepted" }], { kind: "already-accepted" }],
    [[{ status: "declined" }], { kind: "refused", reason: "already-answered" }],
  ])("two visible rows of one pair are both read: %j", async (pair, expected) => {
    const rpc = vi.fn();
    vi.mocked(createClient).mockResolvedValue(client("present", rpc, pair) as never);
    await expect(proposeBookingAction({ locale: "lt", requestId: "r-1", workerId: "w-1", role: "mason" }))
      .resolves.toEqual(expected);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("a second proposal for a need the worker already agreed to", () => {
  it("is refused with its own answer, not a generic error", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "P0001", message: "Booking already accepted" } }));
    vi.mocked(createClient).mockResolvedValue(client("present", rpc as never) as never);
    const res = await respondBookingAction({ locale: "lt", bookingId: "b-2", decision: "accepted" });
    expect(res).toEqual({ kind: "already-accepted" });
    expect(mapKind(res.kind)).toBe("already_accepted");
  });
});
