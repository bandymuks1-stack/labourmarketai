-- RED / needs-human-gate. SECURITY DEFINER function redefinitions (grants unchanged) whose bodies
-- revoke company_memberships rows (data DML at call time; zero DML at apply time).
-- Rollback: supabase/rollbacks/20261210090000_end_org_membership_closes_governance_membership_v1.down.sql
-- DRAFT: explicit owner approval required before production apply.
--
-- Owner order 2026-12-05 (critical): a manager removed from an organization keeps access.
--
-- Why: organization authority has two grant rows. `manages_organization(org)` (and its
-- siblings profile_manages_organization_v1, is_employer, has_org_demand_access,
-- org_owner_admin_v1, owns_company's membership arm, invitation_org_authority_v1,
-- the evidence-import / organization-evidence INSERT policies, ...) is TRUE while EITHER
--   (a) an active owner / manager / external_manager engagement_contexts row, OR
--   (b) an active owner / admin / manager / external_manager company_memberships row
-- exists (b since 20260806180000). The membership commands already close both:
-- membership_revoke_v1 / membership_leave_v1 call membership_close_governance_v1 and
-- membership_change_role_v1 calls membership_demote_governance_v1 (20261021093000,
-- 20261122140000), which end the governance engagements. The engagement door does not:
-- `end_org_membership_v1` (20260802160000; also reached through end_engagement_lifecycle_v1)
-- ends ONLY the engagement. When the removed person also holds (b), every helper above stays
-- TRUE and the person keeps reading the organization's journal, evidence, timesheets, people,
-- documents and projects.
--
-- ONE ORGANIZATION GOVERNANCE LOCK. Every function that grants, ends or changes an
-- organization's governance (owner / admin / manager / external_manager) takes the same
-- transaction-level advisory lock FIRST:
--     pg_advisory_xact_lock(hashtextextended('org_governance:' || <organization id>, 0))
-- and re-reads the rows it decides on, and the caller's authority, AFTER it holds that lock
-- (the repository's per-key advisory-lock convention, e.g. 'email_send_v1:org:'). A caller
-- with no authority is refused before the lock (so a stranger cannot queue on it) and the
-- same authority test runs again under it. Row locks follow in one order: the membership
-- row, the organization row, the person's governance engagements. Functions:
--   end_org_membership_v1, grant_org_manager, membership_accept_v1, membership_revoke_v1,
--   membership_leave_v1, membership_change_role_v1, the protect_last_owner trigger
--   (before it counts the remaining owner memberships), and erase_user_account_v3, which
--   takes the lock of every organization the erased person touches, in sorted order,
--   before it plans or changes any row.
--
-- The commands that decide from multiple rows after waiting (end, grant, revoke,
-- leave, role change) require a fresh statement snapshot. Reject fixed snapshots
-- after the initial permission check and before locking or writing. Accept uses
-- a conditional update of its own invitation and checks the affected row count.
--
-- Changes (same signatures, same grants, same outcome vocabularies):
--   1. end_org_membership_v1, for an owner / manager / external_manager engagement that is
--      still live: when the end leaves the person NO other ACTIVE governance
--      engagement in the organization, the person's live governance membership (owner /
--      admin / manager / external_manager, status invited or active) is revoked in the same
--      subtransaction: status 'revoked', revoked_at now(); never a DELETE. One audit row per
--      revoked membership ('membership_revoke', source 'end_org_membership'), the shape
--      membership_revoke_v1 writes. The response gains one additive key,
--      `governance_memberships_revoked` (integer).
--   2. Repeating the call on an engagement that is ALREADY ended ('already_ended') heals a
--      membership a removal made before this fix left behind, and only that one: no active
--      governance engagement remains; the membership is the one the engagement was granted
--      on; and it was not created, accepted or changed after the engagement ended (its
--      latest 'end_org_membership' audit row; without one, the start of its ended_at day).
--      "Granted on": for a manager engagement grant_org_manager created (its 'granted' audit
--      row), the person's governance membership of that moment, whatever its role
--      (owner / admin / manager / external_manager) -- exactly the recorded membership_id
--      from this migration on, else one accepted no later than the grant; for any other
--      engagement, the engagement's own role (owner -> owner; manager -> manager or admin;
--      external_manager -> external_manager). An external_manager membership left by a
--      demotion after the end, a membership granted again later, or one whose role changed
--      since, is never revoked by a repeat.
--   2a. Pausing is not access. Only another ACTIVE governance engagement keeps the
--      membership. A live removal also ends paused governance engagements. A replay
--      uses that same bulk closing step only for a repaired membership and a wholly
--      historical set of paused engagements. Mixed periods require separate review.
--   3. The last active owner membership of an organization is never revoked: 'last_owner',
--      nothing written (pre-check under the lock, plus the protect_last_owner trigger, which
--      counts under the same lock). Active owner departures require READ COMMITTED
--      semantics, so the count sees commits made while the transaction waited.
--   4. grant_org_manager re-checks, under the lock, that the caller still owns the
--      organization and that the person's governance membership is still active, so a
--      concurrent removal can never be followed by a fresh manager engagement. Its audit
--      row gains one additive key, `membership_id` (the membership the grant rests on).
--   5. membership_revoke_v1 / _leave_v1 / _change_role_v1 re-read the membership row
--      (FOR UPDATE) and the caller's role under the lock.
--   6. membership_accept_v1 answers 'accepted' and writes its audit row only when its UPDATE
--      changed the row; a concurrent revocation / cancellation / decline answers
--      'not_invited' (the existing no-oracle answer for a revoked row), a concurrent accept
--      'already_active'.
--   7. erase_user_account_v3 takes those governance locks (step 9.0a) before consuming the
--      token, planning or deleting: without it the cascade locked the person's owner
--      membership row first and the trigger asked for the lock second, while a concurrent
--      revoke held the lock and asked for that row -- a deadlock. Token expiry is checked
--      against the wall clock after the governance and authorization row locks.
--
-- Kept, by decision 0025 (one person, one continuous professional history):
--   the engagement row (status-only end, as before), the person's own journal, evidence,
--   confirmations and memberships history. A 'member' membership is not governance and is not
--   touched. Employment engagements are not touched.
--
-- No other database function ends an owner / manager / external_manager engagement
-- (production catalogue, 2026-12-05): end_roster_link_v1 ends only 'employee',
-- end_worker_project_assignment and booking_hire_close_relationship_v1 end only the placement /
-- hire engagement, and the lifecycle / onboarding / offboarding functions change
-- lifecycle_stage, not status. apps/web/lib/guards/end-org-membership-closes-governance.test.ts
-- pins that list.
--
-- No table, column, policy, grant or row change at apply time.
--
-- md5 guards: each replaced or relied-on function must be the production revision
-- (pg_get_functiondef, production 2026-12-05). Where production holds a whitespace-only
-- variant of the repository text (membership_revoke_v1, membership_leave_v1,
-- membership_close_governance_v1 were applied without comments), the md5 a clean replay of the
-- repository produces is accepted too; both are the same reviewed revision.

DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.end_org_membership_v1(uuid,text)'::regprocedure)) <> 'b2610f7d932b9c6d2d8fb5dab4aa0243' THEN
    RAISE EXCEPTION 'end_org_membership_v1 definition changed; review required';
  END IF;
  IF md5(pg_get_functiondef('public.grant_org_manager(uuid,uuid,text)'::regprocedure)) <> 'b3111237d4aa9efced30d986e17bd4b4' THEN
    RAISE EXCEPTION 'grant_org_manager definition changed; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_accept_v1(uuid)'::regprocedure)) <> '55a44ff9a52aaca2edddd0a81f14b64a' THEN
    RAISE EXCEPTION 'membership_accept_v1 definition changed; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_revoke_v1(uuid)'::regprocedure))
     NOT IN ('ba8e240435683d2638491b4e0e16b2dd', '67214deb870cef794c283eb1837a50ce') THEN
    RAISE EXCEPTION 'membership_revoke_v1 definition changed; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_leave_v1(uuid)'::regprocedure))
     NOT IN ('7ccb66ca6cffe112067a03e2daf79923', '4674340f2011a500c1bc7be62ebb23c2') THEN
    RAISE EXCEPTION 'membership_leave_v1 definition changed; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_change_role_v1(uuid,text)'::regprocedure)) <> 'f6bf6a78ac5e4bae5ac328c09864cc7d' THEN
    RAISE EXCEPTION 'membership_change_role_v1 definition changed; review required';
  END IF;
  -- The last-owner trigger raises 'last_owner_membership' (23514), caught below.
  IF md5(pg_get_functiondef('public.company_memberships_protect_last_owner()'::regprocedure)) <> 'cbcd3d89e6e8cc50b955b14ab49872dd' THEN
    RAISE EXCEPTION 'company_memberships_protect_last_owner definition changed; review required';
  END IF;
  -- Relied on, not replaced: the helper reads both grant rows (20260806180000); the closing
  -- helpers lock the organization row, then the engagements; the actor-role helper.
  -- Account erasure takes the organizations' governance locks first (section 8).
  IF md5(pg_get_functiondef('public.erase_user_account_v3(uuid,text,uuid)'::regprocedure)) <> 'e8ddba9621a9142def58c59ed00fbe65' THEN
    RAISE EXCEPTION 'erase_user_account_v3 definition changed; review required';
  END IF;
  IF md5(pg_get_functiondef('public.manages_organization(uuid)'::regprocedure)) <> 'fdb727908aa594d027d27d138d69f234' THEN
    RAISE EXCEPTION 'manages_organization definition changed; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_close_governance_v1(uuid,uuid,uuid,text)'::regprocedure))
     NOT IN ('36f409cc774e68f3563e5f82f1178958', '590b50b489a62059a92dd11e862f95d7') THEN
    RAISE EXCEPTION 'membership_close_governance_v1 definition changed; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_demote_governance_v1(uuid,uuid,uuid,text,text)'::regprocedure)) <> '4ed5f32659405877ccde5dea175688ae' THEN
    RAISE EXCEPTION 'membership_demote_governance_v1 definition changed; review required';
  END IF;
  IF md5(pg_get_functiondef('public.membership_actor_role_v1(uuid,uuid)'::regprocedure)) <> 'c83ad90600e14a89ce13da1609fb988c' THEN
    RAISE EXCEPTION 'membership_actor_role_v1 definition changed; review required';
  END IF;
