import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: Record<string, unknown>[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (_name: string, args: Record<string, unknown>) => {
      calls.push(args);
      return { data: { outcome: "set" }, error: null };
    },
  }),
}));

import { setPlacementTermAction } from "./placement-terms-actions";

const save = (amount: string) => {
  const f = new FormData();
  f.set("company_id", "11111111-1111-4111-8111-111111111111");
  f.set("fee_amount", amount);
  f.set("currency", "eur");
  f.set("condition_text", "QA-SYNTHETIC condition");
  f.set("condition_language", "en");
  return setPlacementTermAction({ status: "idle" }, f);
};

describe("the placement fee is the figure the agency typed", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("a comma and a point are both the decimal sign", async () => {
    for (const [text, amount] of [["120,50", 120.5], ["120.5", 120.5], ["1250", 1250]] as const) {
      expect(await save(text), text).toEqual({ status: "ok", outcome: "set" });
      expect(calls.at(-1)?.p_fee_amount, text).toBe(amount);
    }
  });

  it("a doubtful or impossible figure is refused, never stored as another one", async () => {
    for (const text of ["1,250", "1.250", "0", "-5", "", "abc", "1000000"]) {
      expect(await save(text), text).toEqual({ status: "error", code: "invalid" });
    }
    expect(calls).toEqual([]);
  });
});
