-- @human-gate-approved — owner approved this SQL for production apply and merge
-- (PR #3887, 2026-12-01). Acknowledgement only; no statement changed.
-- 20261201061500_external_referral_renewal_v1
--
-- APPLY ORDER: AFTER PR #3885's 20261130210000 and 20261130210100 (this file
-- re-creates #3885's invitation_delivery_retry_candidates_v2 with one change).
--
-- RED tier (needs-human-gate): replaces four service_role-only functions with
-- the same signatures and grants, and re-creates `resend_invitation_v1` with one
-- extra DEFAULTED argument (so the existing two-argument calls resolve to it
-- unchanged) and one added grant (service_role). No table, column, RLS policy or
-- row changes. Nothing is mailed by this migration. NOT applied — production
-- apply needs the owner's approval naming the PR.
--
-- WHY (task 2026-11-30, P3; production volumes stay in the private register):
--   1. A partner row (no inviter, no organization) could not be renewed: the
--      expired page offered only "start on your own", and
--      `resend_invitation_v1` is bound to the inviter / the organization.
--   2. `reserve_external_referral_send_v1` (partner intake) and
--      `reissue_external_referral_v1` refused ANY address with a partner row
--      in delivery_status 'sent' — also when that row had expired unaccepted,
--      so a NEW referral (new leadId) for that person was never mailed.
--
-- ACCOUNT PRIVACY (owner B, 2026-12-01; independent review P1/P2-1): nothing
-- a partner can observe depends on whether an address has an account. Intake
-- (reserve) mails every consented address as on main, and the renewal treats
-- an account holder like anyone else (rotate, mail, status 'pending'). The
-- invite page already serves an account holder ("I already have an account").
-- The same holds for the automatic paths this file re-creates (review round
-- 3): the delivery retry candidates and reissue no longer exclude or refuse
-- an address with an account, so whether a partner's inviteUrl is re-issued
-- (and stops working) never depends on an account either.
--
-- WHAT:
--   * reserve_external_referral_send_v1(uuid) — the 20261028070000 body with:
--       - the 'address_already_sent' refusal ignores partner rows that are
--         expired and unaccepted (status pending/expired, expires_at <= now(),
--         accepted_at null);
--       - NO account check (as on main): an address with an account is
--         mailed like any other, so 'sent' / 'not_sent' never depends on an
--         account. Every other refusal unchanged;
--       - OWNER DECISION 2026-12-01 (b): every refusal is recorded in
--         audit_logs (action 'reserve_external_referral_send_v1', payload
--         {result: not_sent, reason}); the partner itself is answered one
--         neutral delivery value ('not_sent') for every not-sent reason
--         (decision 0033).
--   * reissue_external_referral_v1(uuid, text) — the 20261028070000 body with
--     the same 'address_already_sent' refinement and WITHOUT its 'has_account'
--     refusal (owner B: an account holder is mailed like anyone else; the
--     invite page signs them in). Everything else verbatim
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
--         now()); a live link needs no renewal; not bounced, its last
--         failure not PERMANENT, not dead-lettered;
--       - the same address lock as intake/reissue ('referral_send:' ||
--         lower(trim(address))), then: no partner row of the address holding
--         a reservation, no other LIVE partner row of the address already
--         mailed. No account check: an account holder is renewed and mailed
--         like anyone else (owner B; review P2-1);
--       - at most once per 24 h per row (an earlier renewal of this row in the
--         audit log, or a mail sent within 24 h) and at most 3 per row
--         (resend_count < 3, the existing counter the retry shares);
--       - on success: the NEW token hash replaces the old one (the old link
--         stops working), expires_at = now() + 30 days, status 'pending',
--         delivery_status 'not_sent', resend_count + 1, delivery_reserved_at =
--         now() (released by mark_external_referral_delivery_v1), no scheduled
--         automatic retry, and the new link's counters start afresh
--         (first_opened_at null: nobody has opened the NEW link;
--         delivery_attempts 0: the retry's per-link attempt budget); one
--         audit row. resend_count is NOT reset: renewals and automatic
--         retries share its three re-issues per row. Returns the invitation id (text) so
--         the server action can mark the delivery; every refusal returns a
--         code. The mail goes ONLY to the stored invited_email (read by the
--         action through get_invitation_signup_context_v1 with the new token):
--         no address is ever taken from the page.
--     RENEWAL FAILED (p_invitation_id given): when that mail does not go out,
--       the action calls the same path once more with the row id, the new
--       hash and the ORIGINAL hash; the row (found by id AND the new token,
--       renewed within the hour, the original hash matching the one the
--       renewal recorded in its audit row) has its reservation released and
--       delivery_status 'delivery_failed'. It keeps the NEW token, which
--       nobody holds: the old link is not restored, so for the holder of the
--       old link a failed mail looks the same as a sent one (owner B,
--       2026-12-01). The row STAYS pending with the renewal's 30-day expiry
--       (owner 2026-12-01: a failed send must not leave the person unable to
--       register), so the EXISTING mechanisms carry it on: the automatic
--       delivery retry (invitation_delivery_retry_candidates_v1/_v2 pick a
--       TEMPORARY failure once the action records it with a retry time) mails
--       a fresh link to the invited address, and registering with that address
--       accepts the referral without any link (list_invitations_for_me_v1 /
--       accept_invitation_by_id_v2, pending and unexpired rows only). The
--       renewal's audit row keeps counting for 24 h.
--     Nothing calls this path automatically: only a person pressing the button
--     on the expired page. OWNER DECISION 2026-12-01 (a): this covers the
--     historical expired rows too — one link per press of the person's own
--     button, nothing automatic. This migration writes no row.
--   * invitation_delivery_retry_candidates_v1 (main) and _v2 (#3885): the same
--     "a mailed sibling that expired unaccepted does not block" exemption, so a
--     new referral behind such a row is retried; and no account exclusion
--     (owner B, as reissue). Bodies otherwise verbatim
--     (v1: 20261113190000; v2: #3885's 20261130210000).
--
-- PRIVILEGES: all five SECURITY DEFINER, search_path pinned (pg_temp last).
--   reserve_external_referral_send_v1 / reissue_external_referral_v1: EXECUTE
--     revoked from public, anon, authenticated; granted to service_role (as
--     before).
--   resend_invitation_v1(uuid, text, text): EXECUTE revoked from public, anon;
--     granted to authenticated (as before) and to service_role (NEW — the
--     partner-renewal path refuses every non-service_role caller, and an
--     authenticated caller passing p_current_token_hash gets 'not_authorized').
--   invitation_delivery_retry_candidates_v1 / _v2: EXECUTE revoked from public,
--     anon, authenticated; granted to service_role (as before).
--   The old two-argument resend_invitation_v1(uuid, text) is dropped: it is a
--   function, holds no rows, and the defaulted re-creation answers every call
--   it answered, with the same result.
--
-- COMPOSES WITH PR #3885 (20261130210000 / 20261130210100), applied FIRST:
-- reserve, reissue and resend are not touched there; candidates_v2 is
-- carried forward from #3885 verbatim except the sibling predicate; the
-- renewal marks delivery with mark_external_referral_delivery_v1 as #3885
-- leaves it ('sent'; 'not_sent' for a synthetic address).
--
-- ROLLBACK: supabase/rollbacks/20261201061500_external_referral_renewal_v1.down.sql
--   (restores the 20261028070000 bodies of reserve/reissue, the
--   20261021094000 two-argument resend_invitation_v1, candidates_v1 from
--   20261113190000 and #3885's candidates_v2, verbatim, with their grants).

begin;

-- Apply order (review 2026-12-01): PR #3885's 20261130210000 must already be
-- applied (it creates external_referral_reprocess_candidates_v5 and the
-- 'not_sent' outcome this file relies on). Refuse otherwise; nothing written.
do $$
begin
  if to_regprocedure('public.external_referral_reprocess_candidates_v5()') is null then
    raise exception 'apply PR #3885 (20261130210000) first';
  end if;
end $$;

-- Belt and braces for the function drop below (review L6: DROP FUNCTION
-- without CASCADE already refuses a dependant; this only names the reason).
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
    -- RENEWAL FAILED (p_invitation_id given): the mail of a renewal just made
    -- did not go out. Called with the row id, the NEW hash as
    -- p_current_token_hash and the ORIGINAL hash as p_new_token_hash (proof:
    -- only the original hash the renewal itself recorded is accepted). Its
    -- reservation is released and the failure recorded. Its token stays the
    -- NEW one, which nobody holds: the original link is NOT restored, so a
    -- failed mail leaves the old link exactly as a sent one leaves it (owner
    -- B, 2026-12-01).
    -- The row stays pending and unexpired (the renewal's 30 days): the
    -- existing delivery retry may mail a fresh link, and registering with the
    -- invited address accepts it without a link (owner 2026-12-01: a failed
    -- send never leaves the person unable to register).
    -- The renewal's audit row keeps counting for the 24 h rule.
    if p_invitation_id is not null then
      if p_current_token_hash !~ '^[0-9a-f]{64}$'
         or p_new_token_hash is null or p_new_token_hash !~ '^[0-9a-f]{64}$' then
        return 'invalid_token_hash';
      end if;
      update public.invitations i
         set delivery_reserved_at = null,
             delivery_status      = 'delivery_failed'
       where i.id = p_invitation_id
         and i.token_hash = p_current_token_hash
         and i.external_source_slug is not null
         and i.inviter_profile_id is null
         and i.organization_id is null
         and i.accepted_at is null
         and i.status = 'pending'
         and i.expires_at > now()
         and i.delivery_status <> 'sent'
         and exists (select 1 from public.audit_logs a
                      where a.entity = 'invitations'
                        and a.entity_id = i.id
                        and a.action = 'resend_invitation_v1'
                        and a.payload ->> 'path' = 'partner_renewal'
                        and a.payload ->> 'result' = 'token_rotated'
                        and a.payload ->> 'previous_token_hash' = p_new_token_hash
                        and a.created_at > now() - interval '1 hour');
      if not found then
        return 'not_found';
      end if;
      insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
      values (null, 'resend_invitation_v1', 'invitations', p_invitation_id,
        jsonb_build_object('result', 'renewal_failed', 'path', 'partner_renewal'));
      return 'released';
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
    -- A hard-bounced address is never mailed again (the retry candidates
    -- exclude it the same way).
    if v_row.delivery_bounced_at is not null then
      return 'bounced';
    end if;
    -- Nor an address whose last failure was PERMANENT or whose delivery was
    -- dead-lettered (review P3-4): the same answer the retry already gives.
    if v_row.delivery_failure_class = 'PERMANENT'
       or v_row.delivery_dead_lettered_at is not null then
      return 'undeliverable';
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
    -- A send in progress for the address: a short-lived refusal.
    if exists (select 1 from public.invitations o
                where o.external_source_slug is not null
                  and lower(trim(o.invited_email)) = v_email
                  and o.delivery_reserved_at is not null) then
      return 'address_reserved';
    end if;
    -- No account check here (owner B; review P2-1): an account holder is
    -- renewed and mailed like anyone else, so nothing that follows depends on
    -- an account. The SAME predicate as reserve / reissue: only a mailed
    -- sibling that expired unaccepted stops blocking the address. A live
    -- mailed sibling: no mail, and the held link is retired as a renewal
    -- retires it (token replaced by one nobody holds).
    if exists (select 1 from public.invitations o
                where o.external_source_slug is not null
                  and o.id <> v_row.id
                  and lower(trim(o.invited_email)) = v_email
                  and o.delivery_status = 'sent'
                  and not (o.accepted_at is null
                           and o.status in ('pending', 'expired')
                           and o.expires_at is not null
                           and o.expires_at <= now())) then
      update public.invitations set token_hash = p_new_token_hash where id = v_row.id;
      insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
      values (null, 'resend_invitation_v1', 'invitations', v_row.id,
        jsonb_build_object('result', 'link_retired', 'path', 'partner_renewal'));
      return 'address_already_sent';
    end if;

    update public.invitations
       set token_hash             = p_new_token_hash,
           expires_at             = now() + interval '30 days',
           status                 = 'pending',
           delivery_status        = 'not_sent',
           resend_count           = coalesce(resend_count, 0) + 1,
           delivery_reserved_at   = now(),
           next_delivery_retry_at = null,
           first_opened_at        = null,
           delivery_attempts      = 0
     where id = v_row.id;

    insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
    values (null, 'resend_invitation_v1', 'invitations', v_row.id,
      jsonb_build_object('result', 'token_rotated', 'path', 'partner_renewal',
                         'resend_count', coalesce(v_row.resend_count, 0) + 1,
                         -- the OLD link's open marker, kept here before the
                         -- rotation resets the column for the new link
                         'previous_first_opened_at', v_row.first_opened_at,
                         -- sha256 of the link the person held (never the
                         -- token): the proof a failed-renewal release must
                         -- present. It is never put back on the row.
                         'previous_token_hash', p_current_token_hash));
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
  -- 20261201061500: no account check (owner B). An account holder gets the
  -- same invitation mail and signs in from the invite page, so a re-issued
  -- partner link never depends on an account.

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
  v_reason text;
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
    v_reason := 'already_sent';
  -- 20261201061500: a mailed partner row that EXPIRED UNACCEPTED no longer
  -- blocks a NEW referral (new leadId) for the address.
  elsif exists (select 1 from public.invitations o
                 where o.external_source_slug is not null
                   and lower(trim(o.invited_email)) = v_email
                   and o.delivery_status = 'sent'
                   and not (o.accepted_at is null
                            and o.status in ('pending', 'expired')
                            and o.expires_at is not null
                            and o.expires_at <= now())) then
    v_reason := 'address_already_sent';
  elsif exists (select 1 from public.invitations o
                 where o.external_source_slug is not null
                   and lower(trim(o.invited_email)) = v_email
                   and o.delivery_reserved_at is not null) then
    v_reason := 'address_reserved';
  end if;

  if v_reason is not null then
    -- OWNER DECISION 2026-12-01 (b): the partner is answered one neutral
    -- delivery value for every not-sent reason; the reason is kept HERE.
    insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
    values (null, 'reserve_external_referral_send_v1', 'invitations', p_invitation_id,
      jsonb_build_object('result', 'not_sent', 'reason', v_reason));
    return v_reason;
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

-- L3: the automatic retry reads the same exemption — a new referral behind
-- a mailed sibling that expired unaccepted is retried like any other. v1 is
-- the 20261113190000 body with the sibling predicate changed and the account
-- exclusion removed (owner B: retried like anyone else).
create or replace function public.invitation_delivery_retry_candidates_v1()
returns table (
  id                     uuid,
  invited_email          text,
  locale                 text,
  delivery_attempts      integer,
  next_delivery_retry_at timestamptz,
  expires_at             timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select i.id, i.invited_email, i.locale, i.delivery_attempts, i.next_delivery_retry_at, i.expires_at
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
     and not exists (select 1 from public.invitations o
                      where o.external_source_slug is not null
                        and o.id <> i.id
                        and lower(trim(o.invited_email)) = lower(trim(i.invited_email))
                        and (o.delivery_reserved_at is not null
                             or (o.delivery_status = 'sent'
                                 and not (o.accepted_at is null
                                          and o.status in ('pending', 'expired')
                                          and o.expires_at is not null
                                          and o.expires_at <= now()))))
   order by i.next_delivery_retry_at;
$$;

revoke all on function public.invitation_delivery_retry_candidates_v1()
  from public, anon, authenticated;
grant execute on function public.invitation_delivery_retry_candidates_v1()
  to service_role;

-- v2 is PR #3885's (20261130210000, applied BEFORE this file): its body
-- carried forward verbatim, with the same two changes as v1.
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
     and not exists (select 1 from public.invitations o
                      where o.external_source_slug is not null
                        and o.id <> i.id
                        and lower(trim(o.invited_email)) = lower(trim(i.invited_email))
                        and (o.delivery_reserved_at is not null
                             or (o.delivery_status = 'sent'
                                 and not (o.accepted_at is null
                                          and o.status in ('pending', 'expired')
                                          and o.expires_at is not null
                                          and o.expires_at <= now()))))
   order by i.next_delivery_retry_at;
$$;

revoke all on function public.invitation_delivery_retry_candidates_v2()
  from public, anon, authenticated;
grant execute on function public.invitation_delivery_retry_candidates_v2()
  to service_role;

commit;
