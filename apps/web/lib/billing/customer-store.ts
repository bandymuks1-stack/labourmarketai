import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { getBillingConfig } from "@/lib/billing/config";
import { getBillingProvider } from "@/lib/billing/provider";
import {
  customerMetadata,
  subjectCustomerIdempotencyKey,
  subjectCustomerMetadata,
} from "@/lib/billing/metadata-core";
import type { BillingSubject } from "@/lib/billing/billing-subject";
import { hasOrganizationCapability, type GovernanceRole } from "@/lib/company/role-capabilities";

/**
 * Billing customer store (Stripe TEST subscriptions v1) — the SERVER-only
 * profile ↔ provider-customer mapping over `billing_customers` (applied
 * migration 20260613200000). One TEST customer per profile:
 *   - lookup is always by the AUTHENTICATED caller's profile id — a caller can
 *     never supply someone else's customer id;
 *   - creation goes through the provider seam (adapter-only SDK access) with
 *     canonical metadata and a per-profile idempotency key;
 *   - a concurrent create race resolves via the unique (owner_id, provider)
 *     constraint → re-read, never a second mapping;
 *   - degrades honestly to "needs-migration" if the table is absent.
 */

const RELATION_ABSENT = "42P01";
const UNIQUE_VIOLATION = "23505";
const UNDEFINED_COLUMN = "42703";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function admin(): any {
  return createAdminClient();
}

export type CustomerLookup =
  | { status: "found"; customerId: string }
  | { status: "absent" }
  | { status: "needs-migration" };

/**
 * The caller's OWN stored customer id for the ACTIVE adapter mode (or absent).
 * Billing safety v1: a `cus_` id minted in Stripe TEST does not exist in LIVE
 * (and vice versa) — handing one across would make Checkout fail "No such
 * customer". The mapping is therefore per (owner, provider, MODE); the store
 * reads the mode from the billing config, never from a caller.
 */
export async function findBillingCustomer(
  ownerId: string,
): Promise<CustomerLookup> {
  const payerQuery = () =>
    admin()
      .from("billing_customers")
      .select("provider_customer_id")
      .eq("owner_id", ownerId)
      .eq("provider", "stripe")
      .eq("test_mode", getBillingConfig().testMode);
  // OI-197 step 7: the PAYER customer only — the row this lookup always read.
  // A person's own customer (subject_type 'profile') or an organization's
  // (subject_type 'organization') may sit next to it for the same owner and
  // must never be picked up here. Until 20261209210000 is applied the column
  // does not exist (42703) and the legacy query is the same row set.
  let { data, error } = await payerQuery().eq("subject_type", "payer").maybeSingle();
  if (error?.code === UNDEFINED_COLUMN) {
    ({ data, error } = await payerQuery().maybeSingle());
  }
  if (error) {
    if (error.code === RELATION_ABSENT) return { status: "needs-migration" };
    return { status: "absent" };
  }
  if (!data?.provider_customer_id) return { status: "absent" };
  return { status: "found", customerId: data.provider_customer_id };
}

export type EnsureCustomerResult =
  | { ok: true; customerId: string }
  | { ok: false; reason: "needs-migration" | "provider_inactive" | string };

/**
 * Find-or-create the caller's TEST customer. Reuses the stored mapping;
 * otherwise creates ONE provider customer (idempotent) and persists it.
 */
export async function ensureBillingCustomer(user: {
  id: string;
  email?: string | null;
}): Promise<EnsureCustomerResult> {
  const existing = await findBillingCustomer(user.id);
  if (existing.status === "needs-migration") {
    return { ok: false, reason: "needs-migration" };
  }
  if (existing.status === "found") {
    return { ok: true, customerId: existing.customerId };
  }

  const provider = await getBillingProvider();
  if (!provider.active) return { ok: false, reason: "provider_inactive" };

  const created = await provider.createCustomer({
    ownerId: user.id,
    email: user.email ?? null,
    metadata: customerMetadata(user.id),
  });
  if (!created.ok) return { ok: false, reason: created.reason };

  const { error } = await admin().from("billing_customers").insert({
    owner_id: user.id,
    provider: "stripe",
    provider_customer_id: created.customerId,
    // The adapter reports the mode the customer was minted in — evidence, not
    // an assumption (a LIVE customer row is never labelled test).
    test_mode: created.testMode,
  });
  if (error) {
    if (error.code === UNIQUE_VIOLATION) {
      // Concurrent request already persisted a mapping — use THAT one so the
      // stored mapping stays the single source of truth.
      const raced = await findBillingCustomer(user.id);
      if (raced.status === "found") {
        return { ok: true, customerId: raced.customerId };
      }
    }
    if (error.code === RELATION_ABSENT) {
      return { ok: false, reason: "needs-migration" };
    }
    return { ok: false, reason: "store_error" };
  }
  return { ok: true, customerId: created.customerId };
}

