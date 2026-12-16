-- ============================================================================
-- agency-partnerships-v1 PRELUDE — runs AFTER agency-placement-terms-v1.prelude.sql and the real
-- 20261210120000 migration. Adds the remaining stand-ins the partnership migration touches.
-- Throwaway PostgreSQL 16 only; synthetic data only. What is measured (both migrations, the
-- rollback and the live respond_agency_candidate_offer_v1) is loaded verbatim by the script.
-- ============================================================================

-- auth.jwt(): the caller's e-mail claim, from a session setting.
create function auth.jwt() returns jsonb language sql stable as $$
  select jsonb_build_object('email', nullif(current_setting('app.email', true), ''));
$$;
grant execute on function auth.jwt() to authenticated, anon;

alter table public.agency_client_request_shares
  add column connection_id uuid references public.agency_client_connections(id),
  add column request_id uuid references public.customer_requests(id);
-- 20260723180000 :131-155 (connection, withdrawal) and its unique open-offer rule
alter table public.agency_candidate_offers
  add column connection_id uuid references public.agency_client_connections(id),
  add column created_by uuid, add column withdrawn_by uuid, add column withdrawn_at timestamptz;
create unique index uq_offer_active on public.agency_candidate_offers (agency_company_id, request_id, worker_id)
  where status = 'offered';
alter table public.customer_requests add column country text, add column status text default 'submitted';
-- 20260723120000 :160-175
create table public.company_worker_engagements (
  id uuid primary key default gen_random_uuid(), source_booking_id uuid references public.booking_requests(id),
  status text not null default 'active', started_at timestamptz not null default now(),
  created_at timestamptz default now());

-- Read by main's list_agency_offer_progress_v1 / list_agency_placements_v1, which 20261210121000
-- replaces with one condition changed: only the columns those bodies touch.
alter table public.company_worker_engagements add column ended_at timestamptz;
alter table public.booking_requests add column start_date date, add column expected_end_date date;
alter table public.booking_requests
  add column owner_id uuid default auth.uid(),
  add column organization_id uuid,
  add column location_country char(2),
  add column role_text text, add column note text, add column readiness_snapshot jsonb,
  add column created_at timestamptz default now(), add column updated_at timestamptz default now(),
  add column response_deadline_date date;
create table public.company_memberships (profile_id uuid, organization_id uuid, status text, role text);
alter table public.booking_requests enable row level security;
grant select on public.booking_requests, public.workers to authenticated;
-- The proposal door 20261210121000 splits, with production's signature and its upsert on the pair
-- (its own checks are proven by booking-propose proofs). proof_reach = whom a caller reaches directly.
drop function public.propose_booking_request_v3(uuid, uuid, uuid, date, date, text, text);
create table public.proof_reach (profile_id uuid, worker_id uuid);
create function public.can_view_worker(w uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from proof_reach r where r.profile_id = auth.uid() and r.worker_id = w) $$;
create function public.propose_booking_request_v3(
  p_request_id uuid, p_worker_id uuid, p_start_date text, p_expected_end_date text,
  p_location_country text, p_role_text text, p_note text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  select id into v from public.booking_requests
   where owner_id = auth.uid() and request_id = p_request_id and worker_id = p_worker_id and status <> 'accepted' limit 1;
  if v is null then
    insert into public.booking_requests (request_id, worker_id, role, start_date)
    values (p_request_id, p_worker_id, p_role_text, nullif(p_start_date, '')::date) returning id into v;
  else
    update public.booking_requests set status = 'proposed', start_date = nullif(p_start_date, '')::date,
           updated_at = now() where id = v;
  end if;
  return v;
end $$;
grant execute on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) to authenticated;
create table public.booking_request_events (booking_request_id uuid, event_type text, created_at timestamptz default now());
create table public.demand_shortlist (request_id uuid, worker_id uuid, owner_id uuid, status text);
alter table public.booking_request_events add column actor_id uuid;
create table public.conversations (id uuid primary key, source_type text, source_id uuid);
create table public.conversation_participants (conversation_id uuid, profile_id uuid);
create table public.organizations (id uuid primary key, legacy_company_id uuid);
create table public.projects (id uuid primary key, organization_id uuid, company_id uuid);
create table public.project_worker_assignments (project_id uuid, worker_id uuid, status text,
  assigned_at timestamptz default now(), ended_at timestamptz);
alter table public.customer_requests add column profile_id uuid;

-- 20261003151000_email_verified_boundary_v1: the CALLING session's proven e-mail. Stand-in: a
-- session setting, verified unless the proof says otherwise (R2 P2-2 cases set it false).
create function public.session_email_verified_v1() returns boolean language sql stable as $$
  select coalesce(nullif(current_setting('app.email_verified', true), ''), 'true') = 'true';
$$;
grant execute on function public.session_email_verified_v1() to authenticated;

-- 20260901052300 :190-198, the offer read policy as main applies it (unchanged by 20261210121000).
alter table public.agency_candidate_offers enable row level security;
grant select on public.agency_client_connections to authenticated;
create policy agency_candidate_offers_select on public.agency_candidate_offers for select
  using (
    public.owns_company(agency_company_id)
    or (public.owns_company(client_company_id)
        and exists (select 1 from public.agency_client_connections c
                     where c.id = connection_id and c.status = 'active'))
    or public.is_admin()
  );

-- 20261209233000 / 20261210110000 / 0001: what the proposing functions ask about the worker.
-- Stand-ins: everyone is discoverable and forbids nobody unless the proof says otherwise.
create table public.demand_interest_signals (request_id uuid, worker_id uuid, status text);
create table public.proof_hidden_workers (worker_id uuid);
create table public.proof_forbids (agency_company_id uuid, worker_id uuid);
create function public.offer_candidate_available_v1(p_agency_company_id uuid, p_worker_id uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.proof_hidden_workers h where h.worker_id = p_worker_id);
$$;
create function public.worker_forbids_agency_v1(p_agency_company_id uuid, p_worker_id uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.proof_forbids f
                  where f.agency_company_id = p_agency_company_id and f.worker_id = p_worker_id);
$$;
alter table public.workers add column experience_years integer, add column current_location_country text,
  add column availability_status text, add column available_from date;
create table public.worker_languages (worker_id uuid, lang text, level text);
create table public.skills (id uuid primary key, slug text, is_active boolean);
create table public.worker_skills (worker_id uuid, skill_id uuid, verified boolean);

-- 0001_initial_schema :625-627: the audit trail is read by an admin only.
alter table public.audit_logs enable row level security;
grant select on public.audit_logs to authenticated;
create policy audit_logs_select on public.audit_logs for select using (public.is_admin());
