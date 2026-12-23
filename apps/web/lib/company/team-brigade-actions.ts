"use server";

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { createAndSendInvitations, resendInvitationAction } from "@/lib/invitations/actions";
import {
  createTeamBrigade,
  disbandTeamBrigade,
  getTeamBrigadesData,
  lookupLinkedWorkerEmail,
  setTeamMemberRole,
  type CreateTeamOutcome,
  type DisbandTeamOutcome,
  type SetTeamMemberRoleOutcome,
  type TeamAvailabilityStatus,
  type TeamBrigade,
  type TeamMemberRole,
} from "./team-brigades";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { refuseStaleWorkspace } from "@/lib/company/stale-workspace";
import { parseEmailList } from "@/lib/invitations/model";
import { switchActiveWorkspaceCore } from "@/lib/company/workspace-switch-core";
import { PERSONAL_WORKSPACE_ID } from "@/lib/company/organization-switch";

/**
 * Server actions for the company-room team/brigade panel (§8.3 + Trust
 * Connect Teams v1).
 *
 * CONSENT RULE (wagon gap 1): owner-initiated team membership goes through a
 * canonical `join_team` INVITATION (20260712200000) — the worker's own accept
 * creates the engagement, so the accept IS the consent. This surface has NO
 * direct membership write anymore; the previous direct-add path was a
 * consent bypass and was removed.
 *
 * Privacy: the invitee's email is looked up server-side from the already
 * RLS-visible company_workers link and handed to the canonical invitation
 * action; the email is never returned to the client. The invite LINK is
 * returned (by design since the 2026-10-11 walk) so the manager can hand it
 * over on a channel the platform does not deliver on.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

const RPC_NOT_FOUND_CODE = "42883";
const RELATION_NOT_FOUND_CODE = "42P01";

export async function createTeamAction(
  name: string,
  expectedWorkspaceId?: string,
): Promise<{ outcome: CreateTeamOutcome; teams?: readonly TeamBrigade[] }> {
  await refuseStaleWorkspace(expectedWorkspaceId);
  const { outcome } = await createTeamBrigade(name);
  // W14 mid-funnel: a team organization was really created (the org spine
  // gained a row). Entity type only — never the team name. Fire-and-forget.
  if (outcome === "created") {
    // KEEP THE OWNER WHERE THEY ARE (walk 2026-10-11): a sole-company owner
    // rode the "exactly one organization" default; the brigade is a second
    // organization, the default stopped applying, and the owner landed in the
    // personal space with every company page saying "no company profile".
    // Pin the organization workspace the brigade was created FROM — the same
    // membership-validated core the switcher uses. Best effort.
    if (expectedWorkspaceId && expectedWorkspaceId !== PERSONAL_WORKSPACE_ID) {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) await switchActiveWorkspaceCore({ supabase, userId: user.id }, expectedWorkspaceId);
    }
    emitServerFunnelEvent(FUNNEL_EVENTS.organizationCreated, {
      source: "teams",
      metadata: { surface: "company_teams", entity_type: "team" },
    });
    // The new brigade is shown from THIS answer (the same read the page
    // makes), not only after the whole people page re-renders: a slow
    // refresh left the owner looking at a list without the brigade they had
    // just created (walk 2026-10-20). A failed read returns no list and the
    // refresh still follows.
    const fresh = await getTeamBrigadesData();
    if (fresh.applied && fresh.error === null) return { outcome, teams: fresh.teams };
  }
  return { outcome };
}

/**
 * Disband a brigade the caller owns (owner directive 2026-10-14 §3.3). The
 * brigade becomes an archived organization; each member's membership ends
 * through the canonical lifecycle writer; assignments, offers, enquiries,
 * messages and journal entries stay as history. Refused while open work
 * remains — the owner closes it first with the controls that already exist.
 */
export async function disbandTeamAction(
  teamId: string,
  expectedWorkspaceId?: string,
): Promise<{ outcome: DisbandTeamOutcome }> {
  await refuseStaleWorkspace(expectedWorkspaceId);
  if (!/^[0-9a-f-]{36}$/i.test(teamId)) return { outcome: "not_found" };
  return disbandTeamBrigade(teamId);
}

