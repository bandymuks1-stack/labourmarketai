-- invitation-revival-stable-identity-v1: AFTER 20261209060000. Synthetic data only.
-- Historical Gmail revival from facts a later sign-in does not move (finding D1),
-- and every case where attribution to the person is not reliable stays refused.
-- Uses the helpers the invitation-lifecycle-v1 file created (t_as, t_as_s, t_oc,
-- t_exp, t_gts, t_receipts).
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
create temp table r (label text, got text, want text);
grant all on r to authenticated;
-- fixture: invitation created p_inv_created ago, lapsed p_expired ago; account and its
-- ONE Google identity created p_user / p_ident ago, address confirmed p_confirmed ago.
create or replace function pg_temp.hx(p_n int, p_email text, p_user interval, p_ident interval, p_confirmed interval,
                                       p_hd text default null, p_sub text default null,
                                       p_inv_created interval default '42 days', p_expired interval default '28 days',
                                       p_slug text default null) returns void language plpgsql as $$
declare
  v_u uuid := ('00000000-0000-0000-0000-0000000081' || lpad(p_n::text, 2, '0'))::uuid;
  v_i uuid := ('10000000-0000-0000-0000-0000000081' || lpad(p_n::text, 2, '0'))::uuid;
begin
  insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context, token_hash)
  values (v_i, 'join_platform', p_email, coalesce(p_slug, 'hsp' || p_n), now() - p_inv_created, now() - p_expired, 'pending', 1, '{"trades":["tiler"]}',
          encode(extensions.digest('tok-hs' || p_n, 'sha256'), 'hex'));
  insert into auth.users (id, email, created_at, email_confirmed_at)
  values (v_u, p_email, now() - p_user, case when p_confirmed is null then null else now() - p_confirmed end);
  insert into public.profiles (id, email) values (v_u, p_email);
  if p_ident is not null then
    insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at, last_sign_in_at)
    values (v_u, 'google', 'g-hs' || p_n,
            jsonb_build_object('sub', coalesce(p_sub, 'g-hs' || p_n), 'email', p_email, 'email_verified', true)
              || case when p_hd is null then '{}'::jsonb else jsonb_build_object('custom_claims', jsonb_build_object('hd', p_hd)) end,
            now() - p_ident, now() - p_ident, now() - p_ident);
  end if;
end $$;
-- the person returns with Google now (identity_data refreshed, updated_at / last_sign_in_at move)
create or replace function pg_temp.hsign(p_n int) returns void language sql as $$
  update auth.identities set last_sign_in_at = clock_timestamp(), updated_at = clock_timestamp()
   where user_id = ('00000000-0000-0000-0000-0000000081' || lpad(p_n::text, 2, '0'))::uuid and provider = 'google';
$$;

