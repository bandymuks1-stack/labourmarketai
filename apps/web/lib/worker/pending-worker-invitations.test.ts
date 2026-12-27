import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listMyPendingWorkerInvitations, listMyPendingWorkerInvitationsResult } from "./invitations";

const { getUser, rpc, from } = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser }, rpc, from }) }));

const mailbox = "worker_%@example.test";
const companyRow = { company_id: "c", companies: { legal_name: "Company" }, note: "offer", created_at: "2026-12-01" };
const agencyRow = { agency_id: "a", note: null, created_at: "2026-12-02" };
const failure = { data: [companyRow], error: { code: "42501", message: "private details" } };

function query(result: unknown, rejects = false) {
  return {
    select: vi.fn().mockReturnThis(),
    filter: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: rejects ? vi.fn().mockRejectedValue(new Error("private details")) : vi.fn().mockResolvedValue(result),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { email: mailbox.toUpperCase() } } });
  rpc.mockResolvedValue({ data: { email: mailbox, verified: true }, error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("the pending roster invitations addressed to the signed-in person", () => {
  it("reads only that exact verified address, pending rows and at most 50 per source", async () => {
    const company = query({ data: [companyRow], error: null });
    const agency = query({ data: [agencyRow], error: null });
    from.mockReturnValueOnce(company).mockReturnValueOnce(agency);
    const result = await listMyPendingWorkerInvitationsResult();
    expect(result.status).toBe("ok");
    expect(result.items.map((row) => [row.kind, row.orgId, row.note])).toEqual([["company", "c", "offer"], ["agency", "a", null]]);
    expect(from.mock.calls).toEqual([["company_worker_invitations"], ["agency_worker_invitations"]]);
    for (const q of [company, agency]) {
      expect(q.filter.mock.calls).toEqual([["invited_email", "ilike", "worker\\_\\%@example.test"]]);
      expect(q.eq.mock.calls).toEqual([["status", "pending"]]);
      expect(q.limit).toHaveBeenCalledWith(50);
    }
    expect(agency.select).toHaveBeenCalledWith("agency_id, note, created_at");
  });

  it.each([null, {}, { email: "  " }])("requires a session address before asking for proof or reading a roster", async (user) => {
    getUser.mockResolvedValue({ data: { user } });
    expect(await listMyPendingWorkerInvitationsResult()).toEqual({ status: "error", items: [] });
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("uses literal equality for PostgREST's wildcard alias", async () => {
    const email = "worker*@example.test";
    getUser.mockResolvedValue({ data: { user: { email } } });
    rpc.mockResolvedValue({ data: { email, verified: true } });
    const q = query({ data: [], error: null });
    from.mockReturnValue(q);
    await listMyPendingWorkerInvitationsResult();
    expect(q.filter.mock.calls).toEqual([["invited_email", "eq", email], ["invited_email", "eq", email]]);
  });

  it.each(["company", "agency"])("keeps the successful source when the %s read fails", async (failed) => {
    const co = query(failed === "company" ? failure : { data: [companyRow], error: null });
    const ag = query(failed === "agency" ? failure : { data: [agencyRow], error: null }, failed === "agency");
    from.mockImplementation((table: string) => table.startsWith("company") ? co : ag);
    const result = await listMyPendingWorkerInvitationsResult();
    expect(result.status).toBe("partial");
    expect(result.items.map((row) => row.orgId)).toEqual([failed === "company" ? "a" : "c"]);
    expect(await listMyPendingWorkerInvitations()).toEqual(result.items);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private details");
  });

  it("distinguishes confirmed empty, partial empty and both unavailable", async () => {
    from.mockReturnValueOnce(query({ data: [], error: null })).mockReturnValueOnce(query({ data: [], error: null }));
    expect(await listMyPendingWorkerInvitationsResult()).toEqual({ status: "ok", items: [] });
    from.mockReturnValueOnce(query(failure)).mockReturnValueOnce(query({ data: [], error: null }));
    expect(await listMyPendingWorkerInvitationsResult()).toEqual({ status: "partial", items: [] });
    from.mockReturnValueOnce(query(failure)).mockReturnValueOnce(query({ data: null, error: null }));
    expect(await listMyPendingWorkerInvitationsResult()).toEqual({ status: "error", items: [] });
  });

  it.each([
    { email: mailbox, verified: false },
    { email: "other@example.test", verified: true },
    null,
  ])("requires affirmative proof for the current address before reading either roster", async (data) => {
    rpc.mockResolvedValue({ data });
    expect(await listMyPendingWorkerInvitationsResult()).toEqual({ status: "error", items: [] });
    expect(from).not.toHaveBeenCalled();
  });
});
