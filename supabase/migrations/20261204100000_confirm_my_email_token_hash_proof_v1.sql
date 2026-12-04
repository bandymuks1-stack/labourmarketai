-- 20261204100000_confirm_my_email_token_hash_proof_v1
--
-- RED tier (needs-human-gate, PR #4007): replaces ONE authenticated function,
-- `confirm_my_email_v1()`, with the same signature and grants. No table,
-- column, row, RLS policy or other function changes. NOT applied — production
-- apply needs the owner's approval naming the PR.
--
-- APPLY ORDER: AFTER PR #3885's 20261130210000 (this body is that body plus
-- one proof shape; the guard below refuses to run on an older body).
--
-- WHY: the owner decision of 2026-12-01 records the SIGNUP CONFIRMATION click
-- as mailbox proof by reading the signed `amr` claim 'email/signup'. GoTrue
-- issues that method ONLY on the PKCE `?code=` return (verifyGet ->
-- ParseAuthenticationMethod). With the recommended `token_hash` e-mail
-- templates the callback verifies the link itself (`verifyOtp` = POST /verify),
-- and GoTrue then mints the session with method 'otp' for EVERY type
-- (verifyPost -> issueRefreshToken(..., models.OTP, ...); read in
-- supabase/auth internal/api/verify.go, 2026-12-04). So a person who confirms
-- through a token_hash link was signed in but never recorded as verified.
--
-- CHANGE: the signup-confirmation branch also accepts an 'otp' amr entry, but
-- ONLY when that same verification is what confirmed the ADDRESS:
--   |otp timestamp - auth.users.email_confirmed_at| <= 1 minute, the otp
--   timestamp within the last hour, the live address equals the JWT `email`
--   claim (checked above, unchanged), AND phone is not the factor.
-- PHONE (review 2026-12-04): GoTrue's verifyPost mints 'otp' for EVERY type,
-- sms and phone_change included, and an amr entry carries only
-- {method, timestamp} (provider is set for SSO only), so a phone OTP is
-- indistinguishable from an e-mail OTP in the token. If phone sign-in were
-- ever enabled, an account whose e-mail was auto-confirmed in the same minute
-- as a phone OTP would otherwise pass. The otp shape therefore also requires:
-- no phone on the auth.users row, an empty JWT `phone` claim, and
-- phone_confirmed_at NOT within one minute of the otp. An account with a
-- phone simply uses the pending-request branch (unchanged).
-- GoTrue sets email_confirmed_at inside the verification that mints the otp
-- session (signupVerify / recoverVerify -> user.Confirm), so the tie means
-- "this mailed one-time token confirmed this address just now". An address
-- confirmed earlier (any later otp sign-in) is NOT proof by this branch and
-- still needs the pending-request branch (unchanged). `email_confirmed_at`
-- alone is still never proof: an auto-confirmed account has no otp session
-- minted in the same minute as its confirmation unless a mailed token did it.
-- The app has no phone sign-in (no phone otp path exists in apps/web).
-- Every other branch is byte-for-byte unchanged. The stored method stays
-- 'mailbox_proof'; the audit row says proof 'signup_confirmation' plus
-- 'amr' = 'email/signup' | 'otp'.
--
-- PRIVILEGES: SECURITY DEFINER, search_path pinned (pg_temp last). EXECUTE
-- revoked from public, anon; granted to authenticated (as before). No role
-- gains or loses anything.
--
-- ROLLBACK: supabase/rollbacks/20261204100000_confirm_my_email_token_hash_proof_v1.down.sql
--   (restores the #3885 body verbatim, read from production 2026-12-04; proof
--   rows recorded meanwhile stay: they are real confirmation clicks, and
--   evidence is never deleted).

begin;

do $$
begin
  if position('email/signup' in pg_get_functiondef('public.confirm_my_email_v1()'::regprocedure)) = 0 then
    raise exception 'apply 20261130210000 (PR #3885) first: confirm_my_email_v1 has no signup-confirmation branch';
  end if;
end $$;

