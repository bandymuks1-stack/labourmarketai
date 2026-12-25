import "server-only";

/**
 * Billing notices (OI-190) — the IO half: who receives a billing notice, and
 * the send. Reuses the platform's ONE transactional e-mail path
 * (`guardedSendTransactionalEmail`: the durable send ledger + caps, synthetic
 * address suppression, truthful provider outcomes) — no second pipeline.
 *
 * RECIPIENT = the organization's billing contact, else its owner(s):
 *   billing contact = the billing e-mail Stripe holds for the customer, as the
 *     signed invoice event carries it (`customer_email`) — never persisted;
 *   none (a dispute event names no e-mail) → every ACTIVE `owner` membership
 *     of the organization (provider customer → `billing_subscriptions.
 *     organization_id`, same mode) → their `profiles.email`.
 * `companies.contact_email` is NOT read: it is a minimized private column
 * (K2-1 v2) reachable only through the member-scoped reader.
 * Language: the first owner's stored `profiles.locale`, else English.
 *
 * Integration point (#3320, open): when its platform e-mail delivery store
 * (retry + delivery control) lands, `sendOne` below is the single call to move
 * onto it. Until then a failed send is logged with a reason code and not
 * retried — the webhook result never depends on an e-mail.
 *
 * NEVER THROWS, never logs an address or a body. A personal (non-organization)
 * subscription gets no notice: only the organization plan is sold.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import { guardedSendTransactionalEmail } from "@/lib/email/send-ledger-store";
import { buildBillingNoticeEmail, billingNoticeLocaleFor } from "@/lib/billing/billing-notice-copy";
import type { BillingNotice } from "@/lib/billing/billing-notice-core";
import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";

export type BillingNoticeOutcome =
  | { readonly kind: "sent"; readonly recipients: number }
  | { readonly kind: "skipped"; readonly reason: "no_customer" | "no_organization" | "no_recipient" | "not_configured" | "already_sent" }
  | { readonly kind: "failed"; readonly reason: string };

/** Greppable marker for a billing notice that did not reach anyone. Codes only. */
export const BILLING_NOTICE_FAILED = "[billing/notice] not delivered";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

