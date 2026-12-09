-- Rollback round trip, part 2 of 3: after the REAL rollback, before the REAL migration.
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.end_org_membership_v1(uuid,text)', 'public.grant_org_manager(uuid,uuid,text)',
    'public.membership_accept_v1(uuid)', 'public.membership_revoke_v1(uuid)',
    'public.membership_leave_v1(uuid)', 'public.membership_change_role_v1(uuid,text)',
    'public.company_memberships_protect_last_owner()', 'public.erase_user_account_v3(uuid,text,uuid)',
    'public.disband_team_v1(uuid)']
  loop
    if position('org_governance:' in pg_get_functiondef(f::regprocedure)) > 0 then
      raise exception 'FAIL RB1: % still takes the governance lock after the rollback', f;
    end if;
  end loop;
  -- The restored doors no longer close removed access; the internal step is gone.
  foreach f in array array[
    'public.end_org_membership_v1(uuid,text)', 'public.membership_revoke_v1(uuid)',
    'public.membership_leave_v1(uuid)', 'public.disband_team_v1(uuid)',
    'public.end_roster_link_v1(text,uuid,uuid,text)']
  loop
    if position('membership_close_removed_access_v1' in pg_get_functiondef(f::regprocedure)) > 0 then
      raise exception 'FAIL RB1: % still closes removed access after the rollback', f;
    end if;
  end loop;
  if to_regprocedure('public.membership_close_removed_access_v1(uuid,uuid,uuid,text,boolean)') is not null then
    raise exception 'FAIL RB1: membership_close_removed_access_v1 survived the rollback';
  end if;
  if position('relationship_slug = ''owner''' in pg_get_functiondef('public.creator_governance_ended_v1(uuid)'::regprocedure)) > 0 then
    raise exception 'FAIL RB1: creator_governance_ended_v1 still reads the owner engagement';
  end if;
  if has_function_privilege('anon', 'public.disband_team_v1(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.disband_team_v1(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.end_roster_link_v1(text,uuid,uuid,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.creator_governance_ended_v1(uuid)', 'execute') then
    raise exception 'FAIL RB1: grants of the restored functions changed';
  end if;
  -- Grants as before: authenticated only for the commands, service_role only for erasure.
  if has_function_privilege('anon', 'public.end_org_membership_v1(uuid,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.end_org_membership_v1(uuid,text)', 'execute')
     or has_function_privilege('authenticated', 'public.erase_user_account_v3(uuid,text,uuid)', 'execute') then
    raise exception 'FAIL RB1: grants changed by the rollback';
  end if;
  -- No row written: memberships the forward version revoked stay revoked.
  if (select row(memberships, revoked, engagements, ended, conv_revoked) from rb_before) is distinct from
     (select row((select count(*) from public.company_memberships),
                 (select count(*) from public.company_memberships where status = 'revoked'),
                 (select count(*) from public.engagement_contexts),
                 (select count(*) from public.engagement_contexts where status = 'ended'),
                 (select count(*) from public.conversation_participants where revoked_at is not null))) then
    raise exception 'FAIL RB1: the rollback changed rows';
  end if;
  raise notice 'PASS RB1 rollback restored the eleven previous revisions, dropped the internal step, grants and rows unchanged';
end $$;
