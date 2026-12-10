-- invitation-revival-stable-identity-v1 race fixtures (owner role; synthetic data only).
-- Two historical Gmail registrants (account and only Google identity opened while the
-- referral was live, address confirmed in time, onboarding unfinished), each returning
-- with Google now. The runner then calls two completion doors for the SAME referral at once.
\set ON_ERROR_STOP 1
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash) values
 ('10000000-0000-0000-0000-000000009401', 'join_platform', 'test-race4@gmail.com', 'race4p', now() - interval '42 days', now() - interval '28 days', 'pending', 1, '{}', encode(extensions.digest('tok-race4', 'sha256'), 'hex')),
 ('10000000-0000-0000-0000-000000009501', 'join_platform', 'test-race5@gmail.com', 'race5p', now() - interval '42 days', now() - interval '28 days', 'pending', 1, '{}', encode(extensions.digest('tok-race5', 'sha256'), 'hex'));
insert into auth.users (id, email, created_at, email_confirmed_at) values
 ('00000000-0000-0000-0000-000000009401', 'test-race4@gmail.com', now() - interval '41 days', now() - interval '41 days'),
 ('00000000-0000-0000-0000-000000009501', 'test-race5@gmail.com', now() - interval '41 days', now() - interval '41 days');
insert into public.profiles (id, email) values
 ('00000000-0000-0000-0000-000000009401', 'test-race4@gmail.com'),
 ('00000000-0000-0000-0000-000000009501', 'test-race5@gmail.com');
insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at, last_sign_in_at) values
 ('00000000-0000-0000-0000-000000009401', 'google', 'g-r4', '{"sub":"g-r4","email":"test-race4@gmail.com","email_verified":true}', now() - interval '41 days', clock_timestamp(), clock_timestamp()),
 ('00000000-0000-0000-0000-000000009501', 'google', 'g-r5', '{"sub":"g-r5","email":"test-race5@gmail.com","email_verified":true}', now() - interval '41 days', clock_timestamp(), clock_timestamp());