// ── OI-197 step 7: a Stripe customer per BILLING SUBJECT ─────────────────────
// A person's own purchases (subject `profile` = profiles.id) and an
// organization's (subject `organization` = organizations.id) each get their
// OWN Stripe customer, never the payer customer above and never each other's
// (unique (provider, provider_customer_id) in the database). The organization
// checkout uses `ensureSubjectBillingCustomer`: a plan belongs to the
// organization. Subscriptions sold before that stay on the payer customer they
// were bought with and are still managed through the organization's row.

/** The subject's OWN stored customer in the given mode, or absent. */
export async function findSubjectBillingCustomer(input: {
  subject: BillingSubject;
  testMode: boolean;
}): Promise<CustomerLookup> {
  let q = admin()
    .from("billing_customers")
    .select("provider_customer_id")
    .eq("provider", "stripe")
    .eq("test_mode", input.testMode)
    .eq("subject_type", input.subject.type);
  q = input.subject.type === "organization"
    ? q.eq("organization_id", input.subject.id)
    : q.eq("owner_id", input.subject.id);
  const { data, error } = await q.maybeSingle();
  if (error) {
    // Until 20261209210000 is applied there is no per-subject customer at all.
    if (error.code === RELATION_ABSENT || error.code === UNDEFINED_COLUMN) {
      return { status: "needs-migration" };
    }
    return { status: "absent" };
  }
  if (!data?.provider_customer_id) return { status: "absent" };
  return { status: "found", customerId: data.provider_customer_id };
}

/**
 * Find-or-create the subject's own customer. `payer` is the signed-in person
 * acting (for a profile subject: the person themself — enforced here). The
 * subject is always server-resolved (resolveBillingSubject), never a client
 * value. Fails closed while the schema is not applied (no fallback to the
 * payer customer: that would share it between a person and an organization).
 */
export async function ensureSubjectBillingCustomer(input: {
  subject: BillingSubject;
  payer: { id: string; email?: string | null };
  testMode: boolean;
}): Promise<EnsureCustomerResult> {
  if (input.subject.type === "profile" && input.subject.id !== input.payer.id) {
    return { ok: false, reason: "subject_payer_mismatch" };
  }
  const existing = await findSubjectBillingCustomer(input);
  if (existing.status === "needs-migration") return { ok: false, reason: "needs-migration" };
  if (existing.status === "found") {
    if (input.subject.type === "organization") {
      await syncOrganizationCustomerEmail({ customerId: existing.customerId, actorId: input.payer.id });
    }
    return { ok: true, customerId: existing.customerId };
  }

  const provider = await getBillingProvider();
  if (!provider.active) return { ok: false, reason: "provider_inactive" };
  const created = await provider.createCustomer({
    ownerId: input.payer.id,
    email: input.payer.email ?? null,
    metadata: {
      ...subjectCustomerMetadata({ subject: input.subject, ownerId: input.payer.id }),
      // The marker syncOrganizationCustomerEmail compares with.
      ...(input.subject.type === "organization" && input.payer.email ? { billing_contact_email: input.payer.email } : {}),
    },
    idempotencyKey: subjectCustomerIdempotencyKey(input.subject),
  });
  if (!created.ok) return { ok: false, reason: created.reason };
  if (created.testMode !== input.testMode) return { ok: false, reason: "mode_mismatch" };

  const { error } = await admin().from("billing_customers").insert({
    // An organization's customer belongs to no person: erasing or losing the
    // person who started the checkout never touches it.
    owner_id: input.subject.type === "organization" ? null : input.payer.id,
    provider: "stripe",
    provider_customer_id: created.customerId,
    test_mode: created.testMode,
    subject_type: input.subject.type,
    organization_id: input.subject.type === "organization" ? input.subject.id : null,
  });
  if (error) {
    if (error.code === UNIQUE_VIOLATION) {
      const raced = await findSubjectBillingCustomer(input);
      if (raced.status === "found") return { ok: true, customerId: raced.customerId };
    }
    if (error.code === RELATION_ABSENT || error.code === UNDEFINED_COLUMN) {
      return { ok: false, reason: "needs-migration" };
    }
    return { ok: false, reason: "store_error" };
  }
  return { ok: true, customerId: created.customerId };
}

