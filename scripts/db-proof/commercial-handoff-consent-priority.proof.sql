-- Fresh disposable PG16 only. Run psql -X -v ON_ERROR_STOP=1 -f this-file.
\set ON_ERROR_STOP on
do $$
begin
  if current_database() <> 'handoff_priority_proof'
     or inet_server_addr() is distinct from inet '127.0.0.1'
     or current_setting('cluster_name') <> 'handoff_priority_proof'
     or current_setting('server_version_num')::integer / 10000 <> 16
     or to_regclass('public.commercial_handoffs') is not null then
    raise exception 'expected a fresh isolated loopback PG16 handoff_priority_proof';
  end if;
end $$;

-- Minimal synthetic dependencies. The queue, withdrawal trigger, reader and ACL
-- themselves come from the original migration.
create role anon;
create role authenticated;
create role service_role;
create role handoff_stranger;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create function public.is_admin() returns boolean language sql stable as $$ select false $$;
create table public.profiles (id uuid primary key, locale text);
create table public.workers (
  id uuid primary key, profile_id uuid, availability_status text, current_location_country text
);
create table public.professions (id uuid primary key, slug text);
create table public.worker_professions (
  worker_id uuid, profession_id uuid, is_primary boolean, created_at timestamptz
);
create table public.skills (id uuid primary key, slug text);
create table public.worker_skills (worker_id uuid, skill_id uuid, verified boolean, source text);
create table public.worker_languages (worker_id uuid, lang text);
create table public.customer_requests (id uuid primary key);
create table public.public_vacancies (
  id uuid primary key, provider_key text, external_id text, title_raw text, country text,
  city text, published_at timestamptz, expires_at timestamptz, application_url text,
  profession_slug text, employer_name text, employer_external_org_id text,
  employer_homepage text, is_active boolean
);
create table public.demand_interest_signals (
  id uuid primary key, worker_id uuid, request_id uuid not null, status text,
  updated_at timestamptz, match_snapshot jsonb
);
\ir ../../supabase/migrations/20260917160000_vacancy_interest_commercial_handoff_v1.sql

create function pg_temp.check_handoff(label text, result boolean) returns void language plpgsql as $$
begin
  if result is distinct from true then raise exception 'FAIL %', label; end if;
  raise notice 'PASS %', label;
end $$;
create function pg_temp.fixture_id(n integer) returns uuid language sql immutable as $$
  select lpad(n::text, 32, '0')::uuid
$$;
create temp table fixture as
select n, pg_temp.fixture_id(n) as id,
       case when n <= 25 then timestamptz '2026-01-01 UTC' + ((25-n)/2) * interval '1 minute'
            else timestamptz '2026-01-02 UTC' end as created_at,
       case when n > 25 then '{"given":true}'::jsonb
            else (array['{"given":false}', '{"given":"true"}', '{}', 'null',
                        '{"given":1}', 'true', '[{"given":true}]', '{"given":null}']::jsonb[])[1+n%8]
       end as consent
from generate_series(1,235) n;
insert into public.profiles values (pg_temp.fixture_id(1), 'lt');
insert into public.workers values (pg_temp.fixture_id(1), pg_temp.fixture_id(1), 'available', 'LT');
insert into public.professions values (pg_temp.fixture_id(1), 'fixture-profession');
insert into public.worker_professions values (pg_temp.fixture_id(1), pg_temp.fixture_id(1), true, now());
insert into public.skills values (pg_temp.fixture_id(1), 'fixture-skill');
insert into public.worker_skills values (pg_temp.fixture_id(1), pg_temp.fixture_id(1), true, 'declared');
insert into public.worker_languages values (pg_temp.fixture_id(1),'lt');
insert into public.public_vacancies (id, provider_key, external_id, title_raw, country, published_at, is_active)
select id, 'fixture', n::text, 'Synthetic ' || n, 'LT', created_at, true from fixture;
insert into public.demand_interest_signals (id, worker_id, public_vacancy_id, status, updated_at, match_snapshot)
select id, pg_temp.fixture_id(1), id, case when n=27 then 'withdrawn' else 'interested' end,
       created_at, '{"status_band":"fixture"}' from fixture;
insert into public.commercial_handoffs
  (id, interest_signal_id, worker_id, public_vacancy_id, employer_key, proposition_consent,
   outreach_state, status, created_at)
select id, id, pg_temp.fixture_id(1), id, 'fixture:org', consent, 'ineligible_too_new',
       case when n=29 then 'delivered' when n=28 or n>=30 then 'closed' else 'queued' end,
       created_at from fixture order by n desc;

create temp view contract as
select oid, proowner, proacl, proconfig, provolatile, prosecdef, pg_get_function_arguments(oid) as args,
       pg_get_function_result(oid) as result, pg_get_functiondef(oid) as definition
