import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The client's choice of an anonymised open-need candidate runs the agency's
 * own accept path in SQL (select_offer_candidate_v1 -> respond_agency_candidate_offer_v1),
 * so it is told the same as the bridge path: the worker hears of the proposed
 * booking and the agency that the company chose. Only on the real choice.
 */
const OFFER = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const CANDIDATE = "33333333-3333-4333-8333-333333333333";
const CLIENT = "44444444-4444-4444-8444-444444444444";

const rpcResult: { data: unknown; error: unknown } = { data: null, error: null };
const notifyBooking = vi.fn(async () => undefined);
const emitCandidateOfferAnsweredNotification = vi.fn(async () => ({ status: "ok" }));
const tableReads: string[] = [];
const adminClient = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(f: T) => f }));
vi.mock("@/lib/booking/booking-notify", () => ({ notifyBooking }));
vi.mock("@/lib/notifications/event-emitters", () => ({
  emitCandidateOfferAnsweredNotification,
  emitOfferReceivedNotification: async () => undefined,
  resolveTeamOfferCounterpart: async () => null,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: adminClient }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: CLIENT } }, error: null }) },
    rpc: async () => rpcResult,
    from: (table: string) => {
      tableReads.push(table);
      throw new Error(`no table read is expected here: ${table}`);
    },
  }),
}));

describe("selectOfferCandidate tells the worker and the agency", () => {
  beforeEach(() => {
    notifyBooking.mockClear();
    emitCandidateOfferAnsweredNotification.mockClear();
    tableReads.length = 0;
  });

  it("a real choice proposes the booking to the worker and answers the agency", async () => {
    rpcResult.data = { outcome: "selected", candidate_offer_id: OFFER, booking_id: BOOKING };
    rpcResult.error = null;
    const { selectOfferCandidate } = await import("./team-offer");
    const r = await selectOfferCandidate(CANDIDATE, null);
    expect(r).toEqual({ status: "ok", outcome: "selected" });
    expect(notifyBooking).toHaveBeenCalledTimes(1);
    expect(notifyBooking).toHaveBeenCalledWith(expect.anything(), BOOKING, "booking_proposed");
    // The proposer is resolved by the one shared emitter, for the recorded
    // decider only: `created_by` is closed to the client (20261210121000), so
    // this action reads no offer row itself.
    expect(emitCandidateOfferAnsweredNotification).toHaveBeenCalledWith({
      offerId: OFFER,
      actorProfileId: CLIENT,
      decision: "accepted",
      session: expect.anything(),
    });
    expect(tableReads).toEqual([]);
    expect(adminClient).not.toHaveBeenCalled();
  });

  it("a repeat says nothing again", async () => {
    rpcResult.data = { outcome: "already_selected", candidate_offer_id: OFFER, booking_id: BOOKING };
    rpcResult.error = null;
    const { selectOfferCandidate } = await import("./team-offer");
    expect(await selectOfferCandidate(CANDIDATE, null)).toEqual({ status: "ok", outcome: "already_selected" });
    expect(notifyBooking).not.toHaveBeenCalled();
    expect(emitCandidateOfferAnsweredNotification).not.toHaveBeenCalled();
  });

  it("no booking id: the agency still hears, no booking bell", async () => {
    rpcResult.data = { outcome: "selected", candidate_offer_id: OFFER, booking_id: null };
    rpcResult.error = null;
    const { selectOfferCandidate } = await import("./team-offer");
    await selectOfferCandidate(CANDIDATE, null);
    expect(notifyBooking).not.toHaveBeenCalled();
    expect(emitCandidateOfferAnsweredNotification).toHaveBeenCalledTimes(1);
  });

  it("a refusal tells no one", async () => {
    rpcResult.data = null;
    rpcResult.error = { code: "42501", message: "Not authorized" };
    const { selectOfferCandidate } = await import("./team-offer");
    const r = await selectOfferCandidate(CANDIDATE, null);
    expect(r.status).not.toBe("ok");
    expect(notifyBooking).not.toHaveBeenCalled();
    expect(emitCandidateOfferAnsweredNotification).not.toHaveBeenCalled();
  });
});