/**
 * An ORGANIZATION's Stripe customer is created with the e-mail of whoever
 * started the first checkout; invoices and payment reminders go there. Once
 * that person no longer manages the organization's billing the address becomes
 * the acting manager's, else the first owner's. An address the organization
 * set itself in the portal (it differs from the one we stamped) is left alone.
 * Returns the new address, or null when nothing changed. Never throws.
 */
export async function syncOrganizationCustomerEmail(input: {
  customerId: string;
  actorId?: string;
}): Promise<string | null> {
  const contact = await reconcileOrganizationBillingContact(input);
  return contact.changed ? contact.email : null;
}

/**
 * Review of #4053 — the ONE address a billing notice with Stripe's hosted
 * invoice link may go to: the organization customer's CURRENT, AUTHORISED
 * billing contact, after the same reconciliation as above —
 *   - the address an active billing manager stands behind (our stamp of a
 *     manager, or the address just moved to one), or
 *   - an address the organization set itself in the portal (only billing
 *     managers reach the portal), read from Stripe NOW.
 * Never the `customer_email` an invoice event carries: that is a snapshot from
 * when the invoice was made and may name someone who left. null = no
 * authorised address is known (no organization customer, no manager, a read
 * failed): the caller then writes to the verified active owners instead.
 */
export async function authorisedOrganizationBillingEmail(input: { customerId: string }): Promise<string | null> {
  return (await reconcileOrganizationBillingContact(input)).email;
}

function cleanEmail(v: unknown): string | null {
  return typeof v === "string" && v.trim().includes("@") ? v.trim() : null;
}

async function reconcileOrganizationBillingContact(input: {
  customerId: string;
  actorId?: string;
}): Promise<{ email: string | null; changed: boolean }> {
  const none = { email: null, changed: false };
  try {
    const db = admin();
    const { data: mapping, error: mappingError } = await db
      .from("billing_customers")
      .select("organization_id")
      .eq("provider", "stripe")
      .eq("provider_customer_id", input.customerId)
      .eq("subject_type", "organization")
      .maybeSingle();
    if (mappingError || !mapping?.organization_id) return none;

    const { data: members, error: membersError } = await db
      .from("company_memberships")
      .select("profile_id, role")
      .eq("organization_id", mapping.organization_id)
      .eq("status", "active");
    if (membersError) return none;
    const managers = ((members ?? []) as { profile_id: string; role: GovernanceRole }[])
      .filter((m) => hasOrganizationCapability(m.role, "manage-billing"))
      .sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner"))
      .map((m) => m.profile_id);
    if (managers.length === 0) return none;

    const provider = await getBillingProvider();
    if (!provider.retrieveCustomerContact || !provider.updateCustomerContact) return none;
    const contact = await provider.retrieveCustomerContact(input.customerId);
    if (!contact.ok) return none;
    const currentEmail = cleanEmail(contact.email);
    const setBy = contact.metadata.billing_contact_id ?? contact.metadata.owner_id ?? null;
    // An active billing manager stands behind the current address.
    if (setBy && managers.includes(setBy)) return { email: currentEmail, changed: false };
    const current = currentEmail?.toLowerCase() ?? null;
    // Set by the organization itself in the portal: authorised, left alone.
    if (current && current !== (contact.metadata.billing_contact_email ?? "").trim().toLowerCase()) {
      return { email: currentEmail, changed: false };
    }

    const nextId = input.actorId && managers.includes(input.actorId) ? input.actorId : managers[0];
    const { data: profile } = await db.from("profiles").select("email").eq("id", nextId).maybeSingle();
    const email = cleanEmail(profile?.email);
    if (!email) return none;
    const updated = await provider.updateCustomerContact({ customerId: input.customerId, email, contactId: nextId });
    return updated.ok ? { email, changed: true } : none;
  } catch {
    return none;
  }
}
