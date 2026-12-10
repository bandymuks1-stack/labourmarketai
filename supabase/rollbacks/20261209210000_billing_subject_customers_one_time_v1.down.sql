-- DOWN for 20261209210000_billing_subject_customers_one_time_v1.sql
-- Refuses while the new data exists: a person's or an organization's own Stripe
-- customer mapping, or a one-time purchase row other than a retired pilot pass
-- (archive them first — nothing is dropped silently). Apply ONLY via Supabase
-- MCP apply_migration after human approval; never `db push`.
-- Deploy the previous billing code first (the current one reads subject_type
-- and writes the one-time columns).
begin;
set local lock_timeout = '5s';
do $$
declare n bigint;
begin
  execute 'lock table public.billing_customers in access exclusive mode';
  execute 'lock table public.billing_subscriptions in access exclusive mode';
  execute $q$select count(*) from public.billing_customers where subject_type <> 'payer'$q$ into n;
  if n > 0 then
    raise exception 'ROLLBACK REFUSED: billing_customers holds % profile/organization customer row(s) - archive them first', n;
  end if;
  execute $q$select count(*) from public.billing_subscriptions
              where kind = 'one_time' and provider_subscription_id not like 'pilotpass\_%'$q$ into n;
  if n > 0 then
    raise exception 'ROLLBACK REFUSED: billing_subscriptions holds % one-time purchase row(s) - archive them first', n;
  end if;
  if to_regclass('public.billing_sale_records') is not null then
    -- Sale records are 10-year VAT records: never dropped while they hold rows.
    execute 'lock table public.billing_sale_records in access exclusive mode';
    execute 'select count(*) from public.billing_sale_records' into n;
    if n > 0 then
      raise exception 'ROLLBACK REFUSED: billing_sale_records holds % row(s) - archive them first', n;
    end if;
  end if;
  if to_regclass('public.privacy_erasure_registry_v3') is not null then
    delete from public.privacy_erasure_registry_v3
     where schema_name = 'public' and table_name = 'billing_sale_records' and column_name = 'owner_id';
  end if;
end $$;

drop index if exists public.billing_sale_records_org_idx;
drop index if exists public.billing_sale_records_vat_consumer_idx;
drop index if exists public.billing_sale_records_object_uniq;
drop table if exists public.billing_sale_records;

drop index if exists public.billing_subscriptions_active_subject_product_uniq;
drop index if exists public.billing_subscriptions_payment_intent_uniq;
drop index if exists public.billing_subscriptions_checkout_session_uniq;
alter table public.billing_subscriptions
  drop constraint if exists billing_subscriptions_one_time_shape_check,
  drop constraint if exists billing_subscriptions_kind_check,
  drop column if exists provider_payment_intent_id,
  drop column if exists provider_checkout_session_id,
  drop column if exists kind;

drop index if exists public.billing_customers_organization_mode_uniq;
drop index if exists public.billing_customers_profile_mode_uniq;
drop index if exists public.billing_customers_payer_mode_uniq;
alter table public.billing_customers
  add constraint billing_customers_owner_provider_mode_key unique (owner_id, provider, test_mode);
alter table public.billing_customers
  drop constraint if exists billing_customers_subject_shape_check,
  drop constraint if exists billing_customers_subject_type_check,
  drop column if exists organization_id,
  drop column if exists subject_type;
-- No organization row is left (refused above), so every row has its person.
alter table public.billing_customers alter column owner_id set not null;

drop policy if exists billing_subscriptions_select on public.billing_subscriptions;
create policy billing_subscriptions_select on public.billing_subscriptions
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());
commit;
