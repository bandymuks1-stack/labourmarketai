-- =====================================================================
-- Dedupe case for 20261204150000_signup_completed_once_per_account, part 3
-- of 3 (see …_dedupe_before.sql). Asserts what the migration did to the
-- duplicates, then ROLLS BACK the whole transaction.
-- =====================================================================

-- ── D1. The earliest server row per account keeps its label; the later
--        duplicates are relabelled, nothing is removed, other rows untouched.
do $$
declare v_keep int; v_dup int; v_all int; v_legacy int; v_b2 int; v_first timestamptz; v_kept timestamptz;
begin
  select count(*) filter (where session_id = 'server:signup'),
         count(*) filter (where session_id = 'server:signup:dup'),
         count(*),
         count(*) filter (where session_id = 'legacy-tab')
    into v_keep, v_dup, v_all, v_legacy
    from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b1' and event_name = 'signup_completed';
  if v_keep <> 1 or v_dup <> 2 then raise exception 'FAIL D1: kept % / relabelled % (want 1 / 2)', v_keep, v_dup; end if;
  if v_all <> 4 then raise exception 'FAIL D1: % rows, a row was removed', v_all; end if;
  if v_legacy <> 1 then raise exception 'FAIL D1: the legacy browser row was changed'; end if;
  select min(created_at) into v_first from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b1' and session_id in ('server:signup', 'server:signup:dup');
  select created_at into v_kept from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b1' and session_id = 'server:signup';
  if v_kept <> v_first then raise exception 'FAIL D1: the kept row is not the earliest'; end if;
  select count(*) into v_b2 from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b2' and session_id = 'server:signup';
  if v_b2 <> 1 then raise exception 'FAIL D1: a single row was relabelled'; end if;
  raise notice 'PASS D1 dedupe keeps the earliest row, relabels the rest, removes nothing';
end $$;

-- ── D2. The unique index and the trigger were built over the deduped rows.
do $$
begin
  if not exists (select 1 from pg_indexes where schemaname = 'public'
                   and indexname = 'uq_pilot_events_signup_completed_once') then
    raise exception 'FAIL D2: unique index missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_pilot_events_signup_completed'
                   and tgrelid = 'public.pilot_events'::regclass) then
    raise exception 'FAIL D2: trigger missing';
  end if;
  raise notice 'PASS D2 index and trigger built after the dedupe';
end $$;

rollback;
