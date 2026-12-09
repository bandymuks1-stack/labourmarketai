-- ROLLBACK of 20261210090000: restore the exact production revisions (pg_get_functiondef,
-- production 2026-12-05) of the eight functions the forward migration replaces:
--   end_org_membership_v1                  b2610f7d932b9c6d2d8fb5dab4aa0243 (20260802160000)
--   grant_org_manager                      b3111237d4aa9efced30d986e17bd4b4 (20261121100000)
--   membership_accept_v1                   55a44ff9a52aaca2edddd0a81f14b64a (20260806120000)
--   membership_revoke_v1                   ba8e240435683d2638491b4e0e16b2dd (20261021093000)
--   membership_leave_v1                    7ccb66ca6cffe112067a03e2daf79923 (20261021093000)
--   membership_change_role_v1              f6bf6a78ac5e4bae5ac328c09864cc7d (20261122140000)
--   company_memberships_protect_last_owner cbcd3d89e6e8cc50b955b14ab49872dd (20260806090000)
--   erase_user_account_v3                  e8ddba9621a9142def58c59ed00fbe65 (20261109120000)
-- Same signatures, same grants. Refuses to overwrite any revision other than 20261210090000:
-- md5(pg_get_functiondef(...)) of each live function must equal the md5 of the definition the
-- forward migration installs.
-- Data: memberships the forward version revoked STAY revoked. A rollback must never silently
-- re-grant authority that an owner removed; restore one only through membership_invite_v1.
--
-- ROLLBACK PLAN (order):
--   1. SQL first: apply this file through the owner channel (Supabase MCP apply_migration,
--      never `supabase db push`). It is one statement set with no row change; its guard
--      refuses unless every function is exactly the 20261210090000 revision.
--   2. Verify: md5(pg_get_functiondef(...)) of the eight functions equals the production
--      md5s in the forward migration's guard (end_org_membership_v1 b2610f7d...; the full
--      list is the header above). The CI step "rollback round trip" proves this on a
--      throwaway stack by re-applying the forward migration, whose guard checks them.
--   3. Code: no revert needed. apps/web/lib/operations/org-membership.ts reads only
--      `outcome` (the additive `governance_memberships_revoked` key is ignored) and maps
--      every database error to the same generic refusal, so it works with both revisions.
--      If the code is reverted too, revert it after this file; either order is safe.
--   4. Record the rollback in docs/APPLIED_LEDGER.md and the coordination register.
-- After a rollback the removed-manager defect returns for new removals; memberships already
-- revoked stay revoked.
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.end_org_membership_v1(uuid,text)'::regprocedure)) <> 'bdd5474e77199bb02df1a3623c16cf2f' THEN
    RAISE EXCEPTION 'end_org_membership_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.grant_org_manager(uuid,uuid,text)'::regprocedure)) <> '5624528faab8cd44ec8e84eb1cf3ec60' THEN
    RAISE EXCEPTION 'grant_org_manager is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_accept_v1(uuid)'::regprocedure)) <> '5640b3f62ee69baf92d0cf697752404d' THEN
    RAISE EXCEPTION 'membership_accept_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_revoke_v1(uuid)'::regprocedure)) <> '6c1eddf6eae3dd612aaa25f35ea632aa' THEN
    RAISE EXCEPTION 'membership_revoke_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_leave_v1(uuid)'::regprocedure)) <> 'b2044cb608e8a8aeab9615e275296519' THEN
    RAISE EXCEPTION 'membership_leave_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_change_role_v1(uuid,text)'::regprocedure)) <> '59cf9e9b79ab4d7db33a9368f5d83ede' THEN
    RAISE EXCEPTION 'membership_change_role_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.company_memberships_protect_last_owner()'::regprocedure)) <> 'd307e648bf5f938dea4c3b016bc0c0c7' THEN
    RAISE EXCEPTION 'company_memberships_protect_last_owner is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.erase_user_account_v3(uuid,text,uuid)'::regprocedure)) <> 'f2c1896dd46f13fc8f9d1617cd5c52f0' THEN
    RAISE EXCEPTION 'erase_user_account_v3 is not the 20261210090000 revision; review required';
  END IF;