-- H1 (D1 fixed): Gmail account opened while the referral was live, its ONLY identity Google, confirmed in
-- time, address never changed, onboarding left unfinished; the link lapsed 28 days ago; the person returns
-- with Google now (updated_at / last_sign_in_at move) -> revived, accepted ONCE, date unchanged.
select pg_temp.hx(1, 'test-hs1@gmail.com', '41 days', '41 days', '41 days');
select pg_temp.hsign(1);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008101', 'test-hs1@gmail.com', '50000001-0000-0000-0000-000000008101', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008101'));
insert into r values ('H1 rule revives after a fresh Google sign-in', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008101')::text, 'true');
insert into r values ('H1 preview by token shows the link lapsed', (public.get_invitation_preview_v2('tok-hs1')) ->> 'status', 'expired');
insert into r values ('H1 listed with accept_until = expiry + 90 days',
  (select ((e ->> 'accept_until')::timestamptz = public.t_exp('10000000-0000-0000-0000-000000008101') + interval '90 days')::text
     from jsonb_array_elements(public.list_invitations_for_me_v1(true) -> 'items') e where e ->> 'id' = '10000000-0000-0000-0000-000000008101'), 'true');
insert into r values ('H1 the declared trades are offered again', (select count(*)::text from jsonb_array_elements(public.list_my_referral_context_v1('10000000-0000-0000-0000-000000008101', null, null, 20, true) -> 'items') e where e ->> 'state' = 'pending'), '1');
insert into r values ('H1 old-app zero-argument inbox still reads live rows only', (select count(*)::text from jsonb_array_elements(public.list_invitations_for_me_v1() -> 'items') e where e ->> 'id' = '10000000-0000-0000-0000-000000008101'), '0');
insert into r values ('H1 sign-in retry (one-argument by-id) never revives', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008101')), 'expired');
select public.complete_onboarding('worker');
insert into r values ('H1 onboarding with the link: token door accepts', public.t_oc(public.accept_invitation_v2('tok-hs1')), 'accepted');
insert into r values ('H1 repeat by id with revival', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008101', true)), 'already_accepted');
insert into r values ('H1 repeat token door', public.t_oc(public.accept_invitation_v2('tok-hs1')), 'already_accepted');
insert into r values ('H1 decline afterwards', (public.decline_invitation_v2('tok-hs1')) ->> 'outcome', 'already_accepted');
reset role;
-- signs out and in again with Google: still exactly one acceptance
select pg_temp.hsign(1);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008101', 'test-hs1@gmail.com', '50000002-0000-0000-0000-000000008101', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008101'));
insert into r values ('H1 after another sign-in: by id answers already_accepted', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008101', true)), 'already_accepted');
reset role;
insert into r values ('H1 one person, one profile, one acceptance, row used once, expiry date unchanged',
  (select count(*)::text from public.profiles where lower(email) = 'test-hs1@gmail.com') || '/' ||
  (select count(*)::text || ':' || string_agg(profile_id::text, ',') from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008101') || '/' ||
  (select status || ':' || use_count || ':' || (expires_at between now() - interval '28 days 5 minutes' and now() - interval '28 days')::text from public.invitations where id = '10000000-0000-0000-0000-000000008101'),
  '1/1:00000000-0000-0000-0000-000000008101/accepted:1:true');

-- H1x: ANOTHER signed-in person (own Gmail account) with H1's link or id gets nothing.
select pg_temp.hx(30, 'test-hs30@gmail.com', '41 days', '41 days', '41 days');
select pg_temp.hsign(30);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008130', 'test-hs30@gmail.com', '50000001-0000-0000-0000-000000008130', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008130'));
insert into r values ('H1x another person: H1''s row by id', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008101', true)), 'not_found');
insert into r values ('H1x another person: H1''s token', public.t_oc(public.accept_invitation_v2('tok-hs1')), 'email_mismatch');
reset role;

-- H2: Googlemail address (stable facts hold). A Google session is not a current mailbox assertion for it
-- (invitation_google_identity_v1 is unchanged), so the EXISTING one-time e-mail confirmation is asked first;
-- after it the stable registration date revives the referral. Nothing new: the same request / confirm.
select pg_temp.hx(2, 'test-hs2@googlemail.com', '41 days', '41 days', '41 days');
select pg_temp.hsign(2);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008102', 'test-hs2@googlemail.com', '50000001-0000-0000-0000-000000008102', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008102'));
insert into r values ('H2 before the confirmation: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008102')::text, 'false');
insert into r values ('H2 before the confirmation: accept answers email_unverified', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008102', true)), 'email_unverified');
insert into r values ('H2 invitation confirmation requested', (public.request_email_verification_v1(true)) ->> 'outcome', 'requested');
select pg_sleep(1.2);
select public.t_as_s('00000000-0000-0000-0000-000000008102', 'test-hs2@googlemail.com', '50000003-0000-0000-0000-000000008102', 'otp', floor(extract(epoch from clock_timestamp()))::bigint);
insert into r values ('H2 mailed one-time link: verified', (public.confirm_my_email_v1()) ->> 'outcome', 'verified');
insert into r values ('H2 after the confirmation: rule revives (registered in time, proved now)', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008102')::text, 'true');
insert into r values ('H2 accepted by id with revival', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008102', true)), 'accepted');
insert into r values ('H2 repeat', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008102', true)), 'already_accepted');
reset role;
insert into r values ('H2 one acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008102'), '1');

-- H3 account opened BEFORE the invitation
select pg_temp.hx(3, 'test-hs3@gmail.com', '50 days', '50 days', '50 days');
select pg_temp.hsign(3);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008103', 'test-hs3@gmail.com', '50000001-0000-0000-0000-000000008103', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008103'));
insert into r values ('H3 account opened BEFORE the invitation: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008103')::text, 'false');
insert into r values ('H3 account opened BEFORE the invitation: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008103'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008103', 'test-hs3@gmail.com', '50000001-0000-0000-0000-000000008103', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008103'));
insert into r values ('H3 account opened BEFORE the invitation: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008103', true)), 'expired');
insert into r values ('H3 account opened BEFORE the invitation: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs3')), 'expired');
reset role;
insert into r values ('H3 account opened BEFORE the invitation: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008103'), '0');

