import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Review of #4053 — static guard over 20261214120000 (no database). The real
 * PostgreSQL proof is scripts/db-proof/billing-payment-atomicity-v1.sh (78
 * checks: both refund orders, replay, partial, subscription-invoice refund,
 * TEST/LIVE separation, concurrency, one sale per payment, chronological OSS,
 * atomic checkout open, grants, rollback). This pins the shape that proof ran.
 */
const ROOT = join(__dirname, "../../../../supabase");
const NAME = "20261214120000_billing_payment_atomicity_v1";
const sql = readFileSync(join(ROOT, "migrations", `${NAME}.sql`), "utf8");
const code = sql.replace(/--[^\n]*/g, "");
const fn = (name: string) => {
  const start = code.indexOf(`create or replace function public.${name}(`);
  return code.slice(start, code.indexOf("$$;", start));
};

describe("migration 20261214120000 — billing payment atomicity", () => {
  it("ships its rollback file, which refuses while refund state exists", () => {
    expect(existsSync(join(ROOT, "rollbacks", `${NAME}.down.sql`))).toBe(true);
    const down = readFileSync(join(ROOT, "rollbacks", `${NAME}.down.sql`), "utf8");
    expect(down).toMatch(/ROLLBACK REFUSED: billing_payment_refunds/);
  });

  it("refund state is per provider + MODE + payment intent, monotonic", () => {
    expect(code).toMatch(/primary key \(provider, test_mode, provider_payment_intent_id\)/);
    const f = fn("record_payment_refund_v1");
    expect(f).toMatch(/amount_refunded_cents = greatest\(r\.amount_refunded_cents, excluded\.amount_refunded_cents\)/);
    expect(f).toMatch(/fully_refunded\s+= r\.fully_refunded or excluded\.fully_refunded/);
  });

  it("revocation: FULL refunds only, one-time person rows of THAT payment intent and mode only", () => {
    const f = fn("record_payment_refund_v1");
    expect(f).toMatch(/if v_full then/);
    expect(f).toMatch(/s\.kind = 'one_time'/);
    expect(f).toMatch(/s\.provider_payment_intent_id = p_payment_intent_id/);
    expect(f).toMatch(/s\.test_mode = coalesce\(p_test_mode, true\)/);
    expect(f).toMatch(/s\.organization_id is null\s+and s\.origin_organization_id is null/);
  });

  it("both orders share ONE per-mode, per-payment lock (function and trigger)", () => {
    const lock = /pg_advisory_xact_lock\(hashtextextended\('billing_payment_intent:' \|\|/g;
    expect(code.match(lock)).toHaveLength(2);
    expect(fn("billing_one_time_refund_guard_v1")).toMatch(/r\.test_mode = new\.test_mode/);
    expect(code).toMatch(/create trigger trg_billing_one_time_refund_guard\s+before insert or update on public\.billing_subscriptions/);
    expect(code).toMatch(/when \(new\.kind = 'one_time'/);
  });

  it("one-time rows never move backwards at the write (pending < live < ended), before the refund guard", () => {
    const f = fn("billing_one_time_status_order_v1");
    expect(f).toMatch(/if v_new < v_old then\s+return old;/);
    // The SAME purchase only (same provider id): a re-keyed row is a new purchase.
    expect(code).toMatch(/create trigger trg_billing_one_time_order\s+before update on public\.billing_subscriptions\s+for each row\s+when \(old\.kind = 'one_time'\s+and old\.provider_subscription_id is not distinct from new\.provider_subscription_id\)/);
    // A new purchase after an ended one-time row gets its own row.
    expect(code).toMatch(/create unique index billing_subscriptions_personal_plan_uniq\s+on public\.billing_subscriptions \(owner_id, plan_key, provider\)\s+where origin_organization_id is null\s+and not \(kind = 'one_time' and status in \('cancelled', 'expired'\)\);/);
    // Fires before trg_billing_one_time_refund_guard (PostgreSQL orders BEFORE triggers by name).
    expect("trg_billing_one_time_order" < "trg_billing_one_time_refund_guard").toBe(true);
    const down = readFileSync(join(ROOT, "rollbacks", `${NAME}.down.sql`), "utf8");
    expect(down).toMatch(/drop function if exists public\.billing_one_time_status_order_v1\(\);/);
  });

  it("one sale record per payment intent; OSS decided chronologically under a lock, late sales flagged", () => {
    expect(code).toMatch(/billing_sale_records_payment_intent_uniq\s+on public\.billing_sale_records \(provider, provider_payment_intent_id\)/);
    const f = fn("record_billing_sale_v1");
    expect(f).toMatch(/pg_advisory_xact_lock\(hashtextextended\('billing_sale_records:oss:'/);
    expect(f).toMatch(/s\.sold_at <= r\.sold_at/);
    expect(f).toMatch(/oss_reconcile_out_of_order/);
    // Only a below-threshold domestic decision may become OSS; reverse charge etc. pass through.
    expect(f).toMatch(/if v_required and r\.vat_treatment = 'domestic_standard' then/);
    expect(f).toMatch(/on conflict do nothing/);
  });

  it("checkout open: live-purchase re-check, overlap check, same-mode same-price reuse, under one lock", () => {
    const f = fn("open_person_addon_checkout_operation_v1");
    expect(f).toMatch(/pg_advisory_xact_lock\(hashtextextended\('billing_checkout_scope:'/);
    expect(f).toMatch(/'subscription_exists'/);
    // ONE statement (one snapshot) reads the purchase AND the open operations,
    // and a purchase still being paid blocks as well as a live one.
    expect(f).toMatch(/into v_sub, v_other_id, v_held_id;/);
    // EVERY open overlapping operation is read, past its window or not.
    expect(f).not.toMatch(/o\.expires_at > now\(\)\s+and o\.plan_key <> p_plan_key/);
    expect(f).toMatch(/b\.status in \('trialing', 'active', 'past_due', 'incomplete', 'unpaid'\)/);
    expect(f).toMatch(/'operation_changed'/);
    // A local expires_at never releases an operation whose session may be paid.
    expect(f).toMatch(/'held_expired'/);
    // No release on the clock: only a provably never-sent operation (no
    // session id, no request stamp) is closed here; every other one is kept.
    expect(f).not.toMatch(/interval '24 hours'/);
    expect(f).toMatch(/if v_held\.provider_session_id is not null or v_held\.provider_request_started_at is not null then\s+return jsonb_build_object\('outcome', 'held_expired'/);
    // Never-sent overlapping operations are closed SET-BASED (all of them)
    // before the single-snapshot check; any remaining one blocks.
    expect(f).toMatch(/update public\.billing_checkout_operations o\s+set status = 'expired', updated_at = now\(\)\s+where o\.scope_key = v_scope[\s\S]*?and o\.expires_at <= now\(\)\s+and o\.provider_session_id is null\s+and o\.provider_request_started_at is null;\s+select\s+\(select b\.plan_key/);
    expect(f.indexOf("and o.expires_at <= now()")).toBeLessThan(f.indexOf("into v_sub, v_other_id, v_held_id;"));
    expect(code).toMatch(/add column if not exists provider_request_started_at timestamptz;/);
    expect(f).toMatch(/v_held\.test_mode is distinct from coalesce\(p_test_mode, true\)/);
    expect(f).toMatch(/v_held\.provider_price_id is distinct from p_price_id/);
  });

  it("privileges: EXECUTE for service_role only; no SECURITY DEFINER; the refund table admin-read", () => {
    expect(code).not.toMatch(/security definer/i);
    for (const name of ["record_payment_refund_v1", "record_billing_sale_v1", "open_person_addon_checkout_operation_v1"]) {
      for (const role of ["public", "anon", "authenticated"]) {
        expect(code).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from ${role};`));
      }
      expect(code).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to service_role;`));
    }
    expect(code).toMatch(/grant select, insert, update on public\.billing_payment_refunds to service_role;/);
    expect(code).toMatch(/using \(public\.is_admin\(\)\)/);
  });
});