END
$guard$;

create or replace function public.end_org_membership_v1(
  p_engagement_id uuid,
  p_reason        text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid          uuid := auth.uid();
  v_profile    uuid;
  v_org        uuid;
  v_slug       text;
  v_status     text;
  v_org_owner  uuid;
  v_capacity   text;
  v_reason     text := nullif(trim(coalesce(p_reason, '')), '');
  v_other_owners int;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_engagement_id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    v_reason := left(v_reason, 500);
  end if;

  select ec.profile_id, ec.organization_id, ec.relationship_slug, ec.status
    into v_profile, v_org, v_slug, v_status
    from public.engagement_contexts ec
   where ec.id = p_engagement_id;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if v_org is null then
    -- personal / project-only engagement: not an organization membership.
    return jsonb_build_object('outcome', 'not_org_scoped');
  end if;

  select o.owner_profile_id into v_org_owner
    from public.organizations o where o.id = v_org;

  -- ── Authority ladder ────────────────────────────────────────────────────
  if public.is_admin() then
    v_capacity := 'admin';
  elsif v_org_owner is not null and v_org_owner = uid then
    v_capacity := 'owner';
  elsif public.manages_organization(v_org)
        and v_slug not in ('owner', 'manager', 'external_manager') then
    v_capacity := 'manager';
  elsif v_profile = uid then
    v_capacity := 'self';
  else
    -- A caller with no relationship to the organization must not be able to
    -- tell an existing engagement id from a non-existent one.
    if public.manages_organization(v_org) or v_profile = uid then
      return jsonb_build_object('outcome', 'not_authorized');
    end if;
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- ── Last-owner protection (both checks, before any write) ───────────────
  if v_org_owner is not null and v_profile = v_org_owner then
    return jsonb_build_object('outcome', 'last_owner');
  end if;
  if v_slug = 'owner' then
    select count(*) into v_other_owners
      from public.engagement_contexts ec
     where ec.organization_id = v_org
       and ec.relationship_slug = 'owner'
       and ec.status = 'active'
       and ec.id <> p_engagement_id;
    if v_other_owners = 0 then
      return jsonb_build_object('outcome', 'last_owner');
    end if;
  end if;

  -- ── Idempotency: an already-ended membership is a no-op, not an error ───
  if v_status = 'ended' then
    return jsonb_build_object(
      'outcome', 'already_ended',
      'engagement_id', p_engagement_id,
      'organization_id', v_org,
      'profile_id', v_profile,
      'from_role', v_slug,
      'to_role', 'ended');
  end if;

  -- ── The state change. Never a DELETE. ───────────────────────────────────
  -- journal_review_enabled is cleared in the same statement so a re-added
  -- member never inherits a stale review grant, and is_primary is dropped so
  -- an ended engagement can no longer be anyone's primary context.
  update public.engagement_contexts
     set status                 = 'ended',
         ended_at               = coalesce(ended_at, current_date),
         journal_review_enabled = false,
         is_primary             = false,
         updated_at             = now()
   where id = p_engagement_id
     and status <> 'ended';

  -- ── Audit: who, when, from which role, to which role, why ───────────────
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (
    uid,
    'end_org_membership',
    'engagement_contexts',
    p_engagement_id,
    jsonb_build_object(
      'organization_id', v_org,
      'profile_id',      v_profile,
      'from_role',       v_slug,
      'to_role',         'ended',
      'from_status',     v_status,
      'to_status',       'ended',
      'actor_capacity',  v_capacity,
      'self_initiated',  (v_profile = uid),
      'reason',          v_reason
    ));

  return jsonb_build_object(
    'outcome', 'ended',
    'engagement_id', p_engagement_id,
    'organization_id', v_org,
    'profile_id', v_profile,
    'from_role', v_slug,
    'to_role', 'ended');
end $$;


revoke all on function public.end_org_membership_v1(uuid, text) from public;
revoke all on function public.end_org_membership_v1(uuid, text) from anon;
grant execute on function public.end_org_membership_v1(uuid, text) to authenticated;

-- grant_org_manager (20261121100000, production text)
CREATE OR REPLACE FUNCTION public.grant_org_manager(p_org_id uuid, p_profile_id uuid, p_operations_role text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid := auth.uid(); v_owner uuid; v_existing uuid; v_new uuid;
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if p_operations_role is not null and p_operations_role not in ('foreman','project_manager','site_manager','hr','company_admin') then return 'invalid_operations_role'; end if;
  select owner_profile_id into v_owner from public.organizations where id = p_org_id;
  if not found then return 'org_not_found'; end if;
  if not (public.is_admin() or (v_owner is not null and v_owner = uid)) then return 'not_owner'; end if;
  if not exists (select 1 from public.profiles where id = p_profile_id) then return 'profile_not_found'; end if;
  -- CONSENT: management authority only for a person who accepted a governance
  -- membership of THIS organization (an invitation they answered themselves).
  if not exists (select 1 from public.company_memberships m
                  where m.organization_id = p_org_id
                    and m.profile_id = p_profile_id
                    and m.status = 'active'
                    and m.role in ('owner', 'admin', 'manager', 'external_manager')) then
    return 'not_a_governance_member';
  end if;
  select id into v_existing from public.engagement_contexts
   where profile_id = p_profile_id and organization_id = p_org_id and relationship_slug = 'manager' and status = 'active' limit 1;
  if v_existing is not null then
    update public.engagement_contexts set operations_role = coalesce(p_operations_role, operations_role), updated_at = now() where id = v_existing;
    return 'already_manager';
  end if;
  insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, status, is_primary, operations_role, hash_self)
  values (p_profile_id, p_org_id, 'manager', 'active', false, p_operations_role,
     encode(extensions.digest(p_profile_id::text || ':manager:' || p_org_id::text, 'sha256'), 'hex'))
  returning id into v_new;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'grant_org_manager', 'engagement_contexts', v_new,
    jsonb_build_object('organization_id', p_org_id, 'profile_id', p_profile_id, 'relationship_slug', 'manager', 'operations_role', p_operations_role, 'result', 'granted'));
  return 'granted';
