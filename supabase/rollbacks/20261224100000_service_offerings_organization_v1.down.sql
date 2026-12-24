-- @human-gate-approved — rollback of 20261224100000_service_offerings_organization_v1.
-- Refuses while a service belongs to an organization: dropping the column would
-- turn it into a personal service of whoever made it.
--
-- get_public_business_services_v1 gets its old signature back and returns
-- nothing: without the column no service is an organization's own.
begin;

lock table public.service_offerings in access exclusive mode;

do $$
begin
  if exists (select 1 from public.service_offerings where organization_id is not null) then
    raise exception 'service_offerings_organization_v1 rollback refused: a service belongs to an organization';
  end if;
end $$;

drop function if exists public.get_public_business_services_v1(uuid);
create function public.get_public_business_services_v1(p_org_id uuid)
returns table (
  id uuid,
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
  select s.id, s.title, s.description, s.category_slug,
         s.location_country::text, s.remote, s.rate_text
    from public.service_offerings s
   where false;
$$;
revoke all on function public.get_public_business_services_v1(uuid) from public;
grant execute on function public.get_public_business_services_v1(uuid) to anon, authenticated;

drop trigger if exists service_offerings_organization_guard_v1 on public.service_offerings;
drop function if exists public.service_offerings_organization_guard_v1();
drop index if exists public.service_offerings_organization_idx;
alter table public.service_offerings drop column if exists organization_id;

commit;
