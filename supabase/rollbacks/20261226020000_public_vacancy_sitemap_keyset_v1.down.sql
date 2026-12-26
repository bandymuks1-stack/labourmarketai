-- Roll back only the objects introduced by this migration. Previous clients
-- can continue reading the original numeric shard RPC.
begin;
set local search_path = '';
-- Keep a stricter caller timeout. Bound lock acquisition and the DROP statements.
select set_config(name, least(nullif(setting::integer, 0), budget_ms)::text || 'ms', true)
  from pg_settings
  join (values ('lock_timeout', 500), ('statement_timeout', 3000)) as budget(name, budget_ms) using (name);

do $guard$
declare
  rpc regprocedure := to_regprocedure('public.list_public_vacancy_sitemap_after_v1(integer,uuid,integer)');
  cover regclass := to_regclass('public.public_vacancies_sitemap_uuid_cover_idx');
begin
  if md5(replace(pg_get_functiondef(rpc), chr(13), '')) is distinct from '9a9cd34f4c70c4c6392e72c0baa436f0' then
    raise exception 'sitemap keyset RPC missing or changed; inspect before rollback';
  end if;
  if not exists (
    select from pg_index i where i.indexrelid = cover and i.indrelid = 'public.public_vacancies'::regclass
       and i.indisvalid and i.indisready and i.indislive
       and pg_get_indexdef(i.indexrelid) = 'CREATE INDEX public_vacancies_sitemap_uuid_cover_idx ON public.public_vacancies USING btree (id) INCLUDE (expires_at, published_at) WHERE is_active'
  ) then
    raise exception 'sitemap UUID cover missing or changed; inspect before rollback';
  end if;
end;
$guard$;

drop function public.list_public_vacancy_sitemap_after_v1(integer, uuid, integer);
drop index public.public_vacancies_sitemap_uuid_cover_idx;
commit;
