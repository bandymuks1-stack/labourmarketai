import { describe, expect, it, vi } from "vitest";
import { readStayItems } from "./planning";

const mocks = vi.hoisted(() => ({ worker: vi.fn(), from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: mocks.from }) }));
vi.mock("@/lib/projects/worker-project-access", () => ({ getOwnWorkerIdResult: mocks.worker }));

function reader(data: unknown) {
  mocks.worker.mockResolvedValue({ status: "ok", workerId: "self" });
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data, error: null }),
  };
  mocks.from.mockReturnValue(query);
  return query;
}

const day = "2026-12-29";
const stay = {
  place: "B", starts_on: "2026-12-28", ends_on: day, organization_id: "org",
  organizations: null, location_label: null, rental_id: "r1",
};

describe("calendar stays", () => {
  it("scopes the worker and workspace before limiting and includes departure day", async () => {
    const query = reader([stay]);
    const result = await readStayItems(day, day, "org");
    expect(query.eq.mock.calls).toEqual([["worker_id", "self"], ["organization_id", "org"]]);
    expect(query.eq.mock.invocationCallOrder[1]).toBeLessThan(query.limit.mock.invocationCallOrder[0]!);
    expect(query.gte).toHaveBeenCalledWith("ends_on", day);
    expect(query.lte).toHaveBeenCalledWith("starts_on", day);
    expect(result.items[0]?.id).toBe("stay:r1");
    expect(result.state.mayBeCut).toBeUndefined();
  });

  it("keeps all employers in personal mode and reports overflow without showing the sentinel", async () => {
    const query = reader(Array.from({ length: 201 }, (_, i) => ({ ...stay, rental_id: String(i) })));
    const result = await readStayItems(day, day, null);
    expect(query.eq.mock.calls).toEqual([["worker_id", "self"]]);
    expect(query.order).toHaveBeenLastCalledWith("rental_id", { ascending: true });
    expect(query.limit).toHaveBeenCalledWith(201);
    expect(result.state).toEqual({ status: "ok", count: 200, mayBeCut: true });
    expect(result.items).toHaveLength(200);
  });

  it("distinguishes an unavailable identity or response from a person without a worker record", async () => {
    reader(null);
    expect((await readStayItems(day, day, null)).state.status).toBe("error");
    mocks.worker.mockResolvedValueOnce({ status: "unavailable" });
    expect((await readStayItems(day, day, null)).state.status).toBe("error");
    mocks.worker.mockResolvedValueOnce({ status: "ok", workerId: null });
    expect((await readStayItems(day, day, null)).state).toEqual({ status: "ok", count: 0 });
  });
});