/** State whether a member leads the team (rows 3.37, 3.38). The database
 *  decides who may; the role is a label and gives no rights. */
export async function setTeamMemberRoleAction(
  engagementId: string,
  role: TeamMemberRole,
  expectedWorkspaceId?: string,
): Promise<{ outcome: SetTeamMemberRoleOutcome }> {
  await refuseStaleWorkspace(expectedWorkspaceId);
  if (!/^[0-9a-f-]{36}$/i.test(engagementId)) return { outcome: "not_found" };
  if (role !== "lead" && role !== "member") return { outcome: "invalid_role" };
  return setTeamMemberRole(engagementId, role);
}

export type TeamInviteOutcome =
  | "sent" // stored + provider acknowledged the email
  | "created" // stored; worker sees it in their in-app invitations
  | "delivery_failed" // stored; email refused — worker still sees it in-app
  | "already_invited"
  | "rate_limited"
  | "limit_reached"
  | "not_authorized"
  | "no_email"
  | "needs_migration"
  | "error";

/**
 * Send the consent invitation: a canonical join_team invitation addressed to
 * a company-linked worker. Membership is created ONLY when the worker
 * accepts it themselves.
 */
export async function inviteWorkerToTeamAction(input: {
  teamId: string;
  workerId: string;
  locale: string;
  /** Typed by the owner when the worker's address cannot be read (profiles
   *  are own-row-only). The worker still has to accept with their account. */
  email?: string | null;
}): Promise<{ outcome: TeamInviteOutcome; inviteLink?: string; linkRenewed?: boolean }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { outcome: "error" };

  // The canonical invitation parser — the same validation every invite form
  // uses (a hand-rolled regex here lost its escapes and refused any address
  // with an "s" in it; walk 2026-10-11).
  const typed = parseEmailList(input.email ?? "").valid[0] ?? null;
  const email = (await lookupLinkedWorkerEmail(input.workerId)) ?? typed;
  if (!email) return { outcome: "no_email" };

  const result = await createAndSendInvitations({
    emails: email,
    invitationType: "join_team",
    locale: input.locale,
    organizationId: input.teamId,
  });
  if (result.status === "needs-migration") return { outcome: "needs_migration" };
  if (result.status === "not-authed") return { outcome: "error" };

  const first = result.results[0];
  // The token link is the delivery whenever e-mail is not (production has no
  // active e-mail provider): the owner hands it to the worker themselves.
  // Without it a worker whose mailbox is not yet proven never sees the
  // invitation at all (walk 2026-10-11).
  const inviteLink = first?.inviteLink;
  switch (first?.outcome) {
    case "sent":
      return { outcome: "sent", inviteLink };
    case "created":
      return { outcome: "created", inviteLink };
    case "delivery_failed":
      return { outcome: "delivery_failed", inviteLink };
    case "duplicate_pending": {
      // The first link lived only in the owner's screen state (the raw token
      // is never stored), so a second click used to end in "already invited"
      // with no way to hand the worker anything. Re-issue the SAME invitation
      // through the canonical resend (token rotated, cap and authority checked
      // by resend_invitation_v1) and say plainly that the old link is dead.
      const renewed = await renewPendingTeamInviteLink(supabase, input.teamId, email, input.locale);
      return renewed
        ? { outcome: "already_invited", inviteLink: renewed, linkRenewed: true }
        : { outcome: "already_invited" };
    }
    case "rate_limited":
      return { outcome: "rate_limited" };
    case "limit_reached":
      return { outcome: "limit_reached" };
    case "not_authorized":
      return { outcome: "not_authorized" };
    default:
      return { outcome: "error" };
  }
}

/** The owner's own open join_team invitation to this address (RLS: inviter
 *  or admin), re-issued with a fresh link. Null when there is none to renew
 *  or the resend is refused (cap, authority) — the caller then reports the
 *  plain "already invited". */
