-- invitation-lifecycle-v1 race fixtures (owner role; synthetic data only).
-- Run by invitation-lifecycle-v1.sh after the lifecycle, before the rollback.
-- Each pair gets its own person and its own referral; two sessions then call a
-- completion door for the SAME referral at the same time (see the runner).
\set ON_ERROR_STOP 1
-- R1: a live referral, the token door twice (a double submit at onboarding end).
insert into auth.users (id, email, created_at) values ('00000000-0000-0000-0000-000000009101', 'race1@x.test', now() - interval '1 day');
insert into public.profiles (id, email) values ('00000000-0000-0000-0000-000000009101', 'race1@x.test');
insert into public.email_verifications_v1 (profile_id, email, verified_at) values ('00000000-0000-0000-0000-000000009101', 'race1@x.test', now() - interval '1 day');
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000009101', 'join_platform', 'race1@x.test', 'race1p', now() - interval '2 days', now() + interval '12 days', 'pending', 1, '{"x":1}',
        encode(extensions.digest('tok-race1', 'sha256'), 'hex'));
-- R2: a referral that lapsed 89 days ago, registered in time: the by-id revival door twice.
insert into auth.users (id, email, created_at) values ('00000000-0000-0000-0000-000000009201', 'race2@x.test', now() - interval '109 days');
insert into public.profiles (id, email) values ('00000000-0000-0000-0000-000000009201', 'race2@x.test');
insert into public.email_verifications_v1 (profile_id, email, verified_at) values ('00000000-0000-0000-0000-000000009201', 'race2@x.test', now() - interval '108 days');
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context)
values ('10000000-0000-0000-0000-000000009201', 'join_platform', 'race2@x.test', 'race2p', now() - interval '110 days', now() - interval '89 days', 'pending', 1, '{"x":1}');
-- R3: a live referral, the token door and the by-id revival door at once.
insert into auth.users (id, email, created_at) values ('00000000-0000-0000-0000-000000009301', 'race3@x.test', now() - interval '1 day');
insert into public.profiles (id, email) values ('00000000-0000-0000-0000-000000009301', 'race3@x.test');
insert into public.email_verifications_v1 (profile_id, email, verified_at) values ('00000000-0000-0000-0000-000000009301', 'race3@x.test', now() - interval '1 day');
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000009301', 'join_platform', 'race3@x.test', 'race3p', now() - interval '2 days', now() + interval '12 days', 'pending', 1, '{"x":1}',
        encode(extensions.digest('tok-race3', 'sha256'), 'hex'));
