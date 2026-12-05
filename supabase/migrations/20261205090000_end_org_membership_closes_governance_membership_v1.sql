-- RED / needs-human-gate. SECURITY DEFINER function redefinition (grants unchanged) whose body
-- revokes company_memberships rows (data DML at call time; zero DML at apply time).
-- Rollback: supabase/rollbacks/20261205090000_end_org_membership_closes_governance_membership_v1.down.sql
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
-- Change (one function, same signature, same grants, same outcomes):
--   1. For an owner / manager / external_manager engagement, the call takes its locks in the
--      order the membership commands take theirs (the person's live membership row, then the
--      organization row, then the person's governance engagements), so it cannot deadlock
--      with membership_revoke_v1 / _leave_v1 / _change_role_v1 and cannot race a second end
--      of the same person's other governance engagement. The engagement's status is re-read
--      under those locks.
--   2. When that end leaves the person NO other active or paused governance engagement in the
--      organization, the person's live governance membership (owner / admin / manager /
--      external_manager, status invited or active) is revoked in the same subtransaction:
--      status 'revoked', revoked_at now(); never a DELETE. One audit row per revoked
--      membership ('membership_revoke', source 'end_org_membership'), the same shape
--      membership_revoke_v1 writes. If the person holds another live governance engagement,
--      nothing is revoked (they still govern through it).
--   3. If that membership is the organization's last active owner membership the call answers
--      'last_owner' and writes nothing (pre-check, plus the protect_last_owner trigger caught
--      inside the subtransaction for a concurrent last-owner race).
--   4. An already-ended governance engagement whose membership survived (a removal made before
--      this fix) is healed by repeating the same call: 'already_ended', and the surviving
--      governance membership is revoked with its audit row.
--   The response gains one additive key, `governance_memberships_revoked` (integer).
--
-- Kept, by decision 0025 (one person, one continuous professional history):
--   the engagement row (status-only end, as before), the person's own journal, evidence,
--   confirmations and memberships history. A 'member' membership is not governance and is not
--   touched. Employment engagements are not touched.
--
-- The other direction is already closed and is not changed here: revoking / leaving /
-- demoting a governance membership ends the governance engagements (membership_close_governance_v1,
-- membership_demote_governance_v1). No other database function ends an owner / manager /
-- external_manager engagement (production catalogue, 2026-12-05): end_roster_link_v1 ends only
-- 'employee', end_worker_project_assignment and booking_hire_close_relationship_v1 end only the
-- placement / hire engagement, and the lifecycle / onboarding / offboarding functions change
-- lifecycle_stage, not status. apps/web/lib/guards/end-org-membership-closes-governance.test.ts
-- pins that list.
--
-- No table, column, policy, grant or row change at apply time.

DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.end_org_membership_v1(uuid,text)'::regprocedure)) <> 'b2610f7d932b9c6d2d8fb5dab4aa0243' THEN
    RAISE EXCEPTION 'end_org_membership_v1 definition changed; review required';
  END IF;
  -- The helper this fix relies on reads both grant rows (20260806180000).
  IF md5(pg_get_functiondef('public.manages_organization(uuid)'::regprocedure)) <> 'fdb727908aa594d027d27d138d69f234' THEN
    RAISE EXCEPTION 'manages_organization definition changed; review required';
  END IF;
  -- The last-owner trigger raises 'last_owner_membership' (23514), caught below.
  IF md5(pg_get_functiondef('public.company_memberships_protect_last_owner()'::regprocedure)) <> 'cbcd3d89e6e8cc50b955b14ab49872dd' THEN
    RAISE EXCEPTION 'company_memberships_protect_last_owner definition changed; review required';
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
  v_governance boolean;
  v_close      boolean := false;
  v_m          record;
  v_revoked    int := 0;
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

  v_governance := v_slug in ('owner', 'manager', 'external_manager');

  -- ── Governance locks, in the membership commands' order ─────────────────
  -- membership row → organization row → the person's governance engagements
  -- (membership_revoke_v1 / _leave_v1 / _change_role_v1 lock the membership row
  -- first, then membership_close_governance_v1 / _demote_governance_v1 lock the
  -- organization row and the engagements). The status is re-read under them.
  if v_governance then
    perform 1
       from public.company_memberships m
      where m.organization_id = v_org
        and m.profile_id = v_profile
        and m.status in ('invited', 'active')
        for update;
    select o.owner_profile_id into v_org_owner
      from public.organizations o where o.id = v_org
       for update;
    perform 1
       from public.engagement_contexts ec
      where ec.organization_id = v_org
        and ec.profile_id = v_profile
        and ec.relationship_slug in ('owner', 'manager', 'external_manager')
      order by ec.id
        for update;
    select ec.status into v_status
      from public.engagement_contexts ec
     where ec.id = p_engagement_id;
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

  -- ── The governance membership ends with the last governance engagement ──
  if v_governance then
    v_close := not exists (
      select 1 from public.engagement_contexts ec
       where ec.organization_id = v_org
         and ec.profile_id = v_profile
         and ec.id <> p_engagement_id
         and ec.status in ('active', 'paused')
         and ec.relationship_slug in ('owner', 'manager', 'external_manager'));
    if v_close
       and exists (
         select 1 from public.company_memberships m
          where m.organization_id = v_org
            and m.profile_id = v_profile
            and m.status = 'active'
            and m.role = 'owner')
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
