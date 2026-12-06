-- ROLLBACK for 20261204070000_invitation_registered_in_time_v1
-- Restores the six functions exactly as production has them before the
-- forward migration (bodies copied from 20261027231000, 20261201090000,
-- 20260917120000, 20260817121000 and production; md5(prosrc) of each body
-- checked against production on 2026-12-04: list_invitations_for_me_v1
-- 839f2a25e4cbe2a48bea9d9d2e555f29, list_my_referral_context_v1
-- 97be23ed68132171a233ad653c08df77, accept_invitation_by_id_v2
-- 60ddcd117be7c627a05a0d5b8ec8603d, accept_invitation_v2
-- 92f6a26a658627ed7cfd4ad78ee714d1, revoke_invitation_v1
-- 1d3957b55e2ae3dbf2d1b64653f3cd1c, decline_invitation_v2
-- ff419d8d931e4e1f03905e6aba11a31a (pg_get_functiondef, 2026-12-05); same
-- signatures, volatility, SECURITY DEFINER, search_path and grants), then
-- drops the onboarded_at trigger and its function (onboarded_at is then
-- writable on the own row again, as before), the two internal revival steps
-- (accept and decline), the row-state check (review round 24), the decline
-- door by id, the two predicates and the rule's one body (review round 27),
-- the current-address check (review round 29),
-- and the two additive indexes.
-- No rows were written by the forward migration; acceptances made through the
-- registered-in-time branch stay valid acceptances (audit marker
-- "registered_in_time": true) and are not reverted here.

begin;

set local lock_timeout = '10s';

-- The forward migration re-created the inbox with p_include_revived and
-- p_invitation_id (review round 22): drop that one, then restore the
-- zero-argument inbox.
drop function if exists public.list_invitations_for_me_v1(boolean, uuid);

create or replace function public.list_invitations_for_me_v1()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_items jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if v_email = '' then
    return jsonb_build_object('items', '[]'::jsonb);
  end if;
  if not public.session_email_verified_v1() then
    return jsonb_build_object('items', '[]'::jsonb, 'email_unverified', true);
  end if;
  select coalesce(jsonb_agg(item order by item ->> 'created_at' desc), '[]'::jsonb)
    into v_items
    from (
      select jsonb_build_object(
        'id', i.id,
        'invitation_type', i.invitation_type,
        'personal_message', i.personal_message,
        'proposed_role', i.proposed_role,
        'created_at', i.created_at,
        'expires_at', i.expires_at,
        'relationship_slug', i.relationship_slug,
        'external_source_slug', i.external_source_slug,
        'organization_name', (select coalesce(o.display_name, o.legal_name)
                                from public.organizations o
                               where o.id = i.organization_id),
        'project_title', (select p.title from public.projects p
                           where p.id = i.project_id),
        'inviter_name', (select pr.full_name from public.profiles pr
                          where pr.id = i.inviter_profile_id)
      ) as item
      from public.invitations i
      where lower(i.invited_email) = v_email
        and i.status = 'pending'
        and i.expires_at > now()
      order by i.created_at desc
      limit 50
    ) sub;
  return jsonb_build_object('items', v_items);
end $function$;

-- The forward migration re-created the onboarding suggestions with
-- p_include_revived (review round 23): drop that one, then restore the
-- four-argument function.
drop function if exists public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer, boolean);

