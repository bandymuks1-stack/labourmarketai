import { text } from "node:stream/consumers";
import { prerenderToNodeStream } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => ({
  workspace: vi.fn(),
  invitations: vi.fn(),
  capabilities: vi.fn(),
  roles: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/company/managed-organizations", () => ({ getInvitationOrganizations: read.invitations }));
vi.mock("@/components/layouts/nav-auth-ctas", () => ({ useSignedInHint: () => true }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: "a",
  getPathname: ({ href, locale }: { href: string; locale: string }) => `/${locale}${href}`,
}));
vi.mock("next-intl", () => ({ useLocale: () => "lt" }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "lt",
  getTranslations: async () => Object.assign((key: string) => key, { has: () => false }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) } }),
}));
vi.mock("@/lib/auth/profile-roles", () => ({ readActiveRoleRows: read.roles }));
vi.mock("@/lib/company/active-organization", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/company/active-organization")>(),
  getWorkspaceContext: read.workspace,
}));
vi.mock("@/lib/organizations/capability-read", () => ({ readOrganizationCapabilities: read.capabilities }));

import { SignedInGoalNavigation } from "@/components/navigation/signed-in-goal-navigation";
import { workerInviteHref } from "@/lib/navigation/work-areas";
import { loadGoalAdmission } from "@/lib/navigation/signed-in-goals-server";
import { signedInGoals } from "@/lib/navigation/signed-in-goals";

beforeEach(() => {
  vi.resetAllMocks();
  read.invitations.mockResolvedValue([]);
  read.roles.mockResolvedValue([{ role: "agency" }]);
  read.capabilities.mockResolvedValue(["training_provider", "workforce_provider"]);
});

const active = { id: "active", kind: "organization", organizationType: "company", relationship: "owner", companyBound: true };
const other = { id: "other", kind: "organization", organizationType: "agency", name: "Other" };

describe("category functions follow the active workspace's canonical authority", () => {
  it("reuses one capability read for staffing, education and the active organization's invitation", async () => {
    read.workspace.mockResolvedValue({ activeWorkspaceId: "active", workspaces: [other, active] });
    const admission = await loadGoalAdmission("workers");
    expect(admission).toMatchObject({ opensCompanySpace: true, operatesAgency: true, education: true, invitationOrganizationId: "active" });
    expect(read.capabilities.mock.calls).toEqual([["active"]]);
    const functions = signedInGoals(admission).flatMap((g) => g.functions);
    expect(functions.find((f) => f.id === "invite-worker")?.href).toBe("/dashboard/network?invite=1&type=join_as_employee&org=active");
    expect(functions.find((f) => f.id === "invite-learner")?.href).toBe("/dashboard/network?invite=1&type=join_organization&org=active&relationship=student");
  });

  it.each(["personal", "revoked"])("a %s pointer and a held agency role cannot expose another organization's operations", async (activeWorkspaceId) => {
    read.workspace.mockResolvedValue({ activeWorkspaceId, workspaces: [other, active] });
    const admission = await loadGoalAdmission("workers");
    expect(admission).toMatchObject({ opensCompanySpace: false, operatesAgency: false, education: false });
    expect(admission.invitationOrganizationId).toBeUndefined();
    expect(read.capabilities).not.toHaveBeenCalled();
  });

  it.each([true, false])("only a grant for the current school opens employee and learner forms (delegated %s)", async (delegated) => {
    read.workspace.mockResolvedValue({
      activeWorkspaceId: "active",
      workspaces: [other, { ...active, governanceRole: "member", relationship: "other" }],
    });
    read.invitations.mockResolvedValue(delegated ? [other, active] : [other]);
    for (const [goal, cardId, expectedHref] of [
      ["workers", "invite-worker", workerInviteHref(active.id)],
      ["partners", "invite-learner", "/dashboard/network?invite=1&type=join_organization&org=active&relationship=student"],
    ] as const) {
      const { prelude } = await prerenderToNodeStream(await SignedInGoalNavigation({ selectedGoal: goal }));
      const html = await text(prelude);
      expect(html.includes(`data-card-id="${cardId}"`)).toBe(delegated);
      expect(html.includes(`href="${expectedHref.replaceAll("&", "&amp;")}"`)).toBe(delegated);
      expect(html).not.toContain("org=other");
      expect(html).not.toContain('href="/dashboard/company/education"');
    }
  });

  it("fails closed on an unanswered delegation and skips this read on other categories", async () => {
    read.workspace.mockResolvedValue({ activeWorkspaceId: "active", workspaces: [{ ...active, governanceRole: "member" }] });
    read.invitations.mockRejectedValue(new Error("unavailable"));
    expect((await loadGoalAdmission("partners")).invitationOrganizationId).toBeUndefined();
    await loadGoalAdmission("work");
    expect(read.invitations).toHaveBeenCalledTimes(1);
  });

  it("an unbound agency keeps its setup entry but cannot open staffing operations", async () => {
    read.workspace.mockResolvedValue({ activeWorkspaceId: "active", workspaces: [{ ...active, companyBound: false }] });
    const { prelude } = await prerenderToNodeStream(await SignedInGoalNavigation({ selectedGoal: "agencies" }));
    const html = await text(prelude);
    expect(html).toContain('data-card-id="setUpAgency"');
    expect(html).not.toContain('data-card-id="agency-roster"');
    expect(html).not.toContain('data-card-id="agency-offer"');
  });

  it("an ordinary member sees neither the governed institution nor its operator or invitation cards", async () => {
    read.workspace.mockResolvedValue({
      activeWorkspaceId: "active",
      workspaces: [{ ...active, governanceRole: "member", relationship: "other" }],
    });
    const admission = await loadGoalAdmission("workers");
    expect(admission).toMatchObject({ opensCompanySpace: true, education: true, canOpenEducation: false, operatesAgency: false });
    expect(admission.invitationOrganizationId).toBeUndefined();
  });
});
