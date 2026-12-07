-- Minimal stand-in schema for conversation_counterpart_professional_view_v1
-- (20261207120000) and worker_skill_confirmations_standing_v1 (20261021095500).
-- Only the columns those two functions read; names and types follow the real
-- migrations. can_view_worker / manages_organization are fixture stand-ins
-- (an explicit grant table / organization ownership), NOT the real predicates:
-- this proof is about what the new SQL does with their answers.
create schema if not exists auth;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;

create table public.organizations (
  id uuid primary key, owner_profile_id uuid, display_name text, legal_name text,
  organization_type text, country text, public_tagline text, description text,
  email text, phone text, website text, registration_code text
);
create table public.organization_roles (organization_id uuid, role_slug text);
create table public.workers (
  id uuid primary key, profile_id uuid, display_name text, headline text,
  current_location_country text, availability_status text, available_from date,
  email text, phone text
);
create table public.viewer_grants (viewer uuid, worker_id uuid);
create function public.can_view_worker(p_worker_id uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.workers w where w.id = p_worker_id and w.profile_id = auth.uid())
      or exists (select 1 from public.viewer_grants g where g.worker_id = p_worker_id and g.viewer = auth.uid())
$$;
create function public.manages_organization(p_org uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.organizations o where o.id = p_org and o.owner_profile_id = auth.uid())
$$;

create table public.conversations (id uuid primary key, kind text, source_type text, source_id uuid);
create table public.conversation_participants (conversation_id uuid, profile_id uuid, revoked_at timestamptz);
create table public.conversation_messages (conversation_id uuid, team_offer_id uuid);
create table public.customer_requests (id uuid primary key, profile_id uuid, organization_id uuid);
create table public.demand_interest_signals (request_id uuid, worker_id uuid, status text);
create table public.demand_shortlist (request_id uuid, worker_id uuid, owner_id uuid, status text);
create table public.service_offering_requests (id uuid primary key, buyer_id uuid, provider_id uuid, status text);
create table public.booking_requests (id uuid primary key, worker_id uuid, owner_id uuid, organization_id uuid, status text);
create table public.team_demand_offers (
  id uuid primary key, team_org_id uuid, request_id uuid, status text, offered_by uuid,
  offered_at timestamptz default now(), member_count_at_offer int
);

create table public.skills (id uuid primary key, slug text);
create table public.worker_skills (
  worker_id uuid, skill_id uuid, verified boolean default false, verified_by uuid,
  verified_at timestamptz, source text
);
create table public.worker_professions (worker_id uuid, label text, is_primary boolean, created_at timestamptz default now());
create table public.worker_languages (worker_id uuid, lang text, level text);
create table public.worker_education (
  profile_id uuid, education_type_slug text, institution_name text, program_or_field text,
  start_year int, end_year int, is_current boolean
);
create table public.worker_achievements (profile_id uuid, title text, achievement_type_slug text, achieved_at date, confirmed_by_manager boolean);
create table public.worker_documents (worker_id uuid, document_type_slug text, verification text, valid_until date, status text, file_path text);
create table public.engagement_contexts (profile_id uuid, title text, relationship_slug text, started_at timestamptz, ended_at timestamptz, status text);

create table public.journal_entries (id uuid primary key, worker_id uuid, deleted_at timestamptz, superseded_by uuid, correction_of uuid);
create table public.journal_entry_confirmations (
  id uuid primary key default gen_random_uuid(), entry_id uuid, confirmer_id uuid,
  confirmation_scope jsonb, created_at timestamptz default now()
);
create table public.journal_entry_skills (journal_entry_id uuid, skill_id uuid);
