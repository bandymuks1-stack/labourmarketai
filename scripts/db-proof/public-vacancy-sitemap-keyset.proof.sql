-- Run psql -X -v ON_ERROR_STOP=1 against a fresh loopback PG16 database
-- named sitemap_keyset_proof. Uses the real table, v1, and board indexes.
\set ON_ERROR_STOP on
do $$
begin
  if current_database() <> 'sitemap_keyset_proof' or inet_server_addr() is distinct from inet '127.0.0.1'
     or current_setting('server_version_num')::integer / 10000 <> 16
     or to_regclass('public.public_vacancies') is not null then
    raise exception 'expected a fresh disposable loopback PG16 database';
  end if;
end $$;
create role anon;
create role authenticated;
create role service_role;
create role sitemap_stranger;
\ir ../../supabase/migrations/20260809160000_public_vacancy_persistence_v1.sql
\ir ../../supabase/migrations/20260818160000_public_vacancy_sitemap_v1.sql
\ir ../../supabase/migrations/20261001090000_public_vacancy_search_indexes_v1.sql
\ir ../../supabase/migrations/20261104160000_public_vacancies_live_scan_idx_v1.sql
create index public_vacancies_active_published_idx on public.public_vacancies
  (published_at desc nulls last, id) where is_active;

create function pg_temp.check_sitemap(label text, result boolean) returns void language plpgsql as $$
begin
  if result is distinct from true then raise exception 'FAIL %', label; end if;
  raise notice 'PASS %', label;
end $$;
create temp table fixture(id uuid primary key, active boolean default true, expires timestamptz);
create function pg_temp.insert_fixture() returns void language sql as $$
  insert into public.public_vacancies
    (id,provider_key,external_id,content_hash,channel,lifecycle,title_raw,description_raw,
     source_language,country,published_at,captured_at,attribution_code,transform_version,request_ref,is_active,expires_at)
  select f.id,'synthetic',f.id::text,'test','snapshot','published','Fixture',repeat(md5(f.id::text),16),
         'en','LT','2025-01-01','2025-01-01','synthetic','test','fixture',f.active,f.expires
    from pg_temp.fixture f;
  truncate pg_temp.fixture;
$$;
create temp table legacy as
  select pg_get_functiondef(p.oid) as def, p.proacl from pg_proc p
   where p.oid = 'public.list_public_vacancy_sitemap_v1(integer,integer)'::regprocedure;
-- Child psql calls run the real transaction and expose its first SQLSTATE.
-- Run this file from the repository root with psql on PATH. The second
-- connection uses the verified local database and the caller's libpq auth.
select host(inet_server_addr()) as proof_host, inet_server_port() as proof_port, session_user as proof_user \gset
\setenv PGSERVICE
\setenv PGHOST :proof_host
\setenv PGHOSTADDR :proof_host
\setenv PGPORT :proof_port
\setenv PGDATABASE sitemap_keyset_proof
\setenv PGUSER :proof_user
\set run_migration 'psql -X -w -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -f supabase/migrations/20261226020000_public_vacancy_sitemap_keyset_v1.sql 2>&1'
create function pg_temp.expect_refusal(label text, status int, output text, reason text)
returns void language plpgsql as $$
begin
  if status <> 3 or strpos(output, 'P0001') = 0 or strpos(output, reason) = 0 then
    raise exception 'FAIL %, expected guard %, exit %, output %', label, reason, status, output;
  end if;
  perform pg_temp.check_sitemap(label,
    to_regprocedure('public.list_public_vacancy_sitemap_after_v1(integer,uuid,integer)') is null);
end $$;

insert into fixture(id,active) values ('00000000-0000-0000-0000-000000000001',false);
select pg_temp.insert_fixture();
\set result `:run_migration`
select pg_temp.expect_refusal('one inactive row still requires a prebuild', :SHELL_EXIT_CODE, :'result',
  'populated public_vacancies requires the concurrent sitemap UUID cover before applying');
select pg_temp.check_sitemap('refusal preserves the row without creating an index',
  (select count(*) = 1 from public.public_vacancies) and to_regclass('public.public_vacancies_sitemap_uuid_cover_idx') is null);
