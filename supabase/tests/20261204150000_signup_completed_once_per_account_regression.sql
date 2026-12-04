-- =====================================================================
-- Regression test for 20261204150000_signup_completed_once_per_account.
--
-- Runs ONLY on a throwaway local database (the isolated CI job,
-- .github/workflows/signup-isolated.yml): `psql -v ON_ERROR_STOP=1 -f`.
-- Every row it writes is synthetic (fixed test ids, `@local.test` addresses)
-- and the whole run is one transaction that is ROLLED BACK at the end, so
-- nothing it writes survives. Never point this at production.
--
-- Each case raises 'FAIL <case>: …' when the database behaves wrongly; the
-- first failure stops the run (ON_ERROR_STOP) and fails the CI step.
-- =====================================================================

begin;

-- ── Synthetic accounts ────────────────────────────────────────────────
--   …a1 Google sign-up, onboarded now          (the normal case)
--   …a2 e-mail sign-up, never onboarded
--   …a3 e-mail sign-up, onboarded 8 days ago   (outside the 7-day window)
--   …a4 e-mail sign-up, onboarded now, already counted by the old browser path
--   …a5 unknown provider, onboarded now
--   …a6 e-mail sign-up, onboarded 2 days ago   (the later-visit repair)
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
select '00000000-0000-0000-0000-000000000000',
       ('5c0e0000-0000-4000-8000-0000000000a' || n)::uuid,
       'authenticated', 'authenticated', 'signup-once.' || n || '@local.test', '',
       now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
       '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false
  from generate_series(1, 6) as n;

-- The sign-up trigger creates the profile shells; make sure they exist.
insert into public.profiles (id, email)
select ('5c0e0000-0000-4000-8000-0000000000a' || n)::uuid, 'signup-once.' || n || '@local.test'
  from generate_series(1, 6) as n
on conflict (id) do nothing;

-- First identities: the oldest one decides the surface label.
insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at)
values
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a1', 'g-1', 'google',
   '{"sub":"g-1"}'::jsonb, now() - interval '2 minutes', now(), now()),
  -- a later e-mail identity on the same account must not change the label
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a1', '5c0e0000-0000-4000-8000-0000000000a1', 'email',
   '{"sub":"5c0e0000-0000-4000-8000-0000000000a1"}'::jsonb, now(), now(), now()),
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a2', '5c0e0000-0000-4000-8000-0000000000a2', 'email',
   '{"sub":"5c0e0000-0000-4000-8000-0000000000a2"}'::jsonb, now(), now(), now()),
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a3', '5c0e0000-0000-4000-8000-0000000000a3', 'email',
   '{"sub":"5c0e0000-0000-4000-8000-0000000000a3"}'::jsonb, now(), now(), now()),
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a4', '5c0e0000-0000-4000-8000-0000000000a4', 'email',
   '{"sub":"5c0e0000-0000-4000-8000-0000000000a4"}'::jsonb, now(), now(), now()),
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a5', 'x-5', 'some_future_provider',
   '{"sub":"x-5"}'::jsonb, now(), now(), now()),
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a6', '5c0e0000-0000-4000-8000-0000000000a6', 'email',
   '{"sub":"5c0e0000-0000-4000-8000-0000000000a6"}'::jsonb, now(), now(), now());

update public.profiles set onboarded_at = now()
 where id in ('5c0e0000-0000-4000-8000-0000000000a1',
              '5c0e0000-0000-4000-8000-0000000000a4',
              '5c0e0000-0000-4000-8000-0000000000a5');
update public.profiles set onboarded_at = now() - interval '8 days'
 where id = '5c0e0000-0000-4000-8000-0000000000a3';
update public.profiles set onboarded_at = now() - interval '2 days'
 where id = '5c0e0000-0000-4000-8000-0000000000a6';
update public.profiles set onboarded_at = null
 where id = '5c0e0000-0000-4000-8000-0000000000a2';

-- …a4 was counted by the old browser path before this migration.
set local session_replication_role = replica;  -- a pre-migration row: no trigger
insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata)
values ('5c0e0000-0000-4000-8000-0000000000a4', 'legacy-tab-session', '/onboarding', 'en',
        'signup_completed', 'info', '{"surface":"email"}'::jsonb);
set local session_replication_role = origin;

