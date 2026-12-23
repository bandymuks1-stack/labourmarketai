"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { PERSONAL_WORKSPACE_ID } from "@/lib/company/organization-switch";
import { gatePlanCap } from "@/lib/billing/plan-caps-gate";
import { planCapRefusal, type PlanCapRefusal } from "@/lib/billing/plan-caps-core";
import {
  MEMBERSHIP_ROLES,
  acceptMembership,
  cancelMembershipInvite,
  changeMembershipRole,
  declineMembership,
  inviteMembership,
  leaveOrganization,
  listMyMembershipInvitations,
  revokeMembership,
  setMembershipInvitationManager,
  type MembershipCommandOutcome,
  type MembershipCommandResult,
  type MembershipRole,
} from "./memberships";
import { displayedWorkspaceOf, refuseStaleWorkspace } from "@/lib/company/stale-workspace";

/**
 * M-P0-4 Slice 2 — membership server actions.
 *
 * §11 doctrine: every mutation derives the authenticated actor (auth.uid()
 * inside the SECURITY DEFINER command), the TARGET ORGANIZATION (the
 * membership-validated ACTIVE WORKSPACE — never a client field), the actor's
 * current role (the command reads it from the membership truth) and the
 * target membership state (the command reads the row). The only client
 * inputs are the invitee email, the requested role (validated against the
 * closed vocabulary server-side AND SQL-side) and — for per-row commands —
 * a membership id that must belong to the active workspace's organization
 * (verified with an RLS-scoped read before the command runs; the command
 * re-derives all authority anyway, so a forged id can only fail).
 *
 * accept/decline are the INVITEE's own actions: they need no workspace (a
 * person accepts from their Personal context) — the command only ever acts
 * on rows addressed to the caller.
 */

export type MembershipActionState =
  | { ok: true; outcome: MembershipCommandOutcome }
  | {
      ok: false;
      code:
        | "no_workspace"
        | "needs_migration"
        | "invalid"
        | MembershipCommandOutcome
        | "error";
      message?: string;
    }
  /** The organization's plan has no seat left (FN-7.15). Nothing was written. */
  | ({ ok: false } & PlanCapRefusal);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

/** The membership-validated active ORGANIZATION workspace, or null. */
async function activeOrganizationId(): Promise<string | null> {
  // The ONE session resolution the chip renders — its identity default is read
  // from the session profile inside it.
  const workspace = await getWorkspaceContext();
  const activeId = workspace.activeWorkspaceId;
  if (activeId === PERSONAL_WORKSPACE_ID) return null;
  const active = workspace.workspaces.find(
    (w) => w.kind === "organization" && w.id === activeId,
  );
  return active ? active.id : null;
}

/** True when the membership row exists in THIS organization for the caller's
 *  RLS view — binds per-row commands to the selected workspace. */
async function membershipBelongsToOrg(
  membershipId: string,
  organizationId: string,
): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await asAny(supabase)
    .from("company_memberships")
    .select("id")
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .limit(1);
  if (error) return false;
  return ((data ?? []) as unknown[]).length === 1;
}

function mapResult(r: MembershipCommandResult): MembershipActionState {
  if (r.kind === "needs-migration") return { ok: false, code: "needs_migration" };
  if (r.kind === "error") return { ok: false, code: "error" };
  const SUCCESS: readonly MembershipCommandOutcome[] = [
    "invited",
    "accepted",
    "declined",
    "cancelled",
    "role_changed",
    "revoked",
    "left",
    "unchanged",
    "granted",
    "withdrawn",
  ];
  return SUCCESS.includes(r.outcome)
    ? { ok: true, outcome: r.outcome }
    : { ok: false, code: r.outcome };
}

function parseRole(value: unknown): MembershipRole | null {
  const raw = String(value ?? "").trim();
  return (MEMBERSHIP_ROLES as readonly string[]).includes(raw)
    ? (raw as MembershipRole)
    : null;
}

export async function inviteMembershipAction(
  _prev: MembershipActionState | null,
  formData: FormData,
): Promise<MembershipActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const email = String(formData.get("email") ?? "").trim();
  const role = parseRole(formData.get("role"));
  if (email === "" || role === null) return { ok: false, code: "invalid" };

  const orgId = await activeOrganizationId();
  if (!orgId) return { ok: false, code: "no_workspace" };

  // FN-7.15: a pending invitation holds a seat, so the plan's user cap is
  // checked BEFORE the invitation is written (active + invited < cap).
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "no_workspace" };
  const seat = await gatePlanCap({ supabase, userId: user.id, organizationId: orgId }, "organization_users", {
    memberStage: "invite",
  });
  if (!seat.allowed) return { ok: false, ...planCapRefusal(seat) };

  const r = await inviteMembership(orgId, email, role);
  const state = mapResult(r);
  if (state.ok) revalidatePath("/", "layout");
  return state;
}

