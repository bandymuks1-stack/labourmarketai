import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Starting the work of a company offer: which project it may go to, and what
 * "already assigned" means; confirming terms on the crew that was shown.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const ME = "efc1756a-f2a4-4859-9489-43a79ac8d190";
const A = "143964e3-8e9f-4102-99bb-776c28442b48";
const B = "135999f7-33f3-4361-8805-7eb55af8f01a";
const OFFER = "0f9e8d7c-6b5a-4f3e-9d1c-2b3a4c5d6e7f";
const P_A = "11111111-1111-4111-8111-111111111111";
const P_B = "22222222-2222-4222-8222-222222222222";
const ASSIGNMENT = "33333333-3333-4333-8333-333333333333";

type Need = { id: string; organization_id: string | null; profile_id: string };
const world = vi.hoisted(() => ({
  active: "",
  needs: [] as unknown[],
  projects: {} as Record<string, string>,
  assignedTo: "",
  employerOk: true,
  projectList: { status: "ok", rows: [] } as { status: string; rows?: unknown[] },
}));

function client() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: ME } } }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      let rows = world.needs as Need[];
      let id = "";
      const keep = (test: (n: Need) => boolean) => {
        rows = rows.filter(test);
        return q;
      };
      q.select = () => q;
      q.order = () => q;
      q.is = () => keep((n) => n.organization_id === null);
      q.eq = (col: string, v: string) => {
        if (col === "profile_id") return keep((n) => n.profile_id === v);
        id = v;
        return q;
      };
      // the workspace filter: the organization's own needs, or mine without one
      q.or = (f: string) =>
        keep((n) => f.startsWith(`organization_id.eq.${n.organization_id},`) || (n.organization_id === null && n.profile_id === ME));
      q.limit = async () => ({ data: rows, error: null });
      q.maybeSingle = async () => ({
        data: table === "projects" ? { organization_id: world.projects[id] } : { project_id: world.assignedTo },
        error: null,
      });
      return q;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () =>
    world.employerOk
      ? { ok: true, companyId: "co", organizationId: world.active, role: "owner" }
      : { ok: false, reason: "personal-workspace" },
  isEmployerContextFailure: () => false,
  resolveEmployerCompanyContext: vi.fn(),
}));
vi.mock("@/lib/projects/projects", () => ({ listManagedProjectsResult: async () => world.projectList }));
const insert = vi.fn();
const rollback = vi.fn();
vi.mock("@/lib/projects/create-project-core", () => ({
  insertProjectForCompany: (...a: unknown[]) => insert(...a),
  rollbackCreatedProject: (...a: unknown[]) => rollback(...a),
}));
vi.mock("@/lib/company/company-workers", () => ({ listActiveCompanyWorkers: vi.fn() }));
vi.mock("@/lib/company/agency-capability-read", () => ({ readActsAsAgency: vi.fn() }));
// The offer action's workspace checks (PR #4077) are not exercised here.
vi.mock("@/lib/company/stale-workspace", () => ({ refuseStaleWorkspace: async () => undefined, redirectStaleWorkspace: vi.fn() }));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: vi.fn() }));
const handOff = vi.fn();
const progress = vi.fn();
const confirm = vi.fn();
vi.mock("@/lib/company/team-offer", () => ({
  RECEIVER_TEAM_OFFER_LIMIT: 50,
  handOffTeamOffer: (...a: unknown[]) => handOff(...a),
  loadOfferProgress: (...a: unknown[]) => progress(...a),
  confirmOfferTerms: (...a: unknown[]) => confirm(...a),
  // the one offer in this world is for the need "need-1"
  listReceivedOffers: async (requestId: string) => ({ status: "ok", rows: requestId === "need-1" ? [{ offerId: OFFER }] : [] }),
}));

import {
  confirmShownOfferTermsAction,
  handOffTeamOfferAction,
  loadOfferProgressAction,
  startWorkFromOfferAction,
} from "./team-offer-actions";

const row = (over: Record<string, unknown> = {}) => ({
  mySide: "receiver", offerKind: "organization", status: "accepted", unitNamed: true, unitName: "North crew",
  unitMemberCount: 5, latestVersion: 2, agreed: true, ...over,
});

