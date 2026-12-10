-- invitation-lifecycle-v1: owner-ordered full invitation lifecycle (PR #4003, review round 30; LC7 owner decision 2026-12-07, option B).
-- Synthetic data only. Run by invitation-lifecycle-v1.sh after the migration is applied.
-- invitation created -> link live -> registration (e-mail, Google, Google Workspace, LinkedIn)
-- -> unfinished onboarding -> link lapses -> revival within 90 days, refusal after
-- -> accept / repeat / wrong person; Google without mailbox proof -> the existing one-time e-mail confirmation (LC7);
-- decline, revoke and renewal are in the full scratch matrix.
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
-- fixtures (owner role)
create or replace function pg_temp.mk_user(p_id uuid, p_email text, p_created interval, p_verified interval) returns void language sql as $$
  insert into auth.users (id, email, created_at) values (p_id, p_email, now() - p_created);
  insert into public.profiles (id, email) values (p_id, p_email);
  insert into public.email_verifications_v1 (profile_id, email, verified_at)
    select p_id, lower(p_email), now() - p_verified where p_verified is not null;
$$;
create or replace function pg_temp.mk_inv(p_id uuid, p_email text, p_slug text, p_created interval, p_expires interval, p_status text default 'pending', p_max int default 1) returns void language sql as $$
  insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context)
  values (p_id, 'join_platform', p_email, p_slug, now() - p_created, now() - p_expires, p_status, p_max, '{"x":1}');
$$;
create or replace function pg_temp.mk_email_identity(p_id uuid, p_email text, p_created interval) returns void language sql as $$
  insert into auth.identities (user_id, provider, identity_data, created_at)
  values (p_id, 'email', jsonb_build_object('email', p_email, 'email_verified', true), now() - p_created);
$$;
create or replace function public.t_as(p_id uuid, p_email text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_id::text, false),
         set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'email', p_email)::text, false);
$$;
grant execute on function public.t_as(uuid, text) to authenticated;
create or replace function public.t_exp(p_id uuid) returns timestamptz language sql security definer as $$ select expires_at from public.invitations where id = p_id $$;
grant execute on function public.t_exp(uuid) to authenticated;
create or replace function public.t_oc(j jsonb) returns text language sql as $$
  select (j ->> 'outcome') || case when (j ->> 'same_source_accepted') = 'true' then '+same_source' else '' end $$;
grant execute on function public.t_oc(jsonb) to authenticated;
create temp table r (label text, got text, want text);
grant all on r to authenticated, service_role, anon;
insert into public.organizations (id, display_name) values ('30000000-0000-0000-0000-000000003101', 'Org31') on conflict do nothing;
-- LIFECYCLE LC1: create -> send -> open -> authenticate -> register -> complete profile -> final linking.
-- The partner creates a referral (live, addressed, token sent by mail); the person opens the link,
-- registers AFTER it was created with an e-mail account, proves the mailbox, finishes onboarding,
-- and the link accepts it. One person, one profile, one acceptance; repeats write nothing.
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000003201', 'join_platform', 'lc1@x.test', 'lc1p', now() - interval '2 days', now() + interval '12 days', 'pending', 1, '{"trades":["tiler"]}',
        encode(extensions.digest('tok-lc1', 'sha256'), 'hex'));
