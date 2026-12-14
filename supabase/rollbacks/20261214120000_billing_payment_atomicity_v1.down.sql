-- DOWN for 20261214120000_billing_payment_atomicity_v1.sql
-- Refuses while billing_payment_refunds holds rows: they are the only durable
-- record that a payment was refunded before its purchase row existed, and
-- dropping them could let a refunded one-time purchase be granted again.
-- Apply ONLY via Supabase MCP apply_migration after human approval; never
-- `db push`. Deploy the previous billing code first (the current one calls the
-- three functions; without them it answers the schema-absent outcome).
begin;
set local lock_timeout = '5s';
do $$
declare n bigint;
begin
  if to_regclass('public.billing_payment_refunds') is not null then
    execute 'lock table public.billing_payment_refunds in access exclusive mode';
    execute 'select count(*) from public.billing_payment_refunds' into n;
    if n > 0 then
      raise exception 'ROLLBACK REFUSED: billing_payment_refunds holds % row(s) - archive them first', n;
    end if;
  end if;
end $$;

drop function if exists public.open_person_addon_checkout_operation_v1(uuid, text, text[], text[], text, boolean, text, uuid, text, timestamptz);
drop function if exists public.record_billing_sale_v1(jsonb, boolean, text[], bigint);
drop index if exists public.billing_sale_records_payment_intent_uniq;
drop trigger if exists trg_billing_one_time_order on public.billing_subscriptions;
drop function if exists public.billing_one_time_status_order_v1();
drop trigger if exists trg_billing_one_time_refund_guard on public.billing_subscriptions;
drop function if exists public.billing_one_time_refund_guard_v1();
drop function if exists public.record_payment_refund_v1(text, bigint, boolean, text, boolean, text, timestamptz);
drop table if exists public.billing_payment_refunds;
commit;