delete from public.public_vacancies where id = '00000000-0000-0000-0000-000000000001';

create index public_vacancies_sitemap_uuid_cover_idx on public.public_vacancies (id) where is_active;
\set result `:run_migration`
select pg_temp.expect_refusal('same-name wrong index is refused', :SHELL_EXIT_CODE, :'result', 'sitemap UUID cover missing, invalid or unexpected');
drop index public.public_vacancies_sitemap_uuid_cover_idx;

create table public.public_vacancies_sitemap_uuid_cover_idx (id integer);
\set result `:run_migration`
select pg_temp.expect_refusal('same-name table is refused', :SHELL_EXIT_CODE, :'result', 'sitemap UUID cover missing, invalid or unexpected');
drop table public.public_vacancies_sitemap_uuid_cover_idx;

create index other_sitemap_cover on public.public_vacancies (id) include (published_at, expires_at) where is_active;
\set result `:run_migration`
select pg_temp.expect_refusal('equivalent cover with a different name is refused', :SHELL_EXIT_CODE, :'result', 'equivalent sitemap UUID cover already exists under another name');
select pg_temp.check_sitemap('no second cover was created', to_regclass('public.public_vacancies_sitemap_uuid_cover_idx') is null);
drop index public.other_sitemap_cover;

-- The second connection registers the exact cover before it waits for our
-- writer. Its short lock timeout leaves the real failed concurrent-build state.
begin;
lock table public.public_vacancies in row exclusive mode;
\set build_result `psql -X -w -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -c "set lock_timeout = '500ms'" -c "create index concurrently public_vacancies_sitemap_uuid_cover_idx on public.public_vacancies (id) include (expires_at, published_at) where is_active" 2>&1`
select pg_temp.check_sitemap('concurrent build stopped on the writer', :SHELL_EXIT_CODE = 1 and strpos(:'build_result', '55P03') > 0);
commit;
select pg_temp.check_sitemap('the failed prebuild exists and is invalid', exists (
  select from pg_index where indexrelid = 'public.public_vacancies_sitemap_uuid_cover_idx'::regclass and not indisvalid));
\set result `:run_migration`
select pg_temp.expect_refusal('invalid prebuilt cover is refused', :SHELL_EXIT_CODE, :'result', 'sitemap UUID cover missing, invalid or unexpected');
drop index public.public_vacancies_sitemap_uuid_cover_idx;
\ir ../../supabase/migrations/20261226020000_public_vacancy_sitemap_keyset_v1.sql
select pg_temp.check_sitemap('empty manifest', not exists (select from public.list_public_vacancy_sitemap_after_v1(-1)));
insert into fixture(id) values ('00000000-0000-0000-0000-000000000000'),('03ffffff-ffff-ffff-ffff-ffffffffffff'),
  ('04000000-0000-0000-0000-000000000000'),('fbffffff-ffff-ffff-ffff-ffffffffffff'),
  ('fc000000-0000-0000-0000-000000000000'),('ffffffff-ffff-ffff-ffff-ffffffffffff');
insert into fixture(id,active) values ('10000000-0000-0000-0000-000000000001',false);
insert into fixture(id,expires) values ('12000000-0000-0000-0000-000000000001',now());
insert into fixture(id) select ('010000000000000000000000' || lpad(to_hex(g),8,'0'))::uuid
  from generate_series(1,1000) g;
