import { beforeEach, describe, expect, it, vi } from "vitest";

/** Naming another crew clears both confirmations: the other party hears it. */
vi.mock("server-only", () => ({}));
const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "me" } } }) }, rpc }),
}));
const announce = vi.fn();
vi.mock("./offer-change-notice", () => ({ announceOfferChange: (...a: unknown[]) => announce(...a) }));

import { confirmOfferTerms, loadOfferProgress, nameOfferUnit } from "./team-offer";

beforeEach(() => {
  rpc.mockReset();
  announce.mockReset();
});

describe("crew change", () => {
  it("cleared confirmations notify the other party, as a fact of its own", async () => {
    rpc.mockResolvedValue({ data: { outcome: "named", confirmations_cleared: true }, error: null });
    await nameOfferUnit("offer", "crew");
    expect(announce).toHaveBeenCalledWith(expect.anything(), "offer", "crew_changed", null, expect.stringMatching(/^[a-z0-9]+$/));
  });

  it("nothing cleared, nothing announced", async () => {
    rpc.mockResolvedValue({ data: { outcome: "unchanged", confirmations_cleared: false }, error: null });
    await nameOfferUnit("offer", "crew");
    expect(announce).not.toHaveBeenCalled();
  });

  it("keeps the assignment revision opaque and never downgrades a missing v2 write", async () => {
    const crewToken = "b".repeat(64);
    rpc.mockResolvedValueOnce({ data: [{
      my_side: "receiver", offer_kind: "organization", status: "accepted", unit_named: true,
      unit_name: "North", unit_member_count: 2, latest_version: 3, crew_token: crewToken,
    }], error: null });
    expect(await loadOfferProgress("offer")).toMatchObject({ status: "ok", rows: [{ crewToken }] });
    expect(rpc).toHaveBeenLastCalledWith("team_demand_offer_progress_v2", { p_offer_id: "offer" });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
    expect(await confirmOfferTerms("offer", 3, crewToken)).toEqual({ status: "needs_migration" });
    expect(rpc).toHaveBeenLastCalledWith("confirm_team_demand_offer_terms_v2", {
      p_offer_id: "offer", p_expected_version: 3, p_expected_crew_token: crewToken,
    });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(announce).not.toHaveBeenCalled();
  });

  it("an assignment refusal cannot create a confirmation notice", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "22023", message: "crew_changed" } });
    expect(await confirmOfferTerms("offer", 2, "c".repeat(64))).toEqual({ status: "crew_changed" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it("a confirmation carries a fresh key; a repeated one is not announced again", async () => {
    rpc.mockResolvedValueOnce({ data: { outcome: "confirmed", version: 2 }, error: null });
    await confirmOfferTerms("offer", 2);
    expect(announce).toHaveBeenCalledWith(expect.anything(), "offer", "terms_confirmed", 2, expect.stringMatching(/^[a-z0-9]+$/));
    rpc.mockResolvedValueOnce({ data: { outcome: "already_confirmed", version: 2 }, error: null });
    await confirmOfferTerms("offer", 2);
    expect(announce).toHaveBeenCalledTimes(1);
  });
});
