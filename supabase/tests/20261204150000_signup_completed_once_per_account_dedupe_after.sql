-- =====================================================================
-- Dedupe case for 20261204150000_signup_completed_once_per_account, part 3
-- of 3 (see …_dedupe_before.sql). Asserts what the migration did to the
-- pre-cutover 'server:signup' rows, then ROLLS BACK the whole transaction.
-- =====================================================================

-- ── D1. FIRST APPLY (Codex P1): every pre-cutover row labelled
--        'server:signup' was a client's claim and is relabelled
--        'server:signup:untrusted', in every environment; nothing is removed
--        and the legacy browser row is untouched.
do $$
declare v_canon int; v_untrusted int; v_all int; v_legacy int; v_b2 int;
begin
  select count(*) filter (where session_id = 'server:signup'),
         count(*) filter (where session_id = 'server:signup:untrusted'),
         count(*),
         count(*) filter (where session_id = 'legacy-tab')
    into v_canon, v_untrusted, v_all, v_legacy
    from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b1' and event_name = 'signup_completed';
  if v_canon <> 0 or v_untrusted <> 4 then
    raise exception 'FAIL D1: canonical % / untrusted % (want 0 / 4)', v_canon, v_untrusted;
  end if;
  if v_all <> 5 then raise exception 'FAIL D1: % rows, a row was removed', v_all; end if;
  if v_legacy <> 1 then raise exception 'FAIL D1: the legacy browser row was changed'; end if;
  select count(*) into v_b2 from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b2' and session_id = 'server:signup:untrusted';
  if v_b2 <> 1 then raise exception 'FAIL D1: the single pre-cutover row of b2 kept its label'; end if;
  if exists (select 1 from public.pilot_events where event_name = 'signup_completed' and session_id = 'server:signup'
               and profile_id in ('5c0e0000-0000-4000-8000-0000000000b1', '5c0e0000-0000-4000-8000-0000000000b2')) then
    raise exception 'FAIL D1: a pre-cutover canonical label survived';
  end if;
  raise notice 'PASS D1 first apply: every pre-cutover server:signup label relabelled untrusted, nothing removed';
end $$;

-- ── D2. The unique index and the trigger were built over the relabelled rows.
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
  raise notice 'PASS D2 index and trigger built after the relabel';
end $$;

