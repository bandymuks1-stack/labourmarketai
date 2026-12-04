import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { mostOfferedOpenRequest } from "./bridge-model";
import { getBridgeSpineCounts, readPendingCandidateOffers } from "./bridge-read";

const fixture = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  demands: vi.fn(),
  employer: vi.fn(),
  ownedCompany: vi.fn(),
  agency: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) },
    from: fixture.from,
    rpc: fixture.rpc,
  }),
}));
vi.mock("@/lib/scouting/scouting", () => ({ readCompanyDemandsResult: fixture.demands }));
vi.mock("@/lib/company/employer-company-context", () => ({ resolveEmployerCompanyContext: fixture.employer }));
vi.mock("@/lib/company/company-setup", () => ({ getOwnedCompanyById: fixture.ownedCompany }));
vi.mock("@/lib/company/agency-capability-read", () => ({ readActsAsAgency: fixture.agency }));
vi.mock("@/lib/agency/delegation-read", () => ({}));
vi.mock("@/lib/invitations/network", () => ({}));

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";

const options = ["a-offered", "a-inactive-share", "b-offered", "b-decided", "c-closed", "d-colleague", "e-missing"];
const index = options.map((id) => ({ id, request_id: id[0] }));
const table = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  limit: vi.fn(),
};
const offer = (id: string, status = "offered") => ({ offer_id: id, worker_id: id, offer_status: status });
const demand = (id: string, status = "submitted", ownedByCaller = true) => ({ id, status, ownedByCaller });

describe("the candidate signal and focused view read the same authorized offers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixture.employer.mockResolvedValue({ kind: "ok", companyId: "current-client", organizationId: "current-org" });
    fixture.ownedCompany.mockResolvedValue({ kind: "ok", row: { id: "current-client", companyType: "company" } });
    fixture.agency.mockResolvedValue(false);
    fixture.demands.mockResolvedValue({ rows: [
      demand("a"),
      demand("b"),
      demand("c", "closed"),
      demand("d", "submitted", false),
      demand("z"),
    ], truncated: false });
    fixture.from.mockReturnValue(table);
    table.limit.mockResolvedValue({ data: index, error: null });
    fixture.rpc.mockImplementation(async (procedure, args) => {
      if (procedure === "list_agency_offered_candidates_for_request_v2") {
        const data = args.p_request_id === "a"
          ? [offer("a-offered"), offer("a-other-client")]
          : [offer("b-offered"), offer("b-decided", "accepted")];
        return { data, error: null };
      }
      return { data: [], error: null };
    });
  });

  it("lands on both open needs and omits known closed, missing, foreign-client and handled offers", async () => {
    const view = await readPendingCandidateOffers();
    expect(view.unreadable).toBe(false);
    expect(view.groups.map(({ demand, offers }) => [demand.id, offers.map((row) => row.offerId)])).toEqual([
      ["a", ["a-offered"]],
      ["b", ["b-offered"]],
    ]);
    expect(table.eq).toHaveBeenCalledWith("client_company_id", "current-client");
    expect(table.eq).toHaveBeenCalledWith("status", "offered");
    expect(fixture.rpc.mock.calls).toEqual([
      ["list_agency_offered_candidates_for_request_v2", { p_request_id: "a" }],
      ["list_agency_offered_candidates_for_request_v2", { p_request_id: "b" }],
    ]);
    expect((await getBridgeSpineCounts()).openCandidateOffers).toBe(2);
  });

  it("leaves the agency workspace outside the client pane", async () => {
    fixture.agency.mockResolvedValue(true);
    expect(await readPendingCandidateOffers()).toEqual({ groups: [], unreadable: true });
    expect(fixture.from).not.toHaveBeenCalled();
  });

  it("distinguishes a failed read from an empty current-client index", async () => {
    table.limit.mockResolvedValue({ error: { code: "42501" } });
    expect(await readPendingCandidateOffers()).toEqual({ groups: [], unreadable: true });
    table.limit.mockResolvedValue({ data: [] });
    expect(await readPendingCandidateOffers()).toEqual({ groups: [], unreadable: false });
    expect(fixture.rpc).not.toHaveBeenCalled();
  });
  it("reports an incomplete offer index instead of claiming there are no current offers", async () => {
    table.limit.mockResolvedValue({
      data: Array.from({ length: 501 }, (_, n) => ({ id: String(n), request_id: "missing" })),
    });
    expect(await readPendingCandidateOffers()).toEqual({ groups: [], unreadable: true });
    expect(table.limit).toHaveBeenCalledWith(501);
  });

  it("reports missing indexed offers when the canonical response reaches its cap", async () => {
    fixture.rpc.mockResolvedValue({ data: Array.from({ length: 100 }, (_, n) => offer(`foreign-${n}`)) });
    expect(await readPendingCandidateOffers()).toEqual({ groups: [], unreadable: true });
  });

});

describe("ordinary scouting picks a need with an offer when no destination was supplied", () => {
  it("picks the open need with the most offers", () => {
    expect(
      mostOfferedOpenRequest(
        new Map([
          [A, 1],
          [B, 3],
        ]),
        [A, B],
      ),
    ).toBe(B);
  });

  it("never picks a closed need, however many offers sit on it", () => {
    expect(
      mostOfferedOpenRequest(
        new Map([
          [A, 1],
          [B, 9],
        ]),
        [A],
      ),
    ).toBe(A);
  });

  it("a tie resolves the same way on every load", () => {
    const m = new Map([
      [B, 2],
      [A, 2],
    ]);
    expect(mostOfferedOpenRequest(m, [A, B])).toBe(A);
    expect(mostOfferedOpenRequest(m, [B, A])).toBe(A);
  });

  it("nothing waiting → no opinion, the page's other rules apply", () => {
    expect(mostOfferedOpenRequest(new Map(), [A, B])).toBeNull();
    expect(mostOfferedOpenRequest(new Map([[C, 2]]), [A, B])).toBeNull();
  });
});

describe("the wiring", () => {
  const web = process.cwd();
  const page = readFileSync(
    join(web, "app/[locale]/dashboard/company/scouting/page.tsx"),
    "utf8",
  );

  it("the page opens the offered need when it was given no instruction", () => {
    expect(page).toMatch(
      /request \?\?\s+mostTeamOffered \?\?\s+mostAgencyOffered \?\?\s+mostAwaited \?\?/,
    );
    // An explicit ?request= still wins: it stays first in the chain above.
    expect(page).toContain("countOpenCandidateOffersByRequest(employerContext.companyId)");
  });
});