-- H4 Google identity created AFTER the lapse
select pg_temp.hx(4, 'test-hs4@gmail.com', '41 days', '20 days', '41 days');
select pg_temp.hsign(4);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008104', 'test-hs4@gmail.com', '50000001-0000-0000-0000-000000008104', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008104'));
insert into r values ('H4 Google identity created AFTER the lapse: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008104')::text, 'false');
insert into r values ('H4 Google identity created AFTER the lapse: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008104'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008104', 'test-hs4@gmail.com', '50000001-0000-0000-0000-000000008104', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008104'));
insert into r values ('H4 Google identity created AFTER the lapse: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008104', true)), 'expired');
insert into r values ('H4 Google identity created AFTER the lapse: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs4')), 'expired');
reset role;
insert into r values ('H4 Google identity created AFTER the lapse: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008104'), '0');

-- H5 a second identity (e-mail sign-in added after Google)
select pg_temp.hx(5, 'test-hs5@gmail.com', '41 days', '41 days', '41 days');
insert into auth.identities (user_id, provider, provider_id, identity_data, created_at) values ('00000000-0000-0000-0000-000000008105', 'email', '00000000-0000-0000-0000-000000008105', '{"sub":"00000000-0000-0000-0000-000000008105","email":"test-hs5@gmail.com","email_verified":true}', now() - interval '40 days');
select pg_temp.hsign(5);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008105', 'test-hs5@gmail.com', '50000001-0000-0000-0000-000000008105', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008105'));
insert into r values ('H5 a second identity (e-mail sign-in added after Google): rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008105')::text, 'false');
insert into r values ('H5 a second identity (e-mail sign-in added after Google): not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008105'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008105', 'test-hs5@gmail.com', '50000001-0000-0000-0000-000000008105', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008105'));
insert into r values ('H5 a second identity (e-mail sign-in added after Google): accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008105', true)), 'expired');
insert into r values ('H5 a second identity (e-mail sign-in added after Google): token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs5')), 'expired');
reset role;
insert into r values ('H5 a second identity (e-mail sign-in added after Google): no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008105'), '0');

-- H6 provider_id is not the identity's sub (the session is then no current Google mailbox assertion either: email_unverified)
select pg_temp.hx(6, 'test-hs6@gmail.com', '41 days', '41 days', '41 days', null, 'g-other');
select pg_temp.hsign(6);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008106', 'test-hs6@gmail.com', '50000001-0000-0000-0000-000000008106', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008106'));
insert into r values ('H6 provider_id is not the identitys sub: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008106')::text, 'false');
insert into r values ('H6 provider_id is not the identitys sub: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008106'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008106', 'test-hs6@gmail.com', '50000001-0000-0000-0000-000000008106', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008106'));
insert into r values ('H6 provider_id is not the identitys sub: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008106', true)), 'email_unverified');
insert into r values ('H6 provider_id is not the identitys sub: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs6')), 'email_unverified');
reset role;
insert into r values ('H6 provider_id is not the identitys sub: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008106'), '0');

