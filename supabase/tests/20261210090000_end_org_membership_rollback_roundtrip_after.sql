-- Rollback round trip, part 3 of 3: the REAL migration re-applied over the rollback.
do $$
begin
  if position('org_governance:' in pg_get_functiondef('public.end_org_membership_v1(uuid,text)'::regprocedure)) = 0 then
    raise exception 'FAIL RB2: the re-applied migration did not install the forward revision';
  end if;
  if to_regprocedure('public.membership_close_removed_access_v1(uuid,uuid,uuid,text,boolean)') is null then
    raise exception 'FAIL RB2: the re-applied migration did not create the internal step';
  end if;
  if position('company_creator_governance_ended_v1' in pg_get_functiondef('public.can_access_match(uuid)'::regprocedure)) = 0
     or (select count(*) from pg_policies
          where schemaname = 'public'
            and policyname in ('lmc_accounts_select', 'lmc_transactions_select', 'lmc_lots_select', 'lmc_lot_consumptions_select')
            and position('company_creator_governance_ended_v1' in qual) > 0) <> 4 then
    raise exception 'FAIL RB2: the re-applied migration did not narrow the creator surfaces';
  end if;
  raise notice 'PASS RB2 forward migration re-applies cleanly over the rollback';
end $$;

-- The stack ends exactly as before this step.
rollback;
