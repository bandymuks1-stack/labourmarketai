-- DOWN for 20261209210000_billing_subject_customers_one_time_v1.sql
-- Approved Supabase MCP apply_migration only. First quiesce billing across all
-- app instances, in-flight checkouts, webhook consumers and recovery workers.
-- Hold writers quiesced until schema and code agree. Keep the subject-aware
-- build during eligibility checks. If the atomicity migration is installed,
-- assess its own refusing rollback first under the same maintenance window.
-- A pre-#4053 application may resume only AFTER this entire transaction commits.
-- If any check refuses, retain the compatible build and data, and fix forward.
begin;
set local lock_timeout = '5s';
do $$
declare n bigint;
begin
  execute 'lock table public.billing_customers in access exclusive mode';
  execute 'lock table public.billing_subscriptions in access exclusive mode';
  -- The later atomicity migration installs these objects in one transaction
  -- and relies on this schema. Only its own rollback may remove them.
  if to_regclass('public.billing_payment_refunds') is not null
     or to_regprocedure('public.record_billing_sale_v1(jsonb,boolean,text[],bigint)') is not null then
    raise exception 'ROLLBACK REFUSED: dependent billing payment atomicity migration 20261214120000 is installed';
  end if;
  execute $q$select count(*) from public.billing_customers where subject_type is distinct from 'payer'$q$ into n;
  if n > 0 then
    raise exception 'ROLLBACK REFUSED: billing_customers holds % profile/organization customer row(s)', n;
  end if;
  -- Reapplying the forward migration must regenerate all three dropped
  -- columns exactly. IS NOT TRUE also refuses indeterminate NULL comparisons.
  execute $q$select count(*) from public.billing_subscriptions
    where (
      provider_payment_intent_id is null and (
        (kind = 'recurring' and provider_checkout_session_id is null
         and left(provider_subscription_id, 10) is distinct from 'pilotpass_')
        or
        (kind = 'one_time' and provider_checkout_session_id <> ''
         and provider_subscription_id = 'pilotpass_' || provider_checkout_session_id)
      )
    ) is not true$q$ into n;
  if n > 0 then
    raise exception 'ROLLBACK REFUSED: billing_subscriptions holds % row(s) whose purchase data cannot be reconstructed', n;
  end if;
  if to_regclass('public.billing_sale_records') is not null then
    -- Sale records are 10-year VAT records: never dropped while they hold rows.
    execute 'lock table public.billing_sale_records in access exclusive mode';
    execute 'select count(*) from public.billing_sale_records' into n;
    if n > 0 then
      raise exception 'ROLLBACK REFUSED: billing_sale_records holds % row(s)', n;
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

commit;