function validEmail(v: unknown): v is string {
  return typeof v === "string" && v.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/**
 * The ONE organization a notice is about (S2, review of #4056). By the event's
 * subscription when it names one (exact). Otherwise by the provider customer —
 * but only when that customer pays for exactly ONE organization: a payer of
 * several organizations cannot be attributed, and a notice to the wrong
 * organization's owners is worse than none (logged as no_organization).
 */
export async function organizationForNotice(
  db: AnyClient,
  ref: { readonly providerSubscriptionId?: string | null; readonly providerCustomerId: string | null },
  testMode: boolean,
): Promise<string | null> {
  if (ref.providerSubscriptionId) {
    const { data, error } = await db
      .from("billing_subscriptions")
      .select("organization_id")
      .eq("provider", "stripe")
      .eq("provider_subscription_id", ref.providerSubscriptionId)
      .eq("test_mode", testMode)
      .not("organization_id", "is", null)
      .limit(1);
    if (!error && Array.isArray(data) && data.length > 0) {
      const id = (data[0] as { organization_id?: unknown }).organization_id;
      if (typeof id === "string") return id;
    }
  }
  if (!ref.providerCustomerId) return null;
  const { data, error } = await db
    .from("billing_subscriptions")
    .select("organization_id")
    .eq("provider_customer_id", ref.providerCustomerId)
    .eq("test_mode", testMode)
    .not("organization_id", "is", null)
    .limit(50);
  if (error || !Array.isArray(data) || data.length === 0) return null;
  const orgs = new Set(
    (data as { organization_id?: unknown }[])
      .map((r) => r.organization_id)
      .filter((v): v is string => typeof v === "string"),
  );
  return orgs.size === 1 ? [...orgs][0] : null;
}

export type BillingNoticeRecipients = { readonly emails: readonly string[]; readonly locale: string | null };

/** The billing contact, else the active owners; plus the language to write in. */
export async function resolveBillingNoticeRecipients(
  db: AnyClient,
  organizationId: string,
  billingEmail: string | null,
): Promise<BillingNoticeRecipients> {
  let locale: string | null = null;
  const owners: string[] = [];
  const { data: members } = await db
    .from("company_memberships")
    .select("profile_id")
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .eq("role", "owner");
  const ownerIds = ((members ?? []) as { profile_id?: unknown }[])
    .map((m) => m.profile_id)
    .filter((v): v is string => typeof v === "string");
  if (ownerIds.length > 0) {
    const { data: profiles } = await db.from("profiles").select("id, email, locale").in("id", ownerIds);
    for (const id of ownerIds) {
      const p = ((profiles ?? []) as { id?: unknown; email?: unknown; locale?: unknown }[]).find((r) => r.id === id);
      if (!p) continue;
      if (locale === null && typeof p.locale === "string" && p.locale.length > 0) locale = p.locale;
      if (validEmail(p.email)) owners.push(p.email.trim());
    }
  }

  if (validEmail(billingEmail)) return { emails: [billingEmail.trim()], locale };
  return { emails: [...new Set(owners.map((e) => e.toLowerCase()))], locale };
}

/**
 * N4 (review of #4056): claim the ONE billing notice of an event (per event
 * id and template) before it is sent, so a redelivery (or a concurrent delivery) never sends it twice. The
 * claim is a conditional write on the event's own record
 * (`payload.noticeClaim`, set only while still empty — one winner); the notice
 * template is stored as the claim value. A claim that cannot be written sends
 * nothing (a missed notice is logged; a double one cannot be undone).
 */
export async function claimWebhookNotice(
  db: AnyClient,
  eventId: string,
  template: string,
): Promise<"claimed" | "already" | "error"> {
  try {
    const sb = db;
    const { data: rec, error } = await sb
      .from("payment_webhook_events")
      .select("payload")
      .eq("event_id", eventId)
      .maybeSingle();
    if (error || !rec) return "error";
    const payload =
      rec.payload && typeof rec.payload === "object" ? (rec.payload as Record<string, unknown>) : {};
    if (typeof payload.noticeClaim === "string") return "already";
    const { data: won, error: updErr } = await sb
      .from("payment_webhook_events")
      .update({ payload: { ...payload, noticeClaim: template } })
      .eq("event_id", eventId)
      .is("payload->>noticeClaim", null)
      .select("event_id");
    if (updErr) return "error";
    return Array.isArray(won) && won.length > 0 ? "claimed" : "already";
  } catch {
    return "error";
  }
}

export async function sendBillingNotice(
  notice: BillingNotice,
  ctx: {
    readonly testMode: boolean;
    /** The webhook event id: the notice is sent at most once per event (N4). */
    readonly eventId?: string;
  },
): Promise<BillingNoticeOutcome> {
  try {
    if (!notice.providerCustomerId && !notice.providerSubscriptionId) return { kind: "skipped", reason: "no_customer" };
    let db: AnyClient;
    try {
      db = createAdminClient();
    } catch {
      return { kind: "skipped", reason: "not_configured" };
    }
    const organizationId = await organizationForNotice(db, notice, ctx.testMode);
    if (!organizationId) return { kind: "skipped", reason: "no_organization" };
    if (ctx.eventId) {
      const claim = await claimWebhookNotice(db, ctx.eventId, notice.kind);
      if (claim === "already") return { kind: "skipped", reason: "already_sent" };
      if (claim === "error") {
        console.warn(BILLING_NOTICE_FAILED, { kind: notice.kind, reason: "claim_failed" });
        return { kind: "failed", reason: "claim_failed" };
      }
    }
    const recipients = await resolveBillingNoticeRecipients(db, organizationId, notice.billingEmail ?? null);
    if (recipients.emails.length === 0) {
      console.warn(BILLING_NOTICE_FAILED, { kind: notice.kind, reason: "no_recipient" });
      return { kind: "skipped", reason: "no_recipient" };
    }
    const locale = billingNoticeLocaleFor(recipients.locale);
    const email = buildBillingNoticeEmail({
      kind: notice.kind,
      locale,
      accountUrl: `${CANONICAL_ORIGIN}/${locale}/dashboard/account`,
      invoiceUrl: notice.hostedInvoiceUrl,
      testMode: ctx.testMode,
      // M13: the checkout refuses any version but the pinned one, so the first
      // paid invoice was ordered under exactly this version and text hash.
      terms: notice.firstPayment
        ? { version: PAID_SERVICES_TERMS.version, sha256: PAID_SERVICES_TERMS.documentSha256 }
        : null,
    });
    let sent = 0;
    let lastFailure: string | null = null;
    for (const to of recipients.emails) {
      const r = await guardedSendTransactionalEmail(
        { to, subject: email.subject, text: email.text },
        { kind: "transactional", organizationId },
      );
      if (r.status === "sent" || r.status === "logged") sent += 1;
      else if (r.status === "failed") lastFailure = r.reason;
      else if (r.status === "not_configured") lastFailure = "not_configured";
    }
    if (sent > 0) return { kind: "sent", recipients: sent };
    console.warn(BILLING_NOTICE_FAILED, { kind: notice.kind, reason: lastFailure ?? "not_sent" });
    return { kind: "failed", reason: lastFailure ?? "not_sent" };
  } catch {
    console.warn(BILLING_NOTICE_FAILED, { kind: notice.kind, reason: "thrown" });
    return { kind: "failed", reason: "thrown" };
  }
}