-- H7 address never confirmed
select pg_temp.hx(7, 'test-hs7@gmail.com', '41 days', '41 days', null);
select pg_temp.hsign(7);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008107', 'test-hs7@gmail.com', '50000001-0000-0000-0000-000000008107', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008107'));
insert into r values ('H7 address never confirmed: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008107')::text, 'false');
insert into r values ('H7 address never confirmed: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008107'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008107', 'test-hs7@gmail.com', '50000001-0000-0000-0000-000000008107', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008107'));
insert into r values ('H7 address never confirmed: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008107', true)), 'expired');
insert into r values ('H7 address never confirmed: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs7')), 'expired');
reset role;
insert into r values ('H7 address never confirmed: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008107'), '0');

-- H8 address confirmed only after the lapse
select pg_temp.hx(8, 'test-hs8@gmail.com', '41 days', '41 days', '10 days');
select pg_temp.hsign(8);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008108', 'test-hs8@gmail.com', '50000001-0000-0000-0000-000000008108', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008108'));
insert into r values ('H8 address confirmed only after the lapse: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008108')::text, 'false');
insert into r values ('H8 address confirmed only after the lapse: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008108'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008108', 'test-hs8@gmail.com', '50000001-0000-0000-0000-000000008108', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008108'));
insert into r values ('H8 address confirmed only after the lapse: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008108', true)), 'expired');
insert into r values ('H8 address confirmed only after the lapse: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs8')), 'expired');
reset role;
insert into r values ('H8 address confirmed only after the lapse: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008108'), '0');

-- H9 an e-mail change is pending
select pg_temp.hx(9, 'test-hs9@gmail.com', '41 days', '41 days', '41 days');
update auth.users set email_change = 'test-hs9-new@gmail.com', email_change_token_new = 'x', email_change_sent_at = now() - interval '2 days' where id = '00000000-0000-0000-0000-000000008109';
select pg_temp.hsign(9);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008109', 'test-hs9@gmail.com', '50000001-0000-0000-0000-000000008109', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008109'));
insert into r values ('H9 an e-mail change is pending: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008109')::text, 'false');
insert into r values ('H9 an e-mail change is pending: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008109'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008109', 'test-hs9@gmail.com', '50000001-0000-0000-0000-000000008109', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008109'));
insert into r values ('H9 an e-mail change is pending: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008109', true)), 'expired');
insert into r values ('H9 an e-mail change is pending: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs9')), 'expired');
reset role;
insert into r values ('H9 an e-mail change is pending: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008109'), '0');

-- H10 an e-mail change was sent (change trail on auth.users)
select pg_temp.hx(10, 'test-hs10@gmail.com', '41 days', '41 days', '41 days');
update auth.users set email_change_sent_at = now() - interval '35 days' where id = '00000000-0000-0000-0000-000000008110';
select pg_temp.hsign(10);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008110', 'test-hs10@gmail.com', '50000001-0000-0000-0000-000000008110', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008110'));
insert into r values ('H10 an e-mail change was sent (change trail on auth.users): rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008110')::text, 'false');
insert into r values ('H10 an e-mail change was sent (change trail on auth.users): not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008110'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008110', 'test-hs10@gmail.com', '50000001-0000-0000-0000-000000008110', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008110'));
insert into r values ('H10 an e-mail change was sent (change trail on auth.users): accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008110', true)), 'expired');
insert into r values ('H10 an e-mail change was sent (change trail on auth.users): token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs10')), 'expired');
reset role;
insert into r values ('H10 an e-mail change was sent (change trail on auth.users): no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008110'), '0');