select pg_temp.insert_fixture();
set role anon;
select pg_temp.check_sitemap('one ordered public representative per occupied range', (
  select array_agg(id order by ordinality) = array[
    '00000000-0000-0000-0000-000000000000','04000000-0000-0000-0000-000000000000',
    'fbffffff-ffff-ffff-ffff-ffffffffffff','fc000000-0000-0000-0000-000000000000']::uuid[]
  from public.list_public_vacancy_sitemap_after_v1(-1,null,1) with ordinality
));
select pg_temp.check_sitemap('cursor at the maximum UUID', not exists (
  select from public.list_public_vacancy_sitemap_after_v1(63,'ffffffff-ffff-ffff-ffff-ffffffffffff')
));
select pg_temp.check_sitemap('page limits and null default', (
  select (select count(*) from public.list_public_vacancy_sitemap_after_v1(0,null,0)) = 1
     and (select count(*) from public.list_public_vacancy_sitemap_after_v1(0,null,null)) = 1000
     and (select count(*) from public.list_public_vacancy_sitemap_after_v1(0,null,99999)) = 1000
));
do $$
begin
  begin perform * from public.list_public_vacancy_sitemap_after_v1(64); raise exception 'accepted invalid shard';
  exception when invalid_parameter_value then null; end;
  begin perform * from public.list_public_vacancy_sitemap_after_v1(null); raise exception 'accepted null shard';
  exception when invalid_parameter_value then null; end;
  begin perform * from public.list_public_vacancy_sitemap_after_v1(-1,'00000000-0000-0000-0000-000000000000'); raise exception 'accepted manifest cursor';
  exception when invalid_parameter_value then null; end;
  begin perform * from public.list_public_vacancy_sitemap_after_v1(1,'00000000-0000-0000-0000-000000000000'); raise exception 'accepted foreign cursor';
  exception when invalid_parameter_value then null; end;
  begin perform id from public.public_vacancies limit 1; raise exception 'anon could read base table';
  exception when insufficient_privilege then null; end;
end $$;
create temp table first_page as select * from public.list_public_vacancy_sitemap_after_v1(0);
reset role;
-- An edit leaves the ID in its range. A new higher ID is visible on the
-- next page; a new lower ID is picked up on re-reading the same range.
update public.public_vacancies set published_at = '2026-01-01' where id = '03ffffff-ffff-ffff-ffff-ffffffffffff';
update public.public_vacancies set is_active = false where id = (select id from first_page order by id desc limit 1);
insert into fixture(id) values ('00000000-0000-0000-0000-000000000001'),('03000000-0000-0000-0000-000000000001');
select pg_temp.insert_fixture();
set role anon;
select pg_temp.check_sitemap('strict continuation after insertion, withdrawal of cursor and publication edit', (
  select count(*) = 3 and bool_and(p.id > edge.id) and bool_or(p.last_modified = '2026-01-01')
    from (select id from first_page order by id desc limit 1) edge
    cross join lateral public.list_public_vacancy_sitemap_after_v1(0,edge.id) p
));
create temp table received(id uuid primary key, last_modified timestamptz);
do $$
declare shard integer; after_id uuid; page_row record; n integer;
begin
  for shard in 0..63 loop
    after_id := null;
    loop
      n := 0;
      for page_row in select * from public.list_public_vacancy_sitemap_after_v1(shard,after_id) loop
        if after_id is not null and page_row.id <= after_id then raise exception 'unordered'; end if;
        insert into received values (page_row.id,page_row.last_modified);
        after_id := page_row.id;
        n := n + 1;
      end loop;
      exit when n < 1000;
    end loop;
  end loop;
end $$;
select pg_temp.check_sitemap('UUID and publication-date parity in both directions', not exists (
  (select * from received except select * from public.list_public_vacancy_sitemap_v1(5000,0))
  union all
  (select * from public.list_public_vacancy_sitemap_v1(5000,0) except select * from received)
));
reset role;
set role authenticated;
select pg_temp.check_sitemap('authenticated gets the final two edge UUIDs', (
  select count(*) = 2 from public.list_public_vacancy_sitemap_after_v1(63)
));
reset role;
set role sitemap_stranger;
do $$
begin
  begin perform * from public.list_public_vacancy_sitemap_after_v1(0); raise exception 'unexpected public grant';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
\ir ../../supabase/rollbacks/20261226020000_public_vacancy_sitemap_keyset_v1.down.sql
select pg_temp.check_sitemap('rollback removes the RPC and cover and preserves the legacy definition and grants', (
  select to_regprocedure('public.list_public_vacancy_sitemap_after_v1(integer,uuid,integer)') is null
     and to_regclass('public.public_vacancies_sitemap_uuid_cover_idx') is null
     and l.def = pg_get_functiondef(p.oid) and l.proacl = p.proacl
    from legacy l, pg_proc p where p.oid = 'public.list_public_vacancy_sitemap_v1(integer,integer)'::regprocedure
));

