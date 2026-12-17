import "server-only";

import { randomUUID } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  PAID_SERVICES_TERMS,
  evaluatePaidTermsAcceptance,
  resolveCheckoutBuyerType,
  type PaidTermsBuyerType,
  type PaidTermsRejectReason,
  type PaidTermsSubjectType,
} from "@/lib/billing/paid-terms-core";
import { isActiveLocale } from "@/lib/i18n/config";

/**
 * Paid Services Terms acceptance store (OI-188) — the SERVER-only writer of
 * `billing_paid_terms_acceptances` (service role; the table has no
 * authenticated write policy and no UPDATE/DELETE grant: append-only).
 *
 * The checkout route calls this BEFORE it asks the provider for a Checkout
 * Session and refuses the session on anything but `recorded` — an order
 * without a stored acceptance must not exist. There is deliberately no
 * pre-apply fallback: before the table is applied (42P01) the write fails and
 * the checkout fails closed like on any other write error.
 *
 * Buyer-neutral (OI-193): the row names the billing subject type
 * (organization | profile) and the buyer type (business | consumer). The
 * table's CHECKs bind them: a business row carries the B2B confirmation, a
 * profile subject carries no organization. `consumer` rows come only from a
 * person's add-on order, which is off until the consumer terms exist.
 */

export type RecordPaidTermsResult =
  | { kind: "recorded"; id: string }
  | { kind: "error"; reason: string };

export async function recordPaidTermsAcceptance(input: {
  /** organization → organizationId set; profile → the buyer's own identity, organizationId null. */
  subjectType: PaidTermsSubjectType;
  organizationId: string | null;
  userId: string;
  /** From the verdict (evaluatePaidTermsAcceptance): `business` is the only path sold today. */
  buyerType: PaidTermsBuyerType;
  planKey: string;
  locale: string | null;
  testMode: boolean;
  checkoutOperationId: string | null;
  source?: string;
  /** A consumer order (OI-197): the consumer terms accepted. Their verdict also
   *  required the express request to start within the withdrawal period, so
   *  that moment is recorded. Absent = the B2B terms, exactly as before. */
  consumerTerms?: { readonly slug: string; readonly version: string; readonly documentSha256: string };
}): Promise<RecordPaidTermsResult> {
  // The B2B text never covers a consumer, and a consumer text never a business.
  if ((input.buyerType === "consumer") !== Boolean(input.consumerTerms)) {
    return { kind: "error", reason: "terms_buyer_mismatch" };
  }
  const terms = input.consumerTerms ?? PAID_SERVICES_TERMS;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = createAdminClient() as any;
  // The id is minted here (as in checkout-operations-store): no read-back.
  const id = randomUUID();
  const { error } = await sb
    .from("billing_paid_terms_acceptances")
    .insert({
      id,
      subject_type: input.subjectType,
      organization_id: input.subjectType === "organization" ? input.organizationId : null,
      user_id: input.userId,
      buyer_type: input.buyerType,
      plan_key: input.planKey,
      terms_slug: terms.slug,
      terms_version: terms.version,
      terms_document_sha256: terms.documentSha256,
      // The verdict already refused a business buyer without the confirmation;
      // a consumer never carries it (DB CHECKs mirror both).
      business_buyer_confirmed: input.buyerType === "business",
      // A consumer's express request to start within the 14 days. Never on a
      // business row (DB CHECK).
      withdrawal_acknowledged_at: input.consumerTerms ? new Date().toISOString() : null,
      locale: input.locale,
      test_mode: input.testMode,
      checkout_operation_id: input.checkoutOperationId,
      source: input.source ?? "web",
    });
  if (error) {
    return { kind: "error", reason: String(error.code ?? "insert_failed") };
  }
  return { kind: "recorded", id };
}

export type PaidTermsForOrderResult =
  | { ok: true; acceptanceId: string }
  | { ok: false; status: number; reason: PaidTermsRejectReason | "terms_acceptance_unavailable" };

/**
 * ONE helper for every paid order that is not a Checkout Session (terms v4
 * M6: a plan change): the server verdict on what the request carries
 * (paid-terms-core) and, only when it holds, the append-only acceptance row in
 * the SAME table the checkout writes. No stored acceptance → no order: a
 * write failure (also 42P01 before the table is applied) answers 503.
 */
export async function acceptPaidTermsForOrder(input: {
  acceptedTermsVersion?: string | null;
  businessBuyerConfirmed?: unknown;
  locale?: string | null;
  organizationId: string | null;
  userId: string;
  planKey: string;
  testMode: boolean;
  source: string;
}): Promise<PaidTermsForOrderResult> {
  // Buyer-neutral (OI-193): an organization order is the organization's; an
  // order without one is the buyer's own profile.
  const subjectType: PaidTermsSubjectType = input.organizationId ? "organization" : "profile";
  const verdict = evaluatePaidTermsAcceptance({
    acceptedTermsVersion: input.acceptedTermsVersion,
    businessBuyerConfirmed: input.businessBuyerConfirmed,
    buyerType: resolveCheckoutBuyerType({ subjectType }),
  });
  if (!verdict.ok) return { ok: false, status: verdict.status, reason: verdict.reason };
  const recorded = await recordPaidTermsAcceptance({
    subjectType,
    organizationId: input.organizationId,
    userId: input.userId,
    buyerType: verdict.buyerType,
    planKey: input.planKey,
    locale: isActiveLocale(input.locale) ? (input.locale as string) : null,
    testMode: input.testMode,
    checkoutOperationId: null,
    source: input.source,
  });
  if (recorded.kind !== "recorded") return { ok: false, status: 503, reason: "terms_acceptance_unavailable" };
  return { ok: true, acceptanceId: recorded.id };
}
