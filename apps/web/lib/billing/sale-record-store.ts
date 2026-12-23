import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  EU_COUNTRIES,
  OSS_THRESHOLD_CENTS,
  SELLER_COUNTRY,
  ossStatus,
  type invoiceSaleReviewReason,
  type OssTotalRow,
  type SaleRecordRow,
} from "@/lib/billing/sale-record-core";

/**
 * Sale record store (owner decision 2026-12-09) — service role only.
 * `billing_sale_records` is append-only (grants: SELECT + INSERT): a webhook
 * redelivery collides on (provider, object_kind, provider_object_id), and the
 * second event of the same payment on (provider, provider_payment_intent_id);
 * both are answered "duplicate". Until 20261209210000 + 20261214120000 are
 * applied: "needs-migration".
 */
/** Not applied yet: Postgres' own answer, or PostgREST's schema cache. */
const NOT_APPLIED = new Set(["42P01", "PGRST205"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function admin(): any {
  return createAdminClient();
}

/** Use the existing operator review queue for both webhooks and Stripe backfill.
 * A new adjustment is a new review. Replays preserve earlier operator decisions.
 */
export async function queueInvoiceSaleReview(
  event: { id: string; testMode: boolean; object: Record<string, unknown> },
  reason: NonNullable<ReturnType<typeof invoiceSaleReviewReason>> | "historical_gross_mismatch" | "renewal_vat_check",
  storedGross?: number,
): Promise<void> {
  const o = event.object;
  if (typeof o.id !== "string" || !o.id) throw new Error("invoice_sale_review_without_invoice");
  const values = [o.total, o.amount_paid, o.amount_due, o.amount_remaining, o.starting_balance,
    o.ending_balance, o.pre_payment_credit_notes_amount, o.post_payment_credit_notes_amount];
  const snapshot = values.map(v => typeof v === "number" && Number.isSafeInteger(v) ? v : null);
  const reviewId = ["internal:sale-review", event.testMode ? "test" : "live", o.id, reason, ...snapshot].join(":");
  const evidence: Record<string, unknown> = { invoice_id: o.id, source_event_id: event.id };
  if (storedGross !== undefined) {
    evidence.recorded_gross = storedGross;
    evidence.invoice_gross = o.total;
  }
  await persistSaleReview(storedGross === undefined ? reviewId : `${reviewId}:${storedGross}`, event.testMode, reason, evidence);
}

/** Credit-note adjustments arrive on their own lifecycle, independent of the invoice's age.
 * The note ID and verified event ID distinguish separate same-value adjustments and voids.
 */
export async function queueCreditNoteReview(event: {
  id: string; type: string; testMode: boolean; object: Record<string, unknown>;
}): Promise<void> {
  const note = event.object;
  const invoice = note.invoice;
  const invoiceId = typeof invoice === "string" ? invoice :
    invoice && typeof invoice === "object" && "id" in invoice ? invoice.id : null;
  if (typeof invoiceId !== "string" || !invoiceId || typeof note.id !== "string" || !note.id) {
    throw new Error("credit_note_missing_identifiers");
  }
  const key = ["internal:sale-review", event.testMode ? "test" : "live", invoiceId, note.id, event.id].join(":");
  await persistSaleReview(key, event.testMode, "credit_note", {
    invoice_id: invoiceId, credit_note_id: note.id, source_event_id: event.id, source_event_type: event.type,
  });
}

async function persistSaleReview(key: string, testMode: boolean, reason: string, evidence: Record<string, unknown>) {
  const { error } = await admin().from("payment_webhook_events").upsert({
    provider: "stripe", event_id: key, event_type: "internal.invoice_sale_review",
    test_mode: testMode, processed: true, processed_at: new Date().toISOString(),
    error: `sale_record_${reason}`, payload: evidence,
  }, { onConflict: "provider,event_id", ignoreDuplicates: true });
  if (error) throw new Error("invoice_sale_review_not_stored");
}

export type SaleInsertResult = "ok" | "duplicate" | "needs-migration" | "error";

/** What the database decided and stored, in ONE transaction (record_billing_sale_v1). */
export interface SaleRecordStoreAnswer {
  readonly result: SaleInsertResult;
  /** The OSS threshold is reached counting this sale (OSS candidates only). */
  readonly ossRequired: boolean;
  /** Cross-border consumer net SOLD before this sale in its calendar year (EUR cents). */
  readonly ossNetBeforeCents: number;
  /** Sales sold AFTER this one already recorded (a late event / backfill): reconcile. */
  readonly ossLaterSales: number;
}

/** Postgres: function absent; PostgREST: function not in its schema cache. */
const FUNCTION_ABSENT = new Set(["42883", "PGRST202"]);

/**
 * Store one sale record (review of #4053). The OSS decision for a candidate
 * (a consumer for VAT in another EU state, in EUR) and the INSERT happen in ONE
 * database transaction under a per-mode lock, counting sales CHRONOLOGICALLY
 * — never a separate read that a concurrent sale could overtake, and never a
 * "domestic" fallback when the total cannot be read: a store failure is
 * "error", the webhook answers 500 and Stripe retries. The same payment
 * (PaymentIntent) is recorded ONCE whichever event or backfill comes first:
 * the second one is "duplicate".
 */
export async function recordSaleRecord(
  row: SaleRecordRow,
  oss: { readonly candidate: boolean },
): Promise<SaleRecordStoreAnswer> {
  const fail = (result: SaleInsertResult): SaleRecordStoreAnswer => ({
    result,
    ossRequired: false,
    ossNetBeforeCents: 0,
    ossLaterSales: 0,
  });
  const { data, error } = await admin().rpc("record_billing_sale_v1", {
    p_row: row,
    p_oss_candidate: oss.candidate,
    p_cross_border_countries: [...EU_COUNTRIES].filter((c) => c !== SELLER_COUNTRY),
    p_threshold_cents: OSS_THRESHOLD_CENTS,
  });
  if (error) {
    if (NOT_APPLIED.has(error.code) || FUNCTION_ABSENT.has(error.code)) return fail("needs-migration");
    return fail("error");
  }
  const d = (data ?? {}) as Record<string, unknown>;
  const outcome = d.outcome === "ok" || d.outcome === "duplicate" ? d.outcome : null;
  if (!outcome) return fail("error");
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v ?? 0) || 0);
  return {
    result: outcome,
    ossRequired: d.oss_required === true,
    ossNetBeforeCents: n(d.oss_net_before_cents),
    ossLaterSales: n(d.oss_later_sales),
  };
}

