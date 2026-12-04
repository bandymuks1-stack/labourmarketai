-- =====================================================================
-- Two-session race for 20261204150000_signup_completed_once_per_account,
-- session A (run CONCURRENTLY with …_race_b.sql; see the workflow
-- .github/workflows/signup-isolated.yml). THROWAWAY local database only.
-- Never point this at production.
--
-- A creates one synthetic onboarded account (committed, so B can see it),
-- then records the completion WITHOUT any campaign and holds its
-- transaction open; B (with a campaign) races past the existence check,
-- waits on the unique index, loses when A commits, and must then fill the
-- campaign into A's row (Codex P2). B asserts and removes the fixture.
-- =====================================================================

\set ON_ERROR_STOP 1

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
select 'A=' || public.record_signup_completed_v1('granted', '/onboarding', 'en', 'race-a', '{}'::jsonb, '{}'::jsonb);
reset role;
-- B waits for this name, then calls while A's row is still uncommitted.
set application_name = 'signup_race_a_holding';
select pg_sleep(4);
commit;
set application_name = 'signup_race_a_done';