create or replace function public.list_my_referral_context_v1(
  p_invitation_id uuid        default null,
  p_before        timestamptz default null,
  p_before_id     uuid        default null,
  p_limit         integer     default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid     uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_rows  jsonb;
  v_items jsonb;
  v_next  jsonb := null;
  v_last  jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  with feed as (
      select a.created_at as ord,
             i.id as inv_id,
             jsonb_build_object(
               'invitation_id', i.id,
               'external_source_slug', i.external_source_slug,
               'state', 'accepted',
               'declared_context', i.declared_context,
               'context_review', coalesce(a.context_review, '{}'::jsonb)
             ) as item
        from public.invitation_acceptances a
        join public.invitations i on i.id = a.invitation_id
       where a.profile_id = uid
         and a.decision = 'accepted'
         and i.external_source_slug is not null
         and i.declared_context is not null
         and (p_invitation_id is null or i.id = p_invitation_id)
      union all
      select i.created_at as ord,
             i.id as inv_id,
             jsonb_build_object(
               'invitation_id', i.id,
               'external_source_slug', i.external_source_slug,
               'state', 'pending',
               'declared_context', i.declared_context,
               'context_review', null
             ) as item
        from public.invitations i
       where v_email <> ''
         and public.session_email_verified_v1()
         and lower(i.invited_email) = v_email
         and i.status = 'pending'
         and i.expires_at > now()
         and i.external_source_slug is not null
         and i.declared_context is not null
         and (p_invitation_id is null or i.id = p_invitation_id)
         and not exists (select 1 from public.invitation_acceptances a2
                          where a2.invitation_id = i.id and a2.profile_id = uid)
  ), page as (
      select f.ord, f.inv_id, f.item
        from feed f
       where p_before is null or (f.ord, f.inv_id) < (p_before, p_before_id)
       order by f.ord desc, f.inv_id desc
       limit v_limit + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('ord', p.ord, 'inv_id', p.inv_id, 'item', p.item)
                            order by p.ord desc, p.inv_id desc), '[]'::jsonb)
    into v_rows
    from page p;

  select coalesce(jsonb_agg(e.value -> 'item' order by e.n), '[]'::jsonb)
    into v_items
    from jsonb_array_elements(v_rows) with ordinality as e(value, n)
   where e.n <= v_limit;

  -- One row beyond the page means there is more: the cursor is the last
  -- row shown.
  if jsonb_array_length(v_rows) > v_limit then
    v_last := v_rows -> (v_limit - 1);
    v_next := jsonb_build_object('before', v_last -> 'ord', 'before_id', v_last -> 'inv_id');
  end if;

  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

-- The forward migration re-created the by-id door with p_allow_revival
-- (review round 20): drop that one, then restore the one-argument door.
drop function if exists public.accept_invitation_by_id_v2(uuid, boolean);

create or replace function public.accept_invitation_by_id_v2(p_invitation_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_invited text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public.session_email_verified_v1() then
    return jsonb_build_object('outcome', 'email_unverified');
  end if;
  select lower(invited_email) into v_invited from public.invitations
   where id = p_invitation_id;
  if not found or v_invited is null or v_email = '' or v_invited <> v_email then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  return public.accept_invitation_apply_v2(p_invitation_id, uid);
end $function$;

-- accept_invitation_v2 and revoke_invitation_v1: the production bodies
-- (identical to 20260917120000 and 20260817121000; md5(prosrc)
-- 92f6a26a658627ed7cfd4ad78ee714d1 and 1d3957b55e2ae3dbf2d1b64653f3cd1c).
create or replace function public.accept_invitation_v2(
  p_token text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select id into v_id from public.invitations
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  return public.accept_invitation_apply_v2(v_id, uid);
end $$;

create or replace function public.revoke_invitation_v1(p_invitation_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  uid uuid := auth.uid();
  v_inviter uuid;
  v_status  text;
  v_org     uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select inviter_profile_id, status, organization_id
    into v_inviter, v_status, v_org
    from public.invitations where id = p_invitation_id;
  if not found then return 'not_found'; end if;
  if v_inviter is distinct from uid
     and not public.is_admin()
     and not public.invitation_org_authority_v1(v_org) then
    return 'not_authorized';
  end if;
  if v_status <> 'pending' then return 'not_pending'; end if;

  update public.invitations
     set status = 'revoked', revoked_at = now()
   where id = p_invitation_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'revoke_invitation_v1', 'invitations', p_invitation_id,
    jsonb_build_object('result', 'revoked'));
  return 'revoked';
end $$;

-- decline_invitation_v2: the production body (pg_get_functiondef read on
-- 2026-12-05; md5(prosrc) ff419d8d931e4e1f03905e6aba11a31a).
create or replace function public.decline_invitation_v2(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_row from public.invitations
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
   for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if not public.invitation_session_email_matches_v1(v_row.invited_email) then
    return jsonb_build_object('outcome', 'email_mismatch');
  end if;
  if exists (select 1 from public.invitation_acceptances
              where invitation_id = v_row.id and profile_id = uid
                and decision = 'accepted') then
    return jsonb_build_object('outcome', 'already_accepted');
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('outcome', v_row.status);
  end if;
  if v_row.expires_at <= now() then
    update public.invitations set status = 'expired' where id = v_row.id;
    return jsonb_build_object('outcome', 'expired');
  end if;

  insert into public.invitation_acceptances (invitation_id, profile_id, decision)
  values (v_row.id, uid, 'declined')
  on conflict (invitation_id, profile_id) do update
    set decision = 'declined', decided_at = now();

  if v_row.max_uses = 1 then
    update public.invitations
       set status = 'declined', declined_at = now()
     where id = v_row.id;
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'decline_invitation_v2', 'invitations', v_row.id,
    jsonb_build_object('invitation_type', v_row.invitation_type,
      'max_uses', v_row.max_uses));

  return jsonb_build_object('outcome', 'declined',
    'invitation_type', v_row.invitation_type);
end $function$;

revoke all on function public.accept_invitation_by_id_v2(uuid) from public, anon, service_role;
grant execute on function public.accept_invitation_by_id_v2(uuid) to authenticated;
revoke all on function public.list_invitations_for_me_v1() from public, anon, service_role;
grant execute on function public.list_invitations_for_me_v1() to authenticated;
revoke all on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) from public, anon, service_role;
grant execute on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) to authenticated;
revoke all on function public.accept_invitation_v2(text) from public, anon;
grant execute on function public.accept_invitation_v2(text) to authenticated;
revoke all on function public.revoke_invitation_v1(uuid) from public, anon;
grant execute on function public.revoke_invitation_v1(uuid) to authenticated;
revoke all on function public.decline_invitation_v2(text) from public, anon;
grant execute on function public.decline_invitation_v2(text) to authenticated;

