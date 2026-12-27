-- Run through apps/web/scripts/db-proof/demand-lifecycle-current-authority-local.mjs.
-- This fixture belongs only in that fresh, disposable PostgreSQL 16 database.
do $$
begin
  if current_database() <> 'demand_lifecycle_proof' or session_user <> 'proof_owner'
    or inet_server_addr() is distinct from inet '127.0.0.1'
    or current_setting('server_version_num')::integer / 10000 <> 16
    or exists (select 1 from public.customer_requests)
    or exists (select 1 from public.company_memberships)
  then raise exception 'expected an isolated fresh PG16 proof database'; end if;
end $$;

create function public.proof_id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(to_hex(n),12,'0'))::uuid
$$;
create function public.proof_check(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL %', label; end if;
end $$;
create function public.proof_action(actor integer, item integer, operation text, expected text, capacity text default null)
returns void language plpgsql as $$
declare result jsonb;
begin
  if current_user <> 'authenticated' then raise exception 'wrong proof role'; end if;
  perform set_config('request.jwt.claim.sub', public.proof_id(actor)::text, true);
  case operation
    when 'close' then result := public.close_demand_v1(public.proof_id(item));
    when 'reopen' then result := public.reopen_demand_v1(public.proof_id(item));
    else raise exception 'unknown proof operation';
  end case;
  perform public.proof_check(result->>'outcome' = expected and (result->>'actor_capacity') is not distinct from capacity,
    format('%s %s by %s expected %s %s got %s', operation, item, actor, expected, capacity, result));
end $$;
insert into public.profiles values (public.proof_id(5), 'admin');
insert into public.profile_roles values (public.proof_id(6), 'admin');
insert into public.company_memberships
  select public.proof_id(org), public.proof_id(actor), role, state from (values
    (100,1,'owner','active'),(100,2,'manager','active'),(200,3,'owner','active'),
    (100,4,'member','active'),(100,7,'external_manager','active'),(100,8,'admin','active'),
    (100,9,'owner','revoked'),(200,9,'owner','active'),(100,11,'manager','invited')
  ) m(org,actor,role,state);
insert into public.customer_requests
  select public.proof_id(item), public.proof_id(actor), public.proof_id(org), state, outcome, kind, payload::jsonb, null
  from (values
    (20,1,100,'submitted',null,'company_request','{"keep":1}'),
    (21,3,200,'submitted',null,'buyer_request','{}'),
    (22,9,100,'submitted',null,'company_request','{}'),
    (23,9,null,'submitted',null,null,'{}'),
    (24,1,100,'closed','discarded','company_request','{}'),
    (25,1,100,'submitted',null,null,'{"source":"privacy_self_service"}'),
    (26,1,100,'submitted',null,null,'{"privacy_request_type":"account_deletion"}'),
    (27,1,100,'submitted',null,null,'{"help_type":"support"}'),
    (28,1,100,'submitted',null,'agency_offer','{}'),
    (29,1,100,'draft',null,null,'{}'),
    (30,1,100,'submitted',null,'unclassified','{}'),
    (31,1,100,'closed','withdrawn','customer_request','{}'),
    (32,1,100,'closed','completed',null,'{}'),
    (33,1,100,'closed',null,'','{}'),
    (34,1,100,'closed','discarded',null,'{"source":"privacy_self_service","privacy_request_type":"data_export"}'),
    (35,1,100,'closed','discarded',null,'{"help_type":"support"}')
  ) r(item,actor,org,state,outcome,kind,payload);
select public.proof_check(has_function_privilege('authenticated','public.close_demand_v1(uuid)','EXECUTE')
    and has_function_privilege('authenticated','public.reopen_demand_v1(uuid)','EXECUTE')
    and not has_function_privilege('anon','public.close_demand_v1(uuid)','EXECUTE')
    and not has_function_privilege('anon','public.reopen_demand_v1(uuid)','EXECUTE')
    and not has_function_privilege('proof_stranger','public.close_demand_v1(uuid)','EXECUTE')
    and not has_function_privilege('proof_stranger','public.reopen_demand_v1(uuid)','EXECUTE')
    -- R-15 preserved the named service role's existing default grant on these two RPCs.
    and has_function_privilege('service_role','public.close_demand_v1(uuid)','EXECUTE')
    and has_function_privilege('service_role','public.reopen_demand_v1(uuid)','EXECUTE')
    and not exists (
      select 1 from (values ('proof_stranger'), ('anon'), ('authenticated'), ('service_role')) as api(role_name)
      where has_function_privilege(role_name, 'public.guard_discarded_market_request_v1()', 'EXECUTE')
    ), 'R-15 ACLs and private trigger');

set role authenticated;
select public.proof_action(1,20,'close','closed','owner');
select public.proof_action(1,20,'close','already_closed');
select public.proof_action(2,20,'reopen','submitted','colleague');
select public.proof_action(2,20,'reopen','already_open');
select public.proof_action(7,20,'close','closed','colleague');
select public.proof_action(8,20,'reopen','submitted','colleague');
select public.proof_action(3,20,'close','not_found');
select public.proof_action(4,20,'close','not_found');
select public.proof_action(11,20,'close','not_found');
select public.proof_action(9,22,'close','not_found');
select public.proof_action(9,23,'close','closed','owner');
select public.proof_action(2,23,'reopen','not_found');
select public.proof_action(9,23,'reopen','submitted','owner');
select public.proof_action(5,21,'close','closed','admin');
select public.proof_action(6,21,'reopen','submitted','admin');
select public.proof_action(1,24,'reopen','invalid_transition');
select public.proof_action(2,24,'reopen','invalid_transition');
select public.proof_action(5,24,'reopen','invalid_transition');
select public.proof_action(1,91,'close','not_found');
select public.proof_action(1,25,'close','not_found');
select public.proof_action(1,26,'close','not_found');
select public.proof_action(1,27,'close','not_found');
select public.proof_action(1,30,'close','not_found');
select public.proof_action(1,28,'close','closed','owner');
select public.proof_action(1,28,'reopen','submitted','owner');
select public.proof_action(1,29,'close','invalid_transition');
select public.proof_action(1,31,'reopen','submitted','owner');
select public.proof_action(1,32,'reopen','submitted','owner');
select public.proof_action(1,33,'reopen','submitted','owner');

do $$
begin
  perform set_config('request.jwt.claim.sub',public.proof_id(1)::text,true);
  begin
    update public.customer_requests set status = 'submitted' where id = public.proof_id(24);
    raise exception 'terminal status changed';
  exception when check_violation then null; end;
  begin
    update public.customer_requests set closed_outcome = null where id = public.proof_id(24);
    raise exception 'terminal outcome cleared';
  exception when check_violation then null; end;
  update public.customer_requests set status = status where id = public.proof_id(24);
  -- An authorized operator can review genuine old operator rows, including a stored discarded outcome.
  perform set_config('request.jwt.claim.sub',public.proof_id(5)::text,true);
  update public.customer_requests set status = 'in_review'
    where id in (public.proof_id(34),public.proof_id(35));
  -- The same operator cannot turn the market row into an operator or unclassified row to reopen it later.
  begin
    update public.customer_requests set payload='{"source":"privacy_self_service"}' where id=public.proof_id(24);
    raise exception 'terminal market draft changed to privacy';
  exception when check_violation then null; end;
  begin
    update public.customer_requests set payload='{"help_type":"support"}' where id=public.proof_id(24);
    raise exception 'terminal market draft changed to help';
  exception when check_violation then null; end;
  begin
    update public.customer_requests set kind='unclassified' where id=public.proof_id(24);
    raise exception 'terminal market draft moved out of the market';
  exception when check_violation then null; end;
end $$;
reset role;
select public.proof_check((select count(*)=2 from public.customer_requests where id in (public.proof_id(34),public.proof_id(35)) and status='in_review'), 'legacy operator review preserved');
select public.proof_check((select status='closed' and closed_outcome='discarded' from public.customer_requests where id=public.proof_id(24)), 'terminal row preserved');
select public.proof_check((select payload='{"keep":1}'::jsonb from public.customer_requests where id=public.proof_id(20)), 'original market payload retained');
select public.proof_check((select count(*)=4 from public.audit_logs where entity_id=public.proof_id(20)), 'only four successful writes audited');
select public.proof_check(exists(select 1 from public.audit_logs where actor_id=public.proof_id(2) and
    entity_id=public.proof_id(20) and action='reopen_demand' and entity='customer_requests' and
    payload=jsonb_build_object('organization_id',public.proof_id(100),'owner_profile_id',public.proof_id(1),
                                'from_status','closed','to_status','submitted','actor_capacity','colleague')), 'audit contract');
select public.proof_check(not exists(select 1 from public.audit_logs where entity_id in (
  public.proof_id(22),public.proof_id(24),public.proof_id(25),public.proof_id(26),public.proof_id(27),public.proof_id(30))), 'no denied write audited');
select 'PASS authority, roles, terminal outcome, operator separation, ACLs and audit';

-- Two real sessions, on this same verified loopback cluster. Deterministic
-- synchronization uses the actual lock wait, never a fixed timing assumption.
select dblink_connect('actor',format('hostaddr=127.0.0.1 port=%s dbname=%s user=proof_owner application_name=lm_demand_actor',inet_server_port(),current_database()));
select dblink_exec('actor','set role authenticated');
select dblink_exec('actor',format('set request.jwt.claim.sub=%L',public.proof_id(2)::text));
create procedure public.proof_race(operation text, removal text) language plpgsql as $$
declare
  before_state text := case operation when 'close' then 'submitted' else 'closed' end;
  target uuid := public.proof_id(20);
  witness uuid := public.proof_id(2);
  organization uuid := public.proof_id(100);
  reads integer;
  answer text;
  deadline timestamptz;
  peer integer;
begin
  update public.customer_requests set status=before_state where id=target;
  insert into public.company_memberships values (organization,witness,'manager','active')
    on conflict (organization_id,profile_id) do update set role='manager',status='active';
  commit;
  select count(*) into reads from public.audit_logs where entity_id=target;
  if removal='revoke' then update public.company_memberships set status='revoked' where profile_id=witness and organization_id=organization;
  elsif removal='demote' then update public.company_memberships set role='member' where profile_id=witness and organization_id=organization;
  elsif removal='delete' then delete from public.company_memberships where profile_id=witness and organization_id=organization;
  else raise exception 'unexpected removal'; end if;
  select pid into peer from dblink('actor','select pg_backend_pid()') as t(pid integer);
  perform public.proof_check(dblink_send_query('actor',format('select public.%I(%L)->>''outcome''',operation||'_demand_v1',target))=1,'async operation sent');
  deadline := clock_timestamp() + interval '8 seconds';
  while not pg_backend_pid() = any(pg_blocking_pids(peer)) loop
    if clock_timestamp()>deadline then raise exception 'authority row wait not observed'; end if;
    perform pg_sleep(0.01);
  end loop;
  commit;
  select result into answer from dblink_get_result('actor') as t(result text);
  perform * from dblink_get_result('actor') as t(result text);
  perform public.proof_check(answer='not_found',operation||' denied after '||removal);
  perform public.proof_check((select status=before_state from public.customer_requests where id=target),'state preserved on denial');
  perform public.proof_check((select count(*)=reads from public.audit_logs where entity_id=target),'no concurrent denial audited');
end $$;
call public.proof_race('close','revoke');
call public.proof_race('reopen','revoke');
call public.proof_race('close','demote');
call public.proof_race('reopen','delete');
-- With the action first, its standing cannot be removed until it finishes.
insert into public.company_memberships values(public.proof_id(100),public.proof_id(2),'manager','active');
update public.customer_requests set status='submitted' where id=public.proof_id(20);
select dblink_exec('actor','begin');
select public.proof_check(result='closed','actor first') from dblink('actor',format('select public.close_demand_v1(%L)->>''outcome''',public.proof_id(20))) as t(result text);
do $$
begin
  perform set_config('lock_timeout','300ms',true);
  begin
    delete from public.company_memberships where profile_id=public.proof_id(2) and organization_id=public.proof_id(100);
    raise exception 'active membership not held through action';
  exception when lock_not_available then null; end;
end $$;
select dblink_exec('actor','commit');
delete from public.company_memberships where profile_id=public.proof_id(2) and organization_id=public.proof_id(100);
select public.proof_check((select status='closed' from public.customer_requests where id=public.proof_id(20)), 'committed action');
select dblink_disconnect('actor');
select 'PASS concurrent revoke, demote and delete, both transition directions and lock order';
