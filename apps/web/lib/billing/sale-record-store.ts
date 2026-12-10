import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { ossStatus, type OssTotalRow, type SaleRecordRow } from "@/lib/billing/sale-record-core";

/**
 * Sale record store (owner decision 2026-12-09) — service role only.
 * `billing_sale_records` is append-only (grants: SELECT + INSERT): a webhook
 * redelivery collides on (provider, object_kind, provider_object_id) and is
 * answered "duplicate". Until 20261209210000 is applied: "needs-migration".
 */
const RELATION_ABSENT = "42P01";
const UNIQUE_VIOLATION = "23505";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function admin(): any {
  return createAdminClient();
}

export type SaleInsertResult = "ok" | "duplicate" | "needs-migration" | "error";

export async function insertSaleRecord(row: SaleRecordRow): Promise<SaleInsertResult> {
  const { error } = await admin().from("billing_sale_records").insert(row);
  if (!error) return "ok";
  if (error.code === UNIQUE_VIOLATION) return "duplicate";
  if (error.code === RELATION_ABSENT) return "needs-migration";
  return "error";
}

/**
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
    if (error) return { ok: false, reason: error.code === RELATION_ABSENT ? "needs-migration" : "store_error" };
    const page = (data ?? []) as OssTotalRow[];
    rows.push(...page.map((r) => ({ ...r, amount_net: Number(r.amount_net) })));
    if (page.length < PAGE) break;
  }
  return { ok: true, status: ossStatus(rows, input.year) };
}
