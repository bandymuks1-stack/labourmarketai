-- Rollback round trip, part 2 of 3: after the REAL rollback, before the REAL migration.
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.end_org_membership_v1(uuid,text)', 'public.grant_org_manager(uuid,uuid,text)',
    'public.membership_accept_v1(uuid)', 'public.membership_revoke_v1(uuid)',
    'public.membership_leave_v1(uuid)', 'public.membership_change_role_v1(uuid,text)',
    'public.company_memberships_protect_last_owner()', 'public.erase_user_account_v3(uuid,text,uuid)']
  loop
    if position('org_governance:' in pg_get_functiondef(f::regprocedure)) > 0 then
      raise exception 'FAIL RB1: % still takes the governance lock after the rollback', f;
    end if;
  end loop;
  -- Grants as before: authenticated only for the commands, service_role only for erasure.
  if has_function_privilege('anon', 'public.end_org_membership_v1(uuid,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.end_org_membership_v1(uuid,text)', 'execute')
     or has_function_privilege('authenticated', 'public.erase_user_account_v3(uuid,text,uuid)', 'execute') then
    raise exception 'FAIL RB1: grants changed by the rollback';
  end if;
  -- No row written: memberships the forward version revoked stay revoked.
  if (select row(memberships, revoked, engagements, ended) from rb_before) is distinct from
     (select row((select count(*) from public.company_memberships),
                 (select count(*) from public.company_memberships where status = 'revoked'),
                 (select count(*) from public.engagement_contexts),
                 (select count(*) from public.engagement_contexts where status = 'ended'))) then
    raise exception 'FAIL RB1: the rollback changed rows';
  end if;
  raise notice 'PASS RB1 rollback restored the eight previous revisions, grants and rows unchanged';
end $$;
