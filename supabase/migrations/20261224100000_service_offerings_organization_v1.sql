-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a replaced SECURITY DEFINER function with its anonymous grant, and a
-- new column with its write rule). It is NOT the owner's approval:
-- needs-human-gate; the owner approves the exact head. Apply ONLY via Supabase
-- MCP `apply_migration` after that approval; never `db push`.
-- ════════════════════════════════════════════════════════════════════════
-- 20261224100000 — AN ORGANIZATION'S OWN SERVICES (FN-6.21)
--
-- WHY. An organization offers services in its own name, as it already does
-- with listings, and its public page shows them. service_offerings had no
-- organization column, so the page could not tell them from a person's own.
--
-- WHAT.
--   1. service_offerings.organization_id, nullable, as on marketplace_listings:
--      the organization in whose name the service is offered. NULL = the
--      person's own service. No existing service is moved.
--   2. One trigger: only somebody who manages the organization (manages_organization,
--      the check of create_marketplace_listing_v2) may offer in its name, and a
--      service cannot later be moved into an organization, to another one or out.
--      A trigger, because the application writes this table directly, not
--      through functions.
--   3. get_public_business_services_v1 returns only services of THAT organization:
--      published organization, active, chosen for public view, not expired, and
--      offered by somebody who still manages the organization, and not a test row
--      (the rule of search_public_service_offerings_v1).
--
-- WHO READS AND EDITS: unchanged, and the same as for a listing. The person who
-- made the service edits it; every signed-in member sees it while it is active.
-- No policy and no table grant is changed.
--
-- WHO LEFT THE ORGANIZATION may still edit, pause, close or delete the service
-- they made, but it is no longer shown on the organization's page, and they can
-- offer nothing new in its name.
--
-- REQUESTS (service_offering_requests) still go to the person who made the
-- service. Not changed here.
--
-- WHY DROP AND CREATE. The function now also returns organization_id, and a
-- return type cannot be replaced in place. The page shows only rows that name
-- the organization it asked about, so against the old body it shows none:
-- code and SQL may be deployed in either order.
--
-- ERASURE. No new reference to a person. The service is still the person's own
-- row (provider_id, cascade), as a listing is.
--
-- @plan-cache-proof: n/a — one organization's own few rows through the partial index below, limit 50
--
-- PROOF. scripts/db-proof/service-offerings-organization-v1.sh (the whole
-- migration chain on a throwaway local PostgreSQL). DOWN:
-- supabase/rollbacks/20261224100000_service_offerings_organization_v1.down.sql
-- (refuses while a service belongs to an organization).
-- ════════════════════════════════════════════════════════════════════════

begin;

alter table public.service_offerings
  add column organization_id uuid references public.organizations(id) on delete set null;

comment on column public.service_offerings.organization_id is
  'The organization in whose name the service is offered; NULL = the person''s own. Set once, at creation, by somebody who manages it.';

create index service_offerings_organization_idx
  on public.service_offerings (organization_id, updated_at desc)
  where organization_id is not null;

-- SECURITY DEFINER: somebody who left the organization may not see its row, and
-- "I cannot see it" must not read as "it was deleted".
create function public.service_offerings_organization_guard_v1()
returns trigger
language plpgsql security definer
set search_path = pg_catalog
as $$
begin
  if tg_op = 'UPDATE' then
    if new.organization_id is not distinct from old.organization_id then return new; end if;
    -- The key's own cleanup, after the organization itself is deleted.
    if new.organization_id is null
       and not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return new;
    end if;
    raise exception 'the organization of a service cannot be changed' using errcode = '42501';
  end if;
  -- NULL is the person's own service.
  if new.organization_id is null then return new; end if;
  if not public.manages_organization(new.organization_id) then
    raise exception 'not authorized for organization' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.service_offerings_organization_guard_v1() from public, anon, authenticated;

create trigger service_offerings_organization_guard_v1
  before insert or update of organization_id on public.service_offerings
  for each row execute function public.service_offerings_organization_guard_v1();

drop function public.get_public_business_services_v1(uuid);
create function public.get_public_business_services_v1(p_org_id uuid)
returns table (
  id uuid,
  organization_id uuid,
  title text,
  description text,
  category_slug text,
  location_country text,
  remote boolean,
  rate_text text
)
language sql stable security definer
set search_path = pg_catalog
as $$
  select s.id, s.organization_id, s.title, s.description, s.category_slug,
         s.location_country::text, s.remote, s.rate_text
    from public.service_offerings s
    join public.organizations o on o.id = s.organization_id
   where s.organization_id = p_org_id
     and o.public_profile_enabled = true
     and s.status = 'active'
     and s.public_search_enabled = true
     and (s.expires_at is null or s.expires_at > now())
     and public.profile_manages_organization_v1(s.provider_id, s.organization_id)
     -- Test rows stay out, by the same rule as the public service search.
     and not public.is_synthetic_fixture_label_v1(s.title, s.description, s.category_slug, s.rate_text)
     and not exists (
       select 1 from auth.users u
       where u.id = s.provider_id
         and (coalesce(u.raw_app_meta_data -> 'qa_synthetic' = 'true'::jsonb, false)
              or coalesce(u.email ~* '^qa.[^@]*@labourmarket[.]ai$', false))
     )
   order by s.updated_at desc, s.id
   limit 50;
$$;
revoke all on function public.get_public_business_services_v1(uuid) from public;
grant execute on function public.get_public_business_services_v1(uuid) to anon, authenticated;

commit;