drop trigger if exists trg_profiles_onboarded_at_keep on public.profiles;
drop function if exists public.profiles_onboarded_at_keep_v1();
drop function if exists public.accept_invitation_revival_v1(uuid);
drop function if exists public.decline_invitation_by_id_v1(uuid);
drop function if exists public.decline_invitation_revival_v1(uuid);
drop function if exists public.invitation_registered_in_time_v1(uuid);
drop function if exists public.invitation_registered_in_time_core_v1(uuid, boolean);
drop function if exists public.invitation_same_source_accepted_v1(uuid);
drop function if exists public.invitation_closed_for_acceptance_v1(uuid, boolean);
-- Restore both token previews before removing the private checks.
create or replace function public.get_invitation_preview_v1(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
  v_org_name text;
  v_project_title text;
  v_inviter_name text;
  v_status text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_row from public.invitations
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  v_status := case
    when v_row.status = 'pending' and v_row.expires_at <= now() then 'expired'
    else v_row.status
  end;

  select coalesce(display_name, legal_name) into v_org_name
    from public.organizations where id = v_row.organization_id;
  select title into v_project_title
    from public.projects where id = v_row.project_id;
  select coalesce(full_name, 'LabourMarket.ai') into v_inviter_name
    from public.profiles where id = v_row.inviter_profile_id;

  if not public.invitation_session_email_matches_v1(v_row.invited_email) then
    -- Addressed to someone else: the minimal public shape plus a MASKED
    -- addressee hint. No full address, no invited name, no personal message,
    -- no declared context, no demand detail.
    return jsonb_build_object(
      'outcome', 'email_mismatch',
      'invitation_type', v_row.invitation_type,
      'status', v_status,
      'organization_name', v_org_name,
      'project_title', v_project_title,
      'inviter_name', v_inviter_name,
      'relationship_slug', v_row.relationship_slug,
      'expires_at', v_row.expires_at,
      'invited_email_hint', public.invitation_mask_email_v1(v_row.invited_email));
  end if;

  return jsonb_build_object(
    'outcome', 'ok',
    'invitation_type', v_row.invitation_type,
    'status', v_status,
    'invited_email', v_row.invited_email,
    'invited_name', v_row.invited_name,
    'proposed_role', v_row.proposed_role,
    'personal_message', v_row.personal_message,
    'expires_at', v_row.expires_at,
    'organization_name', v_org_name,
    'project_title', v_project_title,
    'inviter_name', v_inviter_name,
    -- NEW 20260827200000. NULL for every pre-existing invitation.
    'relationship_slug', v_row.relationship_slug
  );
end $function$;

create or replace function public.get_invitation_preview_v2(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
  v_org_name text;
  v_project_title text;
  v_inviter_name text;
  v_status text;
  v_demand_role text;
  v_demand_country text;
  v_demand_org uuid;
  v_my_decision text;
  v_my_review jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_row from public.invitations
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  v_status := case
    when v_row.status = 'pending' and v_row.expires_at <= now() then 'expired'
    else v_row.status
  end;

  select coalesce(display_name, legal_name) into v_org_name
    from public.organizations where id = v_row.organization_id;
  select title into v_project_title
    from public.projects where id = v_row.project_id;
  select coalesce(full_name, 'LabourMarket.ai') into v_inviter_name
    from public.profiles where id = v_row.inviter_profile_id;
  if not public.invitation_session_email_matches_v1(v_row.invited_email) then
    -- Addressed to someone else: the minimal public shape plus a MASKED
    -- addressee hint. No full address, no invited name, no personal message,
    -- no declared context, no demand detail.
    return jsonb_build_object(
      'outcome', 'email_mismatch',
      'invitation_type', v_row.invitation_type,
      'status', v_status,
      'organization_name', v_org_name,
      'project_title', v_project_title,
      'inviter_name', case when v_row.inviter_profile_id is null then null else v_inviter_name end,
      'relationship_slug', v_row.relationship_slug,
      'expires_at', v_row.expires_at,
      'invited_email_hint', public.invitation_mask_email_v1(v_row.invited_email));
  end if;
  if v_row.target_request_id is not null then
    -- CORRECTED: the table's column is role_or_work_type (role_text is the
    -- worker-board RPC's projection name and does not exist here).
    select role_or_work_type, country, organization_id
      into v_demand_role, v_demand_country, v_demand_org
      from public.customer_requests where id = v_row.target_request_id;
    if v_org_name is null and v_demand_org is not null then
      select coalesce(display_name, legal_name) into v_org_name
        from public.organizations where id = v_demand_org;
    end if;
  end if;
  select decision, context_review into v_my_decision, v_my_review
    from public.invitation_acceptances
   where invitation_id = v_row.id and profile_id = uid;

  return jsonb_build_object(
    'outcome', 'ok',
    'invitation_id', v_row.id,
    'invitation_type', v_row.invitation_type,
    'status', v_status,
    'invited_email', v_row.invited_email,
    'invited_name', v_row.invited_name,
    'proposed_role', v_row.proposed_role,
    'personal_message', v_row.personal_message,
    'expires_at', v_row.expires_at,
    'organization_name', v_org_name,
    'project_title', v_project_title,
    'inviter_name', case when v_row.inviter_profile_id is null then null else v_inviter_name end,
    'relationship_slug', v_row.relationship_slug,
    'max_uses', v_row.max_uses,
    'use_count', v_row.use_count,
    'campaign_label', v_row.campaign_label,
    'demand_role_text', v_demand_role,
    'demand_country', v_demand_country,
    'external_source_slug', v_row.external_source_slug,
    'my_decision', v_my_decision,
    'has_declared_context', v_row.declared_context is not null,
    'declared_context', case when v_my_decision = 'accepted' then v_row.declared_context else null end,
    'context_review', case when v_my_decision = 'accepted' then coalesce(v_my_review, '{}'::jsonb) else null end
  );
end $function$;

drop function if exists public.invitation_account_email_current_v1();
drop index if exists public.audit_logs_invitation_link_retired_idx;
drop index if exists public.invitations_invited_email_open_idx;

-- Remove only invitation-specific session metadata. Genuine mailbox
-- confirmations, original timestamps and existing audit history survive.
drop function if exists public.confirm_my_email_v1(boolean);
drop function if exists public.request_email_verification_v1(boolean);
drop function if exists public.invitation_mailbox_current_v1();
drop function if exists public.invitation_google_identity_v1(boolean);
drop index if exists public.audit_logs_invitation_google_proof_idx;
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

alter table public.email_verifications_v1 drop column if exists invitation_proof_session;

commit;
