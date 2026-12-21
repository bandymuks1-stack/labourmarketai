-- Part 3 of 3: the migration has run again.
create temp table pc_new on commit drop as select * from pg_temp.pc_snapshot();
do $$
declare n bigint; new_ms numeric; old_ms numeric;
begin
  select count(*) into n from pc_old o full join pc_new w using (person, wid) where o.answers is distinct from w.answers;
  if n > 0 then raise exception 'FAIL PC3: % answers changed', n; end if;
  select count(*) into n from pc_old o full join pc_forward w using (person, wid) where o.answers is distinct from w.answers;
  if n > 0 then raise exception 'FAIL PC4: % answers differ from the first application', n; end if;
  if exists (select 1 from pc_meta m left join pg_proc p on p.oid = to_regprocedure(m.sig)
              where (p.proowner, p.proacl::text, p.provolatile, p.prosecdef, p.proconfig)
                    is distinct from (m.proowner, m.acl, m.provolatile, m.prosecdef, m.proconfig)) then
    raise exception 'FAIL PC5: owner, grants or settings changed';
  end if;

  -- Only the plan is kept, never the answer: rights that change are seen at once, in the same session.
  perform pg_temp.pc_as('acce0000-0000-4000-8000-000000000003');
  if not public.can_view_worker('acce0001-0000-4000-8000-000000000001') then
    raise exception 'FAIL PC6: the manager should see a discoverable worker';
  end if;
  set local session_replication_role = replica;
  update public.company_memberships set status = 'revoked' where profile_id = 'acce0000-0000-4000-8000-000000000003';
  if public.is_employer() or public.can_view_worker('acce0001-0000-4000-8000-000000000001') then
    raise exception 'FAIL PC7: a revoked membership is still honoured';
  end if;
  update public.company_memberships set status = 'active' where profile_id = 'acce0000-0000-4000-8000-000000000003';
  insert into public.privacy_consent_events
    (user_id, purpose, action, consent_text_version, consent_text_hash, locale, source, created_at)
  select 'acce0002-0000-4000-8000-000000000001', purpose, 'withdrawn', current_version, 'x', 'en', 'test', now() + interval '1 second'
    from public.privacy_consent_purposes where purpose = 'profile_discoverability';
  if public.can_view_worker('acce0001-0000-4000-8000-000000000001') then
    raise exception 'FAIL PC8: a withdrawn consent is still honoured';
  end if;
  perform pg_temp.pc_as('acce0000-0000-4000-8000-000000000001');
  update public.profiles set active_role = 'company' where id = 'acce0000-0000-4000-8000-000000000001';
  if public.is_admin() then raise exception 'FAIL PC9: a removed administrator is still honoured'; end if;
  set local session_replication_role = origin;

  select m.old_ms into old_ms from pc_ms m;
  new_ms := pg_temp.pc_time();
  raise notice 'PASS PC3..PC9 same answers, owner, grants; changes seen at once';
  raise notice 'TIME can_view_worker x 400: before % ms, after % ms', old_ms, new_ms;
  if new_ms >= old_ms then raise exception 'FAIL PC10: not faster (% ms, was % ms)', new_ms, old_ms; end if;
end $$;
rollback;
