import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * PR #4077 (review P1): the company home's doors into the offer form on
 * "What we offer" (`/dashboard/services`) dropped the organization binding.
 * A person who started on organization A's home and switched to B in another
 * tab got an offer form that acted for B. The fix reuses PR #4014's binding:
 *
 *   1. the doors name A (`org`) — the board / one-need destinations are the
 *      organization's (`isOrganizationScopedDestination`);
 *   2. the services page runs the ONE destination gate first: URL org ≠
 *      active workspace → the switch notice INSTEAD of the form;
 *   3. the offer action names the acting organization and refuses a stale
 *      screen (`refuseStaleWorkspace`) and an organization that is not the
 *      active workspace (`linkedWorkspaceState`, the gate's own rule).
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STRANGER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NEED = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({
  active: "",
  complete: true as boolean,
  offer: vi.fn(),
  StaleRedirect: class StaleRedirect extends Error {},
}));
const StaleRedirect = h.StaleRedirect;

vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    activeWorkspaceId: h.active,
    membershipsComplete: h.complete,
    workspaces: [
      { kind: "personal", id: "personal", name: "Me" },
      { kind: "organization", id: A, name: "A" },
      { kind: "organization", id: B, name: "B" },
    ],
  }),
}));
vi.mock("@/lib/company/stale-workspace", async () => {
  const { isStaleWorkspaceContext } = await import("@/lib/conversation/dispatch-core");
  return {
    redirectStaleWorkspace: async () => {
      throw new h.StaleRedirect("stale");
    },
    refuseStaleWorkspace: async (expected: unknown) => {
      if (typeof expected === "string" && expected && isStaleWorkspaceContext(expected, h.active)) {
        throw new h.StaleRedirect("stale");
      }
    },
  };
});
vi.mock("@/lib/company/team-offer", () => ({
  offerTeamToDemand: (...a: unknown[]) => h.offer(...a),
  proposeOfferTerms: vi.fn(),
}));
vi.mock("@/lib/company/employer-company-context", () => ({
  isEmployerContextFailure: () => false,
  requireEmployerCompany: vi.fn(),
  resolveEmployerCompanyContext: vi.fn(),
}));
vi.mock("@/lib/company/offer-need-scope", () => ({ offerProjectRefusal: vi.fn() }));
vi.mock("@/lib/projects/projects", () => ({ listManagedProjectsResult: vi.fn() }));
vi.mock("@/lib/projects/create-project-core", () => ({ insertProjectForCompany: vi.fn(), rollbackCreatedProject: vi.fn() }));
vi.mock("@/lib/company/company-workers", () => ({ listActiveCompanyWorkers: vi.fn() }));
vi.mock("@/lib/company/agency-capability-read", () => ({ readActsAsAgency: vi.fn() }));

const {
  isOrganizationScopedDestination,
  keepWorkspaceParam,
  linkedWorkspaceState,
  workspaceLinkGateApplies,
  workspaceLinkHref,
} = await import("@/lib/navigation/workspace-href");
const { OPEN_NEEDS_BOARD_HREF } = await import("@/lib/company/needs-page-doors");
const { offerOnNeedHref, openNeedsBoardHref } = await import("@/lib/company/company-market-for-you-model");
const { offerTeamToDemandAction } = await import("@/lib/company/team-offer-actions");

const WEB = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");

describe("the doors into the offer form name the organization they were made in", () => {
  it("the services page is the person's own; its board and one-need views are the organization's", () => {
    expect(isOrganizationScopedDestination("/dashboard/services")).toBe(false);
    expect(isOrganizationScopedDestination("/dashboard/services#open-needs")).toBe(false);
    expect(workspaceLinkHref("/dashboard/services", A)).toBe("/dashboard/services");
    expect(isOrganizationScopedDestination(OPEN_NEEDS_BOARD_HREF)).toBe(true);
    expect(isOrganizationScopedDestination(`/dashboard/services?need=${NEED}`)).toBe(true);
    expect(isOrganizationScopedDestination("/dashboard/services?board=0")).toBe(false);
  });

  it("the company home / needs page board door keeps A (keepWorkspaceParam)", () => {
    expect(keepWorkspaceParam(OPEN_NEEDS_BOARD_HREF, A)).toBe(`/dashboard/services?board=1&org=${A}#open-needs`);
    // No binding to keep → unchanged; a personal destination stays bare.
    expect(keepWorkspaceParam(OPEN_NEEDS_BOARD_HREF, null)).toBe(OPEN_NEEDS_BOARD_HREF);
    expect(keepWorkspaceParam("/dashboard/services", A)).toBe("/dashboard/services");
  });

  it("the market-for-you 'Offer our company' and 'all orders' doors name A", () => {
    expect(offerOnNeedHref(NEED, A)).toBe(`/dashboard/services?need=${NEED}&org=${A}#team-demand-offer-section-${A}`);
    expect(openNeedsBoardHref(A)).toBe(`/dashboard/services?board=1&org=${A}#open-needs`);
  });

  it("the destination gate compares exactly those links", () => {
    const q = (s: string) => new URLSearchParams(s);
    expect(workspaceLinkGateApplies("/lt/dashboard/services", q(`board=1&org=${A}`))).toBe(true);
    expect(workspaceLinkGateApplies("/lt/dashboard/services", q(`need=${NEED}&org=${A}`))).toBe(true);
    // A bare link (the person's own offerings) is not gated.
    expect(workspaceLinkGateApplies("/lt/dashboard/services", q(""))).toBe(false);
    expect(workspaceLinkGateApplies("/lt/dashboard/services", q("board=1"))).toBe(false);
    // Unprefixed paths, as the reviewer asked: classified by path + query.
    expect(workspaceLinkGateApplies("/dashboard/services", q(`board=1&org=${A}`))).toBe(true);
    expect(workspaceLinkGateApplies("/dashboard/services", q(`need=${NEED}&org=${A}`))).toBe(true);
    expect(workspaceLinkGateApplies("/dashboard/services", q(""))).toBe(false);
    expect(workspaceLinkGateApplies("/dashboard/services", q(`org=${A}`))).toBe(false);
    // The network page answers `org` itself (self-handled): unchanged.
    expect(workspaceLinkGateApplies("/dashboard/network", q(`invite=1&org=${A}`))).toBe(false);
  });

  it("TWO TABS: a door made in A, opened after a switch to B, offers the switch back — never B's form", () => {
    const workspaces = [
      { kind: "organization", id: A, name: "A" },
      { kind: "organization", id: B, name: "B" },
    ];
    expect(linkedWorkspaceState(A, workspaces, B)).toEqual({ kind: "changed", organizationId: A, name: "A" });
    // Same tab, nothing switched: the page renders.
    expect(linkedWorkspaceState(A, workspaces, A)).toEqual({ kind: "none" });
  });
});

