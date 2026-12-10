-- Rollback round trip for 20261210090000_end_org_membership_closes_governance_membership_v1,
-- part 1 of 3. The CI step pipes: this file, the REAL rollback, part 2, the REAL migration,
-- part 3 -- one transaction, rolled back at the end, on the throwaway local stack only.
-- The rollback's guard proves the stack held the forward revision; the migration's guard
-- proves the rollback restored exactly the production revisions (md5 of each definition).
-- Never point this at production.
begin;

-- Row state before the rollback: the rollback must write no row.
create temp table rb_before on commit drop as
select (select count(*) from public.company_memberships)                         as memberships,
       (select count(*) from public.company_memberships where status = 'revoked') as revoked,
       (select count(*) from public.engagement_contexts)                         as engagements,
       (select count(*) from public.engagement_contexts where status = 'ended')  as ended,
       (select count(*) from public.conversation_participants where revoked_at is not null) as conv_revoked;

do $$
begin
  if position('org_governance:' in pg_get_functiondef('public.end_org_membership_v1(uuid,text)'::regprocedure)) = 0
     or position('org_governance:' in pg_get_functiondef('public.end_roster_link_v1(text,uuid,uuid,text)'::regprocedure)) = 0 then
    raise exception 'FAIL RB0: the stack does not hold the 20261210090000 revision';
  end if;
  raise notice 'PASS RB0 forward revision present before the rollback';
end $$;
