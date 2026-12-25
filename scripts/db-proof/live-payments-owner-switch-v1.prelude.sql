-- ============================================================================
-- live-payments-owner-switch-v1 PRELUDE - on top of
-- billing-payment-atomicity-v1.prelude.sql (profiles, organizations, billing
-- tables). Adds only what the two migrations under proof read or write.
-- Throwaway PostgreSQL 16; synthetic ids, no personal data.
--   audit_logs        : 0001_initial_schema.sql (columns)
--   lmc_settings + its functions, triggers and grants are NOT copied here: the
--   proof runs that part of 20260720190000 and 20260828090000 verbatim.
-- ============================================================================
do $$ begin
  if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator login noinherit; end if;
end $$;
grant anon, authenticated, service_role to authenticator;

create table public.profile_roles (profile_id uuid not null references public.profiles(id), role text not null);
alter table public.organizations add column owner_profile_id uuid references public.profiles(id);
alter table public.organizations add column archived_at timestamptz;
create table public.company_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  profile_id uuid not null references public.profiles(id),
  role text not null, status text not null, created_at timestamptz not null default now());
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text, entity text, entity_id uuid, payload jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
-- As production (read 2026-12-21): no API role may insert an audit row.
revoke all on public.audit_logs from public, anon, authenticated, service_role;
-- As the platform's default privileges: a new function is executable by the
-- named API roles unless its migration revokes that.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
