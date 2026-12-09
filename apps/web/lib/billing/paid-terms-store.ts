import "server-only";

import { randomUUID } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  PAID_SERVICES_TERMS,
  type PaidTermsBuyerType,
  type PaidTermsSubjectType,
} from "@/lib/billing/paid-terms-core";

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
 * profile subject carries no organization. Only `business` is written today.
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
}): Promise<RecordPaidTermsResult> {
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
      terms_slug: PAID_SERVICES_TERMS.slug,
      terms_version: PAID_SERVICES_TERMS.version,
      terms_document_sha256: PAID_SERVICES_TERMS.documentSha256,
      // The verdict already refused a business buyer without the confirmation;
      // a consumer never carries it (DB CHECKs mirror both).
      business_buyer_confirmed: input.buyerType === "business",
      // TODO(OI-193 consumer-checkout): the consumer's withdrawal
      // acknowledgement for an immediately supplied item. Never on a business row.
      withdrawal_acknowledged_at: null,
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
