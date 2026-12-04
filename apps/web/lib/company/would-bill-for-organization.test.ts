/**
 * wouldBillForOrganization — the account page offers the switch to a named
 * organization only where that switch SHOWS its plan: the same employer gate
 * chain resolveBillingSubject uses for organization billing, evaluated for the
 * named organization instead of the active one. A member who lost the employer
 * role but keeps an engagement there would bill personally once switched, so
 * no switch is offered (the page says "unavailable" directly).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  membershipsComplete: undefined as boolean | undefined,
  workspaceThrows: false,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } })),
}));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: vi.fn(async () => {
    if (state.workspaceThrows) throw new Error("read failed");
    return {
      activeWorkspaceId: "org-B",
      workspaces: [{ kind: "organization", id: "org-A" }, { kind: "organization", id: "org-B" }],
      pointerAvailable: true,
      membershipsComplete: state.membershipsComplete,
    };
  }),
}));
vi.mock("@/lib/company/employer-company-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/company/employer-company-context")>();
  return {
    resolveEmployerCompanyContext: vi.fn(),
    resolveEmployerCompanyCore: vi.fn(),
    isEmployerContextFailure: actual.isEmployerContextFailure,
  };
});

import { resolveEmployerCompanyCore } from "@/lib/company/employer-company-context";
import { wouldBillForOrganization } from "@/lib/company/would-bill-for-organization";

const core = vi.mocked(resolveEmployerCompanyCore);
const ok = (organizationId: string) => ({
  kind: "ok" as const, companyId: "c-1", organizationId, organizationName: "A", role: "owner" as const,
});

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "user-1" };
  state.membershipsComplete = undefined;
  state.workspaceThrows = false;
});

describe("wouldBillForOrganization", () => {
  it("evaluates the gate chain for the NAMED organization, not the active one", async () => {
    core.mockResolvedValue(ok("org-A"));
    expect(await wouldBillForOrganization("org-A")).toBe("yes");
    expect(core).toHaveBeenCalledTimes(1);
    const [caller, workspace] = core.mock.calls[0];
    expect(caller.userId).toBe("user-1");
    expect(workspace.activeWorkspaceId).toBe("org-A");
    expect(workspace.workspaces).toHaveLength(2);
  });

  it("employer role gone, engagement kept (company-not-owned) → false: no switch into 'unavailable'", async () => {
    core.mockResolvedValue({ kind: "unavailable", reason: "company-not-owned", activeWorkspaceName: "A" });
    expect(await wouldBillForOrganization("org-A")).toBe("no");
  });

  it("not a member → false", async () => {
    core.mockResolvedValue({ kind: "unavailable", reason: "not-a-member", activeWorkspaceName: null });
    expect(await wouldBillForOrganization("org-X")).toBe("no");
  });

  it("signed out → false, nothing resolved", async () => {
    state.user = null;
    expect(await wouldBillForOrganization("org-A")).toBe("no");
    expect(core).not.toHaveBeenCalled();
  });

  it("a membership read that FAILED (reason error) → unknown, never a denial (decision 0022)", async () => {
    core.mockResolvedValue({ kind: "unavailable", reason: "error", activeWorkspaceName: "A" });
    expect(await wouldBillForOrganization("org-A")).toBe("unknown");
  });

  it("not-a-member from an incomplete membership list → unknown", async () => {
    state.membershipsComplete = false;
    core.mockResolvedValue({ kind: "unavailable", reason: "not-a-member", activeWorkspaceName: null });
    expect(await wouldBillForOrganization("org-X")).toBe("unknown");
  });

  it("the workspace read throws → unknown", async () => {
    state.workspaceThrows = true;
    expect(await wouldBillForOrganization("org-A")).toBe("unknown");
    expect(core).not.toHaveBeenCalled();
  });
});
