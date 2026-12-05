import { beforeEach, describe, expect, it, vi } from "vitest";
import { readAbsenceNotice } from "@/lib/leave/absences";

const db = vi.hoisted(() => ({
  select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(), worker: vi.fn(), rpc: vi.fn(),
}));
vi.mock("@/lib/data/worker-core", () => ({ readWorkerCoreRow: db.worker }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => db, rpc: db.rpc }) }));

const absenceId = "3f2c1a4e-9b7d-4c21-8e0f-5a6b7c8d9e01";
const record = { id: absenceId, worker_id: "worker", requested_by: "author", absence_type: "training",
  start_date: "2026-11-29", end_date: "2026-11-30", half_day: false, status: "requested", workers: null };

beforeEach(() => {
  vi.clearAllMocks();
  db.select.mockReturnValue(db);
  db.eq.mockReturnValue(db);
  db.worker.mockResolvedValue({ ok: true, value: { id: "worker" } });
  db.rpc.mockResolvedValue({ data: true, error: null });
  db.maybeSingle.mockResolvedValue({ data: record, error: null });
});

describe("absence notice destination", () => {
  it("reads one ID in the worker's own records without retrieving their private note", async () => {
    const result = await readAbsenceNotice(absenceId, "author", false);
    expect(result.kind).toBe("own");
    expect(db.eq.mock.calls).toEqual([["id", absenceId], ["worker_id", "worker"]]);
    expect(db.select.mock.calls[0][0]).not.toContain("note");
  });

  it("keeps a manager's own request in their personal view", async () => {
    expect((await readAbsenceNotice(absenceId, "author", true)).kind).toBe("own");
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("shows only a still-pending, visible request to another reviewer", async () => {
    db.worker.mockResolvedValue({ ok: true, value: null });
    expect((await readAbsenceNotice(absenceId, "manager", true)).kind).toBe("review");
    expect((await readAbsenceNotice(absenceId, "author", true)).kind).toBe("unavailable");
    db.maybeSingle.mockResolvedValue({ data: { ...record, status: "approved" }, error: null });
    expect((await readAbsenceNotice(absenceId, "manager", true)).kind).toBe("unavailable");
  });

  it("keeps a failed read separate from missing access and never substitutes an unrelated row", async () => {
    expect((await readAbsenceNotice(["wrong"], "author", true)).kind).toBe("unavailable");
    expect(db.maybeSingle).not.toHaveBeenCalled();
    db.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect((await readAbsenceNotice(absenceId, "author", true)).kind).toBe("unavailable");
    db.maybeSingle.mockResolvedValue({ data: null, error: { code: "timeout" } });
    expect((await readAbsenceNotice(absenceId, "author", true)).kind).toBe("read-failed");
  });

  it("does not offer decisions just because an operator may read the leave request", async () => {
    db.worker.mockResolvedValue({ ok: true, value: null });
    db.rpc.mockResolvedValue({ data: false, error: null });
    expect((await readAbsenceNotice(absenceId, "operator", true)).kind).toBe("unavailable");
    expect(db.rpc).toHaveBeenCalledWith("caller_manages_worker_absence", { p_worker_id: "worker" });
    db.rpc.mockResolvedValue({ data: null, error: { code: "unavailable" } });
    expect((await readAbsenceNotice(absenceId, "operator", true)).kind).toBe("read-failed");
    db.worker.mockResolvedValue({ ok: false });
    expect((await readAbsenceNotice(absenceId, "author", false)).kind).toBe("read-failed");
  });
});
