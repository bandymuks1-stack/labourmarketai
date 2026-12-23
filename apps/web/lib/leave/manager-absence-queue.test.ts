import { beforeEach, describe, expect, it, vi } from "vitest";

import { getManagerPendingAbsences, getPendingAbsenceReviewCount } from "@/lib/leave/absences";

const db = vi.hoisted(() => ({
  auth: vi.fn(), worker: vi.fn(), profile: vi.fn(), rpc: vi.fn(), from: vi.fn(),
  select: vi.fn(), eq: vi.fn(), neq: vi.fn(), order: vi.fn(), limit: vi.fn(), in: vi.fn(),
  workspace: vi.fn(),
}));
vi.mock("@/lib/auth/session-profile", () => ({ getSessionProfile: db.profile }));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: db.workspace }));
vi.mock("@/lib/data/worker-core", () => ({ readWorkerCoreRow: db.worker }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: db.auth }, from: db.from, rpc: db.rpc }),
}));

const detail = {
  id: "review-1", worker_id: "managed-worker", requested_by: "employee", absence_type: "training",
  start_date: "2026-12-04", end_date: "2026-12-05", half_day: false, status: "requested", note: "For my manager",
  workers: { display_name: "Employee" },
};
const second = { ...detail, id: "review-2" };
const own = { ...detail, id: "own", worker_id: "manager-worker" };
const filedByMe = { ...detail, id: "filed-by-me", requested_by: "manager" };
const unrelated = { ...detail, id: "different-worker", worker_id: "not-managed", note: "Private note" };

const candidate = ({ id, worker_id, requested_by }: typeof detail) => ({ id, worker_id, requested_by });
const failure = { data: null, error: { code: "57014" } };

