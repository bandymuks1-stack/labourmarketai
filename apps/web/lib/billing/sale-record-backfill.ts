import "server-only";

import type { BillingProvider } from "@/lib/billing/provider";
import { recordSaleFromEvent } from "@/lib/billing/sale-record-apply";
import { invoiceSaleReviewReason, saleFactsFromInvoice } from "@/lib/billing/sale-record-core";
import { queueInvoiceSaleReview, recordedInvoiceGross } from "@/lib/billing/sale-record-store";

/**
 * SALE RECORD BACKFILL: Stripe holds every paid invoice, so a sale whose
 * record is missing (paid before the table was applied, or a delivery Stripe
 * gave up on) is read there and recorded once, through the same code as the
 * webhook. Runs after a recorded sale and in the billing recovery sweep.
 * Idempotent; only reads Stripe.
 */
export const BACKFILL_DAYS = 120;
const MAX_PAGES = 10;

export interface SaleBackfillResult {
  readonly status: "ok" | "not-applied" | "error" | "unavailable";
  readonly recorded: number;
  readonly failed: number;
  /** More paid invoices exist than one run reads. */
  readonly truncated: boolean;
}

export async function backfillSaleRecords(
  provider: Pick<BillingProvider, "listPaidInvoices" | "retrievePaymentLocation">,
  opts: { testMode: boolean; nowMs?: number },
): Promise<SaleBackfillResult> {
  const result = { recorded: 0, failed: 0, truncated: false };
  if (!provider.listPaidInvoices) return { status: "unavailable", ...result };
  const createdSinceUnix = Math.floor((opts.nowMs ?? Date.now()) / 1000) - BACKFILL_DAYS * 86_400;
  let startingAfter: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const read = await provider.listPaidInvoices({ createdSinceUnix, startingAfter });
    if (!read.ok) return { status: "error", ...result };
    const ids = read.invoices.map((i) => String(i.id ?? "")).filter((id) => id !== "");
    const known = await recordedInvoiceGross(ids, opts.testMode);
    if (known.status !== "ok") return { status: known.status, ...result };
    for (const invoice of read.invoices) {
      const id = String(invoice.id ?? "");
      if (!id) continue;
      const paidAt = (invoice.status_transitions as { paid_at?: unknown } | null | undefined)?.paid_at;
      const event = {
        id: `backfill:${id}`, type: "invoice.paid", testMode: opts.testMode,
        created: typeof paidAt === "number" ? paidAt : undefined, object: invoice,
      };
      try {
        const storedGross = known.amounts.get(id);
        // Adjustments must be reviewed even if an ordinary sale already exists.
        if (storedGross !== undefined && !invoiceSaleReviewReason(invoice)) {
          const facts = saleFactsFromInvoice(invoice);
          if (facts && facts.gross !== storedGross) {
            await queueInvoiceSaleReview(event, "historical_gross_mismatch", storedGross);
          }
          continue;
        }
        const sale = await recordSaleFromEvent(event, provider);
        if (sale.kind !== "recorded") continue;
        if (sale.result === "ok" || sale.result === "duplicate") result.recorded += 1;
        else result.failed += 1;
      } catch {
        result.failed += 1;
      }
    }
    if (!read.hasMore || ids.length === 0) return { status: "ok", ...result };
    startingAfter = ids[ids.length - 1];
  }
  return { status: "ok", ...result, truncated: true };
}

/** The same, never throwing; an incomplete run is logged (counts only). */
export async function runSaleBackfill(
  provider: Pick<BillingProvider, "listPaidInvoices" | "retrievePaymentLocation">,
  opts: { testMode: boolean },
): Promise<SaleBackfillResult | null> {
  try {
    const r = await backfillSaleRecords(provider, opts);
    if (r.failed > 0 || r.status === "error" || r.truncated) console.error("[billing/sale-backfill] incomplete", r);
    return r;
  } catch (e) {
    console.error("[billing/sale-backfill] failed", { error: e instanceof Error ? e.message : "error" });
    return null;
  }
}