-- ── The person's own session (RLS pilot_events_insert applies) ────────
-- p_row_profile: the account the ROW names (default: the caller's own).
create or replace function pg_temp.insert_as(p_uid uuid, p_event text, p_session text, p_meta jsonb,
                                             p_row_profile uuid default null)
returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata)
    values (coalesce(p_row_profile, p_uid), p_session, '/onboarding', 'en', p_event, 'info', p_meta);
  exception when others then
    execute 'reset role';
    return sqlstate || ' ' || sqlerrm;
  end;
  execute 'reset role';
  return 'ok';
end $$;

-- ── C1. Onboarded now: accepted once; server label and surface set ────
do $$
declare v_res text; v_sess text; v_surface text; v_n int;
begin
  v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a1', 'signup_completed',
                             'client-chosen', '{"surface":"email","utm_source":"newsletter"}'::jsonb);
  if v_res <> 'ok' then raise exception 'FAIL C1: refused a just-onboarded account: %', v_res; end if;
  select count(*), max(session_id), max(metadata ->> 'surface')
    into v_n, v_sess, v_surface
    from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a1' and event_name = 'signup_completed';
  if v_n <> 1 then raise exception 'FAIL C1: % rows', v_n; end if;
  if v_sess <> 'server:signup' then raise exception 'FAIL C1: session_id %', v_sess; end if;
  if v_surface is distinct from 'google' then raise exception 'FAIL C1: surface % (first identity is google)', v_surface; end if;
  if not exists (select 1 from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000a1'
                   and event_name = 'signup_completed' and metadata ->> 'utm_source' = 'newsletter') then
    raise exception 'FAIL C1: allowlisted metadata was dropped';
  end if;
  raise notice 'PASS C1 onboarded now: one row, server:signup, surface from the first identity';
end $$;

-- ── C2. The same account again (reload, other browser, consent again) ─
do $$
declare v_res text; v_n int;
begin
  v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a1', 'signup_completed', 'other-device', '{}'::jsonb);
  if v_res <> 'P0001 signup_completed_refused' then raise exception 'FAIL C2: second row not refused: %', v_res; end if;
  select count(*) into v_n from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a1' and event_name = 'signup_completed';
  if v_n <> 1 then raise exception 'FAIL C2: % rows', v_n; end if;
  raise notice 'PASS C2 second attempt refused, still one row';
end $$;

-- ── C3. Not onboarded: refused ────────────────────────────────────────
do $$
declare v_res text;
begin
  v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a2', 'signup_completed', 's', '{}'::jsonb);
  if v_res <> 'P0001 signup_completed_refused' then raise exception 'FAIL C3: %', v_res; end if;
  raise notice 'PASS C3 not onboarded: refused';
end $$;

-- ── C4. Onboarded 8 days ago (outside the window): refused ────────────
do $$
declare v_res text;
begin
  v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a3', 'signup_completed', 's', '{}'::jsonb);
  if v_res <> 'P0001 signup_completed_refused' then raise exception 'FAIL C4: %', v_res; end if;
  raise notice 'PASS C4 old onboarding: refused';
end $$;

-- ── C5. Already counted by the old browser path: refused ──────────────
do $$
declare v_res text;
begin
  v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a4', 'signup_completed', 's', '{}'::jsonb);
  if v_res <> 'P0001 signup_completed_refused' then raise exception 'FAIL C5: %', v_res; end if;
  raise notice 'PASS C5 legacy row: not counted twice';
end $$;

-- ── C6. Unknown provider: counted, no surface label ───────────────────
do $$
declare v_res text; v_meta jsonb;
begin
  v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a5', 'signup_completed', 's', '{"surface":"google"}'::jsonb);
  if v_res <> 'ok' then raise exception 'FAIL C6: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a5' and event_name = 'signup_completed';
  if v_meta ? 'surface' then raise exception 'FAIL C6: surface kept: %', v_meta; end if;
  raise notice 'PASS C6 unknown provider: no surface label';
end $$;

