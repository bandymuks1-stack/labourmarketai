import { describe, expect, it } from "vitest";

import {
  NO_AUTHORITY,
  ROLES_THAT_GOVERN,
  ROLES_THAT_OPEN,
  activeOrganizationAuthority,
  authorityForWorkspace,
  operationalWritesNeedGrant,
  projectOrganizationAuthority,
  rolesForAccess,
  WORK_TOOLS_MANAGER_ROLES,
  reviewAuthorityForWorkspace,
  workToolsManagerSide,
  workspaceGovernsOrganization,
  workspaceOpensCompanySpace,
} from "./organization-authority";
import { PERSONAL_WORKSPACE_ID, type WorkspaceInfo } from "./organization-switch";

/**
 * READ authority split from EDIT authority — the pure projection, per role.
 *
 * The defect: `getOwnedCompanyById` admitted the creator and owner/admin
 * members only, so a MANAGER of the canonical organization was told "create
 * a company" on every door. The projection below is what the doors, the
 * pages, the role gate and the dispatcher now derive from.
 */

const ORG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function org(
  id: string,
  extra: Partial<
    Pick<WorkspaceInfo, "relationship" | "governanceRole" | "organizationType" | "companyType" | "engagementManages">
  > = {},
): WorkspaceInfo {
  return { id, name: `Org ${id.slice(0, 4)}`, kind: "organization", accentIndex: 0, ...extra };
}
const PERSONAL: WorkspaceInfo = { id: PERSONAL_WORKSPACE_ID, name: "", kind: "personal", accentIndex: 0 };

describe("projectOrganizationAuthority — one answer per role", () => {
  it("owner: opens, governs, operates, and the database accepts the writes", () => {
    expect(projectOrganizationAuthority({ role: "owner" })).toEqual({
      role: "owner",
      canOpen: true,
      canGovern: true,
      canOperate: true,
      sqlWritesGranted: true,
      canManageInvitations: true,
    });
  });

  it("admin: same as owner", () => {
    expect(projectOrganizationAuthority({ role: "admin" })).toMatchObject({
      canOpen: true,
      canGovern: true,
      canOperate: true,
      sqlWritesGranted: true,
      canManageInvitations: true,
    });
  });

  it("manager: OPENS and OPERATES, never governs — and the database accepts the operating writes", () => {
    const a = projectOrganizationAuthority({ role: "manager" });
    expect(a).toEqual({
      role: "manager",
      canOpen: true,
      canGovern: false,
      canOperate: true,
      sqlWritesGranted: true,
      // Owner direction 2026-09-24: invitations are never a job title.
      canManageInvitations: false,
    });
    // manager_projects_roster_rls_v1: projects select/insert/update and the
    // roster read admit manages_organization — no gap left to announce.
    expect(operationalWritesNeedGrant(a)).toBe(false);
  });

  it("external_manager: the same operational shape as manager", () => {
    expect(projectOrganizationAuthority({ role: "external_manager" })).toMatchObject({
      canOpen: true,
      canGovern: false,
      canOperate: true,
      sqlWritesGranted: true,
      canManageInvitations: false,
    });
  });

  it("no role the matrix lets operate is left refused by SQL (the notice renders for none)", () => {
    for (const role of ["owner", "admin", "manager", "external_manager", "member"]) {
      expect(operationalWritesNeedGrant(projectOrganizationAuthority({ role })), role).toBe(false);
    }
  });

  it("member: opens (directory, leave) and nothing else", () => {
    const a = projectOrganizationAuthority({ role: "member" });
    expect(a).toEqual({
      role: "member",
      canOpen: true,
      canGovern: false,
      canOperate: false,
      sqlWritesGranted: false,
      canManageInvitations: false,
    });
    // Nothing to grant: the matrix does not let a member operate either.
    expect(operationalWritesNeedGrant(a)).toBe(false);
  });

  it("no role: nothing — and an unknown role string is NOT a role", () => {
    expect(projectOrganizationAuthority({ role: null })).toEqual(NO_AUTHORITY);
    expect(projectOrganizationAuthority({})).toEqual(NO_AUTHORITY);
    expect(projectOrganizationAuthority({ role: "superuser" })).toEqual(NO_AUTHORITY);
    expect(projectOrganizationAuthority({ role: "employee" })).toEqual(NO_AUTHORITY);
  });

  it("the creator resolves as owner when no membership row names a role", () => {
    expect(projectOrganizationAuthority({ isCreator: true })).toMatchObject({
      role: "owner",
      canGovern: true,
      sqlWritesGranted: true,
      canManageInvitations: true,
    });
    // A creator who ALSO holds a manager row keeps governing (the creator
    // arm is owner-equivalent, exactly as the employer resolver treats it).
    expect(projectOrganizationAuthority({ role: "manager", isCreator: true })).toMatchObject({
      role: "manager",
      canGovern: true,
      sqlWritesGranted: true,
      canManageInvitations: true,
    });
  });

  it("invitation management: a per-person delegation, never a job title", () => {
    for (const role of ["manager", "external_manager", "member"]) {
      expect(projectOrganizationAuthority({ role }).canManageInvitations, role).toBe(false);
      expect(
        projectOrganizationAuthority({ role, invitationDelegate: true }).canManageInvitations,
        `${role} + delegation`,
      ).toBe(true);
    }
    // The delegation grants invitations and nothing else.
    expect(projectOrganizationAuthority({ role: "member", invitationDelegate: true })).toMatchObject({
      canGovern: false,
      canOperate: false,
      sqlWritesGranted: false,
      canManageInvitations: true,
    });
    // No role at all: a stray flag opens nothing.
    expect(projectOrganizationAuthority({ role: null, invitationDelegate: true })).toEqual(NO_AUTHORITY);
  });

  it("an ARCHIVED organization is not an operating workspace: no operating authority, owner included", () => {
    for (const role of ["owner", "admin", "manager", "member"]) {
      expect(projectOrganizationAuthority({ role, archived: true }), role).toEqual(NO_AUTHORITY);
    }
    expect(projectOrganizationAuthority({ isCreator: true, archived: true })).toEqual(NO_AUTHORITY);
  });

  it("owner and admin never need a grant", () => {
    for (const role of ROLES_THAT_GOVERN) {
      expect(operationalWritesNeedGrant(projectOrganizationAuthority({ role })), role).toBe(false);
    }
  });
});