end $function$;
revoke execute on function public.grant_org_manager(uuid, uuid, text) from public, anon;
grant execute on function public.grant_org_manager(uuid, uuid, text) to authenticated;

-- membership_accept_v1 (20260806120000, production text)
CREATE OR REPLACE FUNCTION public.membership_accept_v1(p_membership_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  row_status text;
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;

  select status into row_status from public.company_memberships
   where id = p_membership_id and profile_id = uid;
  -- Foreign, missing and stale ids all answer the same — no oracle.
  if row_status is null then return 'not_invited'; end if;
  if row_status = 'active'  then return 'already_active'; end if;
  if row_status = 'revoked' then return 'not_invited'; end if;

  update public.company_memberships
     set status = 'active', accepted_at = now()
   where id = p_membership_id and profile_id = uid and status = 'invited';

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'membership_accept', 'company_memberships', p_membership_id,
    jsonb_build_object('result', 'accepted'));
  return 'accepted';
end $function$;

-- membership_revoke_v1 (20261021093000, production text)
CREATE OR REPLACE FUNCTION public.membership_revoke_v1(p_membership_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  m record;
  actor_role text;
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  select id, organization_id, profile_id, role, status into m
    from public.company_memberships where id = p_membership_id;
  if m.id is null then return 'not_found'; end if;
  actor_role := public.membership_actor_role_v1(uid, m.organization_id);
  if actor_role is null or actor_role not in ('owner','admin') then
    return 'not_found';  -- merged with missing — no oracle
  end if;
  if actor_role = 'admin' and m.role in ('owner','admin') and m.profile_id <> uid then
    return 'not_authorized';
  end if;
  if m.status = 'revoked' then return 'not_active'; end if;
  begin
    update public.company_memberships
       set status = 'revoked', revoked_at = now()
     where id = p_membership_id and status in ('invited','active');
    if m.status = 'active' then
      if coalesce(public.membership_close_governance_v1(
            m.organization_id, m.profile_id, uid, 'governance_membership_revoked') = 'last_owner', false) then
        raise exception 'last_owner_membership' using errcode = '23514';
      end if;
    end if;
  exception when check_violation then
    if sqlerrm = 'last_owner_membership' then return 'last_owner'; end if;
    raise;
  end;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'membership_revoke', 'company_memberships', p_membership_id,
    jsonb_build_object('organization_id', m.organization_id,
      'revoked_profile_id', m.profile_id, 'revoked_role', m.role,
      'result', 'revoked'));
  return 'revoked';
