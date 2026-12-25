import { describe, expect, it } from "vitest";

import { readOffersOfWorkers } from "./withheld-offers";

const ROW = { offer_id: "o1", worker_id: "w1", request_share_id: "s1", offer_status: "offered", created_at: "t" };
const none = () => {
  throw new Error("the row is not asked");
};

describe("the agency's own offers of these workers", () => {
  it("asks the function, not the offer row", async () => {
    const client = { rpc: async () => ({ data: [ROW], error: null }), from: none };
    expect(await readOffersOfWorkers(client, ["w1"])).toEqual([
      { offerId: "o1", workerId: "w1", requestShareId: "s1", status: "offered" },
    ]);
  });

  it("reads the row only while the function does not exist", async () => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "in"]) chain[m] = () => chain;
    chain.order = async () => ({ data: [{ id: "o1", worker_id: "w1", request_share_id: "s1", status: "declined" }], error: null });
    const client = (code: string) => ({ rpc: async () => ({ data: null, error: { code } }), from: () => chain });
    for (const code of ["PGRST202", "42883"]) {
      expect(await readOffersOfWorkers(client(code), ["w1"])).toEqual([
        { offerId: "o1", workerId: "w1", requestShareId: "s1", status: "declined" },
      ]);
    }
    // Any other failure is "could not read", never "no offers".
    expect(await readOffersOfWorkers({ rpc: async () => ({ data: null, error: { code: "57014" } }), from: none }, ["w1"])).toBeNull();
  });

  it("asks nothing for nobody", async () => {
    expect(await readOffersOfWorkers({ rpc: none, from: none }, [])).toEqual([]);
  });
});