-- H11 the address written at account creation differs (profiles.email)
select pg_temp.hx(11, 'test-hs11@gmail.com', '41 days', '41 days', '41 days');
update public.profiles set email = 'test-hs11-old@gmail.com' where id = '00000000-0000-0000-0000-000000008111';
select pg_temp.hsign(11);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008111', 'test-hs11@gmail.com', '50000001-0000-0000-0000-000000008111', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008111'));
insert into r values ('H11 the address written at account creation differs (profiles.email): rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008111')::text, 'false');
insert into r values ('H11 the address written at account creation differs (profiles.email): not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008111'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008111', 'test-hs11@gmail.com', '50000001-0000-0000-0000-000000008111', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008111'));
insert into r values ('H11 the address written at account creation differs (profiles.email): accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008111', true)), 'expired');
insert into r values ('H11 the address written at account creation differs (profiles.email): token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs11')), 'expired');
reset role;
insert into r values ('H11 the address written at account creation differs (profiles.email): no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008111'), '0');

-- H12 Workspace hd claim, no live receipt (hd is not historical evidence)
select pg_temp.hx(12, 'hs12@acme-hs.example', '41 days', '41 days', '41 days', 'acme-hs.example');
select pg_temp.hsign(12);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008112', 'hs12@acme-hs.example', '50000001-0000-0000-0000-000000008112', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008112'));
insert into r values ('H12 Workspace hd claim, no live receipt (hd is not historical evidence): rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008112')::text, 'false');
insert into r values ('H12 Workspace hd claim, no live receipt (hd is not historical evidence): not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008112'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008112', 'hs12@acme-hs.example', '50000001-0000-0000-0000-000000008112', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008112'));
insert into r values ('H12 Workspace hd claim, no live receipt (hd is not historical evidence): accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008112', true)), 'expired');
insert into r values ('H12 Workspace hd claim, no live receipt (hd is not historical evidence): token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs12')), 'expired');
reset role;
insert into r values ('H12 Workspace hd claim, no live receipt (hd is not historical evidence): no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008112'), '0');

-- H13 Google on a domain Google is not authoritative for (option B: the one-time confirmation is asked first: email_unverified)
select pg_temp.hx(13, 'hs13@consumer-hs.example', '41 days', '41 days', '41 days');
select pg_temp.hsign(13);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008113', 'hs13@consumer-hs.example', '50000001-0000-0000-0000-000000008113', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008113'));
insert into r values ('H13 Google on a domain Google is not authoritative for: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008113')::text, 'false');
insert into r values ('H13 Google on a domain Google is not authoritative for: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008113'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008113', 'hs13@consumer-hs.example', '50000001-0000-0000-0000-000000008113', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008113'));
insert into r values ('H13 Google on a domain Google is not authoritative for: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008113', true)), 'email_unverified');
insert into r values ('H13 Google on a domain Google is not authoritative for: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs13')), 'email_unverified');
reset role;
insert into r values ('H13 Google on a domain Google is not authoritative for: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008113'), '0');

-- H14 the identity now carries another address (no current mailbox assertion: email_unverified)
select pg_temp.hx(14, 'test-hs14@gmail.com', '41 days', '41 days', '41 days');
update auth.identities set identity_data = identity_data || '{"email":"test-hs14-other@gmail.com"}' where user_id = '00000000-0000-0000-0000-000000008114';
select pg_temp.hsign(14);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008114', 'test-hs14@gmail.com', '50000001-0000-0000-0000-000000008114', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008114'));
insert into r values ('H14 the identity now carries another address: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008114')::text, 'false');
insert into r values ('H14 the identity now carries another address: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008114'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008114', 'test-hs14@gmail.com', '50000001-0000-0000-0000-000000008114', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008114'));
insert into r values ('H14 the identity now carries another address: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008114', true)), 'email_unverified');
insert into r values ('H14 the identity now carries another address: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs14')), 'email_unverified');
reset role;
insert into r values ('H14 the identity now carries another address: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008114'), '0');

