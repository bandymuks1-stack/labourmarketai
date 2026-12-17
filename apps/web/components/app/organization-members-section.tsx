"use client";

import { PlanCapRefusal } from "@/components/app/plan-cap-refusal";
import { useActionState } from "react";

import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Link } from "@/lib/i18n/navigation";
import {
  cancelMembershipInviteAction,
  changeMembershipRoleAction,
  inviteMembershipAction,
  leaveOrganizationAction,
  revokeMembershipAction,
  setMembershipInvitationManagerAction,
  type MembershipActionState,
} from "@/lib/company/membership-actions";
import type {
  MembershipRole,
  OrganizationMember,
} from "@/lib/company/memberships";
import { DisplayedWorkspaceField } from "@/components/app/workspace/displayed-workspace-field";

/**
 * M-P0-4 Slice 2 — governance member directory of the ACTIVE workspace.
 *
 * Role-distinct controls (doctrine, actor matrix §14):
 *   owner        → invite any role, change roles, revoke, cancel invites;
 *   admin        → same, minus anything that touches owner rows or grants
 *                  owner (the commands refuse it server-side; the UI simply
 *                  does not render those controls — no fake buttons);
 *   manager / external_manager / member → read-only directory + "leave".
 *
 * Invitation management (owner direction 2026-09-24) is a PER-PERSON grant,
 * never a job title: owner and admin see, on every active member who is not
 * owner/admin, one control that grants or withdraws it
 * (`membership_set_invitation_manager_v1`, audited). A member who holds it
 * carries a badge everyone in the directory can read.
 *
 * Every mutation is a server action bound to the active workspace; the
 * SECURITY DEFINER commands re-derive all authority. No client-side
 * membership writes exist anywhere.
 */

export type MembersSectionLabels = {
  readonly heading: string;
  readonly explainer: string;
  readonly roleLabels: Record<MembershipRole, string>;
  readonly statusInvited: string;
  readonly inviteHeading: string;
  readonly inviteEmail: string;
  readonly inviteRole: string;
  readonly inviteSubmit: string;
  readonly cancelInvite: string;
  readonly revoke: string;
  readonly leave: string;
  /** Badge: the owner delegated invitation management to this member. */
  readonly managesInvitations: string;
  /** Owner/admin control: grant / withdraw invitation management. */
  readonly grantInvitations: string;
  readonly withdrawInvitations: string;
  /** Shown under a `no_such_user` refusal: what the person CAN do instead. */
  readonly noAccountHint: string;
  readonly noAccountCta: string;
  readonly outcomes: Record<string, string>;
};

/**
 * Where a person WITHOUT an account is invited: the canonical invite panel,
 * opened on arrival with "join my organisation" pre-selected. A membership
 * role needs an existing account (the command answers `no_such_user`); before
 * 2026-10-24 that refusal was the only thing shown — a dead end next to a
 * working invitation link one page away (local UX review, row 1.9).
 */
export const NO_ACCOUNT_INVITE_HREF =
  "/dashboard/network?invite=1&type=join_organization#network-invite";

/** The same door, bound to the organization the membership invite was for —
 *  an administrator of several organizations must not land on another one
 *  (the invite panel otherwise preselects the first organization). */
export function noAccountInviteHref(organizationId: string | null): string {
  if (!organizationId) return NO_ACCOUNT_INVITE_HREF;
  return `/dashboard/network?invite=1&type=join_organization&org=${encodeURIComponent(organizationId)}#network-invite`;
}

function outcomeText(
  labels: MembersSectionLabels,
  state: MembershipActionState | null,
): string | null {
  if (!state) return null;
  // The plan-cap refusal has its own sentence and link (PlanCapRefusal).
  if (!state.ok && state.code === "over_plan_cap") return null;
  const key = state.ok ? state.outcome : state.code;
  return labels.outcomes[key] ?? labels.outcomes.error ?? null;
}

const ASSIGNABLE: readonly MembershipRole[] = [
  "owner",
  "admin",
  "manager",
  "external_manager",
  "member",
];