export async function acceptMembershipAction(
  _prev: MembershipActionState | null,
  formData: FormData,
): Promise<MembershipActionState> {
  const membershipId = String(formData.get("membershipId") ?? "").trim();
  if (membershipId === "") return { ok: false, code: "invalid" };

  // FN-7.15: accepting turns a held seat into an active one. An organization
  // that moved to a smaller plan after inviting (a downgrade) keeps everyone
  // already active; only this NEW activation is refused while active >= cap.
  // The organization is the one the caller's OWN invitation names — an id the
  // caller cannot choose (the invitations read returns only rows addressed to
  // them). Not found here = the accept command answers it as before.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    const mine = await listMyMembershipInvitations();
    const invitation = mine.kind === "ok" ? mine.invitations.find((i) => i.membershipId === membershipId) : undefined;
    if (invitation) {
      const seat = await gatePlanCap(
        { supabase, userId: user.id, organizationId: invitation.organizationId },
        "organization_users",
        { memberStage: "accept", countWithServiceRole: true },
      );
      if (!seat.allowed) return { ok: false, ...planCapRefusal(seat) };
    }
  }

  const state = mapResult(await acceptMembership(membershipId));
  if (state.ok) revalidatePath("/", "layout");
  return state;
}

export async function declineMembershipAction(
  _prev: MembershipActionState | null,
  formData: FormData,
): Promise<MembershipActionState> {
  const membershipId = String(formData.get("membershipId") ?? "").trim();
  if (membershipId === "") return { ok: false, code: "invalid" };
  const state = mapResult(await declineMembership(membershipId));
  if (state.ok) revalidatePath("/", "layout");
  return state;
}

export async function cancelMembershipInviteAction(
  _prev: MembershipActionState | null,
  formData: FormData,
): Promise<MembershipActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const membershipId = String(formData.get("membershipId") ?? "").trim();
  if (membershipId === "") return { ok: false, code: "invalid" };

  const orgId = await activeOrganizationId();
  if (!orgId) return { ok: false, code: "no_workspace" };
  if (!(await membershipBelongsToOrg(membershipId, orgId))) {
    return { ok: false, code: "not_found" };
  }

  const state = mapResult(await cancelMembershipInvite(membershipId));
  if (state.ok) revalidatePath("/", "layout");
  return state;
}

export async function changeMembershipRoleAction(
  _prev: MembershipActionState | null,
  formData: FormData,
): Promise<MembershipActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const membershipId = String(formData.get("membershipId") ?? "").trim();
  const role = parseRole(formData.get("role"));
  if (membershipId === "" || role === null) return { ok: false, code: "invalid" };

  const orgId = await activeOrganizationId();
  if (!orgId) return { ok: false, code: "no_workspace" };
  if (!(await membershipBelongsToOrg(membershipId, orgId))) {
    return { ok: false, code: "not_found" };
  }

  const state = mapResult(await changeMembershipRole(membershipId, role));
  if (state.ok) revalidatePath("/", "layout");
  return state;
}

/** Owner/admin grants or withdraws invitation management for one member of
 *  the ACTIVE workspace's organization (owner direction 2026-09-24). */
export async function setMembershipInvitationManagerAction(
  _prev: MembershipActionState | null,
  formData: FormData,
): Promise<MembershipActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const membershipId = String(formData.get("membershipId") ?? "").trim();
  const enabledRaw = String(formData.get("enabled") ?? "");
  if (membershipId === "" || (enabledRaw !== "true" && enabledRaw !== "false")) {
    return { ok: false, code: "invalid" };
  }

  const orgId = await activeOrganizationId();
  if (!orgId) return { ok: false, code: "no_workspace" };
  if (!(await membershipBelongsToOrg(membershipId, orgId))) {
    return { ok: false, code: "not_found" };
  }

  const state = mapResult(
    await setMembershipInvitationManager(membershipId, enabledRaw === "true"),
  );
  if (state.ok) revalidatePath("/", "layout");
  return state;
}

export async function revokeMembershipAction(
  _prev: MembershipActionState | null,
  formData: FormData,
): Promise<MembershipActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const membershipId = String(formData.get("membershipId") ?? "").trim();
  if (membershipId === "") return { ok: false, code: "invalid" };

  const orgId = await activeOrganizationId();
  if (!orgId) return { ok: false, code: "no_workspace" };
  if (!(await membershipBelongsToOrg(membershipId, orgId))) {
    return { ok: false, code: "not_found" };
  }

  const state = mapResult(await revokeMembership(membershipId));
  if (state.ok) revalidatePath("/", "layout");
  return state;
}

export async function leaveOrganizationAction(
  _prev: MembershipActionState | null,
  _formData: FormData,
): Promise<MembershipActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(_formData));
  const orgId = await activeOrganizationId();
  if (!orgId) return { ok: false, code: "no_workspace" };
  const state = mapResult(await leaveOrganization(orgId));
  if (state.ok) revalidatePath("/", "layout");
  return state;
}
