"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSuperadmin } from "@/lib/auth/superadmin";
import { revalidatePath } from "next/cache";
import { PAID_ORGANIZATION_PLAN_KEYS, PRE_PAYMENT_PLANS } from "@/lib/billing/plans";
import { createClient } from "@/lib/supabase/server";
import { closeEndedOrganizationCheckouts } from "@/lib/billing/checkout-operations-store";
import { checkoutSessionEndedUnpaid, getBillingProvider } from "@/lib/billing/provider";
import { markTaxEvidenceReviewed } from "@/lib/billing/tax-evidence-store";

/**
 * Admin manual pilot-access override (Stripe sprint PR6). An admin can grant /
 * revoke a TEST pilot entitlement without a Stripe subscription. Stored as a
 * billing_subscriptions row marked `manual_…` (test_mode=true) so it is clearly
 * an override, not a real payment. Admin-gated; uses the service-role client
 * because billing tables carry no authenticated write policy by design.
 * NEVER enables live payments. Degrades when the PR2 tables are absent.
 */

const RELATION_ABSENT = "42P01";
const UNIQUE_VIOLATION = "23505";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function admin(): any {
  return createAdminClient();
}

export type AdminBillingResult =
  | { ok: true }
  | { ok: false; reason: "not_admin" | "invalid_plan" | "needs_migration" | "error" };

function isPaidPlan(planKey: string): boolean {
  const p = PRE_PAYMENT_PLANS.find((x) => x.slug === planKey);
  return Boolean(p && p.accessState === "payment_not_enabled");
}

export async function grantPilotAccessAction(input: {
  locale: string;
  ownerId: string;
  planKey: string;
}): Promise<AdminBillingResult> {
  if (!(await isSuperadmin())) return { ok: false, reason: "not_admin" };
  if (!isPaidPlan(input.planKey)) return { ok: false, reason: "invalid_plan" };

  const sb: SupabaseClient = admin();
  // Manual pilot grants are org-less (organization_id NULL) personal rows.
  // We CANNOT upsert against the dropped (owner, plan, provider) conflict
  // target: the Stripe TEST subscriptions v1 migration replaces that constraint
  // with a PARTIAL unique index (…WHERE origin_organization_id IS NULL), and
  // PostgreSQL cannot infer a partial index as a conflict arbiter without its
  // predicate — which supabase-js cannot supply. So find-then-write instead:
  // reuse an existing manual grant for this (owner, plan) or insert a fresh one.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sbAny = sb as any;
  const { data: existing, error: selErr } = await sbAny
    .from("billing_subscriptions")
    .select("id")
    .eq("owner_id", input.ownerId)
    .eq("plan_key", input.planKey)
    .eq("provider", "stripe")
    .is("organization_id", null)
    .like("provider_subscription_id", "manual_%")
    .maybeSingle();
  if (selErr) {
    if (selErr.code === RELATION_ABSENT) return { ok: false, reason: "needs_migration" };
    return { ok: false, reason: "error" };
  }

  if (existing) {
    const { error } = await sbAny
      .from("billing_subscriptions")
      .update({ status: "active", test_mode: true, updated_at: new Date().toISOString() })
      .eq("id", existing.id);
    if (error) {
      if (error.code === RELATION_ABSENT) return { ok: false, reason: "needs_migration" };
      return { ok: false, reason: "error" };
    }
  } else {
    const { error } = await sbAny.from("billing_subscriptions").insert({
      owner_id: input.ownerId,
      plan_key: input.planKey,
      provider: "stripe",
      provider_subscription_id: `manual_${randomUUID()}`,
      status: "active",
      test_mode: true,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      if (error.code === RELATION_ABSENT) return { ok: false, reason: "needs_migration" };
      // A concurrent grant for the same (owner, plan) races into the personal
      // partial unique index — treat the duplicate as success (grant exists).
      if (error.code === UNIQUE_VIOLATION) return { ok: true };
      return { ok: false, reason: "error" };
    }
  }
  revalidatePath(`/${input.locale}/dashboard/admin/billing`);
  return { ok: true };
}

export async function revokePilotAccessAction(input: {
  locale: string;
  ownerId: string;
  planKey: string;
}): Promise<AdminBillingResult> {
  if (!(await isSuperadmin())) return { ok: false, reason: "not_admin" };
  const sb: SupabaseClient = admin();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (sb as any)
    .from("billing_subscriptions")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("owner_id", input.ownerId)
    .eq("plan_key", input.planKey)
    .like("provider_subscription_id", "manual_%");
  if (error) {
    if (error.code === RELATION_ABSENT) return { ok: false, reason: "needs_migration" };
    return { ok: false, reason: "error" };
  }
  revalidatePath(`/${input.locale}/dashboard/admin/billing`);
  return { ok: true };
}

export type OrganizationInvoicePlanResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not_admin"
        | "invalid"
        | "organization_not_found"
        | "organization_has_no_owner"
        | "organization_has_subscription"
        | "organization_has_open_checkout"
        | "nothing_to_end"
        | "needs_migration"
        | "error";
    };

const INVOICE_PLAN_REFUSALS = [
  "organization_not_found",
  "organization_has_no_owner",
  "organization_has_subscription",
  "organization_has_open_checkout",
] as const;

/**
 * The plan of an ORGANIZATION that pays by invoice: given until a date, or ended
 * now (`validUntil: null`). Written in LIVE mode for the organization, so the one
 * entitlement lookup honours it for everyone who acts there. The database
 * function (20261221231000) writes the plan and its audit row together: who,
 * which invoice, until when. No payment happens here.
 */
