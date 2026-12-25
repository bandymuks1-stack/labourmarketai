-- =====================================================================
-- Regression test for 20261208190000_signup_completed_once_per_account.
--
-- Runs ONLY on a throwaway local database (the isolated CI job,
-- .github/workflows/signup-isolated.yml): `psql -v ON_ERROR_STOP=1 -f`.
-- Every row it writes is synthetic (fixed test ids, `@local.test` addresses,
-- and one `qa.*@labourmarket.ai` QA address for the synthetic-account case)
-- and the whole run is one transaction that is ROLLED BACK at the end, so
-- nothing it writes survives. Never point this at production.
--
-- Each case raises 'FAIL <case>: …' when the database behaves wrongly; the
-- first failure stops the run (ON_ERROR_STOP) and fails the CI step.
-- =====================================================================

begin;

-- THE CUTOVER of this run: 25 days ago (inside this transaction only). The
-- stack applied the migration seconds before, but the later-visit repair
-- cases below (onboarded 2 and 20 days ago) model an account onboarded AFTER
-- the cutover, and b9 (onboarded 30 days ago) one onboarded BEFORE it. The
-- recorder answers 'skipped' for an onboarding before the cutover (C29).
update public.signup_completed_cutover set cutover_at = now() - interval '25 days';

-- ── Synthetic accounts ────────────────────────────────────────────────
--   …a1 Google sign-up, onboarded now           (the normal case)
--   …a2 e-mail sign-up, never onboarded
--   …a3 e-mail sign-up, onboarded 31 days ago   (outside the 30-day window)
--   …a4 e-mail, onboarded now, already counted by the old browser path
--   …a5 unknown provider, onboarded now
--   …a6 e-mail sign-up, onboarded 2 days ago    (the later-visit repair)
--   …a7 e-mail, onboarded now                   (attribution fill)
--   …a8 e-mail, onboarded now                   (account campaign wins)
--   …a9 e-mail, onboarded now                   (preview, then production)
--   …b9 e-mail, onboarded 30 days ago, THREE legacy browser rows (readers)
--   …c1 e-mail, NEVER onboarded, one legacy browser row (arrival only)
--   …c2 e-mail, onboarded now                   (metadata allowlist)
--   …c3 e-mail, onboarded now                   (server-only environment setting)
--   …d1 SYNTHETIC (app_metadata.qa_synthetic), onboarded now, a canonical row
--   …d2 SYNTHETIC (qa.*@labourmarket.ai), onboarded 3 days ago, a legacy row
--   …d3 e-mail, onboarded now, a legacy ARRIVAL row 10 days ago (canonical wins)
--   …c4 e-mail, onboarded 20 days ago           (the 30-day later-visit repair)
--   …c5 e-mail, onboarded now                   (route template: no token stored)
--   …c6 e-mail, NEVER onboarded, a canonical-labelled row (a client's claim)
--   …c7 e-mail, a platform admin (active_role), for the admin-only reader
--   …c8 e-mail, a legacy ARRIVAL row 2 days ago, onboarded now (AFTER the
--       cutover) with analytics refused: no canonical row (C28)
--   …e2 e-mail, onboarded now                   (a caller campaign is
--       never replaced by account metadata added later, C30)
--   …e3 e-mail, onboarded now                   (account campaign A kept
--       when the account metadata later changes to B, C39)
--   …f1 e-mail, onboarded 25 days 1 hour ago (BEFORE the cutover, inside
--       the 2-hour gap window), only a PREVIEW legacy row: no countable
--       production legacy row (C29b)
--   …fa e-mail, onboarded 28 days ago (BEFORE the cutover, OUTSIDE the
--       2-hour gap window), no row at all: skipped (C29c)
--   …f2 e-mail, onboarded now, wizard rows only from a preview: NOT
--       evidence, the request's environment decides (C31)
--   …f3 e-mail, onboarded now                   (campaign fill byte cap, C32)
--   …f4 e-mail, onboarded 1 s before the cutover, no row at all (C29b)
--   …f5 e-mail, onboarded now, wizard finished on a PREVIEW (its rows are
--       not evidence): a preview repair is skipped, a production one
--       records (C33)
--   …f6 e-mail, onboarded now: the immediate write from a preview, then a
--       production repair answers exists (C33)
--   …f7 e-mail, onboarded now                   (later-visit repair row, C34)
--   …f8 e-mail, onboarded now                   (final byte cap, campaign, C35)
--   …f9 e-mail, onboarded now                   (final byte cap, server keys, C35)
--   …ab..ae e-mail, created 3 days ago, onboarded 2 days ago (a REPAIR never
--       reads the account metadata; only an in-window first touch, C40)
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
select '00000000-0000-0000-0000-000000000000',
       ('5c0e0000-0000-4000-8000-0000000000' || n)::uuid,
       'authenticated', 'authenticated', 'signup-once.' || n || '@local.test', '',
       now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
       '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false
  from unnest(array['a1','a2','a3','a4','a5','a6','a7','a8','a9','b9','c1','c2','c3','c4','c5','c6','c7','c8','d3','e2','e3','f1','f2','f3','f4','f5','f6','f7','f8','f9','fa','ab','ac','ad','ae']) as n;
-- The two synthetic QA identities, by marker and by address (isSyntheticViewer).
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
values
  ('00000000-0000-0000-0000-000000000000', '5c0e0000-0000-4000-8000-0000000000d1',
   'authenticated', 'authenticated', 'signup-once.d1@local.test', '', now(), now(), now(),
   '{"provider":"email","providers":["email"],"qa_synthetic":true}'::jsonb,
   '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false),
  ('00000000-0000-0000-0000-000000000000', '5c0e0000-0000-4000-8000-0000000000d2',
   'authenticated', 'authenticated', 'qa.walk-d2@labourmarket.ai', '', now(), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false);

-- The sign-up trigger creates the profile shells; make sure they exist.
insert into public.profiles (id, email)
select ('5c0e0000-0000-4000-8000-0000000000' || n)::uuid, 'signup-once.' || n || '@local.test'
  from unnest(array['a1','a2','a3','a4','a5','a6','a7','a8','a9','b9','c1','c2','c3','c4','c5','c6','c7','c8','d1','d3','e2','e3','f1','f2','f3','f4','f5','f6','f7','f8','f9','fa','ab','ac','ad','ae']) as n
on conflict (id) do nothing;
insert into public.profiles (id, email)
values ('5c0e0000-0000-4000-8000-0000000000d2', 'qa.walk-d2@labourmarket.ai')
on conflict (id) do nothing;

-- First identities: the oldest one decides the surface label.
insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at)
select gen_random_uuid(), ('5c0e0000-0000-4000-8000-0000000000' || n)::uuid,
       '5c0e0000-0000-4000-8000-0000000000' || n, 'email',
       jsonb_build_object('sub', '5c0e0000-0000-4000-8000-0000000000' || n), now(), now(), now()
  from unnest(array['a2','a3','a4','a6','a7','a8','a9','b9','c1','c2','c3','c4','c5','c6','c8','d1','d2','d3','e2','e3','f1','f2','f3','f4','f5','f6','f7','f8','f9','fa','ab','ac','ad','ae']) as n;
insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at)
values
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a1', 'g-1', 'google',
   '{"sub":"g-1"}'::jsonb, now() - interval '2 minutes', now(), now()),
  -- a later e-mail identity on the same account must not change the label
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a1', '5c0e0000-0000-4000-8000-0000000000a1', 'email',
   '{"sub":"5c0e0000-0000-4000-8000-0000000000a1"}'::jsonb, now(), now(), now()),
  (gen_random_uuid(), '5c0e0000-0000-4000-8000-0000000000a5', 'x-5', 'some_future_provider',
   '{"sub":"x-5"}'::jsonb, now(), now(), now());

update public.profiles set onboarded_at = now()
 where id in ('5c0e0000-0000-4000-8000-0000000000a1', '5c0e0000-0000-4000-8000-0000000000a4',
              '5c0e0000-0000-4000-8000-0000000000a5', '5c0e0000-0000-4000-8000-0000000000a7',
              '5c0e0000-0000-4000-8000-0000000000a8', '5c0e0000-0000-4000-8000-0000000000a9',
              '5c0e0000-0000-4000-8000-0000000000c2', '5c0e0000-0000-4000-8000-0000000000c3',
              '5c0e0000-0000-4000-8000-0000000000d1', '5c0e0000-0000-4000-8000-0000000000d3',
              '5c0e0000-0000-4000-8000-0000000000c5', '5c0e0000-0000-4000-8000-0000000000c8',
              '5c0e0000-0000-4000-8000-0000000000e2', '5c0e0000-0000-4000-8000-0000000000e3',
              '5c0e0000-0000-4000-8000-0000000000f2',
              '5c0e0000-0000-4000-8000-0000000000f3', '5c0e0000-0000-4000-8000-0000000000f5',
              '5c0e0000-0000-4000-8000-0000000000f6', '5c0e0000-0000-4000-8000-0000000000f7',
              '5c0e0000-0000-4000-8000-0000000000f8', '5c0e0000-0000-4000-8000-0000000000f9');
update auth.users set created_at = now() - interval '3 days'
 where id in ('5c0e0000-0000-4000-8000-0000000000ab', '5c0e0000-0000-4000-8000-0000000000ac',
              '5c0e0000-0000-4000-8000-0000000000ad', '5c0e0000-0000-4000-8000-0000000000ae');
update public.profiles set onboarded_at = now() - interval '2 days'
 where id in ('5c0e0000-0000-4000-8000-0000000000ab', '5c0e0000-0000-4000-8000-0000000000ac',
              '5c0e0000-0000-4000-8000-0000000000ad', '5c0e0000-0000-4000-8000-0000000000ae');
update public.profiles set onboarded_at = now() - interval '25 days 1 hour'
 where id = '5c0e0000-0000-4000-8000-0000000000f1';
update public.profiles set onboarded_at = now() - interval '28 days'
 where id = '5c0e0000-0000-4000-8000-0000000000fa';
update public.profiles set onboarded_at = now() - interval '3 days'
 where id = '5c0e0000-0000-4000-8000-0000000000d2';
update public.profiles set onboarded_at = now() - interval '31 days'
 where id = '5c0e0000-0000-4000-8000-0000000000a3';
update public.profiles set onboarded_at = now() - interval '20 days'
 where id = '5c0e0000-0000-4000-8000-0000000000c4';
update public.profiles set onboarded_at = now() - interval '2 days'
 where id = '5c0e0000-0000-4000-8000-0000000000a6';
update public.profiles set onboarded_at = now() - interval '30 days'
 where id = '5c0e0000-0000-4000-8000-0000000000b9';
update public.profiles set onboarded_at = null
 where id in ('5c0e0000-0000-4000-8000-0000000000a2', '5c0e0000-0000-4000-8000-0000000000c1',
              '5c0e0000-0000-4000-8000-0000000000c6');

