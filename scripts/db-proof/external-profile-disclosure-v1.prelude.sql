-- Minimal stand-ins for what the disclosure migrations read. SYNTHETIC only.
-- The ledger, the ask, the links table and every function under test come verbatim from
-- supabase/migrations (see external-profile-disclosure-v1.sh); only their surroundings are here.
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;

create table public.profiles (id uuid primary key, active_role text, full_name text, email text, phone text);
create table public.workers (id uuid primary key, profile_id uuid unique references public.profiles(id), display_name text);
create table public.organizations (id uuid primary key, owner_profile_id uuid, legacy_company_id uuid, name text);
create table public.org_managers (organization_id uuid, profile_id uuid);
create table public.companies (id uuid primary key, profile_id uuid);
create table public.agencies (id uuid primary key, profile_id uuid);
create table public.company_workers (company_id uuid, worker_id uuid, status text);
create table public.agency_workers (agency_id uuid, worker_id uuid, status text);
create table public.engagement_contexts (profile_id uuid, organization_id uuid, status text);
create table public.project_worker_assignments (worker_id uuid, project_id uuid, status text, ended_at timestamptz);
create table public.worker_skills (worker_id uuid);
create table public.worker_professions (worker_id uuid);
create table public.customer_requests (id uuid primary key, profile_id uuid, organization_id uuid, title text);
create table public.booking_requests (id uuid primary key);
create table public.service_offering_requests (id uuid primary key);
create table public.demand_interest_signals (request_id uuid, worker_id uuid, status text, primary key (request_id, worker_id));
create table public.audit_logs (actor_id uuid, action text, entity text, entity_id uuid, payload jsonb);
alter table public.profiles enable row level security;
alter table public.workers enable row level security;
create policy profiles_own on public.profiles for select using (id = auth.uid());
grant select on public.profiles, public.workers, public.audit_logs to authenticated;

create function public.is_admin() returns boolean language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.profiles where id = auth.uid() and active_role = 'admin') $$;
create function public.is_employer() returns boolean language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.profiles where id = auth.uid() and active_role = 'company') $$;
create function public.owns_worker(p uuid) returns boolean language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.workers where id = p and profile_id = auth.uid()) $$;
create function public.manages_organization(p uuid) returns boolean language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.org_managers where organization_id = p and profile_id = auth.uid()) $$;
create function public.has_org_demand_access(p uuid) returns boolean language sql stable security definer set search_path = public
  as $$ select public.manages_organization(p) $$;
create function public.can_manage_project(p uuid) returns boolean language sql stable as $$ select false $$;
