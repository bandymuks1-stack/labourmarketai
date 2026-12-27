import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const ctx = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const demands = vi.hoisted(() => ({ value: null as unknown }));
const listReceivedOffers = vi.hoisted(() => vi.fn());
const roster = vi.hoisted(() => ({ rows: [] as { worker_id: string }[], error: null as unknown }));

vi.mock("@/lib/company/employer-company-context", () => ({ resolveEmployerCompanyContext: async () => ctx.value }));
vi.mock("@/lib/scouting/scouting", () => ({ readCompanyDemandsResult: async () => demands.value }));
vi.mock("@/lib/company/team-offer", () => ({ listReceivedOffers, OPEN_TEAM_OFFER_SCAN_LIMIT: 20 }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const q: Record<string, unknown> = {};
    q.from = q.select = q.eq = () => q;
    q.in = async (_c: string, ids: string[]) =>
      roster.error ? { data: null, error: roster.error } : { data: roster.rows.filter((r) => ids.includes(r.worker_id)), error: null };
    return q;
  },
}));

import { readProjectCompanies } from "@/lib/projects/project-companies";

const row = (id: string) => ({
  id, teamOrgId: "t1", teamName: "Crew", projectId: "p1", workObjectId: null, taskId: null,
  assignedAt: "2026-12-10T08:00:00Z", members: [],
});
const need = (id: string, status: string, createdAt: string) => ({ id, status, createdAt });
const offer = (over: Record<string, unknown>) => ({ offerKind: "organization", assignmentId: "a1", teamName: "Tiling Contractor", ...over });

beforeEach(() => {
  ctx.value = { kind: "ok", organizationId: "o1", companyId: "c1", organizationName: "Client Builders" };
  demands.value = { rows: [need("open", "submitted", "2026-12-01T00:00:00Z"), need("closed", "closed", "2026-11-01T00:00:00Z")], truncated: false };
  roster.rows = [{ worker_id: "w1" }];
  roster.error = null;
  listReceivedOffers.mockReset();
  listReceivedOffers.mockResolvedValue({ status: "ok", rows: [] });
});

describe("which company a crew or a person on a project belongs to", () => {
  it("names the supplier of a company offer, also when its need is already closed", async () => {
    listReceivedOffers.mockImplementation(async (id: string) => ({ status: "ok", rows: id === "closed" ? [offer({})] : [] }));
    const r = await readProjectCompanies("o1", [row("a1"), row("a2")], ["w1", "w2"]);
    expect([...(await r.suppliers)]).toEqual([["a1", "Tiling Contractor"]]);
    expect(r.own?.name).toBe("Client Builders");
    expect([...(r.own?.workerIds ?? [])]).toEqual(["w1"]);
  });

  it("names no company for a brigade offer, an offer on other work or an unread need", async () => {
    listReceivedOffers.mockResolvedValueOnce({ status: "ok", rows: [offer({ offerKind: "team" }), offer({ assignmentId: "elsewhere" })] });
    listReceivedOffers.mockResolvedValueOnce({ status: "unavailable" });
    expect((await (await readProjectCompanies("o1", [row("a1")], [])).suppliers).size).toBe(0);
    roster.error = { code: "XX000" };
    expect((await readProjectCompanies("o1", [], ["w1"])).own).toBeNull();
  });

  it("names no company when the supplier recorded no name: the read's own word is not a name", async () => {
    listReceivedOffers.mockResolvedValue({ status: "ok", rows: [offer({ teamName: "Team" })] });
    expect((await (await readProjectCompanies("o1", [row("a1")], [])).suppliers).size).toBe(0);
  });

  it("never makes the page wait for the offers, and a failed read names no company", async () => {
    let fail: (reason: Error) => void = () => {};
    listReceivedOffers.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    const r = await readProjectCompanies("o1", [row("a1")], ["w1"]);
    expect(r.own?.name).toBe("Client Builders");
    fail(new Error("offers"));
    expect((await r.suppliers).size).toBe(0);
  });

  it("asks nothing while acting for another organization, and a bounded number of needs otherwise", async () => {
    ctx.value = { ...ctx.value, organizationId: "o2" };
    const elsewhere = await readProjectCompanies("o1", [row("a1")], ["w1"]);
    expect(elsewhere.own).toBeNull();
    expect((await elsewhere.suppliers).size).toBe(0);
    expect(listReceivedOffers).not.toHaveBeenCalled();
    ctx.value = { ...ctx.value, organizationId: "o1" };
    demands.value = {
      rows: [
        need("later", "submitted", "2026-12-20T00:00:00Z"),
        ...Array.from({ length: 30 }, (_, i) => need(`n${i}`, "submitted", "2026-12-01T00:00:00Z")),
      ],
      truncated: false,
    };
    await (await readProjectCompanies("o1", [row("a1")], [])).suppliers;
    expect(listReceivedOffers).toHaveBeenCalledTimes(20);
    expect(listReceivedOffers).not.toHaveBeenCalledWith("later");
  });
});