async function renewPendingTeamInviteLink(
  supabase: SupabaseClient,
  teamId: string,
  email: string,
  locale: string,
): Promise<string | null> {
  const { data } = await asAny(supabase)
    .from("invitations")
    .select("id, invited_email, locale, personal_message")
    .eq("invitation_type", "join_team")
    .eq("organization_id", teamId)
    .eq("status", "pending")
    .eq("invited_email", email.trim().toLowerCase())
    .order("created_at", { ascending: false })
    .limit(1);
  const row = ((data ?? []) as {
    id: string;
    invited_email: string;
    locale: string | null;
    personal_message: string | null;
  }[])[0];
  if (!row) return null;
  const res = await resendInvitationAction({
    invitationId: row.id,
    email: row.invited_email,
    locale,
    recipientLocale: row.locale,
    invitationType: "join_team",
    personalMessage: row.personal_message,
  });
  return res.status === "ok" && res.inviteLink ? res.inviteLink : null;
}

export type SaveTeamDetailsOutcome =
  | "saved"
  | "not_allowed"
  | "not_a_team"
  | "invalid_status"
  | "date_required"
  | "invalid_trip_days"
  | "invalid_size"
  | "invalid_countries"
  | "note_too_long"
  | "needs_migration"
  | "error";

/** Save team-scoped availability / deployable size / destinations /
 *  accommodation / transport via the gated RPC. */
export async function saveTeamDetailsAction(input: {
  teamId: string;
  availabilityStatus: TeamAvailabilityStatus;
  availableFrom: string | null;
  deployableSizeMin: number | null;
  deployableSizeMax: number | null;
  destinationCountries: readonly string[] | null;
  accommodationNeeded: boolean;
  transportOwn: boolean;
  maxTripDays: number | null;
  note: string | null;
}): Promise<{ outcome: SaveTeamDetailsOutcome }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { outcome: "error" };

  const { data, error } = await asAny(supabase).rpc("save_team_details_v1", {
    p_org_id: input.teamId,
    p_availability_status: input.availabilityStatus,
    p_available_from: input.availableFrom,
    p_accommodation_needed: input.accommodationNeeded,
    p_transport_own: input.transportOwn,
    p_max_trip_days: input.maxTripDays,
    p_note: input.note,
    p_deployable_size_min: input.deployableSizeMin,
    p_deployable_size_max: input.deployableSizeMax,
    p_destination_countries: input.destinationCountries,
  });
  if (error) {
    if (error.code === RPC_NOT_FOUND_CODE || error.code === RELATION_NOT_FOUND_CODE) {
      return { outcome: "needs_migration" };
    }
    return { outcome: "error" };
  }
  const code = String(data ?? "");
  if (
    code === "saved" ||
    code === "not_allowed" ||
    code === "not_a_team" ||
    code === "invalid_status" ||
    code === "date_required" ||
    code === "invalid_trip_days" ||
    code === "invalid_size" ||
    code === "invalid_countries" ||
    code === "note_too_long"
  ) {
    return { outcome: code };
  }
  return { outcome: "error" };
}

export type RespondTeamEnquiryOutcome =
  | "accepted"
  | "declined"
  | "not_allowed"
  | "not_open"
  | "not_found"
  | "needs_migration"
  | "error";

/** Team-leader accept/decline of an enquiry via the gated state-machine RPC. */
export async function respondTeamEnquiryAction(input: {
  enquiryId: string;
  decision: "accepted" | "declined";
}): Promise<{ outcome: RespondTeamEnquiryOutcome }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { outcome: "error" };

  const { data, error } = await asAny(supabase).rpc("respond_team_enquiry_v1", {
    p_enquiry_id: input.enquiryId,
    p_decision: input.decision,
  });
  if (error) {
    if (error.code === RPC_NOT_FOUND_CODE || error.code === RELATION_NOT_FOUND_CODE) {
      return { outcome: "needs_migration" };
    }
    return { outcome: "error" };
  }
  const code = String(data ?? "");
  if (
    code === "accepted" ||
    code === "declined" ||
    code === "not_allowed" ||
    code === "not_open" ||
    code === "not_found"
  ) {
    return { outcome: code };
  }
  return { outcome: "error" };
}
