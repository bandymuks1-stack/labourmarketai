-- =====================================================================
-- D7, part 2 of 3 (see …_rollback_cutover_before.sql): after the REAL
-- rollback committed, the cutover table and its one row are still there,
-- with the same cutover_at, and every recorder row is listed. Then BEGIN:
-- part 3 commits the re-applied migration (it requires one transaction).
-- =====================================================================

do $$
declare v_rows int; v_at timestamptz; v_ids uuid[];
begin
  if to_regclass('public.signup_completed_cutover') is null then
    raise exception 'FAIL D7: the rollback dropped the cutover table';
  end if;
  select count(*), min(cutover_at) into v_rows, v_at from public.signup_completed_cutover;
  if v_rows <> 1 then raise exception 'FAIL D7: % cutover rows after the rollback (want 1)', v_rows; end if;
  if v_at is distinct from (select cutover_at from pg_temp.d7_cutover) then
    raise exception 'FAIL D7: the rollback moved the cutover from % to %', (select cutover_at from pg_temp.d7_cutover), v_at;
  end if;
  select recorder_row_ids into v_ids from public.signup_completed_cutover;
  if not (v_ids @> (select recorder_ids from pg_temp.d7_cutover)) then
    raise exception 'FAIL D7: a recorder row is missing from the kept list';
  end if;
  if to_regprocedure('public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb)') is not null then
    raise exception 'FAIL D7: the rollback left the recorder';
  end if;
  raise notice 'PASS D7a the rollback keeps the cutover table and its row (cutover_at unchanged, % listed id(s))', cardinality(v_ids);
end $$;

begin;
