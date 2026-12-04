-- Rollback for 20261204100000_confirm_my_email_token_hash_proof_v1
-- Restores confirm_my_email_v1 verbatim as it is in production before this
-- migration (the PR #3885 body, read with pg_get_functiondef 2026-12-04).
-- Same grants. Proof rows recorded meanwhile in email_verifications_v1 are
-- real confirmation clicks and are kept (evidence is never deleted).
-- Apply via Supabase MCP apply_migration.

begin;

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
  v_req public.email_verification_requests_v1%rowtype;
  v_amr jsonb := auth.jwt() -> 'amr';
  v_proof_at timestamptz;
  v_signup_at timestamptz;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select lower(nullif(trim(u.email), '')), u.email_confirmed_at
    into v_live, v_confirmed_at
    from auth.users u where u.id = v_uid;
  if v_live is null or v_jwt_email is null or v_live <> v_jwt_email then
    return jsonb_build_object('outcome', 'email_changed');
  end if;
  if public.email_is_verified_v1(v_uid, v_live) then
    return jsonb_build_object('outcome', 'already_verified');
  end if;
  -- OWNER DECISION 2026-12-01: the session was minted by verifying the mailed
  -- SIGNUP CONFIRMATION link ('email/signup' in the signed amr claim).
  if v_amr is not null and jsonb_typeof(v_amr) = 'array' and v_confirmed_at is not null then
    select max(to_timestamp((e ->> 'timestamp')::double precision)) into v_signup_at
      from jsonb_array_elements(v_amr) e
     where jsonb_typeof(e) = 'object'
       and (e ->> 'method') = 'email/signup'
       and (e ->> 'timestamp') ~ '^[0-9]+$';
    if v_signup_at is not null
       and v_signup_at >= now() - interval '1 hour'
       and v_signup_at >= v_confirmed_at - interval '1 minute' then
      insert into public.email_verifications_v1 (profile_id, email, method)
      values (v_uid, v_live, 'mailbox_proof')
      on conflict (profile_id, email) do nothing;
      delete from public.email_verification_requests_v1 where profile_id = v_uid;
      insert into public.audit_logs (actor_id, action, entity, payload)
      values (v_uid, 'email_verified', 'email_verifications_v1',
              jsonb_build_object('method', 'mailbox_proof', 'proof', 'signup_confirmation'));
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
