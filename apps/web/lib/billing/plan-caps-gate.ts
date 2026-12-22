import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getEffectiveEntitlements } from "@/lib/billing/effective-entitlements";
import { entitlementAllows } from "@/lib/billing/entitlements-v1";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  HISTORICAL_PEOPLE_RELATIONSHIPS,
  decidePlanCap,
  planCapLimit,
  type PlanCapGate,
  type PlanCapKey,
} from "@/lib/billing/plan-caps-core";

/**
 * PLAN CAPS ON USERS, PEOPLE AND PROJECTS — the SERVER gate (FN-7.15).
 *
 * Paid-tiers proposal §4.2 build item 1: START 5 users / 50 people / 10
 * projects, BUSINESS 25 / 500 / 100, PREMIUM 100 / 2,000 / 1,000; FREE keeps
 * what it can do today (no new limit). Figures: lib/commercial/plan-caps-ladder.ts.
 * Decision: lib/billing/plan-caps-core.ts (pure, unit-tested).
 *
 * Enforced on the server at every write path that adds one:
 *   organization_users    member invite + member accept   lib/company/membership-actions.ts
 *   organization_people   roster invite                   lib/company/actions.ts
 *                         roster person add (one)         lib/organization-evidence/import-core.ts
 *                         (never for an imported work record: past work is
 *                         history, and no plan limits history)
 *                         roster import (batch)           lib/organization-people/ingest-service.ts
 *   organization_projects project create (every door)     lib/projects/create-project-core.ts
 *
 * The plan is the ORGANIZATION's, resolved server-side for the caller and the
 * organization the caller's own gate proved — never a client value. The
 * entitlement predicate is the shared one, `entitlementAllows(ctx, cap)` (the
 * billing-readiness guard pins it here). Over a cap after a downgrade: nothing
 * is deleted; only NEW additions are refused.
 *
 * WHAT IS COUNTED
 *   users     governance memberships of the organization: `active` + `invited`
 *             (a pending invitation holds a seat). On ACCEPT, `active` only —
 *             the invitation being accepted is the seat it already held.
 *   people    the organization's people: active/paused worker links + pending
 *             worker invitations (company side) + roster people the platform
 *             does not already know as an account (`organization_people` not
 *             `linked`, so a linked person who is also a worker link is not
 *             counted twice). People whose relationship is PAST (a former
 *             employee, a graduate) are history, not managed people: neither
 *             counted nor refused.
 *   projects  projects not yet `completed` (draft, live, paused): completing a
 *             project frees its place; history is never counted against a plan.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export type PlanCapSubject = {
  /** The caller's own RLS-scoped client. */
  readonly supabase: SupabaseClient;
  readonly userId: string;
  /** The organization the caller's own gate proved. */
  readonly organizationId: string;
};

export type PlanCapOptions = {
  /** How many this action adds (default 1). */
  readonly adding?: number;
  /** Members only: count for an ACCEPT (active only) instead of an invite. */
  readonly memberStage?: "invite" | "accept";
  /**
   * Members only, accept: the invitee is not yet a member, so the caller's RLS
   * cannot see the organization's member list. The count is then read with the
   * service-role client, scoped by the organization id the invitee's OWN
   * invitation names (proven by the accept command itself). Head-only count:
   * no row, no name, no email leaves the database.
   */
  readonly countWithServiceRole?: boolean;
};

type Count = number | null;

async function headCount(query: PromiseLike<{ count: number | null; error: unknown }>): Promise<Count> {
  try {
    const { count, error } = await query;
    if (error) return null;
    return typeof count === "number" ? count : 0;
  } catch {
    return null;
  }
}

function countReader(subject: PlanCapSubject, serviceRole: boolean): SupabaseClient {
  if (!serviceRole) return subject.supabase;
  try {
    return createAdminClient() as unknown as SupabaseClient;
  } catch {
    // No service key (local/preview): the caller's client. Under enforcement
    // an unreadable count fails closed, never open.
    return subject.supabase;
  }
}

