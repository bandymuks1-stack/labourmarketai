-- =====================================================================
-- D7, part 1 of 3, for 20261208190000_signup_completed_once_per_account:
-- THE ROLLBACK KEEPS THE CUTOVER ROW (Codex P2, 2026-12-05). Run as
--   cat …_rollback_cutover_before.sql \
--       supabase/rollbacks/20261208190000_signup_completed_once_per_account.down.sql \
--       …_rollback_cutover_between.sql \
--       supabase/migrations/20261208190000_signup_completed_once_per_account.sql \
--       …_rollback_cutover_after.sql | psql
-- in ONE session on a THROWAWAY local database only (the CI stack of
-- .github/workflows/signup-isolated.yml). It runs the REAL rollback file
-- (committed) and the REAL migration again (committed): the stack ends with
-- the migration applied, as before. Never point this at production.
--
-- Part 1 remembers the applied cutover and the recorder's rows.
-- =====================================================================

\set ON_ERROR_STOP 1

drop table if exists pg_temp.d7_cutover;
create temp table d7_cutover as
  select c.cutover_at,
         array(select e.id from public.pilot_events e
                where e.event_name = 'signup_completed' and e.session_id = 'server:signup'
                order by e.id) as recorder_ids
    from public.signup_completed_cutover c;
do $$
begin
  if (select count(*) from pg_temp.d7_cutover) <> 1 then
    raise exception 'FAIL D7 setup: the applied migration has no single cutover row';
  end if;
  raise notice 'D7: % recorder row(s) before the rollback (0 = the empty-list case)',
    (select cardinality(recorder_ids) from pg_temp.d7_cutover);
end $$;