-- Wide, heap-scattered synthetic ads, including inactive and expired rows.
insert into fixture select md5('vacancy-' || g)::uuid, g % 3 <> 0,
  case when g % 4 = 1 then now() - interval '1 day' end from generate_series(1,120000) g;
select pg_temp.insert_fixture();
-- Build outside the migration transaction on populated data, as on a live
-- installation. Keeping the same physical file and OID proves adoption.
create index concurrently public_vacancies_sitemap_uuid_cover_idx on public.public_vacancies (id)
  include (expires_at, published_at) where is_active;
select indexrelid as built_oid, pg_relation_filenode(indexrelid) as built_file
  from pg_index where indexrelid = 'public.public_vacancies_sitemap_uuid_cover_idx'::regclass
    and indisvalid and indisready and indislive \gset
create index other_sitemap_cover on public.public_vacancies (id) include (expires_at, published_at) where is_active;
\set result `:run_migration`
select pg_temp.expect_refusal('an exact prebuild does not hide a second equivalent cover', :SHELL_EXIT_CODE, :'result',
  'equivalent sitemap UUID cover already exists under another name');
drop index public.other_sitemap_cover;

-- A second session tries to adopt the already valid cover. Hold the same
-- table lock as concurrent index DDL until that session has actually exited.
begin;
lock table public.public_vacancies in share update exclusive mode;
select clock_timestamp() as lock_test_started \gset
\set result `:run_migration`
select pg_temp.check_sitemap('concurrent index DDL blocks adoption at the 500 ms lock timeout',
  :SHELL_EXIT_CODE = 3 and strpos(:'result', '55P03') > 0 and strpos(:'result', '500ms') > 0
  and to_regprocedure('public.list_public_vacancy_sitemap_after_v1(integer,uuid,integer)') is null);
select round(extract(epoch from (clock_timestamp() - :'lock_test_started'::timestamptz)) * 1000)
  as lock_test_ms_including_second_psql;
rollback;

-- An ordinary writer is compatible: the migration must finish and expose
-- the RPC while the first connection is still holding its uncommitted row.
begin;
update public.public_vacancies set published_at = published_at + interval '1 minute'
  where id = '00000000-0000-0000-0000-000000000000' returning id as writer_row \gset
\set result `:run_migration -c "select 'adoption_committed' from pg_proc where oid = to_regprocedure('public.list_public_vacancy_sitemap_after_v1(integer,uuid,integer)')"`
select pg_temp.check_sitemap('a concurrent row update allows prebuilt index adoption',
  :SHELL_EXIT_CODE = 0 and strpos(:'result', 'adoption_committed') > 0);
rollback;
select pg_temp.check_sitemap('the existing concurrent build is used without a rebuild', exists (
  select from pg_index where indexrelid = 'public.public_vacancies_sitemap_uuid_cover_idx'::regclass
    and indexrelid = :built_oid::oid and pg_relation_filenode(indexrelid) = :built_file::oid
    and indisvalid and indisready and indislive));
vacuum (analyze) public.public_vacancies;
set role anon;
set statement_timeout = '3s';
\set call 'select count(*) from public.list_public_vacancy_sitemap_after_v1(%L::integer)'
\set terms '{-1,0,31,63}'
\ir plan-cache-probe.sql
reset role;
reset statement_timeout;
select count(*) as rows_before_down from public.public_vacancies \gset
\ir ../../supabase/rollbacks/20261226020000_public_vacancy_sitemap_keyset_v1.down.sql
select pg_temp.check_sitemap('rollback removes the adopted cover and RPC, retaining the board index, rows and legacy RPC', (
  select to_regprocedure('public.list_public_vacancy_sitemap_after_v1(integer,uuid,integer)') is null
     and to_regclass('public.public_vacancies_sitemap_uuid_cover_idx') is null
     and to_regclass('public.public_vacancies_active_published_idx') is not null
     and (select count(*) from public.public_vacancies) = :rows_before_down
     and l.def = pg_get_functiondef(p.oid) and l.proacl = p.proacl
    from legacy l, pg_proc p where p.oid = 'public.list_public_vacancy_sitemap_v1(integer,integer)'::regprocedure
));
