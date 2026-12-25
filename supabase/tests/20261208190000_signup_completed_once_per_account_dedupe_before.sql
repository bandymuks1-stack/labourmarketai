-- =====================================================================
-- Dedupe case for 20261208190000_signup_completed_once_per_account, part 1
-- of 3: run as `cat before.sql migration.sql after.sql | psql` on a
-- THROWAWAY local database only (.github/workflows/signup-isolated.yml).
-- One transaction, ROLLED BACK by part 3. Never point this at production.
--
-- It recreates "before the cutover": it removes the migration's index and
-- trigger (inside this transaction only), writes rows labelled
-- 'server:signup' the way a client could before it (the old insert policy
-- let a client choose session_id; Codex P1), and lets part 2 (the migration
-- itself) run again over them as a FIRST apply.
-- =====================================================================

begin;

-- …b3 (Codex P2: apply → record → rollback → re-apply): onboarded at the cutover
--      (+1 s), its completion recorded by the REAL recorder while the migration
--      is applied (the CI stack applied it). The drops below then stand for
--      the rollback; part 2 is the re-apply, which must keep this row.
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
values ('00000000-0000-0000-0000-000000000000', '5c0e0000-0000-4000-8000-0000000000b3',
        'authenticated', 'authenticated', 'signup-dedupe.3@local.test', '',
        now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
        '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false);
insert into public.profiles (id, email)
values ('5c0e0000-0000-4000-8000-0000000000b3', 'signup-dedupe.3@local.test')
on conflict (id) do nothing;
-- (at or after the cutover: the recorder skips an earlier onboarding)
update public.profiles
   set onboarded_at = least(now(), (select c.cutover_at from public.signup_completed_cutover c) + interval '1 second')
 where id = '5c0e0000-0000-4000-8000-0000000000b3';
do $$
declare v_res text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '5c0e0000-0000-4000-8000-0000000000b3', 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_res := public.record_signup_completed_v1('granted', '/onboarding', 'en', 'test@local', '{}'::jsonb, null);
  reset role;
  if v_res <> 'recorded' then raise exception 'FAIL D5 setup: the recorder answered %', v_res; end if;
end $$;
-- Back to the owner script (no caller id) for the setup below: the claims set
-- above last for this transaction, and profiles.email is bound to the
-- caller's identity (20260829120000).
do $$ begin perform set_config('request.jwt.claims', '', true); end $$;

-- THE ROLLBACK's first step (R0 of the rollback file, the same statement):
-- while the guard stands, the recorder's rows join the cutover row's trusted
-- list, so the cutover row is kept. Its cutover_at (the stack's apply) is
-- remembered for D6. Taken under the rollback's first statement, the same
-- SHARE ROW EXCLUSIVE write lock (Codex P2), held to the end of this file.
lock table public.pilot_events in share row exclusive mode;
update public.signup_completed_cutover c
   set recorder_row_ids = array(
         select distinct x.id
           from (select unnest(c.recorder_row_ids) as id
                 union
                 select e.id from public.pilot_events e
                  where e.event_name = 'signup_completed'
                    and e.session_id = 'server:signup') x
          order by x.id);
create temp table d_cutover on commit drop as
  select cutover_at from public.signup_completed_cutover;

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

-- …b1: three production rows labelled 'server:signup', one PREVIEW one,
--      plus one old browser row (an arrival 9 days ago). Never onboarded
--      here; part 3 onboards it and lets the recorder write the real row.
-- …b2: one row labelled 'server:signup', never onboarded.
insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata, created_at)
values
  ('5c0e0000-0000-4000-8000-0000000000b1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}', now() - interval '3 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000b1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{}', now() - interval '2 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000b1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}', now() - interval '1 minute'),
  ('5c0e0000-0000-4000-8000-0000000000b1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"preview"}', now() - interval '4 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000b1', 'legacy-tab',    '/onboarding', 'en', 'signup_completed', 'info', '{}', now() - interval '9 days'),
  ('5c0e0000-0000-4000-8000-0000000000b2', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{}', now() - interval '1 minute');

-- …b3, during the "rollback": a client writes the canonical label three
--      times: WITHOUT the recorder's mark at the right date, WITH a forged
--      mark at a wrong date, and WITH a forged mark at EXACTLY the
--      completion's date (Codex P2: indistinguishable by its content). All
--      three are claims; none may survive.
insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata, created_at)
select '5c0e0000-0000-4000-8000-0000000000b3'::uuid, 'server:signup', '/onboarding', 'en', 'signup_completed', 'info',
       '{"deploy_env":"production"}'::jsonb, p.onboarded_at
  from public.profiles p where p.id = '5c0e0000-0000-4000-8000-0000000000b3'
union all
select '5c0e0000-0000-4000-8000-0000000000b3'::uuid, 'server:signup', '/onboarding', 'en', 'signup_completed', 'info',
       '{"deploy_env":"production","recorder":"v1"}'::jsonb, p.onboarded_at - interval '1 day'
  from public.profiles p where p.id = '5c0e0000-0000-4000-8000-0000000000b3'
union all
select '5c0e0000-0000-4000-8000-0000000000b3'::uuid, 'server:signup', '/onboarding', 'en', 'signup_completed', 'info',
       '{"deploy_env":"production","recorder":"v1"}'::jsonb, p.onboarded_at
  from public.profiles p where p.id = '5c0e0000-0000-4000-8000-0000000000b3';

-- …b4 / b5 (Codex P2, the legacy rule): each ARRIVED at onboarding under
--      the old browser path (a legacy row). b4 finishes AFTER the cutover with
--      analytics refused (no canonical row): never counted. b5 finished BEFORE
--      the cutover: counted at its legacy row, as before.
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
  from generate_series(4, 5) as n;
insert into public.profiles (id, email)
select ('5c0e0000-0000-4000-8000-0000000000b' || n)::uuid, 'signup-dedupe.' || n || '@local.test'
  from generate_series(4, 5) as n
on conflict (id) do nothing;
update public.profiles set onboarded_at = (select cutover_at from d_cutover) + interval '1 second'
 where id = '5c0e0000-0000-4000-8000-0000000000b4';
update public.profiles set onboarded_at = (select cutover_at from d_cutover) - interval '1 hour'
 where id = '5c0e0000-0000-4000-8000-0000000000b5';
insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata, created_at)
values
  ('5c0e0000-0000-4000-8000-0000000000b4', 'legacy-arrival-b4', '/onboarding', 'en', 'signup_completed', 'info', '{}', now() - interval '2 days'),
  ('5c0e0000-0000-4000-8000-0000000000b5', 'legacy-arrival-b5', '/onboarding', 'en', 'signup_completed', 'info', '{}', now() - interval '2 days');

