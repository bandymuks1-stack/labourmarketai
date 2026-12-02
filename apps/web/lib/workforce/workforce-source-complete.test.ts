import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/projects/projects", () => ({ callerCompanyId: vi.fn() }));
vi.mock("@/lib/company/team-brigades", () => ({ getTeamBrigadesData: vi.fn() }));
vi.mock("@/lib/projects/assigned-people", () => ({
  mergeAssignedPeople: vi.fn(),
  readTeamAssignedPeople: vi.fn(),
}));

import type { SupabaseClient } from "@supabase/supabase-js";
import { readWorkerSkills, sourceComplete } from "@/lib/workforce/workforce";

/**
 * A worker detail source is complete only when the database returned FEWER
 * raw rows than the read bound. The reader's `count` leaves out rows it drops
 * (no slug, no worker id), so judging on `count` would let a cut-off read with
 * dropped rows look complete and turn missing rows into proven misses (SEP-7).
 */
function clientReturning(rows: unknown[]): SupabaseClient {
  const q = {
    select: () => q,
    in: () => q,
    limit: async () => ({ data: rows, error: null }),
  };
  return { from: () => q } as unknown as SupabaseClient;
}

describe("worker detail completeness is judged on raw rows", () => {
  it("1000 raw rows with some null slugs: count < 1000 but the read is truncated", async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      worker_id: "w1",
      skills: i % 10 === 0 ? { slug: null } : { slug: `s${i}` },
    }));
    const read = await readWorkerSkills(clientReturning(rows), ["w1"]);
    expect(read.state.count).toBe(900);
    expect(read.state.truncated).toBe(true);
    expect(sourceComplete(read.state)).toBe(false);
  });

  it("fewer raw rows than the bound is complete", async () => {
    const rows = [
      { worker_id: "w1", skills: { slug: "formwork" } },
      { worker_id: "w1", skills: { slug: null } },
    ];
    const read = await readWorkerSkills(clientReturning(rows), ["w1"]);
    expect(read.state.truncated).toBe(false);
    expect(sourceComplete(read.state)).toBe(true);
  });

  it("an errored or unprovisioned source is never complete", () => {
    expect(sourceComplete({ status: "error", count: 0 })).toBe(false);
    expect(sourceComplete({ status: "needs-migration", count: 0 })).toBe(false);
  });
});
