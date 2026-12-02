-- =====================================================================
-- 20261202230000_reviewable_journal_entry_ids_candidates_first_v1
-- PERFORMANCE ONLY. Same caller, same conditions, same id set.
--
-- reviewable_journal_entry_ids() is the employer's review queue. The planner
-- ran its most expensive condition, journal_entry_review_authority_v1(je.id,
-- uid), on EVERY live journal entry of the platform before the cheap
-- conditions that limit it to entries in review-enabled organization
-- contexts. Measured on production 2026-12-02, as an organization manager:
-- 673 authority calls, 12,762 buffer hits, 273 ms, for 77 ids. The cost grows
-- with every journal entry anyone writes.
--
-- The body below evaluates the SAME conditions in two steps: every cheap
-- condition first, in a MATERIALIZED CTE (an optimization fence), and then
-- the authority function on the survivors only. Same measurement: 84
-- authority calls, 4,377 buffer hits, 82 ms, the same 77 ids. Nothing else
-- changes: the language, volatility, SECURITY DEFINER, search_path, the
-- signature, the result type and the grants are as before.
--
-- Proof (read-only, production 2026-12-02): old id set vs new id set, per
-- actor: 10 named actors (worker x2, manager, organization admin, company
-- owner, agency owner, platform admin, linked person, stranger, anonymous)
-- plus every profile with an active company membership (67 actors, 154 ids
-- in total): symmetric difference 0 for every actor.
--
-- PRECONDITION: the function body must be production's (md5
-- ea24c8520a7592f78a9669125600137a) or the repository's replay of
-- 20261118164500 (md5 478bbc01bb2f78ecc3bd2b92032c84d7); anything else stops
-- the migration.
--
-- RED CLASS (SECURITY DEFINER body, re-asserted grants): human gate before
-- apply. Apply only via Supabase MCP apply_migration, after approval.
-- @human-gate-approved
-- ROLLBACK: supabase/rollbacks/20261202230000_reviewable_journal_entry_ids_candidates_first_v1.down.sql
--   restores production's body byte for byte, with the same grants.
-- =====================================================================

begin;

do $guard$
declare v_md5 text;
begin
  select md5(p.prosrc) into v_md5
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'reviewable_journal_entry_ids'
     and pg_get_function_identity_arguments(p.oid) = '';
  if v_md5 is null or v_md5 not in ('ea24c8520a7592f78a9669125600137a', '478bbc01bb2f78ecc3bd2b92032c84d7') then
    raise exception '20261202230000: reviewable_journal_entry_ids() is not the expected body (md5 %); refusing to replace it', v_md5;
  end if;
end
$guard$;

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
    -- Every cheap condition first; the authority function runs on what is left.
    with cand as materialized (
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
         -- Only EMPLOYER-path decisions close the employer's pending item: a
         -- CLIENT decision (basis 'counterparty') neither substitutes for nor
         -- suppresses employer review (decision 0018).
         and not exists (select 1 from public.journal_entry_confirmations c
                          where c.entry_id = je.id
                            and c.confirmer_id is distinct from w.profile_id
                            and coalesce(c.confirmation_scope #>> '{authority,basis}', 'employer') <> 'counterparty')
    )
    select cand.id
      from cand
     where (public.journal_entry_review_authority_v1(cand.id, uid) ->> 'basis') = 'employer';
end $function$;

revoke all on function public.reviewable_journal_entry_ids() from public, anon;
grant execute on function public.reviewable_journal_entry_ids() to authenticated;

commit;
