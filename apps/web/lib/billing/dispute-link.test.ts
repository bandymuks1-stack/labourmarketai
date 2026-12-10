/**
 * S2 (review of #4056): a dispute record carries the disputed charge's OWN
 * subscription (charge → invoice → subscription), so the hold and the notice
 * reach only that subscription's organization.
 */
import { describe, expect, it } from "vitest";

import { linkDisputeCustomer } from "./dispute-link";

const SUMMARY = { disputeId: "dp_1", chargeId: "ch_1", status: "needs_response" };

describe("linkDisputeCustomer", () => {
  it("adds the customer AND the charge's subscription", async () => {
    const r = await linkDisputeCustomer(
      { retrieveChargeCustomer: async () => ({ ok: true, customerId: "cus_1", subscriptionId: "sub_1" }) },
      SUMMARY,
    );
    expect(r).toEqual({ kind: "linked", summary: { ...SUMMARY, providerCustomerId: "cus_1", providerSubscriptionId: "sub_1" } });
  });

  it("a charge that paid no subscription invoice keeps the customer only", async () => {
    const r = await linkDisputeCustomer(
      { retrieveChargeCustomer: async () => ({ ok: true, customerId: "cus_1", subscriptionId: null }) },
      SUMMARY,
    );
    expect(r).toEqual({ kind: "linked", summary: { ...SUMMARY, providerCustomerId: "cus_1" } });
  });

  it("a transient provider failure is retried (nothing recorded)", async () => {
    const r = await linkDisputeCustomer(
      { retrieveChargeCustomer: async () => ({ ok: false, reason: "timeout", retryable: true }) },
      SUMMARY,
    );
    expect(r).toEqual({ kind: "retry", reason: "timeout" });
  });
});
