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

do $$
declare n bigint;
begin
  select count(*) into n from (
    select 1 from public.billing_subscriptions
     where origin_organization_id is null
     group by owner_id, plan_key, provider having count(*) > 1) d;
  if n > 0 then
    raise exception 'ROLLBACK REFUSED: % person(s) hold a new purchase beside an ended one-time row - the old one-row-per-plan index cannot be restored', n;
  end if;
end $$;
drop index if exists public.billing_subscriptions_personal_plan_uniq;
create unique index billing_subscriptions_personal_plan_uniq
  on public.billing_subscriptions (owner_id, plan_key, provider)
  where origin_organization_id is null;

drop function if exists public.open_person_addon_checkout_operation_v1(uuid, text, text[], text[], text, boolean, text, uuid, text, timestamptz);
drop function if exists public.record_billing_sale_v1(jsonb, boolean, text[], bigint);
drop index if exists public.billing_sale_records_payment_intent_uniq;
drop trigger if exists trg_billing_one_time_order on public.billing_subscriptions;
drop function if exists public.billing_one_time_status_order_v1();
drop trigger if exists trg_billing_one_time_refund_guard on public.billing_subscriptions;
drop function if exists public.billing_one_time_refund_guard_v1();
drop function if exists public.record_payment_refund_v1(text, bigint, boolean, text, boolean, text, timestamptz);
drop table if exists public.billing_payment_refunds;
alter table public.billing_checkout_operations drop column if exists provider_request_started_at;
commit;