-- Rows the old browser path wrote before this migration (no trigger then).
set local session_replication_role = replica;
insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata, created_at)
values
  ('5c0e0000-0000-4000-8000-0000000000a4', 'legacy-tab-session', '/onboarding', 'en',
   'signup_completed', 'info', '{"surface":"email"}'::jsonb, now() - interval '1 hour'),
  -- …b9: the same registration three times (two tabs and a reload).
  ('5c0e0000-0000-4000-8000-0000000000b9', 'legacy-tab-1', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '3 days'),
  ('5c0e0000-0000-4000-8000-0000000000b9', 'legacy-tab-2', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '2 days'),
  ('5c0e0000-0000-4000-8000-0000000000b9', 'legacy-tab-2', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '1 day'),
  -- …c1: arrived at onboarding (the old browser event fired) and never finished.
  ('5c0e0000-0000-4000-8000-0000000000c1', 'legacy-arrival', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '2 days'),
  -- …b9: a relabelled duplicate never counts either.
  ('5c0e0000-0000-4000-8000-0000000000b9', 'server:signup:dup', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '20 days'),
  -- …d3: arrived at onboarding 10 days ago (old browser event), finished now.
  ('5c0e0000-0000-4000-8000-0000000000d3', 'legacy-arrival-d3', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '10 days'),
  -- …d1 / d2: synthetic QA accounts with a countable-looking row each.
  ('5c0e0000-0000-4000-8000-0000000000d1', 'server:signup', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now()),
  ('5c0e0000-0000-4000-8000-0000000000d2', 'legacy-tab-d2', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '3 days'),
  -- …c8: arrived at onboarding 2 days ago (old browser event, before the
  --      cutover); finishes now, after it, with analytics refused.
  ('5c0e0000-0000-4000-8000-0000000000c8', 'legacy-arrival-c8', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '2 days'),
  -- …c6: a canonical LABEL on an account that never finished onboarding
  --      (what a client could write before the cutover; Codex P1).
  ('5c0e0000-0000-4000-8000-0000000000c6', 'server:signup', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '1 day'),
  -- …f1: a legacy row written on a PREVIEW only (not countable in production).
  ('5c0e0000-0000-4000-8000-0000000000f1', 'legacy-preview-f1', '/onboarding', 'en',
   'signup_completed', 'info', '{"deploy_env":"preview","preview_host":true}'::jsonb, now() - interval '26 days'),
  -- …f2: the onboarding evidence of a preview onboarding (wizard rows
  --      stamped by the preview deployment).
  ('5c0e0000-0000-4000-8000-0000000000f2', 'preview-wizard-f2', '/onboarding', 'en',
   'onboarding_started', 'info', '{"deploy_env":"preview","preview_host":true}'::jsonb, now() - interval '5 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000f2', 'preview-wizard-f2', '/onboarding', 'en',
   'onboarding_step_profile_completed', 'info', '{"deploy_env":"preview"}'::jsonb, now() - interval '1 minute'),
  -- …f5: started on production, finished on a preview (the completion row
  --      is the preview's; a later production step row must not outweigh it).
  ('5c0e0000-0000-4000-8000-0000000000f5', 'prod-wizard-f5', '/onboarding', 'en',
   'onboarding_started', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '10 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000f5', 'preview-wizard-f5', '/onboarding', 'en',
   'onboarding_completed', 'info', '{"deploy_env":"preview","preview_host":true}'::jsonb, now() - interval '5 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000f5', 'prod-wizard-f5b', '/onboarding', 'en',
   'onboarding_step_role_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '1 minute'),
  -- …f6: started on a preview, finished on production.
  ('5c0e0000-0000-4000-8000-0000000000f6', 'preview-wizard-f6', '/onboarding', 'en',
   'onboarding_started', 'info', '{"deploy_env":"preview","preview_host":true}'::jsonb, now() - interval '10 minutes'),
  ('5c0e0000-0000-4000-8000-0000000000f6', 'prod-wizard-f6', '/onboarding', 'en',
   'onboarding_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '5 minutes');
set local session_replication_role = origin;

-- ── Helpers: the person's own session (RLS applies) ───────────────────
-- A direct table insert (what a client could try), back-dated.
create or replace function pg_temp.insert_as(p_uid uuid, p_event text, p_session text, p_meta jsonb,
                                             p_role text default 'authenticated')
returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', p_role)::text, true);
  execute format('set local role %I', p_role);
  begin
    insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata, created_at)
    values (p_uid, p_session, '/onboarding', 'en', p_event, 'info', p_meta, now() - interval '20 days');
  exception when others then
    execute 'reset role';
    return sqlstate || ' ' || sqlerrm;
  end;
  execute 'reset role';
  return 'ok';
end $$;

-- The recorder, called as the signed-in person. A call that is not a
-- repair carries the completing request's mark (`completed_now`, what the
-- onboarding action sends when its request completed onboarding) unless the
-- case states the mark itself (C42: a stale tab sends none).
create or replace function pg_temp.record_as(p_uid uuid, p_consent text, p_meta jsonb,
                                             p_attr jsonb default null, p_route text default '/onboarding')
returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', 'authenticated')::text
         else json_build_object('sub', p_uid, 'role', 'authenticated')::text end, true);
  execute 'set local role authenticated';
  begin
    v := public.record_signup_completed_v1(p_consent, p_route, 'en', 'test@local',
           case when jsonb_typeof(p_meta) = 'object' and not (p_meta ? 'repaired') and not (p_meta ? 'completed_now')
                then p_meta || '{"completed_now":true}'::jsonb else p_meta end,
           p_attr);
  exception when others then
    execute 'reset role';
    return sqlstate || ' ' || sqlerrm;
  end;
  execute 'reset role';
  return v;
end $$;

create or replace function pg_temp.rows_of(p_uid uuid) returns int language sql as $$
  select count(*)::int from public.pilot_events
   where profile_id = p_uid and event_name = 'signup_completed' $$;

-- THE READING (the migration's header and ops_product_metrics_v1): one per
-- ONBOARDED account, synthetic QA accounts excluded; an account WITH a
-- canonical production row counts at that row (its legacy rows ignored), an
-- account WITHOUT one, through a legacy production row, at its onboarded_at
-- (the completion, Codex P3 2026-12-05), only when its onboarding completed
-- before the recorded cutover (Codex P2).
create or replace function pg_temp.first_counted() returns table (profile_id uuid, first_at timestamptz)
language sql as $$
  select f.profile_id, f.first_at from (
    select sc.profile_id,
           coalesce(min(sc.created_at) filter (where sc.session_id = 'server:signup'),
                    min(op.onboarded_at) filter (where sc.session_id not like 'server:signup%'
                      and op.onboarded_at < (select co.cutover_at from public.signup_completed_cutover co))) as first_at
      from public.pilot_events sc
      join public.profiles op on op.id = sc.profile_id and op.onboarded_at is not null
     where sc.event_name = 'signup_completed'
       and public.pilot_event_environment_v1(sc.metadata) = 'production'
       and not exists (select 1 from auth.users su where su.id = sc.profile_id
                         and public.is_synthetic_qa_account_v1(su.email, su.raw_app_meta_data))
     group by sc.profile_id) f
   where f.first_at is not null $$;

-- ── C1. Onboarded now: recorded once; server label, server time, surface ─
do $$
declare v_res text; v_row record;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a1', 'granted',
                             '{"surface":"email","utm_source":"newsletter","deploy_env":"production"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C1: %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a1') <> 1 then raise exception 'FAIL C1: row count'; end if;
  select * into v_row from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a1' and event_name = 'signup_completed';
  if v_row.session_id <> 'server:signup' then raise exception 'FAIL C1: session_id %', v_row.session_id; end if;
  if v_row.created_at <> (select onboarded_at from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000a1') then
    raise exception 'FAIL C1: created_at is not the completion (onboarded_at)';
  end if;
  if v_row.metadata ->> 'surface' is distinct from 'google' then
    raise exception 'FAIL C1: surface % (first identity is google)', v_row.metadata ->> 'surface';
  end if;
  if v_row.metadata ->> 'utm_source' is distinct from 'newsletter' then raise exception 'FAIL C1: metadata dropped'; end if;
  raise notice 'PASS C1 recorded once: server:signup, dated at onboarded_at, surface from the first identity';
end $$;

-- ── C2. The same account again (reload, other browser, consent again) ─
do $$
declare v_res text;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a1', 'granted', '{}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C2: second call answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a1') <> 1 then raise exception 'FAIL C2: row count'; end if;
  raise notice 'PASS C2 second call: exists, still one row';
end $$;

-- ── C3. Not onboarded / C4. outside the window / C5. legacy row ───────
do $$
declare v_res text;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a2', 'granted', '{}'::jsonb);
  if v_res <> 'not_onboarded' then raise exception 'FAIL C3: %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a3', 'granted', '{}'::jsonb);
  if v_res <> 'refused' then raise exception 'FAIL C4: %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a2') + pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a3') <> 0 then
    raise exception 'FAIL C3-C4: a row was written';
  end if;
  -- C5 (Codex P2 #3): a legacy browser row (arrival) is NOT canonical and
  -- never blocks the completion; the account still counts once.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a4', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C5: legacy row blocked the completion: %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a4') <> 2
     or (select count(*) from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000a4'
           and session_id = 'server:signup') <> 1 then
    raise exception 'FAIL C5: rows';
  end if;
  if (select count(*) from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000a4') <> 1 then
    raise exception 'FAIL C5: the account does not count exactly once';
  end if;
  raise notice 'PASS C3 not onboarded, C4 old onboarding: nothing written; C5 legacy row does not block, counted once';
end $$;

-- ── C6. Unknown provider: recorded, no surface label (caller's dropped) ─
do $$
declare v_res text; v_meta jsonb;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a5', 'granted', '{"surface":"google"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C6: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a5' and event_name = 'signup_completed';
  if v_meta ? 'surface' then raise exception 'FAIL C6: surface kept: %', v_meta; end if;
  raise notice 'PASS C6 unknown provider: no surface label';
end $$;

-- ── C7. No explicit yes: skipped, nothing written ─────────────────────
do $$
declare v_res text; v_c text;
begin
  foreach v_c in array array['refused', 'none', 'GRANTED', ''] loop
    v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a6', v_c, '{}'::jsonb);
    if v_res <> 'skipped' then raise exception 'FAIL C7: consent % answered %', v_c, v_res; end if;
  end loop;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a6', null, '{}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C7: null consent answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a6') <> 0 then raise exception 'FAIL C7: a row was written'; end if;
  raise notice 'PASS C7 no consent: skipped, no row';
end $$;

-- ── C8. A CLIENT INSERT never becomes canonical (Codex P2 #1) ─────────
--   Own account, eligible (a6), the canonical session id, a back-dated
--   created_at: authenticated, anon, service_role and a direct session are
--   all refused, and nothing is written.
do $$
declare v_res text; v_role text; v_ok boolean;
begin
  foreach v_role in array array['authenticated', 'anon', 'service_role'] loop
    v_res := pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a6', 'signup_completed',
                               'server:signup', '{}'::jsonb, v_role);
    if v_res <> 'P0001 signup_completed_refused' and v_res not like '42501 %' then
      raise exception 'FAIL C8: % direct insert answered %', v_role, v_res;
    end if;
  end loop;
  v_ok := false;
  begin
    insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result)
    values ('5c0e0000-0000-4000-8000-0000000000a6', 'server:signup', '/', 'en', 'signup_completed', 'info');
  exception when others then
    if sqlstate = 'P0001' and sqlerrm = 'signup_completed_refused' then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'FAIL C8: a direct (owner) insert without the recorder was accepted'; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a6') <> 0 then raise exception 'FAIL C8: a row was written'; end if;
  if pg_temp.insert_as('5c0e0000-0000-4000-8000-0000000000a2', 'page_view', 's', '{}'::jsonb) <> 'ok' then
    raise exception 'FAIL C8: an ordinary event was refused';
  end if;
  raise notice 'PASS C8 client / anon / service_role / direct inserts refused; other events unchanged';
end $$;

-- ── C9. The index alone holds when two writes race past the check ─────
do $$
declare v_ok boolean := false;
begin
  set local session_replication_role = replica;  -- no trigger: the index decides
  begin
    insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata)
    values ('5c0e0000-0000-4000-8000-0000000000a1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info',
            '{"deploy_env":"production"}'::jsonb);
  exception when unique_violation then v_ok := true;
  end;
  set local session_replication_role = origin;
  if not v_ok then raise exception 'FAIL C9: the unique index let a second canonical row in'; end if;
  -- ONE PER ACCOUNT (coordinator decision 2026-12-05): a canonical row of
  -- ANOTHER environment is refused by the index too.
  v_ok := false;
  set local session_replication_role = replica;
  begin
    insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata)
    values ('5c0e0000-0000-4000-8000-0000000000a1', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info',
            '{"deploy_env":"preview","preview_host":true}'::jsonb);
  exception when unique_violation then v_ok := true;
  end;
  set local session_replication_role = origin;
  if not v_ok then raise exception 'FAIL C9: the unique index let a second canonical row of another environment in'; end if;
  if (select indnatts from pg_index where indexrelid = 'public.uq_pilot_events_signup_completed_once'::regclass) <> 1
     or (select indexprs from pg_index where indexrelid = 'public.uq_pilot_events_signup_completed_once'::regclass) is not null then
    raise exception 'FAIL C9: the unique index is not on the account alone';
  end if;
  raise notice 'PASS C9 unique index on the account alone rejects a raced second row, in any environment';
end $$;

-- ── C10. Privileges ───────────────────────────────────────────────────
do $$
begin
  if has_function_privilege('anon', 'public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb)', 'execute') then
    raise exception 'FAIL C10: anon may execute the recorder';
  end if;
  if not has_function_privilege('authenticated', 'public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb)', 'execute') then
    raise exception 'FAIL C10: authenticated may not execute the recorder';
  end if;
  if has_function_privilege('anon', 'public.pilot_events_signup_completed_guard()', 'execute')
     or has_function_privilege('authenticated', 'public.pilot_events_signup_completed_guard()', 'execute')
     or has_function_privilege('anon', 'public.pilot_event_environment_v1(jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.pilot_event_environment_v1(jsonb)', 'execute')
     or has_function_privilege('anon', 'public.pilot_event_route_template_v1(text)', 'execute')
     or has_function_privilege('authenticated', 'public.pilot_event_route_template_v1(text)', 'execute') then
    raise exception 'FAIL C10: a client role may execute the guard or the helper';
  end if;
  if not (select prosecdef from pg_proc where oid = 'public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb)'::regprocedure)
     or (select prosecdef from pg_proc where oid = 'public.pilot_events_signup_completed_guard()'::regprocedure) then
    raise exception 'FAIL C10: recorder must be SECURITY DEFINER, the guard SECURITY INVOKER';
  end if;
  raise notice 'PASS C10 recorder: authenticated only; guard and helper: no client role';
end $$;

-- ── C11. NULL caller id (a JWT without sub): refused ──────────────────
do $$
declare v_res text;
begin
  v_res := pg_temp.record_as(null, 'granted', '{}'::jsonb);
  if v_res <> 'refused' then raise exception 'FAIL C11: %', v_res; end if;
  raise notice 'PASS C11 no caller id: refused';
end $$;

