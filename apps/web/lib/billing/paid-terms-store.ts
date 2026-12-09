import "server-only";

import { randomUUID } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";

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
 */

export type RecordPaidTermsResult =
  | { kind: "recorded"; id: string }
  | { kind: "error"; reason: string };

export async function recordPaidTermsAcceptance(input: {
  organizationId: string | null;
  userId: string;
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
      organization_id: input.organizationId,
      user_id: input.userId,
      plan_key: input.planKey,
      terms_slug: PAID_SERVICES_TERMS.slug,
      terms_version: PAID_SERVICES_TERMS.version,
      terms_document_sha256: PAID_SERVICES_TERMS.documentSha256,
      business_buyer_confirmed: true,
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
