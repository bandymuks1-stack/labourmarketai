-- READ-ONLY orphan and integrity check after docs/qa/invited-worker-purge.sql (or the
-- invitation clean-up, or the one-off legacy-act1 purge). Counts only. The current invited
-- cycle address and the retired plus address are counted; every value must be 0 EXCEPT the
-- last two columns, which are information only: the retired cycle `qa.invited@` (mbx1/mbx2)
-- holds immutable audit rows and is left as it is (owner decision 2026-12-08).
select
  (select count(*) from auth.users where lower(email) in ('qa.invited2@labourmarket.ai', 'qa.invited+act1@labourmarket.ai'))                   as synthetic_account,
  (select count(*) from public.invitations where external_reference in ('QA-SYNTHETIC-invited-mbx3', 'QA-SYNTHETIC-invited-act1'))         as synthetic_invitation,
  (select count(*) from public.pilot_events e where e.profile_id is not null
      and not exists (select 1 from public.profiles p where p.id = e.profile_id))             as pilot_events_without_profile,
  (select count(*) from public.engagement_contexts c
      where not exists (select 1 from public.profiles p where p.id = c.profile_id))           as engagement_contexts_without_profile,
  (select count(*) from public.profiles p where not exists (select 1 from auth.users u where u.id = p.id)) as profiles_without_account,
  (select count(*) from public.workers w where not exists (select 1 from public.profiles p where p.id = w.profile_id)) as workers_without_profile,
  (select count(*) from public.journal_entries j where not exists (select 1 from public.workers w where w.id = j.worker_id)) as journal_without_worker,
  (select count(*) from public.invitation_acceptances a where not exists (select 1 from public.invitations i where i.id = a.invitation_id)) as acceptances_without_invitation,
  (select count(*) from public.invitations i where i.accepted_by_profile_id is not null
      and not exists (select 1 from public.profiles p where p.id = i.accepted_by_profile_id))             as invitations_accepted_by_missing_profile,
  (select count(*) from auth.users where lower(email) = 'qa.invited@labourmarket.ai')                          as info_retired_cycle_account,
  (select count(*) from public.invitations where external_reference in ('QA-SYNTHETIC-invited-mbx1', 'QA-SYNTHETIC-invited-mbx2')) as info_retired_cycle_invitation;
