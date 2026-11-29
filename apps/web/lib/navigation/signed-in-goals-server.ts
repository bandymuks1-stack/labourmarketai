import "server-only";

import { readActiveRoleRows } from "@/lib/auth/profile-roles";
import { getWorkspaceContext, governedActiveOrganizationId } from "@/lib/company/active-organization";
import { actsAsAgency } from "@/lib/company/agency-capability";
import { getInvitationOrganizations } from "@/lib/company/managed-organizations";
import type { PublicIntentId } from "@/lib/navigation/public-intents";
import { activeOrganizationAuthority } from "@/lib/company/organization-authority";
import type { GoalAdmission } from "@/lib/navigation/signed-in-goals";
import { EDUCATION_ROLE } from "@/lib/organizations/capabilities";
import { readOrganizationCapabilities } from "@/lib/organizations/capability-read";
import { createClient } from "@/lib/supabase/server";

/**
 * The facts the signed-in goals are admitted on (CAROUSEL_NAVIGATION_SPEC N4),
 * read through the SAME request-cached readers the dashboard layout's gate
 * already ran for this request (`readActiveRoleRows`, `getWorkspaceContext`),
 * so it can never disagree with the gate. The education capability is the
 * organization doors' own rule (`training_provider`); an unreadable list
 * answers "no education area" — the area is then reached through its door.
 *
 * A signed-out caller holds nothing. A roles read that never answered throws
 * (the reader's own rule) — an unknown role state is never drawn as a
 * confident set of cards.
 */
export async function loadGoalAdmission(goal?: PublicIntentId): Promise<GoalAdmission> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { heldRoles: [], opensCompanySpace: false, education: false };
  const [roleRows, workspace] = await Promise.all([
    readActiveRoleRows(supabase, user.id),
    getWorkspaceContext(),
  ]);
  const { authority, organizationId } = activeOrganizationAuthority(workspace);
  const opensCompanySpace = authority.canOpen;
  const active = workspace.workspaces.find(
    (w) => w.kind === "organization" && w.id === workspace.activeWorkspaceId,
  );
  const capabilities = opensCompanySpace && active
    ? await readOrganizationCapabilities(active.id).catch(() => [])
    : [];
  const education = capabilities.includes(EDUCATION_ROLE);
  const educationOrg = active && education ? governedActiveOrganizationId({
    activeOrganization: {
      ...active,
      organizationType: active.organizationType ?? "other",
      relationship: active.relationship ?? "other",
    },
  }) : null;
  const offersInvitation = goal === undefined || goal === "workers" || (goal === "partners" && education);
  let invitationOrganizationId: string | undefined;
  if (offersInvitation && opensCompanySpace && organizationId) {
    // The workspace role covers owners/admins. The invite panel's own reader
    // also knows per-member delegation, including institutions without a company.
    const mayInvite = authority.canManageInvitations || (await getInvitationOrganizations().catch(() => []))
      .some((organization) => organization.id === organizationId);
    if (mayInvite) invitationOrganizationId = organizationId;
  }
  return {
    heldRoles: roleRows.map((r) => r.role),
    opensCompanySpace,
    education,
    canOpenEducation: Boolean(educationOrg && educationOrg === organizationId),
    operatesAgency: active?.companyBound === true && authority.canOperate && actsAsAgency(active.companyType, capabilities),
    invitationOrganizationId,
  };
}