end $function$;

-- membership_leave_v1 (20261021093000, production text)
CREATE OR REPLACE FUNCTION public.membership_leave_v1(p_organization_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  m record;
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  select id, status into m from public.company_memberships
   where organization_id = p_organization_id and profile_id = uid
     and status in ('invited','active') limit 1;
  if m.id is null then return 'not_a_member'; end if;
  begin
    update public.company_memberships
       set status = 'revoked', revoked_at = now()
     where id = m.id;
    if m.status = 'active' then
      if coalesce(public.membership_close_governance_v1(
            p_organization_id, uid, uid, 'governance_membership_left') = 'last_owner', false) then
        raise exception 'last_owner_membership' using errcode = '23514';
      end if;
    end if;
  exception when check_violation then
    if sqlerrm = 'last_owner_membership' then return 'last_owner'; end if;
    raise;
  end;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'membership_leave', 'company_memberships', m.id,
    jsonb_build_object('organization_id', p_organization_id, 'result', 'left'));
  return 'left';
end $function$;

-- membership_change_role_v1 (20261122140000)
create or replace function public.membership_change_role_v1(
  p_membership_id uuid, p_new_role text
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  m record;
  actor_role text;
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;

  if p_new_role is null or p_new_role not in ('owner','admin','manager','external_manager','member') then
    return 'invalid_role';
  end if;

  select id, organization_id, profile_id, role, status into m
    from public.company_memberships where id = p_membership_id;
  if m.id is null then return 'not_found'; end if;

  actor_role := public.membership_actor_role_v1(uid, m.organization_id);
  if actor_role is null or actor_role not in ('owner','admin') then
    return 'not_found';  -- merged with missing — no oracle
  end if;
  -- Admin may not touch owner rows and may not grant owner.
  if actor_role = 'admin' and (m.role = 'owner' or p_new_role = 'owner') then
    return 'not_authorized';
  end if;
  if m.status <> 'active' then return 'not_active'; end if;
  if m.role = p_new_role then return 'unchanged'; end if;

  begin
    -- `"role"` quoted deliberately: the migration-safety scanner's SET ROLE
    -- detector would otherwise false-positive on this COLUMN assignment.
    update public.company_memberships set "role" = p_new_role
     where id = p_membership_id and status = 'active';
    -- A demotion closes the old role's other grant paths in the same
    -- subtransaction: owner pointer moved (or refused) and the governance
    -- engagements the new role does not carry ended.
    if p_new_role <> 'owner' then
      if coalesce(public.membership_demote_governance_v1(
            m.organization_id, m.profile_id, uid, m.role, p_new_role) = 'last_owner', false) then
        raise exception 'last_owner_membership' using errcode = '23514';
      end if;
    end if;
  exception when check_violation then
    if sqlerrm = 'last_owner_membership' then return 'last_owner'; end if;
    raise;
  end;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'membership_change_role', 'company_memberships', p_membership_id,
    jsonb_build_object('organization_id', m.organization_id,
      'from_role', m.role, 'to_role', p_new_role, 'result', 'role_changed'));
  return 'role_changed';
end $$;

