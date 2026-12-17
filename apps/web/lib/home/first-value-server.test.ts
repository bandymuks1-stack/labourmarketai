import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  worker: { id: "w-1" } as { id: string } | null,
  professions: [] as { is_primary: boolean; professions: { slug: string | null } | null; label: string | null }[],
  skills: [] as { skill_id: string; skills: { slug: string | null } | null }[],
  facts: vi.fn(),
  catalogue: { data: [] as { id: string; slug: string }[] | null, error: null as unknown },
  allowed: new Set<string>(),
  createClient: vi.fn(),
}));

vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/data/worker-core", () => ({
  getWorkerCoreRow: async () => m.worker,
  getWorkerProfessionRows: async () => m.professions,
  getWorkerSkillRows: async () => m.skills,
}));
vi.mock("@/lib/market/public-market-facts-read", () => ({ getPublicMarketFacts: m.facts }));
vi.mock("@/lib/skills", () => ({ workerProfessionSkillIds: async () => m.allowed }));
vi.mock("@/lib/supabase/server", () => ({ createClient: m.createClient }));

import { loadHomeFirstValue } from "./first-value-server";

const FACTS = {
  professionSlug: "tiler",
  measuredAtIso: "2026-12-14T08:00:00.000Z",
  activeAds: 10,
  newAds7d: 1,
  newAds30d: 4,
  adsStatingPay: 0,
  rankingWindowAds: 10,
  rankingWindowCoversAll: true,
  topSkills: [
    { key: "wall_tiling", ads: 8 },
    { key: "forklift", ads: 2 },
  ],
  topCities: [],
  countries: [{ key: "NO", ads: 6 }],
};

beforeEach(() => {
  m.worker = { id: "w-1" };
  m.professions = [{ is_primary: true, professions: { slug: "tiler" }, label: null }];
  m.skills = [];
  m.facts.mockReset().mockResolvedValue({ kind: "ok", facts: FACTS });
  m.catalogue = { data: [{ id: "id-wall", slug: "wall_tiling" }, { id: "id-fork", slug: "forklift" }], error: null };
  m.allowed = new Set(["id-wall"]);
  m.createClient.mockReset().mockResolvedValue({
    from: () => ({ select: () => ({ in: async () => m.catalogue }) }),
  });
});

describe("the start-here loader", () => {
  it("reads the market and marks the skills the profile write accepts", async () => {
    const out = await loadHomeFirstValue();
    expect(m.facts).toHaveBeenCalledWith("tiler");
    expect(out.workerId).toBe("w-1");
    expect(out.view.kind).toBe("market");
    if (out.view.kind !== "market") return;
    expect(out.view.skills.map((s) => [s.slug, s.state])).toEqual([
      ["wall_tiling", "addable"],
      ["forklift", "asked"],
    ]);
  });

  it("leaves a person past the first steps after the cached reads: no market, no catalogue read", async () => {
    m.skills = [1, 2, 3].map((i) => ({ skill_id: `s${i}`, skills: { slug: `k${i}` } }));
    expect((await loadHomeFirstValue()).view).toEqual({ kind: "hidden" });
    expect(m.facts).not.toHaveBeenCalled();
    expect(m.createClient).not.toHaveBeenCalled();
  });

  it("asks for the trade without any market read when there is none", async () => {
    m.professions = [];
    expect((await loadHomeFirstValue()).view).toEqual({ kind: "pick-profession", mode: "primary" });
    expect(m.facts).not.toHaveBeenCalled();
  });

  it("a catalogue that could not be read hides the block instead of showing every skill as 'asked'", async () => {
    m.catalogue = { data: null, error: { message: "boom" } };
    expect((await loadHomeFirstValue()).view).toEqual({ kind: "hidden" });
  });

  it("an unreadable market hides the block", async () => {
    m.facts.mockResolvedValue({ kind: "unavailable", reason: "read_failed" });
    expect((await loadHomeFirstValue()).view).toEqual({ kind: "hidden" });
  });

  it("no worker row: hidden", async () => {
    m.worker = null;
    expect((await loadHomeFirstValue()).view).toEqual({ kind: "hidden" });
  });
});