-- H15 onboarding finished before the lapse
select pg_temp.hx(15, 'test-hs15@gmail.com', '41 days', '41 days', '41 days');
update public.profiles set onboarded_at = now() - interval '35 days' where id = '00000000-0000-0000-0000-000000008115';
select pg_temp.hsign(15);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008115', 'test-hs15@gmail.com', '50000001-0000-0000-0000-000000008115', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008115'));
insert into r values ('H15 onboarding finished before the lapse: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008115')::text, 'false');
insert into r values ('H15 onboarding finished before the lapse: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008115'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008115', 'test-hs15@gmail.com', '50000001-0000-0000-0000-000000008115', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008115'));
insert into r values ('H15 onboarding finished before the lapse: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008115', true)), 'expired');
insert into r values ('H15 onboarding finished before the lapse: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs15')), 'expired');
reset role;
insert into r values ('H15 onboarding finished before the lapse: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008115'), '0');

-- H16 lapsed 91 days ago (outside the 90-day window)
select pg_temp.hx(16, 'test-hs16@gmail.com', '110 days', '110 days', '110 days', null, null, '112 days', '91 days');
select pg_temp.hsign(16);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008116', 'test-hs16@gmail.com', '50000001-0000-0000-0000-000000008116', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008116'));
insert into r values ('H16 lapsed 91 days ago (outside the 90-day window): rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008116')::text, 'false');
insert into r values ('H16 lapsed 91 days ago (outside the 90-day window): not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008116'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008116', 'test-hs16@gmail.com', '50000001-0000-0000-0000-000000008116', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008116'));
insert into r values ('H16 lapsed 91 days ago (outside the 90-day window): accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008116', true)), 'expired');
insert into r values ('H16 lapsed 91 days ago (outside the 90-day window): token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs16')), 'expired');
reset role;
insert into r values ('H16 lapsed 91 days ago (outside the 90-day window): no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008116'), '0');

-- H17 a live referral from the same partner is pending (live first)
select pg_temp.hx(17, 'test-hs17@gmail.com', '41 days', '41 days', '41 days');
insert into public.invitations (id, invitation_type, invited_email, external_source_slug, created_at, expires_at, status, max_uses, declared_context) values ('10000000-0000-0000-0000-000000008199', 'join_platform', 'test-hs17@gmail.com', 'hsp17', now() - interval '1 day', now() + interval '13 days', 'pending', 1, '{}');
select pg_temp.hsign(17);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008117', 'test-hs17@gmail.com', '50000001-0000-0000-0000-000000008117', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008117'));
insert into r values ('H17 a live referral from the same partner is pending (live first): rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008117')::text, 'false');
insert into r values ('H17 a live referral from the same partner is pending (live first): not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008117'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008117', 'test-hs17@gmail.com', '50000001-0000-0000-0000-000000008117', 'oauth', public.t_gts('00000000-0000-0000-0000-000000008117'));
insert into r values ('H17 a live referral from the same partner is pending (live first): accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008117', true)), 'expired');
insert into r values ('H17 a live referral from the same partner is pending (live first): token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs17')), 'expired');
reset role;
insert into r values ('H17 a live referral from the same partner is pending (live first): no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008117'), '0');