-- THE READING (the migration's header and ops_product_metrics_v1).
create or replace function pg_temp.d_counted(p_uid uuid) returns table (n int, first_at timestamptz)
language sql as $$
  select count(*)::int, min(f.first_at) from (
    select sc.profile_id,
           coalesce(min(sc.created_at) filter (where sc.session_id = 'server:signup'),
                    min(op.onboarded_at) filter (where sc.session_id not like 'server:signup%'
                      and op.onboarded_at < (select co.cutover_at from public.signup_completed_cutover co))) as first_at
      from public.pilot_events sc
      join public.profiles op on op.id = sc.profile_id and op.onboarded_at is not null
     where sc.event_name = 'signup_completed' and sc.profile_id = p_uid
       and public.pilot_event_environment_v1(sc.metadata) = 'production'
       and not exists (select 1 from auth.users su where su.id = sc.profile_id
                         and public.is_synthetic_qa_account_v1(su.email, su.raw_app_meta_data))
     group by sc.profile_id) f
   where f.first_at is not null $$;

-- ── D3. The readers: b1 (four untrusted rows, a legacy arrival) and b2 never
--        finished onboarding, so neither counts at all (Codex P1: a client's
--        'server:signup' claim on a never-onboarded account is not a
--        completed registration).
do $$
declare v_b1 int; v_b2 int;
begin
  select n into v_b1 from pg_temp.d_counted('5c0e0000-0000-4000-8000-0000000000b1');
  select n into v_b2 from pg_temp.d_counted('5c0e0000-0000-4000-8000-0000000000b2');
  if v_b1 <> 0 or v_b2 <> 0 then
    raise exception 'FAIL D3: never-onboarded accounts count % / % (want 0 / 0)', v_b1, v_b2;
  end if;
  raise notice 'PASS D3 never-onboarded accounts with pre-cutover labels do not count';
end $$;

-- ── D4. The same account once it HAS finished onboarding: the recorder can
--        write the real completion (the untrusted rows never block it); the
--        account counts once, at that row; the legacy arrival (9 days ago)
--        and the untrusted rows are ignored.
do $$
declare v_res text; v_n int; v_first timestamptz; v_done timestamptz;
begin
  -- (at or after the cutover: the recorder skips an earlier onboarding)
  update public.profiles
     set onboarded_at = greatest(now() - interval '3 minutes',
                                 (select c.cutover_at from public.signup_completed_cutover c))
   where id = '5c0e0000-0000-4000-8000-0000000000b1';
  perform set_config('request.jwt.claims',
    json_build_object('sub', '5c0e0000-0000-4000-8000-0000000000b1', 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_res := public.record_signup_completed_v1('granted', '/onboarding', 'en', 'test@local', '{}'::jsonb, null);
  reset role;
  if v_res <> 'recorded' then raise exception 'FAIL D4: the recorder answered % after the relabel', v_res; end if;
  select onboarded_at into v_done from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000b1';
  select n, first_at into v_n, v_first from pg_temp.d_counted('5c0e0000-0000-4000-8000-0000000000b1');
  if v_n <> 1 or v_first <> v_done then
    raise exception 'FAIL D4: counted % at % (want 1 at the completion %)', v_n, v_first, v_done;
  end if;
  if (select count(*) from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000b1'
        and event_name = 'signup_completed' and session_id = 'server:signup') <> 1 then
    raise exception 'FAIL D4: not exactly one canonical row';
  end if;
  raise notice 'PASS D4 onboarded account: the recorder writes the real completion, counted once at it';
end $$;

-- ── D5. RE-APPLY AFTER THE ROLLBACK (Codex P2): the recorder's genuine row
--        (its id kept by the rollback in the cutover row) keeps
--        'server:signup'; the client's claims written while the migration was
--        rolled back (no mark; a forged mark at a wrong date; a forged mark at
--        EXACTLY the completion's date) are all relabelled untrusted. The
--        account counts once, at its completion.
do $$
declare v_canon int; v_untrusted int; v_n int; v_first timestamptz; v_done timestamptz; v_mark jsonb; v_kept boolean;
begin
  select count(*) filter (where session_id = 'server:signup'),
         count(*) filter (where session_id = 'server:signup:untrusted')
    into v_canon, v_untrusted
    from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b3' and event_name = 'signup_completed';
  if v_canon <> 1 or v_untrusted <> 3 then
    raise exception 'FAIL D5: canonical % / untrusted % (want 1 / 3)', v_canon, v_untrusted;
  end if;
  select e.id = any (c.recorder_row_ids) into v_kept
    from public.pilot_events e cross join public.signup_completed_cutover c
   where e.profile_id = '5c0e0000-0000-4000-8000-0000000000b3' and e.event_name = 'signup_completed'
     and e.session_id = 'server:signup';
  if v_kept is not true then raise exception 'FAIL D5: the kept row is not the one the rollback listed'; end if;
  if exists (select 1 from public.pilot_events
              where profile_id = '5c0e0000-0000-4000-8000-0000000000b3' and event_name = 'signup_completed'
                and session_id = 'server:signup:untrusted'
                and metadata -> 'recorder' = '"v1"'::jsonb
                and created_at = (select onboarded_at from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000b3')) is not true then
    raise exception 'FAIL D5: the forged mark at the completion''s exact date was not relabelled';
  end if;
  select onboarded_at into v_done from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000b3';
  select metadata -> 'recorder' into v_mark from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b3' and event_name = 'signup_completed'
     and session_id = 'server:signup';
  if v_mark is distinct from '"v1"'::jsonb then raise exception 'FAIL D5: the kept row is not the recorder''s (%)', v_mark; end if;
  select n, first_at into v_n, v_first from pg_temp.d_counted('5c0e0000-0000-4000-8000-0000000000b3');
  if v_n <> 1 or v_first <> v_done then
    raise exception 'FAIL D5: counted % at % (want 1 at the completion %)', v_n, v_first, v_done;
  end if;
  raise notice 'PASS D5 re-apply after the rollback keeps the recorder''s row (by id); every claim, a perfectly forged one included, is relabelled';
end $$;

-- ── D6. THE CUTOVER (Codex P2): recorded once, kept by the rollback
--        (always: it is never deleted, D7 runs the real rollback) and NOT
--        moved by the re-apply; a legacy arrival counts only for an
--        onboarding completed BEFORE it.
do $$
declare v_rows int; v_at timestamptz; v_b4 int; v_b5 int; v_b5_at timestamptz;
begin
  select count(*), min(cutover_at) into v_rows, v_at from public.signup_completed_cutover;
  if v_rows <> 1 then raise exception 'FAIL D6: % cutover rows (want 1)', v_rows; end if;
  if v_at is distinct from (select cutover_at from d_cutover) then
    raise exception 'FAIL D6: the re-apply moved the cutover from % to %', (select cutover_at from d_cutover), v_at;
  end if;
  select n into v_b4 from pg_temp.d_counted('5c0e0000-0000-4000-8000-0000000000b4');
  select n, first_at into v_b5, v_b5_at from pg_temp.d_counted('5c0e0000-0000-4000-8000-0000000000b5');
  if v_b4 <> 0 then
    raise exception 'FAIL D6: an arrival before the cutover counted a completion after it (analytics refused)';
  end if;
  if v_b5 <> 1 then raise exception 'FAIL D6: a legacy row of a pre-cutover onboarding no longer counts'; end if;
  -- The same rule in the SQL reader.
  if (select prosrc from pg_proc where oid = 'public.ops_product_metrics_v1()'::regprocedure)
       not like '%and op.onboarded_at < (select co.cutover_at from public.signup_completed_cutover co)%' then
    raise exception 'FAIL D6: ops_product_metrics_v1 lacks the cutover rule';
  end if;
  raise notice 'PASS D6 cutover recorded once and kept; legacy rows count only for a pre-cutover onboarding';
end $$;

-- ── D8. ONE CANONICAL ROW PER ACCOUNT (coordinator decision 2026-12-05):
--        b6's two trusted recorder rows (production, then preview) collide
--        in the per-account index; the earliest (production) keeps
--        'server:signup', the preview one is relabelled 'server:signup:dup'.
--        Nothing is removed.
do $$
declare v_canon int; v_dup int; v_env text;
begin
  select count(*) filter (where session_id = 'server:signup'),
         count(*) filter (where session_id = 'server:signup:dup')
    into v_canon, v_dup
    from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b6' and event_name = 'signup_completed';
  if v_canon <> 1 or v_dup <> 1 then
    raise exception 'FAIL D8: canonical % / dup % (want 1 / 1)', v_canon, v_dup;
  end if;
  select public.pilot_event_environment_v1(metadata) into v_env from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b6' and event_name = 'signup_completed'
     and session_id = 'server:signup';
  if v_env <> 'production' then raise exception 'FAIL D8: the kept row is the % one (want the earliest, production)', v_env; end if;
  raise notice 'PASS D8 two environments of one account: the earliest row kept, the other relabelled dup';
end $$;

rollback;