export function OrganizationMembersSection({
  members,
  myRole,
  myProfileId,
  organizationId,
  labels,
}: {
  members: readonly OrganizationMember[];
  /** The organization these members belong to (the active workspace). */
  organizationId: string | null;
  myRole: MembershipRole | null;
  myProfileId: string;
  labels: MembersSectionLabels;
}) {
  const canAdminister = myRole === "owner" || myRole === "admin";
  const inviteRoles =
    myRole === "owner" ? ASSIGNABLE : ASSIGNABLE.filter((r) => r !== "owner");

  const [inviteState, inviteAction, invitePending] = useActionState<
    MembershipActionState | null,
    FormData
  >(inviteMembershipAction, null);
  const [rowState, rowAction, rowPending] = useActionState<
    MembershipActionState | null,
    FormData
  >(
    async (prev, formData) => {
      const intent = String(formData.get("intent") ?? "");
      if (intent === "cancel") return cancelMembershipInviteAction(prev, formData);
      if (intent === "revoke") return revokeMembershipAction(prev, formData);
      if (intent === "role") return changeMembershipRoleAction(prev, formData);
      if (intent === "leave") return leaveOrganizationAction(prev, formData);
      if (intent === "invitations") return setMembershipInvitationManagerAction(prev, formData);
      return { ok: false, code: "invalid" };
    },
    null,
  );

  const inviteMessage = outcomeText(labels, inviteState);
  const rowMessage = outcomeText(labels, rowState);

  return (
    <Card compact>
      <div
        className="flex flex-col gap-4"
        data-testid="org-members-section"
      >
        <header className="flex flex-col gap-1">
          <h2 className="font-display text-lg font-semibold text-text-primary">
            {labels.heading}
          </h2>
          <p className="text-xs leading-relaxed text-text-secondary">
            {labels.explainer}
          </p>
        </header>

        <ul className="flex flex-col gap-2" data-testid="org-members-list">
          {members.map((m) => {
            const isSelf = m.profileId === myProfileId;
            const adminCanTouch =
              myRole === "owner" ||
              (myRole === "admin" && m.role !== "owner" && m.role !== "admin");
            return (
              <li
                key={m.membershipId}
                className="flex flex-wrap items-center gap-2 text-sm"
                data-testid={`org-member-row-${m.membershipId}`}
              >
                <span className="text-text-primary">
                  {m.fullName || m.email || m.profileId.slice(0, 8)}
                </span>
                <span
                  className="rounded-sm border border-ink-500 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-secondary"
                  data-testid={`org-member-role-${m.membershipId}`}
                >
                  {labels.roleLabels[m.role]}
                </span>
                {m.status === "invited" && (
                  <span
                    className="rounded bg-state-warning/20 px-2 py-0.5 text-xs text-state-warning"
                    data-testid={`org-member-invited-${m.membershipId}`}
                  >
                    {labels.statusInvited}
                  </span>
                )}
                {m.status === "active" && m.managesInvitations && (
                  <span
                    className="rounded-sm border border-brand-blue/40 px-2 py-0.5 text-xs text-brand-blue"
                    data-testid={`org-member-manages-invitations-${m.membershipId}`}
                  >
                    {labels.managesInvitations}
                  </span>
                )}

                {canAdminister && m.status === "invited" && adminCanTouch && (
                  <form action={rowAction}>
                    <DisplayedWorkspaceField />
                    <input type="hidden" name="intent" value="cancel" />
                    <input type="hidden" name="membershipId" value={m.membershipId} />
                    <Button
                      type="submit"
                      variant="ghost"
                      size="sm"
                      disabled={rowPending}
                      className="min-h-11"
                      data-testid={`org-member-cancel-${m.membershipId}`}
                    >
                      {labels.cancelInvite}
                    </Button>
                  </form>
                )}

                {canAdminister && m.status === "active" && !isSelf && adminCanTouch && (
                  <>
                    <form action={rowAction} className="flex items-center gap-1">
                      <DisplayedWorkspaceField />
                      <input type="hidden" name="intent" value="role" />
                      <input type="hidden" name="membershipId" value={m.membershipId} />
                      <label className="sr-only" htmlFor={`role-${m.membershipId}`}>
                        {labels.inviteRole}
                      </label>
                      <Select
                        id={`role-${m.membershipId}`}
                        name="role"
                        defaultValue={m.role}
                        className="w-auto max-sm:min-h-11 max-sm:text-base"
                        data-testid={`org-member-role-select-${m.membershipId}`}
                      >
                        {inviteRoles.map((r) => (
                          <option key={r} value={r}>
                            {labels.roleLabels[r]}
                          </option>
                        ))}
                      </Select>
                      <Button
                        type="submit"
                        variant="secondary"
                        size="sm"
                        disabled={rowPending}
                        className="min-h-11"
                        data-testid={`org-member-role-save-${m.membershipId}`}
                      >
                        OK
                      </Button>
                    </form>
                    {m.role !== "owner" && m.role !== "admin" && (
                      <form action={rowAction}>
                        <DisplayedWorkspaceField />
                        <input type="hidden" name="intent" value="invitations" />
                        <input type="hidden" name="membershipId" value={m.membershipId} />
                        <input
                          type="hidden"
                          name="enabled"
                          value={m.managesInvitations ? "false" : "true"}
                        />
                        <Button
                          type="submit"
                          variant="ghost"
                          size="sm"
                          disabled={rowPending}
                          className="min-h-11"
                          data-testid={`org-member-invitations-${m.membershipId}`}
                        >
                          {m.managesInvitations
                            ? labels.withdrawInvitations
                            : labels.grantInvitations}
                        </Button>
                      </form>
                    )}
                    <form action={rowAction}>
                      <DisplayedWorkspaceField />
                      <input type="hidden" name="intent" value="revoke" />
                      <input type="hidden" name="membershipId" value={m.membershipId} />
                      <Button
                        type="submit"
                        variant="ghost"
                        size="sm"
                        disabled={rowPending}
                        className="min-h-11 !text-state-danger"
                        data-testid={`org-member-revoke-${m.membershipId}`}
                      >
                        {labels.revoke}
                      </Button>
                    </form>
                  </>
                )}

                {isSelf && m.status === "active" && (
                  <form action={rowAction}>
                    <DisplayedWorkspaceField />
                    <input type="hidden" name="intent" value="leave" />
                    <Button
                      type="submit"
                      variant="ghost"
                      size="sm"
                      disabled={rowPending}
                      className="min-h-11"
                      data-testid="org-member-leave"
                    >
                      {labels.leave}
                    </Button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
        {rowMessage && (
          <p
            className="text-xs text-text-secondary"
            role="status"
            data-testid="org-members-row-result"
          >
            {rowMessage}
          </p>
        )}

        {canAdminister && (
          <form
            action={inviteAction}
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            data-testid="org-members-invite-form"
          >
            <DisplayedWorkspaceField />
            <div className="flex flex-1 flex-col gap-1">
              <label
                className="text-xs text-text-muted"
                htmlFor="membership-invite-email"
              >
                {labels.inviteEmail}
              </label>
              <Input
                id="membership-invite-email"
                name="email"
                type="email"
                required
                className="max-sm:min-h-11 max-sm:text-base"
                data-testid="org-members-invite-email"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label
                className="text-xs text-text-muted"
                htmlFor="membership-invite-role"
              >
                {labels.inviteRole}
              </label>
              <Select
                id="membership-invite-role"
                name="role"
                defaultValue="member"
                className="max-sm:min-h-11 max-sm:text-base"
                data-testid="org-members-invite-role"
              >
                {inviteRoles.map((r) => (
                  <option key={r} value={r}>
                    {labels.roleLabels[r]}
                  </option>
                ))}
              </Select>
            </div>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={invitePending}
              className="min-h-11"
              data-testid="org-members-invite-submit"
            >
              {labels.inviteSubmit}
            </Button>
          </form>
        )}
        {inviteMessage && (
          <p
            className="text-xs text-text-secondary"
            role="status"
            data-testid="org-members-invite-result"
          >
            {inviteMessage}
          </p>
        )}
        {inviteState && !inviteState.ok && inviteState.code === "over_plan_cap" ? (
          <PlanCapRefusal refusal={inviteState} workspaceId={organizationId} testId="org-members-invite-plan-cap" />
        ) : null}
        {inviteState && !inviteState.ok && inviteState.code === "no_such_user" ? (
          <div
            className="flex flex-col gap-2 rounded-md border border-brand-blue/40 bg-brand-blue/5 p-3"
            data-testid="org-members-invite-no-account"
          >
            <p className="text-xs leading-relaxed text-text-secondary">
              {labels.noAccountHint}
            </p>
            <Link
              href={noAccountInviteHref(organizationId) as "/dashboard"}
              className="inline-flex min-h-11 w-fit items-center rounded-md border border-brand-blue/40 px-4 text-sm font-medium text-brand-blue transition-colors hover:bg-brand-blue/10"
              data-testid="org-members-invite-no-account-cta"
            >
              {labels.noAccountCta} →
            </Link>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