insert into r values ('LC1 before registration: no profile for the address', (select count(*)::text from public.profiles where lower(email) = 'lc1@x.test'), '0');
select pg_temp.mk_user('00000000-0000-0000-0000-000000003201', 'lc1@x.test', '1 day', '1 day');
select pg_temp.mk_email_identity('00000000-0000-0000-0000-000000003201', 'lc1@x.test', '1 day');
set role authenticated;
select public.t_as('00000000-0000-0000-0000-000000003201', 'lc1@x.test');
insert into r values ('LC1 open: the link''s referral is on my list', (select count(*)::text from jsonb_array_elements(public.list_invitations_for_me_v1(true) -> 'items') e where e ->> 'id' = '10000000-0000-0000-0000-000000003201'), '1');
insert into r values ('LC1 open: its declared trades are offered', (select count(*)::text from jsonb_array_elements(public.list_my_referral_context_v1(null, null, null, 20, true) -> 'items') e where e ->> 'invitation_id' = '10000000-0000-0000-0000-000000003201' and e ->> 'state' = 'pending'), '1');
select public.complete_onboarding('worker');
insert into r values ('LC1 finish: the token door accepts', public.t_oc(public.accept_invitation_v2('tok-lc1')), 'accepted');
insert into r values ('LC1 repeat: token door again', public.t_oc(public.accept_invitation_v2('tok-lc1')), 'already_accepted');
insert into r values ('LC1 repeat: by-id door (the sign-in retry)', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003201')), 'already_accepted');
insert into r values ('LC1 repeat: by-id door with revival (onboarding)', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003201', true)), 'already_accepted');
insert into r values ('LC1 decline after accept answers already_accepted', (public.decline_invitation_v2('tok-lc1')) ->> 'outcome', 'already_accepted');
insert into r values ('LC1 the accepted referral moves to the accepted context', (select string_agg(e ->> 'state', ',') from jsonb_array_elements(public.list_my_referral_context_v1('10000000-0000-0000-0000-000000003201', null, null, 20, true) -> 'items') e), 'accepted');
reset role;
insert into r values ('LC1 one person: one profile, one auth user, onboarded',
  (select count(*)::text from public.profiles where lower(email) = 'lc1@x.test') || '/' || (select count(*)::text from auth.users where lower(email) = 'lc1@x.test')
  || '/' || (select (onboarded_at is not null)::text from public.profiles where id = '00000000-0000-0000-0000-000000003201'), '1/1/true');
insert into r values ('LC1 linked to the EXISTING person: one acceptance, by that profile',
  (select count(*)::text || ':' || string_agg(profile_id::text || ':' || decision, ',') from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000003201'),
  '1:00000000-0000-0000-0000-000000003201:accepted');
insert into r values ('LC1 the row is used once', (select status || ':' || use_count from public.invitations where id = '10000000-0000-0000-0000-000000003201'), 'accepted:1');
insert into r values ('LC1 no engagement or organization link from a join_platform referral', (select count(*)::text from public.engagement_contexts where profile_id = '00000000-0000-0000-0000-000000003201'), '0');

-- LC5: account B opens A's link (signed in as somebody else): no acceptance, no link to the wrong person.
select pg_temp.mk_user('00000000-0000-0000-0000-000000003501', 'lc5a@x.test', '3 days', '3 days');
select pg_temp.mk_user('00000000-0000-0000-0000-000000003502', 'lc5b@x.test', '3 days', '3 days');
select pg_temp.mk_inv('10000000-0000-0000-0000-000000003501', 'lc5a@x.test', 'lc5p', '2 days', '-10 days');
select pg_temp.mk_inv('10000000-0000-0000-0000-000000003502', 'lc5a@x.test', null, '2 days', '-10 days');
update public.invitations set invitation_type = 'join_organization', organization_id = '30000000-0000-0000-0000-000000003101' where id = '10000000-0000-0000-0000-000000003502';
update public.invitations set token_hash = encode(extensions.digest('tok-lc5-' || right(id::text, 2), 'sha256'), 'hex') where id::text like '10000000-0000-0000-0000-00000000350%';
set role authenticated;
select public.t_as('00000000-0000-0000-0000-000000003502', 'lc5b@x.test');
insert into r values ('LC5 B with A''s referral link', public.t_oc(public.accept_invitation_v2('tok-lc5-01')), 'email_mismatch');
insert into r values ('LC5 B with A''s organization link', public.t_oc(public.accept_invitation_v2('tok-lc5-02')), 'email_mismatch');
insert into r values ('LC5 B by A''s referral id', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003501', true)), 'not_found');
insert into r values ('LC5 B by A''s organization id', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003502', true)), 'not_found');
insert into r values ('LC5 B declines A''s link', (public.decline_invitation_v2('tok-lc5-01')) ->> 'outcome', 'email_mismatch');
insert into r values ('LC5 B declines A''s row by id', (public.decline_invitation_by_id_v1('10000000-0000-0000-0000-000000003501')) ->> 'outcome', 'not_found');
insert into r values ('LC5 B reads A''s row by id: nothing', (public.list_invitations_for_me_v1(true, '10000000-0000-0000-0000-000000003501'))::text, '{"items": []}');
insert into r values ('LC5 B reads A''s referral context: nothing', (select count(*)::text from jsonb_array_elements(public.list_my_referral_context_v1('10000000-0000-0000-0000-000000003501', null, null, 20, true) -> 'items')), '0');
select public.t_as('00000000-0000-0000-0000-000000003502', 'lc5a@x.test');
-- The session-wide mailbox check answers first (the account's current e-mail differs); nothing about the row is revealed.
insert into r values ('LC5 B session claiming A''s address (B''s account e-mail differs): by id email_unverified', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003501', true)), 'email_unverified');
insert into r values ('LC5 B session claiming A''s address: token door email_mismatch', public.t_oc(public.accept_invitation_v2('tok-lc5-02')), 'email_mismatch');
select public.t_as('00000000-0000-0000-0000-000000003501', 'lc5a@x.test');
insert into r values ('LC5 A accepts the referral afterwards', public.t_oc(public.accept_invitation_v2('tok-lc5-01')), 'accepted');
reset role;
insert into r values ('LC5 only A is linked', (select string_agg(right(invitation_id::text, 2) || ':' || right(profile_id::text, 2) || ':' || decision, ',' order by invitation_id)
  from public.invitation_acceptances where invitation_id::text like '10000000-0000-0000-0000-00000000350%'), '01:01:accepted');

-- =====================================================================
-- ROUND 30: OWNER-ORDERED FULL INVITATION LIFECYCLE (current head SQL).
-- Google fixtures carry what the current rule reads: provider_id = sub,
-- a boolean email_verified, last_sign_in_at/updated_at, and for Workspace
-- the hosted-domain claim; a current OAuth session carries session_id and
-- an oauth amr timestamp of that sign-in.
-- =====================================================================
reset role;
create or replace function pg_temp.mk_google(p_uid uuid, p_email text, p_created interval, p_last interval, p_hd text default null) returns void language sql as $$
  insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at, last_sign_in_at)
  values (p_uid, 'google', 'g-' || p_uid::text,
          jsonb_build_object('sub', 'g-' || p_uid::text, 'email', p_email, 'email_verified', true)
            || case when p_hd is null then '{}'::jsonb else jsonb_build_object('custom_claims', jsonb_build_object('hd', p_hd)) end,
          now() - p_created, now() - p_last, now() - p_last);
$$;
-- A fresh Google sign-in now (the identity's last observation moves to now).
create or replace function pg_temp.google_sign_in(p_uid uuid) returns void language sql as $$
  update auth.identities set last_sign_in_at = clock_timestamp(), updated_at = clock_timestamp() where user_id = p_uid and provider = 'google';
$$;
-- Move a whole fixture back in time by p_days (account, identities, proofs, receipts, the person's invitations).
create or replace function pg_temp.shift(p_uid uuid, p_inv uuid, p_days int) returns void language sql as $$
  update auth.users set created_at = created_at - make_interval(days => p_days) where id = p_uid;
  update auth.identities set created_at = created_at - make_interval(days => p_days),
         updated_at = updated_at - make_interval(days => p_days), last_sign_in_at = last_sign_in_at - make_interval(days => p_days) where user_id = p_uid;
  update public.email_verifications_v1 set verified_at = verified_at - make_interval(days => p_days) where profile_id = p_uid;
  update public.audit_logs set created_at = created_at - make_interval(days => p_days) where actor_id = p_uid;
  update public.invitations set created_at = created_at - make_interval(days => p_days), expires_at = expires_at - make_interval(days => p_days) where id = p_inv;
$$;
create or replace function public.t_gts(p_uid uuid) returns bigint language sql security definer set search_path = public as $$
  select floor(extract(epoch from last_sign_in_at))::bigint from auth.identities where user_id = p_uid and provider = 'google' $$;
grant execute on function public.t_gts(uuid) to authenticated;
-- A session with a session id and an amr claim (method + epoch).
create or replace function public.t_as_s(p_id uuid, p_email text, p_session uuid, p_method text, p_ts bigint) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_id::text, false),
         set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'email', p_email, 'session_id', p_session,
           'amr', jsonb_build_array(jsonb_build_object('method', p_method, 'timestamp', p_ts)))::text, false);
$$;
grant execute on function public.t_as_s(uuid, text, uuid, text, bigint) to authenticated;
create or replace function public.t_receipts(p_uid uuid) returns text language sql security definer set search_path = public as $$
  select count(*)::text from public.audit_logs where actor_id = p_uid and action = 'invitation_google_verified' $$;
grant execute on function public.t_receipts(uuid) to authenticated;

-- LC2G: GOOGLE (Gmail) registration while the link is live -> onboarding left unfinished ->
-- the link lapses -> the person returns with Google within 90 days -> revived and accepted once.
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000003601', 'join_platform', 'test-lc2g@gmail.com', 'lc2p', now() - interval '2 days', now() + interval '12 days', 'pending', 1, '{"trades":["tiler"]}',
        encode(extensions.digest('tok-lc2g', 'sha256'), 'hex'));
select pg_temp.mk_user('00000000-0000-0000-0000-000000003601', 'test-lc2g@gmail.com', '1 hour', null);
select pg_temp.mk_google('00000000-0000-0000-0000-000000003601', 'test-lc2g@gmail.com', '1 hour', '1 minute');
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000003601', 'test-lc2g@gmail.com', '50000000-0000-0000-0000-000000003601', 'oauth', public.t_gts('00000000-0000-0000-0000-000000003601'));
insert into r values ('LC2G register (Google, link live): the callback records the invitation receipt', (public.confirm_my_email_v1(true)) ->> 'outcome', 'checked');
insert into r values ('LC2G receipt written once for the live referral', public.t_receipts('00000000-0000-0000-0000-000000003601'), '1');
insert into r values ('LC2G a second callback writes no second receipt', (public.confirm_my_email_v1(true)) ->> 'outcome' || '/' || public.t_receipts('00000000-0000-0000-0000-000000003601'), 'checked/1');
insert into r values ('LC2G link live: preview by token answers ok', (public.get_invitation_preview_v2('tok-lc2g')) ->> 'outcome', 'ok');
insert into r values ('LC2G link live: the referral is on my list', (select count(*)::text from jsonb_array_elements(public.list_invitations_for_me_v1(true) -> 'items') e where e ->> 'id' = '10000000-0000-0000-0000-000000003601'), '1');
reset role;
-- onboarding is left unfinished; 40 days pass (the link lapsed 28 days ago)
select pg_temp.shift('00000000-0000-0000-0000-000000003601', '10000000-0000-0000-0000-000000003601', 40);
insert into r values ('LC2G unfinished onboarding: onboarded_at still empty', (select (onboarded_at is null)::text from public.profiles where id = '00000000-0000-0000-0000-000000003601'), 'true');
-- the person returns: a new Google sign-in, a new session
select pg_temp.google_sign_in('00000000-0000-0000-0000-000000003601');
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000003601', 'test-lc2g@gmail.com', '50000000-0000-0000-0000-000000003602', 'oauth', public.t_gts('00000000-0000-0000-0000-000000003601'));
insert into r values ('LC2G returned within 90 days: rule revives', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000003601')::text, 'true');
insert into r values ('LC2G returned: preview shows the link lapsed', (public.get_invitation_preview_v2('tok-lc2g')) ->> 'status', 'expired');
insert into r values ('LC2G returned: revived row listed with accept_until = expiry + 90 days',
  (select ((e ->> 'accept_until')::timestamptz = public.t_exp('10000000-0000-0000-0000-000000003601') + interval '90 days')::text
     from jsonb_array_elements(public.list_invitations_for_me_v1(true) -> 'items') e where e ->> 'id' = '10000000-0000-0000-0000-000000003601'), 'true');
insert into r values ('LC2G returned: declared trades offered again', (select count(*)::text from jsonb_array_elements(public.list_my_referral_context_v1('10000000-0000-0000-0000-000000003601', null, null, 20, true) -> 'items') e where e ->> 'state' = 'pending'), '1');
insert into r values ('LC2G sign-in retry (one-argument by-id, live only) never revives', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003601')), 'expired');
select public.complete_onboarding('worker');
insert into r values ('LC2G onboarding with the link in next: token door accepts the revived referral', public.t_oc(public.accept_invitation_v2('tok-lc2g')), 'accepted');
insert into r values ('LC2G repeat by id with revival', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003601', true)), 'already_accepted');
reset role;
insert into r values ('LC2G one person, one profile, one acceptance, expiry date unchanged',
  (select count(*)::text from public.profiles where lower(email) = 'test-lc2g@gmail.com') || '/' ||
  (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000003601') || '/' ||
  (select status || ':' || use_count || ':' || (expires_at < now())::text from public.invitations where id = '10000000-0000-0000-0000-000000003601'), '1/1/accepted:1:true');

-- LC2W: GOOGLE WORKSPACE (hosted-domain claim) registration while live -> lapse -> revival.
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000003611', 'join_platform', 'lc2w@acme-lc.example', 'lc2p', now() - interval '2 days', now() + interval '12 days', 'pending', 1, '{"x":1}',
        encode(extensions.digest('tok-lc2w', 'sha256'), 'hex'));
select pg_temp.mk_user('00000000-0000-0000-0000-000000003611', 'lc2w@acme-lc.example', '1 hour', null);
select pg_temp.mk_google('00000000-0000-0000-0000-000000003611', 'lc2w@acme-lc.example', '1 hour', '1 minute', 'acme-lc.example');
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000003611', 'lc2w@acme-lc.example', '50000000-0000-0000-0000-000000003611', 'oauth', public.t_gts('00000000-0000-0000-0000-000000003611'));
insert into r values ('LC2W register (Workspace Google, link live): receipt recorded', (public.confirm_my_email_v1(true)) ->> 'outcome' || '/' || public.t_receipts('00000000-0000-0000-0000-000000003611'), 'checked/1');
reset role;
select pg_temp.shift('00000000-0000-0000-0000-000000003611', '10000000-0000-0000-0000-000000003611', 30);
select pg_temp.google_sign_in('00000000-0000-0000-0000-000000003611');
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000003611', 'lc2w@acme-lc.example', '50000000-0000-0000-0000-000000003612', 'oauth', public.t_gts('00000000-0000-0000-0000-000000003611'));
insert into r values ('LC2W returned within 90 days: rule revives', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000003611')::text, 'true');
insert into r values ('LC2W accepted by id with revival (Network list)', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003611', true)), 'accepted');
reset role;

-- LC2N: Google registrant WITHOUT a receipt (registered before this change), whose last Google
-- observation is AFTER the lapse (signs in with Google again) -> refused, nothing written.
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000003621', 'join_platform', 'test-lc2n@gmail.com', 'lc2p', now() - interval '42 days', now() - interval '28 days', 'pending', 1, '{"x":1}',
        encode(extensions.digest('tok-lc2n', 'sha256'), 'hex'));
select pg_temp.mk_user('00000000-0000-0000-0000-000000003621', 'test-lc2n@gmail.com', '41 days', null);
select pg_temp.mk_google('00000000-0000-0000-0000-000000003621', 'test-lc2n@gmail.com', '41 days', '30 days');
select pg_temp.google_sign_in('00000000-0000-0000-0000-000000003621');
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000003621', 'test-lc2n@gmail.com', '50000000-0000-0000-0000-000000003621', 'oauth', public.t_gts('00000000-0000-0000-0000-000000003621'));
insert into r values ('LC2N no live receipt, Google observation after the lapse: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000003621')::text, 'false');
insert into r values ('LC2N accept by id with revival refused', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003621', true)), 'expired');
insert into r values ('LC2N a callback after the lapse records no receipt', (public.confirm_my_email_v1(true)) ->> 'outcome' || '/' || public.t_receipts('00000000-0000-0000-0000-000000003621'), 'checked/0');
reset role;
insert into r values ('LC2N nothing accepted', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000003621'), '0');

-- LC2M: the same kind of registrant whose last Google observation predates the lapse proves the
-- mailbox in THIS session through the existing one-time verification. The expected decision depends on the migration.
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000003631', 'join_platform', 'test-lc2m@gmail.com', 'lc2p', now() - interval '42 days', now() - interval '28 days', 'pending', 1, '{"x":1}',
        encode(extensions.digest('tok-lc2m', 'sha256'), 'hex'));
select pg_temp.mk_user('00000000-0000-0000-0000-000000003631', 'test-lc2m@gmail.com', '41 days', null);
select pg_temp.mk_google('00000000-0000-0000-0000-000000003631', 'test-lc2m@gmail.com', '41 days', '30 days');
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000003631', 'test-lc2m@gmail.com', '50000000-0000-0000-0000-000000003631', 'otp', 0);
insert into r values ('LC2M before the challenge: no current mailbox -> rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000003631')::text, 'false');
insert into r values ('LC2M before the challenge: inbox says email_unverified', (public.list_invitations_for_me_v1(true)) ->> 'email_unverified', 'true');
insert into r values ('LC2M invitation challenge requested', (public.request_email_verification_v1(true)) ->> 'outcome', 'requested');
select pg_sleep(1.2);
select public.t_as_s('00000000-0000-0000-0000-000000003631', 'test-lc2m@gmail.com', '50000000-0000-0000-0000-000000003631', 'otp', floor(extract(epoch from clock_timestamp()))::bigint);
insert into r values ('LC2M mailbox proved in this session', (public.confirm_my_email_v1()) ->> 'outcome', 'verified');
-- Same input in both runs. With stable identity, a proof after the lapse does
-- not date registration for this unconfirmed account (compare H19 and H20).
\if :{?stable_identity_up}
  \set lc2m_rule false
  \set lc2m_outcome expired
\else
  \set lc2m_rule true
  \set lc2m_outcome accepted
\endif
insert into r values ('LC2M revival rule after this session''s proof', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000003631')::text, :'lc2m_rule');
insert into r values ('LC2M acceptance by id after this session''s proof', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003631', true)), :'lc2m_outcome');
select public.t_as_s('00000000-0000-0000-0000-000000003631', 'test-lc2m@gmail.com', '50000000-0000-0000-0000-000000003632', 'otp', floor(extract(epoch from clock_timestamp()))::bigint);
insert into r values ('LC2M another session without its own proof: email_unverified', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003631', true)), 'email_unverified');
reset role;

-- LC4: LINKEDIN registration while live, mailbox proved while live, onboarding unfinished, lapse -> revived.
-- Without the mailbox proof before the lapse (G3, W3) it is refused (fail-safe).
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000003641', 'join_platform', 'lc4@acme-lc.example', 'lc4p', now() - interval '42 days', now() - interval '28 days', 'pending', 1, '{"x":1}',
        encode(extensions.digest('tok-lc4', 'sha256'), 'hex')),
       ('10000000-0000-0000-0000-000000003642', 'join_platform', 'lc4b@acme-lc.example', 'lc4p', now() - interval '42 days', now() - interval '28 days', 'pending', 1, '{"x":1}',
        encode(extensions.digest('tok-lc4b', 'sha256'), 'hex'));
select pg_temp.mk_user('00000000-0000-0000-0000-000000003641', 'lc4@acme-lc.example', '41 days', '40 days');
select pg_temp.mk_user('00000000-0000-0000-0000-000000003642', 'lc4b@acme-lc.example', '41 days', '1 day');
insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at, last_sign_in_at) values
  ('00000000-0000-0000-0000-000000003641', 'linkedin_oidc', 'li-1', '{"email":"lc4@acme-lc.example","email_verified":true}', now() - interval '41 days', now(), now()),
  ('00000000-0000-0000-0000-000000003642', 'linkedin_oidc', 'li-2', '{"email":"lc4b@acme-lc.example","email_verified":true}', now() - interval '41 days', now(), now());
set role authenticated;
select public.t_as('00000000-0000-0000-0000-000000003641', 'lc4@acme-lc.example');
insert into r values ('LC4 LinkedIn + mailbox proof before the lapse: rule revives', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000003641')::text, 'true');
insert into r values ('LC4 onboarding token door accepts', public.t_oc(public.accept_invitation_v2('tok-lc4')), 'accepted');
select public.t_as('00000000-0000-0000-0000-000000003642', 'lc4b@acme-lc.example');
insert into r values ('LC4b LinkedIn, mailbox proof only after the lapse: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000003642')::text, 'false');
insert into r values ('LC4b token door refuses', public.t_oc(public.accept_invitation_v2('tok-lc4b')), 'expired');
reset role;

-- LC6: the 90-day boundary for ACCEPTANCE (F covers 100 days; V8 the revoke bound).
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context) values
  ('10000000-0000-0000-0000-000000003651', 'join_platform', 'lc6@x.test', 'lc6a', now() - interval '110 days', now() - interval '89 days', 'pending', 1, '{"x":1}'),
  ('10000000-0000-0000-0000-000000003652', 'join_platform', 'lc6@x.test', 'lc6b', now() - interval '112 days', now() - interval '91 days', 'pending', 1, '{"x":1}');
select pg_temp.mk_user('00000000-0000-0000-0000-000000003651', 'lc6@x.test', '109 days', '108 days');
set role authenticated;
select public.t_as('00000000-0000-0000-0000-000000003651', 'lc6@x.test');
insert into r values ('LC6 lapsed 89 days ago: rule true', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000003651')::text, 'true');
insert into r values ('LC6 lapsed 91 days ago: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000003652')::text, 'false');
insert into r values ('LC6 89 days: accepted', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003651', true)), 'accepted');
insert into r values ('LC6 91 days: refused', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003652', true)), 'expired');
insert into r values ('LC6 91 days: not listed', (select count(*)::text from jsonb_array_elements(public.list_invitations_for_me_v1(true) -> 'items') e where e ->> 'id' = '10000000-0000-0000-0000-000000003652'), '0');
reset role;
insert into r values ('LC6 91 days: no acceptance, expiry date unchanged', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000003652')
  || '/' || (select ((now() - expires_at) > interval '90 days')::text from public.invitations where id = '10000000-0000-0000-0000-000000003652'), '0/true');

-- LC3: one account with e-mail, Google and LinkedIn sign-in methods, live referral.
-- With a second social identity no Google sign-in is a current mailbox assertion, so the
-- session proves the mailbox once through the existing verification; one acceptance.
select pg_temp.mk_user('00000000-0000-0000-0000-000000003301', 'lc3@x.test', '3 days', '3 days');
select pg_temp.mk_email_identity('00000000-0000-0000-0000-000000003301', 'lc3@x.test', '3 days');
insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at, last_sign_in_at) values
  ('00000000-0000-0000-0000-000000003301', 'google', 'g-lc3', '{"sub":"g-lc3","email":"lc3@x.test","email_verified":true}', now() - interval '2 days', now(), now()),
  ('00000000-0000-0000-0000-000000003301', 'linkedin_oidc', 'li-lc3', '{"email":"lc3@x.test","email_verified":true}', now() - interval '1 day', now(), now());
select pg_temp.mk_inv('10000000-0000-0000-0000-000000003301', 'lc3@x.test', 'lc3p', '4 days', '-10 days');
update public.invitations set token_hash = encode(extensions.digest('tok-lc3', 'sha256'), 'hex') where id = '10000000-0000-0000-0000-000000003301';
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000003301', 'lc3@x.test', '50000000-0000-0000-0000-000000003301', 'oauth', floor(extract(epoch from clock_timestamp()))::bigint);
insert into r values ('LC3 several sign-in methods, no proof in this session: email_unverified', public.t_oc(public.accept_invitation_v2('tok-lc3')), 'email_unverified');
insert into r values ('LC3 invitation challenge requested', (public.request_email_verification_v1(true)) ->> 'outcome', 'requested');
select pg_sleep(1.2);
select public.t_as_s('00000000-0000-0000-0000-000000003301', 'lc3@x.test', '50000000-0000-0000-0000-000000003301', 'otp', floor(extract(epoch from clock_timestamp()))::bigint);
insert into r values ('LC3 mailbox proved in this session', (public.confirm_my_email_v1()) ->> 'outcome', 'verified');
insert into r values ('LC3 accepted by token', public.t_oc(public.accept_invitation_v2('tok-lc3')), 'accepted');
insert into r values ('LC3 by id afterwards: already_accepted', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003301', true)), 'already_accepted');
reset role;
insert into r values ('LC3 one profile, one acceptance', (select count(*)::text from public.profiles where id = '00000000-0000-0000-0000-000000003301') || '/' ||
  (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000003301'), '1/1');

-- LC7 (OWNER DECISION 2026-12-07, option B): Google sign-in by itself does not prove control
-- of the invited mailbox. A Google-only account whose verified Google e-mail MATCHES the invited
-- address, but on a domain Google is not authoritative for (no Gmail, no hosted-domain claim),
-- is "verified" in general but has no mailbox proof. While the link is live: no receipt, no
-- invitation details, no list row, no acceptance through any door, also after a second Google
-- sign-in. The EXISTING one-time e-mail confirmation (request + mailed link) is the only way on;
-- after it the referral is accepted once. Nothing new: the same request/confirm functions.
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000003701', 'join_platform', 'lc7@consumer-lc.example', 'lc7p', now() - interval '2 days', now() + interval '12 days', 'pending', 1, '{"trades":["tiler"]}',
        encode(extensions.digest('tok-lc7', 'sha256'), 'hex'));
select pg_temp.mk_user('00000000-0000-0000-0000-000000003701', 'lc7@consumer-lc.example', '1 hour', null);
-- a provider-asserted "verified" record exists (social sign-up); it is not a mailbox proof
insert into public.email_verifications_v1 (profile_id, email, method, verified_at)
values ('00000000-0000-0000-0000-000000003701', 'lc7@consumer-lc.example', 'social_provider', now() - interval '1 hour');
select pg_temp.mk_google('00000000-0000-0000-0000-000000003701', 'lc7@consumer-lc.example', '1 hour', '1 minute');
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000003701', 'lc7@consumer-lc.example', '50000000-0000-0000-0000-000000003701', 'oauth', public.t_gts('00000000-0000-0000-0000-000000003701'));
insert into r values ('LC7 Google e-mail matches and is verified (the account counts as verified in general)', public.session_email_verified_v1()::text, 'true');
insert into r values ('LC7 Google callback while live: no invitation receipt (Google alone is not mailbox proof)', (public.confirm_my_email_v1(true)) ->> 'outcome' || '/' || public.t_receipts('00000000-0000-0000-0000-000000003701'), 'checked/0');
insert into r values ('LC7 preview by token: proof request only', (public.get_invitation_preview_v2('tok-lc7')) ->> 'outcome', 'email_unverified');
insert into r values ('LC7 preview reveals no invitation details', ((public.get_invitation_preview_v2('tok-lc7')) ?| array['invited_email','declared_context','inviter_name','status'])::text, 'false');
insert into r values ('LC7 list: nothing listed, proof asked', (public.list_invitations_for_me_v1(true) ->> 'email_unverified') || '/' || jsonb_array_length(public.list_invitations_for_me_v1(true) -> 'items'), 'true/0');
insert into r values ('LC7 no bypass: token door', public.t_oc(public.accept_invitation_v2('tok-lc7')), 'email_unverified');
insert into r values ('LC7 no bypass: by-id door with revival (onboarding)', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003701', true)), 'email_unverified');
insert into r values ('LC7 no bypass: by-id door (sign-in retry)', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003701')), 'email_unverified');
reset role;
-- a second, fresh Google sign-in (new session) changes nothing
select pg_temp.google_sign_in('00000000-0000-0000-0000-000000003701');
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000003701', 'lc7@consumer-lc.example', '50000000-0000-0000-0000-000000003702', 'oauth', public.t_gts('00000000-0000-0000-0000-000000003701'));
insert into r values ('LC7 no bypass: a fresh Google sign-in, token door', public.t_oc(public.accept_invitation_v2('tok-lc7')) || '/' || public.t_receipts('00000000-0000-0000-0000-000000003701'), 'email_unverified/0');
-- the existing one-time e-mail confirmation: the invitation request, then the mailed link
insert into r values ('LC7 existing one-time confirmation requested for the invitation', (public.request_email_verification_v1(true)) ->> 'outcome', 'requested');
insert into r values ('LC7 the Google session itself cannot confirm (no one-time link)', (public.confirm_my_email_v1()) ->> 'outcome', 'no_proof');
insert into r values ('LC7 still refused before the mailed link is used', public.t_oc(public.accept_invitation_v2('tok-lc7')), 'email_unverified');
select pg_sleep(1.2);
select public.t_as_s('00000000-0000-0000-0000-000000003701', 'lc7@consumer-lc.example', '50000000-0000-0000-0000-000000003703', 'otp', floor(extract(epoch from clock_timestamp()))::bigint);
insert into r values ('LC7 mailed one-time link opened: mailbox proved', (public.confirm_my_email_v1()) ->> 'outcome', 'verified');
insert into r values ('LC7 after confirmation: preview ok', (public.get_invitation_preview_v2('tok-lc7')) ->> 'outcome', 'ok');
insert into r values ('LC7 after confirmation: accepted by token', public.t_oc(public.accept_invitation_v2('tok-lc7')), 'accepted');
insert into r values ('LC7 repeat by id: already_accepted', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000003701', true)), 'already_accepted');
reset role;
insert into r values ('LC7 one profile, one acceptance, proof is mailbox_proof bound to that session, no Google receipt',
  (select count(*)::text from public.profiles where id = '00000000-0000-0000-0000-000000003701') || '/' ||
  (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000003701') || '/' ||
  (select method || ':' || (invitation_proof_session = '50000000-0000-0000-0000-000000003703')::text from public.email_verifications_v1 where profile_id = '00000000-0000-0000-0000-000000003701') || '/' ||
  public.t_receipts('00000000-0000-0000-0000-000000003701'), '1/1/mailbox_proof:true/0');

reset role;
select case when got is not distinct from want then 'PASS' else 'FAIL' end || ' | ' || label || ' | got=' || coalesce(got,'null') || ' want=' || want from r;
select 'TOTAL ' || count(*) || ' FAIL ' || count(*) filter (where got is distinct from want) from r;