END
$guard$;

-- ── 1. end_org_membership_v1 ─────────────────────────────────────────────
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
  v_governance boolean;
  v_close      boolean := false;
  v_m          record;
  v_revoked    int := 0;
  v_pass       int;
  v_roles      text[] := array['owner', 'admin', 'manager', 'external_manager'];
  v_since      timestamptz := 'infinity';
  v_granted_at   timestamptz;
  v_granted_from uuid;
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

  v_governance := v_slug in ('owner', 'manager', 'external_manager');

  -- ── Authority ladder: before the lock (a stranger never queues on it), then again
  -- under the organization's governance lock, because ownership or management can
  -- change while the call waits for it. ───────────────────────────────────────────
  for v_pass in 1..2 loop
    if v_pass = 2 then
      if current_setting('transaction_isolation') in ('repeatable read', 'serializable') then
        raise exception 'governance_requires_read_committed' using errcode = '0A000';
      end if;
      perform pg_advisory_xact_lock(hashtextextended('org_governance:' || v_org::text, 0));
      -- Row locks in the membership commands' order: membership row, organization row,
      -- the person's governance engagements.
      if v_governance then
        perform 1
           from public.company_memberships m
          where m.organization_id = v_org
            and m.profile_id = v_profile
            and m.status in ('invited', 'active')
            for update;
        perform 1
           from public.organizations o where o.id = v_org
            for update;
        perform 1
           from public.engagement_contexts ec
          where ec.organization_id = v_org
            and ec.profile_id = v_profile
            and ec.relationship_slug in ('owner', 'manager', 'external_manager')
          order by ec.id
            for update;
      end if;
      select ec.status into v_status
        from public.engagement_contexts ec
       where ec.id = p_engagement_id;
    end if;

    select o.owner_profile_id into v_org_owner
      from public.organizations o where o.id = v_org;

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
  end loop;

  -- ── Last-owner protection (under the lock, before any write) ──────────────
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

  -- ── The governance membership ends with the last governance engagement ──
  if v_governance then
    if v_status = 'ended' then
      -- Heal only what this engagement was granted on and an earlier end left behind,
      -- never a membership created / accepted / changed since it ended.
      -- A manager engagement grant_org_manager created was granted on the person's
      -- governance membership of that moment, whatever its role (owner / admin / manager /
      -- external_manager): that membership (its id is in the grant's audit row since this
      -- migration; before it, the one accepted by the grant). Any other engagement: the
      -- engagement's own role.
      select a.occurred_at,
             case when coalesce(a.payload->>'membership_id', '') ~ '^[0-9a-f-]{36}$'
                  then (a.payload->>'membership_id')::uuid end
        into v_granted_at, v_granted_from
        from public.audit_logs a
       where a.entity = 'engagement_contexts'
         and a.entity_id = p_engagement_id
         and a.action = 'grant_org_manager'
         and a.payload->>'result' = 'granted'
       order by a.occurred_at desc
       limit 1;
      if v_granted_at is not null then
        v_roles := array['owner', 'admin', 'manager', 'external_manager'];
      else
        v_roles := case v_slug
                     when 'owner'   then array['owner']
                     when 'manager' then array['manager', 'admin']
                     else                array['external_manager']
                   end;
      end if;
      select max(a.occurred_at) into v_since
        from public.audit_logs a
       where a.entity = 'engagement_contexts'
         and a.entity_id = p_engagement_id
         and a.action = 'end_org_membership';
      if v_since is null then
        select ec.ended_at::timestamptz into v_since
          from public.engagement_contexts ec
         where ec.id = p_engagement_id;
      end if;
      v_since := coalesce(v_since, '-infinity'::timestamptz);
    end if;

    -- Pausing is not access: only another ACTIVE governance engagement keeps the
    -- membership. On a live removal, paused siblings end with it below.
    v_close := not exists (
      select 1 from public.engagement_contexts ec
       where ec.organization_id = v_org
         and ec.profile_id = v_profile
         and ec.id <> p_engagement_id
         and ec.status = 'active'
         and ec.relationship_slug in ('owner', 'manager', 'external_manager'));
    if v_close
       and exists (
         select 1 from public.company_memberships m
          where m.organization_id = v_org
            and m.profile_id = v_profile
            and m.status = 'active'
            and m.role = 'owner'
            and m.role = any (v_roles)
            and greatest(m.created_at, m.updated_at, m.accepted_at) <= v_since
            and (v_granted_at is null or coalesce(m.accepted_at, m.created_at) <= v_granted_at)
            and (v_granted_from is null or m.id = v_granted_from))
       and not exists (
         select 1 from public.company_memberships m
          where m.organization_id = v_org
            and m.profile_id <> v_profile
            and m.status = 'active'
            and m.role = 'owner') then
      return jsonb_build_object('outcome', 'last_owner');
    end if;
  end if;

  begin
    -- ── The state change. Never a DELETE. ─────────────────────────────────
    -- journal_review_enabled is cleared in the same statement so a re-added
    -- member never inherits a stale review grant, and is_primary is dropped so
    -- an ended engagement can no longer be anyone's primary context.
    if v_status <> 'ended' then
      update public.engagement_contexts
         set status                 = 'ended',
             ended_at               = coalesce(ended_at, current_date),
             journal_review_enabled = false,
             is_primary             = false,
             updated_at             = now()
       where id = p_engagement_id
         and status <> 'ended';
    end if;

    if v_close then
      for v_m in
        select m.id, m.role, m.status
          from public.company_memberships m
         where m.organization_id = v_org
           and m.profile_id = v_profile
           and m.status in ('invited', 'active')
           and m.role in ('owner', 'admin', 'manager', 'external_manager')
           and m.role = any (v_roles)
           and greatest(m.created_at, m.updated_at, m.accepted_at) <= v_since
           and (v_granted_at is null or coalesce(m.accepted_at, m.created_at) <= v_granted_at)
           and (v_granted_from is null or m.id = v_granted_from)
         order by m.id
      loop
        update public.company_memberships
           set status = 'revoked', revoked_at = now()
         where id = v_m.id
           and status in ('invited', 'active');
        insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
        values (uid, 'membership_revoke', 'company_memberships', v_m.id,
          jsonb_build_object(
            'organization_id',    v_org,
            'revoked_profile_id', v_profile,
            'revoked_role',       v_m.role,
            'from_status',        v_m.status,
            'result',             'revoked',
            'source',             'end_org_membership',
            'engagement_id',      p_engagement_id,
            'actor_capacity',     v_capacity,
            'self_initiated',     (v_profile = uid),
            'reason',             v_reason));
        v_revoked := v_revoked + 1;
      end loop;
      -- The shared helper closes every paused sibling. Never call it on a no-op
      -- replay or across grant periods, even when a stale membership was repaired.
      if v_status <> 'ended' or (v_revoked > 0 and not exists (
        select 1 from public.engagement_contexts ec
         where ec.organization_id = v_org and ec.profile_id = v_profile
           and ec.status = 'paused'
           and ec.relationship_slug in ('owner', 'manager', 'external_manager')
           and greatest(ec.created_at, ec.updated_at) > v_since
      )) then
        if coalesce(public.membership_close_governance_v1(
              v_org, v_profile, uid, 'governance_engagement_ended') = 'last_owner', false) then
          raise exception 'last_owner_membership' using errcode = '23514';
        end if;
      end if;
    end if;
  exception when check_violation then
    if sqlerrm = 'last_owner_membership' then
      return jsonb_build_object('outcome', 'last_owner');
    end if;
    raise;
  end;

  -- ── Idempotency: an already-ended membership is a no-op, not an error ───
  -- (it still closes a governance membership a pre-fix removal left behind).
  if v_status = 'ended' then
    return jsonb_build_object(
      'outcome', 'already_ended',
      'engagement_id', p_engagement_id,
      'organization_id', v_org,
      'profile_id', v_profile,
      'from_role', v_slug,
      'to_role', 'ended',
      'governance_memberships_revoked', v_revoked);
  end if;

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
    'to_role', 'ended',
    'governance_memberships_revoked', v_revoked);
