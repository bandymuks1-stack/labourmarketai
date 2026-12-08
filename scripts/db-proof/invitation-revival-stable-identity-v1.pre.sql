-- invitation-revival-stable-identity-v1, BEFORE 20261208180000 (production today).
-- Synthetic data only. Documents finding D1: a historical Gmail registrant who
-- created the account while the referral was live and never finished onboarding
-- is NOT revived when they return with Google, because the return sign-in moves
-- the identity's updated_at / last_sign_in_at past the referral's expiry.
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
create temp table r (label text, got text, want text);
grant all on r to authenticated;
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
values ('10000000-0000-0000-0000-000000008001', 'join_platform', 'test-hs0@gmail.com', 'hs0p', now() - interval '42 days', now() - interval '28 days', 'pending', 1, '{"trades":["tiler"]}',
        encode(extensions.digest('tok-hs0', 'sha256'), 'hex'));
insert into auth.users (id, email, created_at, email_confirmed_at) values ('00000000-0000-0000-0000-000000008001', 'test-hs0@gmail.com', now() - interval '41 days', now() - interval '41 days');
insert into public.profiles (id, email) values ('00000000-0000-0000-0000-000000008001', 'test-hs0@gmail.com');
insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at, last_sign_in_at)
values ('00000000-0000-0000-0000-000000008001', 'google', 'g-hs0', '{"sub":"g-hs0","email":"test-hs0@gmail.com","email_verified":true}',
        now() - interval '41 days', now() - interval '41 days', now() - interval '41 days');
-- the person returns: a Google sign-in now
update auth.identities set last_sign_in_at = clock_timestamp(), updated_at = clock_timestamp() where user_id = '00000000-0000-0000-0000-000000008001';
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008001', 'test-hs0@gmail.com', '50000000-0000-0000-0000-000000008001', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008001'));
insert into r values ('D1 before the fix: historical Gmail registrant returning with Google is NOT revived', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008001')::text, 'false');
insert into r values ('D1 before the fix: accept by id with revival refused', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008001', true)), 'expired');
reset role;
select case when got is not distinct from want then 'PASS' else 'FAIL' end || ' | ' || label || ' | got=' || coalesce(got,'null') || ' want=' || want from r;
select 'TOTAL ' || count(*) || ' FAIL ' || count(*) filter (where got is distinct from want) from r;
