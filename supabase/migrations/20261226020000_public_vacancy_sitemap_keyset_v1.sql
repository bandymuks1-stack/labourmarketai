-- @human-gate-approved — routes the exact SQL to the owner for review. Approval is separate.
-- @plan-cache-proof: scripts/db-proof/plan-cache-probe.sql via public-vacancy-sitemap-keyset.proof.sql; ten calls per term on synthetic PG16, worst 29.1 ms auto and 4.4 ms force_generic_plan (3 s budget).
-- #2996 / OI-3. One stable set of sitemap ranges for live public ads.
-- Each range covers four adjacent first-byte values of the vacancy UUID.
-- A content or publication-date change preserves its URL's range.
-- ROLLBACK: supabase/rollbacks/20261226020000_public_vacancy_sitemap_keyset_v1.down.sql

begin;
set local search_path = '';
-- On a populated database, verify absence of the name and equivalent indexes,
-- then run this approved statement alone, outside the migration transaction:
-- create index concurrently public_vacancies_sitemap_uuid_cover_idx on public.public_vacancies (id) include (expires_at, published_at) where is_active;
-- If the build failed, inspect the index before retrying. Never adopt an invalid
-- or unrelated object. The exact prebuilt index belongs to this migration and
-- is removed along with the RPC by the matching down file.
-- Preserve stricter caller timeouts for every statement, including bootstrap.
select set_config(name, least(nullif(setting::integer, 0), budget_ms)::text || 'ms', true)
  from pg_settings
  join (values ('lock_timeout', 500), ('statement_timeout', 3000)) as budget(name, budget_ms) using (name);

-- Serialize catalog checks with concurrent index builds and removals through
-- commit. Normal reads and writes can continue while we adopt the live index.
lock table public.public_vacancies in share update exclusive mode;

do $guard$
begin
  if exists (select from pg_proc where pronamespace = 'public'::regnamespace
                and proname = 'list_public_vacancy_sitemap_after_v1') then
    raise exception 'sitemap keyset RPC already exists; inspect before applying';
  end if;
  if exists (
    select from pg_index i where i.indrelid = 'public.public_vacancies'::regclass
       and i.indexrelid is distinct from to_regclass('public.public_vacancies_sitemap_uuid_cover_idx')
       and pg_get_indexdef(i.indexrelid) ~ ' USING btree \(id\) INCLUDE \((expires_at, published_at|published_at, expires_at)\) WHERE is_active$'
  ) then
    raise exception 'equivalent sitemap UUID cover already exists under another name; inspect before applying';
  end if;

  if to_regclass('public.public_vacancies_sitemap_uuid_cover_idx') is null then
    -- Fresh, empty installations only. Do not retry a blocking build on a live
    -- dataset. The second check closes the race with a first insert.
    if exists (select from public.public_vacancies) then
      raise exception 'populated public_vacancies requires the concurrent sitemap UUID cover before applying';
    end if;
    lock table public.public_vacancies in share mode;
    if exists (select from public.public_vacancies) then
      raise exception 'public_vacancies populated during bootstrap; prebuild the sitemap UUID cover';
    end if;
    create index public_vacancies_sitemap_uuid_cover_idx on public.public_vacancies (id)
      include (expires_at, published_at) where is_active;
  end if;

  if not exists (
    select from pg_index i
     where i.indexrelid = to_regclass('public.public_vacancies_sitemap_uuid_cover_idx')
       and i.indrelid = 'public.public_vacancies'::regclass
       and i.indisvalid and i.indisready and i.indislive
       and pg_get_indexdef(i.indexrelid) = 'CREATE INDEX public_vacancies_sitemap_uuid_cover_idx ON public.public_vacancies USING btree (id) INCLUDE (expires_at, published_at) WHERE is_active'
  ) then
    raise exception 'sitemap UUID cover missing, invalid or unexpected; inspect before applying';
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

commit;
