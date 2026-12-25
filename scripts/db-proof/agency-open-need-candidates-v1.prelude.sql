-- Prelude for agency-open-need-candidates-v1.sh. Runs AFTER the three reused preludes
-- (work-tasks-stage-subtask, team-assignment-canonical.prelude2, team-demand-offer) and BEFORE the
-- real baseline migrations. It adds ONLY the columns / tables / predicates the real baseline
-- migrations and the two migrations under test read, with the production column names and types.
-- Everything that is a real migration in the repo is applied as that file, not stubbed here.

-- Supabase: auth.jwt() reads the PostgREST claims GUC (policies in 20260723180000 reference it).
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;
grant execute on function auth.jwt() to anon, authenticated, service_role;

-- organizations / companies: the columns the capability rule, the crew rule and the offers read.
alter table public.organizations
  add column legacy_company_id uuid references public.companies(id),
  add column archived_at timestamptz,
  add column created_at timestamptz not null default now();
alter table public.companies add column company_type text;

-- ORG-2 declared workforce roles (company_acts_as_agency, 20260928180000).
create table public.organization_roles (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  role_slug       text not null,
  primary key (organization_id, role_slug)
);

-- workers: the professional-fact columns (0002 / later) the candidate list and the booking snapshot read.
alter table public.workers
  add column display_name text,
  add column experience_years integer,
  add column current_location_country text,
  add column availability_status text,
  add column available_from date,
  add column preferred_countries text[];
alter table public.skills add column is_active boolean default true;
create table public.worker_documents (
  id        uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete cascade
);

-- company_workers — the agency roster, shape of 0027 (composite key, status vocabulary).
create table public.company_workers (
  company_id  uuid references public.companies(id) on delete cascade,
  worker_id   uuid references public.workers(id) on delete cascade,
  status      text check (status in ('active','paused','removed')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (company_id, worker_id)
);
alter table public.company_workers enable row level security;
revoke all on public.company_workers from public, anon, authenticated;

-- The consent ledger read by the REAL worker_profile_discoverable (20261019070000). Column set of
-- 20260711130000 reduced to what the predicate reads (+ seq, added later, used for ordering).
create table public.privacy_consent_purposes (
  purpose text primary key,
  current_version text not null,
  current_text_hash text not null default 'x',
  updated_at timestamptz not null default now()
);
create table public.privacy_consent_events (
  id uuid primary key default gen_random_uuid(),
  seq bigserial,
  user_id uuid not null references public.profiles(id) on delete cascade,
  purpose text not null references public.privacy_consent_purposes(purpose),
  action text not null check (action in ('granted', 'withdrawn')),
  consent_text_version text not null,
  created_at timestamptz not null default now()
);
revoke all on public.privacy_consent_purposes, public.privacy_consent_events from public, anon, authenticated;
insert into public.privacy_consent_purposes (purpose, current_version) values
  ('profile_discoverability', '2026-07-11.v1');

-- Privacy erasure registry v3 — the column set and checks of 20261019140000 (both migrations insert into it).
create table public.privacy_erasure_registry_v3 (
  schema_name       text not null default 'public',
  table_name        text not null,
  column_name       text not null,
  parent            text not null check (parent in ('profiles', 'workers')),
  fk_rule_expected  text check (fk_rule_expected in ('cascade', 'set null', 'no action', 'restrict')),
  treatment         text not null check (treatment in
                      ('delete_rows', 'set_null', 'sever_sentinel', 'allow_cascade', 'pseudonymise_ledger', 'refuse')),
  decided_by        text check (decided_by in ('engineering', 'owner', 'legal')),
  legal_review      boolean not null default false,
  legal_basis       text,
  guard_triggers    text[],
  refuse_where      text,
  scrub_columns     text[],
  requires_external text,
  note              text not null,
  updated_at        timestamptz not null default now(),
  retention         text,
  primary key (schema_name, table_name, column_name)
);
alter table public.privacy_erasure_registry_v3 enable row level security;
revoke all on public.privacy_erasure_registry_v3 from public, anon, authenticated;

-- can_view_worker (latest 20261121100200) is a large multi-arm predicate. STUBBED to its self / admin
-- arms only: the client in this proof has no roster / engagement / consent-employer arm, so the
-- REAL agency arm of propose_booking_request (20261021095200) is the one that must let the booking
-- through — which is exactly the path select_offer_candidate_v1 relies on.
create or replace function public.can_view_worker(p_worker_id uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.workers w where w.id = p_worker_id and w.profile_id = auth.uid())
      or public.is_admin()
$$;
revoke all on function public.can_view_worker(uuid) from public, anon;
grant execute on function public.can_view_worker(uuid) to authenticated;