end $$;

-- Grants unchanged (20260802160000): restated so a fresh replay ends in the same state.
revoke all on function public.end_org_membership_v1(uuid, text) from public;
revoke all on function public.end_org_membership_v1(uuid, text) from anon;
grant execute on function public.end_org_membership_v1(uuid, text) to authenticated;

-- ── 2. grant_org_manager: re-checked under the governance lock ──────────
create or replace function public.grant_org_manager(
  p_org_id uuid, p_profile_id uuid, p_operations_role text default null
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid(); v_owner uuid; v_existing uuid; v_new uuid; v_membership uuid;
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if p_operations_role is not null and p_operations_role not in ('foreman','project_manager','site_manager','hr','company_admin') then return 'invalid_operations_role'; end if;
  select owner_profile_id into v_owner from public.organizations where id = p_org_id;
  if not found then return 'org_not_found'; end if;
  if not (public.is_admin() or (v_owner is not null and v_owner = uid)) then return 'not_owner'; end if;
  -- One governance lock with the membership commands and end_org_membership_v1: the
  -- caller's ownership and the person's membership are decided on the state after any
  -- concurrent removal has committed.
  if current_setting('transaction_isolation') in ('repeatable read', 'serializable') then
    raise exception 'governance_requires_read_committed' using errcode = '0A000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('org_governance:' || p_org_id::text, 0));
  select owner_profile_id into v_owner from public.organizations where id = p_org_id;
  if not found then return 'org_not_found'; end if;
  if not (public.is_admin() or (v_owner is not null and v_owner = uid)) then return 'not_owner'; end if;
  if not exists (select 1 from public.profiles where id = p_profile_id) then return 'profile_not_found'; end if;
  -- CONSENT: management authority only for a person who accepted a governance
  -- membership of THIS organization (an invitation they answered themselves).
  -- The membership the grant rests on is recorded in its audit row, so ending the
  -- engagement later closes exactly that membership.
  select m.id into v_membership
    from public.company_memberships m
   where m.organization_id = p_org_id
     and m.profile_id = p_profile_id
     and m.status = 'active'
     and m.role in ('owner', 'admin', 'manager', 'external_manager')
   order by m.accepted_at desc nulls last, m.created_at desc, m.id
   limit 1;
  if v_membership is null then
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
    jsonb_build_object('organization_id', p_org_id, 'profile_id', p_profile_id, 'relationship_slug', 'manager', 'operations_role', p_operations_role, 'membership_id', v_membership, 'result', 'granted'));
  return 'granted';
