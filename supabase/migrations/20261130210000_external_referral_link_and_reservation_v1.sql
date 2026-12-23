-- @human-gate-approved — owner approved this SQL for production apply and merge
-- (PR #3885, 2026-12-01). Acknowledgement only; no statement changed.
-- 20261130210000_external_referral_link_and_reservation_v1
--
-- RED tier (needs-human-gate, same PR as the acceptance repair): two NEW
-- service_role-only reads, one replaced service_role-only function and one
-- replaced authenticated function (`confirm_my_email_v1`), all with the same
-- signatures and grants. No table, column, row, RLS policy or other function
-- changes. NOT applied — production apply needs the owner's approval naming
-- the PR.
--
-- WHY (task 2026-11-30, P4 + P6.3):
--   P4  The automatic delivery retry re-sends the SAME link (the token is
--       derived per partner lead in lib/invitations/referral-invite-token.ts).
--       To re-derive it, the retry needs the row's partner source, lead id and
--       current token hash; `invitation_delivery_retry_candidates_v1` returns
--       none of them, and service_role holds no SELECT on `invitations`.
--       -> `invitation_delivery_retry_candidates_v2()`: v1's rows, filters and
--          order unchanged, plus external_source_slug, external_reference and
--          token_hash. v1 stays as it is (the app falls back to it).
--       -> `external_referral_reprocess_candidates_v5()`: v4 plus
--          external_reference and token_hash, so the owner's manual reprocess
--          re-sends the same link as well (review L4). v4 stays.
--   P6.3 Intake reserves a send (`reserve_external_referral_send_v1`) before
--       mailing. A synthetic QA address is never mailed by design, and its
--       reservation was never released: `mark_external_referral_delivery_v1`
--       knew only 'sent' / 'delivery_failed'.
--       -> it also takes 'not_sent': clears `delivery_reserved_at` and leaves
--          delivery_status and last_sent_at untouched. 'sent' and
--          'delivery_failed' behave exactly as before.
--   P1  OWNER DECISION 2026-12-01: for a password account, clicking the SIGNUP
--       CONFIRMATION link proves the person owns the address. Recorded through
--       the EXISTING mailbox-proof mechanism: `confirm_my_email_v1()` (the only
--       writer of email_verifications_v1 'mailbox_proof') gains a second proof
--       shape, called by the auth callback on the confirmation return:
--         the session's signed `amr` claim carries method 'email/signup' (GoTrue
--         issues it ONLY when the mailed signup link is verified; checked read-only
--         in production 2026-12-01: every such session was confirmed after
--         signup, never an auto-confirm), its timestamp is within the last hour
--         and not before auth.users.email_confirmed_at - 1 minute, and the live
--         address equals the JWT address.
--       `email_confirmed_at` alone is NOT proof (auto-confirmed accounts carry
--       it). Only this shape needs no pending request; every other branch is
--       unchanged. The stored method stays 'mailbox_proof'; the audit row says
--       `proof: signup_confirmation`.
--
-- PRIVILEGES: all four functions SECURITY DEFINER, search_path pinned
-- (pg_temp last). The three referral functions: EXECUTE revoked from public,
-- anon, authenticated, granted to service_role only. confirm_my_email_v1:
-- EXECUTE revoked from public, anon, granted to authenticated (as before).
-- No role gains or loses anything.
--
-- ROLLBACK: supabase/rollbacks/20261130210000_external_referral_link_and_reservation_v1.down.sql
--   (drops the two new reads, restores mark_external_referral_delivery_v1 and
--   confirm_my_email_v1 verbatim; proof rows recorded meanwhile stay: they are
--   real confirmation clicks, and evidence is never deleted).

begin;

create or replace function public.invitation_delivery_retry_candidates_v2()
returns table (
  id                     uuid,
  invited_email          text,
  locale                 text,
  delivery_attempts      integer,
  next_delivery_retry_at timestamptz,
  expires_at             timestamptz,
  external_source_slug   text,
  external_reference     text,
  token_hash             text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select i.id, i.invited_email, i.locale, i.delivery_attempts, i.next_delivery_retry_at, i.expires_at,
         i.external_source_slug, i.external_reference, i.token_hash
    from public.invitations i
   where i.external_source_slug is not null
     and i.status = 'pending'
     and i.delivery_status = 'delivery_failed'
     and i.delivery_failure_class = 'TEMPORARY'
     and i.delivery_dead_lettered_at is null
     and i.delivery_bounced_at is null
     and i.next_delivery_retry_at is not null
     and i.next_delivery_retry_at <= now()
     and i.delivery_reserved_at is null
     and i.first_opened_at is null
     and coalesce((i.consent_record ->> 'given')::boolean, false)
     and (i.expires_at is null or i.expires_at > now())
     and nullif(trim(i.invited_email), '') is not null
     and not exists (select 1 from auth.users u
                      where lower(u.email) = lower(trim(i.invited_email)))
     and not exists (select 1 from public.invitations o
                      where o.external_source_slug is not null
                        and o.id <> i.id
                        and lower(trim(o.invited_email)) = lower(trim(i.invited_email))
                        and (o.delivery_status = 'sent' or o.delivery_reserved_at is not null))
   order by i.next_delivery_retry_at;
$$;

revoke all on function public.invitation_delivery_retry_candidates_v2()
  from public, anon, authenticated;
grant execute on function public.invitation_delivery_retry_candidates_v2()
  to service_role;

-- L4: the owner's MANUAL reprocess re-sends the same link too. v5 = v4 plus
-- the lead id and the current token hash; v4 stays as it is.
create or replace function public.external_referral_reprocess_candidates_v5()
returns table (
  id uuid,
  invited_email text,
  locale text,
  created_at timestamptz,
  expires_at timestamptz,
  status text,
  delivery_status text,
  consent_given boolean,
  external_source_slug text,
  has_account boolean,
  address_already_sent boolean,
  delivery_reserved_at timestamptz,
  address_reserved boolean,
  first_opened_at timestamptz,
  delivery_failure_class text,
  external_reference text,
  token_hash text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select v.id, v.invited_email, v.locale, v.created_at, v.expires_at, v.status, v.delivery_status,
         v.consent_given, v.external_source_slug, v.has_account, v.address_already_sent,
         v.delivery_reserved_at, v.address_reserved, v.first_opened_at, v.delivery_failure_class,
         i.external_reference, i.token_hash
    from public.external_referral_reprocess_candidates_v4() v
    join public.invitations i on i.id = v.id;
$$;

revoke all on function public.external_referral_reprocess_candidates_v5()
  from public, anon, authenticated;
grant execute on function public.external_referral_reprocess_candidates_v5()
  to service_role;

create or replace function public.mark_external_referral_delivery_v1(
  p_invitation_id uuid,
  p_outcome       text
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_outcome not in ('sent','delivery_failed','not_sent') then
    return 'invalid_outcome';
  end if;
  if p_outcome = 'not_sent' then
    -- Nothing was sent (a synthetic QA address): release the reservation only.
    update public.invitations
       set delivery_reserved_at = null
     where id = p_invitation_id and external_source_slug is not null;
  else
    update public.invitations
       set delivery_status      = p_outcome,
           last_sent_at         = case when p_outcome = 'sent' then now() else last_sent_at end,
           delivery_reserved_at = null
     where id = p_invitation_id and external_source_slug is not null;
  end if;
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