from pg_proc where oid = 'public.list_queued_commercial_handoffs_v1(integer)'::regprocedure;
create temp table original as select * from contract;
create temp table original_rows as select * from public.list_queued_commercial_handoffs_v1(200);
create temp table original_queue as select * from public.commercial_handoffs;
create temp view batch as
select r.handoff_id, r.proposition_consent, r.ordinality
from public.list_queued_commercial_handoffs_v1(25) with ordinality r;
select pg_temp.check_handoff('predecessor fills all 25 places with held rows',
  (select count(*)=25 and count(*) filter (where handoff_id=pg_temp.fixture_id(26))=0 from batch)
  and (select count(*)=26 from original_rows));

\ir ../../supabase/migrations/20261230010441_commercial_handoff_consent_priority_v1.sql

select pg_temp.check_handoff('same signature, owner, ACL, SECURITY DEFINER and search path',
  (select (to_jsonb(c)-'definition') = (to_jsonb(o)-'definition') from contract c cross join original o));
select pg_temp.check_handoff('service role only among application and unprivileged roles',
  (select has_function_privilege('service_role',oid,'execute')
      and not has_function_privilege('anon',oid,'execute')
      and not has_function_privilege('authenticated',oid,'execute')
      and not has_function_privilege('handoff_stranger',oid,'execute') from contract));
set role service_role;
select pg_temp.check_handoff('service role can run the reader', (select count(*)=25 from public.list_queued_commercial_handoffs_v1(25)));
reset role;
select pg_temp.check_handoff('all allowed envelope fields and source rows preserved',
  not exists ((select * from public.list_queued_commercial_handoffs_v1(200) except all select * from original_rows)
              union all
              (select * from original_rows except all select * from public.list_queued_commercial_handoffs_v1(200))));
select pg_temp.check_handoff('one literal true plus 24 held; known timestamp and id ordering',
  (select array_agg(handoff_id order by ordinality) from batch) =
    array_prepend(pg_temp.fixture_id(26), array(select id from fixture where n<=25 order by created_at,id limit 24))
  and (select count(*) filter (where (proposition_consent->'given')='true'::jsonb)=1 from batch));
select pg_temp.check_handoff('withdrawn interest, closed and delivered handoffs are excluded',
  not exists (select 1 from public.list_queued_commercial_handoffs_v1(200) r join fixture f on f.id=r.handoff_id where f.n>=27));

begin;
update public.demand_interest_signals set status='withdrawn' where id=pg_temp.fixture_id(26);
select pg_temp.check_handoff('real withdrawal closes the eligible row and an all-held sweep still returns 25',
  (select status='closed' from public.commercial_handoffs where id=pg_temp.fixture_id(26))
  and (select count(*)=25 and count(*) filter (where (proposition_consent->'given')='true'::jsonb)=0 from batch));
update public.commercial_handoffs h set status='closed' from fixture f where h.id=f.id and f.n between 15 and 25;
select pg_temp.check_handoff('all 14 held rows remain visible to the dispatcher count',
  (select count(*)=14 and count(*) filter (where (proposition_consent->'given')='true'::jsonb)=0 from batch));
rollback;

begin;
-- Put a second eligible row at the very same instant, then open a synthetic backlog.
update public.commercial_handoffs h set status='queued' from fixture f where h.id=f.id and f.n>=30;
select pg_temp.check_handoff('eligible timestamp ties break on handoff id',
  (select array_agg(handoff_id order by ordinality) from public.list_queued_commercial_handoffs_v1(2) with ordinality)
      = array[pg_temp.fixture_id(26), pg_temp.fixture_id(30)]);
select pg_temp.check_handoff('original default, NULL, lower and upper limits',
  (select count(*)=50 from public.list_queued_commercial_handoffs_v1())
  and (select count(*)=50 from public.list_queued_commercial_handoffs_v1(null))
  and (select count(*)=1 from public.list_queued_commercial_handoffs_v1(0))
  and (select count(*)=1 from public.list_queued_commercial_handoffs_v1(-2))
  and (select count(*)=200 from public.list_queued_commercial_handoffs_v1(999)));
rollback;

select pg_temp.check_handoff('reader and migration leave every handoff untouched',
  not exists ((select * from public.commercial_handoffs except all select * from original_queue)
              union all (select * from original_queue except all select * from public.commercial_handoffs)));
\ir ../../supabase/rollbacks/20261230010441_commercial_handoff_consent_priority_v1.down.sql
select pg_temp.check_handoff('rollback restores exact original definition, OID, owner and ACL',
  (select c is not distinct from o from contract c cross join original o));
select pg_temp.check_handoff('rollback restores predecessor selection',
  (select count(*)=25 and count(*) filter (where handoff_id=pg_temp.fixture_id(26))=0 from batch));
\ir ../../supabase/migrations/20261230010441_commercial_handoff_consent_priority_v1.sql
select pg_temp.check_handoff('reapply restores the mixed batch', (select handoff_id=pg_temp.fixture_id(26) from batch where ordinality=1));
