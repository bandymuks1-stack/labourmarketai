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

const NEED = "44444444-4444-4444-8444-444444444444";
type Need = { id: string; organization_id: string | null; profile_id: string };
const world = vi.hoisted(() => ({
  active: "",
  needs: [] as unknown[],
  projects: {} as Record<string, string>,
  assignedTo: "",
  employerOk: true,
  needsError: false,
  offersRead: "ok",
  reads: [] as string[],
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
        if (table === "customer_requests") return keep((n) => n.id === v);
        id = v;
        return q;
      };
      // the workspace filter: the organization's own needs, or mine without one
      q.or = (f: string) =>
        keep((n) => f.startsWith(`organization_id.eq.${n.organization_id},`) || (n.organization_id === null && n.profile_id === ME));
      q.range = async (a: number, b: number) =>
        world.needsError ? { data: null, error: { message: "down" } } : { data: rows.slice(a, b + 1), error: null };
      q.maybeSingle = async () => ({
        data: table === "customer_requests" ? (rows[0] ?? null) : table === "projects" ? { organization_id: world.projects[id] } : { project_id: world.assignedTo },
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
vi.mock("@/lib/company/stale-workspace", () => ({
  refuseStaleWorkspace: async (expected?: string) => {
    if (expected && expected !== world.active) throw new Error("stale workspace redirect");
  },
  redirectStaleWorkspace: vi.fn(),
}));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: vi.fn() }));
const handOff = vi.fn();
const progress = vi.fn();
const confirm = vi.fn();
vi.mock("@/lib/company/team-offer", () => ({
  RECEIVER_TEAM_OFFER_LIMIT: 50,
  listOfferCrewOptions: async () => ({ status: "ok", rows: [] }),
  handOffTeamOffer: (...a: unknown[]) => handOff(...a),
  loadOfferProgress: (...a: unknown[]) => progress(...a),
  confirmOfferTerms: (...a: unknown[]) => confirm(...a),
  // the one offer in this world is for the need NEED
  listReceivedOffers: async (requestId: string) => {
    world.reads.push(requestId);
    return { status: world.offersRead, rows: requestId === "44444444-4444-4444-8444-444444444444" ? [{ offerId: OFFER }] : [] };
  },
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
  world.needsError = false;
  world.offersRead = "ok";
  world.reads = [];
  world.needs = [{ id: NEED, organization_id: A, profile_id: ME }, { id: "need-2", organization_id: B, profile_id: ME }];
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
    world.needs = [{ id: NEED, organization_id: null, profile_id: ME }];
    expect(await startWorkFromOfferAction({ offerId: OFFER, projectId: P_A })).toEqual({ status: "ok", projectId: P_A });
    expect(await startWorkFromOfferAction({ offerId: OFFER, title: "New project" })).toEqual({ status: "ok", projectId: P_A });
  });
});

describe("finding the need an offer is for", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `other-${i}`, organization_id: A, profile_id: ME }));

  it("a poster with hundreds of needs is not refused for having them", async () => {
    world.needs = [...many(450), { id: NEED, organization_id: A, profile_id: ME }];
    expect(await handOffTeamOfferAction({ offerId: OFFER, projectId: P_A })).toMatchObject({ status: "ok" });
  });

  it("the need on the screen is asked first, alone; a wrong one proves nothing", async () => {
    world.needs = [...many(450), { id: NEED, organization_id: A, profile_id: ME }];
    expect(await handOffTeamOfferAction({ offerId: OFFER, projectId: P_A, requestId: NEED })).toMatchObject({ status: "ok" });
    expect(world.reads).toEqual([NEED]);
    expect(await startWorkFromOfferAction({ offerId: OFFER, projectId: P_B, requestId: NEED })).toEqual({ status: "project_not_of_demand_owner" });
    world.needs = [{ id: NEED, organization_id: A, profile_id: ME }, { id: "55555555-5555-4555-8555-555555555555", organization_id: B, profile_id: ME }];
    expect(
      await handOffTeamOfferAction({ offerId: OFFER, projectId: P_B, requestId: "55555555-5555-4555-8555-555555555555" }),
    ).toEqual({ status: "project_not_of_demand_owner" });
  });

  it("a personal need cannot silently start a new project in a company selected in another tab", async () => {
    world.needs = [{ id: NEED, organization_id: null, profile_id: ME }];
    world.active = B;
    const input = { offerId: OFFER, requestId: NEED, title: "Buyer project", expectedWorkspaceId: A };
    await expect(startWorkFromOfferAction(input)).rejects.toThrow("stale workspace redirect");
    expect(progress).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(handOff).not.toHaveBeenCalled();
    world.active = A;
    expect(await startWorkFromOfferAction(input)).toMatchObject({ status: "ok", projectId: P_A });
  });

  it("the need's own project works from another workspace, without a switch", async () => {
    world.active = B;
    expect(await handOffTeamOfferAction({ offerId: OFFER, projectId: P_A })).toMatchObject({ status: "ok" });
    world.employerOk = false; // the personal workspace
    expect(await handOffTeamOfferAction({ offerId: OFFER, projectId: P_A })).toMatchObject({ status: "ok" });
    // a colleague of the poster, with the need on the screen
    world.needs = [{ id: NEED, organization_id: A, profile_id: "someone-else" }];
    expect(await handOffTeamOfferAction({ offerId: OFFER, projectId: P_A, requestId: NEED })).toMatchObject({ status: "ok" });
  });

  it("someone else's need without an organization is not settled here", async () => {
    world.needs = [{ id: NEED, organization_id: null, profile_id: "someone-else" }];
    expect(await handOffTeamOfferAction({ offerId: OFFER, projectId: P_A, requestId: NEED })).toEqual({ status: "project_not_of_demand_owner" });
  });

  it("a failed read says try again, and hands nothing off", async () => {
    world.offersRead = "unavailable";
    expect(await handOffTeamOfferAction({ offerId: OFFER, projectId: P_A })).toEqual({ status: "need_unreadable" });
    world.offersRead = "ok";
    world.needsError = true;
    expect(await startWorkFromOfferAction({ offerId: OFFER, title: "New project" })).toEqual({ status: "need_unreadable" });
    expect(handOff).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });
});

