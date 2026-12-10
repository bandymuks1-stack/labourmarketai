-- ROLLBACK of 20261210090000: restore twelve functions plus the two legacy
-- location RPCs only where present (pg_get_functiondef), restore the
-- USING text of the four LMC read policies it narrows, and drop the one internal function it
-- creates (membership_close_removed_access_v1):
--   end_org_membership_v1                  b2610f7d932b9c6d2d8fb5dab4aa0243 (20260802160000)
--   grant_org_manager                      b3111237d4aa9efced30d986e17bd4b4 (20261121100000)
--   membership_accept_v1                   55a44ff9a52aaca2edddd0a81f14b64a (20260806120000)
--   membership_revoke_v1                   ba8e240435683d2638491b4e0e16b2dd (20261021093000)
--   membership_leave_v1                    7ccb66ca6cffe112067a03e2daf79923 (20261021093000)
--   membership_change_role_v1              f6bf6a78ac5e4bae5ac328c09864cc7d (20261122140000)
--   company_memberships_protect_last_owner cbcd3d89e6e8cc50b955b14ab49872dd (20260806090000)
--   erase_user_account_v3                  e8ddba9621a9142def58c59ed00fbe65 (20261109120000)
--   creator_governance_ended_v1            04463cff226f446172167171b8236bad (20261122140000)
--   disband_team_v1                        042a646305256ceaa59a2d3839cbe5fb (20261021120000)
--   end_roster_link_v1                     ce926caf9955f16381236b929ec68e7f (20260919150000)
--   save_company_location_v1               e822e8b90d9613f6359de60d2fd18226 (20260713120000)
--   remove_company_location_v1             22193a55c8b574adb8a70168de315f99 (20260713120000)
--   can_access_match                       f9839edc5414579e9cecfb3d1b52df21 (0001_initial_schema, LF)
--                                          ff883888f161519a3a0562ddd213692a (same body, CRLF)
-- Policies (USING text from 20260720190000; md5(pg_policies.qual)):
--   lmc_accounts_select                    38fa96fca70e92b3d1b749afbec007b2
--   lmc_transactions_select                fec847acc50dae03f55a3077460fb49c
--   lmc_lots_select                        f472dd87056e1471bb3d89bd44a6c101
--   lmc_lot_consumptions_select            6f6dec75d3ed3ed3bd719695c9a89f96
-- Same signatures, same grants; each policy keeps its command, role and PERMISSIVE. Refuses to
-- overwrite any revision other than 20261210090000: md5(pg_get_functiondef(...)) of each live
-- function, and md5(qual) of each policy, must equal what the forward migration installs.
-- APPLY AS ONE TRANSACTION (Supabase MCP apply_migration, or psql -1): no BEGIN / COMMIT here.
-- Data: memberships the forward version revoked STAY revoked, and conversation participations
-- it ended stay ended. A rollback must never silently re-grant authority or access that a
-- removal ended; restore a membership only through membership_invite_v1 and a participant
-- only through add_conversation_participant_v1.
--
-- ROLLBACK PLAN (order):
--   1. SQL first: apply this file through the owner channel (Supabase MCP apply_migration,
--      never `supabase db push`). It is one statement set with no row change; its guard
--      refuses unless every function is exactly the 20261210090000 revision.
--   2. Verify: md5(pg_get_functiondef(...)) of all applicable functions, and md5(qual) of the
--      four LMC read policies, equal the production
--      md5s in the forward migration's guard (end_org_membership_v1 b2610f7d...; the full
--      list is the header above). The CI step "rollback round trip" proves this on a
--      throwaway stack by re-applying the forward migration, whose guard checks them.
--   3. Code: no revert needed. apps/web/lib/operations/org-membership.ts reads only
--      `outcome` (the additive `governance_memberships_revoked`, `member_memberships_revoked`
--      and `conversations_revoked` keys are ignored) and maps
--      every database error to the same generic refusal, so it works with both revisions.
--      If the code is reverted too, revert it after this file; either order is safe.
--   4. Record the rollback in docs/APPLIED_LEDGER.md and the coordination register.
-- After a rollback the removed-manager defect and the four removal gaps return for new
-- removals; memberships and conversation participations already ended stay ended.
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.end_org_membership_v1(uuid,text)'::regprocedure)) <> 'b859dc191a4f8cbbdf12494f06174480' THEN
    RAISE EXCEPTION 'end_org_membership_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.grant_org_manager(uuid,uuid,text)'::regprocedure)) <> '5624528faab8cd44ec8e84eb1cf3ec60' THEN
    RAISE EXCEPTION 'grant_org_manager is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_accept_v1(uuid)'::regprocedure)) <> '5640b3f62ee69baf92d0cf697752404d' THEN
    RAISE EXCEPTION 'membership_accept_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_revoke_v1(uuid)'::regprocedure)) <> 'eb4e954de8712355ebbadcfdc3bfe7e7' THEN
    RAISE EXCEPTION 'membership_revoke_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_leave_v1(uuid)'::regprocedure)) <> '2d61c88e77377d72ca9c007f3f5f9984' THEN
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
  IF md5(pg_get_functiondef('public.creator_governance_ended_v1(uuid)'::regprocedure)) <> '421076c52d9dee605353fc3c3b03af82' THEN
    RAISE EXCEPTION 'creator_governance_ended_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.disband_team_v1(uuid)'::regprocedure)) <> '6ae147ece29eaa112eb11c7f7b4054e1' THEN
    RAISE EXCEPTION 'disband_team_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.end_roster_link_v1(text,uuid,uuid,text)'::regprocedure)) <> '455c6f91148e609b767daf5b0ea54a0c' THEN
    RAISE EXCEPTION 'end_roster_link_v1 is not the 20261210090000 revision; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_close_removed_access_v1(uuid,uuid,uuid,text,boolean)'::regprocedure)) <> '831ca6feb4e3940998937b4edc52ff22' THEN
    RAISE EXCEPTION 'membership_close_removed_access_v1 is not the 20261210090000 revision; review required';
  END IF;
  -- 20260713120000 was superseded by work_objects and never installed on the live stack.
  -- A full historical replay has the complete legacy surface. Reject partial catalogs.
  IF num_nonnulls(to_regclass('public.company_locations')::oid,
                  to_regprocedure('public.save_company_location_v1(text,text,text,text,text,double precision,double precision)')::oid,
                  to_regprocedure('public.remove_company_location_v1(uuid)')::oid) NOT IN (0, 3) THEN
    RAISE EXCEPTION 'incomplete legacy company locations; review required';
  END IF;
  IF to_regclass('public.company_locations') IS NOT NULL THEN
    IF md5(pg_get_functiondef('public.save_company_location_v1(text,text,text,text,text,double precision,double precision)'::regprocedure)) <> '307a80c991879a7cac73831ee83b052e' THEN
      RAISE EXCEPTION 'save_company_location_v1 is not the 20261210090000 revision; review required';
    END IF;
    IF md5(pg_get_functiondef('public.remove_company_location_v1(uuid)'::regprocedure)) <> '4451e4f2081644e1772e7558bd6643f7' THEN
      RAISE EXCEPTION 'remove_company_location_v1 is not the 20261210090000 revision; review required';
    END IF;
  END IF;
  IF md5(pg_get_functiondef('public.can_access_match(uuid)'::regprocedure)) NOT IN
       ('1eb09e5cd4f9a804b9103b649592c3b3', '27ff1091451de0d5104a8f78db348ae1') THEN
    RAISE EXCEPTION 'can_access_match is not the 20261210090000 revision; review required';
  END IF;
  IF (SELECT count(*) FROM pg_policies p
       WHERE p.schemaname = 'public'
         AND p.cmd = 'SELECT' AND p.permissive = 'PERMISSIVE'
         AND p.roles = '{authenticated}'::name[] AND p.with_check IS NULL
         AND (p.tablename, p.policyname, md5(p.qual)) IN (
               ('lmc_accounts',         'lmc_accounts_select',         '1f106c1db1ca9eb6fd1e94e47bc7e99c'),
               ('lmc_transactions',     'lmc_transactions_select',     '551916907b3fa6d8600392cb18032a3e'),
               ('lmc_lots',             'lmc_lots_select',             '3e9f3cf3b3433e349b215cb46c21554e'),
               ('lmc_lot_consumptions', 'lmc_lot_consumptions_select', '3531c32f25318249cf8e3d8e7584d419'))) <> 4
     OR (SELECT count(*) FROM pg_policies p
          WHERE p.schemaname = 'public'
            AND p.tablename IN ('lmc_accounts', 'lmc_transactions', 'lmc_lots', 'lmc_lot_consumptions')) <> 4 THEN
    RAISE EXCEPTION 'LMC read policies are not the 20261210090000 revision; review required';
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

