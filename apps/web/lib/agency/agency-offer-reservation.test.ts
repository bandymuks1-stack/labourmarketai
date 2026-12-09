import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
// OI-191: the agency-tools plan gate (its own tests: lib/billing/agency-tools-*.test.ts).
const agencyGate = vi.hoisted(() => ({
  gateAgencyTools: vi.fn(async () => ({ allowed: true, enforced: false, organizationId: null }) as unknown),
}));
vi.mock("@/lib/billing/agency-tools-gate", () => agencyGate);
vi.mock("@/lib/invitations/actions", () => ({
  createShareableInvitationAction: vi.fn(),
  resendInvitationAction: vi.fn(),
}));
vi.mock("@/lib/agency/board-abuse-guard", () => ({
  agencyBoardBurstLimited: vi.fn(async () => false),
}));
vi.mock("@/lib/notifications/event-emitters", () => ({
  emitOfferReceivedNotification: vi.fn(),
  emitOfferAnsweredNotification: vi.fn(),
}));
vi.mock("@/lib/planning/worker-reservation", () => ({
  checkWorkerReservation: vi.fn(),
}));

import { createClient } from "@/lib/supabase/server";
import { checkWorkerReservation } from "@/lib/planning/worker-reservation";
import { emitOfferReceivedNotification } from "@/lib/notifications/event-emitters";
import { submitOfferAction } from "@/lib/agency/bridge-actions";
import type { ReservationVerdict } from "@/lib/workforce/commitment-reservation";

/**
 * CAL-7 at the agency's commitment moment. The agency offers a roster worker
 * for a client's need; AFTER the offer is recorded, the action asks the one
 * reservation composition whether that worker is already held on the need's
 * days. It warns and never refuses (SEP-2): the offer is the same `ok`
 * whatever the calendar says, and a failing check removes only the warning.
 */
const SHARE = "11111111-1111-4111-8111-111111111111";
const WORKER = "22222222-2222-4222-8222-222222222222";
const OFFER = "33333333-3333-4333-8333-333333333333";
const REQUEST = "44444444-4444-4444-8444-444444444444";

const asMock = <T,>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>;

function fd(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

/** A chainable stand-in for `.from(table).select(...).eq(...)...`. */
function chain(result: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "gte", "in"]) c[m] = () => c;
  c.maybeSingle = async () => result;
  c.then = (resolve: (v: unknown) => unknown) => resolve({ count: 0, error: null });
  return c;
}

const COLLIDES: ReservationVerdict = {
  state: "collides",
  collisions: [
    {
      source: "project",
      sourceId: "p1",
      label: "Hall B",
      startDate: "2026-12-07",
      endDate: "2026-12-20",
      overlapStart: "2026-12-07",
      overlapEnd: "2026-12-11",
    },
  ],
  gaps: [],
};

let needPayload: unknown;
const rpc = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  needPayload = {
    structured_v2: {
      opportunity_type: "project_work",
      target_supply: "team",
      contract_country: "DE",
      time: { start_earliest: "2026-12-01", end_date: "2026-12-11", hours_per_week: 40, shifts: ["day"] },
      meta: { contract_version: 2 },
    },
  };
  rpc.mockResolvedValue({ data: OFFER, error: null });
  const from = (table: string) => {
    if (table === "agency_client_request_shares") return chain({ data: { connection_id: "c1" } });
    if (table === "agency_client_connections") return chain({ data: { agency_company_id: "a1" } });
    if (table === "agency_candidate_offers") return chain({ data: { request_id: REQUEST } });
    if (table === "customer_requests") return chain({ data: { profile_id: "owner", payload: needPayload } });
    return chain({ data: null });
  };
  asMock(createClient).mockResolvedValue({
    rpc,
    from,
    auth: { getUser: async () => ({ data: { user: { id: "agency-user" } } }) },
  });
});