export async function setOrganizationInvoicePlanAction(input: {
  locale: string;
  organizationId: string;
  planKey: string;
  /** Last day of the plan, YYYY-MM-DD; null ends it now. */
  validUntil: string | null;
  invoiceReference: string;
}): Promise<OrganizationInvoicePlanResult> {
  if (!(await isSuperadmin())) return { ok: false, reason: "not_admin" };
  const supabase = await createClient();
  const actor = (await supabase.auth.getUser()).data.user?.id;
  if (!actor) return { ok: false, reason: "not_admin" };

  const invoice = input.invoiceReference.trim();
  const until = input.validUntil === null ? null : new Date(`${input.validUntil}T23:59:59Z`);
  if (
    !UUID.test(input.organizationId) ||
    !(PAID_ORGANIZATION_PLAN_KEYS as readonly string[]).includes(input.planKey) ||
    (until !== null && (Number.isNaN(until.getTime()) || until.getTime() <= Date.now() || !invoice || invoice.length > 64))
  ) {
    return { ok: false, reason: "invalid" };
  }

  const write = () => admin().rpc("set_organization_invoice_plan_v1", {
    p_organization_id: input.organizationId,
    p_plan_key: input.planKey,
    p_until: until?.toISOString() ?? null,
    p_invoice_reference: invoice || null,
    p_actor_profile_id: actor,
  });
  let { data, error } = await write();
  // A card checkout past its window: ask Stripe whether it ended unpaid, then once more.
  if (String(error?.message ?? "").includes("organization_has_open_checkout")) {
    const provider = await getBillingProvider();
    const closed = provider.id !== "stripe_live" ? 0 : await closeEndedOrganizationCheckouts({
      organizationId: input.organizationId,
      testMode: false,
      endedUnpaid: (sessionId) => checkoutSessionEndedUnpaid(provider, sessionId),
    });
    if (closed > 0) ({ data, error } = await write());
  }
  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") return { ok: false, reason: "needs_migration" };
    const refusal = INVOICE_PLAN_REFUSALS.find((r) => String(error.message ?? "").includes(r));
    if (refusal) return { ok: false, reason: refusal };
    if (/invalid_until|invalid_plan|invoice_reference_required/.test(String(error.message ?? ""))) {
      return { ok: false, reason: "invalid" };
    }
    return { ok: false, reason: "error" };
  }
  if (data === "nothing_to_end") return { ok: false, reason: "nothing_to_end" };
  if (/^[a-z]{2}$/.test(input.locale)) revalidatePath(`/${input.locale}/dashboard/admin/billing`);
  return { ok: true };
}

export interface InvoicePlanOrganization {
  readonly id: string;
  readonly name: string;
  /** The plan it holds by invoice now, if any. */
  readonly planKey: string | null;
  readonly validUntil: string | null;
}

/** Organizations a plan can be given to, each with the invoice plan it holds.
 *  `null` = could not be read (never shown as an empty list). */
export async function listInvoicePlanOrganizations(): Promise<InvoicePlanOrganization[] | null> {
  if (!(await isSuperadmin())) return null;
  const sb = admin();
  const [orgs, grants] = await Promise.all([
    sb
      .from("organizations")
      .select("id, display_name, legal_name")
      .eq("claim_state", "claimed")
      .is("archived_at", null)
      .limit(1000),
    sb
      .from("billing_subscriptions")
      .select("organization_id, plan_key, current_period_end")
      .eq("test_mode", false)
      .eq("status", "active")
      .like("provider_subscription_id", "manual_%")
      .not("organization_id", "is", null)
      .gt("current_period_end", new Date().toISOString())
      .limit(1000),
  ]);
  if (orgs.error || grants.error) return null;
  const held = new Map<string, { plan_key: string; current_period_end: string }>(
    (grants.data ?? []).map((g: { organization_id: string; plan_key: string; current_period_end: string }) => [g.organization_id, g]),
  );
  const named = ((orgs.data ?? []) as Array<{ id: string; display_name: string | null; legal_name: string | null }>)
    .map((o) => ({ id: o.id, name: o.legal_name?.trim() || o.display_name?.trim() || o.id }));
  const uses = new Map<string, number>();
  for (const o of named) uses.set(o.name, (uses.get(o.name) ?? 0) + 1);
  return named
    .map((o) => ({
      id: o.id,
      // Two organizations of the same name are told apart by their id.
      name: uses.get(o.name) === 1 ? o.name : `${o.name} (${o.id.slice(0, 8)})`,
      planKey: held.get(o.id)?.plan_key ?? null,
      validUntil: held.get(o.id)?.current_period_end ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Stripe Tax review (owner order 2026-10-23): a platform admin marks one tax
 * evidence row reviewed. Records who and when; never changes an amount, a tax
 * line or the reason the row was flagged. Superadmin-only (re-checked in the
 * store as well).
 */
export async function markTaxEvidenceReviewedAction(input: {
  locale: string;
  evidenceId: string;
}): Promise<
  { ok: true } | { ok: false; reason: "not_admin" | "invalid" | "not_found" | "needs_migration" | "error" }
> {
  if (!(await isSuperadmin())) return { ok: false, reason: "not_admin" };
  if (!UUID.test(input.evidenceId)) return { ok: false, reason: "invalid" };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const reviewer = data.user?.id;
  if (!reviewer) return { ok: false, reason: "not_admin" };
  const res = await markTaxEvidenceReviewed({ id: input.evidenceId, reviewerProfileId: reviewer });
  if (res !== "ok") {
    return { ok: false, reason: res === "needs-migration" ? "needs_migration" : res };
  }
  if (/^[a-z]{2}$/.test(input.locale)) revalidatePath(`/${input.locale}/dashboard/admin/billing`);
  return { ok: true };
}