describe("wiring", () => {
  const services = read("app/[locale]/dashboard/services/page.tsx");
  const company = read("app/[locale]/dashboard/company/page.tsx");
  const market = read("components/app/company-market-for-you.tsx");
  const form = read("components/app/team-demand-offer-form.tsx");

  it("the services page runs the ONE gate before any read", () => {
    const gate = services.indexOf('await workspaceLinkGate("/dashboard/services", searchParams);');
    expect(gate).toBeGreaterThan(-1);
    expect(services).toContain("if (linkGate) return linkGate;");
    expect(gate).toBeLessThan(services.indexOf("await createClient()"));
    expect(gate).toBeLessThan(services.indexOf("resolveEmployerCompanyContext()"));
  });

  it("the company home binds the board door; the market section binds its doors", () => {
    expect(company).toContain("keepWorkspaceParam(OPEN_NEEDS_BOARD_HREF, currentOrg)");
    expect(market).toContain("offerOnNeedHref(d.requestId, organizationId)");
    expect(market).toContain("openNeedsBoardHref(organizationId)");
  });

  it("the form sends the organization it was rendered for", () => {
    expect(form).toContain("const expectedWorkspaceId = kind === \"organization\" ? teamId : shellWorkspaceId;");
    expect(form).toContain("offerTeamToDemandAction({ teamId, requestId, note, terms, kind, expectedWorkspaceId })");
  });
});

describe("the offer action checks the acting organization explicitly", () => {
  beforeEach(() => {
    h.offer.mockReset();
    h.offer.mockResolvedValue({ status: "ok", outcome: "created", offerId: "o-1" });
    h.complete = true;
  });

  it("rendered for A, A still active → offers for A", async () => {
    h.active = A;
    const r = await offerTeamToDemandAction({ teamId: A, requestId: NEED, kind: "organization", expectedWorkspaceId: A });
    expect(r.status).toBe("ok");
    expect(h.offer).toHaveBeenCalledWith(expect.objectContaining({ teamId: A, requestId: NEED }));
  });

  it("TWO TABS: rendered for A, switched to B elsewhere → refused as stale, nothing sent", async () => {
    h.active = B;
    await expect(
      offerTeamToDemandAction({ teamId: A, requestId: NEED, kind: "organization", expectedWorkspaceId: A }),
    ).rejects.toBeInstanceOf(StaleRedirect);
    expect(h.offer).not.toHaveBeenCalled();
  });

  it("an organization that is not the active one is refused even without a displayed workspace", async () => {
    h.active = B;
    await expect(offerTeamToDemandAction({ teamId: A, requestId: NEED, kind: "organization" })).rejects.toBeInstanceOf(
      StaleRedirect,
    );
    expect(h.offer).not.toHaveBeenCalled();
  });

  it("an organization the person is not a member of → not_authorized; an incomplete read → error", async () => {
    h.active = B;
    expect(await offerTeamToDemandAction({ teamId: STRANGER, requestId: NEED, kind: "organization" })).toEqual({
      status: "not_authorized",
    });
    h.complete = false;
    expect(await offerTeamToDemandAction({ teamId: STRANGER, requestId: NEED, kind: "organization" })).toEqual({
      status: "error",
    });
    expect(h.offer).not.toHaveBeenCalled();
  });

  it("a brigade's form compares the displayed workspace too", async () => {
    h.active = B;
    await expect(
      offerTeamToDemandAction({ teamId: STRANGER, requestId: NEED, kind: "team", expectedWorkspaceId: A }),
    ).rejects.toBeInstanceOf(StaleRedirect);
    expect(h.offer).not.toHaveBeenCalled();
  });
});