const ORG = "org-a";
const personal = { id: "personal", name: "", kind: "personal", accentIndex: 0 };
/** The workspace the person stands in: their one organization row, or the personal space. */
const standingIn = (row: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({
  workspaces: row ? [personal, { id: ORG, name: "Organizacija A", kind: "organization", accentIndex: 0, ...row }] : [personal],
  activeWorkspaceId: row ? ORG : "personal",
  pointerAvailable: true,
  membershipsComplete: true,
  ...extra,
});

beforeEach(() => {
  vi.resetAllMocks();
  db.auth.mockResolvedValue({ data: { user: { id: "manager" } }, error: null });
  db.profile.mockResolvedValue({ profile: { active_role: "company" }, profileRead: "ok" });
  db.worker.mockResolvedValue({ ok: true, value: { id: "manager-worker" } });
  db.rpc.mockResolvedValue({ data: false, error: null });
  db.workspace.mockResolvedValue(standingIn(null));
  for (const method of [db.from, db.select, db.eq, db.neq, db.order]) method.mockReturnValue(db);
  db.limit.mockResolvedValue({ data: [detail, own, filedByMe], error: null });
});

describe("manager absence notice queue and count", () => {
  it("excludes the manager's worker and requests they filed without per-worker calls for a non-admin", async () => {
    await expect(getManagerPendingAbsences()).resolves.toMatchObject({
      applied: true, pending: [{ id: detail.id, note: detail.note }],
    });
    expect(db.rpc.mock.calls).toEqual([["is_admin"]]);
    expect(db.eq.mock.calls).toEqual([["status", "requested"]]);
    expect(db.neq.mock.calls).toEqual([["requested_by", "manager"], ["worker_id", "manager-worker"]]);
    expect(db.limit).toHaveBeenCalledWith(200);
    await expect(getPendingAbsenceReviewCount()).resolves.toBe(1);
  });

  it("checks each admin candidate worker once before retrieving admitted details", async () => {
    db.rpc.mockImplementation(async (name, args) => ({
      data: name === "is_admin" || args.p_worker_id === detail.worker_id,
      error: null,
    }));
    db.limit.mockResolvedValue({ data: [detail, second, unrelated, own, filedByMe].map(candidate), error: null });
    db.in.mockResolvedValue({ data: [second, detail], error: null });
    await expect(getManagerPendingAbsences()).resolves.toMatchObject({
      applied: true, pending: [{ id: detail.id }, { id: second.id }],
    });
    expect(db.rpc.mock.calls).toEqual([
      ["is_admin"],
      ["caller_manages_worker_absence", { p_worker_id: detail.worker_id }],
      ["caller_manages_worker_absence", { p_worker_id: unrelated.worker_id }],
    ]);
    expect(db.select.mock.calls[0]).toEqual(["id, worker_id, requested_by"]);
    expect(db.in.mock.calls).toEqual([["id", [detail.id, second.id]]]);
    await expect(getPendingAbsenceReviewCount()).resolves.toBe(2);
  });

  it("returns a genuine empty queue for an admin without authority over any candidate", async () => {
    db.rpc.mockImplementation(async (name) => ({ data: name === "is_admin", error: null }));
    db.limit.mockResolvedValue({ data: [candidate(unrelated)], error: null });
    await expect(getManagerPendingAbsences()).resolves.toEqual({ applied: true, pending: [] });
    expect(db.in).not.toHaveBeenCalled();
    await expect(getPendingAbsenceReviewCount()).resolves.toBe(0);
  });

  it.each(["identity", "admin", "list", "authority", "details", "overflow"])(
    "does not return an empty queue or usable count for failed %s",
    async (step) => {
      if (step === "identity") db.worker.mockResolvedValue({ ok: false });
      if (step === "admin") db.rpc.mockResolvedValue(failure);
      if (step === "list") db.limit.mockResolvedValue(failure);
      if (["authority", "details", "overflow"].includes(step)) {
        db.rpc.mockImplementation(async (name) => name === "is_admin" || step !== "authority"
          ? { data: true, error: null } : failure);
        db.limit.mockResolvedValue({
          data: Array.from({ length: step === "overflow" ? 201 : 1 }, (_, index) => ({
            ...candidate(detail), id: String(index),
          })),
          error: null,
        });
        db.in.mockResolvedValue(failure);
      }
      await expect(getManagerPendingAbsences()).resolves.toEqual({ applied: false, readFailed: true });
      await expect(getPendingAbsenceReviewCount()).resolves.toBeNull();
      if (step !== "details") expect(db.in).not.toHaveBeenCalled();
      if (step === "overflow") expect(db.rpc.mock.calls).toEqual([["is_admin"], ["is_admin"]]);
    },
  );

  it("tells a failed role read apart from an ordinary worker account", async () => {
    db.profile.mockResolvedValueOnce({ profile: null, profileRead: "failed" })
      .mockResolvedValueOnce({ profile: { active_role: "worker" }, profileRead: "ok" });
    await expect(getPendingAbsenceReviewCount()).resolves.toBeNull();
    await expect(getPendingAbsenceReviewCount()).resolves.toBe(0);
    expect(db.from).not.toHaveBeenCalled();
  });
});

describe("the bell counts for the same people the page shows the queue to", () => {
  // No company / agency role: `membership_accept_v1` grants none to an invited manager.
  beforeEach(() => db.profile.mockResolvedValue({ profile: { active_role: "worker" }, profileRead: "ok" }));

  it.each([
    ["an invited manager", { governanceRole: "manager", relationship: "manager" }],
    ["an invited administrator", { governanceRole: "admin", relationship: "manager" }],
    ["an engagement-only manager", { relationship: "manager" }],
    ["a member who also holds a managing engagement", { governanceRole: "member", relationship: "other", engagementManages: true }],
  ])("%s standing in the organization gets the count of the queue", async (_who, row) => {
    db.workspace.mockResolvedValue(standingIn(row));
    await expect(getPendingAbsenceReviewCount()).resolves.toBe(1);
    await expect(getManagerPendingAbsences()).resolves.toMatchObject({ applied: true, pending: [{ id: detail.id }] });
  });

  it("the count is account-wide like the queue: a manager standing elsewhere still gets it", async () => {
    const managed = { id: ORG, name: "Organizacija A", kind: "organization", accentIndex: 0, governanceRole: "manager" };
    const worksFor = { id: "org-b", name: "Organizacija B", kind: "organization", accentIndex: 0, relationship: "employee" };
    for (const activeWorkspaceId of ["personal", "org-b"]) {
      db.workspace.mockResolvedValue(standingIn(null, { workspaces: [personal, managed, worksFor], activeWorkspaceId }));
      await expect(getPendingAbsenceReviewCount(), activeWorkspaceId).resolves.toBe(1);
    }
  });

  it.each([
    ["a plain member", standingIn({ governanceRole: "member", relationship: "other" })],
    ["an employee", standingIn({ relationship: "employee" })],
    ["a person with no organization, in the personal workspace", standingIn(null)],
  ])("%s is never asked to review, and the queue is not read for them", async (_who, workspace) => {
    db.workspace.mockResolvedValue(workspace);
    await expect(getPendingAbsenceReviewCount()).resolves.toBe(0);
    expect(db.from).not.toHaveBeenCalled();
  });

  it("an unresolved workspace or an incomplete membership list is unknown, never a zero", async () => {
    db.workspace.mockRejectedValueOnce(new Error("pointer read failed"));
    await expect(getPendingAbsenceReviewCount()).resolves.toBeNull();
    db.workspace.mockResolvedValue(standingIn(null, { membershipsComplete: false }));
    await expect(getPendingAbsenceReviewCount()).resolves.toBeNull();
    expect(db.from).not.toHaveBeenCalled();
  });

  it("a company role answers alone: the workspace is not consulted", async () => {
    db.profile.mockResolvedValue({ profile: { active_role: "company" }, profileRead: "ok" });
    db.workspace.mockRejectedValue(new Error("must not be read"));
    await expect(getPendingAbsenceReviewCount()).resolves.toBe(1);
    expect(db.workspace).not.toHaveBeenCalled();
  });
});
