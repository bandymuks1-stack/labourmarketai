import { describe, expect, it } from "vitest";

import { resolveDisputeHold, type DisputeLedgerEvent } from "./dispute-state-core";

const created = (id: string, at: number): DisputeLedgerEvent => ({
  eventType: "charge.dispute.created",
  created: at,
  summary: { disputeId: id, status: "needs_response", providerCustomerId: "cus_1" },
});
const closed = (id: string, status: string, at: number): DisputeLedgerEvent => ({
  eventType: "charge.dispute.closed",
  created: at,
  summary: { disputeId: id, status, providerCustomerId: "cus_1" },
});
const paid = (at: number, money = true): DisputeLedgerEvent => ({
  eventType: "invoice.paid",
  created: at,
  summary: { providerCustomerId: "cus_1", providerSubscriptionId: "sub_1", paid: money },
});

describe("dispute hold — OI-190", () => {
  it("no dispute → no hold", () => {
    expect(resolveDisputeHold([])).toEqual({ kind: "none" });
    expect(resolveDisputeHold([paid(10)])).toEqual({ kind: "none" });
  });

  it("dispute open → hold (FREE)", () => {
    expect(resolveDisputeHold([paid(5), created("dp_1", 10)])).toEqual({ kind: "open", since: 10 });
  });

  it("dispute won → restored", () => {
    expect(resolveDisputeHold([created("dp_1", 10), closed("dp_1", "won", 20)])).toEqual({ kind: "none" });
  });

  it("an inquiry closed without a chargeback (warning_closed) → restored", () => {
    expect(resolveDisputeHold([created("dp_1", 10), closed("dp_1", "warning_closed", 20)])).toEqual({ kind: "none" });
  });

  it("dispute lost → stays held, even after an older payment", () => {
    expect(
      resolveDisputeHold([paid(5), created("dp_1", 10), closed("dp_1", "lost", 20)]),
    ).toEqual({ kind: "lost_unpaid", since: 20 });
  });

  it("dispute lost → lifted only by a NEW paid invoice after the loss", () => {
    const base = [created("dp_1", 10), closed("dp_1", "lost", 20)];
    expect(resolveDisputeHold([...base, paid(19)])).toEqual({ kind: "lost_unpaid", since: 20 });
    expect(resolveDisputeHold([...base, paid(30, false)])).toEqual({ kind: "lost_unpaid", since: 20 });
    expect(resolveDisputeHold([...base, paid(30)])).toEqual({ kind: "none" });
  });

  it("a late-delivered `created` never reopens a closed dispute", () => {
    expect(resolveDisputeHold([closed("dp_1", "won", 20), created("dp_1", 10)])).toEqual({ kind: "none" });
    // same timestamps, closed seen first in delivery order
    expect(resolveDisputeHold([closed("dp_1", "won", 10), created("dp_1", 10)])).toEqual({ kind: "none" });
  });

  it("one open dispute holds even when another was won", () => {
    expect(
      resolveDisputeHold([created("dp_1", 10), closed("dp_1", "won", 20), created("dp_2", 30)]),
    ).toEqual({ kind: "open", since: 30 });
  });

  it("records without a dispute id are ignored", () => {
    expect(
      resolveDisputeHold([{ eventType: "charge.dispute.created", created: 1, summary: { status: "needs_response" } }]),
    ).toEqual({ kind: "none" });
  });
});