describe("the role sets the by-id company read filters on", () => {
  it("govern = owner/admin (what owns_company accepts); open = every governance role", () => {
    expect([...rolesForAccess("govern")]).toEqual(["owner", "admin"]);
    expect([...rolesForAccess("open")]).toEqual([
      "owner",
      "admin",
      "manager",
      "external_manager",
      "member",
    ]);
    expect(ROLES_THAT_OPEN).toEqual(expect.arrayContaining([...ROLES_THAT_GOVERN]));
  });
});

describe("authorityForWorkspace — from the chip's own membership list", () => {
  it("a governance row carries its role", () => {
    expect(authorityForWorkspace(org(ORG_A, { governanceRole: "manager" })).role).toBe("manager");
    expect(authorityForWorkspace(org(ORG_A, { governanceRole: "member" })).canOpen).toBe(true);
    expect(authorityForWorkspace(org(ORG_A, { governanceRole: "member" })).canOperate).toBe(false);
  });

  it("an OWNED organization row is owner authority", () => {
    expect(authorityForWorkspace(org(ORG_A, { relationship: "owner" }))).toMatchObject({
      role: "owner",
      canGovern: true,
    });
  });

  it("a legacy engagement-manager row opens and operates (the manages_organization dual arm)", () => {
    expect(authorityForWorkspace(org(ORG_A, { relationship: "manager" }))).toMatchObject({
      role: "manager",
      canOpen: true,
      canGovern: false,
    });
  });

  it("an employee-only or unrelated row opens NOTHING (employment is not governance)", () => {
    expect(authorityForWorkspace(org(ORG_A, { relationship: "employee" }))).toEqual(NO_AUTHORITY);
    expect(authorityForWorkspace(org(ORG_A, { relationship: "other" }))).toEqual(NO_AUTHORITY);
    expect(authorityForWorkspace(org(ORG_A))).toEqual(NO_AUTHORITY);
    expect(authorityForWorkspace(PERSONAL)).toEqual(NO_AUTHORITY);
    expect(authorityForWorkspace(null)).toEqual(NO_AUTHORITY);
  });

  it("the governance role wins over a folded relationship label", () => {
    // `relationship` folds admin into "manager"; the row's own role decides.
    expect(
      authorityForWorkspace(org(ORG_A, { relationship: "manager", governanceRole: "admin" })).canGovern,
    ).toBe(true);
  });
});