revoke all on function public.membership_accept_v1(uuid) from public;
revoke all on function public.membership_accept_v1(uuid) from anon;
grant execute on function public.membership_accept_v1(uuid) to authenticated;
revoke all on function public.membership_revoke_v1(uuid) from public;
revoke all on function public.membership_revoke_v1(uuid) from anon;
grant execute on function public.membership_revoke_v1(uuid) to authenticated;
revoke all on function public.membership_leave_v1(uuid) from public;
revoke all on function public.membership_leave_v1(uuid) from anon;
grant execute on function public.membership_leave_v1(uuid) to authenticated;
revoke all on function public.membership_change_role_v1(uuid, text) from public;
revoke all on function public.membership_change_role_v1(uuid, text) from anon;
grant execute on function public.membership_change_role_v1(uuid, text) to authenticated;

-- company_memberships_protect_last_owner (20260806090000)
create or replace function public.company_memberships_protect_last_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  losing_owner boolean;
begin
  losing_owner :=
    old.role = 'owner' and old.status = 'active'
    and (tg_op = 'DELETE'
         or new.status <> 'active'
         or new.role <> 'owner');
  if losing_owner and not exists (
    select 1 from public.company_memberships m
     where m.organization_id = old.organization_id
       and m.role = 'owner' and m.status = 'active'
       and m.id <> old.id
  ) then
    raise exception 'last_owner_membership' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;
revoke all on function public.company_memberships_protect_last_owner() from public;
revoke all on function public.company_memberships_protect_last_owner() from anon;