/** Existing gross per invoice in the same Stripe mode, for historical reconciliation. */
export async function recordedInvoiceGross(
  invoiceIds: readonly string[], testMode: boolean,
): Promise<{ status: "ok"; amounts: ReadonlyMap<string, number> } | { status: "not-applied" | "error" }> {
  if (invoiceIds.length === 0) return { status: "ok", amounts: new Map() };
  const { data, error } = await admin()
    .from("billing_sale_records")
    .select("provider_object_id, amount_gross")
    .eq("test_mode", testMode)
    .eq("provider", "stripe")
    .eq("object_kind", "invoice")
    .in("provider_object_id", [...invoiceIds]);
  if (error) return { status: NOT_APPLIED.has(error.code) ? "not-applied" : "error" };
  const amounts = new Map<string, number>();
  for (const row of data ?? []) {
    const gross = Number(row.amount_gross);
    if (row.amount_gross == null || !Number.isSafeInteger(gross)) return { status: "error" };
    amounts.set(row.provider_object_id, gross);
  }
  return { status: "ok", amounts };
}

/**
 * REPORTING ONLY (never the per-sale decision: that is recordSaleRecord).
 * The calendar-year running total of cross-border consumer sales (net, EUR,
 * buyer in another EU state, consumers for VAT) for `year` and `year - 1`,
 * with the EUR 7,500 / 10,000 flags (sale-record-core.ossStatus). Server-side,
 * service role; operators read it (an admin surface or report calls this).
 */
export async function readOssRunningTotal(input: { year: number; testMode: boolean }): Promise<
  | { ok: true; status: ReturnType<typeof ossStatus> }
  | { ok: false; reason: "needs-migration" | "store_error" }
> {
  const from = new Date(Date.UTC(input.year - 1, 0, 1)).toISOString();
  const to = new Date(Date.UTC(input.year + 1, 0, 1)).toISOString();
  const rows: OssTotalRow[] = [];
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await admin()
      .from("billing_sale_records")
      .select("sold_at, amount_net, currency, billing_country, vat_consumer")
      .eq("test_mode", input.testMode)
      .eq("vat_consumer", true)
      .gte("sold_at", from)
      .lt("sold_at", to)
      .order("sold_at", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error) return { ok: false, reason: NOT_APPLIED.has(error.code) ? "needs-migration" : "store_error" };
    const page = (data ?? []) as OssTotalRow[];
    rows.push(...page.map((r) => ({ ...r, amount_net: Number(r.amount_net) })));
    if (page.length < PAGE) break;
  }
  return { ok: true, status: ossStatus(rows, input.year) };
}