beforeEach(() => {
  for (const f of [handOff, progress, confirm, insert, rollback]) f.mockReset();
  world.active = A;
  world.employerOk = true;
  world.needs = [{ id: "need-1", organization_id: A, profile_id: ME }, { id: "need-2", organization_id: B, profile_id: ME }];
  world.projects = { [P_A]: A, [P_B]: B };
  world.assignedTo = P_A;
  progress.mockResolvedValue({ status: "ok", rows: [row()] });
  handOff.mockResolvedValue({ status: "ok", outcome: "created", assignmentId: ASSIGNMENT });
  insert.mockResolvedValue({ ok: true, id: P_A });
});

describe("the crew already works on the chosen project", () => {
  beforeEach(() => handOff.mockResolvedValue({ status: "ok", outcome: "already_assigned", assignmentId: ASSIGNMENT }));

  it("on THIS project: success, linked to it", async () => {
    expect(await startWorkFromOfferAction({ offerId: OFFER, projectId: P_A })).toEqual({ status: "ok", projectId: P_A });
  });

  it("a repeated start on it is the same success", async () => {
    progress.mockResolvedValue({ status: "ok", rows: [row({ status: "assigned" })] });
    expect(await startWorkFromOfferAction({ offerId: OFFER, projectId: P_A })).toEqual({ status: "ok", projectId: P_A });
  });

  it("on another project: refused", async () => {
    world.assignedTo = P_B;
    expect(await startWorkFromOfferAction({ offerId: OFFER, projectId: P_A })).toEqual({ status: "already_started" });
  });
});

describe("A's need never goes into B", () => {
  const REFUSED = { status: "project_not_of_demand_owner" };

  it("acting for A, a project of B is refused", async () => {
    expect(await startWorkFromOfferAction({ offerId: OFFER, projectId: P_B })).toEqual(REFUSED);
    expect(await handOffTeamOfferAction({ offerId: OFFER, projectId: P_B })).toEqual(REFUSED);
    expect(handOff).not.toHaveBeenCalled();
  });

  it("the poster acting for B (still in A, or after leaving it): refused, and no project is created", async () => {
    world.active = B;
    expect(await startWorkFromOfferAction({ offerId: OFFER, projectId: P_B })).toEqual(REFUSED);
    expect(await startWorkFromOfferAction({ offerId: OFFER, title: "New project" })).toEqual(REFUSED);
    expect(insert).not.toHaveBeenCalled();
    expect(handOff).not.toHaveBeenCalled();
  });

  it("the same through the personal workspace is refused", async () => {
    world.employerOk = false;
    expect(await handOffTeamOfferAction({ offerId: OFFER, projectId: P_B })).toEqual(REFUSED);
  });

  it("A's own project, existing or new, works", async () => {
    expect(await startWorkFromOfferAction({ offerId: OFFER, projectId: P_A })).toEqual({ status: "ok", projectId: P_A });
    expect(await startWorkFromOfferAction({ offerId: OFFER, title: "New project" })).toEqual({ status: "ok", projectId: P_A });
  });

  it("my own need posted without an organization still starts in my company", async () => {
    world.needs = [{ id: "need-1", organization_id: null, profile_id: ME }];
    expect(await startWorkFromOfferAction({ offerId: OFFER, projectId: P_A })).toEqual({ status: "ok", projectId: P_A });
    expect(await startWorkFromOfferAction({ offerId: OFFER, title: "New project" })).toEqual({ status: "ok", projectId: P_A });
  });
});

describe("the client's project list", () => {
  it("unreadable is null, none is empty", async () => {
    world.projectList = { status: "unavailable" };
    expect(await loadOfferProgressAction({ offerId: OFFER })).toMatchObject({ status: "ok", projects: null });
    world.projectList = { status: "ok", rows: [] };
    expect(await loadOfferProgressAction({ offerId: OFFER })).toMatchObject({ status: "ok", projects: [] });
  });
});

describe("confirming terms on the crew that was shown", () => {
  it("the same crew confirms; a changed crew (or size) refuses and says which it is now", async () => {
    confirm.mockResolvedValue({ status: "ok", outcome: "confirmed", version: 2 });
    const input = { offerId: OFFER, expectedVersion: 2, crewToken: "crew:5:North crew" };
    expect(await confirmShownOfferTermsAction(input)).toMatchObject({ status: "ok" });
    confirm.mockClear();
    progress.mockResolvedValue({ status: "ok", rows: [row({ unitName: "South crew", unitMemberCount: 3 })] });
    expect(await confirmShownOfferTermsAction(input)).toEqual({ status: "crew_changed", crewName: "South crew", crewMemberCount: 3 });
    expect(confirm).not.toHaveBeenCalled();
  });
});
