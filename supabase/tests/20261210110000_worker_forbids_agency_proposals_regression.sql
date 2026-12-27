-- Behaviour proof for 20261210110000_worker_forbids_agency_proposals_v1 (OI-198).
-- LOCAL replay only (every migration up to this one applied). Synthetic rows,
-- fixed test ids, one transaction that always rolls back.
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/20261210110000_worker_forbids_agency_proposals_regression.sql
begin;

set local session_replication_role = replica;
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('fa000000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'forbid-' || n || '@local.test', now(), now()
  from generate_series(1, 6) n;
insert into public.profiles (id)
select ('fa000000-0000-4000-8000-00000000000' || n)::uuid from generate_series(1, 6) n
on conflict (id) do nothing;
-- 1 = agency and brigade owner, 2 and 3 = brigade members, 4 = client, 5 = outsider worker,
-- 6 = owner of another agency that has member 3 on its roster.
insert into public.companies (id, profile_id, legal_name, display_name, country, verification_status, company_type) values
  ('fb000000-0000-4000-8000-000000000001', 'fa000000-0000-4000-8000-000000000001', 'Forbid Agency', 'Forbid Agency', 'LT', 'verified', 'staffing_agency'),
  ('fb000000-0000-4000-8000-000000000002', 'fa000000-0000-4000-8000-000000000001', 'Forbid Builder', 'Forbid Builder', 'LT', 'verified', 'construction'),
  ('fb000000-0000-4000-8000-000000000004', 'fa000000-0000-4000-8000-000000000004', 'Forbid Client', 'Forbid Client', 'LT', 'verified', 'construction'),
  ('fb000000-0000-4000-8000-000000000006', 'fa000000-0000-4000-8000-000000000006', 'Colleague Agency', 'Colleague Agency', 'LT', 'verified', 'staffing_agency');
insert into public.organizations (id, owner_profile_id, organization_type, legal_name, display_name, country, legacy_company_id) values
  ('fc000000-0000-4000-8000-000000000001', 'fa000000-0000-4000-8000-000000000001', 'team', 'Forbid Brigade', 'Forbid Brigade', 'LT', null),
  ('fc000000-0000-4000-8000-000000000002', 'fa000000-0000-4000-8000-000000000001', 'agency', 'Forbid Agency', 'Forbid Agency', 'LT', 'fb000000-0000-4000-8000-000000000001'),
  ('fc000000-0000-4000-8000-000000000004', 'fa000000-0000-4000-8000-000000000004', 'company', 'Forbid Client', 'Forbid Client', 'LT', 'fb000000-0000-4000-8000-000000000004'),
  ('fc000000-0000-4000-8000-000000000006', 'fa000000-0000-4000-8000-000000000006', 'agency', 'Colleague Agency', 'Colleague Agency', 'LT', 'fb000000-0000-4000-8000-000000000006');
insert into public.workers (id, profile_id) values
  ('fd000000-0000-4000-8000-000000000002', 'fa000000-0000-4000-8000-000000000002'),
  ('fd000000-0000-4000-8000-000000000003', 'fa000000-0000-4000-8000-000000000003'),
  ('fd000000-0000-4000-8000-000000000005', 'fa000000-0000-4000-8000-000000000005');
insert into public.company_workers (company_id, worker_id, status) values
  ('fb000000-0000-4000-8000-000000000006', 'fd000000-0000-4000-8000-000000000003', 'active');
insert into public.customer_requests (id, profile_id, title, role_or_work_type, country, team_size, start_period, status, kind, organization_id) values
  ('fe000000-0000-4000-8000-000000000001', 'fa000000-0000-4000-8000-000000000004', 'Need', 'tiler', 'LT', 2, 'flexible', 'submitted', 'company_request', 'fc000000-0000-4000-8000-000000000004');
set local session_replication_role = origin;
-- Engagements go through their own triggers.
insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, status, hash_self) values
  ('fa000000-0000-4000-8000-000000000002', 'fc000000-0000-4000-8000-000000000001', 'employee', 'active', 'synthetic'),
  ('fa000000-0000-4000-8000-000000000003', 'fc000000-0000-4000-8000-000000000001', 'employee', 'active', 'synthetic');

create function pg_temp.act(n integer) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', 'fa000000-0000-4000-8000-00000000000' || n, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', 'fa000000-0000-4000-8000-00000000000' || n, true);
$$;

do $t$
declare
  seen text;
  o    jsonb;
