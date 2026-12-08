-- =====================================================================
-- Two-session race for 20261208190000_signup_completed_once_per_account,
-- session B (see …_race_a.sql). THROWAWAY local database only.
--
-- R1. B calls while A's row is inserted but NOT committed:
--     B waits on A's transaction in the recorder (the account's advisory
--     lock, never a profiles row lock: Codex P2 round 16) until
--     A commits. B must then take the 'exists' path and FILL its
--     campaign into A's row, which has none ('attribution_filled').
-- R2. Exactly one canonical row; it carries B's campaign.
-- R3. PHASE 2 (one row per ACCOUNT, Codex P3 round 13): A records from
--     production; B calls from a PREVIEW request in a REPEATABLE READ
--     transaction whose snapshot predates A's commit. B cannot see A's row;
--     the unique index on the account refuses B's insert: B answers
--     'exists', and the account has exactly one row, A's production one.
-- R4. PHASE 3 (Codex P2 round 16, registration-delay): A's recorder call
--     STALLS with its transaction open (advisory lock + uncommitted row).
--     B's profile UPDATE (the onboarding locale write) must not wait at all,
--     and a second recorder call of the account must give up within the
--     recorder's lock_timeout (2 s) with 55P03, a retryable failure.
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
  v := public.record_signup_completed_v1('granted', '/onboarding', 'en', 'race-b', '{"completed_now":true}'::jsonb,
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
                                         '{"deploy_env":"preview","completed_now":true}'::jsonb, '{}'::jsonb);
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

-- ── PHASE 3: A STALLED RECORDER NEVER BLOCKS A PROFILE WRITE (R4) ────
set application_name = 'signup_race_b3';
do $$
declare i int := 0;
begin
  loop
    exit when exists (
      select 1 from pg_locks l
       where l.locktype = 'advisory' and l.classid = 5204 and l.objid = 1503
         and l.objsubid = 2 and l.granted and l.pid <> pg_backend_pid());
    i := i + 1;
    if i > 400 then raise exception 'FAIL R0: session A never took the third race gate'; end if;
    perform pg_sleep(0.05);
  end loop;
end $$;
-- Granted only once A's recorder call has returned with its transaction
-- still open (A releases the gate right after the call).
select pg_advisory_lock(5204, 1503);
select pg_advisory_unlock(5204, 1503);

do $$
declare
  v_t0 timestamptz;
  v_ms numeric;
  v text;
begin
  if not exists (select 1 from pg_locks l join pg_stat_activity a on a.pid = l.pid
                  where a.application_name = 'signup_race_a3'
                    and l.locktype = 'advisory' and l.classid = 20261204 and l.granted) then
    raise exception 'FAIL R4: A does not hold the recorder''s account lock (the stall is not set up)';
  end if;
  -- R4a. Profile writes like onboarding's (the locale, active_role; the
  -- columns every schema has), while the recorder stalls.
  perform set_config('lock_timeout', '500ms', true);
  v_t0 := clock_timestamp();
  begin
    update public.profiles set email = email where id = '5c0e0000-0000-4000-8000-0000000000e4';
    update public.profiles set active_role = active_role where id = '5c0e0000-0000-4000-8000-0000000000e4';
  exception when lock_not_available then
    raise exception 'FAIL R4: a profile UPDATE waited on the stalled recorder';
  end;
  v_ms := extract(epoch from clock_timestamp() - v_t0) * 1000;
  if v_ms > 400 then
    raise exception 'FAIL R4: the profile UPDATE took % ms next to the stalled recorder', round(v_ms);
  end if;
  raise notice 'PASS R4 a stalled recorder never blocks a profiles UPDATE (% ms)', round(v_ms);
  -- R4b. A second recorder call of the same account: bounded by the
  -- recorder's own lock_timeout (2 s), then a retryable failure.
  perform set_config('lock_timeout', '30s', true);
  perform set_config('request.jwt.claims',
    '{"sub":"5c0e0000-0000-4000-8000-0000000000e4","role":"authenticated"}', true);
  v_t0 := clock_timestamp();
  begin
    execute 'set local role authenticated';
    v := public.record_signup_completed_v1('granted', '/onboarding', 'en', 'race-b3', '{"completed_now":true}'::jsonb, '{}'::jsonb);
    raise exception 'FAIL R4: the second recorder call did not wait for the stalled one (answered %)', v;
  exception when lock_not_available then
    null;
  end;
  execute 'reset role';
  v_ms := extract(epoch from clock_timestamp() - v_t0) * 1000;
  if v_ms < 1500 or v_ms > 5000 then
    raise exception 'FAIL R4: the second recorder call gave up after % ms (want about 2000)', round(v_ms);
  end if;
  raise notice 'PASS R4 a second recorder call gives up after its lock_timeout (% ms), retryable', round(v_ms);
end $$;
set application_name = 'signup_race_b3_done';
-- Wait for A's commit before the fixture is removed: the recorder's
-- transaction-scoped account lock is released by it (A may already be gone).
do $$
declare i int := 0;
begin
  loop
    exit when not exists (select 1 from pg_locks l
                           where l.locktype = 'advisory' and l.classid = 20261204 and l.granted);
    i := i + 1;
    if i > 400 then raise exception 'FAIL R0: session A never committed the stalled recorder'; end if;
    perform pg_sleep(0.05);
    perform pg_stat_clear_snapshot();
  end loop;
end $$;
do $$
declare v_n int;
begin
  select count(*) into v_n from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000e4'
     and event_name = 'signup_completed' and session_id = 'server:signup';
  if v_n <> 1 then raise exception 'FAIL R4: % canonical rows after the stall (want 1)', v_n; end if;
  raise notice 'PASS R4 the stalled recorder committed its one row afterwards';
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
delete from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000e4';
delete from auth.identities where user_id = '5c0e0000-0000-4000-8000-0000000000e4';
delete from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000e4';
delete from auth.users where id = '5c0e0000-0000-4000-8000-0000000000e4';
