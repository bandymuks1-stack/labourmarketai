"use server";

import "server-only";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { terminalStaleFromError } from "@/lib/learning/learning-shared";
import { notifyJournalReviewDecisions } from "@/lib/journal/review-notification";

/**
 * Canonical membership + verified-proof actions for the keystone
 * (feat/cc/membership-engagement-reroute). Every privileged step goes through a
 * SECURITY DEFINER RPC on the engagement_contexts model — NEVER a raw
 * cross-profile write and NEVER the legacy company_workers/agency_workers tables.
 *
 * Why RPCs (not direct table writes): engagement_contexts write RLS is own-only
 * (`profile_id = auth.uid()`) and worker_skills write RLS is `owns_worker`, so a
 * manager/owner cannot insert a worker's membership or flip a worker's skill from
 * their own session — those must run inside a definer RPC that enforces authority
 * internally. (This is why the old app-layer confirm silently failed to verify:
 * its worker_skills update ran as the manager and was RLS-blocked.)
 *
 * NOTE: these RPCs are introduced by migration
 * 20260530140000_membership_engagement_reroute (committed, applied via MCP after
 * the gate). Until `pnpm db:types` is regenerated post-apply, they are not in the
 * generated Database type, so calls use a narrow rpc-cast (the repo's existing
 * pattern for not-yet-typed RPCs).
 */

type DB = Awaited<ReturnType<typeof createClient>>;

// Narrow, explicit cast for RPCs not yet in the generated Database type.
function rpc(supabase: DB, name: string, args: Record<string, unknown>) {
  return (
    supabase.rpc as unknown as (
      n: string,
      a: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>
  )(name, args);
}

export type MembershipResult = { ok: boolean; code: string; message?: string };

// The people panel renders this message. Keep database diagnostics on the server.
async function membershipCommandError(): Promise<MembershipResult> {
  const t = await getTranslations("organizationMembers.outcomes");
  return { ok: false, code: "error", message: t("error") };
}

async function requireUser(supabase: DB): Promise<string> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return user.id;
}

/** Owner brings a worker into their organization (canonical employee engagement,
 *  hash-chained). Reuses the engagement_contexts model, not company_workers. */
export async function addOrgMember(
  orgId: string,
  workerId: string,
): Promise<MembershipResult> {
  const supabase = await createClient();
  await requireUser(supabase);
  const { data, error } = await rpc(supabase, "add_org_member", {
    p_org_id: orgId,
    p_worker_id: workerId,
  });
  if (error) return { ok: false, code: "error", message: error.message };
  const code = String(data ?? "");
  return { ok: code === "added" || code === "already_member", code };
}

/** Owner grants a manager engagement (+ operational role) so a foreman/PM gains
 *  review authority. Owner-only (no manager self-escalation). */
export async function grantOrgManager(
  orgId: string,
  profileId: string,
  operationsRole: string | null = null,
): Promise<MembershipResult> {
  const supabase = await createClient();
  await requireUser(supabase);
  const { data, error } = await rpc(supabase, "grant_org_manager", {
    p_org_id: orgId,
    p_profile_id: profileId,
    p_operations_role: operationsRole,
  });
  if (error) return membershipCommandError();
  const code = String(data ?? "");
  return { ok: code === "granted" || code === "already_manager", code };
}

/**
 * END an organization membership (W9 slice 1, P0-1). `end_org_membership_v1`
 * moves the engagement to the terminal `status = 'ended'` (never a DELETE).
 *
 * Organization authority has TWO grant rows: an active owner / manager /
 * external_manager engagement, OR an active owner / admin / manager /
 * external_manager `company_memberships` row. `manages_organization()` and its
 * siblings (`profile_manages_organization_v1`, `has_org_demand_access`,
 * `org_owner_admin_v1`, `is_employer`, ...) are true while EITHER exists
 * (20260806180000). Ending only the engagement therefore did NOT remove a
 * manager who also held a membership. Since 20261205090000, ending a governance
 * engagement also revokes the person's live governance membership when no other
 * ACTIVE governance engagement remains (a paused one is not access and ends with
 * it; refused as `last_owner` when it is the organization's last owner
 * membership); repeating the call on an engagement ended earlier closes the
 * membership it was granted on, if that survived it. The reverse direction is
 * the membership commands' (`membership_revoke_v1`, `membership_leave_v1`,
 * `membership_change_role_v1`), which end the governance engagements.
 * A 'member' membership is not governance and is not touched.
 *
 * Outcomes surfaced to the caller: `ended`, `already_ended` (idempotent),
 * `last_owner`, `not_authorized`, `not_found`, `not_org_scoped`,
 * `needs_migration` (42883 — the owner-gated migration is not applied yet, so
 * the control is honestly unavailable rather than fake).
 */
