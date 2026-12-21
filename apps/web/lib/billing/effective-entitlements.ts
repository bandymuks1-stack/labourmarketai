import "server-only";
import { effectivePilotPassStatus } from "@/lib/billing/pilot-pass-core";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSuperadmin, isSuperadminFor } from "@/lib/auth/superadmin";
import { getBillingConfigFor } from "@/lib/billing/config";
import {
  ENTITLING_STATUSES,
  resolveEntitlements,
  entitlementAllows,
  type EntitlementContext,
} from "@/lib/billing/entitlements-v1";
import type { FeatureKey, PlanAudience } from "@/lib/billing/plans";
import type { SubStatus } from "@/lib/billing/webhook-core";
import { resolveBillingSubject, type BillingSubject } from "@/lib/billing/billing-subject";
import { completeBillingHistory } from "@/lib/billing/billing-history";
import { displayedOrganizationPlan } from "@/lib/billing/plan-change-core";
import { isVipOrganization } from "@/lib/billing/vip-organizations";
import { readDisputeHold } from "@/lib/billing/dispute-state";
import { readPersonAddOns } from "@/lib/billing/person-addons";
import { isPersonAddOnKey, type PersonAddOns } from "@/lib/billing/person-addons-core";

/**
 * Effective entitlements (Stripe sprint PR5) — the server read path. Joins the
 * billing config (is enforcement on?), the user's admin status, audience, and
 * their real (test) subscription / manual override into an EntitlementContext.
 * Degrades to free/permissive when the billing tables are absent (PR2 pending)
 * or billing is disabled — the existing pilot is never retroactively locked.
 * A FAILED subscription read is `unknown`: no limit is enforced on it and no
 * paid plan is claimed.
 */

const RELATION_ABSENT = "42P01";
const UNDEFINED_COLUMN = "42703";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

function pickAudience(roles: readonly string[]): PlanAudience {
  if (roles.includes("admin")) return "admin";
  if (roles.includes("company")) return "company";
  if (roles.includes("agency")) return "agency";
  return "worker";
}

export interface EffectiveEntitlements extends EntitlementContext {
  readonly profileId: string | null;
  /** The provider subscription ends at the period end instead of renewing (cancelled in the portal). */
  readonly cancelAtPeriodEnd: boolean;
  /** End of the current paid period (ISO), as the provider reported it; null when unknown. */
  readonly currentPeriodEnd: string | null;
  /**
   * OI-190: a Stripe dispute holds the organization's paid plan — `open` while
   * the dispute runs, `lost_unpaid` after a lost dispute until a new payment.
   * null / absent = no hold (every person, signed-out and VIP read).
   */
  readonly disputeHold?: "open" | "lost_unpaid" | null;
  /**
   * OI-197 ADD-ON LAYER: the person's own add-ons, resolved from their
   * IDENTITY (profiles.id) in every workspace — personal or organization — and
   * stacked on the base. Answered only by `personHasAddOn`; it never extends
   * the organization plan above (`entitlementAllows` does not read it).
   * Absent for a signed-out reader. Empty while nothing is sold.
   */
  readonly personAddOns?: PersonAddOns;
}

/**
 * An EXPLICIT caller (a bearer / agent transport such as the MCP door): its own
 * RLS-scoped client, its verified user id and the organization ITS OWN employer
 * gate resolved (`requireEmployerCompanyForCaller`). Such a request carries no
 * cookie session, so without this the resolver saw NO user and judged an
 * organization's action against the anonymous person plan (production defect
 * measured 2026-09-30: every assistant demand create/reopen refused as
 * over-limit while billing is live). Absent = the cookie session and the
 * cookie workspace — every existing web call site, unchanged.
 */
export type EntitlementCaller = {
  readonly supabase: SupabaseClient;
  readonly userId: string;
  readonly organizationId: string;
};

