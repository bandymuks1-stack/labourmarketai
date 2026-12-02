-- Rollback for 20261130210000_external_referral_link_and_reservation_v1
-- Drops the two new reads (nothing depends on them; the app falls back to
-- retry candidates v1 / reprocess candidates v4) and
-- restores mark_external_referral_delivery_v1 (body read 2026-11-30) and
-- confirm_my_email_v1 (body read 2026-12-01) verbatim as they are in
-- production before this migration. Same grants. Proof rows recorded meanwhile
-- in email_verifications_v1 are real confirmation clicks and are kept.
-- Apply via Supabase MCP apply_migration.

begin;

drop function if exists public.invitation_delivery_retry_candidates_v2();
drop function if exists public.external_referral_reprocess_candidates_v5();

create or replace function public.mark_external_referral_delivery_v1(
  p_invitation_id uuid,
  p_outcome       text
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_outcome not in ('sent','delivery_failed') then
    return 'invalid_outcome';
  end if;
  update public.invitations
     set delivery_status      = p_outcome,
         last_sent_at         = case when p_outcome = 'sent' then now() else last_sent_at end,
         delivery_reserved_at = null
   where id = p_invitation_id and external_source_slug is not null;
  if not found then
    return 'not_found';
  end if;
  return 'ok';
end $$;

revoke all on function public.mark_external_referral_delivery_v1(uuid, text)
  from public, anon, authenticated;
grant execute on function public.mark_external_referral_delivery_v1(uuid, text)
  to service_role;

create or replace function public.confirm_my_email_v1()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_uid uuid := auth.uid();
  v_jwt_email text := lower(nullif(trim(coalesce(auth.jwt() ->> 'email', '')), ''));
  v_live text;
  v_req public.email_verification_requests_v1%rowtype;
  v_amr jsonb := auth.jwt() -> 'amr';
  v_proof_at timestamptz;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select lower(nullif(trim(u.email), '')) into v_live from auth.users u where u.id = v_uid;
  if v_live is null or v_jwt_email is null or v_live <> v_jwt_email then
    return jsonb_build_object('outcome', 'email_changed');
  end if;
  if public.email_is_verified_v1(v_uid, v_live) then
    return jsonb_build_object('outcome', 'already_verified');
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