export async function endOrgMembership(
  engagementId: string,
  reason: string | null = null,
): Promise<MembershipResult> {
  const supabase = await createClient();
  await requireUser(supabase);
  const { data, error } = await rpc(supabase, "end_org_membership_v1", {
    p_engagement_id: engagementId,
    p_reason: reason,
  });
  if (error) {
    // 42883 = undefined_function: migration 20260802160000 not applied yet.
    if (error.code === "42883" || error.code === "PGRST202" || (!error.code && /\b42883\b/.test(error.message))) {
      return { ok: false, code: "needs_migration" };
    }
    return membershipCommandError();
  }
  const outcome = String(
    (data as { outcome?: unknown } | null)?.outcome ?? "error",
  );
  return { ok: outcome === "ended" || outcome === "already_ended", code: outcome };
}

/** Owner/manager opens a worker's journal for review (flag on the worker's
 *  employee engagement). */
export async function setEngagementJournalReview(
  engagementId: string,
  enabled: boolean,
): Promise<MembershipResult> {
  const supabase = await createClient();
  await requireUser(supabase);
  const { data, error } = await rpc(supabase, "set_engagement_journal_review", {
    p_engagement_id: engagementId,
    p_enabled: enabled,
  });
  if (error) return { ok: false, code: "error", message: error.message };
  const code = String(data ?? "");
  return { ok: code === "enabled" || code === "disabled", code };
}

/** THE PROOF STEP. A manager approves an entry and confirms which declared
 *  skills it proves; those worker_skills flip to verified (manager_confirmed).
 *  Returns the number of skills newly verified. */
export async function confirmEntryAndVerifySkills(
  entryId: string,
  skillIds: string[],
  note: string | null,
  locale = "lt",
): Promise<MembershipResult & { verified?: number }> {
  if (skillIds.length === 0) return { ok: false, code: "no_skills" };
  const supabase = await createClient();
  const actorId = await requireUser(supabase);
  // A confirmation of THIS entry verifies only the skills this entry is linked
  // to — never another skill of the worker that the manager did not see proven
  // here (the RPC checks ownership, not the link). Unreadable links → refuse.
  const { data: links, error: linksError } = await supabase
    .from("journal_entry_skills")
    .select("skill_id")
    .eq("journal_entry_id", entryId);
  if (linksError) return { ok: false, code: "error", message: linksError.message };
  const linked = new Set((links ?? []).map((l) => l.skill_id as string));
  const entrySkillIds = skillIds.filter((id) => linked.has(id));
  if (entrySkillIds.length === 0) return { ok: false, code: "no_skills" };
  const { data, error } = await rpc(supabase, "confirm_entry_and_verify_skills", {
    p_entry_id: entryId,
    p_skill_ids: entrySkillIds,
    p_note: note,
  });
  // The confirmation guard trigger RAISES when the entry went stale between
  // this RPC's own pre-check and its confirmation INSERT. That arrives as an
  // error, not a tagged return — mapping it to the generic `error` code left
  // the card actionable and inviting retries of an impossible action
  // (rev14, Codex P2). Surface the terminal outcome instead.
  if (error) {
    if ((error.message ?? "").includes("self_review_not_allowed")) {
      return { ok: false, code: "self_review_not_allowed" };
    }
    if ((error.message ?? "").includes("review_authority_not_established")) {
      return { ok: false, code: "review_authority_not_established" };
    }
    const stale = terminalStaleFromError(error.message);
    if (stale) return { ok: false, code: stale };
    return { ok: false, code: "error", message: error.message };
  }
  const code = String(data ?? "");
  if (code.startsWith("verified:")) {
    // DURABLE NOTIFICATION (journal_review_decided): the entry is confirmed -
    // tell the worker. Awaited, never throws, never fails the confirm.
    await notifyJournalReviewDecisions(supabase, actorId, [
      { entryId, decision: "approved" },
    ]);
    revalidatePath(`/${locale}/dashboard/inbox`);
    revalidatePath(`/${locale}/dashboard/journal`);
    revalidatePath(`/${locale}/dashboard/profile`);
    return { ok: true, code: "verified", verified: Number(code.split(":")[1] ?? 0) };
  }
  return { ok: false, code };
}
