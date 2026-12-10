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
    'public.disband_team_v1(uuid)', 'public.end_roster_link_v1(text,uuid,uuid,text)']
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
  -- The other creator surfaces are the previous revisions byte for byte (the md5s the forward
  -- guard requires), with their grants, and the LMC read policies have their previous USING.
  if md5(pg_get_functiondef('public.save_company_location_v1(text,text,text,text,text,double precision,double precision)'::regprocedure)) <> 'e822e8b90d9613f6359de60d2fd18226'
     or md5(pg_get_functiondef('public.remove_company_location_v1(uuid)'::regprocedure)) <> '22193a55c8b574adb8a70168de315f99'
     or md5(pg_get_functiondef('public.can_access_match(uuid)'::regprocedure)) <> 'f9839edc5414579e9cecfb3d1b52df21' then
    raise exception 'FAIL RB1: a creator surface is not its previous revision after the rollback';
  end if;
  if has_function_privilege('anon', 'public.save_company_location_v1(text,text,text,text,text,double precision,double precision)', 'execute')
     or has_function_privilege('anon', 'public.remove_company_location_v1(uuid)', 'execute')
     or has_function_privilege('anon', 'public.can_access_match(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.save_company_location_v1(text,text,text,text,text,double precision,double precision)', 'execute')
     or not has_function_privilege('authenticated', 'public.remove_company_location_v1(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.can_access_match(uuid)', 'execute') then
    raise exception 'FAIL RB1: grants of the restored creator surfaces changed';
  end if;
  if (select count(*) from pg_policies p
       where p.schemaname = 'public'
         and p.cmd = 'SELECT' and p.permissive = 'PERMISSIVE'
         and p.roles = '{authenticated}'::name[] and p.with_check is null
         and (p.tablename, p.policyname, md5(p.qual)) in (
               ('lmc_accounts',         'lmc_accounts_select',         '38fa96fca70e92b3d1b749afbec007b2'),
               ('lmc_transactions',     'lmc_transactions_select',     'fec847acc50dae03f55a3077460fb49c'),
               ('lmc_lots',             'lmc_lots_select',             'f472dd87056e1471bb3d89bd44a6c101'),
               ('lmc_lot_consumptions', 'lmc_lot_consumptions_select', '6f6dec75d3ed3ed3bd719695c9a89f96'))) <> 4
     or (select count(*) from pg_policies p
          where p.schemaname = 'public'
            and p.tablename in ('lmc_accounts', 'lmc_transactions', 'lmc_lots', 'lmc_lot_consumptions')) <> 4 then
    raise exception 'FAIL RB1: the LMC read policies are not their previous revision after the rollback';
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
  raise notice 'PASS RB1 rollback restored the fourteen previous revisions and four policies, dropped the internal step, grants and rows unchanged';
end $$;