begin
  -- A: never on a roster, never proposed: the brigade owner's agency is listed, and only it.
  perform pg_temp.act(2);
  select string_agg(l.agency_name || ':' || l.forbidden, ',' order by l.agency_name) into seen
    from public.list_my_agency_proposal_choices_v1() l;
  if seen is distinct from 'Forbid Agency:false' then raise exception 'A: %', seen; end if;
  raise notice 'PASS A a brigade member sees the brigade owner''s agency; not its other company, not a colleague''s agency';

  -- B: a worker outside the brigade sees nothing and cannot forbid.
  perform pg_temp.act(5);
  if exists (select 1 from public.list_my_agency_proposal_choices_v1()) then raise exception 'B: listed'; end if;
  begin
    perform public.set_my_agency_proposal_choice_v1('fb000000-0000-4000-8000-000000000001', true);
    raise exception 'B: not refused';
  exception when others then
    if sqlerrm <> 'agency_not_yours' then raise; end if;
  end;
  raise notice 'PASS B a worker outside the brigade is refused';

  -- C: forbidden by one member: the brigade is refused neutrally, nothing is written.
  perform pg_temp.act(2);
  perform public.set_my_agency_proposal_choice_v1('fb000000-0000-4000-8000-000000000001', true);
  perform pg_temp.act(1);
  begin
    perform public.offer_team_to_demand_v1('fc000000-0000-4000-8000-000000000001', 'fe000000-0000-4000-8000-000000000001');
    raise exception 'C: not refused';
  exception when others then
    if sqlerrm <> 'worker_unavailable' then raise; end if;
  end;
  if exists (select 1 from public.team_demand_offers where request_id = 'fe000000-0000-4000-8000-000000000001') then
    raise exception 'C: an offer was written';
  end if;
  raise notice 'PASS C the brigade cannot be offered after a member''s ban; no offer written';

  -- D: lifted: the brigade is offered.
  perform pg_temp.act(2);
  perform public.set_my_agency_proposal_choice_v1('fb000000-0000-4000-8000-000000000001', false);
  perform pg_temp.act(1);
  o := public.offer_team_to_demand_v1('fc000000-0000-4000-8000-000000000001', 'fe000000-0000-4000-8000-000000000001');
  if o ->> 'outcome' is distinct from 'created' then raise exception 'D: %', o; end if;
  raise notice 'PASS D after the ban is lifted the brigade is offered';

  -- E: membership ended: the agency leaves the list, an own setting stays.
  perform pg_temp.act(2);
  perform public.set_my_agency_proposal_choice_v1('fb000000-0000-4000-8000-000000000001', true);
  update public.engagement_contexts set status = 'ended', ended_at = now()
   where profile_id = 'fa000000-0000-4000-8000-000000000002';
  if not exists (select 1 from public.list_my_agency_proposal_choices_v1() l where l.forbidden) then
    raise exception 'E: the worker''s own setting disappeared';
  end if;
  perform public.set_my_agency_proposal_choice_v1('fb000000-0000-4000-8000-000000000001', false);
  raise notice 'PASS E a former member still sees and can lift their own ban';

  if has_function_privilege('anon', 'public.list_my_agency_proposal_choices_v1()', 'execute')
     or has_function_privilege('anon', 'public.offer_team_to_demand_v1(uuid,uuid,text)', 'execute') then
    raise exception 'F: anon may execute';
  end if;
  raise notice 'PASS F anon has no execute';

  -- G: 205 agencies (the list once stopped at 200): all are listed, the last can be forbidden, a stranger not.
  set local session_replication_role = replica;
  insert into public.companies (id, profile_id, legal_name, display_name, country, verification_status, company_type)
    select ('fb100000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'fa000000-0000-4000-8000-000000000006',
           'Page Agency ' || lpad(i::text, 3, '0'), 'Page Agency ' || lpad(i::text, 3, '0'), 'LT', 'verified', 'staffing_agency'
      from generate_series(1, 206) i;
  insert into public.company_workers (company_id, worker_id, status)
    select ('fb100000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'fd000000-0000-4000-8000-000000000005', 'active'
      from generate_series(1, 205) i;
  set local session_replication_role = origin;
  perform pg_temp.act(5);
  if (select count(*) from public.list_my_agency_proposal_choices_v1()) <> 205
     or not exists (select 1 from public.list_my_agency_proposal_choices_v1() l
                 where l.agency_company_id = 'fb100000-0000-4000-8000-000000000205') then
    raise exception 'G: the list does not reach the last agency';
  end if;
  if public.set_my_agency_proposal_choice_v1('fb100000-0000-4000-8000-000000000205', true) <> 'forbidden'
     or not public.worker_forbids_agency_v1('fb100000-0000-4000-8000-000000000205', 'fd000000-0000-4000-8000-000000000005') then
    raise exception 'G: agency 205 could not be forbidden';
  end if;
  begin
    perform public.set_my_agency_proposal_choice_v1('fb100000-0000-4000-8000-000000000206', true);
    raise exception 'G: not refused';
  exception when others then
    if sqlerrm <> 'agency_not_yours' then raise; end if;
  end;
  if has_function_privilege('authenticated', 'public.my_known_agencies_v1()', 'execute') then
    raise exception 'G: the internal set is callable';
  end if;
  raise notice 'PASS G all 205 agencies are listed and the last can be forbidden; a stranger''s cannot';
end $t$;

rollback;
