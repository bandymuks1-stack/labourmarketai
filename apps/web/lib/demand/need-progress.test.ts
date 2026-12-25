import { describe, expect, it } from "vitest";

import { needProgressIsEmpty, summarizeNeedProgress } from "./need-progress";

const A = "need-a";
const B = "need-b";

describe("summarizeNeedProgress", () => {
  it("keeps a known shortlist independent of the worker behind an anonymous proposal", () => {
    const booking = { requestId: A, bookingId: "offer-booking", workerId: null, shortlistStatus: null, bookingStatus: "proposed" };
    for (const workerId of ["worker-a", "worker-b"]) {
      const known = { requestId: A, workerId, shortlistStatus: "saved", bookingStatus: null };
      expect(summarizeNeedProgress([known, booking]).get(A)).toEqual({ reviewing: 1, awaiting: 1, agreed: 0, declined: 0 });
    }
  });

  it("counts each person once per need, by the canonical pipeline stage", () => {
    const map = summarizeNeedProgress([
      { requestId: A, workerId: "w1", shortlistStatus: "saved", bookingStatus: null },
      { requestId: A, workerId: "w2", shortlistStatus: "interested", bookingStatus: null },
      // Shortlisted AND proposed: the booking is the higher stage.
      { requestId: A, workerId: "w3", shortlistStatus: "saved", bookingStatus: null },
      { requestId: A, workerId: "w3", shortlistStatus: null, bookingStatus: "proposed" },
      { requestId: A, workerId: "w4", shortlistStatus: null, bookingStatus: "accepted" },
      { requestId: B, workerId: "w1", shortlistStatus: null, bookingStatus: "declined" },
    ]);
    expect(map.get(A)).toEqual({ reviewing: 2, awaiting: 1, agreed: 1, declined: 0 });
    expect(map.get(B)).toEqual({ reviewing: 0, awaiting: 0, agreed: 0, declined: 1 });
  });

  it("leaves out the company's own not_fit triage and closed proposals", () => {
    const map = summarizeNeedProgress([
      { requestId: A, workerId: "w1", shortlistStatus: "not_fit", bookingStatus: null },
      { requestId: A, workerId: "w2", shortlistStatus: null, bookingStatus: "withdrawn" },
      { requestId: A, workerId: "w3", shortlistStatus: null, bookingStatus: "expired" },
      { requestId: A, workerId: "w4", shortlistStatus: "unknown_status", bookingStatus: "unknown" },
    ]);
    expect(map.has(A)).toBe(false);
  });

  it("a withdrawn proposal of a reviewing person stays in review", () => {
    const map = summarizeNeedProgress([
      { requestId: A, workerId: "w1", shortlistStatus: "reviewed", bookingStatus: "withdrawn" },
    ]);
    expect(map.get(A)).toEqual({ reviewing: 1, awaiting: 0, agreed: 0, declined: 0 });
  });

  it("empty input is an empty map; the empty check is exact", () => {
    expect(summarizeNeedProgress([]).size).toBe(0);
    expect(needProgressIsEmpty({ reviewing: 0, awaiting: 0, agreed: 0, declined: 0 })).toBe(true);
    expect(needProgressIsEmpty({ reviewing: 0, awaiting: 0, agreed: 1, declined: 0 })).toBe(false);
  });
});
