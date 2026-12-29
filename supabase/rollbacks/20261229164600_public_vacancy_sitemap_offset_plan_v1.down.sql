-- Restore the exact SQL body from 20260818160000. Keep the existing owner and ACL.
begin;
-- Acquire the existing routine before replacing it. A missing predecessor must
-- fail the transaction instead of creating a new routine with default grants.
alter function public.list_public_vacancy_sitemap_v1(integer, integer) stable;

create or replace function public.list_public_vacancy_sitemap_v1(
  p_limit integer default 5000,
  p_offset integer default 0
) returns table (
  id uuid,
  last_modified timestamptz
) language sql security definer set search_path = public stable as $$
  select
    v.id,
    -- Honest publication date only. Never an ingestion timestamp (see header).
    v.published_at
  from public.public_vacancies v
  where v.is_active
    and (v.expires_at is null or v.expires_at > now())
  order by v.published_at desc nulls last, v.id
  -- 50,000 is the sitemaps.org per-file ceiling; the route shards well below it.
  limit least(greatest(coalesce(p_limit, 5000), 1), 50000)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

commit;
