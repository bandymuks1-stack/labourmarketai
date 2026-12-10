import { beforeEach, describe, expect, it, vi } from "vitest";

/** Naming another crew clears both confirmations: the other party hears it. */
vi.mock("server-only", () => ({}));
const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "me" } } }) }, rpc }),
}));
const announce = vi.fn();
vi.mock("./offer-change-notice", () => ({ announceOfferChange: (...a: unknown[]) => announce(...a) }));

import { confirmOfferTerms, nameOfferUnit } from "./team-offer";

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

  it("a confirmation carries a fresh key; a repeated one is not announced again", async () => {
    rpc.mockResolvedValueOnce({ data: { outcome: "confirmed", version: 2 }, error: null });
    await confirmOfferTerms("offer", 2);
    expect(announce).toHaveBeenCalledWith(expect.anything(), "offer", "terms_confirmed", 2, expect.stringMatching(/^[a-z0-9]+$/));
    rpc.mockResolvedValueOnce({ data: { outcome: "already_confirmed", version: 2 }, error: null });
    await confirmOfferTerms("offer", 2);
    expect(announce).toHaveBeenCalledTimes(1);
  });
});