describe("an agency is a company TYPE — the organization's type never narrows authority", () => {
  // Review P2 on #1859: the projection admits every owned-organization row
  // regardless of `organizationType`, so an agency-only owner is admitted to
  // the company space. That is the CONTRACT (the doors and
  // `actingRoleForWorkspace` fold an agency into the same governs
  // vocabulary), pinned here so it cannot drift back into the pre-#1859
  // `?notice=needs_company_role` refusal by accident.
  const AGENCY_OWNED = org(ORG_A, { relationship: "owner", organizationType: "agency" });
  const STAFFING_OWNED = org(ORG_A, {
    relationship: "owner",
    organizationType: "company",
    companyType: "staffing_agency",
  });

  it("POSITIVE: an agency-only owner has owner authority in their agency", () => {
    for (const row of [AGENCY_OWNED, STAFFING_OWNED]) {
      expect(authorityForWorkspace(row), row.organizationType).toMatchObject({
        role: "owner",
        canOpen: true,
        canGovern: true,
        canOperate: true,
        sqlWritesGranted: true,
      });
    }
    // The same answer as an owned `company` row — the type is not a filter.
    expect(authorityForWorkspace(AGENCY_OWNED)).toEqual(
      authorityForWorkspace(org(ORG_A, { relationship: "owner", organizationType: "company" })),
    );
    // `team` / `other` owned rows: identical (the constructor accepts every type).
    for (const organizationType of ["team", "other"] as const) {
      expect(
        authorityForWorkspace(org(ORG_A, { relationship: "owner", organizationType })).canOpen,
        organizationType,
      ).toBe(true);
    }
  });

  it("POSITIVE: an agency owner standing in their agency opens the company space", () => {
    const ctx = { workspaces: [PERSONAL, AGENCY_OWNED], activeWorkspaceId: ORG_A };
    expect(workspaceOpensCompanySpace(ctx)).toBe(true);
    expect(activeOrganizationAuthority(ctx)).toMatchObject({
      organizationId: ORG_A,
      authority: { role: "owner", canOpen: true, canGovern: true },
    });
    // A manager membership in an agency opens it too (the role, not the type).
    expect(
      workspaceOpensCompanySpace({
        workspaces: [PERSONAL, org(ORG_A, { governanceRole: "manager", organizationType: "agency" })],
        activeWorkspaceId: ORG_A,
      }),
    ).toBe(true);
  });

  it("NEGATIVE CONTROL: a worker whose only row is an employee engagement opens nothing", () => {
    // Employed by an agency (or a company): employment is not governance,
    // whatever the organization's type says.
    for (const organizationType of ["agency", "company", "team", "other"] as const) {
      const employee = org(ORG_A, { relationship: "employee", organizationType });
      expect(authorityForWorkspace(employee), organizationType).toEqual(NO_AUTHORITY);
      expect(
        workspaceOpensCompanySpace({ workspaces: [PERSONAL, employee], activeWorkspaceId: ORG_A }),
        organizationType,
      ).toBe(false);
    }
    // A staffing agency's employee, by company type: the same refusal.
    expect(
      authorityForWorkspace(
        org(ORG_A, { relationship: "employee", organizationType: "company", companyType: "staffing_agency" }),
      ),
    ).toEqual(NO_AUTHORITY);
    // And the agency owner's authority never leaks into the personal workspace.
    expect(
      workspaceOpensCompanySpace({
        workspaces: [PERSONAL, AGENCY_OWNED],
        activeWorkspaceId: PERSONAL_WORKSPACE_ID,
      }),
    ).toBe(false);
  });
});