-- ── C12. Later-visit repair (2 days): recorded once ───────────────────
do $$
declare v_res text;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a6', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C12: %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a6', 'granted', '{}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C12: second repair answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a6') <> 1 then raise exception 'FAIL C12: row count'; end if;
  -- Codex P2 #4: the repair is dated at the completion, not at the repair.
  if (select created_at from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000a6'
        and event_name = 'signup_completed')
     <> (select onboarded_at from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000a6') then
    raise exception 'FAIL C12: the repaired row is not dated at onboarded_at';
  end if;
  raise notice 'PASS C12 repair inside the 30-day window: exactly one row, dated at onboarded_at (2 days ago)';
end $$;

-- ── C13. Attribution (Codex P2 #6): browser fallback; fill only an empty row ─
do $$
declare v_res text; v_meta jsonb;
begin
  -- Completion without any campaign anywhere.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a7', 'granted', '{"deploy_env":"production"}'::jsonb, '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C13: %', v_res; end if;
  -- The repair brings the browser's first-touch: it fills the empty row,
  -- keeps only the six keys, drops a non-string and an over-long value.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a7', 'granted', '{"deploy_env":"production"}'::jsonb,
    jsonb_build_object('utm_campaign', 'spring', 'utm_medium', 5, 'utm_source', repeat('x', 121),
                       'utm_term', 'typed query', 'email', 'x@y.z'));
  if v_res <> 'attribution_filled' then raise exception 'FAIL C13: fill answered %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a7' and event_name = 'signup_completed';
  if v_meta ->> 'utm_campaign' is distinct from 'spring' or v_meta ?| array['utm_medium', 'utm_source', 'utm_term', 'email'] then
    raise exception 'FAIL C13: filled metadata %', v_meta;
  end if;
  -- A row WITH attribution is never changed.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a7', 'granted', '{}'::jsonb, '{"utm_campaign":"other"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C13: second fill answered %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a7' and event_name = 'signup_completed';
  if v_meta ->> 'utm_campaign' <> 'spring' then raise exception 'FAIL C13: attribution overwritten'; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a7') <> 1 then raise exception 'FAIL C13: row count'; end if;
  -- No consent: no fill either.
  if pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a7', 'refused', '{}'::jsonb, '{"utm_source":"z"}'::jsonb) <> 'skipped' then
    raise exception 'FAIL C13: a fill without consent';
  end if;
  raise notice 'PASS C13 attribution filled once into an empty row, bounded, never overwritten';
end $$;

-- ── C14. The ACCOUNT's stored campaign wins over everything the caller
--        sends (Codex P5): its metadata campaign keys and the browser's
--        record. Read from auth.users.raw_user_meta_data by the recorder,
--        bounded like the app (control characters and < > removed, trimmed).
do $$
declare v_res text; v_meta jsonb;
begin
  update auth.users
     set raw_user_meta_data = raw_user_meta_data
         || jsonb_build_object('utm_source', '  acct<src>' || chr(9), 'utm_campaign', 'acct-camp',
                               'utm_medium', 7, 'utm_term', 'typed', 'landing_path', '/lt/invite/AbC_tok?x=1')
   where id = '5c0e0000-0000-4000-8000-0000000000a8';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a8', 'granted',
                             '{"utm_source":"forged","utm_content":"forged"}'::jsonb,
                             '{"utm_source":"browser","utm_medium":"b"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C14: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000a8' and event_name = 'signup_completed';
  if v_meta ->> 'utm_source' is distinct from 'acctsrc' or v_meta ->> 'utm_campaign' is distinct from 'acct-camp'
     or v_meta ->> 'landing_path' is distinct from '/lt/invite/[token]'
     or v_meta ->> 'campaign_source' is distinct from 'account'
     or v_meta ?| array['utm_content', 'utm_medium', 'utm_term'] then
    raise exception 'FAIL C14: metadata %', v_meta;
  end if;
  -- A later call with another caller campaign changes nothing (an existing
  -- campaign is never replaced, Codex P2 round 17; C39 for the account's own).
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a8', 'granted',
                             '{"utm_source":"later"}'::jsonb, '{"utm_campaign":"later"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C14: a later caller campaign answered %', v_res; end if;
  if (select metadata ->> 'utm_source' from public.pilot_events
       where profile_id = '5c0e0000-0000-4000-8000-0000000000a8' and event_name = 'signup_completed') <> 'acctsrc' then
    raise exception 'FAIL C14: an account campaign was overwritten';
  end if;
  raise notice 'PASS C14 the account''s stored campaign wins over the caller''s metadata and the browser''s record';
end $$;

-- ── C15. Environment (Codex P2 #3, round 12; coordinator 2026-12-05): ONE
--        canonical row per account in any environment. A later-visit REPAIR
--        from a preview request writes nothing ('skipped'); the immediate
--        write from a preview records a preview row, which then answers
--        'exists' to a production call (a production repair included) and
--        nothing is written; the same the other way round.
do $$
declare v_res text;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a9', 'granted', '{"deploy_env":"preview","repaired":true}'::jsonb,
                             '{"utm_source":"preview-repair"}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C15: a preview repair answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a9') <> 0 then raise exception 'FAIL C15: a preview repair wrote a row'; end if;
  perform set_config('lm.deploy_env', 'preview', true);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a9', 'granted', '{"repaired":true}'::jsonb);
  perform set_config('lm.deploy_env', '', true);
  if v_res <> 'skipped' then raise exception 'FAIL C15: a repair under the server preview setting answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a9') <> 0 then raise exception 'FAIL C15: a preview repair wrote a row'; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a9', 'granted', '{"deploy_env":"preview"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C15: preview %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a9', 'granted', '{"deploy_env":"production","preview_host":true}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C15: a second non-production row %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a9', 'granted', '{"deploy_env":"production"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C15: production after a preview row answered %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a9', 'granted', '{"repaired":true}'::jsonb,
                             '{"utm_source":"repair"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C15: a production repair after a preview row answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a9') <> 1 then raise exception 'FAIL C15: row count'; end if;
  if exists (select 1 from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000a9'
               and event_name = 'signup_completed' and metadata ? 'utm_source') then
    raise exception 'FAIL C15: the cross-environment call filled the preview row';
  end if;
  -- The other way round: a1 has its production row (C1); a preview call writes nothing.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a1', 'granted', '{"deploy_env":"preview"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C15: preview after a production row answered %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a1', 'granted', '{"deploy_env":"preview","repaired":true}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C15: a preview repair after a production row answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000a1') <> 1 then raise exception 'FAIL C15: a1 row count'; end if;
  raise notice 'PASS C15 one canonical row per account: a preview repair is skipped; another environment answers exists and writes nothing';
end $$;

-- ── C17. METADATA IS REBUILT BY THE RECORDER (Codex P2 #2) ────────────
--   A direct RPC caller sends junk: only the app's allowlisted keys survive,
--   scalars only, strings ≤ 200, `resolution` a closed set; `surface`,
--   `deploy_env` and `preview_host` are decided by the server.
do $$
declare v_res text; v_meta jsonb;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000c2', 'granted',
    jsonb_build_object(
      'utm_campaign', repeat('c', 250),            -- trimmed to 200
      'step', 'profile',                            -- allowlisted, kept
      'candidate_count', 3,                         -- number, kept
      'success', true,                              -- boolean, kept
      'email', 'person@example.org',                -- not allowlisted
      'full_name', 'Somebody',                      -- not allowlisted
      'intent', jsonb_build_object('nested', 1),    -- nested: dropped
      'trace', jsonb_build_array(1, 2),             -- array: dropped
      'resolution', 'made-up',                      -- outside the closed set
      'surface', 'facebook',                        -- server decides
      'organization_id', '5c0e0000-0000-4000-8000-0000000000ff', -- never from a caller
      'org_role', 'owner',                          -- never from a caller
      'billing_subject', 'organization',            -- never from a caller
      'utm_term', 'my own search words',            -- outside the documented keys (Codex P2, 2026-12-05)
      'deploy_env', 'production'));
  if v_res <> 'recorded' then raise exception 'FAIL C17: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000c2' and event_name = 'signup_completed';
  if length(v_meta ->> 'utm_campaign') <> 200 or v_meta ->> 'step' <> 'profile'
     or (v_meta ->> 'candidate_count')::int <> 3 or (v_meta ->> 'success')::boolean is not true then
    raise exception 'FAIL C17: allowlisted values lost: %', v_meta;
  end if;
  if v_meta ?| array['email', 'full_name', 'intent', 'trace', 'resolution', 'preview_host',
                     'organization_id', 'org_role', 'billing_subject', 'utm_term'] then
    raise exception 'FAIL C17: a key outside the allowlist survived: %', v_meta;
  end if;
  if v_meta ->> 'surface' is distinct from 'email' or v_meta ->> 'deploy_env' <> 'production' then
    raise exception 'FAIL C17: server keys not decided by the server: %', v_meta;
  end if;
  if v_meta::text like '%search words%' then
    raise exception 'FAIL C17: the caller''s utm_term value was stored: %', v_meta;
  end if;
  raise notice 'PASS C17 metadata rebuilt from the allowlist; junk, nested, server, organization and utm_term keys stripped';
end $$;

-- ── C18. ENVIRONMENT is one-way; the server-only setting wins ─────────
--   With `lm.deploy_env = preview` (a database / role setting a client
--   cannot set through the API) a caller claiming production still lands
--   outside production, and the stored deploy_env is the decided word.
do $$
declare v_res text; v_meta jsonb;
begin
  perform set_config('lm.deploy_env', 'preview', true);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000c3', 'granted', '{"deploy_env":"production"}'::jsonb);
  perform set_config('lm.deploy_env', '', true);
  if v_res <> 'recorded' then raise exception 'FAIL C18: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000c3' and event_name = 'signup_completed';
  if public.pilot_event_environment_v1(v_meta) <> 'non_production' or v_meta ->> 'deploy_env' <> 'preview' then
    raise exception 'FAIL C18: the caller marked production over the server setting: %', v_meta;
  end if;
  -- An unknown caller word is not a marker; a closed-set one is stored as is.
  if exists (select 1 from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000a9'
               and session_id = 'server:signup' and metadata ->> 'deploy_env' not in ('production', 'preview', 'local')) then
    raise exception 'FAIL C18: a stored deploy_env outside the closed set';
  end if;
  raise notice 'PASS C18 environment one-way: the server-only setting keeps a production claim out of production';
end $$;

-- ── C20. SYNTHETIC QA accounts never count (Codex P2) ─────────────────
--   The recorder skips them (marker or address) and writes nothing; the
--   readers exclude the rows they already have.
do $$
declare v_res text;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000d1', 'granted', '{}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C20: qa_synthetic account answered %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000d2', 'granted', '{}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C20: qa.* address answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000d1') <> 1
     or pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000d2') <> 1 then
    raise exception 'FAIL C20: the recorder wrote a synthetic row';
  end if;
  if exists (select 1 from pg_temp.first_counted()
              where profile_id in ('5c0e0000-0000-4000-8000-0000000000d1', '5c0e0000-0000-4000-8000-0000000000d2')) then
    raise exception 'FAIL C20: a synthetic account counts';
  end if;
  -- The rule itself: the app's isSyntheticViewer, case-insensitive.
  if not public.is_synthetic_qa_account_v1('QA.Walk@LabourMarket.ai', '{}'::jsonb)
     or not public.is_synthetic_qa_account_v1('someone@local.test', '{"qa_synthetic":true}'::jsonb)
     or public.is_synthetic_qa_account_v1('someone@local.test', '{"qa_synthetic":"true"}'::jsonb)
     or public.is_synthetic_qa_account_v1('worker.qa@labourmarket.ai', '{}'::jsonb)
     -- The dots are literal (Codex P3): not 'qa' + any character, not any
     -- character in place of the domain's dot.
     or public.is_synthetic_qa_account_v1('qatar@labourmarket.ai', '{}'::jsonb)
     or public.is_synthetic_qa_account_v1('qa-x@labourmarket.ai', '{}'::jsonb)
     or public.is_synthetic_qa_account_v1('qa.walk@labourmarketxai', '{}'::jsonb)
     or public.is_synthetic_qa_account_v1(null, null) then
    raise exception 'FAIL C20: is_synthetic_qa_account_v1 differs from the app rule';
  end if;
  if has_function_privilege('anon', 'public.is_synthetic_qa_account_v1(text, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.is_synthetic_qa_account_v1(text, jsonb)', 'execute') then
    raise exception 'FAIL C20: a client role may execute the synthetic helper';
  end if;
  raise notice 'PASS C20 synthetic QA accounts: recorder skips, readers exclude';
end $$;

-- ── C21. A canonical row wins over an earlier legacy arrival (Codex P2) ─
--   d3 arrived 10 days ago (legacy row, outside the 7-day window) and
--   finished now: the completion is counted, at the canonical row.
do $$
declare v_res text; v_at timestamptz;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000d3', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C21: %', v_res; end if;
  select first_at into v_at from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000d3';
  if v_at is distinct from (select onboarded_at from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000d3') then
    raise exception 'FAIL C21: counted at % (want the canonical row at onboarded_at)', v_at;
  end if;
  if v_at <= now() - interval '7 days' then raise exception 'FAIL C21: the legacy arrival hid the completion'; end if;
  raise notice 'PASS C21 canonical row counted, the earlier legacy arrival ignored';
end $$;

-- ── C22. The 30-day later-visit repair (Codex P1: the deploy gap) ─────
--   c4 finished onboarding 20 days ago (e.g. in the gap between the app
--   deploy and this migration) and returns now: recorded once, dated at the
--   completion; 31 days (a3, C4) stays refused.
do $$
declare v_res text;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000c4', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C22: a 20-day repair answered %', v_res; end if;
  if (select created_at from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000c4'
        and event_name = 'signup_completed')
     <> (select onboarded_at from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000c4') then
    raise exception 'FAIL C22: the 20-day repair is not dated at onboarded_at (the trigger clamp)';
  end if;
  if pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000c4', 'granted', '{}'::jsonb) <> 'exists' then
    raise exception 'FAIL C22: a second 20-day repair wrote again';
  end if;
  raise notice 'PASS C22 30-day repair: recorded once, dated at the completion 20 days ago';
end $$;

-- ── C24. ROUTE TEMPLATE (Codex P2): a full invitation URL never stores its
--   token; the path only, no query string or fragment. The same cases as
--   lib/telemetry/signup-completed.test.ts (signupRouteTemplate).
do $$
declare v_res text; v_route text; v_case record;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000c5', 'granted', '{}'::jsonb, null,
                             'https://labourmarket.ai/lt/invite/Zx81kQ_tok3n?ref=mail#top');
  if v_res <> 'recorded' then raise exception 'FAIL C24: %', v_res; end if;
  select route into v_route from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000c5' and event_name = 'signup_completed';
  if v_route <> '/lt/invite/[token]' then raise exception 'FAIL C24: stored route %', v_route; end if;
  for v_case in
    select * from (values
      ('https://labourmarket.ai/lt/invite/Zx81kQ_tok3n?ref=mail#top', '/lt/invite/[token]'),
      ('/invite/abc123/accept', '/invite/[token]'),
      ('/en/invite/abc', '/en/invite/[token]'),
      ('/auth/callback?code=s3cr3t&next=%2Finvite%2Ftok', '/auth/callback'),
      ('/lt/auth/reset-password/Ab12_x9', '/lt/auth/reset-password/[token]'),
      ('/auth/confirm', '/auth/confirm'),
      ('/onboarding?next=%2Finvite%2Ftok#x', '/onboarding'),
      ('/lt/dashboard/cv', '/lt/dashboard/cv'),
      ('//evil.example/invite/tok', '/invite/[token]'),
      ('//user:pass@evil.example/lt/dashboard', '/lt/dashboard'),
      ('https://user:pass@labourmarket.ai/lt/onboarding', '/lt/onboarding'),
      ('https:/\user:pass@host/lt/cv', '/lt/cv'),
      ('/\user:pass@host/lt/cv', '/lt/cv'),
      ('///user:pass@host/x', '/x'),
      ('mailto:someone@example.test', '/'),
      ('/lt/u/someone@example.test/cv', '/lt/u/[token]'),
      ('', '/'),
      (null, '/')
    ) as t(route_in, route_out)
  loop
    if public.pilot_event_route_template_v1(v_case.route_in) is distinct from v_case.route_out then
      raise exception 'FAIL C24: % -> % (want %)', v_case.route_in,
        public.pilot_event_route_template_v1(v_case.route_in), v_case.route_out;
    end if;
  end loop;
  if length(public.pilot_event_route_template_v1('/' || repeat('a', 300))) <> 240 then
    raise exception 'FAIL C24: the route is not bounded to 240';
  end if;
  raise notice 'PASS C24 route stored as its template: no token, no query string, no fragment';
end $$;

-- ── C25. THE ADMIN SYNTHETIC-ID READER (Codex P2) ──────────────────────
--   signup_completed_synthetic_accounts_v1: a platform admin gets the ids of
--   the synthetic QA accounts among the ids given (marker or address), and
--   nothing else; any other caller gets no row; anon cannot call it.
do $$
declare v_ids uuid[] := array['5c0e0000-0000-4000-8000-0000000000a1', '5c0e0000-0000-4000-8000-0000000000d1',
                              '5c0e0000-0000-4000-8000-0000000000d2', '5c0e0000-0000-4000-8000-0000000000c1']::uuid[];
        v_got uuid[];
begin
  -- c7 becomes a platform admin (no caller id: the grant guard allows the owner script).
  perform set_config('request.jwt.claims', '', true);
  update public.profiles set active_role = 'admin' where id = '5c0e0000-0000-4000-8000-0000000000c7';
  -- As c7 (admin): exactly the two synthetic ids.
  perform set_config('request.jwt.claims',
    json_build_object('sub', '5c0e0000-0000-4000-8000-0000000000c7', 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select array_agg(x order by x) into v_got from public.signup_completed_synthetic_accounts_v1(v_ids) as x;
  execute 'reset role';
  if v_got is distinct from array['5c0e0000-0000-4000-8000-0000000000d1', '5c0e0000-0000-4000-8000-0000000000d2']::uuid[] then
    raise exception 'FAIL C25: the admin got % (want d1, d2)', v_got;
  end if;
  -- As a1 (not an admin): nothing.
  perform set_config('request.jwt.claims',
    json_build_object('sub', '5c0e0000-0000-4000-8000-0000000000a1', 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select array_agg(x) into v_got from public.signup_completed_synthetic_accounts_v1(v_ids) as x;
  execute 'reset role';
  if v_got is not null then raise exception 'FAIL C25: a non-admin got %', v_got; end if;
  if has_function_privilege('anon', 'public.signup_completed_synthetic_accounts_v1(uuid[])', 'execute') then
    raise exception 'FAIL C25: anon may execute the admin reader';
  end if;
  -- (c7 stays an admin until the final rollback; it has no signup row.)
  raise notice 'PASS C25 admin synthetic-id reader: ids of synthetic accounts to an admin, nothing to anyone else';
end $$;

-- ── C16. THE READERS count one per account (Codex P2 #2, #3) ──────────
--   Counted = the canonical row (legacy rows then ignored), else a legacy
--   row of an account that DID finish onboarding; a relabelled duplicate
--   never; a synthetic QA account never; an account that never finished
--   onboarding never, whatever its label. Fixture (production):
--   a1 a4 a5 a6 a7 a8 c2 c5 d3 (canonical) = 9 accounts in 7 days; b9
--   (three legacy rows in the last 3 days, onboarded 30 days ago, before
--   the cutover) counts ONCE, at its completion 30 days ago (Codex P3,
--   2026-12-05), so not in these 7 days; a9 (its one
--   canonical row is the preview one, C15), c1 (legacy row,
--   never onboarded), c6 (a canonical label, never onboarded), c3
--   (non-production), c4 (completion 20 days ago), c8 (a pre-cutover
--   arrival, onboarded after the cutover, no canonical row), d1 and d2
--   (synthetic) do not.
do $$
declare v_7d int; v_b9 int; v_36h int; v_ops jsonb; v_ref int;
begin
  select count(*) into v_7d from pg_temp.first_counted() f
   where f.profile_id::text like '5c0e0000-0000-4000-8000-0000000000%'
     and f.first_at > now() - interval '7 days';
  if v_7d <> 9 then raise exception 'FAIL C16: 7-day accounts % (want 9)', v_7d; end if;
  if exists (select 1 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000c6') then
    raise exception 'FAIL C16: a canonical label on a never-onboarded account counts (Codex P1)';
  end if;
  if exists (select 1 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000c1') then
    raise exception 'FAIL C16: a person who never finished onboarding counts';
  end if;
  select count(*) into v_b9 from pg_temp.first_counted() f
   where f.profile_id = '5c0e0000-0000-4000-8000-0000000000b9';
  if v_b9 <> 1 then raise exception 'FAIL C16: the 3-row duplicate account counts %', v_b9; end if;
  -- b9 counts at its completion: neither its legacy rows (3, 2, 1 days ago)
  -- nor the relabelled duplicate (20 days ago) date it (Codex P3).
  if (select first_at from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000b9')
     is distinct from (select onboarded_at from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000b9') then
    raise exception 'FAIL C16: b9 is not counted at its onboarded_at';
  end if;
  -- Its later legacy rows never make it count in a later window.
  select count(*) into v_36h from pg_temp.first_counted() f
   where f.profile_id = '5c0e0000-0000-4000-8000-0000000000b9' and f.first_at > now() - interval '7 days';
  if v_36h <> 0 then raise exception 'FAIL C16: a legacy arrival row counted in a later window'; end if;
  -- ops_product_metrics_v1 carries the same definition…
  if (select prosrc from pg_proc where oid = 'public.ops_product_metrics_v1()'::regprocedure)
       not like '%coalesce(min(sc.created_at) filter (where sc.session_id = ''server:signup''), min(op.onboarded_at) filter (where sc.session_id not like ''server:signup%%'' and op.onboarded_at < (select co.cutover_at from public.signup_completed_cutover co))) as first_at%'
     or (select prosrc from pg_proc where oid = 'public.ops_product_metrics_v1()'::regprocedure)
       not like '%from public.pilot_events sc join public.profiles op on op.id = sc.profile_id and op.onboarded_at is not null where%'
     or (select prosrc from pg_proc where oid = 'public.ops_product_metrics_v1()'::regprocedure)
       not like '%and not exists (select 1 from auth.users su where su.id = sc.profile_id and public.is_synthetic_qa_account_v1(su.email, su.raw_app_meta_data)) group by sc.profile_id) sc1 where sc1.first_at > now() - interval ''7 days''%' then
    raise exception 'FAIL C16: ops_product_metrics_v1 does not count countable accounts';
  end if;
  -- The definition rides in the SAME response (Codex P2, round 15).
  if (select prosrc from pg_proc where oid = 'public.ops_product_metrics_v1()'::regprocedure)
       not like '%''signup_completed_definition'', ''accounts_v1'',%' then
    raise exception 'FAIL C16: ops_product_metrics_v1 does not carry signup_completed_definition';
  end if;
  -- The signup-health count is in the body, NOT consent-gated (Codex P2, round 16).
  if (select prosrc from pg_proc where oid = 'public.ops_product_metrics_v1()'::regprocedure)
       not like '%''onboarding_completed_7d'', (select count(*) from public.profiles op join auth.users su on su.id = op.id where op.onboarded_at > now() - interval ''7 days''%' then
    raise exception 'FAIL C16: ops_product_metrics_v1 does not carry onboarding_completed_7d';
  end if;
  -- …and, where its sources exist (the full local stack), returns it.
  if to_regclass('public.team_demand_offers') is not null then
    v_ops := public.ops_product_metrics_v1();
    select count(*) into v_ref from pg_temp.first_counted() f where f.first_at > now() - interval '7 days';
    if (v_ops ->> 'signup_completed_7d')::int <> v_ref then
      raise exception 'FAIL C16: ops signup_completed_7d % <> accounts %', v_ops ->> 'signup_completed_7d', v_ref;
    end if;
    if v_ops ->> 'signup_completed_definition' is distinct from 'accounts_v1' then
      raise exception 'FAIL C16: definition %', v_ops ->> 'signup_completed_definition';
    end if;
    -- The signup-health completion count (Codex P2, round 16): every
    -- non-synthetic account onboarded in the window, consent or not.
    select count(*) into v_ref
      from public.profiles op join auth.users su on su.id = op.id
     where op.onboarded_at > now() - interval '7 days'
       and op.onboarded_at <= now() + interval '1 minute'
       and not public.is_synthetic_qa_account_v1(su.email, su.raw_app_meta_data);
    if (v_ops ->> 'onboarding_completed_7d')::int is distinct from v_ref then
      raise exception 'FAIL C16: ops onboarding_completed_7d % <> onboarded accounts %', v_ops ->> 'onboarding_completed_7d', v_ref;
    end if;
  else
    raise notice 'C16: ops_product_metrics_v1 sources absent here; body checked, call skipped';
  end if;
  raise notice 'PASS C16 readers: one per countable account; a non-finisher and a dup never count';
end $$;

-- ── C26. LANDING_PATH (Codex P2): the first-touch path is stored as its
--        template, like the route (one rule after the metadata and the
--        browser's fallback are merged). c5 has a row without any campaign key (C24), so this
--        call fills it ('attribution_filled') with the templated path.
do $$
declare v_res text; v_lp text;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000c5', 'granted',
                             '{"utm_source":"mail","landing_path":"https://labourmarket.ai/lt/invite/Zx81kQ_tok3n?ref=mail#top"}'::jsonb);
  if v_res <> 'attribution_filled' then raise exception 'FAIL C26: %', v_res; end if;
  select metadata ->> 'landing_path' into v_lp from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000c5' and event_name = 'signup_completed';
  if v_lp is distinct from '/lt/invite/[token]' then raise exception 'FAIL C26: stored landing_path %', v_lp; end if;
  raise notice 'PASS C26 landing_path stored as its template, never the token';
end $$;

-- ── C27. THE RECORDER'S MARK (Codex P2): every recorder row carries
--        metadata.recorder = 'v1', stamped by the trigger; a caller cannot
--        send another value (the metadata is rebuilt), and no client insert
--        exists to carry it (C8).
do $$
declare v_res text; v_bad int;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000a1', 'granted', '{"recorder":"forged"}'::jsonb);
  if v_res not in ('exists', 'attribution_filled') then raise exception 'FAIL C27: %', v_res; end if;
  select count(*) into v_bad from public.pilot_events
   where event_name = 'signup_completed' and session_id = 'server:signup'
     and profile_id::text like '5c0e0000-0000-4000-8000-0000000000%'
     and created_at > now() - interval '31 days'
     and metadata -> 'recorder' is distinct from '"v1"'::jsonb
     and id not in (select id from public.pilot_events
                     where profile_id in ('5c0e0000-0000-4000-8000-0000000000d1', '5c0e0000-0000-4000-8000-0000000000c6'));
  if v_bad <> 0 then raise exception 'FAIL C27: % recorder rows without the mark', v_bad; end if;
  if exists (select 1 from public.pilot_events where event_name = 'signup_completed'
               and metadata ->> 'recorder' = 'forged') then
    raise exception 'FAIL C27: a caller''s recorder value was stored';
  end if;
  raise notice 'PASS C27 every recorder row carries the recorder''s mark; a caller cannot set it';
end $$;

-- ── C28. THE CUTOVER (Codex P2): recorded once; a legacy row counts only
--        for an onboarding completed BEFORE it. c8 arrived before the
--        cutover and finished after it with analytics refused: not counted.
--        b9 (onboarded 30 days ago, before it) still counts at its legacy
--        row. No client role reads the cutover; an admin reads its date.
do $$
declare v_rows int; v_at timestamptz; v_seen timestamptz; v_none timestamptz;
begin
  select count(*), min(cutover_at) into v_rows, v_at from public.signup_completed_cutover;
  if v_rows <> 1 or v_at is null or v_at > now() then raise exception 'FAIL C28: cutover rows % at %', v_rows, v_at; end if;
  if (select onboarded_at from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000c8') < v_at then
    raise exception 'FAIL C28 setup: c8 onboarded before the cutover';
  end if;
  if exists (select 1 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000c8') then
    raise exception 'FAIL C28: a pre-cutover arrival counted a post-cutover completion (analytics refused)';
  end if;
  if not exists (select 1 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000b9') then
    raise exception 'FAIL C28: a legacy row of a pre-cutover onboarding no longer counts';
  end if;
  if has_table_privilege('authenticated', 'public.signup_completed_cutover', 'select')
     or has_table_privilege('anon', 'public.signup_completed_cutover', 'select') then
    raise exception 'FAIL C28: a client role may read the cutover table';
  end if;
  if has_function_privilege('anon', 'public.signup_completed_cutover_v1()', 'execute') then
    raise exception 'FAIL C28: anon may execute the cutover reader';
  end if;
  perform set_config('request.jwt.claims',
    json_build_object('sub', '5c0e0000-0000-4000-8000-0000000000c7', 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_seen := public.signup_completed_cutover_v1();
  reset role;
  if v_seen is distinct from v_at then raise exception 'FAIL C28: the admin read % (want %)', v_seen, v_at; end if;
  perform set_config('request.jwt.claims',
    json_build_object('sub', '5c0e0000-0000-4000-8000-0000000000a1', 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_none := public.signup_completed_cutover_v1();
  reset role;
  if v_none is not null then raise exception 'FAIL C28: a non-admin read the cutover'; end if;
  raise notice 'PASS C28 cutover recorded once; legacy rows only for a pre-cutover onboarding; admin-only read';
end $$;

-- ── C29. PRE-CUTOVER ONBOARDING (Codex P2, 2026-12-05): the recorder
--        answers 'skipped' for an account onboarded BEFORE the cutover (b9,
--        30 days ago; the cutover of this run is 25 days ago) and writes
--        nothing, so b9 stays counted at its legacy row (its week never
--        moves). An onboarding AT the cutover is recorded.
do $$
declare v_res text; v_before timestamptz; v_after timestamptz; v_cut timestamptz;
begin
  select first_at into v_before from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000b9';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000b9', 'granted', '{"utm_source":"x"}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C29: a pre-cutover onboarding answered %', v_res; end if;
  if exists (select 1 from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000b9'
               and event_name = 'signup_completed' and session_id = 'server:signup') then
    raise exception 'FAIL C29: a canonical row was written for a pre-cutover onboarding';
  end if;
  select first_at into v_after from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000b9';
  if v_after is distinct from v_before then
    raise exception 'FAIL C29: the reporting date moved from % to %', v_before, v_after;
  end if;
  -- At the cutover (no legacy row): recorded.
  select cutover_at into v_cut from public.signup_completed_cutover;
  update public.profiles set onboarded_at = v_cut where id = '5c0e0000-0000-4000-8000-0000000000c7';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000c7', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C29: an onboarding at the cutover answered %', v_res; end if;
  raise notice 'PASS C29 a pre-cutover onboarding WITH a legacy row is skipped (its week kept); at the cutover recorded';
end $$;

-- ── C29b. PRE-CUTOVER ONBOARDING WITHOUT A LEGACY ROW (Codex P1, round
--         10): it completed in the app-deploy → migration gap (the new app
--         wrote no legacy row, the recorder did not exist yet). It is
--         RECORDED, dated at its onboarded_at, and counted there; a legacy
--         row of ANOTHER environment (f1: preview only) does not represent
--         it in production.
do $$
declare v_res text; v_cut timestamptz; v_at timestamptz; v_ob timestamptz;
begin
  select cutover_at into v_cut from public.signup_completed_cutover;
  -- f1: onboarded 25 days 1 hour ago (before the cutover, inside the
  -- 2-hour gap window), a preview legacy row only.
  select onboarded_at into v_ob from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000f1';
  if v_ob >= v_cut then raise exception 'FAIL C29b setup: f1 onboarded at/after the cutover'; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f1', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then
    raise exception 'FAIL C29b: a pre-cutover onboarding without a production legacy row answered %', v_res;
  end if;
  select created_at into v_at from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000f1' and event_name = 'signup_completed'
     and session_id = 'server:signup';
  if v_at is distinct from v_ob then raise exception 'FAIL C29b: dated % (want onboarded_at %)', v_at, v_ob; end if;
  if not exists (select 1 from pg_temp.first_counted()
                  where profile_id = '5c0e0000-0000-4000-8000-0000000000f1' and first_at = v_ob) then
    raise exception 'FAIL C29b: the gap completion is not counted at its onboarded_at';
  end if;
  -- Once only: a second call is 'exists'.
  if pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f1', 'granted', '{}'::jsonb) <> 'exists' then
    raise exception 'FAIL C29b: a second call was not exists';
  end if;
  -- One second before the cutover, no legacy row at all (f4): recorded too.
  update public.profiles set onboarded_at = v_cut - interval '1 second'
   where id = '5c0e0000-0000-4000-8000-0000000000f4';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f4', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C29b: one second before the cutover, no legacy row, answered %', v_res; end if;
  -- b9 (pre-cutover WITH production legacy rows) stays skipped (C29).
  if pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000b9', 'granted', '{}'::jsonb) <> 'skipped' then
    raise exception 'FAIL C29b: b9 no longer skipped';
  end if;
  raise notice 'PASS C29b a pre-cutover onboarding without a countable legacy row is recorded at onboarded_at (deploy gap kept)';
end $$;

-- ── C29c. THE GAP WINDOW (Codex P2, rounds 12 and 13): the exception of
--         C29b holds only for an onboarding at most 2 HOURS before the
--         cutover. fa (onboarded 28 days ago, 3 days before the cutover, no
--         row at all: finished under the old app with analytics off) is
--         'skipped' and never counted; so is one 1 second outside the
--         window (and one 1 day before, the old window). The window edge
--         itself (exactly 2 hours before) is recorded.
do $$
declare v_res text; v_cut timestamptz;
begin
  select cutover_at into v_cut from public.signup_completed_cutover;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000fa', 'granted', '{"repaired":true}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C29c: an onboarding 3 days before the cutover answered %', v_res; end if;
  update public.profiles set onboarded_at = v_cut - interval '1 day'
   where id = '5c0e0000-0000-4000-8000-0000000000fa';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000fa', 'granted', '{}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C29c: 1 day before the cutover answered %', v_res; end if;
  update public.profiles set onboarded_at = v_cut - interval '2 hours' - interval '1 second'
   where id = '5c0e0000-0000-4000-8000-0000000000fa';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000fa', 'granted', '{}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C29c: 2 hours + 1 s before the cutover answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000fa') <> 0 then raise exception 'FAIL C29c: a row was written'; end if;
  if exists (select 1 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000fa') then
    raise exception 'FAIL C29c: an onboarding outside the gap window counts';
  end if;
  update public.profiles set onboarded_at = v_cut - interval '2 hours'
   where id = '5c0e0000-0000-4000-8000-0000000000fa';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000fa', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C29c: exactly 2 hours before the cutover answered %', v_res; end if;
  raise notice 'PASS C29c the deploy-gap exception is bounded to 2 hours before the cutover; older onboardings are skipped';
end $$;

-- ── C30. A CALLER campaign on the canonical row is NEVER REPLACED, also
--        not by account metadata added after onboarding (Codex P2, round
--        17: the account metadata is user-editable, so it is no evidence
--        of the historical campaign). campaign_source keeps its origin.
do $$
declare v_res text; v_meta jsonb;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000e2', 'granted',
                             '{}'::jsonb, '{"utm_source":"shared-browser","utm_campaign":"someone-else"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C30: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000e2' and event_name = 'signup_completed';
  if v_meta ->> 'campaign_source' is distinct from 'first_touch' or v_meta ->> 'utm_campaign' <> 'someone-else' then
    raise exception 'FAIL C30: caller fallback %', v_meta;
  end if;
  -- Another caller campaign never replaces a caller campaign.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000e2', 'granted', '{"utm_source":"third"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C30: caller over caller answered %', v_res; end if;
  -- The account's own record carries a campaign only AFTER onboarding: a
  -- later call and a later-visit repair both answer exists, the row keeps
  -- the campaign it was written with.
  update auth.users set raw_user_meta_data = raw_user_meta_data || '{"utm_source":"own-ad"}'::jsonb
   where id = '5c0e0000-0000-4000-8000-0000000000e2';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000e2', 'granted', '{"utm_medium":"caller"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C30: later account campaign answered %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000e2', 'granted', '{"repaired":true}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C30: a repair with a later account campaign answered %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000e2' and event_name = 'signup_completed';
  if v_meta ->> 'utm_source' is distinct from 'shared-browser' or v_meta ->> 'utm_campaign' is distinct from 'someone-else'
     or v_meta ->> 'campaign_source' is distinct from 'first_touch'
     or v_meta ? 'utm_medium' or v_meta -> 'recorder' is distinct from '"v1"'::jsonb then
    raise exception 'FAIL C30: a historical campaign was replaced %', v_meta;
  end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000e2') <> 1 then raise exception 'FAIL C30: row count'; end if;
  raise notice 'PASS C30 a caller campaign (first_touch) on the row is never replaced, not by later account metadata either';
end $$;

-- ── C31. STORED ROWS ARE NOT EVIDENCE OF THE ENVIRONMENT (coordinator
--        decision 2026-12-05; Codex P2, round 13): f2's wizard rows all
--        come from a preview deployment, but pilot_events rows are
--        client-writable, so the recorder never reads them. The row takes
--        the environment of THE REQUEST: a production call records a
--        production row (counted); a later preview call answers 'exists'.
do $$
declare v_res text;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f2', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C31: a production call over preview wizard rows answered %', v_res; end if;
  if not exists (select 1 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000f2') then
    raise exception 'FAIL C31: the production row is not counted';
  end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f2', 'granted', '{"deploy_env":"preview"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C31: a preview call after the production row answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000f2') <> 1 then raise exception 'FAIL C31: row count'; end if;
  -- The recorder's body reads no onboarding row of the account.
  if (select prosrc from pg_proc where oid = 'public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb)'::regprocedure)
       ~ '(onboarding_completed|onboarding_started|registration_started)' then
    raise exception 'FAIL C31: the recorder still reads onboarding rows as environment evidence';
  end if;
  raise notice 'PASS C31 the request decides the environment: preview wizard rows are not evidence; a later preview call answers exists';
end $$;

-- ── C32. CAMPAIGN FILL BYTE CAP (Codex P3, round 10): a fill that would
--        take the row's metadata over 2048 bytes is dropped ('exists'), the
--        row unchanged; a fill that fits is applied.
do $$
declare v_res text; v_meta jsonb; v_big jsonb;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f3', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C32: %', v_res; end if;
  -- A row already near the cap (no campaign key).
  update public.pilot_events
     set metadata = metadata || jsonb_build_object('trace', repeat('t', 1990 - octet_length(metadata::text)))
   where profile_id = '5c0e0000-0000-4000-8000-0000000000f3' and event_name = 'signup_completed'
  returning metadata into v_big;
  if octet_length(v_big::text) > 2048 or octet_length(v_big::text) < 1900 then
    raise exception 'FAIL C32 setup: % bytes', octet_length(v_big::text);
  end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f3', 'granted', '{}'::jsonb,
             jsonb_build_object('utm_source', repeat('s', 60), 'utm_campaign', repeat('c', 60)));
  if v_res <> 'exists' then raise exception 'FAIL C32: an oversize fill answered %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000f3' and event_name = 'signup_completed';
  if v_meta is distinct from v_big then raise exception 'FAIL C32: the row changed: % bytes', octet_length(v_meta::text); end if;
  -- Room again: the same fill is applied, still within the cap.
  update public.pilot_events set metadata = metadata - 'trace'
   where profile_id = '5c0e0000-0000-4000-8000-0000000000f3' and event_name = 'signup_completed';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f3', 'granted', '{}'::jsonb,
             jsonb_build_object('utm_source', repeat('s', 60), 'utm_campaign', repeat('c', 60)));
  if v_res <> 'attribution_filled' then raise exception 'FAIL C32: a fitting fill answered %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000f3' and event_name = 'signup_completed';
  if octet_length(v_meta::text) > 2048 or v_meta ->> 'campaign_source' is distinct from 'first_touch' then
    raise exception 'FAIL C32: fitting fill %', v_meta;
  end if;
  raise notice 'PASS C32 a campaign fill never takes the metadata over 2048 bytes; one that fits is applied';
end $$;

-- ── C33. THE REPAIR IS PRODUCTION-ONLY (coordinator decision 2026-12-05):
--        f5 (wizard finished on a preview; its rows are not read): a
--        preview repair is 'skipped' and writes nothing, a production repair
--        then records a production row (the stated residual: a preview
--        onboarding whose immediate write failed counts as production once
--        repaired in production). f6: the immediate write from a preview
--        records a preview row (never counted in production); a later
--        production repair answers 'exists'.
do $$
declare v_res text;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f5', 'granted', '{"deploy_env":"preview","repaired":true}'::jsonb);
  if v_res <> 'skipped' then raise exception 'FAIL C33: a preview repair answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000f5') <> 0 then raise exception 'FAIL C33: a preview repair wrote a row'; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f5', 'granted', '{"repaired":true}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C33: a production repair answered %', v_res; end if;
  if not exists (select 1 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000f5') then
    raise exception 'FAIL C33: the production repair is not counted';
  end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f6', 'granted', '{"deploy_env":"preview"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C33: the immediate preview write answered %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f6', 'granted', '{"repaired":true}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C33: a production repair after the preview row answered %', v_res; end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000f6') <> 1 then raise exception 'FAIL C33: f6 row count'; end if;
  if exists (select 1 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000f6') then
    raise exception 'FAIL C33: a preview row counted in production';
  end if;
  raise notice 'PASS C33 a preview repair writes nothing; a production repair records; a preview immediate write stays preview';
end $$;

-- ── C34. A LATER-VISIT REPAIR ROW (Codex P3, round 11): `repaired: true`
--        stores the mark, locale 'unknown' and app_version NULL (the return
--        visit's locale and build are not the registration's); a normal call
--        keeps them (C1).
do $$
declare v_res text; v_row record;
begin
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f7', 'granted', '{"repaired":true}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C34: %', v_res; end if;
  select locale, app_version, metadata into v_row from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000f7' and event_name = 'signup_completed';
  if v_row.locale <> 'unknown' or v_row.app_version is not null or v_row.metadata -> 'repaired' <> 'true'::jsonb then
    raise exception 'FAIL C34: repaired row % % %', v_row.locale, v_row.app_version, v_row.metadata;
  end if;
  -- A non-boolean value is not the mark (f5's row is C33's production repair).
  if exists (select 1 from public.pilot_events where event_name = 'signup_completed'
               and metadata ? 'repaired'
               and profile_id not in ('5c0e0000-0000-4000-8000-0000000000f7', '5c0e0000-0000-4000-8000-0000000000f5')) then
    raise exception 'FAIL C34: a non-repair row carries the mark';
  end if;
  raise notice 'PASS C34 a repaired row stores repaired=true, locale unknown, app_version null';
end $$;

-- ── C35. THE FINAL BYTE CAP (Codex P3, round 11): measured after every
--        server field and the trigger's recorder mark. f8: caller metadata
--        plus campaign just under 2048 before the server fields → the
--        campaign is dropped, the rest kept, the row ≤ 2048. f9: the
--        caller's own keys alone too big → only the server fields kept.
do $$
declare v_res text; v_meta jsonb; v_base jsonb; v_len int; v_in jsonb;
begin
  v_base := jsonb_build_object('trace', repeat('t', 200), 'provider', repeat('p', 200), 'origin', repeat('o', 200),
              'draft_type', repeat('d', 200), 'role_context', repeat('r', 200), 'intent', repeat('i', 200),
              'entity_type', repeat('e', 200), 'audience', repeat('a', 200), 'cta_id', repeat('c', 200));
  v_len := 2040 - octet_length((v_base || jsonb_build_object('utm_source', '', 'campaign_source', 'first_touch'))::text);
  if v_len < 1 or v_len > 200 then raise exception 'FAIL C35 setup: %', v_len; end if;
  v_in := v_base || jsonb_build_object('utm_source', repeat('s', v_len));
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f8', 'granted', v_in);
  if v_res <> 'recorded' then raise exception 'FAIL C35: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000f8' and event_name = 'signup_completed';
  if octet_length(v_meta::text) > 2048 or v_meta ? 'utm_source' or v_meta ? 'campaign_source'
     or v_meta ->> 'trace' is distinct from repeat('t', 200)
     or v_meta ->> 'deploy_env' is distinct from 'production' or v_meta ->> 'surface' is distinct from 'email'
     or v_meta ->> 'recorder' is distinct from 'v1' then
    raise exception 'FAIL C35: campaign case % bytes %', octet_length(v_meta::text), v_meta - array(select jsonb_object_keys(v_base));
  end if;
  v_in := v_base || jsonb_build_object('step', repeat('x', 200), 'mode', repeat('m', 200), 'status', repeat('u', 200));
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000f9', 'granted', v_in || '{"repaired":true}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C35: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000f9' and event_name = 'signup_completed';
  if octet_length(v_meta::text) > 2048
     or exists (select 1 from jsonb_object_keys(v_meta) k
                 where k not in ('deploy_env', 'preview_host', 'surface', 'repaired', 'recorder'))
     or v_meta ->> 'deploy_env' is distinct from 'production' or v_meta -> 'repaired' <> 'true'::jsonb then
    raise exception 'FAIL C35: server-keys case %', v_meta;
  end if;
  raise notice 'PASS C35 the final metadata (server fields and recorder mark) never exceeds 2048 bytes: campaign dropped first, then caller keys';
end $$;

-- ── C36. THE 7-DAY KPI BUCKETS A LEGACY ROW BY THE COMPLETION (Codex P3,
--        2026-12-05). e5 ARRIVED at onboarding 8 days ago (legacy row) and
--        FINISHED yesterday, before the cutover: counted in the 7-day KPI,
--        at its onboarded_at. e6 arrived 2 days ago but finished 9 days ago
--        (dates as stored): not in it. The cutover is moved to 1 hour ago
--        for this case only (inside the rolled-back transaction) and put
--        back after.
do $$
declare v_saved timestamptz; v_e5 timestamptz; v_e6 timestamptz; v_ops jsonb; v_ref int;
begin
  -- Setup as the owner script (no caller id): pg_temp.insert_as / record_as
  -- leave the last caller's claims set for the rest of the transaction, and
  -- profiles.email is bound to the caller's identity (20260829120000).
  perform set_config('request.jwt.claims', '', true);
  select cutover_at into v_saved from public.signup_completed_cutover;
  update public.signup_completed_cutover set cutover_at = now() - interval '1 hour';
  insert into auth.users
    (instance_id, id, aud, role, email, encrypted_password,
     email_confirmed_at, created_at, updated_at,
     raw_app_meta_data, raw_user_meta_data,
     confirmation_token, recovery_token, email_change,
     email_change_token_new, email_change_token_current,
     phone_change, phone_change_token, reauthentication_token,
     email_change_confirm_status, is_sso_user)
  select '00000000-0000-0000-0000-000000000000',
         ('5c0e0000-0000-4000-8000-0000000000' || n)::uuid,
         'authenticated', 'authenticated', 'signup-once.' || n || '@local.test', '',
         now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
         '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false
    from unnest(array['e5', 'e6']) as n;
  insert into public.profiles (id, email)
  select ('5c0e0000-0000-4000-8000-0000000000' || n)::uuid, 'signup-once.' || n || '@local.test'
    from unnest(array['e5', 'e6']) as n
  on conflict (id) do nothing;
  update public.profiles set onboarded_at = now() - interval '1 day'
   where id = '5c0e0000-0000-4000-8000-0000000000e5';
  update public.profiles set onboarded_at = now() - interval '9 days'
   where id = '5c0e0000-0000-4000-8000-0000000000e6';
  set local session_replication_role = replica;
  insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata, created_at)
  values
    ('5c0e0000-0000-4000-8000-0000000000e5', 'legacy-arrival-e5', '/onboarding', 'en',
     'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '8 days'),
    ('5c0e0000-0000-4000-8000-0000000000e6', 'legacy-arrival-e6', '/onboarding', 'en',
     'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '2 days');
  set local session_replication_role = origin;
  select first_at into v_e5 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000e5';
  select first_at into v_e6 from pg_temp.first_counted() where profile_id = '5c0e0000-0000-4000-8000-0000000000e6';
  if v_e5 is distinct from (select onboarded_at from public.profiles where id = '5c0e0000-0000-4000-8000-0000000000e5')
     or v_e5 <= now() - interval '7 days' then
    raise exception 'FAIL C36: arrived 8 days ago, finished yesterday: counted at % (want its onboarded_at, inside 7 days)', v_e5;
  end if;
  if v_e6 is null or v_e6 > now() - interval '7 days' then
    raise exception 'FAIL C36: finished 9 days ago, arrival row 2 days ago: counted at % (want outside 7 days)', v_e6;
  end if;
  if to_regclass('public.team_demand_offers') is not null then
    v_ops := public.ops_product_metrics_v1();
    select count(*) into v_ref from pg_temp.first_counted() f where f.first_at > now() - interval '7 days';
    if (v_ops ->> 'signup_completed_7d')::int <> v_ref then
      raise exception 'FAIL C36: ops signup_completed_7d % <> accounts %', v_ops ->> 'signup_completed_7d', v_ref;
    end if;
  end if;
  update public.signup_completed_cutover set cutover_at = v_saved;
  raise notice 'PASS C36 the 7-day KPI buckets a legacy row by the account''s onboarded_at (arrived 8 days ago, finished yesterday: counted)';
end $$;

-- ── C37. 7-DAY WINDOW BOUNDARIES (owner verification 2026-12-05). The KPI
--        is `first_at > now() - interval '7 days'` (now() is fixed for the
--        transaction, so "exactly" is exact). The app's admin funnel runs the
--        SAME cases with a 7-day window (conversion-funnel-campaigns.test.ts,
--        "7-day window boundaries"); both must count the same accounts:
--          e7 canonical exactly 7 d ago: out     e8 canonical 7 d + 1 s: out
--          e9 canonical 7 d - 1 s: in            ea canonical now: in
--          eb legacy, completed exactly 7 d ago (arrival 1 d ago): out
--          ec legacy, completed 7 d + 1 s ago (arrival 1 d ago): out
--          ed legacy, completed 7 d - 1 s ago (arrival 10 d ago): in
--          ee legacy, completed AT the cutover (2 d ago): out
--          ef legacy, completed 1 s before the cutover: in
--          97 canonical exactly 7 d ago, written with a +02 offset: out
--          98 the same + 1 s: in
--        The cutover is moved to 2 days ago for this case only (inside the
--        rolled-back transaction) and put back after.
do $$
declare v_saved timestamptz; v_cut timestamptz; v_b timestamptz; v_got text[]; v_ops jsonb; v_ref int;
begin
  -- Setup as the owner script (no caller id): pg_temp.insert_as / record_as
  -- leave the last caller's claims set for the rest of the transaction, and
  -- profiles.email is bound to the caller's identity (20260829120000).
  perform set_config('request.jwt.claims', '', true);
  select cutover_at into v_saved from public.signup_completed_cutover;
  v_cut := now() - interval '2 days';
  v_b := now() - interval '7 days';
  update public.signup_completed_cutover set cutover_at = v_cut;
  insert into auth.users
    (instance_id, id, aud, role, email, encrypted_password,
     email_confirmed_at, created_at, updated_at,
     raw_app_meta_data, raw_user_meta_data,
     confirmation_token, recovery_token, email_change,
     email_change_token_new, email_change_token_current,
     phone_change, phone_change_token, reauthentication_token,
     email_change_confirm_status, is_sso_user)
  select '00000000-0000-0000-0000-000000000000',
         ('5c0e0000-0000-4000-8000-0000000000' || n)::uuid,
         'authenticated', 'authenticated', 'signup-once.' || n || '@local.test', '',
         now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
         '{"locale":"en"}'::jsonb, '', '', '', '', '', '', '', '', 0, false
    from unnest(array['e7', 'e8', 'e9', 'ea', 'eb', 'ec', 'ed', 'ee', 'ef', '97', '98']) as n;
  insert into public.profiles (id, email)
  select ('5c0e0000-0000-4000-8000-0000000000' || n)::uuid, 'signup-once.' || n || '@local.test'
    from unnest(array['e7', 'e8', 'e9', 'ea', 'eb', 'ec', 'ed', 'ee', 'ef', '97', '98']) as n
  on conflict (id) do nothing;
  update public.profiles p set onboarded_at = c.done
    from (values
      ('5c0e0000-0000-4000-8000-0000000000e7'::uuid, v_b),
      ('5c0e0000-0000-4000-8000-0000000000e8'::uuid, v_b - interval '1 second'),
      ('5c0e0000-0000-4000-8000-0000000000e9'::uuid, v_b + interval '1 second'),
      ('5c0e0000-0000-4000-8000-0000000000ea'::uuid, now()),
      ('5c0e0000-0000-4000-8000-0000000000eb'::uuid, v_b),
      ('5c0e0000-0000-4000-8000-0000000000ec'::uuid, v_b - interval '1 second'),
      ('5c0e0000-0000-4000-8000-0000000000ed'::uuid, v_b + interval '1 second'),
      ('5c0e0000-0000-4000-8000-0000000000ee'::uuid, v_cut),
      ('5c0e0000-0000-4000-8000-0000000000ef'::uuid, v_cut - interval '1 second'),
      ('5c0e0000-0000-4000-8000-000000000097'::uuid, v_b),
      ('5c0e0000-0000-4000-8000-000000000098'::uuid, v_b + interval '1 second')
    ) as c(id, done)
   where p.id = c.id;
  set local session_replication_role = replica;
  insert into public.pilot_events (profile_id, session_id, route, locale, event_name, result, metadata, created_at)
  values
    ('5c0e0000-0000-4000-8000-0000000000e7', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, v_b),
    ('5c0e0000-0000-4000-8000-0000000000e8', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, v_b - interval '1 second'),
    ('5c0e0000-0000-4000-8000-0000000000e9', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, v_b + interval '1 second'),
    ('5c0e0000-0000-4000-8000-0000000000ea', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now()),
    ('5c0e0000-0000-4000-8000-0000000000eb', 'legacy-c37-eb', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '1 day'),
    ('5c0e0000-0000-4000-8000-0000000000ec', 'legacy-c37-ec', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '1 day'),
    ('5c0e0000-0000-4000-8000-0000000000ed', 'legacy-c37-ed', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '10 days'),
    ('5c0e0000-0000-4000-8000-0000000000ee', 'legacy-c37-ee', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '3 days'),
    ('5c0e0000-0000-4000-8000-0000000000ef', 'legacy-c37-ef', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb, now() - interval '3 days'),
    ('5c0e0000-0000-4000-8000-000000000097', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb,
       ((v_b at time zone 'Etc/GMT-2')::text || '+02')::timestamptz),
    ('5c0e0000-0000-4000-8000-000000000098', 'server:signup', '/onboarding', 'en', 'signup_completed', 'info', '{"deploy_env":"production"}'::jsonb,
       (((v_b + interval '1 second') at time zone 'Etc/GMT-2')::text || '+02')::timestamptz);
  set local session_replication_role = origin;
  if (select created_at from public.pilot_events
       where profile_id = '5c0e0000-0000-4000-8000-000000000097' and event_name = 'signup_completed') <> v_b then
    raise exception 'FAIL C37: the +02 instant is not the UTC instant 7 days ago';
  end if;
  select array_agg(right(f.profile_id::text, 2) order by right(f.profile_id::text, 2)) into v_got
    from pg_temp.first_counted() f
   where right(f.profile_id::text, 2) in ('e7', 'e8', 'e9', 'ea', 'eb', 'ec', 'ed', 'ee', 'ef', '97', '98')
     and f.profile_id::text like '5c0e0000-0000-4000-8000-0000000000%'
     and f.first_at > now() - interval '7 days';
  if v_got is distinct from array['98', 'e9', 'ea', 'ed', 'ef'] then
    raise exception 'FAIL C37: counted in 7 days % (want {98,e9,ea,ed,ef})', v_got;
  end if;
  if to_regclass('public.team_demand_offers') is not null then
    v_ops := public.ops_product_metrics_v1();
    select count(*) into v_ref from pg_temp.first_counted() f where f.first_at > now() - interval '7 days';
    if (v_ops ->> 'signup_completed_7d')::int <> v_ref then
      raise exception 'FAIL C37: ops signup_completed_7d % <> accounts %', v_ops ->> 'signup_completed_7d', v_ref;
    end if;
  end if;
  update public.signup_completed_cutover set cutover_at = v_saved;
  raise notice 'PASS C37 7-day boundaries: exactly 7 d and 7 d + 1 s out, 7 d - 1 s and now in, the cutover strict, a +02 instant read as UTC';
end $$;

-- ── C38. THE ACCOUNT CAMPAIGN IS CAPPED BY BYTES (Codex P3, 2026-12-05):
--        each value of the account's stored campaign is cut to 120
--        characters AND 240 UTF-8 bytes on a character boundary, then
--        trimmed (the app's capCampaignValue). Six values of 120 multibyte
--        characters (up to 480 bytes each) were over the 2048-byte row, so
--        the whole campaign was dropped; now it is kept, byte-capped.
do $$
declare v_res text; v_meta jsonb; v_uid uuid := '5c0e0000-0000-4000-8000-000000000096';
begin
  -- Setup as the owner script (no caller id): pg_temp.insert_as / record_as
  -- leave the last caller's claims set for the rest of the transaction, and
  -- profiles.email is bound to the caller's identity (20260829120000).
  perform set_config('request.jwt.claims', '', true);
  insert into auth.users
    (instance_id, id, aud, role, email, encrypted_password,
     email_confirmed_at, created_at, updated_at,
     raw_app_meta_data, raw_user_meta_data,
     confirmation_token, recovery_token, email_change,
     email_change_token_new, email_change_token_current,
     phone_change, phone_change_token, reauthentication_token,
     email_change_confirm_status, is_sso_user)
  values ('00000000-0000-0000-0000-000000000000', v_uid,
          'authenticated', 'authenticated', 'signup-once.96@local.test', '', now(), now(), now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('locale', 'en',
            'utm_source', repeat(chr(128512), 120),
            'utm_medium', repeat(chr(233), 120),
            'utm_campaign', 'ab' || repeat(chr(128512), 120),
            'utm_content', repeat(chr(8364), 120),
            'referrer_host', repeat(chr(128512), 59) || ' ' || repeat(chr(128512), 60)),
          '', '', '', '', '', '', '', '', 0, false);
  insert into public.profiles (id, email) values (v_uid, 'signup-once.96@local.test') on conflict (id) do nothing;
  update public.profiles set onboarded_at = now() where id = v_uid;
  v_res := pg_temp.record_as(v_uid, 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C38: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = v_uid and event_name = 'signup_completed';
  if v_meta ->> 'campaign_source' is distinct from 'account'
     or v_meta ->> 'utm_source' is distinct from repeat(chr(128512), 60)
     or v_meta ->> 'utm_medium' is distinct from repeat(chr(233), 120)
     or v_meta ->> 'utm_campaign' is distinct from 'ab' || repeat(chr(128512), 59)
     or v_meta ->> 'utm_content' is distinct from repeat(chr(8364), 80)
     -- Not a bare host (Codex P2, 2026-12-05): dropped, never stored.
     or v_meta ? 'referrer_host'
     or octet_length(v_meta::text) > 2048 then
    raise exception 'FAIL C38: % bytes %', octet_length(v_meta::text), v_meta;
  end if;
  if exists (select 1 from jsonb_each_text(v_meta) e
              where e.key in ('utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'referrer_host')
                and (octet_length(e.value) > 240 or length(e.value) > 120)) then
    raise exception 'FAIL C38: a value over 240 bytes or 120 characters: %', v_meta;
  end if;
  raise notice 'PASS C38 the account campaign is capped at 120 characters and 240 bytes per value (cut on a character, trimmed), so it is kept';
end $$;

-- ── C39. AN ACCOUNT CAMPAIGN A ON THE ROW STAYS A when the account
--        metadata is later changed to B (Codex P2, round 17): neither a
--        later call nor a later-visit repair replaces it.
do $$
declare v_res text; v_meta jsonb;
begin
  update auth.users set raw_user_meta_data = raw_user_meta_data || '{"utm_source":"camp-a","utm_campaign":"a"}'::jsonb
   where id = '5c0e0000-0000-4000-8000-0000000000e3';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000e3', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C39: %', v_res; end if;
  update auth.users
     set raw_user_meta_data = (raw_user_meta_data - 'utm_campaign') || '{"utm_source":"camp-b","utm_medium":"b"}'::jsonb
   where id = '5c0e0000-0000-4000-8000-0000000000e3';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000e3', 'granted', '{"repaired":true}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C39: a repair after the change answered %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000e3', 'granted', '{}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C39: a later call after the change answered %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000e3' and event_name = 'signup_completed';
  if v_meta ->> 'utm_source' is distinct from 'camp-a' or v_meta ->> 'utm_campaign' is distinct from 'a'
     or v_meta ->> 'campaign_source' is distinct from 'account' or v_meta ? 'utm_medium' then
    raise exception 'FAIL C39: campaign A was replaced %', v_meta;
  end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000e3') <> 1 then raise exception 'FAIL C39: row count'; end if;
  raise notice 'PASS C39 an account campaign A on the row is kept when the account metadata later changes to B';
end $$;

-- ── C40. A LATER-VISIT REPAIR NEVER READS THE ACCOUNT METADATA (Codex P2,
--        round 21). The account record is user-editable after onboarding,
--        so at a repair it is no evidence of the campaign: the repair uses
--        only the browser's first touch captured INSIDE [account created_at,
--        onboarded_at]. The account-preferred choice stays for the immediate
--        onboarding write (C14). Accounts created 3 days ago, onboarded 2.
do $$
declare v_res text; v_meta jsonb; v_in text; v_late text; v_early text;
begin
  v_in    := to_char((now() - interval '60 hours') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_late  := to_char((now() - interval '1 day') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_early := to_char((now() - interval '4 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  update auth.users set raw_user_meta_data = raw_user_meta_data || '{"utm_source":"added-later","utm_campaign":"edited"}'::jsonb
   where id in ('5c0e0000-0000-4000-8000-0000000000ab', '5c0e0000-0000-4000-8000-0000000000ac',
                '5c0e0000-0000-4000-8000-0000000000ad', '5c0e0000-0000-4000-8000-0000000000ae');
  -- ab: a repair with the account campaign and caller metadata campaign keys
  --     (the app's copy of the account record) and no first touch: a row
  --     WITHOUT any campaign.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000ab', 'granted',
                             '{"repaired":true,"utm_source":"added-later","utm_medium":"meta"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C40 ab: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000ab' and event_name = 'signup_completed';
  if v_meta ?| array['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'referrer_host', 'landing_path', 'campaign_source'] then
    raise exception 'FAIL C40 ab: a repair took the account / metadata campaign %', v_meta;
  end if;
  -- ac: a repair with a first touch captured inside the window: recorded
  --     with it (first_touch), never the account's.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000ac', 'granted', '{"repaired":true}'::jsonb,
                             jsonb_build_object('utm_source', 'fb', 'utm_campaign', 'w1', 'captured_at', v_in));
  if v_res <> 'recorded' then raise exception 'FAIL C40 ac: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000ac' and event_name = 'signup_completed';
  if v_meta ->> 'utm_source' is distinct from 'fb' or v_meta ->> 'utm_campaign' is distinct from 'w1'
     or v_meta ->> 'campaign_source' is distinct from 'first_touch' or v_meta ? 'captured_at' then
    raise exception 'FAIL C40 ac: %', v_meta;
  end if;
  -- ad: captured AFTER the onboarding, BEFORE the account existed, missing,
  --     or malformed: recorded without a campaign; then an in-window first
  --     touch fills the empty row (attribution_filled), never the account's.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000ad', 'granted', '{"repaired":true}'::jsonb,
                             jsonb_build_object('utm_source', 'late-ad', 'captured_at', v_late));
  if v_res <> 'recorded' then raise exception 'FAIL C40 ad: %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000ad', 'granted', '{"repaired":true}'::jsonb,
                             jsonb_build_object('utm_source', 'someone-else', 'captured_at', v_early));
  if v_res <> 'exists' then raise exception 'FAIL C40 ad early: %', v_res; end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000ad', 'granted', '{"repaired":true}'::jsonb,
                             '{"utm_source":"no-time"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C40 ad missing: %', v_res; end if;
  foreach v_in in array array['now', 'epoch', '2026-13-45T99:99', 'x'] loop
    v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000ad', 'granted', '{"repaired":true}'::jsonb,
                               jsonb_build_object('utm_source', 'bad-time', 'captured_at', v_in));
    if v_res <> 'exists' then raise exception 'FAIL C40 ad malformed %: %', v_in, v_res; end if;
  end loop;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000ad' and event_name = 'signup_completed';
  if v_meta ?| array['utm_source', 'utm_campaign', 'campaign_source'] then
    raise exception 'FAIL C40 ad: an out-of-window or account campaign was used %', v_meta;
  end if;
  v_in := to_char((now() - interval '60 hours') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000ad', 'granted', '{"repaired":true}'::jsonb,
                             jsonb_build_object('utm_source', 'in-window', 'captured_at', v_in));
  if v_res <> 'attribution_filled' then raise exception 'FAIL C40 ad fill: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000ad' and event_name = 'signup_completed';
  if v_meta ->> 'utm_source' is distinct from 'in-window' or v_meta ->> 'campaign_source' is distinct from 'first_touch'
     or v_meta ? 'utm_campaign' then
    raise exception 'FAIL C40 ad fill: %', v_meta;
  end if;
  -- ae: the immediate write had no campaign; the account campaign added
  --     later never fills it through a repair ('exists', row unchanged).
  update auth.users set raw_user_meta_data = raw_user_meta_data - 'utm_source' - 'utm_campaign'
   where id = '5c0e0000-0000-4000-8000-0000000000ae';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000ae', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C40 ae: %', v_res; end if;
  update auth.users set raw_user_meta_data = raw_user_meta_data || '{"utm_source":"added-later"}'::jsonb
   where id = '5c0e0000-0000-4000-8000-0000000000ae';
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-0000000000ae', 'granted', '{"repaired":true,"utm_source":"added-later"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C40 ae repair: %', v_res; end if;
  if exists (select 1 from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-0000000000ae'
               and event_name = 'signup_completed' and metadata ?| array['utm_source', 'campaign_source']) then
    raise exception 'FAIL C40 ae: a repair filled the row from the account metadata';
  end if;
  if pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000ab') + pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000ac')
     + pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000ad') + pg_temp.rows_of('5c0e0000-0000-4000-8000-0000000000ae') <> 4 then
    raise exception 'FAIL C40: row count';
  end if;
  raise notice 'PASS C40 a repair never reads the account metadata; only a first touch captured in [created_at, onboarded_at] fills an empty campaign';
end $$;

-- Synthetic accounts …71..…79 for C42..C44, created inside this transaction.
create or replace function pg_temp.mk_account(p_uid uuid, p_created timestamptz, p_onboarded timestamptz, p_user_meta jsonb)
returns void language plpgsql as $$
begin
  -- Setup as the owner script (no caller id): pg_temp.insert_as / record_as
  -- leave the last caller's claims set for the rest of the transaction, and
  -- profiles.email is bound to the caller's identity (20260829120000).
  perform set_config('request.jwt.claims', '', true);
  insert into auth.users
    (instance_id, id, aud, role, email, encrypted_password,
     email_confirmed_at, created_at, updated_at,
     raw_app_meta_data, raw_user_meta_data,
     confirmation_token, recovery_token, email_change,
     email_change_token_new, email_change_token_current,
     phone_change, phone_change_token, reauthentication_token,
     email_change_confirm_status, is_sso_user)
  values ('00000000-0000-0000-0000-000000000000', p_uid,
          'authenticated', 'authenticated', 'signup-once.' || right(p_uid::text, 2) || '@local.test', '',
          p_created, p_created, p_created,
          '{"provider":"email","providers":["email"]}'::jsonb,
          '{"locale":"en"}'::jsonb || coalesce(p_user_meta, '{}'::jsonb), '', '', '', '', '', '', '', '', 0, false);
  insert into public.profiles (id, email) values (p_uid, 'signup-once.' || right(p_uid::text, 2) || '@local.test')
    on conflict (id) do nothing;
  update public.profiles set onboarded_at = p_onboarded where id = p_uid;
end $$;

-- ── C42. ONLY THE COMPLETING REQUEST READS THE ACCOUNT METADATA (Codex P2,
--        2026-12-05). A resubmitted stale onboarding tab is not the
--        completion: without the completing request's mark (or with it for
--        an onboarding older than 10 minutes) the account record is not
--        read and the caller's metadata campaign keys are ignored, exactly
--        like a repair; the row is not marked repaired and keeps the locale.
do $$
declare v_res text; v_meta jsonb; v_row record;
begin
  -- …71: no mark (stale tab): the account campaign added after signup is ignored.
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000071'::uuid, now() - interval '1 hour', now(),
                             '{"utm_source":"added-after-signup","utm_campaign":"late"}'::jsonb);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000071', 'granted',
                             '{"completed_now":false,"utm_source":"added-after-signup"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C42 g1: %', v_res; end if;
  select locale, metadata into v_row from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000071' and event_name = 'signup_completed';
  if v_row.metadata ?| array['utm_source', 'utm_campaign', 'campaign_source', 'completed_now', 'repaired']
     or v_row.locale is distinct from 'en' then
    raise exception 'FAIL C42 g1: a non-completing call read the account campaign: % %', v_row.locale, v_row.metadata;
  end if;
  -- …72: the mark, but the onboarding is 11 minutes old: repair rule.
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000072'::uuid, now() - interval '1 hour',
                             now() - interval '11 minutes', '{"utm_source":"acct-g2"}'::jsonb);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000072', 'granted', '{"completed_now":true}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C42 g2: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000072' and event_name = 'signup_completed';
  if v_meta ?| array['utm_source', 'campaign_source'] then
    raise exception 'FAIL C42 g2: an 11-minute-old onboarding read the account campaign: %', v_meta;
  end if;
  -- …73: the mark, onboarding now: the account campaign wins (the immediate write).
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000073'::uuid, now() - interval '1 hour', now(),
                             '{"utm_source":"acct-g3"}'::jsonb);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000073', 'granted', '{"completed_now":true}'::jsonb,
                             '{"utm_source":"browser"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C42 g3: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000073' and event_name = 'signup_completed';
  if v_meta ->> 'utm_source' is distinct from 'acct-g3' or v_meta ->> 'campaign_source' is distinct from 'account'
     or v_meta ? 'completed_now' then
    raise exception 'FAIL C42 g3: %', v_meta;
  end if;
  -- …74: no mark, a first touch WITHOUT a capture time: not used (repair rule).
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000074'::uuid, now() - interval '1 hour', now(), null);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000074', 'granted', '{"completed_now":false}'::jsonb,
                             '{"utm_source":"no-time"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C42 g4: %', v_res; end if;
  if exists (select 1 from public.pilot_events where profile_id = '5c0e0000-0000-4000-8000-000000000074'
               and event_name = 'signup_completed' and metadata ? 'utm_source') then
    raise exception 'FAIL C42 g4: a non-completing call took a first touch without a capture time';
  end if;
  raise notice 'PASS C42 only the request that completed onboarding (mark, <= 10 minutes) reads the account campaign';
end $$;

-- ── C43. A LANDING PATH ALONE IS NOT A CAMPAIGN (Codex P2, 2026-12-05).
--        An older account record with only landing_path neither wins over a
--        caller's real campaign nor blocks a later fill.
do $$
declare v_res text; v_meta jsonb;
begin
  -- …75: account landing_path only + browser real campaign: the browser's wins.
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000075'::uuid, now() - interval '1 hour', now(),
                             '{"landing_path":"/lt/jobs"}'::jsonb);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000075', 'granted', '{}'::jsonb,
                             '{"utm_source":"fb","utm_campaign":"w5"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C43 g5: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000075' and event_name = 'signup_completed';
  if v_meta ->> 'utm_source' is distinct from 'fb' or v_meta ->> 'campaign_source' is distinct from 'first_touch' then
    raise exception 'FAIL C43 g5: a landing-path-only account record won: %', v_meta;
  end if;
  -- …76: account landing_path only, nothing else: stored as context, NO
  --     campaign_source; a later real campaign fills the row.
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000076'::uuid, now() - interval '1 hour', now(),
                             '{"landing_path":"/lt/jobs","referrer_host":"example.org"}'::jsonb);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000076', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C43 g6: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000076' and event_name = 'signup_completed';
  if v_meta ? 'campaign_source' or v_meta ?| array['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] then
    raise exception 'FAIL C43 g6: a landing path alone counted as a campaign: %', v_meta;
  end if;
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000076', 'granted', '{}'::jsonb,
                             '{"utm_source":"mail","utm_medium":"email"}'::jsonb);
  if v_res <> 'attribution_filled' then raise exception 'FAIL C43 g6: a landing-path-only row blocked a fill: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000076' and event_name = 'signup_completed';
  if v_meta ->> 'utm_source' is distinct from 'mail' or v_meta ->> 'campaign_source' is distinct from 'first_touch'
     or v_meta ? 'landing_path' then
    raise exception 'FAIL C43 g6 fill: %', v_meta;
  end if;
  -- A row with a REAL campaign still blocks every later fill.
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000076', 'granted', '{}'::jsonb, '{"utm_source":"other"}'::jsonb);
  if v_res <> 'exists' then raise exception 'FAIL C43 g6 second fill: %', v_res; end if;
  -- A caller metadata landing path alone: the browser's real campaign is still read.
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000077'::uuid, now() - interval '1 hour', now(), null);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000077', 'granted', '{"landing_path":"/lt"}'::jsonb,
                             '{"utm_campaign":"w7"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C43 g7: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000077' and event_name = 'signup_completed';
  if v_meta ->> 'utm_campaign' is distinct from 'w7' or v_meta ->> 'campaign_source' is distinct from 'first_touch' then
    raise exception 'FAIL C43 g7: %', v_meta;
  end if;
  raise notice 'PASS C43 a landing path or referrer alone is no campaign: it never wins and never blocks a fill';
end $$;

-- ── C44. A FUTURE-DATED onboarded_at IS IGNORED by onboarding_completed_7d
--        (Codex P2, 2026-12-05): body checked; the live count where the
--        reader's sources exist.
do $$
declare v_before int; v_after int;
begin
  if (select prosrc from pg_proc where oid = 'public.ops_product_metrics_v1()'::regprocedure)
       not like '%where op.onboarded_at > now() - interval ''7 days'' and op.onboarded_at <= now() + interval ''1 minute'' and not public.is_synthetic_qa_account_v1%' then
    raise exception 'FAIL C44: onboarding_completed_7d does not clamp a future-dated onboarded_at';
  end if;
  if to_regclass('public.team_demand_offers') is not null then
    v_before := (public.ops_product_metrics_v1() ->> 'onboarding_completed_7d')::int;
    perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000078'::uuid, now() - interval '1 hour',
                               now() + interval '3 days', null);
    perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000079'::uuid, now() - interval '1 hour',
                               now() + interval '30 seconds', null);
    v_after := (public.ops_product_metrics_v1() ->> 'onboarding_completed_7d')::int;
    if v_after is distinct from v_before + 1 then
      raise exception 'FAIL C44: onboarding_completed_7d % -> % (one in-skew row counts, the future one never)', v_before, v_after;
    end if;
  else
    raise notice 'C44: ops_product_metrics_v1 sources absent here; body checked, call skipped';
  end if;
  raise notice 'PASS C44 a future-dated onboarded_at (past now() + 1 minute) is not a completion of the window';
end $$;

-- ── C45. referrer_host IS A BARE HOST (Codex P2, 2026-12-05): lower-cased
--        and trimmed, `^[a-z0-9.-]+(:[0-9]+)?$`; a URL, a path, a query,
--        user info or spaces are dropped, from the account record and from
--        the caller alike.
do $$
declare v_res text; v_meta jsonb;
begin
  -- …80: the account record's host is normalized and kept.
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000080'::uuid, now() - interval '1 hour', now(),
                             '{"utm_source":"fb","referrer_host":"  WWW.Example.ORG:8080 "}'::jsonb);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000080', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C45 a: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000080' and event_name = 'signup_completed';
  if v_meta ->> 'referrer_host' is distinct from 'www.example.org:8080' or v_meta ->> 'utm_source' is distinct from 'fb' then
    raise exception 'FAIL C45 a: %', v_meta;
  end if;
  -- …81: an account record holding a URL with a path and query: dropped.
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000081'::uuid, now() - interval '1 hour', now(),
                             '{"utm_source":"fb","referrer_host":"https://evil.example/p?email=a@b.c"}'::jsonb);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000081', 'granted', '{}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C45 b: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000081' and event_name = 'signup_completed';
  if v_meta ? 'referrer_host' or v_meta ->> 'utm_source' is distinct from 'fb' then
    raise exception 'FAIL C45 b: %', v_meta;
  end if;
  -- …82: the caller's metadata and its first-touch record: a path, user
  --      info or a space is dropped; a bare host passes.
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000082'::uuid, now() - interval '1 hour', now(), null);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000082', 'granted',
                             '{"utm_source":"mail","referrer_host":"user:pw@host.example"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C45 c: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000082' and event_name = 'signup_completed';
  if v_meta ? 'referrer_host' or v_meta ->> 'utm_source' is distinct from 'mail' then
    raise exception 'FAIL C45 c: %', v_meta;
  end if;
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000083'::uuid, now() - interval '1 hour', now(), null);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000083', 'granted', '{}'::jsonb,
                             '{"utm_source":"ig","referrer_host":"host.example/landing"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C45 d: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000083' and event_name = 'signup_completed';
  if v_meta ? 'referrer_host' or v_meta ->> 'utm_source' is distinct from 'ig' then
    raise exception 'FAIL C45 d: %', v_meta;
  end if;
  perform pg_temp.mk_account('5c0e0000-0000-4000-8000-000000000084'::uuid, now() - interval '1 hour', now(), null);
  v_res := pg_temp.record_as('5c0e0000-0000-4000-8000-000000000084', 'granted', '{}'::jsonb,
                             '{"utm_source":"ig","referrer_host":"Google.com"}'::jsonb);
  if v_res <> 'recorded' then raise exception 'FAIL C45 e: %', v_res; end if;
  select metadata into v_meta from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-000000000084' and event_name = 'signup_completed';
  if v_meta ->> 'referrer_host' is distinct from 'google.com' then
    raise exception 'FAIL C45 e: %', v_meta;
  end if;
  raise notice 'PASS C45 referrer_host is stored only as a bare host (lower-cased); a URL, path, user info or space is dropped';
end $$;

-- ── C41. THE INDEX SHAPE IS EXACT (Codex P3, round 21): unique, partial,
--        on profile_id. Checked here on the applied index; a same-name
--        non-unique index is replaced on a scratch apply (PR evidence).
do $$
begin
  if not exists (
       select 1 from pg_index i
         join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
        where i.indexrelid = 'public.uq_pilot_events_signup_completed_once'::regclass
          and i.indisunique and i.indnatts = 1 and i.indexprs is null and a.attname = 'profile_id'
          and pg_get_expr(i.indpred, i.indrelid)
              = '((event_name = ''signup_completed''::text) AND (session_id = ''server:signup''::text))') then
    raise exception 'FAIL C41: the index is not unique / partial / on profile_id';
  end if;
  raise notice 'PASS C41 the once-per-account index has the exact shape';
end $$;

-- ── C19. Apply order (Codex P2 #1): the precondition is in the file ───
--   (the refusal itself is exercised on a scratch database without PR
--   #4003's trigger; here: the trigger this migration requires exists).
do $$
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.profiles'::regclass
                   and tgname = 'trg_profiles_onboarded_at_keep') then
    raise exception 'FAIL C19: trg_profiles_onboarded_at_keep missing, yet the migration applied';
  end if;
  raise notice 'PASS C19 the onboarded_at write guard is in place';
end $$;

rollback;
