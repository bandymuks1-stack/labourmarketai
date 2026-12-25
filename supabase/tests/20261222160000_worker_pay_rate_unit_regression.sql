-- Regression of 20261222160000_worker_pay_rate_unit_v1. Needs two worker rows:
-- profile ...01 (2000-3000 a month, discoverable) and ...02 (no pay, not
-- discoverable) and an employer ...e1. Everything runs in one rolled-back
-- transaction; any failed assertion stops it.
\set ON_ERROR_STOP on
begin;
create function pg_temp.refused(q text, code text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlstate <> code then raise exception 'expected %, got % for %', code, sqlstate, q; end if;
    return;
  end;
  raise exception 'not refused: %', q;
end $$;
create function pg_temp.pay() returns text language sql as $$
  select concat_ws('|', coalesce(salary_min_eur::text,'-'), coalesce(salary_max_eur::text,'-'), coalesce(pay_rate_min::text,'-'), coalesce(pay_rate_max::text,'-'), coalesce(pay_rate_unit,'-'))
    from public.workers where profile_id = auth.uid() $$;
create function pg_temp.is(got text, want text, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception '%: got %, want %', what, got, want; end if; end $$;

set local role authenticated;
select pg_temp.refused($q$select public.save_worker_card_v2(p_pay_unit => 'hour', p_pay_min => 1)$q$, '42501');
set local request.uid = '00000000-0000-0000-0000-000000000001';
select pg_temp.is(pg_temp.pay(), '2000|3000|-|-|-', 'nothing changed by the migration');
-- an hourly rate with cents replaces the month's figures
select public.save_worker_card_v2(p_pay_unit => 'hour', p_pay_min => 20.40, p_pay_max => 50);
select pg_temp.is(pg_temp.pay(), '-|-|20.40|50.00|hour', 'hourly');
-- gross or net: stated, kept by a save that does not name it, taken back
select public.save_worker_card_v2(p_pay_basis => 'net');
select public.save_worker_card_v2(p_pay_unit => 'hour', p_pay_min => 20.40, p_pay_max => 50);
select pg_temp.is((select pay_basis_preference from public.workers where profile_id = auth.uid()), 'net', 'basis kept');
select pg_temp.refused($q$select public.save_worker_card_v2(p_pay_basis => 'maybe')$q$, '22023');
select public.save_worker_card_v2(p_pay_basis => 'unspecified');
select pg_temp.is((select coalesce(pay_basis_preference, '-') from public.workers where profile_id = auth.uid()), '-', 'basis taken back');
-- another field saved without a unit keeps the pay, through both functions
select public.save_worker_card_v2(p_preferred_countries => array['NL']);
select public.save_worker_card(p_available_from => '2027-01-31');
select pg_temp.is(pg_temp.pay(), '-|-|20.40|50.00|hour', 'kept');
select pg_temp.is((select preferred_countries::text||available_from::text||availability_status from public.workers where profile_id = auth.uid()), '{NL}2027-01-31available', 'other fields');
-- a one-sided statement replaces the whole earlier one
select public.save_worker_card_v2(p_pay_unit => 'day', p_pay_max => 200);
select pg_temp.is(pg_temp.pay(), '-|-|-|200.00|day', 'daily, to');
-- the older save with a monthly figure takes the rate's place
select public.save_worker_card(p_salary_min => 2100);
select pg_temp.is(pg_temp.pay(), '2100|-|-|-|-', 'monthly by the older save');
select public.save_worker_card_v2(p_pay_unit => 'month', p_pay_min => 2200, p_pay_max => 2900);
select pg_temp.is(pg_temp.pay(), '2200|2900|-|-|-', 'monthly');
select public.save_worker_card_v2(p_pay_unit => 'hour');
select pg_temp.is(pg_temp.pay(), '-|-|-|-|-', 'cleared');
-- refusals
select pg_temp.refused($q$select public.save_worker_card_v2(p_pay_min => 20)$q$, '22023');
select pg_temp.refused($q$select public.save_worker_card_v2(p_pay_unit => 'week', p_pay_min => 20)$q$, '22023');
select pg_temp.refused($q$select public.save_worker_card_v2(p_pay_unit => 'hour', p_pay_min => 30, p_pay_max => 20)$q$, '22023');
select pg_temp.refused($q$select public.save_worker_card_v2(p_pay_unit => 'hour', p_pay_min => -1)$q$, '22023');
select pg_temp.refused($q$select public.save_worker_card_v2(p_pay_unit => 'hour', p_pay_max => 2040)$q$, '22023');
select pg_temp.refused($q$select public.save_worker_card_v2(p_pay_unit => 'hour', p_pay_min => 20.405)$q$, '22023');
select pg_temp.refused($q$select public.save_worker_card_v2(p_pay_unit => 'month', p_pay_min => 2040.5)$q$, '22023');
select pg_temp.refused($q$update public.workers set pay_rate_min = 1$q$, '42501');
select pg_temp.is(pg_temp.pay(), '-|-|-|-|-', 'a refused save stores nothing');
select public.save_worker_card_v2(p_pay_unit => 'hour', p_pay_min => 20.4);
-- another person's row is untouched and their own save works
set local request.uid = '00000000-0000-0000-0000-000000000002';
select pg_temp.is(pg_temp.pay(), '-|-|-|-|-', 'the other person');
select public.save_worker_card_v2(p_pay_unit => 'hour', p_pay_min => 9);
select pg_temp.is((select count(*)::text from public.list_discoverable_worker_pay_rates_v1(array['00000000-0000-0000-0000-0000000000a1']::uuid[])), '0', 'a worker reads no one else''s rate');
-- the employer gets the rate of the discoverable person only
set local request.uid = '00000000-0000-0000-0000-0000000000e1';
select pg_temp.is((select string_agg(id::text||pay_rate_min||pay_rate_unit, ',') from public.list_discoverable_worker_pay_rates_v1(array['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2']::uuid[])),
  '00000000-0000-0000-0000-0000000000a120.40hour', 'employer');
reset role;
-- by name: 20261223102300 gives save_worker_card two more parameters
select pg_temp.is((select string_agg(has_function_privilege('anon', oid, 'execute')::text, ',') from pg_proc where pronamespace = 'public'::regnamespace and proname = 'save_worker_card'), 'false', 'anon older save');
select pg_temp.is(has_function_privilege('anon','public.save_worker_card_v2(text,date,text,text[],text,numeric,numeric,text)','execute')::text, 'false', 'anon save');
select pg_temp.is(has_function_privilege('anon','public.list_discoverable_worker_pay_rates_v1(uuid[])','execute')::text, 'false', 'anon list');
select pg_temp.is((select string_agg(has_function_privilege('authenticated', oid, 'execute')::text, ',') from pg_proc where pronamespace = 'public'::regnamespace and proname = 'save_worker_card'), 'true', 'older save grant kept');
rollback;
\echo PASS
