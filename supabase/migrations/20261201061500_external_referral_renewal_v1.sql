-- 20261201061500_external_referral_renewal_v1
--
-- RED tier (needs-human-gate): replaces two service_role-only functions with
-- the same signatures and grants, and re-creates `resend_invitation_v1` with one
-- extra DEFAULTED argument (so the existing two-argument calls resolve to it
-- unchanged) and one added grant (service_role). No table, column, RLS policy or
-- row changes. Nothing is mailed by this migration. NOT applied — production
-- apply needs the owner's approval naming the PR.
--
-- WHY (task 2026-11-30, P3; production 2026-11-30: 65 Nonstop invitations are
-- expired and unaccepted, 48 of them were mailed):
--   1. A partner row (no inviter, no organization) could not be renewed: the
--      expired page offered only "start on your own", and
--      `resend_invitation_v1` is bound to the inviter / the organization.
--   2. `reserve_external_referral_send_v1` (partner intake) and
--      `reissue_external_referral_v1` refused ANY address with a partner row
--      in delivery_status 'sent' — also when that row had expired unaccepted,
--      so a NEW referral (new leadId) for that person was never mailed.
--   3. Intake mailed a "join the platform" invitation to an address that
--      already has an account (reissue refused that; reserve did not).
--
-- WHAT:
--   * reserve_external_referral_send_v1(uuid) — the 20261028070000 body with:
--       - the 'address_already_sent' refusal ignores partner rows that are
--         expired and unaccepted (status pending/expired, expires_at <= now(),
--         accepted_at null);
--       - a new refusal 'has_account' (an auth.users row with that address),
--         checked under the same address lock. Intake then stores the row and
--         mails nothing; the person signs in through the link the partner
--         shows. Every other refusal unchanged.
--   * reissue_external_referral_v1(uuid, text) — the 20261028070000 body with
--     the same 'address_already_sent' refinement. Everything else verbatim
--     (it is still called by the delivery retry and the owner's reprocess with
--     the SAME hash under PR #3885 — the token is kept when p_new_token_hash
--     equals the stored hash). PR #3885 does not change this body.
--   * resend_invitation_v1(uuid, text, text default null) — the 20261021094000
--     body verbatim for the inviter / organization path (p_current_token_hash
--     null). NEW partner-renewal path, only when p_current_token_hash is given
--     AND the caller is service_role (the invite page's server action):
--       - the row is found by the CURRENT token hash (the link the person
--         holds); it must be a partner row (external_source_slug set, no
--         inviter, no organization), unaccepted, not revoked, with uses left,
--         consent given, and EXPIRED (status pending/expired, expires_at <=
--         now()); a live link needs no renewal;
--       - the same address lock as intake/reissue ('referral_send:' ||
--         lower(trim(address))), then: no account for the address, no partner
--         row of the address holding a reservation, no other LIVE partner row
--         of the address already mailed;
--       - at most once per 24 h per row (an earlier renewal of this row in the
--         audit log, or a mail sent within 24 h) and at most 3 per row
--         (resend_count < 3, the existing counter the retry shares);
--       - on success: the NEW token hash replaces the old one (the old link
--         stops working), expires_at = now() + 30 days, status 'pending',
--         delivery_status 'not_sent', resend_count + 1, delivery_reserved_at =
--         now() (released by mark_external_referral_delivery_v1), no scheduled
--         automatic retry; one audit row. Returns the invitation id (text) so
--         the server action can mark the delivery; every refusal returns a
--         code. The mail goes ONLY to the stored invited_email (read by the
--         action through get_invitation_signup_context_v1 with the new token):
--         no address is ever taken from the page.
--     Nothing calls this path automatically: only a person pressing the button
--     on the expired page. Historical rows are never touched by this migration.
--
-- PRIVILEGES: all three SECURITY DEFINER, search_path pinned (pg_temp last).
--   reserve_external_referral_send_v1 / reissue_external_referral_v1: EXECUTE
--     revoked from public, anon, authenticated; granted to service_role (as
--     before).
--   resend_invitation_v1(uuid, text, text): EXECUTE revoked from public, anon;
--     granted to authenticated (as before) and to service_role (NEW — the
--     partner-renewal path refuses every non-service_role caller, and an
--     authenticated caller passing p_current_token_hash gets 'not_authorized').
--   The old two-argument resend_invitation_v1(uuid, text) is dropped: it is a
--   function, holds no rows, and the defaulted re-creation answers every call
--   it answered, with the same result.
--
-- COMPOSES WITH PR #3885 (20261130210000 / 20261130210100): those migrations do
-- not touch these three functions; this file sorts after them and changes
-- none of theirs (mark_external_referral_delivery_v1 is used as #3885 leaves
-- it: 'sent' / 'delivery_failed', and 'not_sent' once #3885 is applied).
--
-- ROLLBACK: supabase/rollbacks/20261201061500_external_referral_renewal_v1.down.sql
--   (restores the 20261028070000 bodies of reserve/reissue and the
--   20261021094000 two-argument resend_invitation_v1 verbatim, with its grants).

begin;

-- Zero-row assertion for the function drop below: a function holds no rows;
-- the assertion states that no OTHER object depends on the two-argument
-- signature (DROP FUNCTION would refuse anyway, without CASCADE).
do $$
begin
  if (select count(*) from pg_depend d
        join pg_proc p on p.oid = d.refobjid
       where p.oid = 'public.resend_invitation_v1(uuid, text)'::regprocedure
         and d.deptype = 'n') > 0 then
    raise exception 'resend_invitation_v1(uuid, text) has dependants; refusing to drop';
  end if;
end $$;

drop function if exists public.resend_invitation_v1(uuid, text);

create or replace function public.resend_invitation_v1(
  p_invitation_id      uuid,
  p_new_token_hash     text,
  p_current_token_hash text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  v_inviter uuid;
  v_status  text;
  v_resends int;
  v_org     uuid;
  v_email   text;
  v_row     public.invitations%rowtype;
begin
  -- ── PARTNER RENEWAL (20261201061500): the person on an EXPIRED partner
  --    invitation page asks for a new link. Server action only (service_role).
  if p_current_token_hash is not null then
    if coalesce(auth.role(), '') <> 'service_role' then
      return 'not_authorized';
    end if;
    if p_new_token_hash is null or p_new_token_hash !~ '^[0-9a-f]{64}$'
       or p_current_token_hash !~ '^[0-9a-f]{64}$'
       or p_new_token_hash = p_current_token_hash then
      return 'invalid_token_hash';
    end if;
    -- The address lock BEFORE the row lock (the order intake, reissue and
    -- resolve use), so no two sends to one address can interleave.
    select lower(trim(invited_email)) into v_email
      from public.invitations where token_hash = p_current_token_hash;
    if v_email is null or v_email = '' then
      return 'not_found';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('referral_send:' || v_email, 0));

    select * into v_row from public.invitations
     where token_hash = p_current_token_hash for update;
    if not found
       or v_row.external_source_slug is null
       or v_row.inviter_profile_id is not null
       or v_row.organization_id is not null
       or lower(trim(v_row.invited_email)) <> v_email then
      return 'not_found';
    end if;
    if v_row.accepted_at is not null
       or v_row.revoked_at is not null
       or v_row.status not in ('pending', 'expired')
       or v_row.use_count >= v_row.max_uses then
      return 'not_pending';
    end if;
    if v_row.expires_at is null or v_row.expires_at > now() then
      return 'not_expired';
    end if;
    if v_row.consent_record is null
       or coalesce((v_row.consent_record ->> 'given')::boolean, false) is not true then
      return 'consent_required';
    end if;
    if coalesce(v_row.resend_count, 0) >= 3 then
      return 'resend_limit';
    end if;
    if (v_row.last_sent_at is not null and v_row.last_sent_at > now() - interval '24 hours')
       or exists (select 1 from public.audit_logs a
                   where a.entity = 'invitations'
                     and a.entity_id = v_row.id
                     and a.action = 'resend_invitation_v1'
                     and a.created_at > now() - interval '24 hours') then
      return 'too_soon';
    end if;
    if exists (select 1 from auth.users u where lower(u.email) = v_email) then
      return 'has_account';
    end if;
    if exists (select 1 from public.invitations o
                where o.external_source_slug is not null
                  and lower(trim(o.invited_email)) = v_email
                  and o.delivery_reserved_at is not null) then
      return 'address_reserved';
    end if;
    if exists (select 1 from public.invitations o
                where o.external_source_slug is not null
                  and o.id <> v_row.id
                  and lower(trim(o.invited_email)) = v_email
                  and o.delivery_status = 'sent'
                  and o.status = 'pending'
                  and o.accepted_at is null
                  and o.expires_at > now()) then
      return 'address_already_sent';
    end if;

    update public.invitations
       set token_hash             = p_new_token_hash,
           expires_at             = now() + interval '30 days',
           status                 = 'pending',
           delivery_status        = 'not_sent',
           resend_count           = coalesce(resend_count, 0) + 1,
           delivery_reserved_at   = now(),
           next_delivery_retry_at = null
     where id = v_row.id;

    insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
    values (null, 'resend_invitation_v1', 'invitations', v_row.id,
      jsonb_build_object('result', 'token_rotated', 'path', 'partner_renewal',
                         'resend_count', coalesce(v_row.resend_count, 0) + 1));
    return v_row.id::text;
  end if;

  -- ── INVITER / ORGANIZATION PATH — the 20261021094000 body, unchanged.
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

revoke all on function public.resend_invitation_v1(uuid, text, text) from public;
revoke all on function public.resend_invitation_v1(uuid, text, text) from anon;
grant execute on function public.resend_invitation_v1(uuid, text, text) to authenticated;
grant execute on function public.resend_invitation_v1(uuid, text, text) to service_role;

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
  -- 20261201061500: a mailed partner row that EXPIRED UNACCEPTED no longer
  -- blocks the address; a live, accepted, declined or revoked one still does.
  if exists (select 1 from public.invitations o
              where o.external_source_slug is not null
                and lower(trim(o.invited_email)) = v_email
                and o.delivery_status = 'sent'
                and not (o.accepted_at is null
                         and o.status in ('pending', 'expired')
                         and o.expires_at is not null
                         and o.expires_at <= now())) then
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
  -- 20261201061500: a mailed partner row that EXPIRED UNACCEPTED no longer
  -- blocks a NEW referral (new leadId) for the address.
  if exists (select 1 from public.invitations o
              where o.external_source_slug is not null
                and lower(trim(o.invited_email)) = v_email
                and o.delivery_status = 'sent'
                and not (o.accepted_at is null
                         and o.status in ('pending', 'expired')
                         and o.expires_at is not null
                         and o.expires_at <= now())) then
    return 'address_already_sent';
  end if;
  if exists (select 1 from public.invitations o
              where o.external_source_slug is not null
                and lower(trim(o.invited_email)) = v_email
                and o.delivery_reserved_at is not null) then
    return 'address_reserved';
  end if;
  -- 20261201061500: the address already has an account — no "join" mail.
  -- The row stays stored; the person signs in through the partner's link.
  if exists (select 1 from auth.users u
              where lower(u.email) = v_email) then
    return 'has_account';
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