end $$;
revoke execute on function public.grant_org_manager(uuid, uuid, text) from public, anon;
grant execute on function public.grant_org_manager(uuid, uuid, text) to authenticated;

-- ── 3. membership_accept_v1: 'accepted' only when the row changed ───────
create or replace function public.membership_accept_v1(p_membership_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  row_status text;
  v_org uuid;
  v_rows int;
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;

  select status, organization_id into row_status, v_org from public.company_memberships
   where id = p_membership_id and profile_id = uid;
  -- Foreign, missing and stale ids all answer the same — no oracle.
  if row_status is null then return 'not_invited'; end if;
  if row_status = 'active'  then return 'already_active'; end if;
  if row_status = 'revoked' then return 'not_invited'; end if;

  perform pg_advisory_xact_lock(hashtextextended('org_governance:' || v_org::text, 0));

  update public.company_memberships
     set status = 'active', accepted_at = now()
   where id = p_membership_id and profile_id = uid and status = 'invited';
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    -- Revoked, cancelled, declined or accepted by a concurrent call: nothing accepted here.
    select status into row_status from public.company_memberships
     where id = p_membership_id and profile_id = uid;
    if row_status = 'active' then return 'already_active'; end if;
    return 'not_invited';
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'membership_accept', 'company_memberships', p_membership_id,
    jsonb_build_object('result', 'accepted'));
  return 'accepted';