describe("the client's project list", () => {
  it("a manager of both parties can select the need's existing project without switching negotiating sides", async () => {
    progress.mockResolvedValue({ status: "ok", rows: [row({ mySide: "supplier" })] });
    world.projectList = { status: "ok", rows: [
      { id: P_A, title: "Buyer", status: "active" },
      { id: "done", title: "Finished", status: "completed" },
    ] };
    const screen = { offerId: OFFER, requestId: NEED };
    expect(await loadOfferProgressAction(screen)).toMatchObject({
      status: "ok", progress: { mySide: "supplier" }, projects: [{ id: P_A, title: "Buyer" }],
    });
    expect(world.reads).toEqual([NEED]);
    expect(await loadOfferProgressAction({ offerId: OFFER })).toMatchObject({ projects: [] });
    world.active = B;
    world.projectList = { status: "ok", rows: [{ id: P_B, title: "Supplier", status: "active" }] };
    expect(await loadOfferProgressAction(screen)).toMatchObject({ projects: [] });
    expect(await loadOfferProgressAction({ ...screen, requestId: "invalid" })).toEqual({ status: "error" });
    world.active = A;
    world.offersRead = "unavailable";
    expect(await loadOfferProgressAction(screen)).toMatchObject({ projects: null });
    expect(handOff).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it("a previously displayed A card never lists company B projects for a personal need", async () => {
    world.needs = [{ id: NEED, organization_id: null, profile_id: ME }];
    world.active = B;
    world.projectList = { status: "ok", rows: [{ id: P_B, title: "Not on A", status: "active" }] };
    const screen = { offerId: OFFER, requestId: NEED, expectedWorkspaceId: A };
    await expect(loadOfferProgressAction(screen)).rejects.toThrow("stale workspace redirect");
    expect(progress).not.toHaveBeenCalled();
    expect(world.reads).toEqual([]);
  });

  it("unreadable is null, none is empty", async () => {
    world.projectList = { status: "unavailable" };
    expect(await loadOfferProgressAction({ offerId: OFFER })).toMatchObject({ status: "ok", projects: null });
    world.projectList = { status: "ok", rows: [] };
    expect(await loadOfferProgressAction({ offerId: OFFER })).toMatchObject({ status: "ok", projects: [] });
  });
});

describe("confirming terms on the crew that was shown", () => {
  const input = { offerId: OFFER, expectedVersion: 2, crewToken: "a".repeat(64) };

  it("passes the exact displayed revision to the write without a check-then-write read", async () => {
    confirm.mockResolvedValue({ status: "ok", outcome: "confirmed", version: 2 });
    expect(await confirmShownOfferTermsAction(input)).toMatchObject({ status: "ok" });
    expect(confirm).toHaveBeenCalledWith(OFFER, 2, input.crewToken);
    expect(progress).not.toHaveBeenCalled();
  });

  it("an identically named and sized replacement requires a fresh decision, never an automatic retry", async () => {
    confirm.mockResolvedValue({ status: "crew_changed" });
    progress.mockResolvedValue({ status: "ok", rows: [row({ crewToken: "b".repeat(64) })] });
    expect(await confirmShownOfferTermsAction(input)).toEqual({
      status: "crew_changed", currentCrew: { name: "North crew", memberCount: 5, reference: "b".repeat(12) },
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.invocationCallOrder[0]).toBeLessThan(progress.mock.invocationCallOrder[0]!);
  });

  it("a legacy label or missing revision cannot be upgraded by reading the current crew", async () => {
    for (const crewToken of ["crew:5:North crew", "crew:none", ""]) {
      expect(await confirmShownOfferTermsAction({ ...input, crewToken })).toMatchObject({ status: "error" });
    }
    expect(progress).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("the web terms box", () => {
  it("confirms the crew it shows: the crew token travels, a changed crew reloads", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const box = readFileSync(resolve(__dirname, "../../components/app/team-offer-terms.tsx"), "utf8");
    expect(box).toContain("crew && offerCrewToken(crew)");
    expect(box).toContain("offerCrewReference(crew)");
    expect(box).toContain("crew.latestVersion !== confirmable.version");
    expect(box).not.toMatch(/\bconfirmOfferTermsAction\b/);
    expect(box).toContain("team-offer-terms-crew-");
    expect(box).toMatch(/=== "crew_changed"\) \{\s*setMsg\([^;]*\);\s*await reload\(\)/);
  });
});
