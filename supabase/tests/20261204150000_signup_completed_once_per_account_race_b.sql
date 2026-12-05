-- =====================================================================
-- Two-session race for 20261204150000_signup_completed_once_per_account,
-- session B (see …_race_a.sql). THROWAWAY local database only.
--
-- R1. B calls while A's row is inserted but NOT committed:
--     B waits on A's transaction in the recorder (the account lock) until
--     A commits. B must then take the 'exists' path and FILL its
--     campaign into A's row, which has none ('attribution_filled').
-- R2. Exactly one canonical row; it carries B's campaign.
-- R3. PHASE 2 (one row per ACCOUNT, Codex P3 round 13): A records from
--     production; B calls from a PREVIEW request in a REPEATABLE READ
--     transaction whose snapshot predates A's commit. B cannot see A's row;
--     the unique index on the account refuses B's insert: B answers
--     'exists', and the account has exactly one row, A's production one.
-- The fixture accounts and their rows are removed at the end.
-- =====================================================================

\set ON_ERROR_STOP 1

-- The handshake (see …_race_a.sql): B names itself, waits until A holds
-- the gate (5204, 1501), then queues on it. A releases it only after its row
-- is inserted and still uncommitted AND B is queued, so B's call starts
-- exactly then; A
-- commits only once it sees B blocked by A's transaction in the recorder.
set lock_timeout = '30s';
set application_name = 'signup_race_b';
do $$
declare i int := 0;
begin
  loop
    exit when exists (
      select 1 from pg_locks l
       where l.locktype = 'advisory' and l.classid = 5204 and l.objid = 1501
         and l.objsubid = 2 and l.granted and l.pid <> pg_backend_pid());
    i := i + 1;
    if i > 400 then raise exception 'FAIL R0: session A never took the race gate'; end if;
    perform pg_sleep(0.05);
  end loop;
end $$;
select pg_advisory_lock(5204, 1501);
select pg_advisory_unlock(5204, 1501);

-- Blocks on A's transaction (the recorder's account lock) until A commits.
do $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    '{"sub":"5c0e0000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
  execute 'set local role authenticated';
  v := public.record_signup_completed_v1('granted', '/onboarding', 'en', 'race-b', '{}'::jsonb,
                                         '{"utm_campaign":"race-b","utm_source":"mail"}'::jsonb);
  execute 'reset role';
  perform set_config('lm_race.answer', v, false);
end $$;

do $$
declare v_answer text; v_n int; v_meta jsonb;
begin
  v_answer := current_setting('lm_race.answer', true);
  -- B started only once A held its uncommitted row, and A committed only
  -- once B waited on it in the recorder (the handshake): this answer is
  -- the raced path.
  if v_answer is distinct from 'attribution_filled' then
    raise exception 'FAIL R1: the raced call answered % (want attribution_filled)', v_answer;
  end if;
  select count(*), max(metadata::text)::jsonb into v_n, v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000e1'
     and event_name = 'signup_completed' and session_id = 'server:signup';
  if v_n <> 1 then raise exception 'FAIL R2: % canonical rows (want 1)', v_n; end if;
  if v_meta ->> 'utm_campaign' is distinct from 'race-b' or v_meta ->> 'utm_source' is distinct from 'mail' then
    raise exception 'FAIL R2: the campaign of the raced call was not filled: %', v_meta;
  end if;
  raise notice 'PASS R1 the raced call waited for the winner and filled its campaign into the winner''s row';
  raise notice 'PASS R2 one canonical row, carrying the raced call''s campaign';
end $$;

-- ── PHASE 2 ───────────────────────────────────────────────────────────
set application_name = 'signup_race_b2';
do $$
declare i int := 0;
begin
  loop
    exit when exists (
      select 1 from pg_locks l
       where l.locktype = 'advisory' and l.classid = 5204 and l.objid = 1502
         and l.objsubid = 2 and l.granted and l.pid <> pg_backend_pid());
    i := i + 1;
    if i > 400 then raise exception 'FAIL R0: session A never took the second race gate'; end if;
    perform pg_sleep(0.05);
  end loop;
end $$;
select pg_advisory_lock(5204, 1502);
select pg_advisory_unlock(5204, 1502);

begin transaction isolation level repeatable read;
-- The snapshot is taken by the first statement: A's row is uncommitted.
do $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    '{"sub":"5c0e0000-0000-4000-8000-0000000000e3","role":"authenticated"}', true);
  execute 'set local role authenticated';
  v := public.record_signup_completed_v1('granted', '/onboarding', 'en', 'race-b2',
                                         '{"deploy_env":"preview"}'::jsonb, '{}'::jsonb);
  execute 'reset role';
  perform set_config('lm_race.answer2', v, false);
end $$;
commit;

do $$
declare v_answer text; v_n int; v_meta jsonb;
begin
  v_answer := current_setting('lm_race.answer2', true);
  if v_answer is distinct from 'exists' then
    raise exception 'FAIL R3: the preview call (repeatable read) answered % (want exists)', v_answer;
  end if;
  select count(*), max(metadata::text)::jsonb into v_n, v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000e3'
     and event_name = 'signup_completed' and session_id = 'server:signup';
  if v_n <> 1 then raise exception 'FAIL R3: % canonical rows (want 1)', v_n; end if;
  if public.pilot_event_environment_v1(v_meta) <> 'production' then
    raise exception 'FAIL R3: the one row is not A''s production row: %', v_meta;
  end if;
  raise notice 'PASS R3 production and preview raced under repeatable read: one row per account (the index decides)';
end $$;

-- Remove the fixture (the trigger only guards inserts).
delete from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000e1';
delete from auth.identities where user_id = '5c0e0000-0000-4000-8000-0000000000e1';
delete from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000e1';
delete from auth.users where id = '5c0e0000-0000-4000-8000-0000000000e1';
delete from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000e3';
delete from auth.identities where user_id = '5c0e0000-0000-4000-8000-0000000000e3';
delete from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000e3';
delete from auth.users where id = '5c0e0000-0000-4000-8000-0000000000e3';
