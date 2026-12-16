import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * OI-197 RED steps 7 + 8 — static guard over 20261209210000 (no database).
 * Pins: per-subject customers that can never share a Stripe customer, the
 * payer rows the organization checkout uses kept as they are, the one-time
 * kind + idempotency indexes, no privilege change, and a refusing rollback.
 */
const ROOT = join(__dirname, "../../../../supabase");
const NAME = "20261209210000_billing_subject_customers_one_time_v1";
const sql = readFileSync(join(ROOT, "migrations", `${NAME}.sql`), "utf8");
const code = sql.replace(/--[^\n]*/g, "");

describe("migration 20261209210000 — per-subject customers + one-time purchases", () => {
  it("ships its rollback file", () => {
    expect(existsSync(join(ROOT, "rollbacks", `${NAME}.down.sql`))).toBe(true);
  });

  it("step 7: subject_type defaults to 'payer' so the existing rows and insert path are unchanged", () => {
    expect(code).toMatch(/add column if not exists subject_type text not null default 'payer'/);
    expect(code).toMatch(/check \(subject_type in \('payer', 'profile', 'organization'\)\)/);
    expect(code).toMatch(/billing_customers_payer_mode_uniq\s+on public\.billing_customers \(owner_id, provider, test_mode\)\s+where subject_type = 'payer'/);
    expect(code).toMatch(/billing_customers_profile_mode_uniq[\s\S]*?where subject_type = 'profile'/);
    expect(code).toMatch(/billing_customers_organization_mode_uniq\s+on public\.billing_customers \(organization_id, provider, test_mode\)/);
  });

  it("step 7: one Stripe customer id can never map to two subjects (the unique key is not dropped)", () => {
    expect(code).not.toMatch(/drop constraint if exists billing_customers_provider_provider_customer_id_key/);
    // The only foreign key is the sale record's owner (with its erasure decision).
    expect(code.match(/references\s+public\.\w+/gi)).toEqual(["references public.profiles"]);
    expect(code).toMatch(/owner_id\s+uuid references public\.profiles\(id\) on delete set null/);
  });

  it("step 7: an organization's customer is no person's row; the existing reading policies stay as they are", () => {
    expect(code).toMatch(/subject_type = 'organization' and organization_id is not null and owner_id is null/);
    expect(code).toMatch(/organization_id is null and owner_id is not null/);
    expect(code.match(/create policy \w+/g)).toEqual(["create policy billing_sale_records_select"]);
    expect(code).toMatch(/begin;\s+set local lock_timeout = '5s';/);
    const down = readFileSync(join(ROOT, "rollbacks", `${NAME}.down.sql`), "utf8");
    expect(down).toMatch(/alter column owner_id set not null/);
  });

  it("step 8: kind, one-time shape, session + payment idempotency, one active row per subject+product", () => {
    expect(code).toMatch(/add column if not exists kind text not null default 'recurring'/);
    expect(code).toMatch(/check \(kind in \('one_time', 'recurring'\)\)/);
    expect(code).toMatch(/check \(kind = 'recurring' or provider_checkout_session_id is not null\)/);
    expect(code).toMatch(/billing_subscriptions_checkout_session_uniq[\s\S]*?\(provider, provider_checkout_session_id\)/);
    expect(code).toMatch(/billing_subscriptions_payment_intent_uniq[\s\S]*?\(provider, provider_payment_intent_id\)/);
    expect(code).toMatch(/billing_subscriptions_active_subject_product_uniq[\s\S]*?where status in \('trialing', 'active', 'past_due'\)/);
  });

  it("privileges change only on the new sale-record table, narrowly", () => {
    const grants = code.match(/^\s*(grant|revoke)[^;]*;/gim)?.map((s) => s.trim().replace(/\s+/g, " ")) ?? [];
    expect(grants).toEqual([
      "revoke all on table public.billing_sale_records from public, anon, authenticated, service_role;",
      "grant select on public.billing_sale_records to authenticated;",
      "grant select, insert on public.billing_sale_records to service_role;",
    ]);
    expect(code).not.toMatch(/security definer/i);
    expect(code).toMatch(/alter table public\.billing_sale_records enable row level security/);
    expect(code).toMatch(/create policy billing_sale_records_select on public\.billing_sale_records\s+for select to authenticated\s+using \(public\.is_admin\(\)\)/);
  });

  it("sale records: reverse charge only after a VIES-valid result; amounts add up; consumers are persons", () => {
    expect(code).toMatch(/vat_treatment <> 'reverse_charge'\s+or \(buyer_type = 'business' and vies_result = 'valid' and vies_checked_at is not null/);
    expect(code).toMatch(/check \(amount_gross = amount_net \+ amount_vat\)/);
    expect(code).toMatch(/check \(buyer_type = 'business' or subject_type = 'profile'\)/);
    expect(code).toMatch(/billing_sale_records_object_uniq\s+on public\.billing_sale_records \(provider, object_kind, provider_object_id\)/);
    expect(code).toMatch(/'billing_sale_records', 'owner_id', 'profiles', 'set null', 'sever_sentinel'/);
  });

  it("the only data writes label the retired pilot passes and add the erasure decision", () => {
    expect(code.match(/\binsert into public\.\w+/gi)).toEqual(["insert into public.privacy_erasure_registry_v3"]);
    const updates = code.match(/\bupdate\s+public\.\w+/gi) ?? [];
    expect(updates).toEqual(["update public.billing_subscriptions"]);
    expect(code).toMatch(/where provider_subscription_id like 'pilotpass\\_%'/);
  });

  it("the rollback refuses while new data exists", () => {
    const down = readFileSync(join(ROOT, "rollbacks", `${NAME}.down.sql`), "utf8");
    expect(down).toMatch(/ROLLBACK REFUSED: billing_customers/);
    expect(down).toMatch(/ROLLBACK REFUSED: billing_subscriptions/);
    expect(down).toMatch(/add constraint billing_customers_owner_provider_mode_key unique \(owner_id, provider, test_mode\)/);
  });

  it("rollback accepts only purchase data exactly reconstructible by the forward migration", () => {
    const down = readFileSync(join(ROOT, "rollbacks", `${NAME}.down.sql`), "utf8");
    const guard = down.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");
    expect(guard).toContain("provider_payment_intent_id is null and (");
    expect(guard).toContain("kind = 'recurring' and provider_checkout_session_id is null and left(provider_subscription_id, 10) is distinct from 'pilotpass_'");
    expect(guard).toContain("kind = 'one_time' and provider_checkout_session_id <> '' and provider_subscription_id = 'pilotpass_' || provider_checkout_session_id");
    expect(guard).toContain(") is not true$q$ into n");
    expect(guard).toContain("to_regclass('public.billing_payment_refunds') is not null");
    expect(guard).toContain("to_regprocedure('public.record_billing_sale_v1(jsonb,boolean,text[],bigint)') is not null");
    expect(guard.indexOf("lock table public.billing_subscriptions")).toBeLessThan(guard.indexOf("provider_payment_intent_id is null"));
    expect(guard.indexOf("raise exception 'ROLLBACK REFUSED: billing_subscriptions")).toBeLessThan(guard.indexOf("drop column if exists kind"));
  });

  it("states the CODE rollback boundary: no pre-#4053 build once a 'profile' customer exists", () => {
    expect(sql).toMatch(/CODE ROLLBACK BOUNDARY/);
    expect(sql).toMatch(/select count\(\*\) from public\.billing_customers where subject_type = 'profile'/);
    expect(sql).toMatch(/BILLING_PERSON_ENABLED/);
    // The current payer lookup is scoped, so a person's customer never matches it.
    const store = readFileSync(join(__dirname, "../billing/customer-store.ts"), "utf8");
    expect(store).toMatch(/payerQuery\(\)\.eq\("subject_type", "payer"\)\.maybeSingle\(\)/);
  });
});
