-- =====================================================================
-- Dedupe case for 20261204150000_signup_completed_once_per_account, part 1
-- of 3: run as `cat before.sql migration.sql after.sql | psql` on a
-- THROWAWAY local database only (.github/workflows/signup-isolated.yml).
-- One transaction, ROLLED BACK by part 3. Never point this at production.
--
-- It recreates "the app was deployed before the migration": it removes the
-- migration's index and trigger (inside this transaction only), writes
-- duplicate server-path rows, and lets part 2 (the migration itself) run
-- again over them.
-- =====================================================================

begin;

drop trigger if exists trg_pilot_events_signup_completed on public.pilot_events;
drop index if exists public.uq_pilot_events_signup_completed_once;
-- (the recorder and helper stay; part 2 re-creates them with create or replace)

insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
select '00000000-0000-0000-0000-000000000000',
       ('5c0e0000-0000-4000-8000-0000000000b' || n)::uuid,
       'authenticated', 'authenticated', 'signup-dedupe.' || n || '@local.test', '',
       now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
       '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false
  from generate_series(1, 2) as n;

insert into public.profiles (id, email)
select ('5c0e0000-0000-4000-8000-0000000000b' || n)::uuid, 'signup-dedupe.' || n || '@local.test'
  from generate_series(1, 2) as n
on conflict (id) do nothing;

-- …b1: three production server-path rows (the race), one PREVIEW server row,
--      plus one old browser row.
-- …b2: one server-path row (nothing to dedupe).
insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata, created_at)
values
  ('5c0e0000-0000-4000-8000-0000000000b1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}', now() - interval '3 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000b1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{}', now() - interval '2 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000b1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}', now() - interval '1 minute'),
  ('5c0e0000-0000-4000-8000-0000000000b1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"preview"}', now() - interval '4 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000b1', 'legacy-tab',    '/onboarding', 'en', 'signup_completed', 'info', '{}', now() - interval '9 days'),
  ('5c0e0000-0000-4000-8000-0000000000b2', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{}', now() - interval '1 minute');

-- (part 2: the migration file runs here)
