import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));

import { readLiveOrdersOpen, readLivePaymentsEnabled } from "./live-payments-flag";

describe("LIVE checkout owner flag", () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it("reads the exact owner-only flag through the existing read-only RPC", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    expect(await readLivePaymentsEnabled()).toBe(true);
    expect(rpc).toHaveBeenCalledWith("lmc_flag_enabled", { p_key: "live_payments_enabled" });
  });

  it.each([
    { data: false, error: null },
    { data: null, error: null },
    { data: "true", error: null },
    { data: true, error: { message: "unavailable" } },
  ])("closes checkout for a disabled or unreadable flag (%j)", async (result) => {
    rpc.mockResolvedValue(result);
    expect(await readLivePaymentsEnabled()).toBe(false);
  });

  it("closes checkout on a failed connection", async () => {
    rpc.mockRejectedValue(new Error("unavailable"));
    expect(await readLivePaymentsEnabled()).toBe(false);
  });
});

describe("order buttons follow the same switch", () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it.each(["disabled", "stripe_test", "stripe_live_blocked"] as const)("reads nothing under %s", async (state) => {
    expect(await readLiveOrdersOpen(state)).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("live: open only while the switch reads on", async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null });
    expect(await readLiveOrdersOpen("stripe_live")).toBe(true);
    rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await readLiveOrdersOpen("stripe_live")).toBe(false);
    rpc.mockRejectedValueOnce(new Error("unavailable"));
    expect(await readLiveOrdersOpen("stripe_live")).toBe(false);
  });

  it("a switch that does not answer is closed and never holds the page", async () => {
    vi.useFakeTimers();
    try {
      rpc.mockReturnValue(new Promise(() => {}));
      const answer = readLiveOrdersOpen("stripe_live");
      await vi.advanceTimersByTimeAsync(1_500);
      expect(await answer).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