describe("agency offer → reservation warning (CAL-7)", () => {
  it("checks the offered worker against the need's own dates, after the offer", async () => {
    asMock(checkWorkerReservation).mockResolvedValue(COLLIDES);
    const state = await submitOfferAction({ status: "idle" }, fd({ shareId: SHARE, workerId: WORKER, note: "" }));
    expect(rpc).toHaveBeenCalledWith("submit_agency_candidate_offer_v1", expect.anything());
    expect(checkWorkerReservation).toHaveBeenCalledWith({
      workerId: WORKER,
      window: { startDate: "2026-12-01", endDate: "2026-12-11" },
    });
    expect(state).toEqual({
      status: "ok",
      reservation: {
        shareId: SHARE,
        verdict: {
          state: "collides",
          // Decision 0033: kind and days only — no other party's title, no row id.
          collisions: [
            {
              source: "project",
              sourceId: "held-0",
              label: null,
              startDate: "2026-12-07",
              endDate: "2026-12-20",
              overlapStart: "2026-12-07",
              overlapEnd: "2026-12-11",
            },
          ],
          gaps: [],
        },
      },
    });
    expect(JSON.stringify(state)).not.toContain("Hall B");
    expect(JSON.stringify(state)).not.toContain('"p1"');
  });

  it("an undated commitment gap loses its title and id too", async () => {
    asMock(checkWorkerReservation).mockResolvedValue({
      state: "unknown",
      collisions: [],
      gaps: [{ reason: "undated_commitment", source: "trip", sourceId: "trip-9", label: "Oslo" }],
    } satisfies ReservationVerdict);
    const state = await submitOfferAction({ status: "idle" }, fd({ shareId: SHARE, workerId: WORKER, note: "" }));
    expect(JSON.stringify(state)).not.toContain("Oslo");
    expect(JSON.stringify(state)).not.toContain("trip-9");
  });

  it("the client's notification is not held back by the calendar check", async () => {
    let release: (v: ReservationVerdict) => void = () => {};
    asMock(checkWorkerReservation).mockReturnValue(
      new Promise<ReservationVerdict>((r) => {
        release = r;
      }),
    );
    const pending = submitOfferAction({ status: "idle" }, fd({ shareId: SHARE, workerId: WORKER, note: "" }));
    await vi.waitFor(() => expect(emitOfferReceivedNotification).toHaveBeenCalledTimes(1));
    release(COLLIDES);
    const state = await pending;
    expect(state.status).toBe("ok");
  });

  it("a need without dates is checked with an undated window (the model names it)", async () => {
    needPayload = {};
    const unknown: ReservationVerdict = { state: "unknown", collisions: [], gaps: [{ reason: "undated_window" }] };
    asMock(checkWorkerReservation).mockResolvedValue(unknown);
    const state = await submitOfferAction({ status: "idle" }, fd({ shareId: SHARE, workerId: WORKER, note: "" }));
    expect(checkWorkerReservation).toHaveBeenCalledWith({
      workerId: WORKER,
      window: { startDate: null, endDate: null },
    });
    expect(state).toEqual({ status: "ok", reservation: { shareId: SHARE, verdict: unknown } });
  });

  it("SEP-2: a failing check never fails the recorded offer", async () => {
    asMock(checkWorkerReservation).mockRejectedValue(new Error("read failed"));
    const state = await submitOfferAction({ status: "idle" }, fd({ shareId: SHARE, workerId: WORKER, note: "" }));
    expect(state).toEqual({ status: "ok" });
  });

  it("a refused offer is never checked", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "worker_not_on_roster" } });
    const state = await submitOfferAction({ status: "idle" }, fd({ shareId: SHARE, workerId: WORKER, note: "" }));
    expect(state).toEqual({ status: "not-found" });
    expect(checkWorkerReservation).not.toHaveBeenCalled();
  });

  it("OI-191: an agency whose plan lacks agency tools is refused BEFORE the offer is written", async () => {
    agencyGate.gateAgencyTools.mockResolvedValueOnce({
      allowed: false,
      reason: "agency_tools_not_in_plan",
      next: "business",
      planKey: "free_organization",
      organizationId: "org-a1",
    });
    const state = await submitOfferAction({ status: "idle" }, fd({ shareId: SHARE, workerId: WORKER, note: "" }));
    expect(state).toEqual({ status: "plan-required", organizationId: "org-a1", next: "business" });
    expect(rpc).not.toHaveBeenCalled();
    expect(checkWorkerReservation).not.toHaveBeenCalled();
    // The plan asked about is the AGENCY's (the share's connection names it).
    expect(agencyGate.gateAgencyTools).toHaveBeenCalledWith(
      expect.objectContaining({ agencyCompanyId: "a1", userId: "agency-user" }),
    );
  });
});
