-- Harness for scripts/db-proof/workers-select-self-first.sh (THROWAWAY local PG only).
-- owns_worker and caller_has_worker_relation_v1 are production's bodies verbatim
-- (pg_get_functiondef, read 2026-12-08). The helpers they call are reduced to the
-- columns the relation branches read; workers_select is production's policy
-- (PERMISSIVE, roles {public}, SELECT, qual caller_has_worker_relation_v1(id)),
-- the only SELECT policy on public.workers in production.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated;

create table public.profiles (id uuid primary key, role text not null default 'user');
create table public.workers (id uuid primary key, profile_id uuid references public.profiles(id));
create table public.companies (id uuid primary key, profile_id uuid);
create table public.agencies (id uuid primary key, profile_id uuid);
create table public.organizations (id uuid primary key, legacy_company_id uuid, legacy_agency_id uuid);
create table public.organization_memberships (organization_id uuid, profile_id uuid, role text, status text);
create table public.company_workers (company_id uuid, worker_id uuid, status text);
create table public.agency_workers (agency_id uuid, worker_id uuid, status text);
create table public.company_worker_engagements (company_id uuid, worker_id uuid, status text);
create table public.relationship_types (slug text primary key, grants_worker_visibility boolean);
create table public.engagement_contexts (profile_id uuid, relationship_slug text, organization_id uuid, status text);
create table public.projects (id uuid primary key, organization_id uuid);
create table public.project_worker_assignments (project_id uuid, worker_id uuid, status text, ended_at timestamptz);
create table public.booking_requests (worker_id uuid, status text, owner_id uuid, organization_id uuid);

create function public.is_admin() returns boolean language sql stable security definer set search_path to 'public' as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;
create function public.owns_company(c uuid) returns boolean language sql stable security definer set search_path to 'public' as
$$ select exists (select 1 from public.companies where id = c and profile_id = auth.uid()) $$;
create function public.owns_agency(a uuid) returns boolean language sql stable security definer set search_path to 'public' as
$$ select exists (select 1 from public.agencies where id = a and profile_id = auth.uid()) $$;
create function public.manages_organization(o uuid) returns boolean language sql stable security definer set search_path to 'public' as
$$ select exists (select 1 from public.organization_memberships m where m.organization_id = o and m.profile_id = auth.uid()
                  and m.status = 'active' and m.role in ('owner','admin','manager')) $$;
create function public.can_manage_project(p uuid) returns boolean language sql stable security definer set search_path to 'public' as
$$ select exists (select 1 from public.projects where id = p and public.manages_organization(organization_id)) $$;

-- production bodies, verbatim
CREATE OR REPLACE FUNCTION public.owns_worker(w uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.workers x where x.id = w and x.profile_id = auth.uid()
  )
$function$;
CREATE OR REPLACE FUNCTION public.caller_has_worker_relation_v1(p_worker_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    public.owns_worker(p_worker_id)
    or public.is_admin()
    or exists (
      select 1 from public.company_workers cw join public.companies c on c.id = cw.company_id
       where cw.worker_id = p_worker_id and cw.status = 'active' and public.owns_company(cw.company_id)
    )
    or exists (
      select 1 from public.company_workers cw join public.organizations o on o.legacy_company_id = cw.company_id
       where cw.worker_id = p_worker_id and cw.status = 'active' and public.manages_organization(o.id)
    )
    or exists (
      select 1 from public.agency_workers aw join public.agencies a on a.id = aw.agency_id
       where aw.worker_id = p_worker_id and aw.status = 'active' and public.owns_agency(aw.agency_id)
    )
    or exists (
      select 1 from public.agency_workers aw join public.organizations o on o.legacy_agency_id = aw.agency_id
       where aw.worker_id = p_worker_id and aw.status = 'active' and public.manages_organization(o.id)
    )
    or exists (
      select 1 from public.company_worker_engagements e
       where e.worker_id is not null and e.worker_id = p_worker_id and e.status = 'active'
         and public.owns_company(e.company_id)
    )
    or exists (
      select 1 from public.engagement_contexts ec
        join public.relationship_types rt on rt.slug = ec.relationship_slug and rt.grants_worker_visibility
        join public.workers x on x.id = p_worker_id and x.profile_id = ec.profile_id
       where ec.status = 'active' and public.manages_organization(ec.organization_id)
    )
    or exists (
      select 1 from public.project_worker_assignments pwa
       where pwa.worker_id = p_worker_id and pwa.status = 'active' and pwa.ended_at is null
         and public.can_manage_project(pwa.project_id)
    )
    or exists (
      select 1 from public.booking_requests b
       where b.worker_id = p_worker_id and b.status = 'accepted'
         and (b.owner_id = auth.uid()
              or (b.organization_id is not null and public.manages_organization(b.organization_id)))
    );
$function$;

alter table public.workers enable row level security;
create policy workers_select on public.workers for select using (caller_has_worker_relation_v1(id));
grant select on public.workers to anon, authenticated;