-- erase_user_account_v3 (20261109120000)
create or replace function public.erase_user_account_v3(
  p_request_id uuid,
  p_token text,
  p_executed_by uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_auth public.privacy_erasure_authorizations_v3%rowtype;
  v_plan jsonb;
  v_user uuid;
  v_worker uuid;
  v_requested_at timestamptz;
  v_subject uuid := gen_random_uuid();
  v_emails text[];
  v_sentinel_email text;
  v_key uuid;
  v_target uuid;
  v_n bigint;
  v_receipt uuid;
  v_fail text;
  v_sqlstate text;
  r record;
  g text;
  e text;
  c text;
  v_sets text;
  v_req_status text;
begin
  if p_request_id is null or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('erased', false, 'refusals', jsonb_build_array(jsonb_build_object('reason', 'authorization invalid, expired or already used')));
  end if;

  -- 9.0 (20261109120000) lock the request row for the whole execution and
  --     re-check it: a holder's withdrawal (privacy_cancel_account_deletion_v1)
  --     either committed before this point and is seen here, or waits until
  --     this transaction ends and then finds nothing left to cancel. A closed
  --     or no-longer-confirmed request is neither consumed nor erased.
  select cr.status into v_req_status
    from public.customer_requests cr
   where cr.id = p_request_id
     for update;
  if v_req_status is null or v_req_status = 'closed'
     or not exists (select 1 from public.privacy_erasure_confirmations_v1 c where c.request_id = p_request_id) then
    return jsonb_build_object('erased', false, 'refusals', jsonb_build_array(jsonb_build_object('reason', 'request withdrawn, closed or no longer confirmed')));
  end if;

  -- 9.1 atomic single use: exactly one of any number of concurrent calls gets the row
  update public.privacy_erasure_authorizations_v3 a
     set consumed_at = now()
   where a.token_digest = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
     and a.request_id = p_request_id
     and a.consumed_at is null
     and a.expires_at > now()
  returning a.* into v_auth;
  if v_auth.id is null then
    return jsonb_build_object('erased', false, 'refusals', jsonb_build_array(jsonb_build_object('reason', 'authorization invalid, expired or already used')));
  end if;

  -- 9.2 state and plan must be exactly what the admin authorized
  if public.privacy_erasure_state_fingerprint_v3(p_request_id) is distinct from v_auth.state_fingerprint then
    update public.privacy_erasure_authorizations_v3 set outcome = 'refused: request state changed since authorization' where id = v_auth.id;
    return jsonb_build_object('erased', false, 'refusals', jsonb_build_array(jsonb_build_object('reason', 'request state changed since authorization; request a new token')));
  end if;
  v_plan := public.privacy_erasure_plan_v3(p_request_id, v_auth.external);
  if not (v_plan->>'executable')::boolean then
    update public.privacy_erasure_authorizations_v3 set outcome = 'refused: plan no longer executable' where id = v_auth.id;
    return jsonb_build_object('erased', false) || v_plan;
  end if;
  if v_plan->>'plan_digest' is distinct from v_auth.plan_digest then
    update public.privacy_erasure_authorizations_v3 set outcome = 'refused: plan changed since authorization' where id = v_auth.id;
    return jsonb_build_object('erased', false, 'refusals', jsonb_build_array(jsonb_build_object('reason', 'the plan changed since authorization; review and request a new token')));
  end if;

  select cr.profile_id, cr.created_at into v_user, v_requested_at from public.customer_requests cr where cr.id = p_request_id;
  select w.id into v_worker from public.workers w where w.profile_id = v_user limit 1;
  select coalesce(array_agg(distinct lower(x)), '{}') into v_emails
    from (select u.email::text as x from auth.users u where u.id = v_user and u.email is not null
          union select p.email from public.profiles p where p.id = v_user and p.email is not null) s;
  v_sentinel_email := 'erased-' || replace(v_subject::text, '-', '') || '@erased.invalid';

  -- 9.3 all or nothing: any failure rolls this block back and is recorded as a refusal
  begin
    -- (a) ai_runs: existing RPC (sever subject, clear AI content)
    if to_regprocedure('public.ai_runs_delink_subject(uuid)') is not null then
      perform public.ai_runs_delink_subject(v_user);
    end if;

    -- (b) value rules
    for r in select * from jsonb_to_recordset(v_plan->'actions')
               as x("table" text, "column" text, rows bigint, treatment text, match text, scrub jsonb)
             where treatment in ('pseudonymise_value', 'delete_rows', 'pseudonymise_mentions') and match is not null
    loop
      if r.treatment = 'delete_rows' then
        if r.match = 'email_exact' then
          execute format('delete from %s where lower(%I::text) = any($1)', r."table", r."column") using v_emails;
        end if;
      elsif r.treatment = 'pseudonymise_value' then
        v_sets := format('%I = $2', r."column");
        for c in select jsonb_array_elements_text(coalesce(r.scrub, '[]'::jsonb)) loop
          v_sets := v_sets || format(', %I = null', c);
        end loop;
        if r.match = 'email_exact' then
          execute format('update %s set %s where lower(%I::text) = any($1)', r."table", v_sets, r."column") using v_emails, v_sentinel_email;
        elsif r.match = 'phone_exact' then
          execute format('update %s set %s where regexp_replace(coalesce(%I::text, ''''), ''\D'', '''', ''g'') = $1', r."table", v_sets, r."column")
            using (select nullif(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), '') from public.profiles p where p.id = v_user), null;
        end if;
      else -- pseudonymise_mentions (text or jsonb): id -> tombstone, e-mail -> sentinel e-mail
        v_sets := format('%I::text', r."column");
        v_sets := format('replace(%s, $1, $2)', v_sets);
        foreach e in array v_emails loop
          v_sets := format('replace(%s, %L, %L)', v_sets, e, v_sentinel_email);
        end loop;
        execute format('update %s set %I = (%s)::%s where %I::text ilike $3 or lower(%I::text) ilike any($4)',
          r."table", r."column", v_sets,
          (select format_type(a.atttypid, a.atttypmod) from pg_attribute a where a.attrelid = r."table"::regclass and a.attname = r."column"),
          r."column", r."column")
          using v_user::text, v_subject::text, '%' || v_user::text || '%',
                coalesce((select array_agg('%' || x || '%') from unnest(v_emails) x), array['%' || v_user::text || '%']);
      end if;
    end loop;

    -- (c) FK treatments, in a deterministic order: delete, set null, sever, ledger
    for r in select * from jsonb_to_recordset(v_plan->'actions')
               as x("table" text, "column" text, parent text, rows bigint, treatment text, guards jsonb, scrub jsonb, match text)
             where match is null and treatment in ('delete_rows', 'set_null', 'sever_sentinel', 'pseudonymise_ledger')
             order by case treatment when 'delete_rows' then 1 when 'set_null' then 2 when 'sever_sentinel' then 3 else 4 end, "table", "column"
    loop
      v_key := case when r.parent = 'workers' then v_worker else v_user end;
      v_target := case when r.parent = 'workers' then public.privacy_erasure_sentinel_worker_id() else public.privacy_erasure_sentinel_profile_id() end;
      for g in select jsonb_array_elements_text(coalesce(r.guards, '[]'::jsonb)) loop
        execute format('alter table %s disable trigger %I', r."table", g);
      end loop;
      v_sets := '';
      for c in select jsonb_array_elements_text(coalesce(r.scrub, '[]'::jsonb)) loop
        v_sets := v_sets || format(', %I = null', c);
      end loop;
      if r.treatment = 'delete_rows' then
        execute format('delete from %s where %I = $1', r."table", r."column") using v_key;
      elsif r.treatment = 'set_null' then
        execute format('update %s set %I = null%s where %I = $1', r."table", r."column", v_sets, r."column") using v_key;
      elsif r.treatment = 'sever_sentinel' then
        execute format('update %s set %I = $2%s where %I = $1', r."table", r."column", v_sets, r."column") using v_key, v_target;
      else
        execute format('update %s set %I = null, erased_subject_id = $2, erased_at = now() where %I = $1', r."table", r."column", r."column") using v_key, v_subject;
      end if;
      for g in select jsonb_array_elements_text(coalesce(r.guards, '[]'::jsonb)) loop
        execute format('alter table %s enable trigger %I', r."table", g);
      end loop;
    end loop;

    -- (d) the privacy request row survives, severed and closed (Art. 5(2); E4: 3 y)
    update public.customer_requests
       set status = 'closed',
           payload = coalesce(payload, '{}'::jsonb) || jsonb_build_object('privacy_erasure', 'executed', 'erased_subject_id', v_subject)
     where id = p_request_id;

    -- (e) the account: cascades now meet only rows the registry decided as allow_cascade
    delete from auth.users where id = v_user;

    -- (f) nothing may still point at the person
    for r in
      select c.conrelid::regclass::text as tbl, a.attname::text as col,
             case c.confrelid when 'public.profiles'::regclass then 'profiles' else 'workers' end as parent
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
       where c.contype = 'f' and c.confrelid in ('public.profiles'::regclass, 'public.workers'::regclass)
    loop
      v_key := case when r.parent = 'workers' then v_worker else v_user end;
      continue when v_key is null;
      execute format('select count(*) from %s where %I = $1', r.tbl, r.col) into v_n using v_key;
      if v_n > 0 then
        raise exception 'post-check: % rows in %.% still reference the person', v_n, r.tbl, r.col using errcode = 'LME03';
      end if;
    end loop;
  exception when others then
    v_fail := sqlerrm; v_sqlstate := sqlstate;
    update public.privacy_erasure_authorizations_v3 set outcome = 'failed: ' || v_sqlstate || ' ' || left(v_fail, 200) where id = v_auth.id;
    return jsonb_build_object('erased', false,
      'refusals', jsonb_build_array(jsonb_build_object('reason', 'execution failed and was rolled back: ' || v_fail, 'sqlstate', v_sqlstate)),
      'actions', v_plan->'actions');
  end;

  -- 9.4 receipt (no identifier of the person) + authorization outcome
  insert into public.privacy_erasure_receipts_v3 (request_id, authorization_id, erased_subject_id, requested_at, executed_by, external, actions, retained)
  values (p_request_id, v_auth.id, v_subject, v_requested_at, p_executed_by, v_auth.external, v_plan->'actions', v_plan->'retained')
  returning id into v_receipt;
  update public.privacy_erasure_authorizations_v3 set outcome = 'erased', receipt_id = v_receipt where id = v_auth.id;

  return jsonb_build_object('erased', true, 'receipt_id', v_receipt, 'erased_subject_id', v_subject,
    'actions', v_plan->'actions', 'retained', v_plan->'retained');
end;
$$;
revoke all on function public.erase_user_account_v3(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.erase_user_account_v3(uuid, text, uuid) to service_role;