export async function getEffectiveEntitlements(caller?: EntitlementCaller): Promise<EffectiveEntitlements> {
  // Enforcement is on under either active adapter state (test, or owner-armed live)
  // — and, under a pilot list, only for a listed organization: the config is
  // re-read for the resolved subject below. A person / signed-out reader is never
  // in a pilot (only the organization plan is sold).
  let config = getBillingConfigFor(null);
  let billingActive = config.state === "stripe_test" || config.state === "stripe_live";

  const supabase = caller?.supabase ?? (await createClient());
  const user = caller
    ? { id: caller.userId }
    : (await supabase.auth.getUser()).data.user;

  if (!user) {
    const ctx = resolveEntitlements({
      billingActive,
      isAdmin: false,
      audience: "worker",
      subscriptionPlanKey: null,
      subscriptionStatus: null,
      manualOverridePlanKey: null,
    });
    return { ...ctx, profileId: null, cancelAtPeriodEnd: false, currentPeriodEnd: null };
  }

  const isAdmin = caller ? await isSuperadminFor(supabase, user.id) : await isSuperadmin();

  const { data: roleRows } = await asAny(supabase)
    .from("profile_roles")
    .select("role")
    .eq("profile_id", user.id);
  const roles = ((roleRows ?? []) as { role: string }[]).map((r) => r.role);
  const heldAudience = pickAudience(roles);

  // M-P0-7: the ENTITLEMENT SUBJECT is the active workspace's billing
  // subject — an organization workspace reads ONLY that organization's
  // subscription rows; the personal workspace reads ONLY personal rows.
  // NO ENTITLEMENT TRANSFER on workspace switch: a personal plan never
  // empowers an organization surface and organization A's plan never leaks
  // into B or into Personal. Feature-detected: until the owner-gated
  // multi-subject schema (PR #844's `organization_id` /
  // `origin_organization_id`) applies, an organization subject has no rows
  // (→ free, which `entitlementAllows` keeps permissive while billing is
  // inactive) and the personal query falls back to the legacy owner-only
  // shape.
  // A caller's organization was proven by its own employer gate — the same
  // proof `resolveBillingSubject` takes from the cookie workspace.
  const subject: BillingSubject | null = caller
    ? { type: "organization", id: caller.organizationId }
    : (await resolveBillingSubject()).subject;
  config = getBillingConfigFor(subject?.type === "organization" ? subject.id : null);
  billingActive = config.state === "stripe_test" || config.state === "stripe_live";

  // THE ORGANIZATION'S CAPABILITY, NOT THE PERSON'S LEGACY ROLE ROW. An
  // organization subject was proven from the caller's own active governance
  // membership; the organization's free fallback is ORGANIZATION FREE whatever
  // `profile_roles` happens to hold. A member (for instance an invited
  // owner/admin) whose rows carry only `worker` would otherwise resolve to the
  // PERSON plan (`free_worker`, which has no `company_create_needs`) and be
  // refused every need while billing is live. Roles still pick the audience
  // for the personal workspace. This changes the FALLBACK plan only - never
  // access: the employer gate / membership proof is decided before this read.
  //
  // The same holds for a PLATFORM ADMIN acting inside an organization
  // (production defect measured 2026-11-02): the admin shortcut resolved the
  // member to `admin_internal` BEFORE the organization's plan was read, and
  // that internal plan carries no organization feature — a manager of a PAID
  // organization who also holds the platform `admin` role was refused every
  // new need (`over_open_need_limit`, limit 0) while the colleague who paid was
  // not. Platform admin rights are RBAC-gated on their own surfaces
  // (`requireSuperadmin`), never through an organization's entitlement, so an
  // organization subject resolves the ORGANIZATION's plan whoever acts in it.
  const actsForOrganization = subject?.type === "organization";
  const audience: PlanAudience =
    actsForOrganization && (heldAudience === "worker" || heldAudience === "admin") ? "company" : heldAudience;
  const adminShortcut = isAdmin && !actsForOrganization;

  // Real subscription + manual override (degrade if the billing tables are
  // not applied yet → null, i.e. free/permissive).
  let subscriptionPlanKey: string | null = null;
  let subscriptionStatus: SubStatus | null = null;
  let cancelAtPeriodEnd = false;
  let currentPeriodEnd: string | null = null;
  let manualOverridePlanKey: string | null = null;
  let manualOverrideEnd: string | null = null;
  let disputeHold: "open" | "lost_unpaid" | null = null;
  // The subscription could not be read: UNKNOWN, never free (owner rule: a
  // payer does not lose the plan to a technical read failure).
  let subscriptionReadFailed = false;
  // The service-role reader of an ORGANIZATION subject (set below); the
  // dispute records are admin-read only and are read through it.
  let orgReader: SupabaseClient | null = null;
  // MODE SCOPE (production defect measured 2026-09-22): admission
  // (`findScopedSubscription`) and the customer lookup filter by the
  // adapter's mode, this read did not — a TEST-mode row (test_mode=true,
  // the column's default) could entitle a LIVE workspace and vice versa.
  // Every query below carries `.eq("test_mode", config.testMode)`.
  let subsQueryResult;
  if (subject && subject.type === "organization") {
    // ORGANIZATION SUBJECT — read through the service-role client, scoped by
    // the SERVER-RESOLVED subject. Why (production defect measured
    // 2026-09-22): `billing_subscriptions` carries ONE SELECT policy,
    // `owner_id = auth.uid() or is_admin()` (20260613200000). Through the
    // user client an organization's row was therefore visible ONLY to the
    // profile that paid; a co-manager holding `manage-billing`, or any other
    // governance-role member acting inside the same organization workspace,
    // read zero rows and resolved as free — the purchaser alone got the
    // 10-position limit. The entitlement belongs to the ORGANIZATION
    // (M-P0-7), not to the payer, so the read must not depend on who paid.
    // AUTHORITY: `subject.id` comes from `resolveBillingSubject` →
    // `resolveEmployerCompanyContext`, which proves the caller's governance
    // role from THEIR OWN active `company_memberships` row (or the creator
    // compatibility arm) through the RLS-scoped session — never from a
    // client value, a cookie alone or a query parameter. The service key
    // opens the table; the proven membership is the authorisation — the
    // same subject the checkout route binds a session to. The projection is
    // plan_key / status / provider_subscription_id / updated_at — no payer
    // identity, no customer id, no amounts — and this path writes nothing
    // (P7 guard). No RLS change: the policy stays owner-or-admin.
    // Personal subjects keep the user-scoped read below: `owner_id =
    // auth.uid()` IS the policy, so RLS already answers correctly there.
    // Without a service key (local/preview without SUPABASE_SERVICE_ROLE_KEY)
    // the read falls back to the user client — the purchaser still resolves,
    // exactly the pre-fix floor — instead of throwing into a page.
    let reader: SupabaseClient = supabase;
    try {
      reader = createAdminClient() as unknown as SupabaseClient;
      orgReader = reader;
    } catch {
      reader = supabase;
    }
    const scoped = (columns: string) => asAny(reader)
      .from("billing_subscriptions")
      .select(columns, { count: "exact" })
      .eq("organization_id", subject.id)
      .eq("test_mode", config.testMode);
    const ordered = () => scoped("id, plan_key, status, provider_subscription_id, provider_customer_id, updated_at, cancel_at_period_end, current_period_end")
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false });
    subsQueryResult = await ordered();
    if (orgReader && !subsQueryResult.error && Array.isArray(subsQueryResult.data) &&
        subsQueryResult.count > subsQueryResult.data.length) {
      // Closed history cannot grant rights. A bounded check covers every
      // entitling status, including manual grants, before fetching dispute scope.
      let complete = null;
      try {
        const candidate = await scoped("id").in("status", ENTITLING_STATUSES).limit(1);
        if (candidate.error || candidate.count !== 0) {
          complete = await completeBillingHistory(subsQueryResult, (from, to) => ordered().range(from, to));
        }
      } catch {
        // A supplemental read could not verify the scope.
      }
      // A moving page is not an outage of the authorized first read. Keep caps
      // enforced until a complete scope can substantiate a paid entitlement.
      subsQueryResult = complete ?? { data: [], count: 0, error: null };
    }
    if (subsQueryResult.error?.code === UNDEFINED_COLUMN) {
      // multi-subject schema unapplied — an org subject has no rows yet
      subsQueryResult = { data: [], error: null };
    }
  } else {
    subsQueryResult = await asAny(supabase)
      .from("billing_subscriptions")
      .select("plan_key, status, provider_subscription_id, updated_at, cancel_at_period_end, current_period_end, origin_organization_id")
      .eq("owner_id", user.id)
      .eq("test_mode", config.testMode)
      .is("origin_organization_id", null)
      .order("updated_at", { ascending: false });
    if (subsQueryResult.error?.code === UNDEFINED_COLUMN) {
      // legacy schema — every row is personal by definition
      subsQueryResult = await asAny(supabase)
        .from("billing_subscriptions")
        .select("plan_key, status, provider_subscription_id, updated_at, cancel_at_period_end, current_period_end")
        .eq("owner_id", user.id)
        .eq("test_mode", config.testMode)
        .order("updated_at", { ascending: false });
    }
  }
  const { data: subs, error } = subsQueryResult;
  if (!error) {
    // OI-197: a person add-on row is never a subject's PLAN — it is read on
    // its own axis below (readPersonAddOns), so it can neither replace the
    // person's free base nor stand in for an organization plan.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = ((subs ?? []) as any[]).filter((r) => !isPersonAddOnKey(r.plan_key));
    const override = rows.find(
      (r) =>
        String(r.provider_subscription_id ?? "").startsWith("manual_") &&
        r.status === "active" &&
        // A plan paid by invoice has an end date and nothing renews it.
        !(typeof r.current_period_end === "string" && Date.parse(r.current_period_end) <= Date.now()),
    );
    if (override) {
      manualOverridePlanKey = override.plan_key ?? null;
      manualOverrideEnd = typeof override.current_period_end === "string" ? override.current_period_end : null;
    }
    const paidRows = rows.filter((r) => !String(r.provider_subscription_id ?? "").startsWith("manual_"));
    // A payer-only or truncated read cannot establish which plan the whole
    // organization holds or supply every subscription for the dispute check.
    const completeOrganizationHistory = orgReader !== null && Array.isArray(subs) && subsQueryResult.count === subs.length;
    const real = completeOrganizationHistory ? displayedOrganizationPlan(paidRows, new Date()) : paidRows[0];
    if (real) {
      subscriptionPlanKey = real.plan_key ?? null;
      // A pilot pass past its end reads `expired` (nothing renews it and no
      // provider event will arrive to end it — pilot-pass-core).
      subscriptionStatus = (effectivePilotPassStatus(real, new Date()) as SubStatus) ?? null;
      cancelAtPeriodEnd = real.cancel_at_period_end === true;
      currentPeriodEnd = typeof real.current_period_end === "string" ? real.current_period_end : null;
    }
    // OI-190 DISPUTE HOLD (organization subjects only — only the organization
    // plan is sold): an open dispute, or a lost one not followed by a new
    // payment, on the organization's OWN subscriptions (S2) takes the PAID
    // plan away from this read. The manual override and VIP are not payments
    // and stay as they are. Nothing is deleted: the free plan's caps refuse
    // new additions only. A failed read is "no hold" (readDisputeHold).
    if (real && orgReader) {
      const customerIds = paidRows
        .map((r) => (typeof r.provider_customer_id === "string" ? r.provider_customer_id : ""))
        .filter((v) => v.length > 0);
      // S2 (review of #4056): a dispute on ANOTHER organization's charge of
      // the same payer never holds this one — records naming a subscription
      // count only for this organization's own subscriptions.
      const subscriptionIds = paidRows
        .map((r) => (typeof r.provider_subscription_id === "string" ? r.provider_subscription_id : ""))
        .filter((v) => v.length > 0);
      const hold = await readDisputeHold(orgReader, { subscriptionIds, customerIds }, config.testMode);
      if (hold.kind !== "none") {
        if (hold.kind !== "incomplete") disputeHold = hold.kind;
        subscriptionPlanKey = null;
      }
    }
  } else if (error.code !== RELATION_ABSENT) {
    // Never throw into a page; never call it free. No id is logged.
    subscriptionReadFailed = true;
  }
  // The service-role reader was unavailable: the user client sees only the
  // payer's own rows, so "no rows" is not an answer about the organization.
  if (!error && actsForOrganization && !orgReader && (subs ?? []).length === 0) {
    subscriptionReadFailed = true;
  }
  if (subscriptionReadFailed && billingActive) {
    console.error("[billing/entitlements] subscription unreadable; plan unknown, limits not enforced on this read", {
      code: error?.code ?? "service_reader_unavailable",
      subject: subject?.type ?? null,
    });
  }

  // OI-197: the person's own add-ons, by identity only (no role, no workspace,
  // no organization goes in), in whichever workspace this read runs. Stacked
  // next to the plan context; `entitlementAllows` never reads it. The dispute
  // records are admin-read only: the service-role reader is created lazily,
  // and only when the person holds add-on rows.
  const personAddOns = await readPersonAddOns(supabase, user.id, {
    disputeReader: () => createAdminClient() as unknown as SupabaseClient,
  });
  const ctx = {
    personAddOns,
    ...resolveEntitlements({
      billingActive,
      isAdmin: adminShortcut,
      audience,
      subscriptionPlanKey,
      subscriptionStatus,
      manualOverridePlanKey,
      subscriptionReadFailed,
      // The PROVEN organization subject, never a client value (owner 2026-11-15).
      vip: actsForOrganization && isVipOrganization(subject?.id),
    }),
  };
  // A VIP plan has no period and nothing ends at it: the old pilot pass's end
  // date and cancel flag are not shown as the plan's (owner 2026-11-15).
  if (ctx.source === "vip") return { ...ctx, profileId: user.id, cancelAtPeriodEnd: false, currentPeriodEnd: null };
  // The date shown belongs to the plan that is in force: an invoice plan's own
  // end, never the end of an older card subscription.
  if (ctx.source === "manual_override") {
    return { ...ctx, profileId: user.id, cancelAtPeriodEnd: manualOverrideEnd !== null, currentPeriodEnd: manualOverrideEnd, disputeHold };
  }
  return { ...ctx, profileId: user.id, cancelAtPeriodEnd, currentPeriodEnd, disputeHold };
}

/** Server enforcement helper for routes/actions (not just UI hiding). */
export async function hasFeature(feature: FeatureKey): Promise<boolean> {
  const ctx = await getEffectiveEntitlements();
  return entitlementAllows(ctx, feature);
}
