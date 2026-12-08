-- =====================================================================
-- Two-session race for 20261208190000_signup_completed_once_per_account,
-- session A (run CONCURRENTLY with …_race_b.sql; see the workflow
-- .github/workflows/signup-isolated.yml). THROWAWAY local database only.
-- Never point this at production.
--
-- A creates one synthetic onboarded account (committed, so B can see it),
-- then records the completion WITHOUT any campaign and holds its
-- transaction open; B (with a campaign) calls meanwhile, waits on A's
-- transaction (the recorder's advisory account lock, Codex P2 rounds 12
-- and 16; the unique
-- index is the backstop behind it), and once A commits must fill the
-- campaign into A's row (Codex P2). B asserts and removes the fixture.
--
-- THE HANDSHAKE (Codex P3, 2026-12-05): no sleep decides the order.
--   1. A takes the session advisory lock (5204, 1501) FIRST, before anything
--      else; B waits until it sees that lock held, then queues on it.
--   2. A records inside its open transaction, waits until it sees B QUEUED
--      on the advisory lock (so B cannot miss the gate), then RELEASES it:
--      B can only start its call once A's row is inserted and still
--      uncommitted.
--   3. A commits only once it sees B BLOCKED BY A's OWN transaction on the
--      recorder's account lock (pg_blocking_pids; the transaction-scoped
--      advisory lock in namespace 20261204, Codex P2 round 16: never a lock
--      on the profiles row). B then reads A's committed row and takes the
--      'exists' / fill path.
-- Every wait is bounded (lock_timeout, and 20 s loops that raise FAIL).
--
-- PHASE 2 (coordinator decision 2026-12-05: ONE canonical row per ACCOUNT,
-- Codex P3 round 13): the same handshake on a second gate (5204, 1502) and
-- a second account (…e3). A records from PRODUCTION; B calls from a PREVIEW
-- request inside a REPEATABLE READ transaction whose snapshot is taken
-- while A's row is still uncommitted, so B can never see A's row. Only the
-- unique index on the account stops B's insert: B answers 'exists' and the
-- account keeps exactly one row.
-- =====================================================================

\set ON_ERROR_STOP 1

-- 1. The gate, taken before anything else (session level: not released by
--    COMMIT, released explicitly in step 2).
set lock_timeout = '30s';
select pg_advisory_lock(5204, 1503);
select pg_advisory_lock(5204, 1501);
select pg_advisory_lock(5204, 1502);
set application_name = 'signup_race_a';

insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
values ('00000000-0000-0000-0000-000000000000', '5c0e0000-0000-4000-8000-0000000000e1',
        'authenticated', 'authenticated', 'signup-race.e1@local.test', '',
        now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
        '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false);
insert into public.profiles (id, email)
values ('5c0e0000-0000-4000-8000-0000000000e1', 'signup-race.e1@local.test')
on conflict (id) do nothing;
update public.profiles set onboarded_at = now()
 where id = '5c0e0000-0000-4000-8000-0000000000e1';

begin;
select set_config('request.jwt.claims',
  '{"sub":"5c0e0000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
set local role authenticated;
select 'A=' || public.record_signup_completed_v1('granted', '/onboarding', 'en', 'race-a', '{"completed_now":true}'::jsonb, '{}'::jsonb);
reset role;
-- 2. A's row is inserted and NOT committed. Wait until B queues on the gate,
--    then open it.
do $$
declare i int := 0;
begin
  loop
    exit when exists (
      select 1
        from pg_stat_activity a
       where a.application_name = 'signup_race_b'
         and a.wait_event_type = 'Lock'
         and a.wait_event = 'advisory'
         and pg_backend_pid() = any (pg_blocking_pids(a.pid)));
    i := i + 1;
    if i > 400 then raise exception 'FAIL R0: session B never queued on the race gate'; end if;
    perform pg_sleep(0.05);
    perform pg_stat_clear_snapshot();
  end loop;
end $$;
select pg_advisory_unlock(5204, 1501);
-- 3. Commit only once B waits on THIS transaction inside the recorder (the
--    account's advisory lock, namespace 20261204, held by A's transaction).
do $$
declare i int := 0;
begin
  loop
    exit when exists (
      select 1
        from pg_stat_activity a
       where a.application_name = 'signup_race_b'
         and a.wait_event_type = 'Lock'
         and a.wait_event = 'advisory'
         and exists (select 1 from pg_locks l
                      where l.pid = a.pid and l.locktype = 'advisory'
                        and l.classid = 20261204 and not l.granted)
         and pg_backend_pid() = any (pg_blocking_pids(a.pid)));
    i := i + 1;
    if i > 400 then
      raise exception 'FAIL R0: session B never waited on A''s transaction in the recorder';
    end if;
    perform pg_sleep(0.05);
    perform pg_stat_clear_snapshot();
  end loop;
  raise notice 'A: B is blocked by this transaction in the recorder; committing';
end $$;
commit;
set application_name = 'signup_race_a_done';

-- ── PHASE 2: production (A) and preview (B, REPEATABLE READ) race ─────
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
values ('00000000-0000-0000-0000-000000000000', '5c0e0000-0000-4000-8000-0000000000e3',
        'authenticated', 'authenticated', 'signup-race.e3@local.test', '',
        now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
        '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false);
insert into public.profiles (id, email)
values ('5c0e0000-0000-4000-8000-0000000000e3', 'signup-race.e3@local.test')
on conflict (id) do nothing;
update public.profiles set onboarded_at = now()
 where id = '5c0e0000-0000-4000-8000-0000000000e3';

begin;
select set_config('request.jwt.claims',
  '{"sub":"5c0e0000-0000-4000-8000-0000000000e3","role":"authenticated"}', true);
set local role authenticated;
select 'A2=' || public.record_signup_completed_v1('granted', '/onboarding', 'en', 'race-a2',
                                                  '{"deploy_env":"production","completed_now":true}'::jsonb, '{}'::jsonb);
reset role;
do $$
declare i int := 0;
begin
  loop
    exit when exists (
      select 1
        from pg_stat_activity a
       where a.application_name = 'signup_race_b2'
         and a.wait_event_type = 'Lock'
         and a.wait_event = 'advisory'
         and pg_backend_pid() = any (pg_blocking_pids(a.pid)));
    i := i + 1;
    if i > 400 then raise exception 'FAIL R0: session B never queued on the second race gate'; end if;
    perform pg_sleep(0.05);
    perform pg_stat_clear_snapshot();
  end loop;
end $$;
select pg_advisory_unlock(5204, 1502);
do $$
declare i int := 0;
begin
  loop
    exit when exists (
      select 1
        from pg_stat_activity a
       where a.application_name = 'signup_race_b2'
         and a.wait_event_type = 'Lock'
         and a.wait_event = 'advisory'
         and exists (select 1 from pg_locks l
                      where l.pid = a.pid and l.locktype = 'advisory'
                        and l.classid = 20261204 and not l.granted)
         and pg_backend_pid() = any (pg_blocking_pids(a.pid)));
    i := i + 1;
    if i > 400 then
      raise exception 'FAIL R0: session B (preview, repeatable read) never waited on A''s transaction';
    end if;
    perform pg_sleep(0.05);
    perform pg_stat_clear_snapshot();
  end loop;
  raise notice 'A2: the preview call is blocked by this transaction in the recorder; committing';
end $$;
commit;
set application_name = 'signup_race_a_done';

-- ── PHASE 3 (Codex P2 round 16): A STALLED RECORDER ──────────────────
-- A records for a third account (…e4) and then STALLS: its transaction
-- stays open, holding the account's advisory lock and its uncommitted row.
-- B meanwhile writes the account's profile (the onboarding locale write)
-- and must not wait at all; a second recorder call of the account must give
-- up within its lock_timeout. A commits only once B says it is done.
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
values ('00000000-0000-0000-0000-000000000000', '5c0e0000-0000-4000-8000-0000000000e4',
        'authenticated', 'authenticated', 'signup-race.e4@local.test', '',
        now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
        '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false);
insert into public.profiles (id, email)
values ('5c0e0000-0000-4000-8000-0000000000e4', 'signup-race.e4@local.test')
on conflict (id) do nothing;
update public.profiles set onboarded_at = now()
 where id = '5c0e0000-0000-4000-8000-0000000000e4';

set application_name = 'signup_race_a3';
begin;
select set_config('request.jwt.claims',
  '{"sub":"5c0e0000-0000-4000-8000-0000000000e4","role":"authenticated"}', true);
set local role authenticated;
select 'A3=' || public.record_signup_completed_v1('granted', '/onboarding', 'en', 'race-a3', '{"completed_now":true}'::jsonb, '{}'::jsonb);
reset role;
-- The recorder now stalls: open the gate for B, then hold the transaction
-- until B has finished its checks. The gate opens only once B is QUEUED on
-- it, as in phases 1 and 2 (a B still busy with phase 2 would otherwise
-- find the gate already released and never see it held).
do $$
declare i int := 0;
begin
  loop
    exit when exists (
      select 1
        from pg_stat_activity a
       where a.application_name = 'signup_race_b3'
         and a.wait_event_type = 'Lock'
         and a.wait_event = 'advisory'
         and pg_backend_pid() = any (pg_blocking_pids(a.pid)));
    i := i + 1;
    if i > 400 then raise exception 'FAIL R0: session B never queued on the third race gate'; end if;
    perform pg_sleep(0.05);
    perform pg_stat_clear_snapshot();
  end loop;
end $$;
select pg_advisory_unlock(5204, 1503);
do $$
declare i int := 0;
begin
  loop
    exit when exists (select 1 from pg_stat_activity a where a.application_name = 'signup_race_b3_done');
    i := i + 1;
    if i > 400 then raise exception 'FAIL R4: session B never finished its checks against the stalled recorder'; end if;
    perform pg_sleep(0.05);
    perform pg_stat_clear_snapshot();
  end loop;
end $$;
commit;
set application_name = 'signup_race_a3_done';
