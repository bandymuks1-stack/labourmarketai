-- Rollback for 20261201061500_external_referral_renewal_v1.sql
-- Restores, verbatim and with their grants:
--   * reissue_external_referral_v1 and reserve_external_referral_send_v1 —
--     the 20261028070000 bodies (any 'sent' partner row of the address blocks;
--     intake does not check for an existing account);
--   * resend_invitation_v1(uuid, text) — the 20261021094000 body, executable by
--     authenticated only; the three-argument re-creation is dropped.
-- Rows renewed meanwhile keep their new token, expiry and resend_count: those
-- are real requests from the invited person, and the link they were mailed
-- must keep working. Their audit rows stay (audit_logs is append-only).

begin;

do $$
begin
  if (select count(*) from pg_depend d
        join pg_proc p on p.oid = d.refobjid
       where p.oid = 'public.resend_invitation_v1(uuid, text, text)'::regprocedure
         and d.deptype = 'n') > 0 then
    raise exception 'resend_invitation_v1(uuid, text, text) has dependants; refusing to drop';
  end if;
end $$;

drop function if exists public.resend_invitation_v1(uuid, text, text);

create or replace function public.resend_invitation_v1(p_invitation_id uuid, p_new_token_hash text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  uid uuid := auth.uid();
  v_inviter uuid;
  v_status  text;
  v_resends int;
  v_org     uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_new_token_hash is null or p_new_token_hash !~ '^[0-9a-f]{64}$' then
    return 'invalid_token_hash';
  end if;
  select inviter_profile_id, status, resend_count, organization_id
    into v_inviter, v_status, v_resends, v_org
    from public.invitations where id = p_invitation_id;
  if not found then return 'not_found'; end if;
  -- An ORGANIZATION invitation is the organization's link: only a person who
  -- holds its invitation authority NOW (invitation_org_authority_v1,
  -- 20260924150000) may re-issue it — having once clicked "invite" is not
  -- authority. Invitations with no organization stay inviter-bound.
  if v_org is not null then
    if not coalesce(public.invitation_org_authority_v1(v_org), false) then
      return 'not_authorized';
    end if;
  elsif v_inviter is distinct from uid then
    return 'not_authorized';
  end if;
  if v_status <> 'pending' then return 'not_pending'; end if;
  -- No new link into an archived organization: the pending one is closed.
  if v_org is not null and exists (
       select 1 from public.organizations o
        where o.id = v_org and o.archived_at is not null) then
    update public.invitations
       set status = 'revoked', revoked_at = now()
     where id = p_invitation_id
       and status = 'pending';
    return 'not_pending';
  end if;
  if v_resends >= 10 then return 'resend_limit'; end if;

  update public.invitations
     set token_hash = p_new_token_hash,
         expires_at = now() + interval '14 days',
         last_sent_at = null,
         delivery_status = 'not_sent',
         resend_count = resend_count + 1
   where id = p_invitation_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'resend_invitation_v1', 'invitations', p_invitation_id,
    jsonb_build_object('result', 'token_rotated', 'resend_count', v_resends + 1));
  return 'ok';
end $$;

revoke all on function public.resend_invitation_v1(uuid, text) from public;
revoke all on function public.resend_invitation_v1(uuid, text) from anon;
grant execute on function public.resend_invitation_v1(uuid, text) to authenticated;

create or replace function public.reissue_external_referral_v1(
  p_invitation_id  uuid,
  p_new_token_hash text
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text;
  v_row public.invitations%rowtype;
begin
  if p_new_token_hash is null or p_new_token_hash !~ '^[0-9a-f]{64}$' then
    return 'invalid_token_hash';
  end if;

  -- The address lock comes BEFORE the row lock, so every caller takes the two
  -- in the same order (no deadlock between two rows of one address).
  select lower(trim(invited_email)) into v_email
    from public.invitations where id = p_invitation_id;
  if v_email is null or v_email = '' then
    return 'not_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('referral_send:' || v_email, 0));

  select * into v_row from public.invitations where id = p_invitation_id for update;
  if not found or v_row.external_source_slug is null then
    return 'not_found';
  end if;
  if v_row.status <> 'pending' then
    return 'not_pending';
  end if;
  if v_row.delivery_status = 'sent' then
    return 'already_sent';
  end if;
  if exists (select 1 from public.invitations o
              where o.external_source_slug is not null
                and lower(trim(o.invited_email)) = v_email
                and o.delivery_status = 'sent') then
    return 'address_already_sent';
  end if;
  if exists (select 1 from public.invitations o
              where o.external_source_slug is not null
                and lower(trim(o.invited_email)) = v_email
                and o.delivery_reserved_at is not null) then
    return 'address_reserved';
  end if;
  if v_row.consent_record is null
     or coalesce((v_row.consent_record ->> 'given')::boolean, false) is not true then
    return 'consent_required';
  end if;
  if v_row.expires_at is null or v_row.expires_at <= now() then
    return 'expired';
  end if;
  if coalesce(v_row.resend_count, 0) >= 3 then
    return 'resend_limit';
  end if;
  -- A "join the platform" mail to someone who already has an account is wrong.
  if exists (select 1 from auth.users u
              where lower(u.email) = v_email) then
    return 'has_account';
  end if;

  update public.invitations
     set token_hash           = p_new_token_hash,
         resend_count         = coalesce(resend_count, 0) + 1,
         delivery_reserved_at = now()
   where id = p_invitation_id;
  return 'ok';
end $$;

revoke all on function public.reissue_external_referral_v1(uuid, text)
  from public, anon, authenticated;
grant execute on function public.reissue_external_referral_v1(uuid, text)
  to service_role;

create or replace function public.reserve_external_referral_send_v1(
  p_invitation_id uuid
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text;
  v_row public.invitations%rowtype;
begin
  select lower(trim(invited_email)) into v_email
    from public.invitations where id = p_invitation_id;
  if v_email is null or v_email = '' then
    return 'not_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('referral_send:' || v_email, 0));

  select * into v_row from public.invitations where id = p_invitation_id for update;
  if not found or v_row.external_source_slug is null then
    return 'not_found';
  end if;
  if v_row.delivery_status = 'sent' then
    return 'already_sent';
  end if;
  if exists (select 1 from public.invitations o
              where o.external_source_slug is not null
                and lower(trim(o.invited_email)) = v_email
                and o.delivery_status = 'sent') then
    return 'address_already_sent';
  end if;
  if exists (select 1 from public.invitations o
              where o.external_source_slug is not null
                and lower(trim(o.invited_email)) = v_email
                and o.delivery_reserved_at is not null) then
    return 'address_reserved';
  end if;

  update public.invitations
     set delivery_reserved_at = now()
   where id = p_invitation_id;
  return 'ok';
end $$;

revoke all on function public.reserve_external_referral_send_v1(uuid)
  from public, anon, authenticated;
grant execute on function public.reserve_external_referral_send_v1(uuid)
  to service_role;

commit;