-- ── creator_governance_ended_v1: the 20261122140000 revision ────────────
create or replace function public.creator_governance_ended_v1(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select p_organization_id is not null
     and (
       -- ended: an accepted membership revoked, and no active one
       (exists (
          select 1 from public.company_memberships r
           where r.organization_id = p_organization_id
             and r.profile_id = auth.uid()
             and r.status = 'revoked'
             and r.accepted_at is not null)
        and not exists (
          select 1 from public.company_memberships l
           where l.organization_id = p_organization_id
             and l.profile_id = auth.uid()
             and l.status = 'active'))
       -- demoted: the active membership names a role below admin
       or exists (
          select 1 from public.company_memberships d
           where d.organization_id = p_organization_id
             and d.profile_id = auth.uid()
             and d.status = 'active'
             and d.role not in ('owner', 'admin'))
     )
$$;

revoke all on function public.creator_governance_ended_v1(uuid) from public, anon;
grant execute on function public.creator_governance_ended_v1(uuid) to authenticated;

-- ── disband_team_v1: the 20261021120000 revision (its pg_get_functiondef text) ──
CREATE OR REPLACE FUNCTION public.disband_team_v1(p_team_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid       uuid := auth.uid();
  v_team    public.organizations%rowtype;
  v_ec      record;
  v_out     text;
  v_members int := 0;
  v_invites int := 0;
  v_member_invites int := 0;
  v_offers  int := 0;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_team
    from public.organizations o
   where o.id = p_team_id
     and o.owner_profile_id = uid
     and o.organization_type = 'team';
  if not found then
    return 'not_found';
  end if;
  if v_team.archived_at is not null then
    return 'already_disbanded';
  end if;

  -- CHANGED (20261021120000): serialise with hand_off_team_demand_offer_v1,
  -- which locks the offer row. The brigade's open offers are locked first, so
  -- a concurrent hand-off either finished before this check (its active
  -- assignment refuses below) or finds the offer withdrawn afterwards
  -- (offer_not_accepted).
  perform 1 from public.team_demand_offers d
    where d.team_org_id = p_team_id and d.status in ('offered', 'accepted')
    order by d.id
    for update;

  if exists (select 1 from public.team_assignments a
              where a.team_org_id = p_team_id and a.status = 'active')
     or exists (select 1 from public.team_demand_offers d
                  join public.customer_requests cr on cr.id = d.request_id
                 where d.team_org_id = p_team_id and d.status in ('offered', 'accepted')
                   -- CHANGED (20261021120000): an offer on a need its buyer has
                   -- CLOSED is no longer open work.
                   and cr.status <> 'closed')
     or exists (select 1 from public.team_enquiries e
                 where e.team_org_id = p_team_id and e.status = 'created') then
    return 'has_open_work';
  end if;

  begin
    for v_ec in
      select ec.id
        from public.engagement_contexts ec
       where ec.organization_id = p_team_id
         and ec.status = 'active'
         -- The owner's own 'owner' engagement stays: end_org_membership_v1
         -- refuses the last owner by design, and an archived organization is
         -- already left out of every workspace read with its memberships kept
         -- as history (lib/company/archived-organizations.ts) — the same
         -- treatment the 2026-09-23 org consolidation gave archived orgs.
         and ec.profile_id is distinct from v_team.owner_profile_id
       order by ec.created_at
    loop
      v_out := public.end_engagement_lifecycle_v1(v_ec.id::text, 'other', 'team_disbanded');
      if v_out not in ('ended', 'already_ended') then
        raise exception 'member_end_failed:%', v_out using errcode = 'P0001';
      end if;
      v_members := v_members + 1;
    end loop;

    -- CHANGED (20261021120000): every open offer left here is on a need its
    -- buyer CLOSED (checked above). It is withdrawn with the brigade, so no
    -- later hand-off can assign a disbanded brigade. Rows are kept.
    update public.team_demand_offers
       set status = 'withdrawn'
     where team_org_id = p_team_id
       and status in ('offered', 'accepted');
    get diagnostics v_offers = row_count;

    -- An invitation into a disbanded brigade is dead: every pending link
    -- (any invitation type addressed to this organization) and every pending
    -- governance invitation is revoked. Rows are kept as history.
    update public.invitations
       set status = 'revoked', revoked_at = now()
     where organization_id = p_team_id
       and status = 'pending';
    get diagnostics v_invites = row_count;

    update public.company_memberships
       set status = 'revoked', revoked_at = now()
     where organization_id = p_team_id
       and status = 'invited';
    get diagnostics v_member_invites = row_count;

    update public.organizations
       set archived_at = now(),
           archived_reason = 'team_disbanded'
     where id = p_team_id
       and archived_at is null;

    insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
    values (uid, 'disband_team_v1', 'organizations', p_team_id,
      jsonb_build_object(
        'organization_type', 'team',
        'members_ended', v_members,
        'invitations_revoked', v_invites,
        'membership_invitations_revoked', v_member_invites,
        'closed_need_offers_withdrawn', v_offers,
        'result', 'disbanded'));
  exception when sqlstate 'P0001' then
    -- Subtransaction rolled back: every membership ended above is restored.
    return 'member_end_failed';
  end;

  return 'disbanded';
end $function$;

revoke all on function public.disband_team_v1(uuid) from public;
revoke all on function public.disband_team_v1(uuid) from anon;
grant execute on function public.disband_team_v1(uuid) to authenticated;

-- ── end_roster_link_v1: the 20260919150000 revision ─────────────────────
create or replace function public.end_roster_link_v1(
  p_kind          text,
  p_org_legacy_id uuid,
  p_worker_id     uuid,
  p_reason        text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid            uuid := auth.uid();
  v_reason       text := nullif(btrim(coalesce(p_reason, '')), '');
  v_status       text;
  v_profile      uuid;
  v_capacity     text;
  v_org          uuid;
  v_engagement   uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('company', 'agency') then
    return jsonb_build_object('outcome', 'invalid');
  end if;
  if p_org_legacy_id is null or p_worker_id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    v_reason := left(v_reason, 500);
  end if;

  -- The subject: the worker row's own profile.
  select w.profile_id into v_profile from public.workers w where w.id = p_worker_id;

  -- ROW LOCK on the link, per kind.
  if p_kind = 'company' then
    select cw.status into v_status
      from public.company_workers cw
     where cw.company_id = p_org_legacy_id and cw.worker_id = p_worker_id
       for update;
  else
    select aw.status into v_status
      from public.agency_workers aw
     where aw.agency_id = p_org_legacy_id and aw.worker_id = p_worker_id
       for update;
  end if;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- ── Authority ladder (the end_org_membership_v1 shape) ────────────────────
  if public.is_admin() then
    v_capacity := 'admin';
  elsif (p_kind = 'company' and public.owns_company(p_org_legacy_id))
     or (p_kind = 'agency'  and public.owns_agency(p_org_legacy_id)) then
    v_capacity := 'owner';
  elsif v_profile is not null and v_profile = uid then
    v_capacity := 'self';
  else
    -- No standing: indistinguishable from a link that does not exist.
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- ── Idempotency ───────────────────────────────────────────────────────────
  if v_status = 'removed' then
    return jsonb_build_object('outcome', 'already_removed');
  end if;

  -- ── The state change. Never a DELETE. ─────────────────────────────────────
  if p_kind = 'company' then
    update public.company_workers
       set status = 'removed', journal_review_enabled = false, updated_at = now()
     where company_id = p_org_legacy_id and worker_id = p_worker_id;
    select o.id into v_org from public.organizations o where o.legacy_company_id = p_org_legacy_id limit 1;
  else
    update public.agency_workers
       set status = 'removed', journal_review_enabled = false, updated_at = now()
     where agency_id = p_org_legacy_id and worker_id = p_worker_id;
    select o.id into v_org from public.organizations o where o.legacy_agency_id = p_org_legacy_id limit 1;
  end if;

  -- The membership the acceptance provisioned ends with the link it came from.
  if v_org is not null and v_profile is not null then
    update public.engagement_contexts
       set status = 'ended',
           ended_at = coalesce(ended_at, current_date),
           journal_review_enabled = false,
           is_primary = false,
           updated_at = now()
     where profile_id = v_profile
       and organization_id = v_org
       and relationship_slug = 'employee'
       and status = 'active'
    returning id into v_engagement;
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'end_roster_link',
          case when p_kind = 'company' then 'company_workers' else 'agency_workers' end,
          p_worker_id,
          jsonb_build_object(
            'kind', p_kind,
            'org_legacy_id', p_org_legacy_id,
            'worker_id', p_worker_id,
            'profile_id', v_profile,
            'from_status', v_status,
            'to_status', 'removed',
            'actor_capacity', v_capacity,
            'self_initiated', (v_profile = uid),
            'engagement_ended', v_engagement,
            'reason', v_reason));

  return jsonb_build_object(
    'outcome', 'removed',
    'actor_capacity', v_capacity,
    'engagement_ended', v_engagement is not null);
end $$;

revoke all on function public.end_roster_link_v1(text, uuid, uuid, text) from public, anon;
grant execute on function public.end_roster_link_v1(text, uuid, uuid, text) to authenticated;


-- ── The remaining direct creator checks: the exact previous revisions and grants ──
-- save_company_location_v1 / remove_company_location_v1: 20260713120000, byte for byte.
-- Keep both location RPCs and their grants absent on the work_objects-only stack.
DO $legacy_locations$
BEGIN
  IF to_regclass('public.company_locations') IS NOT NULL THEN
create or replace function public.save_company_location_v1(
  p_kind      text,
  p_country   text,
  p_region    text default null,
  p_city      text default null,
  p_label     text default null,
  p_latitude  double precision default null,
  p_longitude double precision default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid;
  v_count int;
  v_id uuid;
begin
  select c.id into v_company_id
  from public.companies c
  where c.profile_id = auth.uid();
  if v_company_id is null then
    raise exception 'not_company_owner' using errcode = '42501';
  end if;

  if p_kind not in ('headquarters','operating','desired_market') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if p_country is null or p_country !~ '^[A-Z]{2}$' then
    raise exception 'invalid_country' using errcode = '22023';
  end if;

  select count(*) into v_count
  from public.company_locations
  where company_id = v_company_id;
  if v_count >= 50 then
    raise exception 'location_cap_reached' using errcode = 'P0001';
  end if;

  -- Single-HQ contract: saving a headquarters replaces the previous one.
  if p_kind = 'headquarters' then
    delete from public.company_locations
    where company_id = v_company_id and kind = 'headquarters';
  end if;

  insert into public.company_locations
    (company_id, kind, country, region, city, label, latitude, longitude, created_by)
  values
    (v_company_id, p_kind, p_country,
     nullif(btrim(coalesce(p_region, '')), ''),
     nullif(btrim(coalesce(p_city, '')), ''),
     nullif(btrim(coalesce(p_label, '')), ''),
     p_latitude, p_longitude, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.remove_company_location_v1(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int;
begin
  delete from public.company_locations cl
  using public.companies c
  where cl.id = p_id
    and c.id = cl.company_id
    and c.profile_id = auth.uid();
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function public.save_company_location_v1(text, text, text, text, text, double precision, double precision) from public;
revoke all on function public.save_company_location_v1(text, text, text, text, text, double precision, double precision) from anon;
grant execute on function public.save_company_location_v1(text, text, text, text, text, double precision, double precision) to authenticated;

revoke all on function public.remove_company_location_v1(uuid) from public;
revoke all on function public.remove_company_location_v1(uuid) from anon;
grant execute on function public.remove_company_location_v1(uuid) to authenticated;
  END IF;
END
$legacy_locations$;

-- can_access_match: 0001_initial_schema, byte for byte; grants as 20260722160000.
-- Only the reviewed literal below is executable. The two catalog versions differ
-- solely in the line endings of the stored SQL body. Keep that distinction on rollback.
DO $match_revision$
DECLARE
  v_before constant text := md5(pg_get_functiondef('public.can_access_match(uuid)'::regprocedure));
  v_ddl constant text := $ddl$create or replace function public.can_access_match(m uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.matches mt
    join public.workers w        on w.id  = mt.worker_id
    join public.job_demands jd   on jd.id = mt.job_demand_id
    join public.projects p       on p.id  = jd.project_id
    join public.companies co     on co.id = p.company_id
    where mt.id = m
      and (w.profile_id = auth.uid() or co.profile_id = auth.uid())
  )
$$;$ddl$;
  v_body constant text := split_part(v_ddl, '$$', 2);
  v_expected text;
BEGIN
  IF v_before = '1eb09e5cd4f9a804b9103b649592c3b3' THEN
    EXECUTE v_ddl;
    v_expected := 'f9839edc5414579e9cecfb3d1b52df21';
  ELSIF v_before = '27ff1091451de0d5104a8f78db348ae1' THEN
    EXECUTE replace(v_ddl, v_body, replace(v_body, chr(10), chr(13) || chr(10)));
    v_expected := 'ff883888f161519a3a0562ddd213692a';
  ELSE
    RAISE EXCEPTION 'can_access_match changed after preflight; review required';
  END IF;
  IF md5(pg_get_functiondef('public.can_access_match(uuid)'::regprocedure)) IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'can_access_match postcondition failed; review required';
  END IF;
END
$match_revision$;

revoke execute on function public.can_access_match(m uuid) from public;
revoke execute on function public.can_access_match(m uuid) from anon;
grant  execute on function public.can_access_match(m uuid) to authenticated;

-- ── The LMC read policies: the USING text of 20260720190000, USING only ──
alter policy lmc_accounts_select on public.lmc_accounts
  using (
    profile_id = auth.uid()
    or exists (select 1 from public.companies c
                where c.id = company_id and c.profile_id = auth.uid())
    or public.is_admin());

alter policy lmc_transactions_select on public.lmc_transactions
  using (exists (
    select 1 from public.lmc_accounts a
     where a.id = account_id
       and (a.profile_id = auth.uid()
            or exists (select 1 from public.companies c
                        where c.id = a.company_id and c.profile_id = auth.uid())
            or public.is_admin())));

alter policy lmc_lots_select on public.lmc_lots
  using (exists (
    select 1 from public.lmc_accounts a
     where a.id = account_id
       and (a.profile_id = auth.uid()
            or exists (select 1 from public.companies c
                        where c.id = a.company_id and c.profile_id = auth.uid())
            or public.is_admin())));

alter policy lmc_lot_consumptions_select on public.lmc_lot_consumptions
  using (exists (
    select 1 from public.lmc_accounts a
     where a.id = account_id
       and (a.profile_id = auth.uid()
            or exists (select 1 from public.companies c
                        where c.id = a.company_id and c.profile_id = auth.uid())
            or public.is_admin())));

-- ── The internal function the forward migration created. No restored function calls it.
drop function public.membership_close_removed_access_v1(uuid, uuid, uuid, text, boolean);
