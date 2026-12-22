-- Round trip for 20261221120000_access_check_plan_cache_v1, part 1 of 3. Pipe in
-- this order into psql -v ON_ERROR_STOP=1: this file, the REAL rollback, part 2, the REAL migration, part 3 -- one
-- transaction, rolled back at the end, on the throwaway local stack only.
-- Synthetic rows (fixed ids, no addresses). Never point this at production.
begin;
-- No trigger and no foreign key: only the rows below decide the answers.
set local session_replication_role = replica;

-- People: 01 admin by active role, 02 admin by role row, 03 company with a membership,
-- 04 company with an engagement only, 05 company with no authority, 06 worker role holding
-- a membership, 07 agency with a revoked membership, 08 a plain worker.
insert into public.profiles (id, active_role)
select ('acce0000-0000-4000-8000-0000000000' || s)::uuid, r
  from (values ('01','admin'),('02','company'),('03','company'),('04','company'),
               ('05','company'),('06','worker'),('07','agency'),('08','worker')) as p(s, r);
insert into public.profile_roles (profile_id, role)
values ('acce0000-0000-4000-8000-000000000002', 'admin');
insert into public.organizations (id, organization_type, display_name)
values ('acce0000-0000-4000-8000-00000000a000', 'company', 'Plan cache org');
insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, revoked_at)
select 'acce0000-0000-4000-8000-00000000a000', ('acce0000-0000-4000-8000-0000000000' || s)::uuid, 'manager', st, now(), case when st = 'revoked' then now() end
  from (values ('03','active'),('06','active'),('07','revoked')) as m(s, st);
insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, status, hash_self)
values ('acce0000-0000-4000-8000-000000000004', 'acce0000-0000-4000-8000-00000000a000', 'manager', 'active', 'plan-cache-4');

-- 400 workers. Consent by n % 5: 0 none, 1 current grant, 2 grant then withdrawal,
-- 3 grant of an old text, 4 current grant with an open deletion request.
-- Worker 8 belongs to person 08.
create temp table pc_w on commit drop as
select n, ('acce0001-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid as wid,
       case when n = 8 then 'acce0000-0000-4000-8000-000000000008'::uuid
            else ('acce0002-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid end as pid
  from generate_series(1, 400) n;
insert into public.profiles (id, active_role) select pid, 'worker' from pc_w where n <> 8;
insert into public.workers (id, profile_id) select wid, pid from pc_w;
insert into public.privacy_consent_purposes (purpose, current_version, current_text_hash)
values ('profile_discoverability', 'plan-cache-v1', 'x') on conflict (purpose) do nothing;
insert into public.privacy_consent_events
  (user_id, purpose, action, consent_text_version, consent_text_hash, locale, source, created_at)
select w.pid, 'profile_discoverability', a.action,
       case when w.n % 5 = 3 then 'plan-cache-old' else p.current_version end, 'x', 'en', 'test', a.at
  from pc_w w
  join public.privacy_consent_purposes p on p.purpose = 'profile_discoverability'
  join (values ('granted', now() - interval '2 days', array[1,2,3,4]),
               ('withdrawn', now() - interval '1 day', array[2])) as a(action, at, ks) on w.n % 5 = any (a.ks);
insert into public.customer_requests (profile_id, title, status, payload)
select pid, 'plan cache', 'submitted', '{"privacy_request_type":"account_deletion"}'::jsonb from pc_w where n % 5 = 4;
set local session_replication_role = origin;
analyze public.workers; analyze public.profiles; analyze public.privacy_consent_events; analyze public.customer_requests;

-- Every answer of every check, for every person (and for nobody signed in).
create function pg_temp.pc_as(p text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p = 'nobody' then '' else json_build_object('sub', p, 'role', 'authenticated')::text end, true);
end $$;
create function pg_temp.pc_snapshot() returns table(person text, wid uuid, answers text) language plpgsql as $$
declare v text;
begin
  for v in select x from (select 'nobody' as x union all
             select 'acce0000-0000-4000-8000-0000000000' || s from unnest(array['01','02','03','04','05','06','07','08']) s) q
  loop
    perform pg_temp.pc_as(v);
    return query
      select v, w.wid, concat_ws(',', public.is_admin(), public.is_employer(), public.owns_worker(w.wid),
                                 public.worker_profile_discoverable(w.pid), public.can_view_worker(w.wid),
                                 public.caller_has_worker_relation_v1(w.wid))
        from pc_w w;
  end loop;
end $$;
-- What each person really READS: the worker rows row-level security lets them see, as the
-- signed-in database role and never as the owner, and the answers for a missing argument.
create function pg_temp.pc_rows() returns table(person text, seen text) language plpgsql as $$
declare v text; ids uuid[]; empties text;
begin
  for v in select x from (select 'nobody' as x union all
             select 'acce0000-0000-4000-8000-0000000000' || s from unnest(array['01','02','03','04','05','06','07','08']) s) q
  loop
    perform pg_temp.pc_as(v);
    perform set_config('role', 'authenticated', true);
    select array_agg(w.id order by w.id) into ids from public.workers w where w.id::text like 'acce0001-%';
    empties := concat_ws(',', public.owns_worker(null), public.worker_profile_discoverable(null));
    perform set_config('role', 'none', true);
    person := v;
    seen := coalesce(cardinality(ids), 0) || ':' || md5(coalesce(ids::text, '')) || ':' || empties;
    return next;
  end loop;
end $$;
-- Milliseconds for one pass over the 400 workers as person 03 (best of 5: the shared
-- runner is noisy, and the best pass is the work itself).
create function pg_temp.pc_time() returns numeric language plpgsql as $$
declare t timestamptz; best numeric; ms numeric;
begin
  perform pg_temp.pc_as('acce0000-0000-4000-8000-000000000003');
  for i in 1..5 loop
    t := clock_timestamp();
    perform count(*) filter (where public.can_view_worker(w.wid)) from pc_w w;
    ms := extract(epoch from clock_timestamp() - t) * 1000;
    best := least(coalesce(best, ms), ms);
  end loop;
  return round(best, 1);
end $$;
create temp table pc_forward on commit drop as select * from pg_temp.pc_snapshot();