-- H18 no current Google sign-in and no proof in this session (email_unverified)
select pg_temp.hx(18, 'test-hs18@gmail.com', '41 days', '41 days', '41 days');
select pg_temp.hsign(18);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008118', 'test-hs18@gmail.com', '50000001-0000-0000-0000-000000008118', 'otp', 0);
insert into r values ('H18 no current Google sign-in and no proof in this session: rule false', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008118')::text, 'false');
insert into r values ('H18 no current Google sign-in and no proof in this session: not listed', (select count(*)::text from jsonb_array_elements(coalesce(public.list_invitations_for_me_v1(true) -> 'items', '[]'::jsonb)) e where e ->> 'id' = '10000000-0000-0000-0000-000000008118'), '0');
reset role;
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008118', 'test-hs18@gmail.com', '50000001-0000-0000-0000-000000008118', 'otp', 0);
insert into r values ('H18 no current Google sign-in and no proof in this session: accept by id with revival writes nothing', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008118', true)), 'email_unverified');
insert into r values ('H18 no current Google sign-in and no proof in this session: token door writes nothing', public.t_oc(public.accept_invitation_v2('tok-hs18')), 'email_unverified');
reset role;
insert into r values ('H18 no current Google sign-in and no proof in this session: no acceptance', (select count(*)::text from public.invitation_acceptances where invitation_id = '10000000-0000-0000-0000-000000008118'), '0');

-- H19: the #4003 LC2M shape with a real Google-created account (address confirmed at creation): the person
-- did NOT sign in with Google since the lapse and proves the mailbox in this session through the existing
-- one-time confirmation -> revived by the stable registration date (the moving observation is no longer read).
select pg_temp.hx(19, 'test-hs19@gmail.com', '41 days', '41 days', '41 days');
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008119', 'test-hs19@gmail.com', '50000001-0000-0000-0000-000000008119', 'otp', 0);
insert into r values ('H19 before the confirmation: rule false (no current mailbox)', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008119')::text, 'false');
insert into r values ('H19 invitation confirmation requested', (public.request_email_verification_v1(true)) ->> 'outcome', 'requested');
select pg_sleep(1.2);
select public.t_as_s('00000000-0000-0000-0000-000000008119', 'test-hs19@gmail.com', '50000002-0000-0000-0000-000000008119', 'otp', floor(extract(epoch from clock_timestamp()))::bigint);
insert into r values ('H19 mailed one-time link: verified', (public.confirm_my_email_v1()) ->> 'outcome', 'verified');
insert into r values ('H19 rule revives', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008119')::text, 'true');
insert into r values ('H19 accepted once', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008119', true)) || '/' || public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008119', true)), 'accepted/already_accepted');
reset role;
-- H20: the same, but the account's address was never confirmed (the #4003 LC2M fixture carried no
-- email_confirmed_at): its registration cannot be attributed, so a proof made only after the lapse
-- does not revive it (any doubt -> no revival; the partner's renewal still reaches the person).
select pg_temp.hx(20, 'test-hs20@gmail.com', '41 days', '41 days', null);
set role authenticated;
select public.t_as_s('00000000-0000-0000-0000-000000008120', 'test-hs20@gmail.com', '50000001-0000-0000-0000-000000008120', 'otp', 0);
insert into r values ('H20 invitation confirmation requested', (public.request_email_verification_v1(true)) ->> 'outcome', 'requested');
select pg_sleep(1.2);
select public.t_as_s('00000000-0000-0000-0000-000000008120', 'test-hs20@gmail.com', '50000002-0000-0000-0000-000000008120', 'otp', floor(extract(epoch from clock_timestamp()))::bigint);
insert into r values ('H20 mailed one-time link: verified', (public.confirm_my_email_v1()) ->> 'outcome', 'verified');
insert into r values ('H20 rule false (registration not attributable)', public.invitation_registered_in_time_v1('10000000-0000-0000-0000-000000008120')::text, 'false');
insert into r values ('H20 accept refused, nothing written', public.t_oc(public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000008120', true)), 'expired');
reset role;
reset role;
select case when got is not distinct from want then 'PASS' else 'FAIL' end || ' | ' || label || ' | got=' || coalesce(got,'null') || ' want=' || want from r;
select 'TOTAL ' || count(*) || ' FAIL ' || count(*) filter (where got is distinct from want) from r;

