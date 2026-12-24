import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/** Every id list asked for, per request. */
let asked: string[][] = [];
let failOn: string | null = null;

function table(name: string) {
  let ids: readonly string[] = [];
  const q = {
    select: () => q,
    eq: () => q,
    in: (_c: string, v: readonly string[]) => {
      ids = v;
      if (name === "demand_shortlist") asked.push([...v]);
      return q;
    },
    limit: async () =>
      failOn !== null && ids.includes(failOn)
        ? { data: null, error: { code: "XX000" } }
        : { data: name === "demand_shortlist" ? ids.map((id) => ({ request_id: id, worker_id: "w1", status: "saved" })) : [], error: null },
  };
  return q;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) }, from: table }),
}));

import { loadNeedProgress } from "./need-progress-read";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `n${i}`);

describe("loadNeedProgress on a long list", () => {
  beforeEach(() => {
    asked = [];
    failOn = null;
  });

  it("reads every need, in parts of at most 200", async () => {
    const r = await loadNeedProgress(ids(450));
    expect(asked.map((a) => a.length).sort((a, b) => a - b)).toEqual([50, 200, 200]);
    expect(r.kind === "ok" && r.byNeed.size).toBe(450);
  });

  it("one unread part makes the answer unreadable, never a zero", async () => {
    failOn = "n449";
    expect(await loadNeedProgress(ids(450))).toEqual({ kind: "unreadable" });
  });
});