describe("the company gate's membership arm — ACTIVE workspace only", () => {
  it("a manager standing in their organization opens the company space", () => {
    const ctx = {
      workspaces: [PERSONAL, org(ORG_A, { governanceRole: "manager" })],
      activeWorkspaceId: ORG_A,
    };
    expect(workspaceOpensCompanySpace(ctx)).toBe(true);
    expect(activeOrganizationAuthority(ctx)).toMatchObject({
      organizationId: ORG_A,
      authority: { role: "manager", canOpen: true },
    });
  });

  it("NEGATIVE: a member of ANOTHER organization does not open this one", () => {
    // The person holds a manager membership in A; the active pointer names
    // B, which is not in their list at all (a stale or foreign pointer).
    const ctx = {
      workspaces: [PERSONAL, org(ORG_A, { governanceRole: "manager" })],
      activeWorkspaceId: ORG_B,
    };
    expect(workspaceOpensCompanySpace(ctx)).toBe(false);
    expect(activeOrganizationAuthority(ctx)).toEqual({ organizationId: null, authority: NO_AUTHORITY });
  });

  it("NEGATIVE: membership elsewhere does not carry into an employee-only workspace", () => {
    // Manager of A, employee of B, standing in B: B opens nothing.
    const ctx = {
      workspaces: [
        PERSONAL,
        org(ORG_A, { governanceRole: "manager" }),
        org(ORG_B, { relationship: "employee" }),
      ],
      activeWorkspaceId: ORG_B,
    };
    expect(workspaceOpensCompanySpace(ctx)).toBe(false);
  });

  it("NEGATIVE: the personal workspace never opens the company space", () => {
    const ctx = {
      workspaces: [PERSONAL, org(ORG_A, { governanceRole: "owner" })],
      activeWorkspaceId: PERSONAL_WORKSPACE_ID,
    };
    expect(workspaceOpensCompanySpace(ctx)).toBe(false);
  });

  it("an empty list (failed or absent membership read) opens nothing", () => {
    expect(workspaceOpensCompanySpace({ workspaces: [], activeWorkspaceId: ORG_A })).toBe(false);
  });
});

describe("a named organization the person governs, whichever workspace is active", () => {
  it("a manager of A standing in B governs A, not B", () => {
    const ctx = {
      workspaces: [PERSONAL, org(ORG_A, { governanceRole: "manager" }), org(ORG_B, { relationship: "employee" })],
    };
    expect(workspaceGovernsOrganization(ctx, ORG_A)).toBe(true);
    expect(workspaceGovernsOrganization(ctx, ORG_A.toUpperCase())).toBe(true);
    expect(workspaceGovernsOrganization(ctx, ORG_B)).toBe(false);
  });

  it("NEGATIVE: not in the list, empty, or no id governs nothing", () => {
    expect(workspaceGovernsOrganization({ workspaces: [PERSONAL] }, ORG_A)).toBe(false);
    expect(workspaceGovernsOrganization({ workspaces: [] }, ORG_A)).toBe(false);
    expect(workspaceGovernsOrganization({ workspaces: [org(ORG_A, { governanceRole: "owner" })] }, null)).toBe(false);
  });
});