export async function countOrganizationMembers(
  db: SupabaseClient,
  organizationId: string,
  stage: "invite" | "accept",
): Promise<Count> {
  return headCount(
    asAny(db)
      .from("company_memberships")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .in("status", stage === "accept" ? ["active"] : ["active", "invited"]),
  );
}

/** People the organization imported who have no account connected to it
 *  (former employees and graduates aside). `null` = could not be read. */
export async function countUnconnectedPeople(db: SupabaseClient, organizationId: string): Promise<Count> {
  let rosterQuery = asAny(db)
    .from("organization_people")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .neq("link_state", "linked");
  for (const kind of HISTORICAL_PEOPLE_RELATIONSHIPS) rosterQuery = rosterQuery.neq("relationship_kind", kind);
  return headCount(rosterQuery);
}

export async function countOrganizationPeople(db: SupabaseClient, organizationId: string): Promise<Count> {
  const roster = await countUnconnectedPeople(db, organizationId);
  if (roster === null) return null;

  // The organization's legacy company (worker links and worker invitations
  // are keyed by it). No company = no worker links to count.
  let companyId: string | null = null;
  try {
    const { data, error } = await asAny(db)
      .from("organizations")
      .select("legacy_company_id")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) return null;
    companyId = (data?.legacy_company_id as string | null | undefined) ?? null;
  } catch {
    return null;
  }
  if (!companyId) return roster;

  const [links, invites] = await Promise.all([
    headCount(
      asAny(db)
        .from("company_workers")
        .select("worker_id", { count: "exact", head: true })
        .eq("company_id", companyId)
        .in("status", ["active", "paused"]),
    ),
    headCount(
      asAny(db)
        .from("company_worker_invitations")
        .select("id", { count: "exact", head: true })
        .eq("company_id", companyId)
        .eq("status", "pending"),
    ),
  ]);
  if (links === null || invites === null) return null;
  return roster + links + invites;
}

export async function countOrganizationProjects(db: SupabaseClient, organizationId: string): Promise<Count> {
  return headCount(
    asAny(db)
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .neq("status", "completed"),
  );
}

async function countFor(cap: PlanCapKey, subject: PlanCapSubject, opts: PlanCapOptions): Promise<Count> {
  const db = countReader(subject, opts.countWithServiceRole === true);
  if (cap === "organization_users") return countOrganizationMembers(db, subject.organizationId, opts.memberStage ?? "invite");
  if (cap === "organization_people") return countOrganizationPeople(db, subject.organizationId);
  return countOrganizationProjects(db, subject.organizationId);
}

/** May the organization add `opts.adding` (default 1) more under its plan? */
export async function gatePlanCap(
  subject: PlanCapSubject,
  cap: PlanCapKey,
  opts: PlanCapOptions = {},
): Promise<PlanCapGate> {
  const ctx = await getEffectiveEntitlements({
    supabase: subject.supabase,
    userId: subject.userId,
    organizationId: subject.organizationId,
  });
  const resolved = planCapLimit(ctx, cap);
  // The shared predicate, read once more here so the readiness guard can pin
  // this file as the cap's enforcement site.
  const included =
    ctx.source === "vip" || ctx.source === "admin"
      ? true
      : cap === "organization_users"
        ? entitlementAllows(ctx, "organization_users")
        : cap === "organization_people"
          ? entitlementAllows(ctx, "organization_people")
          : entitlementAllows(ctx, "organization_projects");
  // Unenforced or unmetered: never count.
  const used = ctx.enforced && included && resolved.limit !== null ? await countFor(cap, subject, opts) : 0;
  return decidePlanCap({
    enforced: ctx.enforced,
    planKey: ctx.effectivePlanKey,
    cap,
    limit: resolved.limit,
    tier: resolved.tier,
    used,
    adding: opts.adding,
    included: included && resolved.included,
  });
}
