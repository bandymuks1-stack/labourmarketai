-- ============================================================================
-- vacancy_retention_protected_id_reads_v1 — scratch PostgreSQL proof.
-- Run by vacancy-retention-protected-reads.sh against a THROWAWAY cluster.
--
-- Stand-in tables carry the columns the migration and the purge touch; the
-- migration and its rollback run VERBATIM (\i). Production shape (RLS on,
-- service_role BYPASSRLS, FK ON DELETE CASCADE to public_vacancies) is copied.
-- Never point this at production or at a shared stack.
-- ============================================================================
create role anon; create role authenticated; create role service_role bypassrls;
grant usage on schema public to anon, authenticated, service_role;

create table public.public_vacancies (
  id uuid primary key, lifecycle text not null, expires_at timestamptz);
grant select, delete on public.public_vacancies to service_role;
create table public.worker_saved_opportunities (
  id serial primary key, worker_id uuid, note text,
  public_vacancy_id uuid references public.public_vacancies(id) on delete cascade);
create table public.demand_interest_signals (
  id serial primary key, worker_id uuid, note text, match_snapshot jsonb,
  public_vacancy_id uuid references public.public_vacancies(id) on delete cascade);
create table public.commercial_handoffs (
  id serial primary key, payload jsonb,
  public_vacancy_id uuid references public.public_vacancies(id) on delete cascade);
grant select on public.commercial_handoffs to service_role;
alter table public.worker_saved_opportunities enable row level security;
alter table public.demand_interest_signals enable row level security;
alter table public.commercial_handoffs enable row level security;
grant select on public.worker_saved_opportunities, public.demand_interest_signals to authenticated;

-- ads: 1 live, 2 dead + unreferenced, 3 dead + saved, 4 removed + interest, 5 dead + handoff
insert into public.public_vacancies values
 ('00000000-0000-0000-0000-000000000001','active', now() + interval '30 days'),
 ('00000000-0000-0000-0000-000000000002','active', now() - interval '30 days'),
 ('00000000-0000-0000-0000-000000000003','active', now() - interval '30 days'),
 ('00000000-0000-0000-0000-000000000004','removed', null),
 ('00000000-0000-0000-0000-000000000005','active', now() - interval '30 days');
insert into public.worker_saved_opportunities (public_vacancy_id, note) values ('00000000-0000-0000-0000-000000000003','n');
insert into public.demand_interest_signals (public_vacancy_id, note) values ('00000000-0000-0000-0000-000000000004','n');
insert into public.commercial_handoffs (public_vacancy_id) values ('00000000-0000-0000-0000-000000000005');

create function pg_temp.reads_ok() returns boolean language sql as $$
  select has_column_privilege('service_role','public.worker_saved_opportunities','public_vacancy_id','SELECT')
     and has_column_privilege('service_role','public.demand_interest_signals','public_vacancy_id','SELECT') $$;

select 'PROOF before: the purge read is refused ' ||
  case when not pg_temp.reads_ok() then 'PASS' else 'FAIL' end;

\i ../../supabase/migrations/20261208150000_vacancy_retention_protected_id_reads_v1.sql

select 'PROOF after: service_role reads public_vacancy_id on both tables ' ||
  case when pg_temp.reads_ok() then 'PASS' else 'FAIL' end;
select 'PROOF after: no other column readable by service_role ' || case when
  not has_column_privilege('service_role','public.worker_saved_opportunities','note','SELECT')
  and not has_column_privilege('service_role','public.worker_saved_opportunities','worker_id','SELECT')
  and not has_column_privilege('service_role','public.demand_interest_signals','note','SELECT')
  and not has_column_privilege('service_role','public.demand_interest_signals','match_snapshot','SELECT')
  and not has_table_privilege('service_role','public.worker_saved_opportunities','SELECT')
  and not has_table_privilege('service_role','public.demand_interest_signals','SELECT')
  then 'PASS' else 'FAIL' end;
select 'PROOF after: no write granted ' || case when not (
  has_table_privilege('service_role','public.worker_saved_opportunities','INSERT,UPDATE,DELETE,TRUNCATE')
  or has_table_privilege('service_role','public.demand_interest_signals','INSERT,UPDATE,DELETE,TRUNCATE'))
  then 'PASS' else 'FAIL' end;
select 'PROOF after: anon gains nothing ' || case when not (
  has_column_privilege('anon','public.worker_saved_opportunities','public_vacancy_id','SELECT')
  or has_column_privilege('anon','public.demand_interest_signals','public_vacancy_id','SELECT'))
  then 'PASS' else 'FAIL' end;

-- The purge as service_role: protected ids from all three sources, then the
-- same dead-ad predicate and exclusion the workflow sends through PostgREST.
set role service_role;
create temp table prot as
  select public_vacancy_id id from public.worker_saved_opportunities where public_vacancy_id is not null
  union select public_vacancy_id from public.demand_interest_signals where public_vacancy_id is not null
  union select public_vacancy_id from public.commercial_handoffs where public_vacancy_id is not null;
select 'PROOF purge read as service_role sees 3 protected ids ' ||
  case when (select count(*) from prot) = 3 then 'PASS' else 'FAIL' end;
do $$ begin
  perform note from public.worker_saved_opportunities;
  raise notice 'PROOF note column stays closed to service_role FAIL';
exception when insufficient_privilege then
  raise notice 'PROOF note column stays closed to service_role PASS';
end $$;
delete from public.public_vacancies
 where (lifecycle = 'removed' or expires_at < now() - interval '7 days')
   and id not in (select id from prot);
reset role;
select 'PROOF purge deletes only the dead unreferenced ad ' || case when
  (select array_agg(right(id::text,1) order by id) from public.public_vacancies) = array['1','3','4','5']
  then 'PASS' else 'FAIL' end;
select 'PROOF no person or company record was cascaded away ' || case when
  (select count(*) from public.worker_saved_opportunities) = 1
  and (select count(*) from public.demand_interest_signals) = 1
  and (select count(*) from public.commercial_handoffs) = 1 then 'PASS' else 'FAIL' end;

\i ../../supabase/rollbacks/20261208150000_vacancy_retention_protected_id_reads_v1.down.sql

select 'PROOF rollback: the read is refused again ' ||
  case when not pg_temp.reads_ok() then 'PASS' else 'FAIL' end;
select 'PROOF rollback: commercial_handoffs read untouched ' ||
  case when has_table_privilege('service_role','public.commercial_handoffs','SELECT') then 'PASS' else 'FAIL' end;
select 'PROOF rollback: authenticated grants untouched ' ||
  case when has_table_privilege('authenticated','public.worker_saved_opportunities','SELECT') then 'PASS' else 'FAIL' end;