end $$;

-- ── 4. membership_revoke_v1: row and authority re-read under the lock ───
create or replace function public.membership_revoke_v1(p_membership_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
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

  -- The organization's governance lock, then the row and the caller's role again.
  if current_setting('transaction_isolation') in ('repeatable read', 'serializable') then
    raise exception 'governance_requires_read_committed' using errcode = '0A000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('org_governance:' || m.organization_id::text, 0));
  select id, organization_id, profile_id, role, status into m
    from public.company_memberships where id = p_membership_id
     for update;
  actor_role := public.membership_actor_role_v1(uid, m.organization_id);
  if actor_role is null or actor_role not in ('owner','admin') then
    return 'not_found';
  end if;

  if actor_role = 'admin' and m.role in ('owner','admin') and m.profile_id <> uid then
    return 'not_authorized';
  end if;
  if m.status = 'revoked' then return 'not_active'; end if;

  begin
    update public.company_memberships
       set status = 'revoked', revoked_at = now()
     where id = p_membership_id and status in ('invited','active');
    -- An ACTIVE membership ending closes the person's other grant paths in
    -- the same subtransaction: owner pointer moved (or refused) and the
    -- governance-proxy engagements ended.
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
end $$;

-- ── 5. membership_leave_v1: the live row re-read under the lock ─────────
create or replace function public.membership_leave_v1(p_organization_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  uid uuid := auth.uid();
  m record;
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;

  select id, status into m from public.company_memberships
   where organization_id = p_organization_id and profile_id = uid
     and status in ('invited','active') limit 1;
  if m.id is null then return 'not_a_member'; end if;

  if current_setting('transaction_isolation') in ('repeatable read', 'serializable') then
    raise exception 'governance_requires_read_committed' using errcode = '0A000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('org_governance:' || p_organization_id::text, 0));
  select id, status into m from public.company_memberships
   where organization_id = p_organization_id and profile_id = uid
     and status in ('invited','active')
   limit 1
     for update;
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
end $$;

-- ── 6. membership_change_role_v1: row and authority re-read under the lock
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

  -- The organization's governance lock, then the row and the caller's role again.
  if current_setting('transaction_isolation') in ('repeatable read', 'serializable') then
    raise exception 'governance_requires_read_committed' using errcode = '0A000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('org_governance:' || m.organization_id::text, 0));
  select id, organization_id, profile_id, role, status into m
    from public.company_memberships where id = p_membership_id
     for update;
  actor_role := public.membership_actor_role_v1(uid, m.organization_id);
  if actor_role is null or actor_role not in ('owner','admin') then
    return 'not_found';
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

-- Grants unchanged (20261021093000, 20261122140000, 20260806120000): restated.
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

-- ── 7. protect_last_owner: count the remaining owners under the lock ────
-- Two concurrent removals of two different owner memberships each saw the other
-- still active and both passed. The count now runs after every other owner
-- removal of the same organization has committed.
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
  if losing_owner then
    -- A fixed transaction snapshot cannot see a preceding departure after a
    -- lock wait. PostgreSQL treats READ UNCOMMITTED as READ COMMITTED.
    if current_setting('transaction_isolation') in ('repeatable read', 'serializable') then
      raise exception 'owner_departure_requires_read_committed' using errcode = '0A000';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('org_governance:' || old.organization_id::text, 0));
    if not exists (
      select 1 from public.company_memberships m
       where m.organization_id = old.organization_id
         and m.role = 'owner' and m.status = 'active'
         and m.id <> old.id
    ) then
      raise exception 'last_owner_membership' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

revoke all on function public.company_memberships_protect_last_owner() from public;
revoke all on function public.company_memberships_protect_last_owner() from anon;

-- ── 8. erase_user_account_v3: the governance locks before any row ──────
-- Account erasure deletes the person's membership rows (and, by cascade, the
-- engagement rows) and moves owner pointers; the protect_last_owner trigger then
-- wanted the organization's lock while those rows were already locked, the reverse
-- of every governance command (lock, then rows): a concurrent revoke could deadlock
-- with it. Only the organization locks and the post-wait token check change.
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
  v_lock_org uuid;
  v_auth_id uuid;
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

  -- 9.0a (20261210090000) every organization governance lock the erasure can need, in one
  --     sorted order, BEFORE the token is consumed and before any row is planned or
  --     changed. Deleting the person's owner membership fires the protect_last_owner
  --     trigger, which takes that organization's lock AFTER the delete has locked the row;
  --     the governance commands take the lock first and the rows after it. Taking every
  --     lock up front keeps one order (lock, then rows) on both sides, so a concurrent
  --     revoke / leave / role change / engagement end waits or is waited for, and never
  --     deadlocks with an erasure. The organizations: the person's memberships, the
  --     person's engagements, and the ones whose owner pointer is the person.
  for v_lock_org in
    select s.org
      from (select m.organization_id as org from public.company_memberships m
             where m.profile_id = (select cr.profile_id from public.customer_requests cr where cr.id = p_request_id)
            union
            select ec.organization_id from public.engagement_contexts ec
             where ec.profile_id = (select cr.profile_id from public.customer_requests cr where cr.id = p_request_id)
               and ec.organization_id is not null
            union
            select o.id from public.organizations o
             where o.owner_profile_id = (select cr.profile_id from public.customer_requests cr where cr.id = p_request_id)) s
     order by s.org
  loop
    perform pg_advisory_xact_lock(hashtextextended('org_governance:' || v_lock_org::text, 0));
  end loop;

  -- 9.1 Lock the candidate first. Both the authorization row and the earlier
  -- locks can make us wait beyond expiry. Check the wall clock only after
  -- both waits. Keep now() as the transaction marker required by
  -- journal_evidence_erasure_executing_v1 for authorized audit scrubbing.
  select a.id into v_auth_id
    from public.privacy_erasure_authorizations_v3 a
   where a.token_digest = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
     and a.request_id = p_request_id
     and a.consumed_at is null
     for update;
  update public.privacy_erasure_authorizations_v3 a
     set consumed_at = now()
   where a.id = v_auth_id
     and a.consumed_at is null
     and a.expires_at > clock_timestamp()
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
