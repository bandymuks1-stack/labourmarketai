import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));

import { readLivePaymentsEnabled } from "./live-payments-flag";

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
