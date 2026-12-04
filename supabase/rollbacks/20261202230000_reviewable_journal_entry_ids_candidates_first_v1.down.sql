-- Rollback for 20261202230000_reviewable_journal_entry_ids_candidates_first_v1:
-- production's body as read on 2026-12-02 (md5(prosrc) =
-- ea24c8520a7592f78a9669125600137a), byte for byte, with the same grants.

begin;

CREATE OR REPLACE FUNCTION public.reviewable_journal_entry_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid := auth.uid();
begin
  if uid is null then return; end if;
  return query
    select je.id
    from public.journal_entries je
    join public.engagement_contexts ec on ec.id = je.engagement_context_id
    left join public.workers w on w.id = je.worker_id
    where ec.organization_id is not null
      and ec.status in ('active', 'paused')
      and je.superseded_by is null
      and je.deleted_at is null
      and coalesce(ec.journal_review_enabled, false) is true
      and coalesce(w.profile_id <> uid, true)
      and (public.journal_entry_review_authority_v1(je.id, uid) ->> 'basis') = 'employer'
      and not exists (select 1 from public.journal_entry_confirmations c
                       where c.entry_id = je.id
                         and c.confirmer_id is distinct from w.profile_id
                         and coalesce(c.confirmation_scope #>> '{authority,basis}', 'employer') <> 'counterparty');
end $function$;

revoke all on function public.reviewable_journal_entry_ids() from public, anon;
grant execute on function public.reviewable_journal_entry_ids() to authenticated;

commit;