describe("the manager side of the work tools — ONE predicate (assets, leave, instructions)", () => {
  const standingIn = (active: string, ...orgs: WorkspaceInfo[]) => ({
    workspaces: [PERSONAL, ...orgs],
    activeWorkspaceId: active,
  });

  it("a company / agency stored role is on the manager side of the personal workspace, as before", () => {
    expect([...WORK_TOOLS_MANAGER_ROLES]).toEqual(["company", "agency"]);
    for (const role of ["company", "agency"]) {
      expect(workToolsManagerSide(role, standingIn(PERSONAL_WORKSPACE_ID))).toEqual({
        isManager: true,
        reviewsLeave: true,
        organizationId: null,
        managesActiveOrganization: false,
        governsActiveOrganization: false,
      });
    }
  });

  it("an invited manager (no company role) is on the manager side of the organization they stand in", () => {
    for (const governanceRole of ["manager", "external_manager"]) {
      expect(workToolsManagerSide("worker", standingIn(ORG_A, org(ORG_A, { governanceRole })))).toEqual({
        isManager: true,
        reviewsLeave: true,
        organizationId: ORG_A,
        managesActiveOrganization: true,
        governsActiveOrganization: false,
      });
    }
  });

  it("owner and admin also govern — the only people offered a team-level instruction", () => {
    for (const governanceRole of ["owner", "admin"]) {
      expect(workToolsManagerSide("worker", standingIn(ORG_A, org(ORG_A, { governanceRole })))).toMatchObject({
        isManager: true,
        governsActiveOrganization: true,
      });
    }
    expect(workToolsManagerSide(null, standingIn(ORG_A, org(ORG_A, { relationship: "owner" })))).toMatchObject({
      isManager: true,
      governsActiveOrganization: true,
    });
  });

  it("a MEMBER who also holds a managing engagement is admitted — `canOperate` alone misses them", () => {
    // SQL `manages_organization` admits either arm. The list keeps ONE row per
    // organization, here the member row, with the engagement arm carried on it.
    const row = org(ORG_A, { governanceRole: "member", relationship: "other", engagementManages: true });
    expect(authorityForWorkspace(row).canOperate).toBe(false);
    expect(reviewAuthorityForWorkspace(row)).toBe(true);
    expect(workToolsManagerSide("worker", standingIn(ORG_A, row))).toEqual({
      isManager: true,
      reviewsLeave: true,
      organizationId: ORG_A,
      managesActiveOrganization: true,
      governsActiveOrganization: false,
    });
  });

  it("an engagement-only manager is admitted; an employee whose other engagement manages is too", () => {
    expect(workToolsManagerSide("worker", standingIn(ORG_A, org(ORG_A, { relationship: "manager" }))).isManager).toBe(true);
    expect(
      workToolsManagerSide("worker", standingIn(ORG_A, org(ORG_A, { relationship: "employee", engagementManages: true })))
        .isManager,
    ).toBe(true);
  });

  it("NEGATIVE: a plain member and an employee stay on the worker view, with the organization still named", () => {
    for (const row of [
      org(ORG_A, { governanceRole: "member", relationship: "other" }),
      org(ORG_A, { relationship: "employee" }),
      org(ORG_A, { relationship: "other" }),
    ]) {
      expect(workToolsManagerSide("worker", standingIn(ORG_A, row))).toEqual({
        isManager: false,
        reviewsLeave: false,
        organizationId: ORG_A,
        managesActiveOrganization: false,
        governsActiveOrganization: false,
      });
    }
  });

  it("NEGATIVE: managing B opens nothing while standing in A, in the personal workspace, or on a stale pointer", () => {
    const managesB = org(ORG_B, { governanceRole: "manager", engagementManages: true });
    const memberOfA = org(ORG_A, { governanceRole: "member" });
    expect(workToolsManagerSide("worker", standingIn(ORG_A, memberOfA, managesB))).toMatchObject({
      isManager: false,
      organizationId: ORG_A,
    });
    expect(workToolsManagerSide("worker", standingIn(PERSONAL_WORKSPACE_ID, managesB))).toMatchObject({
      isManager: false,
      organizationId: null,
    });
    // The pointer names an organization that is not in the person's own list.
    expect(workToolsManagerSide("worker", standingIn(ORG_A, managesB))).toMatchObject({
      isManager: false,
      organizationId: null,
    });
    expect(workToolsManagerSide(undefined, { workspaces: [], activeWorkspaceId: ORG_A }).isManager).toBe(false);
  });

  it("a company role standing in an organization it does not manage is on that organization's worker side", () => {
    // They manage B: B's registry is one switch away, and A has none for them.
    const memberOfA = org(ORG_A, { governanceRole: "member" });
    const employeeOfA = org(ORG_A, { relationship: "employee" });
    for (const row of [memberOfA, employeeOfA]) {
      expect(workToolsManagerSide("company", standingIn(ORG_A, row, org(ORG_B, { relationship: "owner" })))).toMatchObject({
        isManager: false,
        reviewsLeave: true,
        organizationId: ORG_A,
      });
    }
  });

  it("the leave review is account-wide: managing ANY listed organization opens it from every workspace", () => {
    const managesB = org(ORG_B, { governanceRole: "manager" });
    const memberOfA = org(ORG_A, { governanceRole: "member" });
    for (const ctx of [standingIn(PERSONAL_WORKSPACE_ID, managesB), standingIn(ORG_A, memberOfA, managesB)]) {
      expect(workToolsManagerSide("worker", ctx)).toMatchObject({ isManager: false, reviewsLeave: true });
    }
    // NEGATIVE: working for organizations is not managing one.
    expect(workToolsManagerSide("worker", standingIn(ORG_A, memberOfA, org(ORG_B, { relationship: "employee" }))).reviewsLeave).toBe(false);
    expect(workToolsManagerSide("worker", standingIn(PERSONAL_WORKSPACE_ID)).reviewsLeave).toBe(false);
  });

  it("a manager of A and B is scoped to the one they stand in", () => {
    const both = [org(ORG_A, { governanceRole: "manager" }), org(ORG_B, { governanceRole: "owner" })];
    expect(workToolsManagerSide("worker", standingIn(ORG_A, ...both))).toMatchObject({
      organizationId: ORG_A,
      governsActiveOrganization: false,
    });
    expect(workToolsManagerSide("worker", standingIn(ORG_B, ...both))).toMatchObject({
      organizationId: ORG_B,
      governsActiveOrganization: true,
    });
  });
});
