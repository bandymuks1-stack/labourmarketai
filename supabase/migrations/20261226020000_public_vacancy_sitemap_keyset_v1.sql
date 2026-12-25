-- @human-gate-approved — routes the exact SQL to the owner for review. Approval is separate.
-- @plan-cache-proof: scripts/db-proof/plan-cache-probe.sql via public-vacancy-sitemap-keyset.proof.sql; ten calls per term on synthetic PG16, worst 29.1 ms auto and 4.4 ms force_generic_plan (3 s budget).
-- #2996 / OI-3. One stable set of sitemap ranges for live public ads.
-- Each range covers four adjacent first-byte values of the vacancy UUID.
-- A content or publication-date change preserves its URL's range.
-- ROLLBACK: supabase/rollbacks/20261226020000_public_vacancy_sitemap_keyset_v1.down.sql

begin;
set local search_path = '';
-- Keep a stricter caller timeout. The ordinary index build holds a SHARE lock
-- on the vacancy table, so bound both acquisition and the build itself.
select set_config(name, least(nullif(setting::integer, 0), budget_ms)::text || 'ms', true)
  from pg_settings
  join (values ('lock_timeout', 500), ('statement_timeout', 3000)) as budget(name, budget_ms) using (name);

do $guard$
begin
  if exists (select from pg_proc where pronamespace = 'public'::regnamespace
                and proname = 'list_public_vacancy_sitemap_after_v1') then
    raise exception 'sitemap keyset RPC already exists; inspect before applying';
  end if;
  if to_regclass('public.public_vacancies_sitemap_uuid_cover_idx') is not null or exists (
    select from pg_index i where i.indrelid = 'public.public_vacancies'::regclass
       and pg_get_indexdef(i.indexrelid) ~ ' USING btree \(id\) INCLUDE \((expires_at, published_at|published_at, expires_at)\) WHERE is_active$'
  ) then
    raise exception 'sitemap UUID cover name or equivalent index already exists; inspect before applying';
  end if;
end;
$guard$;

create function public.list_public_vacancy_sitemap_after_v1(
  p_shard integer, p_after_id uuid default null, p_limit integer default 1000
) returns table (id uuid, last_modified timestamptz)
language plpgsql stable security definer
set search_path = ''
as $function$
declare
  first_shard integer := p_shard;
  last_shard integer := p_shard;
  page_limit integer := least(1000, greatest(1, coalesce(p_limit, 1000)));
begin
  if p_shard is null or p_shard < -1 or p_shard > 63 then
    raise exception 'invalid sitemap shard' using errcode = '22023';
  end if;
  if p_after_id is not null and (get_byte(uuid_send(p_after_id), 0) >> 2) <> p_shard then
    raise exception 'cursor outside sitemap shard' using errcode = '22023';
  end if;

  if p_shard = -1 then
    first_shard := 0;
    last_shard := 63;
    page_limit := 1;
  end if;

  return query
    select hit.id, hit.published_at
      from generate_series(first_shard, last_shard) as bucket(n)
      cross join lateral (
        select v.id, v.published_at
          from public.public_vacancies v
         where v.is_active and (v.expires_at is null or v.expires_at > now())
           and v.id >= coalesce(p_after_id, (lpad(to_hex(bucket.n * 4), 2, '0') || repeat('0', 30))::uuid)
           and v.id <= (lpad(to_hex(bucket.n * 4 + 3), 2, '0') || repeat('f', 30))::uuid
           and v.id is distinct from p_after_id
         order by v.id
         limit page_limit
      ) as hit
     order by hit.id;
end;
$function$;

revoke all on function public.list_public_vacancy_sitemap_after_v1(integer, uuid, integer) from public;
grant execute on function public.list_public_vacancy_sitemap_after_v1(integer, uuid, integer) to anon, authenticated;

-- The primary key needs random heap reads for visibility and publication time.
-- Existing board and expiry indexes cannot seek a UUID interval in order.
create index public_vacancies_sitemap_uuid_cover_idx on public.public_vacancies (id)
  include (expires_at, published_at) where is_active;

commit;
