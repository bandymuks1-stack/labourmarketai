-- Fresh disposable PG16 only. Run psql -X -v ON_ERROR_STOP=1 -f this-file.
\set ON_ERROR_STOP on
do $$
begin
  if current_database() <> 'sitemap_offset_proof'
     or inet_server_addr() is distinct from inet '127.0.0.1'
     or current_setting('cluster_name') <> 'offset_plan_proof'
     or current_setting('server_version_num')::integer / 10000 <> 16
     or to_regclass('public.public_vacancies') is not null then
    raise exception 'expected fresh isolated loopback PG16 offset_plan_proof';
  end if;
end $$;
create role anon;
create role authenticated;
create role service_role;
create role sitemap_stranger;
\ir ../../supabase/migrations/20260809160000_public_vacancy_persistence_v1.sql
\ir ../../supabase/migrations/20260818160000_public_vacancy_sitemap_v1.sql
\ir ../../supabase/migrations/20261001090000_public_vacancy_search_indexes_v1.sql
\ir ../../supabase/migrations/20261226020000_public_vacancy_sitemap_keyset_v1.sql

-- The original table requires a date. Relax only this synthetic fixture to
-- exercise the public function's explicit DESC NULLS LAST contract as well.
alter table public.public_vacancies alter column published_at drop not null;
insert into public.public_vacancies
  (id,provider_key,external_id,content_hash,channel,lifecycle,title_raw,description_raw,
   source_language,country,published_at,captured_at,occupation_raw,attribution_code,
   transform_version,request_ref,is_active,expires_at)
select md5('offset fixture ' || g)::uuid, 'fixture', g::text, 'test', 'snapshot', 'published',
       'Fixture', 'Fixture', 'en', 'LT',
       case when g % 37 <> 0 then timestamptz '2025-01-01' + (g % 241) * interval '1 day' end,
       timestamptz '2025-01-01',
       (select string_agg(md5(g::text || '/' || part), '') from generate_series(1,16) part),
       'synthetic', 'test', 'fixture', g % 9 <> 0,
       case when g % 7 = 0 then now() - interval '1 year'
            when g % 5 = 0 then now() + interval '1 year' end
from generate_series(1,90000) g;
vacuum (analyze) public.public_vacancies;
-- An SSD cost fixture separates the two competing paths on this synthetic
-- distribution. The same cost applies to both actual RPCs, including retries.
set random_page_cost = 1.1;

create function pg_temp.check_offset(label text, result boolean) returns void language plpgsql as $$
begin
  if result is distinct from true then raise exception 'FAIL %', label; end if;
  raise notice 'PASS %', label;
end $$;
create temp view contract as
select oid, proowner, proacl, proconfig, provolatile, prosecdef, pg_get_function_arguments(oid) as args,
       pg_get_function_result(oid) as result, pg_get_functiondef(oid) as definition
from pg_proc where oid = 'public.list_public_vacancy_sitemap_v1(integer,integer)'::regprocedure;
create temp table original as select * from contract;
create temp table samples(label text, lim integer, off integer);
insert into samples values ('null defaults',null,null),('negative',-1,-1),('zero',0,0),
  ('first',1000,0),('next',1000,1000),('deep',1000,56000),('cross into null dates',5000,65000),
  ('maximum',2147483647,0),('past end',1000,2147483647);
create temp view observed as
select s.label, r.ordinality, r.id, r.last_modified from samples s
cross join lateral public.list_public_vacancy_sitemap_v1(s.lim,s.off) with ordinality r;
create temp table expected as select * from observed;
select pg_temp.check_offset('defaults, clamps, partial final page, empty tail, depth and ties represented',
  (select count(*)=5000 from expected where label='null defaults') and
  (select count(*)=1 from expected where label='negative') and
  (select count(*)=1 from expected where label='zero') and
  (select count(*)=50000 from expected where label='maximum') and
  (select count(*)=1000 from expected where label='deep') and
  (select count(*) between 1 and 4999 and count(*) filter(where last_modified is null)>1
          and count(last_modified)>1 from expected where label='cross into null dates') and
  (select count(*)=0 from expected where label='past end') and
  (select count(*) > count(distinct last_modified) from expected where label='first'));

-- Inner executor plans from the actual routines. EXPLAIN of the RPC alone
-- shows only a Function Scan. Compare calls on the same connection/fixture.
load 'auto_explain';
set auto_explain.log_nested_statements = on;
set auto_explain.log_analyze = on;
set auto_explain.log_buffers = on;
set auto_explain.log_timing = off;
set auto_explain.log_level = notice;
set plan_cache_mode = force_generic_plan;
\echo ORIGINAL nested plan at offset 56000
set auto_explain.log_min_duration = 0;
set role anon;
select count(*) from public.list_public_vacancy_sitemap_v1(1000,56000);
reset role;
set auto_explain.log_min_duration = -1;
reset plan_cache_mode;

\ir ../../supabase/migrations/20261229164600_public_vacancy_sitemap_offset_plan_v1.sql
select pg_temp.check_offset('same routine, owner, ACL, path, volatility, definer, arguments and result',
  (select (c.oid,c.proowner,c.proacl,c.proconfig,c.provolatile,c.prosecdef,c.args,c.result)
       is not distinct from (o.oid,o.proowner,o.proacl,o.proconfig,o.provolatile,o.prosecdef,o.args,o.result)
   from contract c cross join original o));
select pg_temp.check_offset('ordered parity including duplicate dates and nulls, all page shapes', not exists (
  (select * from expected except all select * from observed) union all
  (select * from observed except all select * from expected)));
select pg_temp.check_offset('all reported IDs live; publisher dates preserved', not exists (
  select from observed o join public.public_vacancies v using(id)
  where not v.is_active or v.expires_at <= now() or v.published_at is distinct from o.last_modified));
set role sitemap_stranger;
do $$ begin
  begin perform * from public.list_public_vacancy_sitemap_v1(1,0); raise exception 'PUBLIC can execute';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
select pg_temp.check_offset('authenticated can call the existing signature', (select count(*) = 1 from public.list_public_vacancy_sitemap_v1(1,0)));
reset role;
set role anon;
select pg_temp.check_offset('anon default arguments', (select count(*)=5000 from public.list_public_vacancy_sitemap_v1()));
do $$ begin
  begin perform id from public.public_vacancies limit 1; raise exception 'anon can read base table';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set plan_cache_mode = force_generic_plan;
\echo NEW nested plan at offset 56000
set auto_explain.log_min_duration = 0;
set statement_timeout = '2s';
set role anon;
select count(*) from public.list_public_vacancy_sitemap_v1(1000,56000);
reset role;
reset statement_timeout;
set auto_explain.log_min_duration = -1;
reset plan_cache_mode;
set role anon;
\set call 'select count(*) from public.list_public_vacancy_sitemap_v1(1000,%L::integer)'
\set terms '{0,28000,56000}'
\ir plan-cache-probe.sql
reset role;
\ir ../../supabase/rollbacks/20261229164600_public_vacancy_sitemap_offset_plan_v1.down.sql
select pg_temp.check_offset('rollback restores original definition, OID, owner and ACL exactly',
  (select c is not distinct from o from contract c cross join original o));
\ir ../../supabase/migrations/20261229164600_public_vacancy_sitemap_offset_plan_v1.sql
select pg_temp.check_offset('reapply preserves ordered results', not exists (
  (select * from observed except all select * from expected) union all
  (select * from expected except all select * from observed)));
