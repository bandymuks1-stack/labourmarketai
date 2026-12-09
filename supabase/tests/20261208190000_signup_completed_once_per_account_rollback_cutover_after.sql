-- =====================================================================
-- D7, part 3 of 3 (see …_rollback_cutover_before.sql): the re-applied
-- migration committed; it keeps the FIRST apply's cutover_at.
-- =====================================================================

commit;

do $$
declare v_rows int; v_at timestamptz;
begin
  select count(*), min(cutover_at) into v_rows, v_at from public.signup_completed_cutover;
  if v_rows <> 1 then raise exception 'FAIL D7: % cutover rows after the re-apply (want 1)', v_rows; end if;
  if v_at is distinct from (select cutover_at from pg_temp.d7_cutover) then
    raise exception 'FAIL D7: the re-apply moved the cutover from % to %', (select cutover_at from pg_temp.d7_cutover), v_at;
  end if;
  if to_regprocedure('public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb)') is null then
    raise exception 'FAIL D7: the re-apply did not restore the recorder';
  end if;
  raise notice 'PASS D7b the re-apply keeps the first apply''s cutover';
end $$;

drop table pg_temp.d7_cutover;