create or replace function public.confirm_my_email_v1()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_jwt_email text := lower(nullif(trim(coalesce(auth.jwt() ->> 'email', '')), ''));
  v_live text;
  v_confirmed_at timestamptz;
  v_phone text;
  v_phone_confirmed_at timestamptz;
  v_jwt_phone text := nullif(trim(coalesce(auth.jwt() ->> 'phone', '')), '');
  v_req public.email_verification_requests_v1%rowtype;
  v_amr jsonb := auth.jwt() -> 'amr';
  v_proof_at timestamptz;
  v_signup_at timestamptz;
  v_otp_at timestamptz;
  v_signup_amr text := 'email/signup';
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select lower(nullif(trim(u.email), '')), u.email_confirmed_at,
         nullif(trim(coalesce(u.phone, '')), ''), u.phone_confirmed_at
    into v_live, v_confirmed_at, v_phone, v_phone_confirmed_at
    from auth.users u where u.id = v_uid;
  if v_live is null or v_jwt_email is null or v_live <> v_jwt_email then
    return jsonb_build_object('outcome', 'email_changed');
  end if;
  if public.email_is_verified_v1(v_uid, v_live) then
    return jsonb_build_object('outcome', 'already_verified');
  end if;
  -- OWNER DECISION 2026-12-01: the session was minted by verifying the mailed
  -- SIGNUP CONFIRMATION link: 'email/signup' in the signed amr claim (PKCE
  -- return), or 'otp' (token_hash link, verifyOtp) when that same verification
  -- confirmed the address (email_confirmed_at within one minute of it) and
  -- phone is not the factor (no phone on the account or in the JWT, phone not
  -- confirmed in that minute): amr 'otp' alone cannot tell e-mail from SMS.
  if v_amr is not null and jsonb_typeof(v_amr) = 'array' and v_confirmed_at is not null then
    select max(to_timestamp((e ->> 'timestamp')::double precision)) into v_signup_at
      from jsonb_array_elements(v_amr) e
     where jsonb_typeof(e) = 'object'
       and (e ->> 'method') = 'email/signup'
       and (e ->> 'timestamp') ~ '^[0-9]+$';
    if v_signup_at is null then
      select max(to_timestamp((e ->> 'timestamp')::double precision)) into v_otp_at
        from jsonb_array_elements(v_amr) e
       where jsonb_typeof(e) = 'object'
         and (e ->> 'method') = 'otp'
         and (e ->> 'timestamp') ~ '^[0-9]+$';
      if v_otp_at is not null
         and v_confirmed_at >= v_otp_at - interval '1 minute'
         and v_confirmed_at <= v_otp_at + interval '1 minute'
         and v_phone is null
         and v_jwt_phone is null
         and (v_phone_confirmed_at is null
              or v_phone_confirmed_at < v_otp_at - interval '1 minute'
              or v_phone_confirmed_at > v_otp_at + interval '1 minute') then
        v_signup_at := v_otp_at;
        v_signup_amr := 'otp';
      end if;
    end if;
    if v_signup_at is not null
       and v_signup_at >= now() - interval '1 hour'
       and v_signup_at >= v_confirmed_at - interval '1 minute' then
      insert into public.email_verifications_v1 (profile_id, email, method)
      values (v_uid, v_live, 'mailbox_proof')
      on conflict (profile_id, email) do nothing;
      delete from public.email_verification_requests_v1 where profile_id = v_uid;
      insert into public.audit_logs (actor_id, action, entity, payload)
      values (v_uid, 'email_verified', 'email_verifications_v1',
              jsonb_build_object('method', 'mailbox_proof', 'proof', 'signup_confirmation',
                                 'amr', v_signup_amr));
      return jsonb_build_object('outcome', 'verified', 'email', v_live);
    end if;
  end if;
  select * into v_req from public.email_verification_requests_v1 where profile_id = v_uid;
  if not found or v_req.requested_at < now() - interval '1 hour' then
    return jsonb_build_object('outcome', 'no_request');
  end if;
  if v_req.email <> v_live then
    return jsonb_build_object('outcome', 'email_changed');
  end if;
  if v_amr is null or jsonb_typeof(v_amr) <> 'array' then
    return jsonb_build_object('outcome', 'no_proof');
  end if;
  select max(to_timestamp((e ->> 'timestamp')::double precision)) into v_proof_at
    from jsonb_array_elements(v_amr) e
   where jsonb_typeof(e) = 'object'
     and (e ->> 'method') in ('otp', 'magiclink')
     and (e ->> 'timestamp') ~ '^[0-9]+$';
  if v_proof_at is null
     or v_proof_at < date_trunc('second', v_req.requested_at)
     or v_proof_at < now() - interval '1 hour' then
    return jsonb_build_object('outcome', 'no_proof');
  end if;
  insert into public.email_verifications_v1 (profile_id, email, method)
  values (v_uid, v_live, 'mailbox_proof')
  on conflict (profile_id, email) do nothing;
  delete from public.email_verification_requests_v1 where profile_id = v_uid;
  insert into public.audit_logs (actor_id, action, entity, payload)
  values (v_uid, 'email_verified', 'email_verifications_v1',
          jsonb_build_object('method', 'mailbox_proof'));
  return jsonb_build_object('outcome', 'verified', 'email', v_live);
end $$;

revoke all on function public.confirm_my_email_v1() from public, anon;
grant execute on function public.confirm_my_email_v1() to authenticated;

commit;