-- …b6 (coordinator decision 2026-12-05: ONE canonical row per ACCOUNT):
--      two TRUSTED recorder rows of one onboarded account, a production one
--      and a later preview one (what the earlier per-environment draft could
--      have written; listed in the cutover row as the recorder's). The
--      re-apply keeps the EARLIEST across environments and relabels the
--      other 'server:signup:dup' before the per-account index is built.
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
values ('00000000-0000-0000-0000-000000000000', '5c0e0000-0000-4000-8000-0000000000b6',
        'authenticated', 'authenticated', 'signup-dedupe.6@local.test', '',
        now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
        '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false);
insert into public.profiles (id, email)
values ('5c0e0000-0000-4000-8000-0000000000b6', 'signup-dedupe.6@local.test')
on conflict (id) do nothing;
update public.profiles set onboarded_at = now() - interval '5 minutes'
 where id = '5c0e0000-0000-4000-8000-0000000000b6';
with ins as (
  insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata, created_at)
  values
    ('5c0e0000-0000-4000-8000-0000000000b6', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info',
     '{"deploy_env":"production","recorder":"v1"}', now() - interval '5 minutes'),
    ('5c0e0000-0000-4000-8000-0000000000b6', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info',
     '{"deploy_env":"preview","preview_host":true,"recorder":"v1"}', now() - interval '4 minutes')
  returning id)
update public.signup_completed_cutover c
   set recorder_row_ids = array(select unnest(c.recorder_row_ids) union select id from ins order by 1);

-- (part 2: the migration file runs here)
