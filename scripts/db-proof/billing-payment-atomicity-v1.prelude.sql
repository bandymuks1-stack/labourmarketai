-- ============================================================================
-- billing-payment-atomicity-v1 PRELUDE — stand-ins for the live billing schema
-- the two real migrations under proof need (20261209210000 and 20261214120000).
-- Throwaway PostgreSQL 16 only; synthetic ids only, no personal data.
--
-- Copied (columns only, the parts the migrations read or write) from:
--   20260613200000_billing_test_mode_records.sql   (billing_customers / _subscriptions)
--   20260806220000_stripe_multi_subject_v2.sql      (organization ids + origin trigger)
--   20260905200000_billing_safety_invariants_v1.sql (ordering columns, checkout operations)
-- billing_customers carries the (owner_id, provider, test_mode) key the later
-- mode migration gave it, which 20261209210000 drops by name.
-- ============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='anon')          then create role anon;          end if;
  if not exists (select 1 from pg_roles where rolname='service_role')  then create role service_role;  end if;
end $$;
grant usage on schema public to authenticated, anon, service_role;
-- Supabase's service_role bypasses RLS (the webhook's role); authenticated does not.
alter role service_role bypassrls;

create table public.profiles (id uuid primary key, active_role text);
create table public.organizations (id uuid primary key);

create function public.is_admin() returns boolean language sql stable as $$ select false $$;
grant execute on function public.is_admin() to authenticated, anon;

create table public.billing_customers (
  id                   uuid primary key default gen_random_uuid(),
  owner_id             uuid not null references public.profiles(id) on delete cascade,
  provider             text not null default 'stripe' check (provider in ('stripe')),
  provider_customer_id text not null,
  test_mode            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (provider, provider_customer_id),
  constraint billing_customers_owner_provider_mode_key unique (owner_id, provider, test_mode)
);

create table public.billing_subscriptions (
  id                       uuid primary key default gen_random_uuid(),
  owner_id                 uuid not null references public.profiles(id) on delete cascade,
  plan_key                 text not null,
  provider                 text not null default 'stripe' check (provider in ('stripe')),
  provider_customer_id     text,
  provider_subscription_id text,
  status                   text not null default 'none'
                             check (status in ('none','trialing','active','past_due',
                                               'unpaid','cancelled','incomplete','expired')),
  current_period_start     timestamptz,
  current_period_end       timestamptz,
  cancel_at_period_end     boolean not null default false,
  last_payment_status      text,
  test_mode                boolean not null default true,
  organization_id          uuid references public.organizations(id) on delete set null,
  origin_organization_id   uuid,
  last_event_id            text,
  last_event_created_at    timestamptz,
  provider_price_id        text,
  unit_amount_cents        integer,
  currency                 text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (provider, provider_subscription_id)
);
-- As 20260806220000: one personal row per owner + plan + provider.
create unique index billing_subscriptions_personal_plan_uniq
  on public.billing_subscriptions (owner_id, plan_key, provider)
  where origin_organization_id is null;
grant select on public.billing_subscriptions to authenticated;
grant select, insert, update on public.billing_subscriptions to service_role;

create function public.billing_subscriptions_capture_origin_org()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.organization_id is not null and new.origin_organization_id is null then
    new.origin_organization_id := new.organization_id;
  end if;
  return new;
end;
$$;
create trigger trg_billing_subscriptions_capture_origin_org
  before insert or update of organization_id on public.billing_subscriptions
  for each row execute function public.billing_subscriptions_capture_origin_org();

create table public.billing_checkout_operations (
  id                       uuid primary key default gen_random_uuid(),
  owner_id                 uuid not null references public.profiles(id) on delete cascade,
  organization_id          uuid references public.organizations(id) on delete set null,
  scope_key                text not null,
  plan_key                 text not null,
  provider                 text not null default 'stripe' check (provider in ('stripe')),
  provider_price_id        text not null,
  idempotency_key          text not null unique,
  provider_session_id      text,
  provider_subscription_id text,
  status                   text not null default 'open'
                             check (status in ('open','completed','expired','failed','superseded')),
  test_mode                boolean not null default true,
  source                   text not null default 'web',
  expires_at               timestamptz not null,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  completed_at             timestamptz,
  failure_reason           text
);
create unique index billing_checkout_operations_open_scope_uniq
  on public.billing_checkout_operations (scope_key, plan_key, provider)
  where status = 'open';
grant select, insert, update on public.billing_checkout_operations to service_role;