-- ── C7. Anonymous signup_completed: refused; other events unaffected ──
do $$
declare v_ok boolean := false;
begin
  begin
    insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result)
    values (null, 's', '/', 'en', 'signup_completed', 'info');
  exception when others then
    if sqlstate = 'P0001' and sqlerrm = 'signup_completed_refused' then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'FAIL C7: an anonymous signup_completed was accepted'; end if;
  if pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a2', 'page_view', 's', '{}'::jsonb) <> 'ok' then
    raise exception 'FAIL C7: an ordinary event was refused';
  end if;
  raise notice 'PASS C7 anonymous refused; other events unchanged';
end $$;

-- ── C8. The index alone holds when two inserts race past the check ────
do $$
declare v_ok boolean := false;
begin
  set local session_replication_role = replica;  -- no trigger: the index decides
  begin
    insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result)
    values ('5c0e0000-0000-4000-8000-0000000000a1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info');
  exception when unique_violation then v_ok := true;
  end;
  set local session_replication_role = origin;
  if not v_ok then raise exception 'FAIL C8: the unique index let a second server row in'; end if;
  raise notice 'PASS C8 unique index rejects a raced second row';
end $$;

-- ── C9. No client role can execute the guard function ─────────────────
do $$
begin
  if has_function_privilege('anon', 'public.pilot_events_signup_completed_guard()', 'execute')
     or has_function_privilege('authenticated', 'public.pilot_events_signup_completed_guard()', 'execute') then
    raise exception 'FAIL C9: a client role may execute the guard';
  end if;
  raise notice 'PASS C9 guard not executable by anon/authenticated';
end $$;

-- ── C10. NO ORACLE: another account's row is refused before any read ──
--   The caller (a1) names other accounts in every state: eligible (a6),
--   never onboarded (a2), outside the window (a3), already counted (a4).
--   Every answer is the SAME generic refusal, and nothing is written.
do $$
declare v_res text; v_other uuid; v_n int;
begin
  foreach v_other in array array[
    '5c0e0000-0000-4000-8000-0000000000a6',
    '5c0e0000-0000-4000-8000-0000000000a2',
    '5c0e0000-0000-4000-8000-0000000000a3',
    '5c0e0000-0000-4000-8000-0000000000a4']::uuid[]
  loop
    v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a1', 'signup_completed', 's', '{}'::jsonb, v_other);
    if v_res <> 'P0001 signup_completed_refused' then
      raise exception 'FAIL C10: another account (%) answered differently: %', v_other, v_res;
    end if;
  end loop;
  select count(*) into v_n from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a6' and event_name = 'signup_completed';
  if v_n <> 0 then raise exception 'FAIL C10: a row was written for another account'; end if;
  raise notice 'PASS C10 another account: one generic refusal, no row, no oracle';
end $$;

-- ── C10b. NULL caller id (anon / authenticated JWT without sub): refused ─
do $$
declare v_role text; v_res text; v_n int;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', json_build_object('role', v_role)::text, true);
    execute format('set local role %I', v_role);
    begin
      insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result)
      values ('5c0e0000-0000-4000-8000-0000000000a6', 's', '/onboarding', 'en', 'signup_completed', 'info');
      v_res := 'ok';
    exception when others then
      v_res := sqlstate || ' ' || sqlerrm;
    end;
    execute 'reset role';
    if v_res <> 'P0001 signup_completed_refused' then
      raise exception 'FAIL C10b: % without a caller id answered: %', v_role, v_res;
    end if;
  end loop;
  select count(*) into v_n from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a6' and event_name = 'signup_completed';
  if v_n <> 0 then raise exception 'FAIL C10b: a row was written'; end if;
  raise notice 'PASS C10b no caller id: the same generic refusal, no row';
end $$;

-- ── C11. Onboarded 2 days ago (the later-visit repair): accepted once ─
do $$
declare v_res text; v_n int;
begin
  v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a6', 'signup_completed', 'repair', '{}'::jsonb);
  if v_res <> 'ok' then raise exception 'FAIL C11: repair inside the window refused: %', v_res; end if;
  v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a6', 'signup_completed', 'repair', '{}'::jsonb);
  if v_res <> 'P0001 signup_completed_refused' then raise exception 'FAIL C11: second repair not refused: %', v_res; end if;
  select count(*) into v_n from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a6' and event_name = 'signup_completed'
     and session_id = 'server:signup';
  if v_n <> 1 then raise exception 'FAIL C11: % rows', v_n; end if;
  raise notice 'PASS C11 repair inside the 7-day window: exactly one row';
end $$;

rollback;
